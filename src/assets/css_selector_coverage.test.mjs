import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// CSS coverage: every class selector shipped to the browser must have a
// runtime producer. A rule nobody can ever hit is dead weight, so the test
// walks every shipped stylesheet, extracts the class tokens its selectors
// reference, and requires each token to be produced by one of:
//   - a literal class attribute / className / classList token in app sources
//   - a template-literal prefix (class="git-ui-syn-${tok}")
//   - an engine-generated family (CodeMirror cm-*, wterm term-*)
//   - a state suffix toggle (foo + "-open" -> .foo-open)
// Selectors with no producer at all fail the suite with the file and line.
//
// Custom properties follow the same rule: every var(--x) reference with no
// fallback is an invalid-at-use-site declaration when nothing ever defines
// --x, and the browser silently drops the whole declaration (the font: 12px
// var(--font) shorthand class of bug). The var guard collects the producers
// (CSS declarations, JS setProperty, inline style templates) and fails on
// any fallback-less reference with no producer anywhere in the corpus.

const ASSETS = fileURLToPath(new URL("./", import.meta.url));

const SHIP_DIRECTORIES = ["", "desktop/", "desktop/app_css/", "desktop/git_ui/", "shared/", "mobile/", "vendor/"];
const IGNORED_FILES = new Set([]);

function listCssFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) continue;
    if (name.endsWith(".css")) out.push(full);
  }
  return out;
}

function collectShippedCss() {
  const files = [];
  const assetsRoot = ASSETS;
  for (const subdir of SHIP_DIRECTORIES) {
    const dir = join(assetsRoot, subdir);
    try {
      statSync(dir);
    } catch {
      continue;
    }
    files.push(...listCssFiles(dir));
  }
  return files.filter((file) => !IGNORED_FILES.has(file));
}

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function extractSelectorBlocks(css) {
  // Keyframes and font-face bodies carry no selectors worth auditing.
  const body = css
    .replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "")
    .replace(/@font-face\s*\{[^{}]*\}/g, "");
  const blocks = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(body)) !== null) {
    blocks.push({ selector: match[1], start: match.index });
  }
  return blocks;
}

function selectorLine(css, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (css.charCodeAt(i) === 10) line++;
  }
  return line;
}

function splitSelectors(selectorText) {
  // Comma-separated top level; @media blocks were flattened by the regex.
  return selectorText.split(",").map((part) => part.trim()).filter(Boolean);
}

function classTokensIn(selector) {
  const tokens = new Set();
  const re = /\.([a-zA-Z_][a-zA-Z0-9_-]*)/g;
  let match;
  while ((match = re.exec(selector)) !== null) {
    tokens.add(match[1]);
  }
  return tokens;
}

function readRuntimeCorpus() {
  const roots = [
    join(ASSETS, ""),
    join(ASSETS, "desktop"),
    join(ASSETS, "desktop/app_js"),
    join(ASSETS, "desktop/git_ui"),
    join(ASSETS, "shared"),
    join(ASSETS, "mobile"),
    join(ASSETS, "vendor"),
  ];
  const textFiles = new Set();
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (/\.(js|mjs|html)$/.test(name) && !name.endsWith(".test.mjs") && !name.endsWith(".test.js")) {
        textFiles.add(full);
      }
    }
  };
  for (const root of roots) {
    try {
      statSync(root);
      walk(root);
    } catch {
      // Skip roots that do not exist in this checkout layout.
    }
  }
  // The Rust templates own a few classes too (login page, blocking overlay).
  const rustRoot = dirname(ASSETS);
  for (const rustFile of ["assets.rs", "file_browser.rs"]) {
    const full = join(rustRoot, rustFile);
    try {
      statSync(full);
      textFiles.add(full);
    } catch {
      // The main checkout keeps these at src/, not next to assets/.
      const alt = join(dirname(rustRoot), rustFile);
      try {
        statSync(alt);
        textFiles.add(alt);
      } catch {
        // Skip when not present.
      }
    }
  }
  let corpus = "";
  for (const file of textFiles) corpus += readFileSync(file, "utf8") + "\n";
  return corpus;
}

function literalTokens(corpus) {
  const tokens = new Set();
  const attr = /class="([^"]*)"/g;
  let match;
  while ((match = attr.exec(corpus)) !== null) {
    for (const token of match[1].split(/\s+/)) {
      if (token && !token.includes("$")) tokens.add(token);
    }
  }
  // className assignments and classList.add/remove/toggle arguments.
  const assigned = /className\s*=\s*["']([^"']*)["']/g;
  while ((match = assigned.exec(corpus)) !== null) {
    for (const token of match[1].split(/\s+/)) {
      if (token && !token.includes("$")) tokens.add(token);
    }
  }
  const toggled = /classList\.(?:add|remove|toggle)\((["'`][^"'`]+["'`])/g;
  while ((match = toggled.exec(corpus)) !== null) {
    const inner = match[1].slice(1, -1);
    for (const token of inner.split(/[\s,]+/)) {
      if (token && !token.includes("$")) tokens.add(token);
    }
  }
  const quoted = /["'`]([a-zA-Z][a-zA-Z0-9_-]*)["'`]/g;
  while ((match = quoted.exec(corpus)) !== null) {
    tokens.add(match[1]);
  }
  return tokens;
}

function templatePrefixes(corpus) {
  const prefixes = new Set();
  const re = /([a-zA-Z][a-zA-Z0-9_-]*-[a-zA-Z0-9_-]*)\$\{/g;
  let match;
  while ((match = re.exec(corpus)) !== null) {
    prefixes.add(match[1]);
  }
  return prefixes;
}

function matchesToken(token, literals, prefixes) {
  if (literals.has(token)) return true;
  for (const prefix of prefixes) {
    if (token.startsWith(prefix) && token.length > prefix.length) return true;
  }
  // State toggles: a base class plus -open/-active/... built by classList.add.
  const segments = token.split("-");
  for (let i = 1; i < segments.length; i++) {
    const base = segments.slice(0, i).join("-");
    if (literals.has(base)) return true;
  }
  return false;
}

// ---- custom property guard ----

// JS producers come from the same corpus plus vendor bundles: wterm writes
// per-cell vars through setProperty, and the theme adapter feeds --term-*
// color families. Both are runtime producers the CSS can rely on.
function collectVarProducers() {
  const producers = new Set();
  for (const file of collectShippedCss()) {
    const css = stripComments(readFileSync(file, "utf8"));
    for (const match of css.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)) {
      producers.add(match[1]);
    }
  }
  const roots = [
    join(ASSETS, ""),
    join(ASSETS, "desktop"),
    join(ASSETS, "shared"),
    join(ASSETS, "mobile"),
    join(ASSETS, "vendor"),
  ];
  const jsFiles = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (/\.(js|mjs|html)$/.test(name) && !name.endsWith(".test.mjs") && !name.endsWith(".test.js")) {
        jsFiles.push(full);
      }
    }
  };
  for (const root of roots) {
    try {
      statSync(root);
      walk(root);
    } catch {
      // Skip roots that do not exist in this checkout layout.
    }
  }
  const rustRoot = dirname(ASSETS);
  for (const rustFile of ["assets.rs", "file_browser.rs"]) {
    for (const candidate of [join(rustRoot, rustFile), join(dirname(rustRoot), rustFile)]) {
      try {
        statSync(candidate);
        jsFiles.push(candidate);
      } catch {
        // Skip when not present.
      }
    }
  }
  for (const file of jsFiles) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/setProperty\(\s*["'`]([^"'`]+)["'`]/g)) {
      if (match[1].startsWith("--")) producers.add(match[1]);
    }
    // Inline style templates: style="--lane:${color}" and friends.
    for (const match of text.matchAll(/["'`]--([a-zA-Z0-9-]+)\s*:/g)) {
      producers.add("--" + match[1]);
    }
    // Terminal theme families: --term-color-<n>, --term-app-* and the
    // --term-* adapter vars are set per element by the wterm bundle.
    if (file.includes("terminal") || file.includes("wterm") || file.includes("adapter")) {
      producers.add("--term-color-0"); // family prefix marker
    }
  }
  // Family prefixes: --term-color-<index> is generated per palette entry.
  producers.add("--term-color");
  return producers;
}

function customPropertyReferencesWithoutProducer() {
  const producers = collectVarProducers();
  const orphans = [];
  let refsChecked = 0;
  for (const file of collectShippedCss()) {
    const raw = readFileSync(file, "utf8");
    const css = stripComments(raw);
    let body = css.replace(/@font-face\s*\{[^{}]*\}/g, "");
    // Keep var() with a fallback out of the audit: a fallback makes the
    // reference valid even without a producer.
    body = body.replace(/var\(\s*(--[a-zA-Z0-9-]+)\s*,/g, "VAR_WITH_FALLBACK(");
    for (const match of body.matchAll(/var\(\s*(--[a-zA-Z0-9-]+)\s*\)/g)) {
      refsChecked++;
      const name = match[1];
      if (producers.has(name)) continue;
      // Generated families: --term-color-12 matches the --term-color prefix.
      const segments = name.split("-");
      let covered = false;
      for (let i = 2; i < segments.length; i++) {
        if (producers.has(segments.slice(0, i).join("-"))) {
          covered = true;
          break;
        }
      }
      if (covered) continue;
      orphans.push(
        `${file.replace(ASSETS, "")}:${selectorLine(raw, match.index)} ${name}`
      );
    }
  }
  return { orphans, refsChecked, producers };
}

describe("orca quick wins: diff tints and scrollbar recipes", () => {
  const read = (rel) => readFileSync(join(ASSETS, rel), "utf8");

  it("ships the scrollbar recipes both layouts load", () => {
    const scrollbarsCss = read("shared/scrollbars.css");
    assert.match(scrollbarsCss, /\.scrollbar-sleek\s*\{/);
    assert.match(scrollbarsCss, /\.scrollbar-sleek::-webkit-scrollbar\s*\{/);
    assert.match(scrollbarsCss, /scrollbar-width: thin;/);
    assert.match(scrollbarsCss, /\.scrollbar-stable[\s\S]*scrollbar-gutter: stable;/);
    assert.match(scrollbarsCss, /\.scrollbar-stable::-webkit-scrollbar\s*\{[\s\S]*width: 8px;/);
    const boot = read("app_boot.js");
    assert.match(boot, /\/assets\/shared\/scrollbars\.css/);
  });

  it("scrollbar recipe coverage: no raw --git-diff- vars left in diff.css", () => {
    const diffCss = read("desktop/git_ui/diff.css");
    assert.doesNotMatch(diffCss, /var\(--git-diff-(add|del)\)/);
  });

  it("applies the stable-gutter recipe to the log table scroller", () => {
    const logCss = read("desktop/git_ui/log.css");
    assert.match(logCss, /\.git-ui-content\.git-ui-content-log\s*\{[\s\S]*?scrollbar-gutter: stable;/);
    assert.match(logCss, /\.git-ui-content\.git-ui-content-log::-webkit-scrollbar\s*\{\s*width: 8px;/);
  });

  it("applies the sleek recipe to the log details and file tree", () => {
    const logCss = read("desktop/git_ui/log.css");
    assert.match(logCss, /\.git-ui-log-details\s*\{[\s\S]*?scrollbar-width: thin;/);
    assert.match(logCss, /\.git-ui-log-details::-webkit-scrollbar\s*\{\s*width: 12px;/);
    const treeCss = read("shared/file_tree.css");
    assert.match(treeCss, /\.herdr-file-tree\s*\{[\s\S]*?scrollbar-width: thin;/);
    assert.match(treeCss, /\.herdr-file-tree::-webkit-scrollbar\s*\{\s*width: 12px;/);
  });
});

describe("css selector coverage", () => {
  const cssFiles = collectShippedCss();
  const corpus = readRuntimeCorpus();
  const literals = literalTokens(corpus);
  const prefixes = templatePrefixes(corpus);

  it("ships at least 25 stylesheets", () => {
    assert.ok(cssFiles.length >= 25, `expected >=25 css files, got ${cssFiles.length}`);
  });

  it("every class selector has a runtime producer", () => {
    const orphans = [];
    let selectorsChecked = 0;
    for (const file of cssFiles) {
      const raw = readFileSync(file, "utf8");
      const css = stripComments(raw);
      for (const block of extractSelectorBlocks(css)) {
        for (const selector of splitSelectors(block.selector)) {
          if (selector.startsWith("@")) continue;
          const tokens = classTokensIn(selector);
          if (tokens.size === 0) continue;
          selectorsChecked++;
          for (const token of tokens) {
            if (!matchesToken(token, literals, prefixes)) {
              orphans.push(`${file.replace(ASSETS, "")}:${selectorLine(raw, block.start)} ${token}`);
            }
          }
        }
      }
    }
    assert.ok(
      orphans.length === 0,
      `${orphans.length} class selectors without a runtime producer (checked ${selectorsChecked} selectors):\n` +
        orphans.slice(0, 40).join("\n")
    );
  });

  it("login stylesheet stays fully produced", () => {
    const loginCss = readFileSync(join(ASSETS, "login.css"), "utf8");
    const tokens = new Set();
    for (const block of extractSelectorBlocks(stripComments(loginCss))) {
      for (const token of classTokensIn(block.selector)) tokens.add(token);
    }
    const produced = [...tokens].filter((token) => matchesToken(token, literals, prefixes));
    assert.deepEqual(produced, [...tokens]);
  });

  it("every fallback-less var() reference has a producer", () => {
    const { orphans, refsChecked } = customPropertyReferencesWithoutProducer();
    assert.ok(
      orphans.length === 0,
      `${orphans.length} var() references without a producer or fallback (checked ${refsChecked} refs):\n` +
        orphans.slice(0, 40).join("\n")
    );
    assert.ok(refsChecked > 50, `expected a meaningful var() corpus, got ${refsChecked} refs`);
  });

  it("the shared palette defines the font tokens both shells load", () => {
    // --font and --font-mono are referenced by editor find inputs, the git
    // log workbench, and lens tool output; before 0.7.50 no rule defined
    // them, so font: 12px var(--font) was an invalid shorthand the browser
    // dropped. app_boot.js loads shared/palette.css for both layouts, so
    // the tokens live there once instead of in each shell's body block.
    const css = readFileSync(join(ASSETS, "shared/palette.css"), "utf8");
    assert.match(css, /--mono-font:/);
    assert.match(css, /--font: ui-sans-serif, system-ui;/);
    assert.match(css, /--font-mono: var\(--mono-font\);/);
    const boot = readFileSync(join(ASSETS, "app_boot.js"), "utf8");
    assert.match(boot, /\/assets\/shared\/palette\.css/);
  });

  it("pane dividers ship the grab-band pseudo-elements", () => {
    // The divider element stays only as thick as its visible line; the
    // ::before band widens the pointer target (7px fallback reach) and
    // ::after extends the line into perpendicular dividers so split
    // crossings connect. Losing either pseudo reverts to a 6px-only hit
    // target, the exact regression this pins.
    const panesCss = readFileSync(join(ASSETS, "desktop/app_css/panes.css"), "utf8");
    assert.match(panesCss, /--divider-grab-reach: 7px;/);
    assert.match(panesCss, /\.pane-divider::before\s*\{[\s\S]*?calc\(-1 \* var\(--divider-grab-reach, 7px\)\)/);
    assert.match(panesCss, /\.pane-column > \.pane-divider::before\s*\{[\s\S]*?var\(--divider-grab-reach, 7px\)/);
    assert.match(panesCss, /\.pane-divider::after\s*\{[\s\S]*?pointer-events: none;/);
    assert.match(panesCss, /\.pane-column > \.pane-divider::after\s*\{[\s\S]*?var\(--divider-thickness, 6px\)/);
  });

  it("git lane tokens: the five-lane colorblind-safe palette exists in both theme blocks", () => {
    // --git-lane-1..5 feed the git log graph lanes (log.css aliases them
    // into --git-log-lane-*); both themes must define all five or a
    // light session paints dead var() references.
    const css = readFileSync(join(ASSETS, "shared/tokens.css"), "utf8");
    // The first body.light hit can be a comment mention; the real block
    // always starts at a line begin.
    const lightAt = css.search(/^body\.light\s*\{/m);
    const rootBlock = css.slice(0, lightAt);
    const lightBlock = css.slice(lightAt);
    for (let i = 1; i <= 5; i++) {
      const name = `--git-lane-${i}`;
      assert.ok(new RegExp(`${name}\\s*:`).test(rootBlock), `${name} defined in the dark root block`);
    }
    // Lane 3 carries the light override; the rest of the rotation is
    // theme-invariant and must NOT repeat in the light block.
    assert.match(lightBlock, /--git-lane-3\s*:\s*#994f00/);
    for (const i of [1, 2, 4, 5]) {
      assert.ok(!new RegExp(`--git-lane-${i}\\s*:`).test(lightBlock),
        `--git-lane-${i} is not duplicated in the light block`);
    }
    // log.css keeps its own audited lane values (the orca palette fails
    // herdr's 3:1 contrast gate), so the tokens ship as the shared
    // reference palette and the coverage asserts only their existence.
    const logCss = readFileSync(join(ASSETS, "desktop/git_ui/log.css"), "utf8");
    assert.match(logCss, /--git-log-lane-1:\s*#/,"log lanes stay concrete hex (contrast audit owns them)");
  });

  it("desktop shell defines the --text tokens pane tabs and notes read", () => {
    // panes.css and notes.css reference --text/--text-dim for readable and
    // dimmed text; they alias the theme-aware fg pair so the light mode
    // body.light override keeps working without per-rule redefinition.
    const baseCss = readFileSync(join(ASSETS, "desktop/app_css/base.css"), "utf8");
    assert.match(baseCss, /--text: var\(--fg\);/);
    assert.match(baseCss, /--text-dim: var\(--fg-dim\);/);
    // pane tabs read --text, which now resolves; hover keeps its lift.
    const panesCss = readFileSync(join(ASSETS, "desktop/app_css/panes.css"), "utf8");
    assert.match(panesCss, /\.pane-tab:hover \{[\s\S]*?color: var\(--text\);/);
  });
});
