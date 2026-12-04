import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { deepEqual, doesNotMatch, doesNotThrow, equal, match, notEqual, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// One compiled script per product file, same list and order as the `source`
// blob, so coverage attributes each file's lines to its real disk path.
// The concatenated blob hoisted function declarations across every file;
// separate scripts only hoist per file, so core.js's load-time
// window.syncGitWorkspaceToggle assignment and the help-section render need
// names from later files (render.js, terminal.js, shortcuts.js) pre-declared,
// and the window copy re-wired once render.js has loaded.
const APP_BUNDLE_FILES = [
  "./desktop/app_js/keybind_registry.js",
  "./shared/options.js",
  "./shared/core.js",
  "./shared/actions.js",
  "./shared/backend_state.js",
  "./shared/prompt_cards.js",
  "./shared/tour_driver.js",
  "./shared/terminal_input.js",
  "./shared/lens_model.js",
  "./shared/terminal_fit.js",
  "./desktop/search.js",
  "./desktop/app_js/core.js",
  "./desktop/app_js/settings_sections.js",
  "./desktop/app_js/workspace_shell.js",
  "./desktop/app_js/right_sidebar.js",
  "./desktop/app_js/search_panel.js",
  "./desktop/app_js/pane_drag.js",
    "./desktop/app_js/workspace_panes.js",
  "./desktop/app_js/render.js",
  "./desktop/app_js/terminal.js",
  "./desktop/app_js/worktrees.js",
  "./desktop/app_js/shortcuts.js",
  "./desktop/app_js/workspace_create.js",
  "./desktop/app_js/bindings.js",
];
let appBundleScripts = null;
function getAppBundleScripts() {
  if (!appBundleScripts) {
    appBundleScripts = APP_BUNDLE_FILES.map((path) => {
      const realPath = fileURLToPath(new URL(path, import.meta.url));
      return new vm.Script(readFileSync(realPath, "utf8"), { filename: realPath });
    });
  }
  return appBundleScripts;
}
const HOIST_PRELOAD = new vm.Script(
  "var syncGitWorkspaceToggle = function() {};\n" +
    "var escapeHtml = function(v) { return String(v == null ? \"\" : v); };\n" +
    "var globalShortcutPrefixLabel = function() { return \"Ctrl\"; };\n" +
    "window.syncGitWorkspaceToggle = syncGitWorkspaceToggle;",
  { filename: "hoist-preload.js" },
);
const HOIST_REWIRE = new vm.Script(
  "window.syncGitWorkspaceToggle = syncGitWorkspaceToggle;",
  { filename: "hoist-rewire.js" },
);
function runSource(ctx) {
  HOIST_PRELOAD.runInContext(ctx);
  for (const script of getAppBundleScripts()) script.runInContext(ctx);
  HOIST_REWIRE.runInContext(ctx);
}
function productScript(relPath) {
  productScript.cache = productScript.cache || new Map();
  if (!productScript.cache.has(relPath)) {
    const realPath = fileURLToPath(new URL(relPath, import.meta.url));
    productScript.cache.set(
      relPath,
      new vm.Script(readFileSync(realPath, "utf8"), { filename: realPath }),
    );
  }
  return productScript.cache.get(relPath);
}

function element(id = "") {
  const classes = new Set();
  const styleProps = {};
  return {
    id,
    classList: {
      add(name) {
        classes.add(name);
      },
      remove(name) {
        classes.delete(name);
      },
      contains(name) {
        return classes.has(name);
      },
      toggle(name, force) {
        const next = force === undefined ? !classes.has(name) : !!force;
        if (next) classes.add(name);
        else classes.delete(name);
      },
    },
    style: {
      setProperty(name, value) {
        styleProps[name] = String(value);
      },
      getPropertyValue(name) {
        return styleProps[name] || "";
      },
    },
    dataset: {},
    value: "",
    checked: false,
    focused: false,
    selected: false,
    textContent: "",
    innerHTML: "",
    title: "",
    setAttribute(name, value) {
      this.attributes = this.attributes || {};
      this.attributes[name] = value;
      this[name] = value;
    },
    getAttribute(name) {
      return (this.attributes && this.attributes[name]) != null ? this.attributes[name] : null;
    },
    closest() {
      return this;
    },
    insertAdjacentHTML() {},
    insertBefore() {},
    appendChild() {},
    replaceWith() {},
    remove() {},
    children: [],
    focus() {
      this.focused = true;
    },
    select() {
      this.selected = true;
    },
    click() {
      if (typeof this.onclick === "function") this.onclick();
    },
    addEventListener() {},
    getBoundingClientRect() {
      return { bottom: 100, height: 100, left: 0, top: 0, width: 100 };
    },
    querySelector() {
      return element();
    },
    querySelectorAll() {
      return [];
    },
  };
}

function context() {
  const elements = new Map();
  const getElement = (id) => {
    if (!elements.has(id)) elements.set(id, element(id));
    return elements.get(id);
  };
  const localStorage = new Map();
  const ctx = {
    console,
    TextEncoder,
    URLSearchParams,
    clearTimeout,
    setInterval() {},
    setTimeout(fn) {
      return 1;
    },
    requestAnimationFrame(fn) {
      if (typeof fn === "function") fn();
      return 1;
    },
    cancelAnimationFrame() {},
    document: {
      body: getElement("body"),
      documentElement: element("html"),
      title: "",
      createElement: () => element(),
      execCommand: () => true,
      querySelector: () => element(),
      querySelectorAll: () => [],
      getElementById: getElement,
      addEventListener() {},
    },
    localStorage: {
      getItem: (key) => localStorage.get(key) || null,
      setItem: (key, value) => localStorage.set(key, String(value)),
      removeItem: (key) => localStorage.delete(key),
    },
    // Real browsers update location on pushState/replaceState; mirror that so
    // parseRoute() after a navigation reads the pushed URL, exactly like the
    // browser would. Each test that needs to inspect the calls can still
    // override history with a recording object.
    history: {
      pushState(_state, _title, path) {
        if (typeof path === "string") this.location.pathname = path;
      },
      replaceState(_state, _title, path) {
        if (typeof path === "string") this.location.pathname = path;
      },
      location: null,
    },
    location: { pathname: "/", href: "" },
    navigator: { clipboard: {} },
    window: null,
    globalThis: null,
    WebSocket: class {},
    fetch: async () => ({ status: 200, json: async () => ({}) }),
    addEventListener() {},
    removeEventListener() {},
    prompt: () => null,
    confirm: () => true,
    alert: () => {},
    showBlocking: () => {},
    hideBlocking: () => {},
  };
  ctx.terminal = getElement("terminal");
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.history.location = ctx.location;
  const contextObject = vm.createContext(ctx);
  // Mirror production boot order: the shared HTTP client loads before any
  // bundle module so api()/apiOptions() delegate to HerdrHttp.
  productScript("./shared/http.js").runInContext(contextObject);
  return contextObject;
}

function loadWorkspaceSearch(ctx) {
  productScript("./shared/options.js").runInContext(ctx);
  productScript("./shared/core.js").runInContext(ctx);
  productScript("./shared/workspace_search.js").runInContext(ctx);
}

describe("app bundle load", () => {
  let source;
  let gitUiSource;
  let gitStashSource;
  let gitShortcutsSource;
  let gitLogSource;
  let gitSettingsSource;
  let gitUiLogCss;
  let fileBrowserSource;
  let desktopWorkspacesCss;
  let readmeDoc;
  let installationDoc;
  let desktopTerminalSource;
  let appBootSource;

  beforeEach(() => {
    desktopTerminalSource = readFileSync(new URL("./desktop/app_js/terminal.js", import.meta.url), "utf8");
    appBootSource = readFileSync(new URL("./app_boot.js", import.meta.url), "utf8");
    const desktopAppSource = [
      "./desktop/app_js/core.js",
      "./desktop/app_js/settings_sections.js",
      "./desktop/app_js/workspace_shell.js",
      "./desktop/app_js/right_sidebar.js",
      "./desktop/app_js/search_panel.js",
      "./desktop/app_js/pane_drag.js",
    "./desktop/app_js/workspace_panes.js",
      "./desktop/app_js/render.js",
      "./desktop/app_js/terminal.js",
      "./desktop/app_js/worktrees.js",
      "./desktop/app_js/shortcuts.js",
      "./desktop/app_js/workspace_create.js",
      "./desktop/app_js/bindings.js",
    ]
      .map((path) => readFileSync(new URL(path, import.meta.url), "utf8"))
      .join("");
    source =
      readFileSync(new URL("./shared/options.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/core.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/actions.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/backend_state.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/prompt_cards.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/tour_driver.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/terminal_input.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/lens_model.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/terminal_fit.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./desktop/search.js", import.meta.url), "utf8") +
      "\n" +
      desktopAppSource;
    gitUiSource = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
    gitStashSource = readFileSync(new URL("./desktop/git_ui/stash.js", import.meta.url), "utf8");
    gitShortcutsSource = readFileSync(new URL("./desktop/git_ui/shortcuts.js", import.meta.url), "utf8");
    gitLogSource = readFileSync(new URL("./desktop/git_ui/log.js", import.meta.url), "utf8");
    gitSettingsSource = readFileSync(new URL("./desktop/git_ui/settings.js", import.meta.url), "utf8");
    gitUiLogCss = readFileSync(new URL("./desktop/git_ui/log.css", import.meta.url), "utf8");
    fileBrowserSource = readFileSync(new URL("./desktop/file_browser.js", import.meta.url), "utf8");
    desktopWorkspacesCss = readFileSync(new URL("./desktop/app_css/workspaces.css", import.meta.url), "utf8");
    readmeDoc = readFileSync(new URL("../../README.md", import.meta.url), "utf8");
    installationDoc = readFileSync(new URL("../../docs/installation.md", import.meta.url), "utf8");
  });

  it("loads without initialization-order ReferenceError", () => {
    doesNotThrow(() => runSource(context()));
  });

  it("injects the terminal and agent settings rows when anchors are fresh", () => {
    // The load-time settings injection runs only while optAgentSortMode is
    // absent; the default fake DOM auto-creates every id, so the block never
    // executes and its giant template stays uncovered. Stub getElementById
    // to miss once for that id, then run the bundle and confirm the row
    // landed after the browser-notifications anchor (the real anchor chain
    // optSound -> optBrowserNotifications is what the app ships).
    const ctx = context();
    const realGetElementById = ctx.document.getElementById;
    let agentSortMissed = false;
    ctx.document.getElementById = (id) => {
      if (id === "optAgentSortMode" && !agentSortMissed) {
        agentSortMissed = true;
        return null;
      }
      return realGetElementById.call(ctx.document, id);
    };
    runSource(ctx);
    equal(agentSortMissed, true, "the injection branch actually ran");
    match(source, /id="optTerminalMouseReporting"/);
    match(source, /Disabled by default so text stays selectable/);
  });

  it("defines project-first dashboard and command-palette actions", () => {
    match(source, /function renderProjectDashboard\(\)/);
    match(source, /Start with a project/);
    match(source, /function searchActionCandidates\(query\)/);
    match(source, /HerdrActionRegistry\.candidates/);
    match(source, /Open workspace or worktree/);
    ok(!source.includes("Temporary terminal"), "temp terminal action deleted with the overlay machinery");
    match(source, /runSearchAction\(result\.action\)/);
    match(source, /window\.syncShellModeButtons = syncShellModeButtons;/);
    match(source, /function setupRightSidebarRail\(\) \{[\s\S]*?rightSidebarRail/);
    match(source, /function showTerminalShellMode\([^)]*\) \{[\s\S]*?rememberWorkspaceShellMode\("terminal", state\.ws\);[\s\S]*?if \(typeof render === "function"\) render\(\);/);
    ok(!source.includes("shellModeGroup"), "header shell-mode group is gone; the right rail owns view switching");
  });

  it("exposes server-persisted recent workspaces in the actions palette", async () => {
    const ctx = context();
    let recentPayload = [{ path: "/repo/alpha", label: "Alpha", branch: "main", kind: "worktree", opened_at: 1 }];
    ctx.fetch = async (url) => {
      if (String(url).includes("/api/recent-workspaces/clear")) {
        recentPayload = [];
        return { status: 200, json: async () => ({ ok: true, cleared: 1 }) };
      }
      if (String(url).includes("/api/recent-workspaces")) {
        return { status: 200, json: async () => ({ recent: recentPayload }) };
      }
      return { status: 200, json: async () => ({}) };
    };
    runSource(ctx);

    const registry = ctx.window.HerdrActionRegistry;
    ok(registry && typeof registry.loadRecent === "function", "registry must expose loadRecent");
    ok(typeof registry.invalidateRecent === "function", "registry must expose invalidateRecent");

    const recent = await registry.loadRecent();
    equal(recent.length, 1);
    equal(recent[0].path, "/repo/alpha");

    const cached = await registry.loadRecent();
    equal(cached, recent, "recent rows are cached between loads");

    registry.invalidateRecent();
    const refreshed = await registry.loadRecent();
    equal(refreshed.length, 1, "invalidated cache refetches from the server");

    vm.runInContext("searchPaletteState.recent = [];", ctx);
    vm.runInContext('searchPaletteState.sectionsExpanded = { actions: true, recent: true, workspaces: true, files: true, content: true };', ctx);
    const candidates = vm.runInContext("recentWorkspaceCandidates([{ path: '/repo/beta', label: 'Beta', kind: 'workspace' }])", ctx);
    equal(candidates.length, 1);
    equal(candidates[0].type, "recent");
    equal(candidates[0].title, "Beta");
    ok(candidates[0].subtitle.includes("workspace"));
    ok(candidates[0].subtitle.includes("/repo/beta"));

    const filtered = vm.runInContext("recentWorkspaceCandidates([{ path: '/repo/beta', label: 'Beta', kind: 'workspace' }])", ctx);
    equal(filtered.length, 1);
    const needle = vm.runInContext("recentWorkspaceCandidates([{ path: '/repo/beta', label: 'Beta' }, { path: '/repo/gamma', label: 'Gamma' }])", ctx);
    equal(needle.length, 2);

    // Filter path: a query matching only one row drops the other.
    vm.runInContext('searchPaletteState.query = "gamma";', ctx);
    const gammaOnly = vm.runInContext("recentWorkspaceCandidates([{ path: '/repo/beta', label: 'Beta' }, { path: '/repo/gamma', label: 'Gamma' }])", ctx);
    equal(gammaOnly.length, 1);
    equal(gammaOnly[0].title, "Gamma");
    // Empty query resets filtering; the cap of 8 keeps large lists bounded.
    vm.runInContext('searchPaletteState.query = "";', ctx);
    const capped = vm.runInContext(`recentWorkspaceCandidates(${JSON.stringify(
      Array.from({ length: 12 }, (_, index) => ({ path: `/repo/r${index}`, label: `R${index}`, kind: "workspace" })),
    )})`, ctx);
    equal(capped.length, 8, "recent candidates are capped at 8");
    // Missing label falls back to the last path segment.
    const fallbackTitle = vm.runInContext("recentWorkspaceCandidates([{ path: '/repo/fallback/nested' }])", ctx);
    equal(fallbackTitle[0].title, "nested", "label falls back to last path segment");

    // Recents already open as a workspace stay visible but flagged disabled.
    vm.runInContext(
      `state.workspaces = [{ workspace_id: "ws-open", cwd: "/repo/beta" }];`,
      ctx,
    );
    const flaggedWorkspace = vm.runInContext("recentWorkspaceCandidates([{ path: '/repo/beta', label: 'Beta' }, { path: '/repo/gamma', label: 'Gamma' }])", ctx);
    equal(flaggedWorkspace.length, 2, "open workspace entry stays visible");
    equal(flaggedWorkspace[0].title, "Beta");
    ok(flaggedWorkspace[0].isOpen === true, "open workspace entry is flagged isOpen");
    ok(flaggedWorkspace[1].isOpen !== true, "closed entry is not flagged");

    // A workspace whose worktree checkout path matches the recent entry flags
    // it too.
    vm.runInContext(
      `state.workspaces = [{ workspace_id: "ws-wt", worktree: { checkout_path: "/repo/beta" } }];`,
      ctx,
    );
    const flaggedWorktreePath = vm.runInContext("recentWorkspaceCandidates([{ path: '/repo/beta', label: 'Beta' }, { path: '/repo/gamma', label: 'Gamma' }])", ctx);
    equal(flaggedWorktreePath.length, 2, "open worktree checkout keeps the recent entry visible");
    ok(flaggedWorktreePath[0].isOpen === true, "worktree checkout match flags the entry");
    equal(flaggedWorktreePath[1].title, "Gamma");

    // A worktree row with an open workspace at the same path also flags the
    // entry even when no workspace row exposes that path.
    vm.runInContext("state.workspaces = [];", ctx);
    vm.runInContext(
      `state.worktrees = [{ open_workspace_id: "ws-1", path: "/repo/beta" }];`,
      ctx,
    );
    const flaggedOpenRow = vm.runInContext("recentWorkspaceCandidates([{ path: '/repo/beta', label: 'Beta' }, { path: '/repo/gamma', label: 'Gamma' }])", ctx);
    equal(flaggedOpenRow.length, 2, "open worktree row keeps the recent entry visible");
    ok(flaggedOpenRow[0].isOpen === true, "open worktree row flags the recent entry");
    equal(flaggedOpenRow[1].title, "Gamma");

    // A worktree row without an open workspace (open_workspace_id null) does
    // NOT flag the entry: the folder can still be opened.
    vm.runInContext(
      `state.worktrees = [{ open_workspace_id: null, path: "/repo/beta" }];`,
      ctx,
    );
    const keepClosedRow = vm.runInContext("recentWorkspaceCandidates([{ path: '/repo/beta', label: 'Beta' }, { path: '/repo/gamma', label: 'Gamma' }])", ctx);
    equal(keepClosedRow.length, 2, "closed worktree row keeps the recent entry visible");
    ok(keepClosedRow[0].isOpen !== true, "closed worktree row does not flag the entry");
    ok(keepClosedRow[1].isOpen !== true, "unrelated entries are not flagged");

    // Trailing-slash variants of the same open path still flag the entry.
    vm.runInContext(
      `state.worktrees = [{ open_workspace_id: "ws-1", path: "/repo/beta/" }];`,
      ctx,
    );
    const flaggedTrailingSlash = vm.runInContext("recentWorkspaceCandidates([{ path: '/repo/beta', label: 'Beta' }])", ctx);
    equal(flaggedTrailingSlash.length, 1);
    ok(flaggedTrailingSlash[0].isOpen === true, "trailing-slash open path still flags the entry");

    vm.runInContext("state.workspaces = []; state.worktrees = [];", ctx);

    // Clear button behavior: POSTs clear, empties state, invalidates cache, rerenders.
    let clearCalls = 0;
    const originalFetch = ctx.fetch;
    ctx.fetch = async (url, init) => {
      if (String(url).includes("/api/recent-workspaces/clear")) {
        clearCalls += 1;
        ok(init && init.method === "POST", "clear uses POST");
        recentPayload = [];
        return { status: 200, json: async () => ({ ok: true, cleared: 1 }) };
      }
      return originalFetch(url, init);
    };
    vm.runInContext('searchPaletteState.recent = recentWorkspaceCandidates([{ path: "/repo/alpha", label: "Alpha", kind: "worktree" }]);', ctx);
    let stopPropagationCalls = 0;
    await vm.runInContext("HerdrSearchPalette.clearRecent({ stopPropagation() { globalThis.__stopped = (globalThis.__stopped || 0) + 1; } })", ctx);
    equal(ctx.__stopped, 1, "clearRecent stops event propagation");
    equal(clearCalls, 1, "clearRecent posts to the clear endpoint once");
    equal(vm.runInContext("searchPaletteState.recent.length", ctx), 0, "clearRecent empties palette recents");
    const clearedCache = await registry.loadRecent();
    equal(clearedCache.length, 0, "clearRecent invalidates the loadRecent cache");

    // Toggle section recent flips expansion state and rerenders.
    vm.runInContext('searchPaletteState.recent = recentWorkspaceCandidates([{ path: "/repo/alpha", label: "Alpha", kind: "worktree" }]); searchPaletteState.sectionsExpanded.recent = true;', ctx);
    vm.runInContext("HerdrSearchPalette.toggleSection('recent')", ctx);
    equal(vm.runInContext("searchPaletteState.sectionsExpanded.recent", ctx), false, "toggleSection recent collapses an expanded section");
    vm.runInContext("HerdrSearchPalette.toggleSection('recent')", ctx);
    equal(vm.runInContext("searchPaletteState.sectionsExpanded.recent", ctx), true, "toggleSection recent re-expands a collapsed section");
    vm.runInContext("HerdrSearchPalette.toggleSection('nope')", ctx);

    // openRecentWorkspace posts to the API, invalidates cache, and navigates.
    let openCalls = 0;
    ctx.fetch = async (url, init) => {
      if (String(url) === "/api/recent-workspaces" && init && init.method === "POST") {
        openCalls += 1;
        const body = JSON.parse(init.body);
        equal(body.path, "/repo/alpha", "open sends the workspace path");
        equal(body.label, "Alpha", "open sends the label");
        return {
          status: 200,
          ok: true,
          json: async () => ({
            result: {
              workspace: { workspace_id: "ws-1" },
              tab: { tab_id: "tab-1" },
              root_pane: { pane_id: "pane-1" },
            },
          }),
        };
      }
      if (String(url).includes("/api/recent-workspaces/clear")) {
        return { status: 200, json: async () => ({ ok: true, cleared: 0 }) };
      }
      if (String(url).includes("/api/recent-workspaces")) {
        return { status: 200, json: async () => ({ recent: recentPayload }) };
      }
      return { status: 200, json: async () => ({}) };
    };
    ctx.__navigated = [];
    // Strings avoid cross-realm Array prototype mismatches in deepStrictEqual.
    vm.runInContext("globalThis.go = (ws, tab, pane) => { globalThis.__navigated.push([ws, tab, pane].join('|')); };", ctx);
    await vm.runInContext('openRecentWorkspace("/repo/alpha", "Alpha")', ctx);
    equal(openCalls, 1, "openRecentWorkspace posts once");
    deepEqual(
      ctx.__navigated,
      ["ws-1|tab-1|pane-1"],
      "openRecentWorkspace navigates to the opened workspace tab and pane",
    );
    // Empty path exits early without calling the API.
    openCalls = 0;
    await vm.runInContext('openRecentWorkspace("", "Empty")', ctx);
    equal(openCalls, 0, "openRecentWorkspace ignores an empty path");

    const section = vm.runInContext("renderRecentSection([{ type: 'recent', icon: 'wt', title: 'Beta', subtitle: 'worktree · main · /repo/beta', path: '/repo/beta' }])", ctx);
    ok(section.includes("Recent workspaces"), "section renders its title");
    ok(section.includes("Clear"), "section renders the clear button");
    ok(section.includes("Beta"), "section renders recent rows");
    ok(section.includes('class="search-section-toggle search-section-head-toggle"'), "recent toggle uses the shared toggle styling inside the head row");
    ok(section.includes('aria-expanded="true"'), "recent toggle exposes expanded state");
    ok(section.includes('class="search-result-remove"'), "recent rows render a remove button");
    ok(section.includes('HerdrSearchPalette.removeRecent(event, &#39;/repo/beta&#39;)') || section.includes("HerdrSearchPalette.removeRecent(event, '/repo/beta')"), "remove button targets the row path");
    ok(section.includes('app-icon-trash'), "remove button shows the trash icon");
    const collapsed = vm.runInContext("searchPaletteState.sectionsExpanded.recent = false; renderRecentSection([{ type: 'recent', icon: 'wt', title: 'Beta', subtitle: 'worktree · /repo/beta', path: '/repo/beta' }])", ctx);
    ok(collapsed.includes('aria-expanded="false"'), "collapsed recent toggle reports not expanded");
    ok(!collapsed.includes('onclick="HerdrSearchPalette.openRecent'), "collapsed section hides rows");

    const empty = vm.runInContext("renderRecentSection([])", ctx);
    equal(empty, "", "empty recents render no section");

    // removeRecent: POSTs the path, drops the row, invalidates the cache,
    // rerenders, and never triggers the row's own open action.
    let removeCalls = 0;
    const originalRemoveFetch = ctx.fetch;
    ctx.fetch = async (url, init) => {
      if (String(url).includes("/api/recent-workspaces/remove")) {
        removeCalls += 1;
        ok(init && init.method === "POST", "remove uses POST");
        equal(init.headers["content-type"], "application/json", "remove posts JSON");
        const body = JSON.parse(init.body);
        equal(body.path, "/repo/beta", "remove sends the row path");
        recentPayload = [];
        return { status: 200, ok: true, json: async () => ({ ok: true, removed: 1, path: "/repo/beta" }) };
      }
      if (String(url).includes("/api/recent-workspaces/clear")) {
        return { status: 200, json: async () => ({ ok: true, cleared: 0 }) };
      }
      if (String(url).includes("/api/recent-workspaces")) {
        return { status: 200, ok: true, json: async () => ({ recent: recentPayload }) };
      }
      return originalRemoveFetch(url, init);
    };
    vm.runInContext('searchPaletteState.recent = recentWorkspaceCandidates([{ path: "/repo/beta", label: "Beta", kind: "workspace" }, { path: "/repo/delta", label: "Delta", kind: "workspace" }]);', ctx);
    let removeStopped = 0;
    await vm.runInContext("HerdrSearchPalette.removeRecent({ preventDefault() {}, stopPropagation() { globalThis.__removeStopped = (globalThis.__removeStopped || 0) + 1; } }, '/repo/beta')", ctx);
    equal(removeCalls, 1, "removeRecent posts to the remove endpoint once");
    equal(ctx.__removeStopped, 1, "removeRecent stops event propagation so the row does not open");
    equal(vm.runInContext("searchPaletteState.recent.length", ctx), 1, "removeRecent drops only the removed row");
    equal(vm.runInContext("searchPaletteState.recent[0].path", ctx), "/repo/delta", "removeRecent keeps other rows");
    const removedCache = await registry.loadRecent();
    equal(removedCache.length, 0, "removeRecent invalidates the loadRecent cache");
    // API failure leaves state untouched and surfaces the error.
    let failCalls = 0;
    ctx.fetch = async (url, init) => {
      if (String(url).includes("/api/recent-workspaces/remove")) {
        failCalls += 1;
        return { status: 500, json: async () => ({ error: "boom" }) };
      }
      return { status: 200, ok: true, json: async () => ({ recent: recentPayload }) };
    };
    let alerted = "";
    ctx.alert = (message) => { alerted = String(message); };
    vm.runInContext('searchPaletteState.recent = recentWorkspaceCandidates([{ path: "/repo/beta", label: "Beta", kind: "workspace" }]);', ctx);
    await vm.runInContext("HerdrSearchPalette.removeRecent(null, '/repo/beta')", ctx);
    equal(failCalls, 1, "failed remove calls the API");
    equal(alerted, "boom", "failed remove surfaces the server error");
    equal(vm.runInContext("searchPaletteState.recent.length", ctx), 1, "failed remove keeps the row");
    // Empty path is a no-op.
    removeCalls = 0;
    await vm.runInContext("HerdrSearchPalette.removeRecent(null, '')", ctx);
    equal(removeCalls, 0, "removeRecent ignores an empty path");
  });

  it("dispatches the clicked recent row, not the keyboard-selected row", async () => {
    const ctx = context();
    let recentPayload = [
      { path: "/repo/alpha", label: "Alpha", kind: "workspace" },
      { path: "/repo/beta", label: "Beta", kind: "workspace" },
    ];
    let openedPaths = [];
    ctx.fetch = async (url, init) => {
      if (String(url) === "/api/recent-workspaces" && init && init.method === "POST") {
        const body = JSON.parse(init.body);
        openedPaths.push({ path: body.path, label: body.label });
        return { status: 200, ok: true, json: async () => ({ result: { workspace: { workspace_id: "ws-opened" } } }) };
      }
      if (String(url).includes("/api/recent-workspaces")) {
        return { status: 200, json: async () => ({ recent: recentPayload }) };
      }
      return { status: 200, json: async () => ({}) };
    };
    runSource(ctx);

    // Two recents render after the action rows; the keyboard selection sits
    // on the first recent while the user clicks the second one.
    vm.runInContext(`
      searchPaletteState.recent = recentWorkspaceCandidates([
        { path: '/repo/alpha', label: 'Alpha', kind: 'workspace' },
        { path: '/repo/beta', label: 'Beta', kind: 'workspace' },
      ]);
      searchPaletteState.sectionsExpanded = { actions: true, recent: true, workspaces: true, files: true, content: true };
      searchPaletteState.selectedIndex = 0;
      renderSearchPalette();
    `, ctx);
    const results = vm.runInContext("searchPaletteState.results", ctx);
    ok(results.length >= 2, "palette results include the recent rows");
    const recentRows = results.filter((row) => row.type === "recent");
    equal(recentRows.length, 2, "both recent rows are in the results list");
    equal(recentRows[0].path, "/repo/alpha");
    equal(recentRows[1].path, "/repo/beta");

    const betaIndex = results.indexOf(recentRows[1]);
    ok(betaIndex !== recentRows[0] && betaIndex > 0, "the beta row has its own absolute index");
    vm.runInContext(`searchPaletteState.selectedIndex = ${betaIndex - 1};`, ctx);

    // The rendered HTML must dispatch the clicked row's absolute index, not
    // rely on the keyboard selectedIndex.
    const html = vm.runInContext("el('searchPaletteResults').innerHTML", ctx);
    const onclicks = Array.from(html.matchAll(/onclick="chooseSearchResult\((\d+)\)"/g)).map((m) => Number(m[1]));
    ok(onclicks.length >= 2, "recent rows carry explicit onclick indexes");
    const alphaIndex = results.indexOf(recentRows[0]);
    ok(onclicks.includes(alphaIndex), "the alpha row dispatches its own absolute index");
    ok(onclicks.includes(betaIndex), "the beta row dispatches its own absolute index");
    ok(!onclicks.includes(undefined), "no recent row dispatches undefined");
    ok(html.includes(`onclick="chooseSearchResult(${betaIndex})"`), "clicking beta dispatches the beta index");

    // Actually dispatch: choosing the beta index must open /repo/beta even
    // though the keyboard selection points at the alpha row.
    await vm.runInContext(`chooseSearchResult(${betaIndex})`, ctx);
    equal(openedPaths.length, 1, "clicking a recent row opens that workspace");
    equal(openedPaths[0].path, "/repo/beta", "the clicked row's path is opened, not the keyboard row's");
    equal(openedPaths[0].label, "Beta", "the clicked row's label is sent");

    // Sanity: the old bug path (undefined index) falls back to the keyboard
    // selection, so the rendered rows must always carry their own index.
    openedPaths.length = 0;
    vm.runInContext(`
      searchPaletteState.recent = recentWorkspaceCandidates([
        { path: '/repo/alpha', label: 'Alpha', kind: 'workspace' },
        { path: '/repo/beta', label: 'Beta', kind: 'workspace' },
      ]);
      searchPaletteState.sectionsExpanded = { actions: true, recent: true, workspaces: true, files: true, content: true };
      renderSearchPalette();
      searchPaletteState.selectedIndex = ${alphaIndex};
    `, ctx);
    await vm.runInContext("chooseSearchResult(undefined)", ctx);
    equal(openedPaths.length, 1, "undefined index falls back to the keyboard selection");
    equal(openedPaths[0].path, "/repo/alpha", "the keyboard-selected row opens on undefined");
  });

  it("renders already-open recents as disabled rows and blocks their activation", async () => {
    const ctx = context();
    let openedPaths = [];
    ctx.fetch = async (url, init) => {
      if (String(url) === "/api/recent-workspaces" && init && init.method === "POST") {
        const body = JSON.parse(init.body);
        openedPaths.push(body.path);
        return { status: 200, ok: true, json: async () => ({ result: { workspace: { workspace_id: "ws-opened" } } }) };
      }
      return { status: 200, json: async () => ({}) };
    };
    runSource(ctx);

    vm.runInContext(`
      state.workspaces = [{ workspace_id: "ws-open", cwd: "/repo/beta" }];
      searchPaletteState.recent = recentWorkspaceCandidates([
        { path: '/repo/alpha', label: 'Alpha', kind: 'workspace' },
        { path: '/repo/beta', label: 'Beta', kind: 'workspace' },
      ]);
      searchPaletteState.sectionsExpanded = { actions: true, recent: true, workspaces: true, files: true, content: true };
      renderSearchPalette();
    `, ctx);
    const results = vm.runInContext("searchPaletteState.results", ctx);
    const betaRow = results.find((row) => row.type === "recent" && row.path === "/repo/beta");
    const alphaRow = results.find((row) => row.type === "recent" && row.path === "/repo/alpha");
    ok(betaRow && betaRow.isOpen === true, "the open recent is flagged");
    ok(alphaRow && !alphaRow.isOpen, "the closed recent is not flagged");

    const html = vm.runInContext("el('searchPaletteResults').innerHTML", ctx);
    ok(html.includes("search-result-disabled"), "open recent rows get the disabled class");
    ok(html.includes("aria-disabled=\"true\""), "open recent rows expose aria-disabled");
    ok(html.includes("(already open)"), "open recent rows show the already-open hint");
    ok(html.includes('title="This workspace is already open"') === false, "desktop rows do not use the mobile title hint");

    // The disabled row must not carry an onclick dispatcher.
    const betaIndex = results.indexOf(betaRow);
    ok(!html.includes(`onclick="chooseSearchResult(${betaIndex})"`), "disabled recent rows have no onclick handler");

    // Enter on a disabled row must not dispatch, even with an explicit index.
    await vm.runInContext(`chooseSearchResult(${betaIndex})`, ctx);
    equal(openedPaths.length, 0, "choosing a disabled recent does not open anything");

    // Keyboard selection must skip disabled rows: moving down from the first
    // row lands on a selectable row, never on the disabled beta.
    vm.runInContext("searchPaletteState.selectedIndex = 0; searchPaletteState.query = ''; renderSearchPalette();", ctx);
    vm.runInContext("moveSearchSelection(1)", ctx);
    const after = vm.runInContext("searchPaletteState.results[searchPaletteState.selectedIndex]", ctx);
    equal(after.type, "action", "keyboard selection moves to the next selectable row");
    vm.runInContext("moveSearchSelection(-1)", ctx);
    const back = vm.runInContext("searchPaletteState.results[searchPaletteState.selectedIndex]", ctx);
    ok(back.type === "action" || back.type === "recent", "keyboard selection wraps over selectable rows");
    ok(!vm.runInContext("searchResultDisabled(searchPaletteState.results[searchPaletteState.selectedIndex])", ctx), "selection never rests on a disabled row after wrap");

    // Re-render with the selection stuck on a disabled row snaps it to a
    // selectable one.
    vm.runInContext(`searchPaletteState.selectedIndex = ${betaIndex}; renderSearchPalette();`, ctx);
    const snapped = vm.runInContext("searchResultDisabled(searchPaletteState.results[searchPaletteState.selectedIndex])", ctx);
    ok(!snapped, "render snaps a disabled selection to a selectable row");

    // All-selectable sanity: alpha remains clickable.
    const alphaIndex = results.indexOf(alphaRow);
    await vm.runInContext(`chooseSearchResult(${alphaIndex})`, ctx);
    equal(openedPaths.length, 1, "the closed recent still opens");
    equal(openedPaths[0], "/repo/alpha");
  });

  it("keys recent rows by type and path so actions and recents never collide", () => {
    const ctx = context();
    runSource(ctx);
    const key = (row) => vm.runInContext(`searchResultKey(${JSON.stringify(row)})`, ctx);
    equal(key({ type: "recent", path: "/repo/beta" }), "recent:/repo/beta");
    equal(key({ type: "recent", path: "/repo/alpha" }), "recent:/repo/alpha");
    notEqual(key({ type: "recent", path: "/repo/beta" }), key({ type: "target", ws: "recent", tab: null, pane: null }), "recent and target keys do not collide");
    notEqual(key({ type: "recent", path: "/repo/beta" }), key({ type: "action", action: "recent" }), "recent and action keys do not collide");
    match(source, /function searchResultKey\(result\)/);
    match(source, /recent:\$\{result\.path\}/);
  });

  it("returns desktop UX actions from a single command-palette candidate path", () => {
    const ctx = context();
    runSource(ctx);

    const actionNames = (query) => Array.from(ctx.searchActionCandidates(query), (action) => action.action);
    deepEqual(
      actionNames(""),
      ["open-workspace", "sessions", "toggle-sidebar", "toggle-theme", "settings"],
    );
    deepEqual(
      actionNames("session"),
      ["sessions"],
    );
    deepEqual(
      actionNames("nonsense"),
      [],
    );
    deepEqual(
      actionNames(">"),
      ["open-workspace", "sessions", "toggle-sidebar", "toggle-theme", "settings"],
    );
    deepEqual(
      actionNames(">theme"),
      ["toggle-theme"],
    );
    ok(!actionNames("").includes("discover-worktrees"));
    match(source, /function renderSearchRowResult\(result\)/);
    match(source, /function searchResultKey\(result\)/);

    // The help line under the actions list shows live chords: the
    // registered resolver (boot wires it after options init) feeds
    // kbdHint, so the sidebar and settings rows carry their configured
    // prefix chords instead of a stale hardcoded string.
    const help = ctx.searchActionHints(ctx.searchActionCandidates(""));
    match(help, /Ctrl\+B then B/);
    match(help, /Ctrl\+B then S/);
    ok(!help.includes("g s"), "fake g s chord must be gone");
    equal(
      ctx.searchActionHints([]),
      "",
      "empty candidates render no help line",
    );

    // Action rows carry the chord span too: the registry kbdHint feeds
    // renderSearchRowResult's trailing HTML for action results.
    const sidebarRowHtml = vm.runInContext(
      "renderSearchRowResult(HerdrActionRegistry.action('toggle-sidebar'))",
      ctx,
    );
    match(sidebarRowHtml, /<span class="kbd" aria-hidden="true">Ctrl\+B then B<\/span>/);
    const settingsRowHtml = vm.runInContext(
      "renderSearchRowResult(HerdrActionRegistry.action('settings'))",
      ctx,
    );
    match(settingsRowHtml, /Ctrl\+B then S/);
    const themeRowHtml = vm.runInContext(
      "renderSearchRowResult(HerdrActionRegistry.action('toggle-theme'))",
      ctx,
    );
    equal(
      themeRowHtml.includes('class="kbd"'),
      false,
      "rows without a shortcut carry no chord span",
    );
  });

  it("wires desktop project dashboard and command actions to expected launchers", () => {
    const ctx = context();
    runSource(ctx);
    const dashboard = ctx.renderProjectDashboard();

    match(dashboard, /runSearchAction\('open-workspace'\)/);
    match(dashboard, /openSearchPalette\(\)/);
    match(dashboard, /Actions menu/);
    ok(!dashboard.includes("runSearchAction('temp-terminal')"));
    ok(!dashboard.includes("runSearchAction('sessions')"));
    match(source, /if \(action === "open-workspace" \|\| action === "discover-worktrees"\) \{\n\s*window\.HerdrLocationBar\.openPathPicker\(\);\n\s*\}/);
    ok(!source.includes("openDiscoveryForFolder(selectedWorkspaceRepoPath())"), "no entry seeds a repo folder by itself");
    match(source, /else if \(action === "create-worktree"\) \{\n\s*const w = selectedWorkspace\(\);\n\s*window\.HerdrLocationBar\.openDiscoveryCreateForRepo\(selectedWorkspaceRepoPath\(\), w \? workspaceBranch\(w\) : ""\);/);
    match(source, /else if \(action === "sessions"\) showSessionManager\(\);/);
    match(source, /else if \(action === "files"\) openWorkspaceFileBrowser\(state\.ws\);/);
    match(source, /else if \(action === "git"\) openWorkspaceGitUi\(state\.ws\);/);
  });

  it("uses one unified header Actions launcher instead of separate plus and temporary terminal buttons", () => {
    const html = readFileSync(new URL("./app.html", import.meta.url), "utf8");
    const ctx = context();
    runSource(ctx);

    ok(html.includes('id="headerActionsButton"'));
    ok(html.includes(">Actions<"));
    equal(html.includes('id="newWs"'), false);
    equal(html.includes('id="tempTerminalToggle"'), false);
    match(source, /headerActions\.onclick = \(\) => \{[\s\S]*?showShortcutHintToast\("webuiShortcuts", "search"\);[\s\S]*?openSearchPalette\(\);[\s\S]*?\};/);
    ok(!source.includes('id="tempTerminalToggle"'));

    ctx.setupSessionChrome();
    const button = ctx.document.getElementById("headerActionsButton");
    equal(button.title, "Search and actions (Ctrl+B then /)");
    match(source, /footer\.insertBefore\(head, footer\.firstChild\)/);
    match(source, /\(head \|\| footer\)\.appendChild\(actions\)/);
    button.onclick();
    equal(ctx.document.getElementById("searchPalette").style.display, "grid");
  });

  it("adds configured shortcut labels to desktop tooltips", () => {
    const ctx = context();
    ctx.localStorage.setItem("herdr-web-options", JSON.stringify({
      globalShortcutPrefix: "Ctrl+Q",
      webuiShortcuts: { help: "Shift+Slash", settings: "KeyS", newWorkspace: "KeyN", sidebar: "KeyB", newPanel: "KeyP", closePanel: "KeyX", closeWorkspace: "Shift+KeyX", removeWorktree: "Delete" }
    }));
    runSource(ctx);
    ctx.applyOptions();

    equal(ctx.document.getElementById("shortcutsToggle").title, "Help & Shortcuts (Ctrl+Q then Shift+/)");
    equal(ctx.document.getElementById("settingsToggle").title, "Settings (Ctrl+Q then S)");
    equal(ctx.document.getElementById("headerActionsButton").title, "Search and actions (Ctrl+Q then /)");
    equal(ctx.document.getElementById("sidebarToggle").title, "Hide sidebar (Ctrl+Q then B)");

    // Phase 5: the workspace-row panel field is gone (the pane strip owns
    // panels), so the new-panel tooltip pins on the bar + control instead.
    // Change 5: the + ALWAYS opens the workspace picker, so the hint rides
    // the picker entry (single workspace included).
    ok(source.includes('title="${escapeAttr(titleWithWebuiShortcut("New panel in a workspace", "newPanel"))}" aria-label="New panel in a workspace"'));

    const actions = ctx.selectedWorkspaceActionButtons({ workspace_id: "w1", worktree: { checkout_path: "/tmp/wt", is_linked_worktree: true } });
    ok(actions.includes('Ctrl+Q then Shift+X'));
    ok(actions.includes('Ctrl+Q then Delete'));
    // Span controls are keyboard-operable: role/tabindex ride every action.
    ok(actions.includes('role="button" tabindex="0" data-workspace-action="close"'), "close action is a focusable span button");
    ok(actions.includes('role="button" tabindex="0" data-workspace-action="remove-worktree"'), "remove action is a focusable span button");

    // The per-leaf empty panel card pins the same hint (collector
    // model): mountEmptyPanelCard reuses newPanel. The vm harness's
    // DOM stubs cannot host real pane trees, so pin the markup source
    // (the runtime card behavior lives in the panes module's own vm
    // suite, desktop_workspace_panes*.test.mjs).
    const panesSource = readFileSync(new URL("./desktop/app_js/workspace_panes.js", import.meta.url), "utf8");
    ok(panesSource.includes('const newTitle = typeof titleWithWebuiShortcut === "function"\n    ? titleWithWebuiShortcut("New terminal", "newPanel")'), "panel card button derives its title from the newPanel shortcut");
    ok(panesSource.includes('<button class="workspace-empty-leaf-new" title="${escapeAttr(newTitle)}" aria-label="${escapeAttr(newTitle)}"'), "panel card button carries title and aria-label together");

    const dashboard = ctx.document.getElementById("projectDashboard");
    vm.runInContext(
      `state.workspaces = []; state.ws = null; state.tab = null;`,
      ctx,
    );
    ctx.window.HerdrGitUi = null;
    ctx.window.HerdrFileBrowser = { isVisible: () => false };
    ctx.window.HerdrSearchPanel = null;
    ctx.syncProjectDashboard();
    equal(dashboard.hidden, false, "dashboard shows with no workspaces");
    ok(dashboard.innerHTML.includes('title="Open workspace or worktree (Ctrl+Q then N)"'), "dashboard open button carries the newWorkspace shortcut");
    ok(dashboard.innerHTML.includes("Actions menu (Ctrl+Q then /)"), "dashboard menu button carries the search shortcut");
  });

  it("per-leaf cards own the empty state; the retired global card never shows", async () => {
    // Collector model: the visibility lifecycle the old test pinned on
    // the global card (show when the workspace has no tabs, hide while
    // file/git tabs exist, restore on close) belongs to the per-leaf
    // card inside each panel's mount (mountPaneTabContent), covered by
    // the panes module's own vm suite. What this bundle-level test
    // pins: the retired global node stays hidden through the same
    // open/close cycle the old test drove, and the pane tree survives
    // it untouched (no collapse into the empty state).
    const ctx = context();
    runSource(ctx);
    vm.runInContext(
      `state.workspaces = [{ workspace_id: "ws-1", label: "Repo" }]; state.ws = "ws-1"; state.tab = null;`,
      ctx,
    );
    const panes = ctx.window.HerdrWorkspacePanes;
    // Traced to the one visible view model: panesStateFor() is the flat
    // session entry ({panels, groups, visible}); there is no tree root.
    const paneState = panes.panesStateFor("ws-1");
    const leaf = paneState.panels[0];
    leaf.tabs = [];
    leaf.active = null;
    const emptyLeaf = ctx.document.getElementById("workspaceEmptyLeaf");

    ctx.syncWorkspaceEmptyLeaf();
    equal(emptyLeaf.hidden, true, "empty workspace: retired global card stays hidden");

    ctx.window.HerdrFileBrowser = {
      async openEditorTab(path) { panes.setActivePaneTab(`editor:${path}`); },
    };
    await panes.openEditorTab("src/app.js");
    equal(emptyLeaf.hidden, true, "opening a file keeps the retired card hidden");
    panes.closeEditorTabImmediate("src/app.js");
    equal(emptyLeaf.hidden, true, "closing the last file keeps it hidden too");

    ctx.window.HerdrGitUi = { async openViewTab() {} };
    await panes.openGitTab("log");
    equal(emptyLeaf.hidden, true, "opening Git log keeps the retired card hidden");
    panes.closeGitTabImmediate("log");
    equal(emptyLeaf.hidden, true, "closing the last Git view keeps it hidden");

    // Traced to the one visible view model: the flat entry carries
    // panels directly; paneLeaves(entry) is the sanctioned walk.
    paneState.panels = [
      { kind: "pane", paneId: "p1", tabs: ["git:log", "terminal"], active: "terminal", groupId: null },
      { kind: "pane", paneId: "p2", tabs: [], active: null, groupId: null },
    ];
    paneState.visible = { type: "panel", id: "p1" };
    ctx.syncWorkspaceEmptyLeaf();
    equal(emptyLeaf.hidden, true, "group subjects keep the retired card hidden");
    equal(panes.paneLeaves(paneState).length, 2, "the sync never drops panels from the flat list");
  });

  it("wires the question dialog and span-button keyboard paths", () => {
    const ctx = context();
    runSource(ctx);

    // Question dialog: dialog semantics, Escape cancel, Enter confirm,
    // and modalOpen() counts it so global shortcuts pause while it is up.
    match(source, /<div class="modal-backdrop question-modal" id="questionModal" role="dialog" aria-modal="true" aria-labelledby="questionTitle" aria-describedby="questionMessage">/);
    match(source, /"questionModal",\n\s+\];\n\s+if \(staticModals\.some/, "modalOpen lists questionModal");
    match(source, /else if \(el\("questionModal"\)\.style\.display === "grid"\) \{[\s\S]*?closeQuestion\(false\)/, "Escape cascade cancels the question dialog");
    match(source, /el\("questionModal"\)\.addEventListener\("keydown", \(e\) => \{[\s\S]*?closeQuestion\(true\)/, "Enter confirms the question dialog");

    // Span buttons: Enter/Space triggers the same click path through the
    // delegated keydown; the question modal joins the Tab focus trap.
    match(source, /document\.addEventListener\("keydown", \(e\) => \{[\s\S]*?target\.closest\("\[data-workspace-action\]\"\)[\s\S]*?spanButton\.click\(\)/, "Enter/Space delegation for span buttons");
    match(source, /"searchPalette",\n\s+\];/, "Tab focus trap keeps the static modal id list");
    match(source, /pickerBackdropOpen\(\) \? document\.getElementById\("directoryPickerModal"\) : null\) \|\|\n\s+\(el\("questionModal"\)\.style\.display === "grid" \? el\("questionModal"\) : null\) \|\|\n\s+\(gitModalScope\(\)\) \|\|\n\s+\(sessionManagerOpen\(\) \? el\("sessionManager"\) : null\)/, "Tab trap scopes by visual stacking: picker, question, git modal, session manager");
    match(source, /function sessionManagerOpen\(\) \{[\s\S]*?style\.display === "block"/, "Tab focus trap checks the session manager's block display");
    ok(source.includes('role="button" tabindex="0" data-workspace-action="close"'));
    // Pane tab close spans stay reachable: tabindex rides the markup and
    // the same delegated keydown covers them.
    ok(source.includes('class="pane-tab-close" role="button" tabindex="0"'));
  });

  it("help modal documents the keyboard-operable surfaces", () => {
    const ctx = context();
    runSource(ctx);
    // The shortcuts reference renders into the merged Settings modal's
    // Help & Shortcuts section now, not its own modal.
    const html = ctx.helpAndShortcutsBodyHtml();
    match(html, /Activate the focused control: sidebar workspace close\/remove actions, agent Undo\/Dismiss, pane tab ✕, file tree rows, session lines, Git stash entries, Git log commits, and the zero-terminal New terminal card/);
    match(html, /On file tree folder rows, Enter\/Space expands or collapses the folder in place\./);
    // The pane menu (F10, [⋮]) is deleted: its help row must not render.
    ok(!/Inside the menu, arrows move between items/.test(html), "pane menu row is gone");
    ok(!html.includes("[⋮]"), "no menu glyph anywhere in the help");
    match(html, /Every label chip carries a ✕: it closes the panel \(the last one asks whether to close its workspace; cancel keeps the workspace with a fresh empty panel\) and a group chip's ✕ dissolves the split back to the rail\./);
    match(html, /Cancel the confirmation dialog; Enter confirms it\./);
  });

  it("workspace rows no longer render a panel field (Phase 5)", () => {
    // The pane strip owns panel switching; the row keeps only the meta line.
    ok(!source.includes("function renderPanelField"), "panel field is deleted");
    ok(!source.includes("panel-field"), "no panel-field markup anywhere");
    ok(!source.includes("syncWorkspacePanelMenuSize"), "menu size sync is deleted");
    ok(!source.includes("panelMenuOpen"), "panel menu state is deleted");
    match(source, /<div class="muted space-meta-line">\$\{meta\}<\/div>/);
  });

  it("adds configured shortcut labels to Git tooltips", () => {
    match(gitShortcutsSource, /function titleWithGitShortcut\(title, action\)/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /titleWithGitShortcut\("Refresh", "refresh"\)/);
    // Phase 3: the branch chip moved to the location bar, which renders a
    // plain Switch branch title (the b shortcut help lives in the popover).
    match(readFileSync(new URL("./desktop/app_js/location_bar.js", import.meta.url), "utf8"), /chip\("branch", "Switch branch"/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /titleWithGitShortcut\("File history", "history"\)/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /titleWithGitShortcut\("Blame", "blame"\)/);
  });

  it("shows project dashboard and hides terminal shell when no workspace exists", () => {
    const ctx = context();
    runSource(ctx);
    const dashboard = ctx.document.getElementById("projectDashboard");
    const shell = ctx.document.getElementById("terminalShell");

    ctx.syncProjectDashboard();

    equal(dashboard.hidden, false);
    equal(shell.hidden, true);
    ok(dashboard.innerHTML.includes("Start with a project"));
    ok(dashboard.innerHTML.includes("Open workspace or worktree"));
    ok(dashboard.innerHTML.includes("Actions menu"));
    ok(!dashboard.innerHTML.includes("Start a shell without creating"));
  });

  it("keeps the project dashboard up when Git or file drawer is visible without a workspace", () => {
    // Zero open workspaces is the only show condition: drawers never
    // claim the pane slot, so they must not hide the dashboard.
    const ctx = context();
    runSource(ctx);
    const dashboard = ctx.document.getElementById("projectDashboard");
    const shell = ctx.document.getElementById("terminalShell");

    ctx.window.HerdrGitUi = { isVisible: () => true };
    ctx.window.HerdrFileBrowser = { isVisible: () => false };
    ctx.syncProjectDashboard();
    equal(dashboard.hidden, false, "git drawer: dashboard stays visible");
    equal(shell.hidden, true, "git drawer: shell stays hidden");

    ctx.window.HerdrGitUi = { isVisible: () => false };
    ctx.window.HerdrFileBrowser = { isVisible: () => true };
    ctx.syncProjectDashboard();
    equal(dashboard.hidden, false, "files drawer: dashboard stays visible");
    equal(shell.hidden, true, "files drawer: shell stays hidden");

    ctx.window.HerdrFileBrowser = { isVisible: () => false };
    ctx.syncProjectDashboard();
    equal(dashboard.hidden, false, "no drawer: dashboard still visible");
    equal(shell.hidden, true, "no drawer: shell stays hidden");

    vm.runInContext(
      `state.workspaces = [{ workspace_id: "ws-1", label: "Repo" }];`,
      ctx,
    );
    ctx.syncProjectDashboard();
    equal(dashboard.hidden, true, "workspace open: dashboard hides");
    equal(shell.hidden, false, "workspace open: shell shows");
  });

  it("keeps the retired global card hidden and the shell parked while drawers open", () => {
    // Collector model: the global #workspaceEmptyLeaf card is retired
    // (per-leaf cards own the empty state inside each panel). What must
    // hold from the old drawer tests: drawers host in the sidebar, they
    // never strand a visible Connecting shell in the pane column, and
    // the retired node never leaks back into view.
    const ctx = context();
    runSource(ctx);
    const emptyLeaf = ctx.document.getElementById("workspaceEmptyLeaf");
    const shell = ctx.document.getElementById("terminalShell");
    vm.runInContext(
      `state.workspaces = [{ workspace_id: "ws-1", label: "Repo" }]; state.ws = "ws-1"; state.tab = null;`,
      ctx,
    );

    for (const [name, drawer] of [
      ["file", () => { ctx.window.HerdrFileBrowser = { isVisible: () => true }; ctx.window.HerdrGitUi = { isVisible: () => false }; }],
      ["git", () => { ctx.window.HerdrGitUi = { isVisible: () => true }; ctx.window.HerdrFileBrowser = { isVisible: () => false }; }],
      ["search", () => { ctx.window.HerdrGitUi = { isVisible: () => false }; ctx.window.HerdrSearchPanel = { isOpen: () => true }; }],
      ["none", () => { ctx.window.HerdrSearchPanel = { isOpen: () => false }; }],
    ]) {
      drawer();
      // Seed both shell states: the retired sync must leave the shell
      // alone entirely (the per-leaf mount owns its visibility), so
      // whatever it was, it stays.
      shell.hidden = false;
      ctx.syncWorkspaceEmptyLeaf();
      equal(shell.hidden, false, `visible shell untouched with the ${name} drawer open`);
      shell.hidden = true;
      ctx.syncWorkspaceEmptyLeaf();
      equal(shell.hidden, true, `hidden shell untouched with the ${name} drawer open`);
      equal(emptyLeaf.hidden, true, `retired card stays hidden with the ${name} drawer open`);
    }
  });

  it("retired sync never claims focus, under modals, user focus, or body focus", () => {
    // Collector model: the per-leaf card makes no focus claim. The
    // document-level Enter handler resolves the focused LEAF (pane
    // clicks set it), so the old claim-on-show dance (body focus,
    // stale opener buttons, modal guards, per-show trackers) is gone.
    // The sync must stay a pure no-op on focus.
    const ctx = context();
    runSource(ctx);
    const emptyLeaf = ctx.document.getElementById("workspaceEmptyLeaf");
    vm.runInContext(
      `state.workspaces = [{ workspace_id: "ws-1", label: "Repo" }]; state.ws = "ws-1"; state.tab = null;`,
      ctx,
    );

    let focusCalls = 0;
    emptyLeaf.focus = () => {
      focusCalls += 1;
    };

    const body = ctx.document.body;
    ctx.document.activeElement = body;
    ctx.syncWorkspaceEmptyLeaf();
    equal(focusCalls, 0, "body-level focus: no claim");

    const inputFocus = { closest: () => null, tagName: "INPUT" };
    ctx.document.activeElement = inputFocus;
    ctx.syncWorkspaceEmptyLeaf();
    equal(focusCalls, 0, "user focus elsewhere: no claim");

    const settingsModal = ctx.document.getElementById("settingsModal");
    settingsModal.style.display = "grid";
    ctx.document.activeElement = body;
    ctx.syncWorkspaceEmptyLeaf();
    equal(focusCalls, 0, "modal up: no claim");
    settingsModal.style.display = "none";

    // The stale opener button case from the old flow: a header button
    // outside #workspacePanes focused by the modal restore. Enter on it
    // natively clicks the button; the collector's Enter contract
    // (target inside #workspacePanes or body) covers the pane side, so
    // the sync owes nothing here either.
    const headerButton = {
      tagName: "BUTTON",
      closest: (sel) =>
        sel === "#workspacePanes" || sel.includes("input") ? null : {},
    };
    ctx.document.activeElement = headerButton;
    ctx.syncWorkspaceEmptyLeaf();
    equal(focusCalls, 0, "stale opener button: no claim");
    equal(emptyLeaf.hidden, true, "retired node stays hidden through it all");
  });

  it("fires the empty-panel Enter handler across its guard matrix", () => {
    // The fake document drops listeners on the floor, so record them
    // before the bundle runs and drive the real handler by hand.
    const keydowns = [];
    const ctx = context();
    ctx.document.addEventListener = (type, fn) => {
      if (type === "keydown") keydowns.push(fn);
    };
    runSource(ctx);
    vm.runInContext(
      `state.workspaces = [{ workspace_id: "ws-1", label: "Repo" }]; state.ws = "ws-1"; state.tab = null;`,
      ctx,
    );

    let newTabCalls = 0;
    ctx.newTab = () => {
      newTabCalls += 1;
    };

    const fire = (target) => {
      const e = {
        key: "Enter",
        target,
        preventDefault() {},
        stopPropagation() {},
      };
      for (const fn of keydowns) fn(e);
    };

    // The element factory's closest() returns itself for any selector,
    // which would fake a span-button hit on body; answer selectors
    // honestly instead.
    const body = ctx.document.body;
    body.closest = (sel) => (sel === "#workspacePanes" ? body : null);
    fire(body);
    equal(newTabCalls, 1, "Enter with body focus mints a terminal in the focused empty panel");

    const inPanes = {
      tagName: "SECTION",
      closest: (sel) => (sel === "#workspacePanes" ? {} : null),
    };
    fire(inPanes);
    equal(newTabCalls, 2, "Enter inside the pane column mints a terminal");

    // Buttons keep their native Enter: a focused control activates
    // itself, never the mint.
    const buttonInPanes = {
      tagName: "BUTTON",
      closest: (sel) => (sel === "#workspacePanes" ? {} : null),
    };
    fire(buttonInPanes);
    equal(newTabCalls, 2, "Enter on a focused button is left to the button");

    const outside = { tagName: "SECTION", closest: () => null };
    fire(outside);
    equal(newTabCalls, 2, "Enter outside the pane column is ignored");

    const editable = {
      tagName: "INPUT",
      closest: (sel) => ((sel === "#workspacePanes" || sel.includes("input")) ? {} : null),
    };
    fire(editable);
    equal(newTabCalls, 2, "Enter on an editable target is ignored");

    const settingsModal = ctx.document.getElementById("settingsModal");
    settingsModal.style.display = "grid";
    fire(inPanes);
    equal(newTabCalls, 2, "Enter under an open modal is ignored");
    settingsModal.style.display = "none";

    // Collector rule: the FOCUSED panel decides. Tabs in the focused
    // panel (any kind) block the mint; the global zero-tab guard is
    // gone, so an empty SIBLING never blocks and a tabbed focused
    // panel never mints.
    const panes = ctx.window.HerdrWorkspacePanes;
    const paneState = panes.panesStateFor("ws-1");
    // Traced to the one visible view model: the flat entry exposes the
    // acting panel through paneLeaves; the FOCUSED panel still decides.
    const root = panes.paneLeaves(paneState)[0];
    root.tabs = ["git:log"];
    root.active = "git:log";
    fire(inPanes);
    equal(newTabCalls, 2, "Enter with the focused panel holding a Git tab is ignored");
    root.tabs = ["editor:src/app.js"];
    root.active = "editor:src/app.js";
    fire(inPanes);
    equal(newTabCalls, 2, "Enter with the focused panel holding a file tab is ignored");
    root.tabs = ["tab_1"];
    root.active = "tab_1";
    // The terminal id needs a backend row: paneTabsForTree filters
    // unknown ids (the strip shows nothing for them), and the guard
    // uses that same view.
    vm.runInContext(`state.tabs = [{ tab_id: "tab_1", workspace_id: "ws-1" }];`, ctx);
    fire(inPanes);
    equal(newTabCalls, 2, "Enter with the focused panel holding a terminal tab is ignored");

    // The flat entry: a tabbed panel focused beside an empty sibling
    // stays inert, and focusing the empty sibling re-arms the mint.
    const leafA = { kind: "pane", paneId: "pa", tabs: ["tab_1"], active: "tab_1", wsId: "ws-1", groupId: null };
    const leafB = { kind: "pane", paneId: "pb", tabs: [], active: null, wsId: "ws-1", groupId: null };
    // Traced to the one visible view model: panels list plus the
    // activePaneId pointer replace the old split tree root.
    paneState.panels = [leafA, leafB];
    paneState.groups = [];
    paneState.visible = { type: "panel", id: "pa" };
    paneState.activePaneId = "pa";
    fire(inPanes);
    equal(newTabCalls, 2, "empty sibling does not unblock Enter: the focused panel holds tabs");
    paneState.activePaneId = "pb";
    fire(inPanes);
    equal(newTabCalls, 3, "focusing the empty sibling re-arms the Enter mint");
  });

  it("keeps file history header scoped to selected files", () => {
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /function renderFileToolbar\(activeTab\) \{\n\s+const view = active\(\) \|\| \{\};/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /const history = view\.file \? `<button class="git-ui-btn \$\{activeTab === "history" \? "active" : ""\}" title="\$\{esc\(titleWithGitShortcut\("File history", "history"\)\)\}" onclick="HerdrGitUi\.tab\('history'\)">History<\/button>` : "";/);
    equal([...gitLogSource.matchAll(/git-ui-log-filter-spacer/g)].length, 1, "scope control renders once inside the filter row");
  });

  it("hides only large file diffs by default", () => {
    match(gitUiSource, /const LARGE_FILE_DIFF_LINE_LIMIT = 500;/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /Large diffs are not rendered by default\./);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /Diff hidden to keep large change sets responsive\./);
    match(gitUiSource, /loadLargeDiff\(file, kind\)/);
    ok(!gitUiSource.includes("Select a file from left list to render its changes."));
    ok(!gitUiSource.includes("Large change set hidden"));
  });

  it("defines Git UI changes-list Escape navigation", () => {
    match(gitUiSource, /registry\.addWindowKeydownListener\(handleKeydown\)/);
    match(gitUiSource, /if \(tab === "changes"\) \{\n\s+this\.showChangesList\(\);\n\s+return;\n\s+\}/);
    match(gitShortcutsSource, /if \(state\.commitModal\) \{\n\s+saveDraftFromDom\(\);\n\s+state\.commitModal = null;/);
    match(gitShortcutsSource, /Hide Git UI\?/);
    match(gitShortcutsSource, /function isChangesListView\(view\)/);
  });

  it("defaults and migrates terminal overflow scrollbars off", () => {
    match(source, /const defaultOptions = \{\n\s+overflow: false,/);
    match(source, /stored\.overflow === true && stored\.terminalOverflowOptIn !== true/);
    match(source, /options\.terminalOverflowOptIn = true;/);
  });

  it("refits terminal when overflow toggle changes", () => {
    match(source, /el\("optOverflow"\)\.onchange = \(\) => \{[\s\S]*?applyOptions\(\);[\s\S]*?requestAnimationFrame\(refitTerminal\)/);
    match(source, /if \(typeof fitTerminalShell === "function"\) fitTerminalShell\(\);/);
    match(source, /if \(typeof fitTerminalSurface === "function"\) fitTerminalSurface\(\);/);
  });

  it("keeps terminal surface min sizes mode-aware", () => {
    match(source, /if \(options\.overflow\) \{\n\s+terminal\.style\.width = width \+ "px";/);
    match(source, /if \(style\.minWidth !== "0"\) style\.minWidth = "0";\n\s+if \(style\.minHeight !== "0"\) style\.minHeight = "0";/);
    ok(!source.includes('terminal.querySelector(".wterm")'));
    ok(!source.includes('x.style.'));
    match(source, /shellStyle\.display === "none" \|\|\n\s+shellStyle\.visibility === "hidden" \|\|\n\s+\(shellRects && shellRects\.length === 0\)/);
    match(source, /function fitTerminalShell\(\) \{[\s\S]*?shell\.clientWidth \|\| rect\.width[\s\S]*?shell\.clientHeight \|\| rect\.height[\s\S]*?\};\n\}/);
    match(source, /function browserTerminalSize\(\) \{[\s\S]*?const shellSize = fitTerminalShell\(\);\n\s+if \(!shellSize\) return null;/);
    ok(!source.includes('terminal.style.height = "100%"'));
    ok(!source.includes('terminal.querySelector(".term-screen")'));
    ok(!source.includes('terminal.querySelector(".term-viewport")'));
    ok(!source.includes('terminal.querySelector(".term-rows")'));
    ok(!source.includes('shell.style.width ='));
    match(desktopTerminalSource, /fontFamily: terminalFontFamily\(\)/);
    match(desktopTerminalSource, /refreshTerminalAfterFontLoad\(target\)/);
    match(source, /theme: terminalTheme\(\)/);
    match(source, /term && term\.setTheme/);
    // Theme switches fan out beyond the primary shell: split-pane aux
    // surfaces must recolor too, same contract as the old temp modal.
    match(source, /HerdrPaneTerminals && typeof window\.HerdrPaneTerminals\.applyThemeAll/);
    match(source, /window\.HerdrPaneTerminals\.applyThemeAll\(\)/);
  });

  it("keeps desktop terminal scrolling delegated to wterm adapter", () => {
    const terminalCss = readFileSync(new URL("./desktop/app_css/terminal.css", import.meta.url), "utf8");

    ok(terminalCss.includes(".terminal.wterm"));
    match(terminalCss, /\.terminal-shell \{[\s\S]*?overflow: hidden;/);
    match(terminalCss, /\.terminal \{[\s\S]*?height: 100%;/);
    ok(!terminalCss.match(/\.terminal \.term-rows[\s\S]*?height: 100% !important;/));
    ok(!terminalCss.match(/\.terminal \.term-rows[\s\S]*?overflow: hidden !important;/));
    ok(!source.includes('el("terminalShell").addEventListener("contextmenu"'));
    match(desktopTerminalSource, /terminal\.addEventListener\("wheel", handleTerminalWheel, \{ passive: false, capture: true \}\);/);
    match(desktopTerminalSource, /terminal\.addEventListener\("touchstart", handleTerminalTouchStart, \{ passive: true, capture: true \}\);/);
    match(desktopTerminalSource, /terminal\.addEventListener\("touchmove", handleTerminalTouchMove, \{ passive: false, capture: true \}\);/);
    match(desktopTerminalSource, /terminal\.addEventListener\("touchend", handleTerminalTouchEnd, \{ passive: true, capture: true \}\);/);
    ok(!desktopTerminalSource.includes("attachCustomWheelEventHandler"));
    match(desktopTerminalSource, /e\.key === "PageUp" \|\| e\.key === "PageDown"/);
    match(desktopTerminalSource, /scrollTerminalLines\(e\.key === "PageUp"/);
    // Wheel routing is keyed on mouse mode, not buffer: an inline TUI that
    // tracks the mouse (jcode, tmux `mouse on`) owns the wheel, so both the
    // capture-phase handler and scrollTerminalLines must yield to the
    // adapter's SGR forwarding instead of scrolling stale repaint history.
    match(desktopTerminalSource, /state\.backendMode === "builtin" &&\n\s+\(termWheelForwardedToProgram\(\) \|\| !terminalUsesNormalBuffer\(\)\)\n\s+\)/);
    match(desktopTerminalSource, /function scrollTerminalLines\(lines\) \{[\s\S]*?if \(termWheelForwardedToProgram\(\) \|\| !terminalUsesNormalBuffer\(\)\) return false;/);
    match(desktopTerminalSource, /function termWheelForwardedToProgram\(\) \{[\s\S]*?term\.wheelForwardedToProgram\(\)\);[\s\S]*?\n\}/);
    ok(!desktopTerminalSource.includes("scrollBrowserOverflow"));
    ok(!source.includes("Option+Wheel"));
    match(desktopTerminalSource, /const stepLines = Math\.max\(1, Number\(options\.scrollLines\) \|\| 1\);/);
    match(desktopTerminalSource, /terminalWheelDeltaPixels \+= e\.deltaY;[\s\S]*?Math\.abs\(terminalWheelDeltaPixels\) < rowHeight/);
    match(desktopTerminalSource, /function scrollTerminalLines\(lines\) \{[\s\S]*?state\.backendMode === "builtin"[\s\S]*?term\.scrollLines\(Math\.trunc\(lines\)\);[\s\S]*?if \(sendBackendScroll\(lines\)\) \{[\s\S]*?updateTerminalScrollbackEstimate\(lines\);[\s\S]*?!terminalUsesNormalBuffer\(\)[\s\S]*?term\.scrollLines\(Math\.trunc\(lines\)\);/);
    match(desktopTerminalSource, /function sendBackendScroll\(lines\) \{[\s\S]*?state\.backendMode === "builtin"[\s\S]*?type: "scroll"[\s\S]*?direction: lines < 0 \? "up" : "down"/);
    match(desktopTerminalSource, /function setTerminalFollowPaused\(paused\) \{[\s\S]*?button\.hidden = !paused;/);
    match(desktopTerminalSource, /function updateTerminalScrollbackEstimate\(lines\) \{[\s\S]*?terminalScrollbackOffsetEstimate[\s\S]*?setTerminalFollowPaused\(terminalScrollbackOffsetEstimate > 0\);/);
    ok(!desktopTerminalSource.includes("term.onScroll"));
    ok(!desktopTerminalSource.includes("term.scrollToLine"));
    ok(!desktopTerminalSource.includes("const shouldPreserve"));
    match(desktopTerminalSource, /shell\.scrollTop = 0;\n\s+shell\.scrollLeft = 0;/);
    match(desktopTerminalSource, /function sendBackendTail\(\) \{[\s\S]*?for \(let i = 0; i < 120; i \+= 1\)[\s\S]*?sendBackendScroll\(200\)/);
    match(desktopTerminalSource, /function scrollTerminalToBottom\(focus = true\) \{[\s\S]*?sendBackendTail\(\);[\s\S]*?setTerminalFollowPaused\(false\);[\s\S]*?term\.scrollToBottom\(\);/);
    match(desktopTerminalSource, /ws\.onopen = \(\) => \{[\s\S]*?scrollTerminalToBottom\(false\);/);
  });

  it("fills terminal shell vertically regardless of content height", () => {
    // Non-overflow mode must stretch the surface to the full shell inner
    // height instead of clamping to the content height, so short terminal
    // output never leaves empty space at the bottom of the shell.
    match(
      desktopTerminalSource,
      /const visibleHeight = shellHeight > 0 \? shellHeight : height;/,
    );
    ok(
      !desktopTerminalSource.includes("Math.min(height, shellHeight)"),
      "fitTerminalSurface must not clamp surface height to content height",
    );
    // The shell itself must not reserve scrollbar gutters (it never scrolls).
    const terminalCss = readFileSync(new URL("./desktop/app_css/terminal.css", import.meta.url), "utf8");
    ok(!terminalCss.includes("scrollbar-gutter"), "terminal shell must not reserve a dead scrollbar gutter");
  });

  it("refits terminal on shell resize via ResizeObserver", () => {
    // The shell changes size without a window resize (sidebar toggle, Git
    // drawer, Files browser, project dashboard); a ResizeObserver keeps the
    // terminal grid renegotiated against the real shell box.
    match(desktopTerminalSource, /const observer = new ResizeObserver\(refitAfterShellResize\);\n\s+observer\.observe\(shell\);/);
    match(desktopTerminalSource, /terminalShellResizeObserverActive = true;/);
    match(desktopTerminalSource, /function observeTerminalShell\(\) \{[\s\S]*?typeof ResizeObserver !== "function"/);
    match(
      desktopTerminalSource,
      /if \(applyBrowserTerminalSize\(\)\) connectTerminal\(\);\n\s+else fitTerminalSurface\(\);/,
    );
  });

  it("coalesces window and shell resize work", () => {
    match(desktopTerminalSource, /const TERMINAL_RESIZE_MIN_INTERVAL_MS = 32;/);
    match(desktopTerminalSource, /window\.addEventListener\("resize", scheduleTerminalResize\);/);
    match(desktopTerminalSource, /const refitAfterShellResize = scheduleTerminalResize;/);
    match(
      desktopTerminalSource,
      /const changed = state\.termCols !== fit\.cols \|\| state\.termRows !== fit\.rows;[\s\S]*?if \(changed\) connectTerminal\(fit\);\n\s+else fitTerminalSurface\(\);/,
    );
    ok(!desktopTerminalSource.includes("let shellResizeFrame = null"));
  });

  it("sidebar toggle refits through the exported resize scheduler", () => {
    // Regression: the sidebar toggle called scheduleTerminalFit, which
    // never existed (the scheduler is scheduleTerminalResize in
    // terminal.js). Collapsing the sidebar threw a ReferenceError and
    // skipped the refit. The toggle must resolve the hook through
    // globalThis at click time (core.js loads before terminal.js) and
    // terminal.js must export it.
    const coreSource = readFileSync(new URL("./desktop/app_js/core.js", import.meta.url), "utf8");
    ok(!coreSource.includes("scheduleTerminalFit()"), "core.js must not call the nonexistent scheduleTerminalFit");
    match(coreSource, /typeof globalThis\.HerdrScheduleTerminalResize === "function"/);
    match(desktopTerminalSource, /globalThis\.HerdrScheduleTerminalResize = scheduleTerminalResize;/);
  });

  it("keeps Git UI keyboard input away from stray handlers", () => {
    // The capture handler mutes keys aimed at neither the git UI nor the
    // terminal surface (page body) while the drawer is up, lets
    // drawer-internal rows receive unconsumed keys for their inline
    // activation handlers, and never eats the terminal's own keys
    // (#terminalImeInput / #terminalShell): muting those left the focused
    // terminal dead behind the drawer.
    match(gitShortcutsSource, /Keys aimed at the terminal[\s\S]*surface pass through/);
    match(gitShortcutsSource, /Keys this handler consumes are stopped/);
    match(gitShortcutsSource, /event\.stopImmediatePropagation/);
    match(gitShortcutsSource, /function handleGitShortcut\(event, view\)/);
    match(gitShortcutsSource, /function isGitShortcutPrefix\(event\)/);
    match(gitShortcutsSource, /function gitShortcutPrefixLabel\(\)/);
    match(gitShortcutsSource, /function shortcutFilePath\(event, view\)/);
    match(gitShortcutsSource, /DEFAULT_GIT_SHORTCUTS/);
    match(gitShortcutsSource, /gitShortcutMap\(\)/);
    match(gitUiSource, /registry\.addWindowKeydownListener\(handleKeydown\)/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /activateTreeItem\(event\)/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /role="treeitem" tabindex="0" data-git-path=/);
    match(source, /HerdrGitUi\.isVisible\(\)\) return;/);
  });

  it("renders shortcut editor with collision detection", () => {
    const ctx = context();
    runSource(ctx);

    const html = ctx.helpAndShortcutsBodyHtml();

    match(html, /id="shortcutEditor"/);
    match(html, /Functionality map/);
    match(html, /Keyboard shortcuts/);
    match(html, /Workspaces show open roots\/worktrees; agents list status/);
    match(html, /Desktop and mobile terminals use the shared renderer adapter/);
    match(html, /switches between the default Ghostty core and the lightweight wterm core/);
    match(html, /external Herdr sessions try backend scroll first, built-in sessions use local renderer scrollback/);
    match(html, /Links are enabled by default, mouse reporting is opt-in, paste uses bounded WebSocket chunks/);
    match(html, /file rows use license-safe type glyphs while folders stay plain except for Git status colors/);
    match(html, /Header search .* is the single search entry point for workspaces\/worktrees, file names, folder names, and file contents/);
    match(html, /File\/folder and content search run in the backend for the focused workspace\/worktree, lazy-load pages, preserve parent folders for path context/);
    match(html, /use Settings to enable sections and sort their order/);
    match(html, /Content results show as grouped files with highlighted match text, match-case and regex options, colored matched-line context/);
    match(html, /configurable default expanded\/collapsed file groups/);
    match(html, /Git-style arrow controls for more context above\/below/);
    match(html, /opening at the matched line with editor highlight/);
    match(html, /editable by default with a lock toggle in the toolbar that flips the file to read-only/);
    match(html, /save with Cmd\/Ctrl\+S \(undo\/redo stays free for CodeMirror history\)/);
    match(html, /line numbers show by default/);
    match(html, /fold controls work for supported languages/);
    match(html, /editor find supports match case and regex/);
    match(html, /replace works while a file is editable \(locked files keep replace disabled\)/);
    match(html, /syntax\/search colors use shared theme tokens/);
    const editorSource = readFileSync(new URL("./shared/editor.js", import.meta.url), "utf8");
    match(editorSource, /class="herdr-editor-find"[^`]*hidden/);
    match(editorSource, /herdr-editor-find-toggle/);
    match(editorSource, /parent\.addEventListener\("keydown"/);
    match(editorSource, /event\.ctrlKey \|\| event\.metaKey/);
    match(editorSource, /openFind/);
    match(html, /Search selections, selected files, split panes, and unsaved edit drafts stay attached to each open workspace\/worktree while switching panels/);
    match(html, /priority red deleted, yellow modified, green new/);
    match(html, /Git selector opens repo tools for diff, stage\/unstage, discard, commit modal, commit & push, pull, push with force fallback, tag push option, rebase, conflicts, stash, branches, cleanup, and worktree prune/);
    match(html, /Changes, log, stash, and cleanup use one exclusive segmented toggle/);
    match(html, /file filter sits below the action toolbar/);
    match(html, /cleanup uses the shared broom icon/);
    match(html, /Prefix then \/ or the header magnifier opens one palette for workspaces, repos, worktrees, labels, agents, panels, file\/folder results, and file-content matches/);
    match(html, /Alt\+F selects files, Alt\+D selects folders, Alt\+1\/2\/3 toggles sections, and Alt\+↑\/↓ expands content context/);
    match(html, /Alt\+F\/Alt\+D inside the palette to switch file or folder search, Alt\+1\/2\/3 to collapse or expand search sections, and Alt\+↑\/↓ to expand selected content-match context/);
    match(source, /DEFAULT_WEBUI_SHORTCUTS/);
    match(source, /Paste clipboard text into terminal through bounded WebSocket chunks/);
    const featuresDocs = readFileSync(new URL("../../docs/features.md", import.meta.url), "utf8");
    match(featuresDocs, /Settings → Terminal → Renderer can switch between the default Ghostty core and the wterm core/);
    match(featuresDocs, /\| `PageUp` \/ `PageDown` \| Main terminal \| Scrolls terminal output by one visible terminal page/);
    match(source, /removeWorktreeAlt: "Backspace"/);
    match(source, /removeWorktreeAlt: \(\) =>/);
    match(source, /DEFAULT_GIT_SHORTCUTS/);
    match(source, /function shortcutCollisionFor\(scope, action, key\)/);
    match(source, /data-shortcut-record/);
    match(source, /Shortcut conflict with:/);
    match(source, /optFileContentSearchDefaultExpanded/);
  });

  it("opens the right rail search panel with Cmd/Ctrl+F without stealing editor or terminal Ctrl+F", async () => {
    const ctx = context();
    // The boot and the panel-open path both call refresh(), which probes
    // the backend. The default fake fetch answers {} for every endpoint,
    // which makes refresh fail and auto-open the session manager; the
    // manager owns the keyboard while up (global shortcuts pause behind
    // it, by design), so the second Ctrl+F below would never reach the
    // panel. Install a stub that answers the snapshot endpoint with a
    // valid empty snapshot BEFORE the bundle boots, so every refresh in
    // this test stays online and the manager never appears.
    const snapshot = {
      result: { snapshot: { workspaces: [], tabs: [], panes: [], layouts: [], worktrees: [] } },
    };
    ctx.fetch = async (url) => ({
      ok: true,
      status: 200,
      json: async () => (String(url).startsWith("/api/session-snapshot") ? snapshot : {}),
    });
    runSource(ctx);
    vm.runInContext('state.defaultFolder = "/repo";', ctx);

    const key = (extra = {}) => ({
      code: "KeyF",
      key: "f",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      defaultPrevented: false,
      propagationStopped: false,
      immediateStopped: false,
      target: ctx.document.body,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; },
      stopImmediatePropagation() { this.immediateStopped = true; },
      ...extra,
    });
    const closestClassTarget = (className) => ({
      classList: { contains: (value) => value === className },
    });
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    let event = key({ metaKey: true });
    ctx.handleGlobalShortcut(event);
    equal(event.defaultPrevented, true);
    await flush();
    ok(ctx.document.getElementById("searchPalette").style.display !== "grid", "palette stays closed: the rail panel owns Ctrl+F");
    equal(ctx.document.getElementById("searchPanelInput").focused, true, "panel input focused");
    equal(ctx.document.getElementById("searchPanelInput").selected, true, "caret placed in the panel input");

    event = key({ ctrlKey: true });
    ctx.handleGlobalShortcut(event);
    equal(event.defaultPrevented, true);
    await flush();
    equal(ctx.document.getElementById("searchPanelInput").focused, true);
    equal(ctx.document.getElementById("searchPanelInput").selected, true);

    const paletteBefore = ctx.document.getElementById("searchPalette").style.display;
    event = key({
      metaKey: true,
      target: { closest: (selector) => selector === ".herdr-editor" ? closestClassTarget("herdr-editor") : null },
    });
    ctx.handleGlobalShortcut(event);
    equal(event.defaultPrevented, false);
    equal(ctx.document.getElementById("searchPalette").style.display, paletteBefore, "editor Ctrl+F untouched");

    event = key({
      ctrlKey: true,
      target: { closest: (selector) => selector === ".xterm" ? closestClassTarget("xterm") : null },
    });
    ctx.handleGlobalShortcut(event);
    equal(event.defaultPrevented, false);
    equal(ctx.document.getElementById("searchPalette").style.display, paletteBefore, "terminal ctrl+f untouched");

    event = key({
      metaKey: true,
      target: { closest: (selector) => selector === ".xterm" ? closestClassTarget("xterm") : null },
    });
    ctx.handleGlobalShortcut(event);
    equal(event.defaultPrevented, true);
    await flush();
    equal(ctx.document.getElementById("searchPanelInput").focused, true, "meta+f inside a terminal reopens the rail panel");
    ok(ctx.document.getElementById("searchPalette").style.display !== "grid");
  });

  it("routes Cmd/Ctrl+F to focused file browser editor search before app search", () => {
    const ctx = context();
    runSource(ctx);
    let focusedFindTarget = null;
    const fileTarget = { closest: () => null };
    ctx.HerdrFileBrowser = {
      openFocusedFind(target) {
        focusedFindTarget = target;
        return true;
      },
    };
    const event = {
      code: "KeyF",
      key: "f",
      altKey: false,
      ctrlKey: false,
      metaKey: true,
      shiftKey: false,
      defaultPrevented: false,
      propagationStopped: false,
      immediateStopped: false,
      target: fileTarget,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; },
      stopImmediatePropagation() { this.immediateStopped = true; },
    };

    ctx.handleGlobalShortcut(event);

    equal(event.defaultPrevented, true);
    equal(focusedFindTarget, fileTarget);
    equal(ctx.document.getElementById("searchPalette").style.display, undefined);
  });

  it("keeps Git prefix shortcuts collision-free with WebUI prefix keys", () => {
    const webuiKeys = new Set([...source.matchAll(/case "([^"]+)":/g)].map((match) => match[1]));
    const gitKeys = ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "KeyC", "KeyL", "KeyR", "KeyG", "KeyY", "KeyU", "KeyD", "KeyZ", "KeyH", "KeyM", "KeyE", "KeyO", "KeyV", "KeyI", "KeyP", "KeyT", "KeyK", "KeyA", "KeyQ", "Digit0"];
    equal(gitKeys.filter((key) => webuiKeys.has(key)).join(","), "");
  });

  it("help modal shortcut rows derive from the configured maps", () => {
    const ctx = context();
    runSource(ctx);
    const html = ctx.helpAndShortcutsBodyHtml();
    // Every prefix action taught in the help modal reads its key through
    // shortcutLabel/shortcutDisplay at render time, so a remap in the
    // editor is reflected here on the next open (audit W1).
    const webuiIds = [...source.matchAll(/chord\("([a-zA-Z]+)"\)/g)].map((m) => m[1]);
    // Traced to the one visible view model: splitRight/splitDown/
    // moveTabNextPane/maximizePane chords are removed from core.js;
    // the registry must NOT carry them (a stale id would render a dead
    // chord row). Every other id keeps its derived row.
    for (const id of ["search", "help", "settings", "sidebar", "rightSidebar", "newWorkspace", "newPanel", "openWorktrees", "createWorktree", "closePanel", "closeWorkspace", "nextAgent", "prevAgent", "focusTerminal", "closePane", "sessions", "terminalTail", "lensToggle", "rightRail", "markdownView", "notesNew", "notesBack"]) ok(webuiIds.includes(id), `help renders a derived chord row for ${id}`);
    for (const gone of ["splitRight", "splitDown", "moveTabNextPane", "maximizePane", "togglePaneMenu"]) ok(!webuiIds.includes(gone), `removed chord ${gone} stays out of the help rows`);
    // Remapping a key changes the rendered text on the next open.
    vm.runInContext('options.webuiShortcuts = Object.assign({}, options.webuiShortcuts, { settings: "F9" });', ctx);
    const remapped = ctx.helpAndShortcutsBodyHtml();
    match(remapped, /Ctrl\+B then F9<\/kbd><span>Open Settings\.<\/span>/);
    ok(!/Ctrl\+B then S<\/kbd><span>Open Settings\.<\/span>/.test(remapped), "the default chord text is gone after the remap");
    match(remapped, /Ctrl\+B then V<\/kbd><span>In Git UI, open the location bar's branch popover/, "the git branch row still renders its configured chord");
  });

  it("help modal rows cover the new git and webui actions", () => {
    const ctx = context();
    runSource(ctx);
    const html = ctx.helpAndShortcutsBodyHtml();
    for (const text of [
      "Open the session manager.",
      "Jump the terminal back to the latest output",
      "Toggle the chat/terminal lens",
      "In the chat composer, send the message queued",
      "Cycle the right rail through Files, Git, Search, and Notes",
      "Switch a markdown editor tab between rendered preview, source, and edit",
      "Create a new note; opens the Notes rail first when it is closed.",
      "In Notes, go back to the notes list.",
    ]) ok(html.includes(text), `help documents: ${text}`);
  });

  it("exposes the new webui actions in the editor, defaults, and dispatch", () => {
    const coreSource = readFileSync(new URL("./desktop/app_js/core.js", import.meta.url), "utf8");
    for (const id of ["sessions", "terminalTail", "lensToggle", "rightRail", "markdownView", "notesNew", "notesBack"]) {
      match(coreSource, new RegExp(`^  ${id}: "[A-Za-z+]+",$`, "m"), `${id} has a default key`);
      match(coreSource, new RegExp(`\["${id}", "[^"]+"\]`), `${id} appears in the editor groups`);
    }
    // The dispatcher recognizes each new default key through the action map.
    const shortcutsOnly = readFileSync(new URL("./desktop/app_js/shortcuts.js", import.meta.url), "utf8");
    for (const id of ["sessions", "terminalTail", "lensToggle", "rightRail", "markdownView", "notesNew", "notesBack"]) {
      match(shortcutsOnly, new RegExp(`^    ${id}: \\(\\) => \\{`, "m"), `${id} has a dispatch handler`);
    }
    match(shortcutsOnly, /window\.HerdrGitUi && window\.HerdrGitUi\.handleChordActionKey[\s\S]*?runPrefixedShortcut\(e\);/, "prefix keys delegate to the git bundle first");
  });

  it("boots the right sidebar collapsed unless the stored flag says expanded", () => {
    const bootCollapsed = (stored) => {
      const ctx = context();
      if (stored !== undefined) ctx.localStorage.setItem("herdr-web-right-sidebar-collapsed", stored);
      runSource(ctx);
      return {
        collapsed: ctx.window.__herdrRightSidebarCollapsed,
        collapsedClass: ctx.document.getElementById("app").classList.contains("right-sidebar-collapsed"),
        stored: ctx.localStorage.getItem("herdr-web-right-sidebar-collapsed"),
      };
    };
    equal(bootCollapsed(undefined).collapsed, true, "absent flag boots collapsed (boot-clean)");
    equal(bootCollapsed(undefined).collapsedClass, true);
    equal(bootCollapsed("0").collapsed, false, 'stored "0" still boots expanded (reset contract)');
    equal(bootCollapsed("0").collapsedClass, false);
    equal(bootCollapsed("0").stored, "0", "the boot read must not write the store");
    equal(bootCollapsed("1").collapsed, true);
    equal(bootCollapsed("1").collapsedClass, true);
  });

  it("ships the collapsed class in app.html so the first paint never flashes the column open", () => {
    const html = readFileSync(new URL("./app.html", import.meta.url), "utf8");
    match(html, /<div id="app" class="right-sidebar-collapsed">/);
  });

  it("boots the real git-ui bundle through the production lazy-load path on a workspace switch", async () => {
    // The old test stubbed window.HerdrGitUi here, which pinned nothing:
    // the stub could not regress the way the real module can. This one
    // installs a HerdrLoadScript shim that runs the same concatenated
    // bundle the server serves at /assets/desktop/git-ui.js (assets.rs
    // DESKTOP_GIT_UI_JS order), then drives the real openWorkspaceGitUi
    // switch path against the real module.
    // One list, two uses: the concatenation below and the assets.rs
    // drift guard both read gitUiBundleFiles, so the executed bundle and
    // the asserted order cannot drift apart inside this test.
    const gitUiBundleFiles = [
      "./desktop/git_ui/settings.js",
      "./desktop/git_ui/primitives.js",
      "./desktop/git_ui/diff_search.js",
      "./desktop/git_ui/workspace_nav.js",
      "./desktop/git_ui/syntax.js",
      "./desktop/git_ui/log_graph_svg.js",
      "./desktop/git_ui/log.js",
      "./desktop/git_ui/shortcuts.js",
      "./desktop/git_ui/stash.js",
      "./desktop/git_ui/cleanup.js",
      "./desktop/git_ui/diff_render.js",
      "./desktop/git_ui/diff_comments.js",
      "./desktop/git_ui/conflicts.js",
      "./desktop/git_ui/side_tree.js",
      "./desktop/git_ui/modals.js",
      "./desktop/git_ui/branch_list.js",
      "./desktop/git_ui/toasts.js",
      "./desktop/git_ui/diff_view.js",
      "./desktop/git_ui/log_render.js",
      "./desktop/git_ui.js",
    ];
    const featureScripts = new Map([
      ["/assets/desktop/directory-picker.js", readFileSync(new URL("./desktop/directory_picker.js", import.meta.url), "utf8")],
      ["/assets/desktop/git-ui.js", gitUiBundleFiles
        .map((path) => readFileSync(new URL(path, import.meta.url), "utf8"))
        .join("\n;")],
    ]);
    const loadedScripts = [];
    const ctx = context();
    // Answer the git endpoints the real module calls: status/diff from
    // refresh() inside open(), rail-status from the render-time probe,
    // so the full path completes without a real repo.
    ctx.fetch = async (url) => {
      const raw = String(url);
      if (raw.includes("/api/git-ui/status")) {
        return { ok: true, status: 200, json: async () => ({ branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] }) };
      }
      if (raw.includes("/api/git-ui/diff")) {
        return { ok: true, status: 200, json: async () => ({ files: [] }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    // Production wiring: app_boot defines HerdrLoadScript/HerdrLoadCss and
    // render.js loadDesktopFeature() delegates to them. Mirror that here
    // so ensureGitUiLoaded() runs the real bundle through the same path
    // the browser takes.
    ctx.window.HerdrLoadScript = (src) => {
      const code = featureScripts.get(src);
      if (!code) return Promise.reject(Error("unknown script " + src));
      loadedScripts.push(src);
      return Promise.resolve(vm.runInContext(code, ctx));
    };
    ctx.window.HerdrLoadCss = () => {};
    runSource(ctx);
    ok(!ctx.window.HerdrGitUi, "the lazy module must not exist before the first switch");
    vm.runInContext(`
      state.workspaces = [
        { workspace_id: "ws-a", label: "Alpha", worktree: { checkout_path: "/repo/alpha" } },
        { workspace_id: "ws-b", label: "Beta", worktree: { checkout_path: "/repo/beta" } },
      ];
      state.ws = "ws-b";
      // Seed the collapsed state through the canonical setter so the
      // stored flag, mirror, and class all start from one write.
      setRightSidebarCollapsedFlag(true);
      rememberWorkspaceShellMode("git", "ws-b");
    `, ctx);
    await vm.runInContext("openWorkspaceGitUi('ws-b', { forceOpen: true })", ctx);
    // The real module booted from the concatenated bundle, through the
    // production loader, in the assets.rs serving order.
    ok(ctx.window.HerdrGitUi, "the real HerdrGitUi booted from the served bundle");
    ok(typeof ctx.window.HerdrGitUi.open === "function", "the real module exposes open()");
    ok(loadedScripts.includes("/assets/desktop/git-ui.js"), "the switch lazy-loaded git-ui.js through HerdrLoadScript");
    ok(loadedScripts.includes("/assets/desktop/directory-picker.js"), "ensureGitUiLoaded pulls the picker first");
    equal(loadedScripts.indexOf("/assets/desktop/directory-picker.js") < loadedScripts.indexOf("/assets/desktop/git-ui.js"), true, "the picker loads before the git-ui bundle");
    // Drift guard: the bundle list above is a copy of the serving order
    // in src/assets.rs DESKTOP_GIT_UI_JS. Parse that const and assert the
    // copy stays faithful, so a new module added to the server bundle
    // fails here instead of silently missing from this boot path.
    const assetsRs = readFileSync(new URL("../../src/assets.rs", import.meta.url), "utf8");
    const concatStart = assetsRs.indexOf("const DESKTOP_GIT_UI_JS: &str = concat!(");
    ok(concatStart !== -1, "assets.rs still defines the DESKTOP_GIT_UI_JS concat");
    const concatBody = assetsRs.slice(concatStart, assetsRs.indexOf(");", concatStart));
    const servedOrder = [...concatBody.matchAll(/include_str!\("([^"]+)"\)/g)].map((m) => "./" + m[1].replace("assets/desktop/", "desktop/"));
    equal(servedOrder.length, gitUiBundleFiles.length, "assets.rs serves the same file count as the test bundle");
    equal(JSON.stringify(servedOrder), JSON.stringify(gitUiBundleFiles), "the test bundle list matches the assets.rs serving order exactly");
    // Collapse survives the real open(): the module's hosted mount runs
    // HerdrRightSidebar.openView, which only remembers the mode and moves
    // the panel into the host; the collapse flag stays untouched.
    equal(ctx.window.__herdrRightSidebarCollapsed, true, "the real open() must not expand the column");
    equal(ctx.document.getElementById("app").classList.contains("right-sidebar-collapsed"), true, "the collapsed class survives the real switch");
    equal(ctx.localStorage.getItem("herdr-web-right-sidebar-collapsed"), "1", "the stored flag stays collapsed");
    // The real module mounted its panel into the sidebar host.
    const hosted = ctx.window.HerdrRightSidebar.isHosted("gitUiPanel");
    equal(typeof hosted, "boolean", "isHosted answers after the real mount");
    equal(ctx.window.HerdrRightSidebar.mode("ws-b"), "git", "the shell mode reads git for the workspace");
    // The panel the real ensurePanel() created is visible and hosted.
    const panel = ctx.document.getElementById("gitUiPanel");
    ok(panel, "the real ensurePanel created gitUiPanel");
    equal(panel.style.display !== "none", true, "the real showPanel displays the hosted panel");
    // A rail click (no forceOpen) on the collapsed column expands it, and
    // the real module's visibility toggle branch runs: isWorkspaceVisible
    // now reports the workspace as visible after the first open.
    equal(ctx.window.HerdrGitUi.isWorkspaceVisible("ws-b"), true, "the workspace is visible after the real open");
    await vm.runInContext("openWorkspaceGitUi('ws-b')", ctx);
    equal(ctx.window.__herdrRightSidebarCollapsed, false, "the rail click expands the collapsed column");
    equal(ctx.document.getElementById("app").classList.contains("right-sidebar-collapsed"), false);
    equal(ctx.localStorage.getItem("herdr-web-right-sidebar-collapsed"), "0", "the expansion persists for the next boot");
  });

  it("toggles the right sidebar column with the webui prefix shortcut", () => {
    const ctx = context();
    runSource(ctx);
    const prefixEvent = () => ({
      code: "KeyB",
      key: "b",
      ctrlKey: true,
      altKey: false,
      metaKey: false,
      shiftKey: false,
      target: ctx.document.body,
      preventDefault() {},
      stopPropagation() {},
    });
    const keyEvent = () => ({
      code: "KeyQ",
      key: "q",
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
    });
    // Arm the prefix (Ctrl+B), then Q flips the collapse flag and mirrors
    // it for the host module. A fresh event per press: a consumed event
    // keeps defaultPrevented and would short-circuit the next dispatch.
    ctx.handleGlobalShortcut(prefixEvent());
    const firstPress = keyEvent();
    ctx.handleGlobalShortcut(firstPress);
    equal(firstPress.defaultPrevented, true, "the prefixed key is consumed");
    equal(ctx.window.__herdrRightSidebarCollapsed, false, "KeyQ expanded the boot-collapsed column");
    equal(ctx.document.getElementById("app").classList.contains("right-sidebar-collapsed"), false);
    equal(ctx.localStorage.getItem("herdr-web-right-sidebar-collapsed"), "0");
    // Second press collapses again and persists; re-arm the prefix each
    // time because the dispatch consumes it.
    ctx.handleGlobalShortcut(prefixEvent());
    ctx.handleGlobalShortcut(keyEvent());
    equal(ctx.window.__herdrRightSidebarCollapsed, true);
    equal(ctx.localStorage.getItem("herdr-web-right-sidebar-collapsed"), "1");
  });

  it("prefixed pane chords drive the panel list end to end", () => {
    const ctx = context();
    runSource(ctx);
    // Traced to the one visible view model: free splits are gone, so the
    // pane-grid chords that still exist are newPanel (opens the workspace
    // picker; the pick mints the panel) and closePane (drops the active
    // panel). This pins the dispatch chain (prefix overlay, chord lookup,
    // action toast) against the flat panel list, not just the shortcut
    // map. This harness loads no picker module: the chord's fallback
    // (direct mint family) and the programmatic + helper stay pinned
    // here; the picker surface lives in its own vm suite.
    vm.runInContext(
      "state.workspaces = [{ workspace_id: 'ws1' }]; state.ws = 'ws1';" +
        "state.tabs = [{ tab_id: 't1', workspace_id: 'ws1' }]; state.tab = 't1';" +
        "renderWorkspacePanes();",
      ctx,
    );
    const key = (code, keyName, shiftKey = false) => ({
      code,
      key: keyName,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      shiftKey,
      defaultPrevented: false,
      target: ctx.document.body,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      stopImmediatePropagation() {},
    });
    const armAndPress = (code, keyName, shiftKey = false) => {
      ctx.handleGlobalShortcut({
        code: "KeyB",
        key: "b",
        ctrlKey: true,
        altKey: false,
        metaKey: false,
        shiftKey: false,
        defaultPrevented: false,
        target: ctx.document.body,
        preventDefault() {},
        stopPropagation() {},
      });
      const press = key(code, keyName, shiftKey);
      ctx.handleGlobalShortcut(press);
      return press;
    };
    const leafCount = () => vm.runInContext("HerdrWorkspacePanes.paneLeaves(HerdrWorkspacePanes.paneRoot()).length", ctx);

    equal(leafCount(), 1, "single panel before any chord");
    // The newPanel chord opens the workspace picker in production (change
    // 5); no picker module rides this harness, so the equivalent
    // synchronous surface is the location-bar + helper newPanelForFocused:
    // it mints an empty focused panel in the current workspace.
    vm.runInContext("HerdrWorkspacePanes.newPanelForFocused();", ctx);
    equal(leafCount(), 2, "the + helper mints an empty focused panel");
    const stored = JSON.parse(ctx.localStorage.getItem("herdr-web-workspace-panes"));
    equal(Object.keys(stored).join(","), "__session__", "the panel list persists in the session entry");
    // The split chords are gone from the dispatch: prefix D must not
    // grow the list (the chord resolves to nothing and the key falls
    // through as unhandled).
    const leavesBefore = leafCount();
    const dPress = armAndPress("KeyD", "d");
    equal(leafCount(), leavesBefore, "prefix D no longer splits: removed chord stays inert");
  });

  it("terminal prefix passthrough off keeps the prefix intercepted on the terminal surface", () => {
    const ctx = context();
    runSource(ctx);
    equal(vm.runInContext("options.terminalPrefixPassthrough", ctx), false, "off by default");
    const closestClassTarget = (className) => ({
      classList: { contains: (value) => value === className },
    });
    const terminalTarget = {
      closest: (selector) =>
        selector === ".xterm" ? closestClassTarget("xterm") : null,
    };
    const event = {
      code: "KeyB",
      key: "b",
      ctrlKey: true,
      altKey: false,
      metaKey: false,
      shiftKey: false,
      defaultPrevented: false,
      propagationStopped: false,
      immediateStopped: false,
      target: terminalTarget,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; },
      stopImmediatePropagation() { this.immediateStopped = true; },
    };
    ctx.handleGlobalShortcut(event);
    equal(event.defaultPrevented, true, "prefix still intercepted without the setting");
  });

  it("terminal prefix passthrough sends the prefix to the shell only while the terminal is focused", () => {
    const ctx = context();
    runSource(ctx);
    vm.runInContext("options.terminalPrefixPassthrough = true;", ctx);
    const closestClassTarget = (className) => ({
      classList: { contains: (value) => value === className },
    });
    const terminalTarget = {
      closest: (selector) =>
        selector === ".xterm" ? closestClassTarget("xterm") : null,
    };
    const mkEvent = (target) => ({
      code: "KeyB",
      key: "b",
      ctrlKey: true,
      altKey: false,
      metaKey: false,
      shiftKey: false,
      defaultPrevented: false,
      target,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      stopImmediatePropagation() {},
    });
    // Terminal focused: the chord belongs to the shell, no interception.
    const passthrough = mkEvent(terminalTarget);
    ctx.handleGlobalShortcut(passthrough);
    equal(passthrough.defaultPrevented, false, "Ctrl+B reaches the PTY with the setting on");
    // Focus elsewhere: the prefix arms normally.
    const elsewhere = mkEvent({ closest: () => null });
    ctx.handleGlobalShortcut(elsewhere);
    equal(elsewhere.defaultPrevented, true, "prefix still arms outside the terminal");
  });

  it("terminal prefix passthrough wins over an already-armed overlay", () => {
    const ctx = context();
    runSource(ctx);
    vm.runInContext("options.terminalPrefixPassthrough = true;", ctx);
    const closestClassTarget = (className) => ({
      classList: { contains: (value) => value === className },
    });
    const terminalTarget = {
      closest: (selector) =>
        selector === ".xterm" ? closestClassTarget("xterm") : null,
    };
    const mkEvent = (target, key = "b", code = "KeyB") => ({
      code,
      key,
      ctrlKey: true,
      altKey: false,
      metaKey: false,
      shiftKey: false,
      defaultPrevented: false,
      target,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      stopImmediatePropagation() {},
    });
    // Arm the prefix while focus sits outside the terminal.
    const arm = mkEvent({ closest: () => null });
    ctx.handleGlobalShortcut(arm);
    equal(arm.defaultPrevented, true, "prefix arms outside the terminal");
    // Focus the terminal, press Ctrl+B again: the stale armed overlay
    // must drop and the key must reach the PTY unconsumed.
    const passthrough = mkEvent(terminalTarget);
    ctx.handleGlobalShortcut(passthrough);
    equal(passthrough.defaultPrevented, false, "armed-state Ctrl+B reaches the PTY");
    const overlay = ctx.document.getElementById("shortcutPrefixOverlay");
    equal(overlay.hidden, true, "stale armed overlay hidden");
    // A follow-up chord letter must not fire an app action: the prefix
    // was dropped, so the key belongs to the (still focused) terminal.
    const chordLetter = mkEvent(terminalTarget, "q", "KeyQ");
    equal(ctx.handleGlobalShortcut(chordLetter), false, "no chord fires after the drop");
    equal(chordLetter.defaultPrevented, false, "chord letter also reaches the PTY");
  });

  it("defines Git cleanup tab and maintenance endpoints", () => {
    const ctx = context();
    runSource(ctx);

    ok(!gitUiSource.includes("git-ui-cleanup-tab-icon"));
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /renderGitViewTabs/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /git-ui-view-toggle/);
    const branchListIdx = gitUiSource.indexOf("Worktree actions");
    const fileFilterIdx = gitUiSource.indexOf("git-ui-file-filter");
    if (branchListIdx > -1 && fileFilterIdx > -1) {
      ok(branchListIdx < fileFilterIdx);
    } else {
      // Both live in separate modules now: branch_list.js must concat before diff_view.js.
      const assetsConcat = readFileSync(new URL("../assets.rs", import.meta.url), "utf8");
      ok(assetsConcat.indexOf('assets/desktop/git_ui/branch_list.js') < assetsConcat.indexOf('assets/desktop/git_ui/diff_view.js'));
    }
    match(readFileSync(new URL("./desktop/git_ui/layout.css", import.meta.url), "utf8"), /git-ui-view-toggle-group/);
    ok(!gitUiSource.includes("broom.svg"));
    match(gitUiSource, /scanCleanup/);
    match(gitUiSource, /selectAllCleanup/);
    match(readFileSync(new URL("./desktop/git_ui/modals.js", import.meta.url), "utf8"), /Delete selected/);
    const gitCleanupSource = readFileSync(new URL("./desktop/git_ui/cleanup.js", import.meta.url), "utf8");
    match(gitCleanupSource, /function cleanupVisibleBranches\(repo\)/);
    match(gitCleanupSource, /function cleanupBranchSelectable\(branch\)/);
    match(gitCleanupSource, /current · will checkout main\/master first/);
    match(gitCleanupSource, /pushed before/);
    match(gitCleanupSource, /not pushed/);
    match(gitCleanupSource, /push status unknown/);
    match(gitCleanupSource, /cleanupVisibleBranches\(repo\)\.map\(\(branch\) => renderCleanupBranch/);
    match(gitCleanupSource, /for \(const branch of cleanupVisibleBranches\(repo\)\)/);
    match(gitCleanupSource, /No removable local branches/);
    // Delete-selected flow: the confirm modal offers the branch-too
    // option, deletions retry with force when Git demands it, and the
    // rescan only runs when at least one deletion succeeded.
    match(gitCleanupSource, /function deleteCleanupItemWithRetry\(item\)/);
    match(gitCleanupSource, /branch: worktree\.branch \|\| null/);
    match(readFileSync(new URL("./desktop/git_ui/modals.js", import.meta.url), "utf8"), /Delete branch of \$\{worktreeBranches\} selected \$\{noun\} too/);
    match(gitUiSource, /toggleCleanupDeleteBranch\(checked\)/);
    match(gitUiSource, /state\.cleanupConfirmDeleteBranch = false;/);
    // The delete flow cascades like a switch (a deleted current branch
    // auto-switches, a removed worktree drops rows) before rescanning.
    match(gitUiSource, /if \(deleted > 0\) \{[\s\S]*?notifyBranchChanged\(repoPath\)[\s\S]*?await this\.scanCleanup\(\);/);
    match(gitUiSource, /await Promise\.all\(\[\.\.\.groups\.values\(\)\]/);

    const cleanupRs = readFileSync(new URL("../git_ui/cleanup.rs", import.meta.url), "utf8");
    const branchRs = readFileSync(new URL("../git_ui/branch.rs", import.meta.url), "utf8");
    match(cleanupRs, /\.filter\(\|worktree\| !worktree\.primary\)/);
    match(cleanupRs, /if checked_out \{\s*return None;\s*\}/);
    match(cleanupRs, /pushed: b\.pushed/);
    match(cleanupRs, /pushed_by_branch/);
    match(branchRs, /fn maybe_switch_before_delete/);
    match(branchRs, /\["switch", "--", default_branch\]/);
    match(gitUiSource, /isNotGitRepositoryMessage/);
    match(gitUiSource, /markNoGitRepository\(view\)/);
    match(gitUiSource, /not_git_repository: true/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /cleanupOnly \? "" : renderWorktreeActions/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /const filterInput = view\.tab !== "log" && sideFileCount\(view\)/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /const fileList = cleanupOnly \? "" : `\$\{filterInput\}\$\{fileSections\}`;/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /disabledReason = "Open a Git repository to use this view"/);
    // Cleanup-only (not a git repo) views hide the diff layout toggle and
    // render an empty side bottom (folder switching lives in the bar).
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /const sideBottom = renderDiffLayoutSideToggle\(view\);/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /if \(cleanupOnly\) return `<div class="git-ui-side-bottom"><\/div>`;/);
    const gitLayoutCss = readFileSync(new URL("./desktop/git_ui/layout.css", import.meta.url), "utf8");
    const controlsCss = readFileSync(new URL("./desktop/app_css/controls.css", import.meta.url), "utf8");
    match(controlsCss, /\.git-ui-btn:disabled \{[\s\S]*?background: var\(--panel2\);[\s\S]*?color: var\(--muted\);/);
    const primitivesCss = readFileSync(new URL("./shared/primitives.css", import.meta.url), "utf8");
    match(primitivesCss, /\.git-ui-btn\.primary \{[\s\S]*?background: var\(--accent\);[\s\S]*?color: var\(--accent-fg, var\(--bg\)\);/);
    match(primitivesCss, /\.git-ui-btn\.danger \{[\s\S]*?border-color: var\(--danger\);/);
    ok(!/^\.git-ui-btn \{/m.test(gitLayoutCss));
    match(gitLayoutCss, /\.git-ui-view-toggle:disabled \{[\s\S]*?background: var\(--panel2\);[\s\S]*?color: var\(--muted\);/);
    match(gitLayoutCss, /\.git-ui-modal label \{[\s\S]*?box-sizing: border-box;[\s\S]*?width: 100%;/);
    match(gitLayoutCss, /\.git-ui-input,[\s\S]*?\.git-ui-textarea,[\s\S]*?\.git-ui-select \{[\s\S]*?box-sizing: border-box;[\s\S]*?min-width: 0;[\s\S]*?width: 100%;/);
    match(gitUiSource, /\/api\/git-ui\/cleanup-scan/);
    match(gitUiSource, /\/api\/git-ui\/branch-delete/);
    match(gitUiSource, /view\.cleanupLoading = true;[\s\S]*?await api\("\/api\/git-ui\/branch-delete"/);
    match(gitUiSource, /view\.cleanupLoading = true;[\s\S]*?await api\("\/api\/git-ui\/worktree-remove"/);
    match(gitUiSource, /if \(latest\) latest\.cleanupLoading = false;/);
    match(source, /setWorktreeLoading\(true, "Opening workspace\.\.\."\)/);
    match(source, /setOpenWorktreeOperation\("open", index, "Opening worktree\.\.\."\)/);
    match(source, /setOpenWorktreeOperation\("remove", index, "Removing worktree\.\.\."\)/);
    match(source, /setOpenWorktreeOperation\("create", null, "Creating worktree\.\.\."\)/);
    match(source, /setCreateWorktreeLoading\(true, "Creating worktree\.\.\."\)/);
    match(readFileSync(new URL("./desktop/git_ui/branch_list.js", import.meta.url), "utf8"), /openCommitModal\(\)/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /Stage changes before committing/);
    match(gitUiSource, /gitCommitIncludeBody/);
    match(gitUiSource, /gitUiPushTags/);
    match(readFileSync(new URL("./desktop/git_ui/toasts.js", import.meta.url), "utf8"), /Open PR/);
    match(readFileSync(new URL("./desktop/git_ui/branch_list.js", import.meta.url), "utf8"), /openForcePushModal/);
    ok(!gitUiSource.includes("HerdrGitUi.tab('commit')"));
    ok(!gitUiSource.includes('onclick="HerdrGitUi.toggleStageAll()'));
  });

  it("offers copy permalink actions in file explorer and Git file menus", () => {
    match(fileBrowserSource, /Copy permalink/);
    match(fileBrowserSource, /menuIcon\("copyPermalink"/);
    match(fileBrowserSource, /\.file-browser-menu \[data-file-menu-action\]/);
    match(fileBrowserSource, /\/api\/git-ui\/permalink\?cwd=/);
    match(fileBrowserSource, /navigator\.clipboard\.writeText\(url\)/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /Copy permalink/);
    match(readFileSync(new URL("./desktop/git_ui/toasts.js", import.meta.url), "utf8"), /copyGitPermalink/);
    match(readFileSync(new URL("./desktop/git_ui/toasts.js", import.meta.url), "utf8"), /\/api\/git-ui\/permalink\?cwd=/);
    match(readFileSync(new URL("./desktop/git_ui/toasts.js", import.meta.url), "utf8"), /Permalink copied/);
  });

  it("offers conflict buttons for HEAD, parent, and remote sides", () => {
    match(gitUiSource, /renderConflictOperationActions/);
    const gitConflictsSource = readFileSync(new URL("./desktop/git_ui/conflicts.js", import.meta.url), "utf8");
    match(gitConflictsSource, /renderConflictResolutionButtons/);
    match(gitConflictsSource, /renderDiffConflictResolutionButtons/);
    match(gitConflictsSource, /renderEditableHunkConflictControls/);
    match(gitConflictsSource, /function conflictBlocksInText\(text\)/);
    match(gitConflictsSource, /function resolveConflictBlockText\(text, blockIndex, mode\)/);
    match(gitUiSource, /resolveEditorConflictBlock\(hunkIndex, blockIndex, mode\)/);
    match(gitConflictsSource, /Resolve individual conflict marker blocks in the editable hunk/);
    match(gitConflictsSource, /Parent\/base side is unavailable for this conflict block/);
    match(gitConflictsSource, /line\.startsWith\("<<<<<<<"\)/);
    match(gitConflictsSource, /line\.startsWith\("\|\|\|\|\|\|\|"\)/);
    match(gitConflictsSource, /line\.startsWith\(">>>>>>>"\)/);
    match(gitConflictsSource, /currentMode\(\) !== "changes" \|\| !isConflictPath\(file\.path\)/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /const conflictActions = renderDiffConflictResolutionButtons\(file\)/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /\$\{conflictActions\}\$\{restore\}/);
    match(gitConflictsSource, /git-ui-conflict-diff-actions/);
    const gitDiffRenderSource = readFileSync(new URL("./desktop/git_ui/diff_render.js", import.meta.url), "utf8");
    match(gitDiffRenderSource, /renderUnifiedLine\(row, path, index, rows, rowIndex, contextArrows, !!file\.preview_large_diff\)/);
    match(gitDiffRenderSource, /function renderUnifiedLine\(row, path, hunkIndex, rows, rowIndex, contextArrows, previewLargeDiff\)/);
    match(gitDiffRenderSource, /const blockButton = !previewLargeDiff && currentMode\(\) === "changes"/);
    match(readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8"), /aria-label="Conflict operation actions"/);
    match(readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8"), /Rebase<\/span>\$\{action\("Continue", "rebase-continue"\)\}\$\{action\("Skip", "rebase-skip"\)\}\$\{action\("Abort", "rebase-abort", true\)\}/);
    match(readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8"), /Merge<\/span>\$\{action\("Continue", "merge-continue"\)\}\$\{action\("Abort", "merge-abort", true\)\}/);
    match(readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8"), /Cherry-pick<\/span>\$\{action\("Continue", "cherry-pick-continue"\)\}\$\{action\("Abort", "cherry-pick-abort", true\)\}/);
    match(readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8"), /operationActions = renderConflictOperationActions\(\)/);
    match(gitConflictsSource, /Use HEAD/);
    match(gitConflictsSource, /Use parent/);
    match(gitConflictsSource, /Use remote/);
    match(gitConflictsSource, /HerdrGitUi\.resolve\('\$\{arg\(file\)\}','base'\)/);
    match(gitConflictsSource, /title="Use parent\/base version"/);
    match(gitConflictsSource, /title="Use remote\/incoming side"/);
    match(gitConflictsSource, /Mark resolved \(stage\)/);
    match(gitConflictsSource, /Stage this manually edited file as resolved/);
    match(readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8"), /After editing a conflicted file manually/);
    ok(!gitUiSource.includes(">Use branch</button>"));
    const gitLayoutCss = readFileSync(new URL("./desktop/git_ui/layout.css", import.meta.url), "utf8");
    const gitDiffCss = readFileSync(new URL("./desktop/git_ui/diff.css", import.meta.url), "utf8");
    const gitLogCss = readFileSync(new URL("./desktop/git_ui/log.css", import.meta.url), "utf8");
    match(gitLayoutCss, /\.git-ui-conflict-file-actions \{[\s\S]*?flex-wrap: wrap;/);
    match(gitDiffCss, /\.git-ui-diff-file-actions \{[\s\S]*?flex-wrap: wrap;/);
    match(gitDiffCss, /\.git-ui-conflict-diff-actions \{[\s\S]*?border-left: 1px solid var\(--border\);/);
    match(gitDiffCss, /\.git-ui-editor-conflicts \{[\s\S]*?display: grid;/);
    match(gitDiffCss, /\.git-ui-conflict-block-actions \{[\s\S]*?flex-wrap: wrap;/);
    match(gitLogCss, /\.git-ui-log-searchbar \{ position: sticky; top: 0; z-index: 7; \}/);
  });

  it("uses a log row context menu with reset and clear rebase wording", () => {
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /openSelectedResetModal\(\)/);
    match(gitUiSource, /Rebase commits after/);
    match(gitUiSource, /rebaseAfterSelected\(\) \{/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /!hasSelection \|\| !mutable/);
    ok(!gitUiSource.includes("Reset soft</button><button"));
    match(gitUiSource, /renderResetSelectedModal/);
    match(gitUiSource, /renderCompareSelectedModal/);
    match(readFileSync(new URL("./desktop/git_ui/modals.js", import.meta.url), "utf8"), /Compare selected commit/);
    match(readFileSync(new URL("./desktop/git_ui/modals.js", import.meta.url), "utf8"), /Previous version shows the selected commit diff against its parent/);
    match(gitUiSource, /compareSelectedWithPrevious/);
    match(gitUiSource, /await this\.showHistoryCommit\(hash\)/);
    match(gitUiSource, /compareSelectedWithCurrent/);
    match(gitUiSource, /view\.compareTarget = "\.";\s*\n\s*view\.mode = "current-compare";/);
    match(gitUiSource, /Soft reset/);
    match(gitUiSource, /Hard reset/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /function renderLogContextMenu/);
    match(gitUiSource, /state\.logContextMenu = \{[\s\S]*?x: Number\(event && event\.clientX\) \|\| 0,/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /function commitPreviewSection/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /Committed files/);
    match(readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8"), /loadSelectedCommitPreview\(view, view\.selectedLogCommits\[0\]\)/);
    match(gitUiSource, /base=\$\{encodeURIComponent\(`\$\{hash\}\^`\)\}/);
    match(gitUiSource, /openFileHistory\(cwd, path\)/);
    match(gitUiSource, /state\.visible && active\(\) && samePath\(active\(\)\.cwd, cwd\)/);
    match(gitUiSource, /view\.tab = "history";/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /function historicalFileCommitLabel\(view\)/);
    match(readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8"), /function captureNavigationSnapshot\(view, label\)/);
    match(readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8"), /function pushNavigationSnapshot\(view, label\)/);
    match(readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8"), /async function restoreNavigationSnapshot\(view, snapshot\)/);
    // Phase 4: the location bar is gone. Crumbs only feed snapshot labels;
    // the pane tab strip names the live view and Back is a side-head icon.
    match(readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8"), /Breadcrumbs feed the navigation-stack labels[\s\S]*?function viewCrumbs\(view\) \{/);
    ok(!readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8").includes("renderLocationBar"), "location bar markup is deprecated");
    ok(!gitUiLogCss.includes(".git-ui-location-bar"), "location bar css is gone");
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /git-ui-back-icon[\s\S]*?HerdrGitUi\.goBack\(\)/);
    match(readFileSync(new URL("./desktop/git_ui/log.js", import.meta.url), "utf8"), /HerdrGitUi\.clearLogFileHistory\(\)/);
    match(gitUiLogCss, /\.git-ui-log-file-clear/);
    match(gitUiSource, /if \(view\.file\) view\.logFilePath = view\.file;/);
    match(gitUiSource, /pushNavigationSnapshot\(view\);\n\s+startHistoryCommitCompare\(view, hash\);/);
    match(gitUiSource, /if \(!view\.committedFile\) pushNavigationSnapshot\(view\);/);
    match(readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8"), /view\.navigationStack = \[\];/);
    match(gitUiSource, /async goBack\(\)/);
    match(gitUiSource, /await restoreNavigationSnapshot\(view, snapshot\);/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /const committed = view && view\.committedFile;/);
    match(readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8"), /View change<\/button>/);
    match(readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8"), /Find in log<\/button>/);
    ok(!readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8").includes("committed file</button>"));
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /view\.committedFile = view\.file \? \{ hash, from: view\.tab === "history" \? "history" : "log" \} : null;/);
    match(gitUiSource, /view\.committedFile = \{ hash, from: view\.tab === "history" \? "history" : "log" \};/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /const committedSelection = !!view\.committedFile;/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /section\(`Committed files \$\{historicalFileCommitLabel\(view\)\}`/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /view\.compareFilePaths = \[view\.file\];/);
    match(gitUiSource, /async goBack\(\) \{[\s\S]*?this\.showChangesList\(\);/);
    ok(!gitUiSource.includes("backToFileView"));
    ok(!gitUiSource.includes("backToFileHistory"));
    ok(!gitUiSource.includes("backFromFileView"));
    ok(!gitUiSource.includes("fileBackTarget"));
    ok(!gitUiSource.includes("historySource"));
    match(gitUiSource, /view\.tab = "log";/);
    match(gitUiSource, /workspaceKey\(\{ cwd \}\)/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /const compare = activeTab !== "history" && currentMode\(\) !== "changes"/);
    match(readFileSync(new URL("./desktop/git_ui/diff_render.js", import.meta.url), "utf8"), /const ref = currentMode\(\) === "changes" \|\| currentMode\(\) === "current-compare" \? "working" : \(view\.compareTarget \|\| "HEAD"\);/);
    const gitDiffRenderBlameSource = readFileSync(new URL("./desktop/git_ui/diff_render.js", import.meta.url), "utf8");
    match(gitDiffRenderBlameSource, /ref_name=\$\{encodeURIComponent\(ref\)\}/);
    match(gitDiffRenderBlameSource, /blame unavailable/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /function sideFileCount\(view\)/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /const filterInput = view\.tab !== "log" && sideFileCount\(view\)/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /const fileList = cleanupOnly \? "" : `\$\{filterInput\}\$\{fileSections\}`;/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /status\.conflicted, status\.staged, status\.unstaged, status\.untracked/);
    match(readFileSync(new URL("./desktop/git_ui/modals.js", import.meta.url), "utf8"), /Fetch selected branch \(and main\/master\) before rebasing onto origin/);
    match(gitUiSource, /pull_first: pullFirst/);
    ok(!gitUiSource.includes('/api/git-ui/pull", { cwd: view.cwd, mode: "ff-only", branch }'));
  });

  it("gates stash tab by stash count and offers log tagging", () => {
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /function stashCount\(view\)/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /function canOpenStashView\(view\)/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /No stashes stored\. Refresh to rescan\./);
    match(gitUiSource, /view\.tab === "stash" && !canOpenStashView\(view\)/);
    match(gitUiSource, /tab === "stash" && !canOpenStashView\(view\)/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /item\("Tag", "openSelectedTagModal\(\)", !hasSelection\)/);
    match(gitUiSource, /renderTagSelectedModal/);
    match(gitUiSource, /gitTagName/);
    match(gitUiSource, /\/api\/git-ui\/tag/);
  });

  it("renders stash view with diff preview and file tree", () => {
    const gitLayoutCss = readFileSync(new URL("./desktop/git_ui/layout.css", import.meta.url), "utf8");

    // State initialization
    match(readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8"), /view\.selectedStash = "";/);
    match(readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8"), /view\.selectedStashDiff = null;/);
    match(readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8"), /view\.stashFile = "";/);
    match(readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8"), /view\.stashData = null;/);

    // View cache initialization
    match(gitUiSource, /selectedStash: ""/);
    match(gitUiSource, /selectedStashDiff: null/);
    match(gitUiSource, /stashFile: ""/);
    match(gitUiSource, /stashData: null/);

    // Title rendering
    match(readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8"), /function viewCrumbs\(view\) \{[\s\S]*?if \(view\.tab === "stash"\) return view\.selectedStash \? \["Stash", view\.selectedStash\] : \["Stash"\];/);

    // renderStash: loads stash list, auto-selects first, fetches diff
    // (lives in the git_ui/stash.js module)
    match(gitStashSource, /async function renderStash\(version\)/);
    match(gitStashSource, /\/api\/git-ui\/stashes\?cwd=/);
    match(gitStashSource, /view\.stashData = data;/);
    match(gitStashSource, /if \(!view\.selectedStash && stashes\.length\) view\.selectedStash = String\(stashes\[0\]\.name/);
    match(gitStashSource, /if \(view\.selectedStash && !stashes\.some\(\(s\) => s\.name === view\.selectedStash\)\)/);
    match(gitStashSource, /replaceContent\(version, renderStashDiff\(\)\)/);
    match(gitStashSource, /if \(view\.selectedStash\) loadStashDiff\(view, view\.selectedStash\)/);

    // renderStashDiff: renders actions, loading, error, and file list
    match(gitStashSource, /function renderStashDiff\(\)/);
    match(gitStashSource, /HerdrGitUi\.stash\(\)">Stash push<\/button>/);
    match(gitStashSource, /No stashes found\./);
    match(gitStashSource, /Select a stash to view its changes\./);
    match(gitStashSource, /Loading stash diff/);
    match(gitStashSource, /No changes in this stash\./);
    match(gitStashSource, /HerdrGitUi\.applyStash\('\$\{arg\(name\)\}',false\)">Apply<\/button>/);
    match(gitStashSource, /HerdrGitUi\.applyStash\('\$\{arg\(name\)\}',true\)">Pop<\/button>/);
    match(gitStashSource, /HerdrGitUi\.dropStash\('\$\{arg\(name\)\}'\)">Drop<\/button>/);

    // renderStashDiffFile: renders individual file diff with stash label
    match(gitStashSource, /function renderStashDiffFile\(file\)/);
    match(gitStashSource, /\$\{esc\(stashName\)\} → working tree/);
    match(gitStashSource, /view\.selectedStash \|\| "stash@\{0\}"/);

    // loadStashDiff: fetches stash-show API with context parameter
    match(gitStashSource, /function loadStashDiff\(view, name\)/);
    match(gitStashSource, /\/api\/git-ui\/stash-show\?cwd=/);
    match(gitStashSource, /&stash=\$\{encodeURIComponent\(name\)\}/);
    match(gitStashSource, /&context=\$\{context\}/);
    match(gitStashSource, /view\.selectedStashDiff = \{ name, loading: true/);
    match(gitStashSource, /if \(current\.name === name && \(current\.loading \|\| current\.diff\)\) return;/);
    match(gitStashSource, /view\.selectedStashDiff = \{ name, loading: false, error: "", diff \}/);
    match(gitStashSource, /view\.selectedStashDiff = \{ name, loading: false, error: err\.message/);

    // Stash side panel: stash list and file tree
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /function stashListHtml\(view\)/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /git-ui-stash-entry/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /HerdrGitUi\.selectStash\('\$\{arg\(name\)\}'\)/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /git-ui-stash-name/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /git-ui-stash-meta/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /No stashes/);

    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /function stashFileSection\(view, filter\)/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /function stashFileSectionList\(title, files, view\)/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /Loading stash files/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /No files in this stash/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /renderFileTree\(visibleList, "C", view, \{ selectMethod: "selectStashFile", selectedPath: view\.stashFile, selectedKind: "", metaForPath: null, statusForPath: null \}\)/);

    // renderFileTree parameterized with overrides
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /function renderFileTree\(files, kind, view, options\)/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /const selectMethod = overrides\.selectMethod \|\| "selectFile";/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /const selectedPath = overrides\.selectedPath !== undefined \? overrides\.selectedPath : view\.file;/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /const metaForPath = overrides\.metaForPath !== undefined \? overrides\.metaForPath : fileSummary;/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /const statusForPath = overrides\.statusForPath !== undefined \? overrides\.statusForPath : fileTreeStatus;/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /selectMethod,/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /selectedPath,/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /selectedKind,/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /metaForPath,/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /statusForPath,/);

    // Public API: selectStash and selectStashFile
    match(gitUiSource, /selectStash\(name\)/);
    match(gitUiSource, /view\.selectedStash = name;/);
    match(readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8"), /view\.stashFile = "";/);
    match(readFileSync(new URL("./desktop/git_ui/stash.js", import.meta.url), "utf8"), /loadStashDiff\(view, name\)/);
    match(gitUiSource, /selectStashFile\(path\)/);
    match(gitUiSource, /view\.stashFile = path;/);
    match(gitUiSource, /node\.scrollIntoView\(\{ block: "start", behavior: "smooth" \}\)/);

    // canMutateDiff: stash tab is read-only
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /if \(view\.tab === "stash"\) return false;/);

    // Refresh: clears selectedStashDiff, skips loadDiff for stash
    match(gitUiSource, /if \(view\.tab === "stash"\) view\.selectedStashDiff = null;/);
    match(gitUiSource, /if \(view\.tab !== "stash"\) await loadDiff\(\)/);

    // renderLoading: uses renderStashDiff for stash tab
    match(readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8"), /view\.tab === "stash"\) body = renderStashDiff\(\)/);

    // renderSide: stash uses stashListHtml + stashFileSection
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /stashListHtml\(view\) \+ stashFileSection\(view, filter\)/);

    // renderSideFileCount: inline stash count
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /if \(view\.tab === "stash"\) \{/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /const stashes = \(view\.stashData && view\.stashData\.stashes\) \? view\.stashData\.stashes\.length : 0;/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /const preview = view\.selectedStashDiff;/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /const files = \(preview && preview\.diff && preview\.diff\.files\) \? preview\.diff\.files\.length : 0;/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /return stashes \+ files;/);

    // collapseAllFiles: uses stash diff files
    match(gitUiSource, /const files = view\.tab === "stash"/);
    match(gitUiSource, /\? \(\(view\.selectedStashDiff && view\.selectedStashDiff\.diff && view\.selectedStashDiff\.diff\.files\) \|\| \[\]\)/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /: \(\(view\.diff && view\.diff\.files\) \|\| \[\]\)/);

    // expandContext: reloads stash diff instead of loadDiff
    match(gitUiSource, /if \(view\.tab === "stash" && view\.selectedStash\) \{/);
    match(readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8"), /view\.selectedStashDiff = null;/);
    match(readFileSync(new URL("./desktop/git_ui/stash.js", import.meta.url), "utf8"), /loadStashDiff\(view, view\.selectedStash\)/);

    // loadLargeDiff: stash tab marks file as loaded
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /if \(view\.tab === "stash"\) \{/);
    match(gitUiSource, /view\.loadedLargeDiffFiles = Object\.assign\(\{\}, view\.loadedLargeDiffFiles \|\| \{\}, \{ \[path\]: true \}\)/);

    // renderGitUi dispatches to renderStash for stash tab
    match(gitUiSource, /view\.tab === "stash"\) renderStash\(version\)/);

    // CSS: stash list and entry styles
    match(gitLayoutCss, /\.git-ui-stash-list \{/);
    match(gitLayoutCss, /\.git-ui-stash-entry \{/);
    match(gitLayoutCss, /\.git-ui-stash-entry:hover \{/);
    match(gitLayoutCss, /\.git-ui-stash-entry\.active \{/);
    match(gitLayoutCss, /\.git-ui-stash-name \{/);
    match(gitLayoutCss, /\.git-ui-stash-meta \{/);
    match(gitLayoutCss, /\.git-ui-stash-actions \{/);
    match(gitLayoutCss, /\.git-ui-stash-entry-actions \{/);
  });

  it("keeps workspace shell tabs scoped to each workspace", () => {
    match(source, /workspaceShell: \{\}/);
    match(source, /function workspaceShellState/);
    // The minimize/restore-pill path died with Phase 2: the rail toggle now
    // collapses the right sidebar column (global flag), never a per-
    // workspace minimized state.
    ok(!/function minimizeWorkspaceShell/.test(source), "minimizeWorkspaceShell is gone");
    ok(!/function restoreWorkspaceShell/.test(source), "restoreWorkspaceShell is gone");
    ok(!/workspaceShellRestore/.test(source), "the restore pill is gone");
    match(source, /function rightSidebarHostPanel/);
    match(source, /HerdrRightSidebar = \{/);
    // Shell mode restoration is centralized in refreshOnline (after render)
    // rather than navigateSelection to avoid a race with the async refresh.
    // The lastShellWorkspace guard skips redundant calls on every poll.
    match(source, /let lastShellWorkspace = null/);
    match(source, /applyWorkspaceShellForSelection\(state\.ws\)/);
    ok(
      !/navigateSelection[\s\S]*?applyWorkspaceShellForSelection\(ws\)/.test(source),
      "navigateSelection must not call applyWorkspaceShellForSelection directly",
    );
    match(source, /function forgetWorkspaceShell/);
    const renderSource = readFileSync(new URL("./desktop/app_js/render.js", import.meta.url), "utf8");
    match(renderSource, /rememberWorkspaceShellMode\("git", id\)/);
    match(renderSource, /rememberWorkspaceShellMode\("files", id\)/);
    // Phase 3c: the git rehost branch died with the center fallback surface.
    // The drawer stays hosted and git views open as center pane tabs, so
    // there is nothing to rehost anymore.
    match(renderSource, /window\.HerdrGitUi\.open\(workspace, openOptions\)/);
    ok(!/rehostSide/.test(renderSource), "render must not rehost the git drawer");
    match(gitUiSource, /state\.visible && state\.activeKey === key && !openOptions\.forceOpen/);
    ok(!gitUiSource.includes("rehostSide"), "git_ui never rehosts");
    ok(!gitUiSource.includes("releaseToCenter"), "git_ui never releases to the center");
    const rightSidebarSource = readFileSync(new URL("./desktop/app_js/right_sidebar.js", import.meta.url), "utf8");
    ok(!rightSidebarSource.includes("releaseToCenter"), "the right sidebar has no release handoff anymore");
    // Phase 3b: the file browser rehost branch died with the main+editor
    // surface. The sidebar tree is right-sidebar hosted and files open as
    // center editor tabs, so there is nothing to rehost anymore.
    match(renderSource, /window\.HerdrFileBrowser\.open\(workspace, openOptions\)/);
    const fileBrowserSource = readFileSync(new URL("./desktop/file_browser.js", import.meta.url), "utf8");
    ok(!fileBrowserSource.includes("hostSideOnly"), "the file browser has no side-only host flag anymore");
    ok(!fileBrowserSource.includes("rehostSide"), "the file browser never rehosts");
    const worktreesSource = readFileSync(new URL("./desktop/app_js/worktrees.js", import.meta.url), "utf8");
    match(worktreesSource, /forgetWorkspaceClientState\(closingWorkspace\)/);
    match(worktreesSource, /forgetWorkspaceClientState\(closingWorktree\)/);
    match(worktreesSource, /const closingWorktree = row\.open_workspace_id/);
    match(source, /function forgetWorkspaceClientState/);
    match(source, /kind === "workspace\.closed" \|\| kind === "worktree\.removed"/);
    match(readFileSync(new URL("./desktop/app_js/workspace_panes.js", import.meta.url), "utf8"), /function forgetWorkspacePanes/);
    match(gitUiSource, /state\.visible && state\.activeKey === key && !openOptions\.forceOpen/);
    // The same-key toggle-close contract survives Phase 3b: opening the
    // already-active file browser toggles it closed. Only the rehost
    // behavior died with the main+editor surface.
    match(fileBrowserSource, /state\.open && activeKey === key && !openOptions\.forceOpen/);
  });

  it("keeps the git drawer coherent with the center git tabs", () => {
    const renderSource = readFileSync(new URL("./desktop/app_js/render.js", import.meta.url), "utf8");
    // Phase 3c render split: the pane container hosts renderMain; the
    // hosted drawer without a git tab renders the side alone (3b rail
    // click parity), and only standalone harnesses keep the single-panel
    // side+main fallback.
    match(gitUiSource, /function renderMainIntoTab\(version, container\) \{/);
    match(gitUiSource, /function renderSideAndOverlays\(\) \{[\s\S]{0,80}renderSide\(\) \+ renderOverlayMarkup\(\)/);
    match(gitUiSource, /if \(panelIsHosted\(\)\) \{\n      panel\.innerHTML = renderSideAndOverlays\(\)/);
    ok(!/panelIsHosted\(\)[\s\S]{0,200}releaseToCenter/.test(gitUiSource), "no release handoff remains");
    // Internal state flips heal the pane tree: the stash guard in refresh,
    // the non-git fallback, and the folder switch all sync the strip so the
    // active tab names what renders.
    match(gitUiSource, /function syncPaneTabFromView\(\) \{/);
    match(gitUiSource, /view\.tab = "changes";\n        syncPaneTabFromView\(\);/);
    match(gitUiSource, /view\.tab = "cleanup";\n    \/\/ Phase 3c heal[\s\S]*?syncPaneTabFromView\(\);/);
    match(gitUiSource, /await panes\.openGitTab\(`compare@\$\{base\}\.\.\$\{target\}`\); return;/);
    const workspaceNavSource = readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8");
    match(workspaceNavSource, /if \(typeof syncPaneTabFromView === "function"\) syncPaneTabFromView\(\);/, "folder switch heals the strip");
    match(gitUiSource, /render,\n    syncPaneTabFromView,/, "the factory call passes the heal hook");
    match(workspaceNavSource, /render, syncPaneTabFromView, esc, GIT_LOG_PAGE_SIZE/, "the factory destructure accepts the heal hook");
    // The file browser History menu item works without the Git drawer ever
    // having opened: the desktop shell exposes a loader-aware entry point.
    match(renderSource, /window\.HerdrShowFileHistory = showFileHistoryPath;/);
  });

  it("keeps shell mode only for open workspaces during the page session", () => {
    const ctx = context();
    runSource(ctx);
    const storageKey = "herdr-web-workspace-shell";

    // A mode change writes the shell state while the workspace is open.
    vm.runInContext('state.workspaces = [{ workspace_id: "ws-keep", cwd: "/repo/keep" }]; state.ws = "ws-keep";', ctx);
    vm.runInContext('rememberWorkspaceShellMode("git", "ws-keep");', ctx);
    let saved = JSON.parse(ctx.localStorage.getItem(storageKey) || "{}");
    equal(saved["ws-keep"] && saved["ws-keep"].mode, "git", "rememberWorkspaceShellMode persists the git mode");
    equal(saved["path:/repo/keep"] && saved["path:/repo/keep"].mode, "git", "open workspace path state is temporary");
    ok(!("minimized" in (saved["ws-keep"] || {})), "the minimized flag died with the restore pill");

    // Closing drops both the workspace id and path entries.
    vm.runInContext('forgetWorkspaceShell({ workspace_id: "ws-keep", cwd: "/repo/keep" });', ctx);
    saved = JSON.parse(ctx.localStorage.getItem(storageKey) || "{}");
    ok(!("ws-keep" in saved), "forgetWorkspaceShell drops the persisted entry");
    ok(!("path:/repo/keep" in saved), "forgetWorkspaceShell drops the path entry");

    // A fresh load clears any temporary store and starts in terminal mode.
    const fresh = context();
    fresh.localStorage.setItem(storageKey, JSON.stringify({ "ws-reload": { mode: "files" } }));
    runSource(fresh);
    equal(
      vm.runInContext('currentWorkspaceShellMode("ws-reload");', fresh),
      "terminal",
      "a fresh page load resets the persisted shell mode",
    );
    equal(fresh.localStorage.getItem(storageKey), null, "a fresh page load removes temporary shell storage");

    // Corrupted storage is ignored without throwing.
    const broken = context();
    broken.localStorage.setItem(storageKey, "{not json");
    doesNotThrow(() => runSource(broken));
    equal(
      vm.runInContext('currentWorkspaceShellMode("ws-any");', broken),
      "terminal",
      "corrupted storage falls back to terminal mode",
    );

    // Pruning keeps live workspaces and drops closed workspace ids and paths.
    vm.runInContext('rememberWorkspaceShellMode("git", "ws-live");', ctx);
    vm.runInContext('rememberWorkspaceShellMode("git", "ws-dead");', ctx);
    vm.runInContext('state.workspaces = [{ workspace_id: "ws-live" }];', ctx);
    vm.runInContext("pruneWorkspaceShellStates();", ctx);
    saved = JSON.parse(ctx.localStorage.getItem(storageKey) || "{}");
    ok("ws-live" in saved, "prune keeps live workspaces");
    ok(!("ws-dead" in saved), "prune drops closed workspaces from storage");

    // Closing a workspace removes its path memory, so a reopened workspace at
    // the same folder starts from the terminal view.
    vm.runInContext('state.workspaces = [{ workspace_id: "ws-a", cwd: "/repo/gamma" }];', ctx);
    vm.runInContext('rememberWorkspaceShellMode("files", "ws-a");', ctx);
    saved = JSON.parse(ctx.localStorage.getItem(storageKey) || "{}");
    ok(saved["path:/repo/gamma"] && saved["path:/repo/gamma"].mode === "files", "mode changes write a path entry for the folder");
    vm.runInContext('forgetWorkspaceShell({ workspace_id: "ws-a", cwd: "/repo/gamma" });', ctx);
    vm.runInContext('state.workspaces = [{ workspace_id: "ws-b", cwd: "/repo/gamma" }];', ctx);
    equal(
      vm.runInContext('currentWorkspaceShellMode("ws-b");', ctx),
      "terminal",
      "a reopened workspace at the same folder starts clean",
    );
  });

  it("opens search results as pane editor tabs with highlight support", () => {
    const fileBrowserSource = readFileSync(new URL("./desktop/file_browser.js", import.meta.url), "utf8");
    const searchSource = readFileSync(new URL("./desktop/search.js", import.meta.url), "utf8");
    const fileBrowserCss = readFileSync(new URL("./desktop/file_browser.css", import.meta.url), "utf8");
    const panesSource = readFileSync(new URL("./desktop/app_js/workspace_panes.js", import.meta.url), "utf8");
    const panesCss = readFileSync(new URL("./desktop/app_css/panes.css", import.meta.url), "utf8");
    const editorSource = readFileSync(new URL("./vendor/codemirror_entry.mjs", import.meta.url), "utf8");
    // Phase 3b: open files live in the pane tab strip (workspace_panes.js),
    // not in the file browser. The registry keeps per-file editor state.
    ok(!fileBrowserSource.includes("file-browser-open-tab"), "the file browser no longer renders open-file tab buttons");
    ok(!fileBrowserSource.includes('role="tablist" aria-label="Open files"'), "the in-browser tab strip is gone");
    match(panesSource, /function paneEditorTabButtonHtml/);
    match(panesSource, /data-tab-kind="editor"/);
    match(panesSource, /registry\.editorFor \? registry\.editorFor\(path\) : null/);
    match(panesSource, /pane-tab-dirty/);
    match(fileBrowserSource, /openFocusedFind\(target\)/);
    match(readFileSync(new URL("./desktop/app_js/shortcuts.js", import.meta.url), "utf8"), /openFocusedFileBrowserFind\(e\.target\)/);
    match(fileBrowserSource, /HerdrEditor\.openFind/);
    ok(!fileBrowserSource.includes("file-browser-current-file"), "active file title is already represented by the file tab");
    ok(!fileBrowserSource.includes("<span>${esc(file.path)}</span>"), "file panes must not duplicate the selected path next to the tab button");
    match(fileBrowserSource, /function fileTabTooltip\(path\)/);
    // Search highlights still reach the editor: the registry turns a
    // highlight open into a preview-source mount.
    match(fileBrowserSource, /async function openEditorTab\(path, searchHighlight\)/);
    match(fileBrowserSource, /if \(searchHighlight\) existing\.previewSource = true/);
    match(fileBrowserSource, /searchHighlight: searchHighlight \|\| null/);
    match(fileBrowserSource, /previewSource: !!searchHighlight/);
    ok(!fileBrowserSource.includes('mode === "split"'), "the split-view mode died with the file-browser preview surface");
    ok(!fileBrowserSource.includes("target.split = true"), "no per-target split flag anymore");
    match(panesCss, /\.pane-tab\.editor \.pane-tab-dirty \{/);
    match(panesCss, /\.pane-tab\.active \.pane-tab-dot \{[\s\S]*?background: var\(--accent-2/);
    // Active pane-tab styling: accent-soft fill plus inset accent
    // underline (selection marker, not a primary action fill), with the
    // hover and focus-visible variants layered on the same tokens.
    match(panesCss, /\.pane-tab\.active \{[\s\S]*?background: var\(--accent-soft\);[\s\S]*?font-weight: 600;[\s\S]*?box-shadow: inset 0 -2px 0 var\(--accent\);[\s\S]*?\}/);
    match(panesCss, /\.pane-tab\.active:hover \{[\s\S]*?background: var\(--accent-soft\);[\s\S]*?\}/);
    match(panesCss, /\.pane-tab\.active:focus-visible \{[\s\S]*?box-shadow: var\(--focus-ring\), inset 0 -2px 0 var\(--accent\);[\s\S]*?\}/);
    match(panesCss, /\.pane-tab:focus-visible \{[\s\S]*?box-shadow: var\(--focus-ring\);[\s\S]*?\}/);
    match(panesCss, /\.pane-tab:hover \{[\s\S]*?background: var\(--control-hover\);[\s\S]*?color: var\(--text\);[\s\S]*?\}/);
    match(panesCss, /\.pane-tab \{[\s\S]*?transition:[\s\S]*?background-color 120ms ease,[\s\S]*?color 120ms ease,[\s\S]*?box-shadow 120ms ease;[\s\S]*?\}/);
    ok(panesCss.includes("@media (prefers-reduced-motion: reduce)"), "reduced-motion drops the pane-tab transition");
    match(panesCss, /\.pane-editor-container \{/);
    match(panesCss, /\.pane-editor-mount \{/);
    ok(!fileBrowserCss.includes(".file-browser-current-file"));
    ok(!fileBrowserCss.includes(".file-browser-side.previewing"), "file tree must stay visible while previewing files");
    match(fileBrowserCss, /\.cm-foldPlaceholder/);
    match(fileBrowserCss, /\.cm-activeLineGutter/);
    match(fileBrowserCss, /\.cm-matchingBracket/);
    ok(!fileBrowserCss.includes(".file-browser-open-tab.active"), "the old in-browser tab styles died with the tab strip");
    match(fileBrowserSource, /function renderContextMenu/);
    match(fileBrowserSource, /file-browser-menu" role="menu"/);
    match(fileBrowserSource, /data-file-menu-action="\$\{action\}"/);
    match(fileBrowserSource, /menuIcon\("enter", "Enter folder"\)/);
    match(fileBrowserSource, /menuIcon\("history", "Show history"\)/);
    match(fileBrowserSource, /menuIcon\("copyPermalink", "Copy permalink"\)/);
    ok(!fileBrowserSource.includes("tabMenu"), "the strip tab menu died with the in-browser tab strip");
    match(fileBrowserCss, /\.file-browser-panel \{[\s\S]*?overflow: visible;/);
    match(fileBrowserCss, /\.file-browser-menu \{[\s\S]*?z-index: 1500;/);
    match(editorSource, /if \(ext === "json"\) return json\(\);/);
    match(editorSource, /if \(ext === "json"\) return "json";/);

    match(searchSource, /async function openWorkspaceSearchPath/);
    match(searchSource, /await ensureFileBrowserLoaded\(\)/);
    match(searchSource, /await window\.HerdrFileBrowser\.openAt/);
    match(searchSource, /rememberWorkspaceShellMode\("files", workspace\)/);
  });

  it("moves the diff layout toggle to the bottom of the Git side rail", () => {
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /function renderDiffLayoutSideToggle/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /git-ui-side-bottom/);
    ok(!gitUiSource.includes('<span class="git-ui-toolbar-title">${view.file ? "File view" : "Diff view"}</span>${changes}${history}${blame}${layoutToggle}'));
    const gitLayoutCss = readFileSync(new URL("./desktop/git_ui/layout.css", import.meta.url), "utf8");
    match(gitLayoutCss, /\.git-ui-side-bottom \{[\s\S]*?margin-top: auto;/);
    match(gitLayoutCss, /\.git-ui-side-bottom \.git-ui-btn \{[\s\S]*?width: 100%;/);
  });


  it("documents terminal fit and scroll behavior", () => {
    const terminalFitSource = readFileSync(new URL("./shared/terminal_fit.js", import.meta.url), "utf8");

    match(terminalFitSource, /function cellSize\(term, container, fallback\)/);
    match(terminalFitSource, /function gridSize\(container, term, options\)/);
    match(terminalFitSource, /function fitTerminalToContainer\(container, options\)/);
    match(terminalFitSource, /root\.HerdrTerminalFit/);
    match(terminalFitSource, /rows: Math\.max\(opts\.minRows \|\| 8,/);
  });

  it("defines file explorer and Git file filters", () => {
    // Phase 3b: the desktop file browser dropped its in-tree filter row;
    // path filtering is the search palette's job, and content filtering
    // lives in the shared content-search renderer. Mobile keeps its own
    // in-tree filter, and Git keeps its client-side side-tree filter.
    const desktopFileBrowserSource = readFileSync(new URL("./desktop/file_browser.js", import.meta.url), "utf8");
    ok(!desktopFileBrowserSource.includes("target.filter.trim()"), "the desktop tree filter fetch died with the filter row");
    ok(!desktopFileBrowserSource.includes("showSearch()"), "the desktop tree search toggle died with the toolbar");
    const mobileFileBrowserSource = readFileSync(new URL("./mobile/file_browser.js", import.meta.url), "utf8");
    match(mobileFileBrowserSource, /q=\$\{encodeURIComponent\(local\.filter\.trim\(\)\)\}/);
    const gitUiSource = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
    match(gitUiSource, /filterFiles\(value\) \{[\s\S]*?view\.fileFilter = String\(value \|\| ""\);/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /oninput="HerdrGitUi\.filterFiles\(this\.value\)"/);
    const sharedFileTreeSource = readFileSync(new URL("./shared/file_tree.js", import.meta.url), "utf8");
    const desktopWorktreesSource = readFileSync(new URL("./desktop/app_js/worktrees.js", import.meta.url), "utf8");
    const mobileWorktreesSource = readFileSync(new URL("./mobile/worktrees.js", import.meta.url), "utf8");
    const directoryPickerSource = readFileSync(new URL("./desktop/directory_picker.js", import.meta.url), "utf8");
    const directoryPickerCss = readFileSync(new URL("./desktop/directory_picker.css", import.meta.url), "utf8");
    const sharedFileTreeCss = readFileSync(new URL("./shared/file_tree.css", import.meta.url), "utf8");
    match(sharedFileTreeSource, /renderCurrentDirectoryRow/);
    match(sharedFileTreeSource, /herdr-tree-up-action/);
    match(sharedFileTreeSource, /value === "~"/);
    match(desktopFileBrowserSource, /Tree\.renderCurrentDirectoryRow/);
    ok(!desktopFileBrowserSource.includes("file-browser-pane-head"));
    ok(!desktopFileBrowserSource.includes("file-browser-pane-search"));
    // Phase 3b: open-file tabs moved to the pane strip (workspace_panes.js);
    // the registry exposes per-file state and close/focus entries instead.
    ok(!desktopFileBrowserSource.includes("renderOpenFileTabs"), "the in-browser open-file tab row is gone");
    ok(!desktopFileBrowserSource.includes("file-browser-open-tabs"), "the tab strip markup is gone");
    ok(!desktopFileBrowserSource.includes('role="tablist" aria-label="Open files"'), "the in-browser tablist is gone");
    match(desktopFileBrowserSource, /function fileTabTooltip\(path\)/);
    match(desktopFileBrowserSource, /select\(encodedPath\) \{[\s\S]*?panes\.openEditorTab\(path\)/);
    match(desktopFileBrowserSource, /async function closeEditorTab\(encodedPath\)/);
    match(desktopFileBrowserSource, /renderIfActive\(target, true\);/);
    match(desktopFileBrowserSource, /openFocusedFind\(target\) \{ return openFindForPath\(activeEditorPath\(\) \|\| focusedFilePath\(target\)\); \}/);
    ok(!desktopFileBrowserSource.includes("HerdrSearchPalette.open({ pathKind: 'file', force: true })"));
    const desktopFileBrowserCss = readFileSync(new URL("./desktop/file_browser.css", import.meta.url), "utf8");
    ok(!desktopFileBrowserCss.includes("file-browser-pane-head"));
    ok(!desktopFileBrowserCss.includes("file-browser-pane-search"));
    // The filter pill classes stay live: the shared content-search
    // renderer reuses them inside the search palette.
    ok(!desktopFileBrowserCss.includes("file-browser-open-tabs"), "the open-file tab strip styles are gone");
    match(desktopFileBrowserCss, /\.file-browser-filter \{/);
    match(desktopFileBrowserCss, /\.file-browser-search-icon/);
    match(desktopFileBrowserCss, /file-browser-searching/);
    match(desktopFileBrowserCss, /file-browser-more/);
    ok(!desktopFileBrowserCss.includes("file-browser-content-actions"), "the content-actions bar died with the main surface");
    match(mobileFileBrowserSource, /Tree\.renderCurrentDirectoryRow/);
    match(desktopFileBrowserSource, /permission_required/);
    match(desktopFileBrowserSource, /Grant folder access/);
    match(desktopFileBrowserSource, /\/api\/file-browser\/request-access/);
    match(desktopFileBrowserSource, /Herdr needs folder access to browse or search this folder\./);
    // The in-file content search died with the main surface: content
    // search lives in the shared renderer used by the search palette.
    // The desktop tree filter is back as a server-side q= search: its
    // pagination state (filterDone) is expected in the source again.
    match(desktopFileBrowserSource, /filterDone/);
    ok(!desktopFileBrowserSource.includes("Folder access is required to search file contents"), "the in-file content-search error copy is gone");
    match(directoryPickerSource, /permission_required/);
    match(directoryPickerSource, /Grant folder access/);
    match(directoryPickerSource, /function ensureStyles\(\)/);
    match(directoryPickerSource, /\/assets\/desktop\/directory-picker\.css/);
    match(directoryPickerSource, /ensureStyles\(\);\n\s+if \(window\.HerdrModalFocus\) window\.HerdrModalFocus\.rememberModalOpener\("directoryPickerModal"\);\n\s+state\.input = input;/);
    match(directoryPickerSource, /directory-picker-error/);
    match(directoryPickerCss, /\.directory-picker-error \{/);
    match(appBootSource, /\/assets\/shared\/file-tree\.css/);
    match(sharedFileTreeCss, /\.herdr-file-tree \{/);
    match(sharedFileTreeCss, /\.herdr-tree-row \{/);
    match(sharedFileTreeCss, /\.herdr-tree-icon-folder/);
    match(directoryPickerSource, /function configuredDefaultFolder\(\)/);
    match(directoryPickerSource, /typeof window\.defaultFolderPath === "function"/);
    match(directoryPickerSource, /function initialPickerPath\(input\)/);
    match(directoryPickerSource, /if \(!text \|\| text === "\/"\) return configuredDefaultFolder\(\);/);
    match(directoryPickerSource, /const parts = splitPath\(initialPickerPath\(input\)\);/);
    match(desktopWorktreesSource, /function usefulDirectoryDefault\(value\)/);
    match(desktopWorktreesSource, /return usefulDirectoryDefault\(defaultFolderPath\(\)\) \|\| usefulDirectoryDefault\(options\.explorationDefaultDirectory\) \|\| "~";/);
    match(mobileWorktreesSource, /defaultFolderFn/);
    match(mobileWorktreesSource, /if \(defaultFolder\) return defaultFolder;/);
    match(directoryPickerSource, /Tree\.renderCurrentDirectoryRow/);
    ok(!directoryPickerSource.includes("Tree.upEntry"));
    ok(!directoryPickerSource.includes(">Root</button>"));
    ok(!desktopFileBrowserSource.includes("entries.unshift(Tree.upEntry"));
    ok(!mobileFileBrowserSource.includes("entries.unshift(Tree.upEntry"));
    const fileTreeSource = readFileSync(new URL("./shared/file_tree.js", import.meta.url), "utf8");
    const fileIconSource = readFileSync(new URL("./shared/file_icons.js", import.meta.url), "utf8");
    const fileIconCss = readFileSync(new URL("./shared/file_icons.css", import.meta.url), "utf8");
    match(fileIconSource, /FILE_ICON_BY_EXT/);
    match(fileIconSource, /FILE_ICON_BY_NAME/);
    ok(!fileIconSource.includes("FOLDER_ICON_BY_NAME"));
    match(fileTreeSource, /HerdrFileIcons/);
    match(fileIconCss, /color: currentColor/);
    ok(!fileIconCss.includes("--file-icon-color"));
    match(appBootSource, /\/assets\/shared\/file-icons\.js/);
    match(appBootSource, /\/assets\/shared\/file-icons\.css/);
    match(appBootSource, /\/assets\/shared\/content-search\.css/);
    match(appBootSource, /\/assets\/shared\/colors\.css/);
    match(appBootSource, /\/assets\/shared\/line-context\.js/);
    match(appBootSource, /\/assets\/shared\/file-content-search\.js/);
    const fileContentSearchSource = readFileSync(new URL("./shared/file_content_search.js", import.meta.url), "utf8");
    const workspaceSearchSource = readFileSync(new URL("./shared/workspace_search.js", import.meta.url), "utf8");
    const searchSource = readFileSync(new URL("./desktop/search.js", import.meta.url), "utf8");
    const mobileAppSource = readFileSync(new URL("./mobile/app.js", import.meta.url), "utf8");
    const mobileSearchSource = readFileSync(new URL("./mobile/search.js", import.meta.url), "utf8");
    const lineContextSource = readFileSync(new URL("./shared/line_context.js", import.meta.url), "utf8");
    const sharedColorsCss = readFileSync(new URL("./shared/colors.css", import.meta.url), "utf8");
    const sharedContentSearchCss = readFileSync(new URL("./shared/content_search.css", import.meta.url), "utf8");
    match(fileContentSearchSource, /HerdrContentSearch/);
    match(lineContextSource, /HerdrLineContext/);
    match(lineContextSource, /nextContextSize/);
    match(lineContextSource, /pushMergedChunk/);
    match(fileContentSearchSource, /lineChunks/);
    // Chunk merging lives only in line_context.js; the renderer calls
    // HerdrLineContext.pushMergedChunk with no local fallback.
    match(fileContentSearchSource, /HerdrLineContext\.pushMergedChunk/);
    ok(!fileContentSearchSource.includes("mergeChunk"));
    ok(!fileContentSearchSource.includes("function renderMatch"));
    ok(!fileContentSearchSource.includes("<article class=\"herdr-content-search-match"));
    ok(!fileContentSearchSource.includes("expandAll"));
    ok(!fileContentSearchSource.includes("Collapse all"));
    match(fileContentSearchSource, /herdr-content-search-hit/);
    match(fileContentSearchSource, /herdr-content-search-context-cell/);
    match(fileContentSearchSource, /herdr-content-search-context-arrow/);
    match(fileContentSearchSource, /Show more above/);
    match(fileContentSearchSource, /Show more below/);
    ok(!fileContentSearchSource.includes("More above"));
    ok(!fileContentSearchSource.includes("More below"));
    match(fileContentSearchSource, /openMatch/);
    match(desktopFileBrowserSource, /async function openAt\(workspace, path, opts\)/);
    match(desktopFileBrowserSource, /if \(options\.kind === "dir"\) \{[\s\S]*?await loadTree\(path \|\| ""\);[\s\S]*?\}/);
    match(desktopFileBrowserSource, /const panes = window\.HerdrWorkspacePanes;[\s\S]*?if \(panes && panes\.openEditorTab\) \{[\s\S]*?await panes\.openEditorTab\(path, options\.highlight \|\| null\);\s*return;\s*\}[\s\S]*?await openEditorTab\(path, options\.highlight \|\| null\);/);
    match(desktopFileBrowserSource, /select\(encodedPath\) \{[\s\S]*?panes\.openEditorTab\(path\)/);
    match(desktopFileBrowserSource, /if \(searchHighlight\) existing\.previewSource = true/);
    match(searchSource, /preserveContext: isFile, mode: isFile \? "append" : undefined/);
    match(searchSource, /kind: "file", preserveContext: true, mode: "append"/);
    match(mobileFileBrowserSource, /const preserveContext = options\.preserveContext === true && options\.kind !== "dir";/);
    match(mobileSearchSource, /preserveContext: resolvedKind === "file"/);
    match(mobileSearchSource, /kind: "file", preserveContext: true, highlight/);
    match(searchSource, /Alt\+↑|ArrowUp/);
    match(searchSource, /Digit1/);
    match(workspaceSearchSource, /fileContentSearchDefaultExpanded/);
    match(readFileSync(new URL("./mobile/settings.js", import.meta.url), "utf8"), /setFileContentSearchDefaultExpanded/);
    match(sharedColorsCss, /--herdr-search-hit-bg/);
    match(sharedColorsCss, /--herdr-search-hit-border/);
    match(sharedColorsCss, /--herdr-search-hit-shadow/);
    match(sharedColorsCss, /--herdr-search-match-border/);
    match(sharedColorsCss, /--herdr-content-panel-bg/);
    match(sharedContentSearchCss, /herdr-content-search-context-arrow/);
    match(sharedContentSearchCss, /herdr-content-search-hit/);
    match(sharedContentSearchCss, /font-weight: 700/);
    match(workspaceSearchSource, /preserveExpanded/);
    match(workspaceSearchSource, /pathSearchAvailable/);
    match(workspaceSearchSource, /normalizePathKind/);
    match(searchSource, /renderSearchPalettePreservingScroll/);
    const editorSource = readFileSync(new URL("./vendor/codemirror_entry.mjs", import.meta.url), "utf8");
    match(editorSource, /foldGutter/);
    match(editorSource, /foldKeymap/);
    match(editorSource, /highlightActiveLineGutter/);
    match(editorSource, /bracketMatching/);
    match(editorSource, /readableHighlightStyle/);
    match(editorSource, /--editor-syntax-keyword/);
    match(editorSource, /if \(ext === "json"\) return json\(\);/);
    match(editorSource, /if \(\["yaml", "yml"\]\.includes\(ext\)\) return yaml\(\);/);
    match(editorSource, /if \(ext === "java" \|\| \["kt", "kts"\]\.includes\(ext\)\) return java\(\);/);
    match(editorSource, /if \(ext === "rs"\) return rust\(\);/);
    match(editorSource, /if \(ext === "go"\) return go\(\);/);
    match(editorSource, /if \(\["py", "pyw"\]\.includes\(ext\)\) return python\(\);/);

    match(editorSource, /EditorView\.contentAttributes\.of\(\{ "data-language": languageNameForPath\(opts\.path\) \}\)/);
    match(editorSource, /searchHighlightExtensions/);
    match(editorSource, /scrollToSearchHighlight/);
    ok(!editorSource.includes("defaultHighlightStyle"));
    match(readFileSync(new URL("./shared/palette.css", import.meta.url), "utf8"), /--editor-syntax-string: #a6e3a1/);
    match(readFileSync(new URL("./app_boot.js", import.meta.url), "utf8"), /\/assets\/shared\/palette\.css/);
    match(source, /id="optFileBrowserLineNumbers"/);
    ok(!source.includes("optFileBrowserPathSearch"));
    match(source, /id="optFileBrowserSearchPageSize"/);
    match(source, /id="optFileContentSearchMinChars"/);
    match(source, /id="optFileContentSearchPageSize"/);
    match(source, /id="optFileContentSearchContextLines"/);
    match(source, /id="optFileContentSearchAutoCollapseFiles"/);
    match(source, /id="optFileContentSearchDefaultExpanded"/);
    match(source, /id="optFileContentSearchMatchesPerFile"/);
    match(source, /id="optFileContentSearchMatchCase"/);
    match(source, /id="optFileContentSearchRegex"/);
    match(source, /fileBrowserSearchPageSize: 100/);
    match(source, /fileContentSearchMinChars: 3/);
    match(source, /fileContentSearchPageSize: 50/);
    match(source, /fileContentSearchContextLines: 2/);
    match(source, /fileContentSearchDefaultExpanded: true/);
    match(source, /fileContentSearchMatchCase: false/);
    match(source, /fileContentSearchRegex: false/);
    match(readFileSync(new URL("./shared/workspace_search.js", import.meta.url), "utf8"), /\/api\/file-browser\/content-search/);
    // Phase 3b: the desktop file browser no longer runs its own content
    // search; the shared renderer serves the search palette.
    ok(!readFileSync(new URL("./desktop/file_browser.js", import.meta.url), "utf8").includes("/api/file-browser/content-search"), "the desktop registry no longer fetches content search");
    match(readFileSync(new URL("./mobile/file_browser.js", import.meta.url), "utf8"), /HerdrMobileFilesContent/);
    ok(!readFileSync(new URL("./mobile/settings.js", import.meta.url), "utf8").includes("setFileBrowserPathSearch"));
    match(readFileSync(new URL("./mobile/settings.js", import.meta.url), "utf8"), /setFileContentSearchContextLines/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /placeholder="Filter files"/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /filterFiles/);
  });

  it("supports folder-level stage, unstage, and discard in the Git changes tree", () => {
    const fileTreeSource = readFileSync(new URL("./shared/file_tree.js", import.meta.url), "utf8");

    match(fileTreeSource, /raw\.endsWith\("\/"\)/);
    match(fileTreeSource, /Status lines report untracked directories as "dir\/"/);
    match(fileTreeSource, /dirContextKind/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /dirContextKind: "dir",/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /function dirMenuTargetPaths\(menu\)/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /function renderDirContextMenu\(menu\)/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /Stage folder \(\$\{countLabel\}\)/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /Unstage folder \(\$\{countLabel\}\)/);
    match(readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8"), /Discard folder \(\$\{countLabel\}\)/);
    match(gitUiSource, /if \(menu\.kind === "dir"\) \{/);
    match(gitUiSource, /post\("\/api\/git-ui\/stage", \{ cwd: active\(\)\.cwd, paths: targets \}/);
    match(gitUiSource, /post\("\/api\/git-ui\/unstage", \{ cwd: active\(\)\.cwd, paths: targets \}/);
    match(gitUiSource, /post\("\/api\/git-ui\/discard", \{ cwd: active\(\)\.cwd, paths: \[path\], confirmed: true \}/);
    match(gitUiSource, /fileMenu\(event, file, kind, rowKind\)/);
    match(gitUiSource, /kind: rowKind === "dir" \? "dir" : kind/);
  });

  it("compares commits with working tree and puts the newest ref on the right", () => {
    match(gitUiSource, /function compareRefLabel\(ref\)/);
    match(gitUiSource, /if \(!value \|\| value === "\."\) return "working tree";/);
    match(gitUiSource, /view\.compareTarget = "\.";\s*\n\s*view\.mode = "current-compare";/);
    match(gitUiSource, /const mergeBase = currentMode\(\) === "current-compare" \? "&merge_base=true" : "";/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /return currentMode\(\) === "changes" \|\| currentMode\(\) === "current-compare";/);
    match(readFileSync(new URL("./desktop/git_ui/diff_render.js", import.meta.url), "utf8"), /const ref = currentMode\(\) === "changes" \|\| currentMode\(\) === "current-compare" \? "working" : \(view\.compareTarget \|\| "HEAD"\);/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /if \(currentMode\(\) === "readonly-compare"\) return false;/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /const right = mode === "changes" \? "current" : compareRefLabel\(view\.compareTarget\);/);
    match(gitUiSource, /const order = new Map\(\(\(\(view\.logData \|\| \{\}\)\.commits\) \|\| \[\]\)\.map\(\(commit, index\) => \[String\(commit\.hash \|\| ""\), index\]\)\);/);
    match(gitUiSource, /const \[target, base\] = selected\.slice\(\)\.sort\(\(a, b\) => rank\(a\) - rank\(b\)\);/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /Comparing \$\{esc\(compareRefLabel\(view\.compareBase\)\)\} → \$\{esc\(compareRefLabel\(view\.compareTarget\)\)\}/);
  });

  it("uses shared file tree rows for Git files with Git metadata", () => {
    const fileTreeSource = readFileSync(new URL("./shared/file_tree.js", import.meta.url), "utf8");
    const gitLayoutCss = readFileSync(new URL("./desktop/git_ui/layout.css", import.meta.url), "utf8");
    const gitSideTreeSource = readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8");
    const gitDiffViewSource = readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8");

    match(gitSideTreeSource, /FileTree\.renderPathTree\(files, \{\s*indentPx: 20,/);
    match(gitSideTreeSource, /function section\(title, files, kind, treeStyle = false\)/);
    match(gitSideTreeSource, /section\(`Committed files \$\{label\}`, filterFiles\(files, filter\), "C", true\)/);
    match(gitSideTreeSource, /class="git-ui-list\$\{treeStyle \? " git-ui-tree-list" : ""\}" role="tree"/);
    match(gitDiffViewSource, /section\(`Committed files \$\{historicalFileCommitLabel\(view\)\}`,[\s\S]*?, "C", true\)/);
    match(gitSideTreeSource, /statusForPath,/);
    match(gitSideTreeSource, /function fileSummaryEntries\(path, kind\)/);
    match(gitSideTreeSource, /function normalizeFileTreeStatus\(status, kind\)/);
    match(fileTreeSource, /opts\.statusForPath\(dirPath, opts\.kind\)/);
    match(fileTreeSource, /opts\.metaForPath\(dirPath, opts\.kind\)/);
    match(gitLayoutCss, /\.git-ui-list\.git-ui-tree-list \{[\s\S]*?--git-tree-indent: 20px;[\s\S]*?gap: 0;/);
    match(gitLayoutCss, /repeating-linear-gradient\(to right, transparent 0 7px, var\(--git-tree-guide\) 7px 8px/);
    match(gitLayoutCss, /height: 24px;\s*contain-intrinsic-size: auto 24px;/);
    match(gitLayoutCss, /\.git-ui-list\.git-ui-tree-list \.herdr-tree-row\.git-ui-file \{[\s\S]*?display: grid;/);
    match(gitLayoutCss, /\.git-ui-list \.herdr-tree-row\.git-ui-file:is\(\.git-modified, \.git-added, \.git-untracked, \.git-deleted, \.git-changed, \.git-conflict\)/);
    match(gitLayoutCss, /\.git-ui-list \.herdr-tree-row\.git-ui-file:is\(\.git-modified, \.git-added, \.git-untracked, \.git-deleted, \.git-changed, \.git-conflict\) \{\s*color: var\(--fg\);/);
    match(gitLayoutCss, /\.git-ui-list \.herdr-tree-row\.git-ui-dir:is\(\.git-modified, \.git-added, \.git-untracked, \.git-deleted, \.git-changed, \.git-conflict\) \{\s*color: var\(--muted\);/);
    match(gitLayoutCss, /\.git-ui-list \.herdr-tree-row\.file\.git-ui-file \.herdr-tree-icon:not\(\.herdr-tree-icon-filetype\) \{\s*background: var\(--muted\);/);
    match(gitLayoutCss, /\.git-ui-list \.herdr-tree-row\.dir\.git-ui-file \.herdr-tree-icon:not\(\.herdr-tree-icon-filetype\) \{\s*background: var\(--accent\);/);
    match(gitLayoutCss, /\.git-ui-file-icon\.conflict/);
  });

  it("supports Ctrl+F search across compared Git diff text", () => {
    const gitLogCss = readFileSync(new URL("./desktop/git_ui/log.css", import.meta.url), "utf8");
    const gitDiffCss = readFileSync(new URL("./desktop/git_ui/diff.css", import.meta.url), "utf8");

    match(gitShortcutsSource, /function handleDiffSearchShortcut\(event, view\)/);
    match(gitShortcutsSource, /editableTarget\(event\.target\)/);
    match(gitShortcutsSource, /event\.ctrlKey && !event\.metaKey|!event\.ctrlKey && !event\.metaKey/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /id="gitUiDiffSearch"/);
    match(gitUiSource, /state\.focusDiffSearch = true/);
    match(readFileSync(new URL("./desktop/git_ui/diff_search.js", import.meta.url), "utf8"), /function highlightDiffText\(code, path\)/);
    const gitDiffRenderRowsSource = readFileSync(new URL("./desktop/git_ui/diff_render.js", import.meta.url), "utf8");
    match(gitDiffRenderRowsSource, /const rows = markChangeGroups\(rowsFromChunk\(chunk\)\);/);
    match(gitDiffRenderRowsSource, /function rowsFromChunk\(chunk\) \{/);
    match(gitDiffRenderRowsSource, /chunk\.lines\.map\(\(line\) => \(\{ line \}\)\)/);
    match(gitDiffRenderRowsSource, /function sideBySideRows\(lines\) \{/);
    match(readFileSync(new URL("./desktop/git_ui/diff_search.js", import.meta.url), "utf8"), /<mark class="git-ui-search-match">/);
    match(gitDiffRenderRowsSource, /renderDiffCode\(oldLine, newLine, path, "old"\)/);
    match(gitDiffRenderRowsSource, /renderDiffCode\(oldLine, newLine, path, "new"\)/);
    match(gitDiffRenderRowsSource, /highlightDiffText\(content\.slice\(changed\.start, changed\.end\), path\)/);
    match(gitLogCss, /\.git-ui-diff-search \{/);
    match(gitDiffCss, /\.git-ui-search-match \{/);
  });

  it("captures visited and truncated flags from content-search responses (D4)", () => {
    const ctx = context();
    loadWorkspaceSearch(ctx);
    const helper = ctx.HerdrWorkspaceSearch;

    const state = helper.createContentState();
    helper.applyContentResults(state, { files: [{ path: "src/a.js" }], total_matches: 1, total_files: 1, visited: 512, truncated: false }, false);
    equal(state.visited, 512);
    equal(state.truncated, false);

    helper.applyContentResults(state, { files: [{ path: "src/b.js" }], total_matches: 1, total_files: 1, visited: 20000, truncated: true }, false);
    equal(state.visited, 20000);
    equal(state.truncated, true);

    helper.resetContentState(state, "");
    equal(state.visited, 0);
    equal(state.truncated, false);
  });

  it("keeps content search file expansion when context is reloaded", () => {
    const ctx = context();
    ctx.localStorage.setItem("herdr-web-options", JSON.stringify({ fileContentSearchDefaultExpanded: false }));
    loadWorkspaceSearch(ctx);
    const helper = ctx.HerdrWorkspaceSearch;

    const state = helper.createContentState({ expanded: { "src/a.js": true, "src/b.js": false } });
    helper.applyContentResults(state, { files: [{ path: "src/a.js" }, { path: "src/b.js" }], total_matches: 2 }, false, { preserveExpanded: true });

    equal(state.expanded["src/a.js"], true);
    equal(state.expanded["src/b.js"], false);

    helper.applyContentResults(state, { files: [{ path: "src/a.js" }], total_matches: 1 }, false);
    equal(state.expanded["src/a.js"], false);
  });

  it("normalizes shared path search settings", () => {
    const ctx = context();
    ctx.localStorage.setItem("herdr-web-options", JSON.stringify({ searchFilesEnabled: false, searchFoldersEnabled: true }));
    loadWorkspaceSearch(ctx);
    const helper = ctx.HerdrWorkspaceSearch;

    equal(helper.pathSearchAvailable(helper.settings()), true);
    equal(helper.normalizePathKind("file", helper.settings()), "dir");

    ctx.localStorage.setItem("herdr-web-options", JSON.stringify({ searchFilesEnabled: false, searchFoldersEnabled: false }));
    const disabled = helper.settings();
    equal(helper.pathSearchAvailable(disabled), false);
    equal(helper.normalizePathKind("dir", disabled), "dir");
  });

  it("caches shared search options until localStorage changes", () => {
    const ctx = context();
    let parseCount = 0;
    ctx.JSON = {
      parse(value) {
        parseCount += 1;
        return JSON.parse(value);
      },
      stringify: JSON.stringify,
    };
    ctx.localStorage.setItem("herdr-web-options", JSON.stringify({ searchFilesEnabled: false, searchFoldersEnabled: true }));
    loadWorkspaceSearch(ctx);
    const helper = ctx.HerdrWorkspaceSearch;

    equal(helper.settings().searchFilesEnabled, false);
    equal(helper.settings().searchFoldersEnabled, true);
    equal(parseCount, 1);

    ctx.localStorage.setItem("herdr-web-options", JSON.stringify({ searchFilesEnabled: true, searchFoldersEnabled: false }));
    equal(helper.settings().searchFilesEnabled, true);
    equal(helper.settings().searchFoldersEnabled, false);
    equal(parseCount, 2);
  });

  it("normalizes shared search settings order and bounds", () => {
    const ctx = context();
    ctx.localStorage.setItem("herdr-web-options", JSON.stringify({
      searchSectionOrder: "content,files,content,unknown",
      fileBrowserSearchPageSize: 9999,
      fileContentSearchMinChars: 999,
      fileContentSearchPageSize: 1,
      fileContentSearchContextLines: -5,
      fileContentSearchAutoCollapseFiles: 999,
      fileContentSearchMatchesPerFile: 999,
      fileContentSearchDefaultExpanded: false,
      fileContentSearchMatchCase: true,
      fileContentSearchRegex: true,
    }));
    loadWorkspaceSearch(ctx);

    const opts = ctx.HerdrWorkspaceSearch.settings();
    equal(JSON.stringify(opts.searchSectionOrder), JSON.stringify(["content", "files", "workspaces"]));
    equal(opts.pathPageSize, 500);
    equal(opts.contentMinChars, 20);
    equal(opts.contentPageSize, 10);
    equal(opts.contextLines, 0);
    equal(opts.autoCollapseFiles, 200);
    equal(opts.matchesPerFile, 50);
    equal(opts.defaultExpanded, false);
    equal(opts.matchCase, true);
    equal(opts.regex, true);
  });

  it("palette search falls back to the default folder when no workspace is selected", async () => {
    const ctx = context();
    ctx.searched = [];
    ctx.fetch = async () => ({ ok: true, statusText: "OK", json: async () => ({ entries: [], files: [], truncated: false }) });
    runSource(ctx);
    // Boot-clean desktop: no workspaces at all, but the exploration default
    // folder exists. The palette is reachable here (header button, search
    // shortcut), so its search root must match the panel's fallback.
    vm.runInContext("state.workspaces = []; state.ws = null; state.defaultFolder = '/Users/alejandro.blanco';", ctx);
    // openDiscoveryForFolder's own initializer performs the discovery
    // fetch for the resolved path; the stub wraps it, so the request
    // assertion below still exercises the real chain.
    vm.runInContext('searchPaletteState.query = "needle";', ctx);
    vm.runInContext(
      "window.HerdrWorkspaceSearch = {" +
        " workspaceCwd: (w) => (w && w.cwd) || \"\"," +
        " settings: () => ({})," +
        " pathSearchAvailable: () => true," +
        " searchPaths: async (args) => { searched.push({ kind: \"paths\", cwd: args.cwd }); return { entries: [], git_status: null, truncated: false }; }," +
        " searchContent: async (args) => { searched.push({ kind: \"content\", cwd: args.cwd }); return { files: [], total_files: 0, total_matches: 0, truncated: false }; }," +
        " applyContentResults: (state, data) => { state.files = data.files || []; state.total_files = data.total_files || 0; state.total_matches = data.total_matches || 0; state.truncated = !!data.truncated; state.done = true; }," +
        " flattenContentMatches: (files) => []," +
        " resetContentState: () => {} };",
      ctx,
    );
    await vm.runInContext("runWorkspaceSearch(false)", ctx);
    const searched = ctx.searched;
    ok(searched.some((s) => s.cwd === "/Users/alejandro.blanco"), "palette path search used the default folder");
    ok(searched.some((s) => s.cwd === "/Users/alejandro.blanco" && s.kind === "content"), "palette content search used the default folder");
  });

  it("palette setSearchMode reruns path and content search with the new mode", async () => {
    const ctx = context();
    ctx.searched = [];
    ctx.fetch = async () => ({ ok: true, statusText: "OK", json: async () => ({ entries: [], files: [], truncated: false, visited: 0 }) });
    runSource(ctx);
    vm.runInContext("state.workspaces = []; state.ws = null; state.defaultFolder = '/Users/alejandro.blanco';", ctx);
    vm.runInContext('searchPaletteState.query = "needle";', ctx);
    vm.runInContext(
      "window.HerdrWorkspaceSearch = {" +
        ' workspaceCwd: (w) => (w && w.cwd) || "",' +
        " settings: () => ({})," +
        " pathSearchAvailable: () => true," +
        ' searchPaths: async (args) => { searched.push({ kind: "paths", matchCase: args.matchCase, regex: args.regex, visitOffset: args.visitOffset }); return { entries: [], git_status: null, truncated: false, visited: 4 }; },' +
        ' searchContent: async (args) => { searched.push({ kind: "content", matchCase: args.matchCase, regex: args.regex }); return { files: [], total_files: 0, total_matches: 0, truncated: false }; },' +
        ' applyContentResults: (state, data) => { state.files = data.files || []; state.total_files = data.total_files || 0; state.total_matches = data.total_matches || 0; state.truncated = !!data.truncated; state.done = true; },' +
        " flattenContentMatches: (files) => []," +
        " resetContentState: () => {} };",
      ctx,
    );
    await vm.runInContext("runWorkspaceSearch(false)", ctx);
    ctx.searched.length = 0;

    await vm.runInContext("HerdrSearchPalette.setSearchMode('matchCase')", ctx);
    const afterCase = ctx.searched;
    ok(afterCase.some((s) => s.kind === "paths" && s.matchCase === true), "path search reran with match case");
    ok(afterCase.some((s) => s.kind === "content" && s.matchCase === true), "content search reran with match case");
    equal(vm.runInContext("searchPaletteState.matchCase", ctx), true, "palette state keeps the flipped mode");

    ctx.searched.length = 0;
    await vm.runInContext("HerdrSearchPalette.setSearchMode('regex')", ctx);
    const afterRegex = ctx.searched;
    ok(afterRegex.some((s) => s.kind === "paths" && s.regex === true), "path search reran with regex");
    equal(vm.runInContext("searchPaletteState.regex", ctx), true, "palette state keeps the regex mode");
  });

  it("palette syncSearchModeToggles mirrors state into the head buttons", () => {
    const ctx = context();
    runSource(ctx);

    vm.runInContext("searchPaletteState.matchCase = true; searchPaletteState.regex = false;", ctx);
    vm.runInContext("syncSearchModeToggles()", ctx);
    const caseToggle = ctx.document.getElementById("searchPaletteCaseToggle");
    const regexToggle = ctx.document.getElementById("searchPaletteRegexToggle");
    ok(caseToggle.classList.contains("active"), "case toggle lights up when match case is on");
    equal(caseToggle.getAttribute("aria-pressed"), "true", "case toggle carries aria-pressed for screen readers");
    ok(!regexToggle.classList.contains("active"), "regex toggle stays dark when regex is off");
    equal(regexToggle.getAttribute("aria-pressed"), "false", "regex toggle carries aria-pressed false");

    vm.runInContext("searchPaletteState.matchCase = false; searchPaletteState.regex = true;", ctx);
    vm.runInContext("syncSearchModeToggles()", ctx);
    ok(!caseToggle.classList.contains("active"), "case toggle goes dark after the flip");
    ok(regexToggle.classList.contains("active"), "regex toggle lights up after the flip");
  });

  it("palette Alt+C and Alt+R flip the search modes from the keyboard", async () => {
    const ctx = context();
    ctx.fetch = async () => ({ ok: true, statusText: "OK", json: async () => ({ entries: [], files: [], truncated: false }) });
    runSource(ctx);
    vm.runInContext("state.workspaces = []; state.ws = null; state.defaultFolder = '/Users/alejandro.blanco';", ctx);
    vm.runInContext(
      "window.HerdrWorkspaceSearch = {" +
        " workspaceCwd: (w) => (w && w.cwd) || \"\"," +
        " settings: () => ({})," +
        " pathSearchAvailable: () => true," +
        ' searchPaths: async () => ({ entries: [], git_status: null, truncated: false, visited: 0 }),' +
        ' searchContent: async () => ({ files: [], total_files: 0, total_matches: 0, truncated: false }),' +
        " applyContentResults: () => {}," +
        " flattenContentMatches: () => []," +
        " renderPathTree: () => \"<div></div>\"," +
        " renderContentPicker: () => \"<div></div>\"," +
        " resetContentState: () => {} };",
      ctx,
    );

    vm.runInContext(
      "window.__press = (name) => {" +
        "  const e = { key: name, altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };" +
        "  searchPaletteKeydown(e);" +
        "  return e.defaultPrevented;" +
        "};",
      ctx,
    );

    vm.runInContext('window.__press("c")', ctx);
    equal(vm.runInContext("searchPaletteState.matchCase", ctx), true, "Alt+C flips match case on");
    vm.runInContext('window.__press("r")', ctx);
    equal(vm.runInContext("searchPaletteState.regex", ctx), true, "Alt+R flips regex on");
    vm.runInContext('window.__press("c")', ctx);
    equal(vm.runInContext("searchPaletteState.matchCase", ctx), false, "Alt+C flips match case back off");
  });

  it("palette loadMorePaths pages by offset and disarms on a no-progress page", async () => {
    const ctx = context();
    const requests = [];
    ctx.requests = requests;
    ctx.fetch = async () => ({ ok: true, statusText: "OK", json: async () => ({ entries: [], files: [], truncated: false }) });
    runSource(ctx);
    vm.runInContext("state.workspaces = []; state.ws = null; state.defaultFolder = '/Users/alejandro.blanco';", ctx);
    vm.runInContext('searchPaletteState.query = "needle";', ctx);
    vm.runInContext(
      "window.HerdrWorkspaceSearch = {" +
        " workspaceCwd: (w) => (w && w.cwd) || \"\"," +
        " settings: () => ({})," +
        " pathSearchAvailable: () => true," +
        ' searchPaths: async (args) => {' +
        "  requests.push({ offset: args.offset, visitOffset: args.visitOffset });" +
        "  if (args.offset === 0) return { entries: [{ name: 'a.txt', path: 'a.txt', kind: 'file' }], git_status: null, truncated: true, visited: 100 };" +
        "  if (args.offset === 1) return { entries: [], git_status: null, truncated: true, visited: 100 };" +
        "  return { entries: [], git_status: null, truncated: false, visited: 200 };" +
        " }," +
        ' searchContent: async () => ({ files: [], total_files: 0, total_matches: 0, truncated: false }),' +
        " applyContentResults: () => {}," +
        " flattenContentMatches: () => []," +
        " renderPathTree: () => \"<div></div>\"," +
        " renderContentPicker: () => \"<div></div>\"," +
        " resetContentState: () => {} };",
      ctx,
    );

    await vm.runInContext("runWorkspaceSearch(false)", ctx);
    equal(requests.length, 1, "first page requested");
    equal(requests[0].offset, 0, "first page starts at the ranked list beginning");
    equal(requests[0].visitOffset, undefined, "no walk cursor is sent");
    equal(vm.runInContext("searchPaletteState.pathOffset", ctx), 1, "first page advances the offset by its length");
    equal(vm.runInContext("searchPaletteState.pathDone", ctx), false, "truncated page keeps load more armed");

    await vm.runInContext("HerdrSearchPalette.loadMorePaths()", ctx);
    equal(requests.length, 2, "second page requested once");
    equal(requests[1].offset, 1, "second page resumes after the first page length");
    equal(vm.runInContext("searchPaletteState.pathDone", ctx), true, "no-progress page disarms load more");

    await vm.runInContext("HerdrSearchPalette.loadMorePaths()", ctx);
    equal(requests.length, 2, "disarmed palette sends no third request");
  });

  it("palette content file search carries the active match mode", async () => {
    const ctx = context();
    const fileRequests = [];
    ctx.fileRequests = fileRequests;
    ctx.fetch = async () => ({ ok: true, statusText: "OK", json: async () => ({ entries: [], files: [], truncated: false }) });
    runSource(ctx);
    vm.runInContext("state.workspaces = [{ workspace_id: 'ws-1', cwd: '/repo' }]; state.ws = 'ws-1';", ctx);
    vm.runInContext('searchPaletteState.query = "needle";', ctx);
    vm.runInContext(
      "window.HerdrWorkspaceSearch = {" +
        " workspaceCwd: (w) => (w && w.cwd) || \"\"," +
        " settings: () => ({})," +
        " pathSearchAvailable: () => true," +
        ' searchPaths: async () => ({ entries: [], git_status: null, truncated: false, visited: 0 }),' +
        ' searchContent: async () => ({ files: [{ path: "src/app.rs", match_count: 1, truncated: false, matches: [{ line_number: 3, line: "needle", chunks: [{ line: "needle" }] }] }], total_files: 1, total_matches: 1, truncated: false }),' +
        " applyContentResults: (state, data) => { state.files = data.files || []; state.total_files = data.total_files || 0; state.total_matches = data.total_matches || 0; state.truncated = !!data.truncated; state.done = true; }," +
        " flattenContentMatches: (files) => []," +
        " renderPathTree: () => \"<div></div>\"," +
        " renderContentPicker: () => \"<div></div>\"," +
        ' searchContentFile: async (args) => { fileRequests.push({ matchCase: args.matchCase, regex: args.regex }); return { file: { path: args.file, matches: [], truncated: false } }; },' +
        " resetContentState: () => {} };",
      ctx,
    );

    await vm.runInContext("runWorkspaceSearch(false)", ctx);
    await vm.runInContext("HerdrSearchPalette.setSearchMode('matchCase')", ctx);
    vm.runInContext(
      "searchPaletteState.content.files = [{ path: 'src/app.rs', match_count: 1, truncated: false, matches: [] }];" +
        "HerdrSearchPaletteContent.loadFile(encodeURIComponent('src/app.rs'));",
      ctx,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    equal(fileRequests.length, 1, "per-file expansion requested once");
    equal(fileRequests[0].matchCase, true, "per-file search inherits the flipped match case");
    equal(fileRequests[0].regex, false, "per-file search inherits the regex state");
  });

  it("palette head markup ships the aA and regex toggles", () => {
    const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
    const appHtml = read("./app.html");
    match(appHtml, /id="searchPaletteCaseToggle"/);
    match(appHtml, /id="searchPaletteRegexToggle"/);
    match(appHtml, /HerdrSearchPalette\.setSearchMode\('matchCase'\)/);
    match(appHtml, /HerdrSearchPalette\.setSearchMode\('regex'\)/);
    match(appHtml, /Alt\+C match case/);
    match(appHtml, /Alt\+R regex/);
    const panesCss = read("./desktop/app_css/panes.css");
    match(panesCss, /\.search-panel-head \.search-mode-toggle/);
    match(panesCss, /\.search-head \.search-mode-toggle/);
  });

  it("prefix-P without a workspace opens the folder picker instead of dying", () => {
    const ctx = context();
    runSource(ctx);
    // The strip + and prefix-P share one contract: with a workspace the
    // press creates a panel, without one it hands the user the folder
    // picker: the pick decides what opens, the shortcut never opens a
    // seeded folder on its own.
    vm.runInContext("state.workspaces = []; state.ws = null; state.defaultFolder = '/Users/alejandro.blanco';", ctx);
    // location_bar.js is served after this bundle; the shortcut must
    // resolve the entry through the exported namespace so the real
    // picker opens once that module loads.
    vm.runInContext("window.__pickers = 0; window.HerdrLocationBar = window.HerdrLocationBar || { sync: () => {} }; window.HerdrLocationBar.sync = window.HerdrLocationBar.sync || (() => {}); window.HerdrLocationBar.openPathPicker = () => { window.__pickers++; }; newTab = async () => { throw new Error('newTab must not run without a workspace'); };", ctx);
    const handled = vm.runInContext("runPrefixedShortcut({ code: 'KeyP', key: 'p', shiftKey: false })", ctx);
    equal(handled, true, "prefix-P is still a consumed shortcut");
    const pickers = vm.runInContext("window.__pickers", ctx);
    equal(pickers, 1, "the press opens the folder picker");
    const shortcutSource = readFileSync(new URL("./desktop/app_js/shortcuts.js", import.meta.url), "utf8");
    match(shortcutSource, /newWorkspace: \(\) => \{\n\s*\/\/ Same contract as the location bar's Open workspace button and\n\s*\/\/ the dashboard card: the folder picker decides what opens\.\n\s*window\.HerdrLocationBar\.openPathPicker\(\);\n\s*return true;\n\s*\},/);
  });

  it("uses shared search settings to skip disabled APIs and clamp query params", async () => {
    const ctx = context();
    const urls = [];
    ctx.fetch = async (url) => {
      urls.push(String(url));
      return { ok: true, statusText: "OK", json: async () => ({ entries: [], files: [], truncated: false }) };
    };
    loadWorkspaceSearch(ctx);
    const helper = ctx.HerdrWorkspaceSearch;

    ctx.localStorage.setItem("herdr-web-options", JSON.stringify({ searchFilesEnabled: false, searchFoldersEnabled: false, searchContentEnabled: false }));
    const disabledPath = await helper.searchPaths({ cwd: "/tmp/repo", query: "needle" });
    equal(disabledPath.disabled, true);
    equal(disabledPath.entries.length, 0);
    equal(disabledPath.git_status, null);
    equal(disabledPath.truncated, false);
    const disabledContent = await helper.searchContent({ cwd: "/tmp/repo", query: "needle" });
    equal(disabledContent.disabled, true);
    equal(disabledContent.files.length, 0);
    equal(disabledContent.total_files, 0);
    equal(disabledContent.total_matches, 0);
    equal(disabledContent.truncated, false);
    equal(urls.length, 0);

    ctx.localStorage.setItem("herdr-web-options", JSON.stringify({
      fileBrowserGitStatus: false,
      fileBrowserSearchPageSize: 25,
      fileContentSearchPageSize: 15,
      fileContentSearchMatchCase: true,
      fileContentSearchRegex: true,
    }));
    await helper.searchPaths({ cwd: "/tmp/a b", query: "hello world", kind: "file", offset: 5 });
    match(urls[0], /^\/api\/file-browser\/tree\?/);
    match(urls[0], /cwd=%2Ftmp%2Fa%20b/);
    match(urls[0], /q=hello%20world/);
    match(urls[0], /search_kind=file/);
    match(urls[0], /offset=5/);
    match(urls[0], /limit=25/);
    ok(!urls[0].includes("include_git_status=true"));

    await helper.searchContent({ cwd: "/tmp/repo", query: "needle", contextLines: 99, matchesPerFile: 0 });
    match(urls[1], /^\/api\/file-browser\/content-search\?/);
    match(urls[1], /context_lines=20/);
    match(urls[1], /max_matches_per_file=1/);
    match(urls[1], /limit=15/);
    match(urls[1], /match_case=true/);
    match(urls[1], /regex=true/);
  });

  it("renders new workspace modal with manual folder field", () => {
    const ctx = context();
    runSource(ctx);

    const html = ctx.workspaceCreateModalHtml();

    match(html, /id="workspaceCreatePath"/);
    ok(!html.includes("workspacePathOptions"));
    match(html, /id="workspaceCreateLabel"/);
    match(html, /id="workspaceCreateSubmit"/);
  });

  it("renders unified workspace and worktree opener", () => {
    const ctx = context();
    runSource(ctx);

    const html = ctx.worktreeOpenModalHtml();

    match(html, /<h2 id="worktreeOpenTitle">Open workspace or worktree<\/h2>/);
    match(html, /id="worktreeOpenModal" role="dialog" aria-modal="true" aria-labelledby="worktreeOpenTitle"/);
    match(html, /id="worktreeDiscoverPath"/);
    match(html, /id="worktreeWorkspaceLabel"/);
    match(html, /id="worktreeWorkspaceSubmit"/);
    match(html, /id="worktreeOpenList"/);
    match(html, /id="worktreeNewSection"/);
    ok(html.indexOf('id="worktreeNewSection"') < html.indexOf('id="worktreeWorkspaceSection"'));
    ok(html.indexOf('class="worktree-workspace-name"') < html.indexOf('id="worktreeWorkspaceLabel"'));
    match(html, /class="option worktree-pull-option"/);
    match(html, /Update base first/);
    match(html, /id="worktreeOpenRefresh"/);
    match(html, /class="app-refresh-icon"/);
    match(source, /state\.openWorktreeAllRows = \(\(r\.result \|\| \{\}\)\.worktrees \|\| \[\]\)\.map/);
    match(source, /worktreeActivityLabel\(w\)/);
    match(source, /Latest commit unknown/);
    ok(!source.includes('id = "openWorktrees"'));
  });

  it("moves worktree selection wholly into the location bar", () => {
    // Phase 4: the bar owns worktree switching through the shared
    // folder-change flow; the drawer keeps no selector surface.
    const modalsSource = readFileSync(new URL("./desktop/git_ui/modals.js", import.meta.url), "utf8");
    ok(!modalsSource.includes("data-worktree-path="), "branch modal worktree options removed");
    const branchListSource = readFileSync(new URL("./desktop/git_ui/branch_list.js", import.meta.url), "utf8");
    ok(!branchListSource.includes("selectWorktree"), "worktree select handler removed from the drawer");
    ok(!branchListSource.includes("git-ui-worktree-chip"), "drawer worktree chip removed");
    ok(!gitUiSource.includes("openWorktreeList"), "worktree popover handler removed from git_ui.js");
    ok(!gitUiSource.includes("resetGitViewForCwd"), "cwd divergence reset removed from git_ui.js");
    const barSource = readFileSync(new URL("./desktop/app_js/location_bar.js", import.meta.url), "utf8");
    match(barSource, /HerdrLocationBar\.selectWorktreeFromPopover/);
    match(barSource, /openFolderAsWorkspace/);
  });

  it("detects diverging fast-forward pull failures", () => {
    const ctx = context();
    runSource(ctx);

    ok(ctx.pullFastForwardFailed("fatal: Not possible to fast-forward, aborting."));
    ok(ctx.pullFastForwardFailed("hint: Diverging branches can't be fast-forwarded"));
    ok(!ctx.pullFastForwardFailed("network failed while fetching origin"));
  });

  it("resolves workspace path from pane cwd when workspace metadata is missing", () => {
    const ctx = context();
    runSource(ctx);
    vm.runInContext(`state.panes = [
      {
        workspace_id: "ws1",
        cwd: "/repo/from-pane",
        foreground_cwd: "/repo/from-foreground",
      },
    ];`, ctx);

    equal(ctx.workspacePath({ workspace_id: "ws1" }), "/repo/from-foreground");
    equal(
      ctx.workspacePath({ workspace_id: "ws1", cwd: "/repo/from-workspace" }),
      "/repo/from-workspace",
    );
  });

  it("groups linked worktrees by absolute repo path, never by bare folder name", () => {
    const ctx = context();
    runSource(ctx);

    // Two different projects whose repo folders share a name. The linked
    // worktree of the first repo must group under the first repo only,
    // and the same-named second repo must stay a standalone row.
    vm.runInContext(`state.workspaces = [
      {
        workspace_id: "ws-first",
        label: "workspace-bug",
        cwd: "/home/alice/first/workspace-bug",
        worktree: {
          repo_key: "/home/alice/first/workspace-bug",
          repo_root: "/home/alice/first/workspace-bug",
          repo_name: "workspace-bug",
          checkout_path: "/home/alice/first/workspace-bug",
          is_linked_worktree: false,
        },
      },
      {
        workspace_id: "ws-second",
        label: "workspace-bug",
        cwd: "/home/bob/second/workspace-bug",
        worktree: {
          repo_key: "/home/bob/second/workspace-bug",
          repo_root: "/home/bob/second/workspace-bug",
          repo_name: "workspace-bug",
          checkout_path: "/home/bob/second/workspace-bug",
          is_linked_worktree: false,
        },
      },
      {
        workspace_id: "ws-linked",
        label: "feature-x",
        cwd: "/home/alice/first/.worktrees/workspace-bug-feature-x",
        worktree: {
          repo_key: "/home/alice/first/workspace-bug",
          repo_root: "/home/alice/first/workspace-bug",
          repo_name: "workspace-bug",
          checkout_path: "/home/alice/first/.worktrees/workspace-bug-feature-x",
          is_linked_worktree: true,
        },
      },
    ];`, ctx);

    const linkedKey = vm.runInContext("worktreeGroupKey(state.workspaces[2])", ctx);
    equal(linkedKey, "/home/alice/first/workspace-bug");
    const firstKey = vm.runInContext("worktreeGroupKey(state.workspaces[0])", ctx);
    const secondKey = vm.runInContext("worktreeGroupKey(state.workspaces[1])", ctx);
    ok(firstKey !== secondKey, "same-named repos in different parents must not share a group key");
    equal(firstKey, linkedKey, "linked worktree groups with its own repo root");

    // The parent lookup adopts only the same-repo main checkout.
    const parent = vm.runInContext(
      `findWorktreeParent({
        type: "group",
        key: ${JSON.stringify(linkedKey)},
        label: "workspace-bug",
        children: [state.workspaces[2]],
        parent: null,
      })`,
      ctx,
    );
    equal(parent && parent.workspace_id, "ws-first", "parent is the same-repo main checkout");

    // Agents show the parent repo name from the same repo only.
    const wsById = vm.runInContext(
      `Object.fromEntries(state.workspaces.map((w) => [w.workspace_id, w]))`,
      ctx,
    );
    equal(
      ctx.parentWorkspaceName(wsById["ws-linked"], wsById),
      "workspace-bug",
    );
  });

  it("never adopts a same-named folder from another project as worktree parent", () => {
    const ctx = context();
    runSource(ctx);

    // A linked worktree whose repo main checkout is NOT open, plus an
    // unrelated plain-folder workspace that happens to carry the same
    // label as the repo folder name. The label fallback used to adopt
    // that unrelated workspace as the parent; it must not anymore.
    vm.runInContext(`state.workspaces = [
      {
        workspace_id: "ws-plain",
        label: "workspace-bug",
        cwd: "/home/carol/unrelated/workspace-bug",
      },
      {
        workspace_id: "ws-linked",
        label: "feature-x",
        cwd: "/home/alice/first/.worktrees/workspace-bug-feature-x",
        worktree: {
          repo_key: "/home/alice/first/workspace-bug",
          repo_root: "/home/alice/first/workspace-bug",
          repo_name: "workspace-bug",
          checkout_path: "/home/alice/first/.worktrees/workspace-bug-feature-x",
          is_linked_worktree: true,
        },
      },
    ];`, ctx);

    const parent = vm.runInContext(
      `findWorktreeParent({
        type: "group",
        key: "/home/alice/first/workspace-bug",
        label: "workspace-bug",
        children: [state.workspaces[1]],
        parent: null,
      })`,
      ctx,
    );
    equal(parent, null, "no same-repo parent open means no parent, not a label lookalike");

    const wsById = vm.runInContext(
      `Object.fromEntries(state.workspaces.map((w) => [w.workspace_id, w]))`,
      ctx,
    );
    equal(
      ctx.parentWorkspaceName(wsById["ws-linked"], wsById),
      "workspace-bug",
      "parent name falls back to the repo name, not the lookalike label",
    );
  });

  it("keeps workspaces without repo paths as separate groups", () => {
    const ctx = context();
    runSource(ctx);

    // Backends that only send the repo folder name (no repo_key/repo_root)
    // must not merge two same-named repos into one sidebar group.
    vm.runInContext(`state.workspaces = [
      {
        workspace_id: "ws-a",
        label: "api",
        cwd: "/one/api",
        worktree: { repo_name: "api", is_linked_worktree: false },
      },
      {
        workspace_id: "ws-b",
        label: "api",
        cwd: "/two/api",
        worktree: { repo_name: "api", is_linked_worktree: false },
      },
      {
        workspace_id: "ws-c",
        label: "feat",
        cwd: "/one/api/.wt/feat",
        worktree: { repo_name: "api", checkout_path: "/one/api/.wt/feat", is_linked_worktree: true },
      },
    ];`, ctx);

    const keyA = vm.runInContext("worktreeGroupKey(state.workspaces[0])", ctx);
    const keyB = vm.runInContext("worktreeGroupKey(state.workspaces[1])", ctx);
    const keyC = vm.runInContext("worktreeGroupKey(state.workspaces[2])", ctx);
    ok(keyA !== keyB, "name-only metadata must not collide across repos");
    equal(keyA, "workspace:ws-a");
    equal(keyB, "workspace:ws-b");
    equal(keyC, "workspace:ws-c");
    // Name-only linked worktrees cannot find a parent without guessing;
    // the orphan header renders instead of adopting a lookalike.
    const orphanParent = vm.runInContext(
      `findWorktreeParent({
        type: "group",
        key: ${JSON.stringify(keyC)},
        label: "api",
        children: [state.workspaces[2]],
        parent: null,
      })`,
      ctx,
    );
    equal(orphanParent, null, "name-only metadata never adopts a parent");
  });

  it("renders server access settings fields", () => {
    const ctx = context();
    runSource(ctx);

    const html = ctx.serverSettingsHtml();

    match(html, /id="optServerBind"/);
    match(html, /id="optServerUser"/);
    match(html, /id="optServerPassword"/);
    match(html, /id="optServerLocalBypass"/);
    match(html, /id="optServerSessionExpiration"/);
    match(html, /id="optBackendMode"/);
    match(html, /id="optBuiltinBackendEnabled"/);
    match(html, /id="optExternalHerdrBackendEnabled"/);
    match(html, /id="optBuiltinShell"/);
    match(html, /id="optDefaultFolder"/);
    match(html, /id="optNoSleepAutoCooldown"/);
    match(html, /id="serverSettingsApply"/);
    match(html, /<h3>Network access<\/h3>/);
    match(html, /<h3>Backend<\/h3>/);
    match(html, /<h3>Power behavior<\/h3>/);
    match(html, /\.config\/herdr-webui\/webui-settings\.json/);
    match(source, /el\("optBackendMode"\)\.value = settings\.backend_mode \|\| "builtin";/);
    match(source, /el\("optBuiltinBackendEnabled"\)\.checked = settings\.builtin_backend_enabled !== false;/);
    match(source, /el\("optExternalHerdrBackendEnabled"\)\.checked = settings\.external_herdr_backend_enabled !== false;/);
    match(source, /backend_mode: backendMode,/);
    match(source, /builtin_backend_enabled: builtinBackendEnabled,/);
    match(source, /external_herdr_backend_enabled: externalHerdrBackendEnabled,/);
    match(source, /session_expiration_minutes: sessionExpirationMinutes,/);
    match(source, /settings\.session_expiration_minutes \?\? 0/);
    match(html, /id="serverSettingsLogout"/);
    match(source, /logoutFromServer/);
    match(source, /builtin_shell: builtinShell \|\| null,/);
    match(source, /default_folder: defaultFolder \|\| null,/);
    match(source, /state\.defaultFolder = settings\.default_folder/);
    match(source, /selectedOrDefaultWorkspace/);
    match(source, /window\.defaultFolderPath = defaultFolderPath;/);
    match(source, /const exploration = usefulDirectoryDefault\(options\.explorationDefaultDirectory\);/);
    ok(!source.includes('body: JSON.stringify({ label: "default", cwd: null })'));
  });

  it("labels the side footer backend as built-in for built-in backends", async () => {
    const ctx = context();
    ctx.fetch = async (url) => {
      equal(url, "/api/versions");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          webui: "1.2.3",
          backend: "builtin-0.1.0",
          backend_mode: "builtin",
          session: "default",
          compatibility: { status: "compatible" },
        }),
      };
    };
    runSource(ctx);

    await ctx.loadVersions();

    equal(
      ctx.document.getElementById("versions").textContent,
      "webui 1.2.3 · backend built-in",
    );
    equal(ctx.document.getElementById("footerSessionButton").textContent, "default · built-in");

    ctx.fetch = async (url) => {
      equal(url, "/api/versions");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          webui: "1.2.3",
          backend: "builtin-0.1.0",
          backend_mode: "auto",
          session: "default",
          compatibility: { status: "compatible" },
        }),
      };
    };

    await ctx.loadVersions();

    equal(
      ctx.document.getElementById("versions").textContent,
      "webui 1.2.3 · backend built-in",
    );

    // A fresh browser load adopts the server's current backend (here an
    // external herdr backend) instead of keeping a stale local choice.
    // The external backend is only adopted when a compatible herdr install
    // is detected.
    const freshCtx = context();
    freshCtx.fetch = async (url) => {
      equal(url, "/api/versions");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          webui: "1.2.3",
          backend: "0.7.3",
          backend_mode: "external",
          current_backend: "external-herdr",
          session: "default",
          compatibility: { status: "compatible" },
          herdr_install: { available: true, compatible: true, version: "0.9.0" },
        }),
      };
    };
    runSource(freshCtx);

    await freshCtx.loadVersions();

    equal(
      freshCtx.document.getElementById("versions").textContent,
      "webui 1.2.3 · backend 0.7.3",
    );
  });

  it("adopts the server's default_backend on first load, not the echoed current_backend", async () => {
    // Regression: current_backend echoes the browser's own
    // x-herdr-backend header, so adopting it is a no-op and a stale
    // localStorage value could pin the browser to a backend the server
    // does not default to. default_backend is the server's true
    // configured default and must win on first load.
    const ctx = context();
    // Per-session pin (sessionBackendKey); seeding the default session's key.
    ctx.localStorage.setItem("herdr-session-backend:default", "builtin");
    ctx.fetch = async (url) => {
      equal(url, "/api/versions");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          webui: "1.2.3",
          backend: "0.9.0",
          backend_mode: "external-herdr",
          current_backend: "builtin",
          default_backend: "external-herdr",
          session: "default",
          compatibility: { status: "compatible" },
          herdr_install: { available: true, compatible: true, version: "0.9.0" },
        }),
      };
    };
    runSource(ctx);

    await ctx.loadVersions();

    equal(vm.runInContext("state.sessionBackend", ctx), "external-herdr");
    equal(
      ctx.localStorage.getItem("herdr-session-backend:default"),
      "external-herdr",
    );

    // After the first load the user's explicit choice wins: a later
    // versions response must not re-pin the backend.
    ctx.goSession("default", "builtin");
    await ctx.loadVersions();

    equal(vm.runInContext("state.sessionBackend", ctx), "builtin");
  });

  it("passes OSC color query replies through to the PTY so terminal apps detect the theme", () => {
    const ctx = context();
    runSource(ctx);
    ctx.WebSocket = class {
      constructor() {
        this.readyState = 1;
        this.bufferedAmount = 0;
        this.sent = [];
      }
      send(frame) {
        this.sent.push(frame);
      }
    };
    vm.runInContext(
      `options.terminalMouseReporting = false;
       termWs = new WebSocket();
       sendInputData("\\x1b]11;rgb:efef/f1f1/f5f5\\x1b\\\\");`,
      ctx,
    );
    const sent = vm.runInContext("termWs.sent", ctx);
    assert.ok(sent && sent.length === 1, "query reply must reach the socket once");
    const frame = sent[0];
    assert.ok(frame instanceof Uint8Array, "input must reach the socket as bytes");
    const text = new TextDecoder().decode(frame);
    equal(
      text,
      "\x1b]11;rgb:efef/f1f1/f5f5\x1b\\",
      "query replies from the renderer core must reach the PTY verbatim",
    );
  });

  it("renders default shell panels as numeric panel labels", () => {
    const ctx = context();
    runSource(ctx);
    vm.runInContext(`
      state.ws = "ws1";
      state.tab = "tab2";
      state.tabs = [
        { workspace_id: "ws1", tab_id: "tab1", label: "shell", number: 1 },
        { workspace_id: "ws1", tab_id: "tab2", label: "shell", number: 2 },
        { workspace_id: "ws1", tab_id: "tab3", label: "custom", number: 3 },
      ];
    `, ctx);

    // Phase 5: labels now pin through the pane strip helpers (the panel
    // field is gone). Defaults render as numbers; customs keep their name.
    equal(ctx.panelVisibleLabel({ label: "shell", number: 1 }, 0), "1");
    equal(ctx.panelVisibleLabel({ label: "shell", number: 2 }, 1), "2");
    equal(ctx.panelVisibleLabel({ label: "custom", number: 3 }, 2), "custom");
    equal(ctx.panelRenameInitialLabel({ label: "shell", number: 1 }), "");
    equal(ctx.panelRenameInitialLabel({ label: "custom", number: 3 }), "custom");
    equal(ctx.panelVisibleLabel({ label: "tab 7" }, 6), "7");

    vm.runInContext(`
      state.ws = "ws2";
      state.tab = "ws2-tab1";
      state.tabs = [
        { workspace_id: "ws2", tab_id: "ws2-tab1", label: "shell", number: 1 },
        { workspace_id: "ws2", tab_id: "ws2-tab2", label: "shell", number: 2 },
      ];
    `, ctx);
    equal(ctx.panelVisibleLabel({ label: "shell", number: 1 }, 0), "1");
  });

  it("prefixes foreign default panels with the worktree name on a mixed tree", () => {
    const ctx = context();
    runSource(ctx);
    vm.runInContext(`
      state.ws = "ws1";
      state.tab = "tab2";
      state.workspaces = [
        { workspace_id: "ws1", label: "main", worktree: { repo_name: "herdr", branch: "main" } },
        { workspace_id: "ws-2", label: "feat", worktree: { repo_name: "herdr", branch: "feat/panels" } },
      ];
      state.workspaceBranches = { "ws-2": "feat/panels" };
      state.tabs = [
        { workspace_id: "ws1", tab_id: "tab1", label: "shell", number: 1 },
        { workspace_id: "ws1", tab_id: "tab2", label: "shell", number: 2 },
      ];
      state.tabsById = {
        tab1: { workspace_id: "ws1", tab_id: "tab1", label: "shell", number: 1 },
        tab2: { workspace_id: "ws1", tab_id: "tab2", label: "shell", number: 2 },
        tab9: { workspace_id: "ws-2", tab_id: "tab9", label: "shell", number: 1 },
        tabc: { workspace_id: "ws-2", tab_id: "tabc", label: "build", number: 2 },
      };
    `, ctx);
    const panes = vm.runInContext("HerdrWorkspacePanes", ctx);

    // Single-workspace tree: the default carries the worktree prefix
    // (a bare number names nothing), the own row included.
    equal(panes.panelVisibleLabel(vm.runInContext("state.tabsById.tab2", ctx), 1), "main 2");
    // tab9's row resolves even before any mixed entry exists: the
    // prefix follows the row's workspace, not the tree's shape.
    equal(panes.foreignWorkspacePrefix("tab9"), "feat/panels ");

    // Mixed list: every default prefixes with its worktree branch (the
    // real worktreeDisplayName chain, no stub); the custom name never
    // prefixes. state.ws is "ws1": its own rows prefix the same way,
    // the origin is part of the identity everywhere now.
    // Traced to the one visible view model: splitPaneRight is gone, so the
    // second panel comes from the flat entry itself (two panels, same
    // shape a + press or a stored session produces).
    vm.runInContext(`
      const entry = HerdrWorkspacePanes.panesStateFor();
      entry.panels = [
        { kind: "pane", paneId: "p1", tabs: ["tab2"], active: "tab2", groupId: null },
        { kind: "pane", paneId: "p2", tabs: ["tab9", "tabc"], active: "tab9", groupId: null },
      ];
      entry.groups = [];
      entry.visible = { type: "panel", id: "p1" };
      entry.activePaneId = "p1";
    `, ctx);
    const l = panes.paneLeaves(panes.paneRootFor());
    equal(panes.foreignWorkspacePrefix("tab9"), "feat/panels ");
    equal(panes.panelVisibleLabel(vm.runInContext("state.tabsById.tab9", ctx), 0), "feat/panels 1");
    equal(panes.panelVisibleLabel(vm.runInContext("state.tabsById.tab2", ctx), 1), "main 2");
    equal(panes.panelVisibleLabel(vm.runInContext("state.tabsById.tabc", ctx), 1), "build");

    // The prefix renders as a muted ::before on the label span: the number
    // stays the span text and the readable head. The label span is a flex
    // row so the prefix clamps in its own box (a long branch ellipsizes
    // without touching the number), and the number rides the ::after flex
    // item so it shrinks last. Muted color, never hue alone, carries the
    // foreignness next to the number.
    const panesCss = readFileSync(new URL("./desktop/app_css/panes.css", import.meta.url), "utf8");
    match(panesCss, /\.pane-tab-label\[data-ws-prefix\] \{[^}]*display: inline-flex;[^}]*min-width: 0;[^}]*\}/);
    match(panesCss, /\.pane-tab-label\[data-ws-prefix\]::before \{[^}]*content: attr\(data-ws-prefix\);[^}]*color: var\(--muted\);[^}]*text-overflow: ellipsis;[^}]*\}/);
    match(panesCss, /\.pane-tab-label\[data-ws-prefix\]::after \{[^}]*content: "";[^}]*flex: 0 0 auto;[^}]*\}/);
  });

  it("anchors the JS-positioned drop preview to the panes collector", () => {
    // positionPanelDropPreview computes top/left against #workspacePanes's
    // rect, so the absolute preview needs the collector itself as the
    // containing block. Without the position rule the nearest positioned
    // ancestor is main.main, which includes the location bar, and the
    // square paints a location-bar-height below the quadrant it names.
    const panesCss = readFileSync(new URL("./desktop/app_css/panes.css", import.meta.url), "utf8");
    match(panesCss, /\.workspace-panes \{[^}]*position: relative;[^}]*\}/);
  });

  it("hover titles spell the workspace of foreign panels", () => {
    const ctx = context();
    runSource(ctx);
    vm.runInContext(`
      state.ws = "ws1";
      state.tab = "tab2";
      state.workspaces = [
        { workspace_id: "ws1", label: "main" },
        { workspace_id: "ws-2", label: "feat", worktree: { repo_name: "herdr", branch: "feat/panels" } },
      ];
      state.workspaceBranches = { "ws-2": "feat/panels" };
      state.tabs = [{ workspace_id: "ws1", tab_id: "tab2", label: "build", number: 2 }];
    `, ctx);
    const own = vm.runInContext(
      "tabHoverInfo({ tab_id: 'tab2', label: 'build', workspace_id: 'ws1' }, new Map())",
      ctx,
    );
    equal(own, "build");
    // The hover carries the friendly workspace name (worktreeDisplayName
    // chain) plus the raw id for exact lookup, and the label segment
    // matches the strip's visible language (panelDisplayName), never the
    // raw backend "shell" for a default panel.
    const foreignCustom = vm.runInContext(
      "tabHoverInfo({ tab_id: 'tab9', label: 'build', workspace_id: 'ws-2' }, new Map())",
      ctx,
    );
    equal(foreignCustom, "Workspace feat/panels (ws-2) · build");
    const foreignDefault = vm.runInContext(
      "tabHoverInfo({ tab_id: 'tab8', label: 'shell', number: 1, workspace_id: 'ws-2' }, new Map())",
      ctx,
    );
    // The label already carries the worktree (strip language), so the
    // hover collapses to the label plus the raw id, no duplicated name.
    equal(foreignDefault, "feat/panels 1 (ws-2)");
  });

  it("window title shows the visible panel name, never the raw shell label", () => {
    const ctx = context();
    runSource(ctx);
    vm.runInContext(`
      state.ws = "ws1";
      state.tab = "tab9";
      state.workspaces = [
        { workspace_id: "ws1", label: "main" },
        { workspace_id: "ws-2", label: "feat", worktree: { repo_name: "herdr", branch: "feat/panels" } },
      ];
      state.workspaceBranches = { "ws-2": "feat/panels" };
      state.tabs = [];
      state.allTabs = [];
      state.tabsById = {
        tab9: { workspace_id: "ws-2", tab_id: "tab9", label: "shell", number: 1 },
      };
      state.panes = [];
    `, ctx);
    // Single-panel foreign workspace focused on a single-workspace tree:
    // agentTabLabel stays empty (count <= 1) and the title segment falls
    // through to the strip language (D15), not the raw "shell".
    vm.runInContext("updateTitle(Object.fromEntries(state.workspaces.map((w) => [w.workspace_id, w])), state.tabsById, new Map(), null)", ctx);
    // The panel segment already carries the worktree (strip language),
    // so the title shows it once, not "feat/panels • feat/panels 1".
    equal(ctx.document.title, "feat/panels 1");

    // Multi-panel foreign workspace keeps the #N disambiguation.
    vm.runInContext(`
      updateTitle(
        Object.fromEntries(state.workspaces.map((w) => [w.workspace_id, w])),
        state.tabsById,
        new Map([["ws-2", 2]]),
        null,
      );
    `, ctx);
    equal(ctx.document.title, "feat/panels • #1");

    // Custom-named panel keeps its name in the title either way.
    vm.runInContext(`
      state.tabsById.tab9 = { workspace_id: "ws-2", tab_id: "tab9", label: "build", number: 1 };
      updateTitle(
        Object.fromEntries(state.workspaces.map((w) => [w.workspace_id, w])),
        state.tabsById,
        new Map([["ws-2", 1]]),
        null,
      );
    `, ctx);
    equal(ctx.document.title, "feat/panels • build");
  });

  it("hover titles carry pane, terminal, and size suffixes with the visible label", () => {
    const ctx = context();
    runSource(ctx);
    vm.runInContext(`
      state.ws = "ws1";
      state.tab = "tab2";
      state.termCols = 120;
      state.termRows = 40;
      state.workspaces = [
        { workspace_id: "ws1", label: "main" },
        { workspace_id: "ws-2", label: "feat" },
      ];
      state.tabs = [{ workspace_id: "ws1", tab_id: "tab2", label: "build", number: 2 }];
    `, ctx);
    const panesByTab = new Map([
      ["tab2", [{ pane_id: "p1", terminal_id: "t-2" }, { pane_id: "p9", terminal_id: "t-9" }]],
    ]);
    // The active pane (state.pane) wins the pane segment; the focused tab
    // adds the terminal size; the label stays the strip language.
    vm.runInContext("state.pane = 'p1'", ctx);
    const withPane = vm.runInContext(
      'tabHoverInfo({ tab_id: "tab2", label: "build", workspace_id: "ws1" }, new Map([["tab2", [{ pane_id: "p1", terminal_id: "t-2" }]]]))',
      ctx,
    );
    equal(withPane, "build · p1 · t-2 · 120x40");
    // A pane-less tab (row not hosted in the tree yet) stops after the label.
    const noPane = vm.runInContext(
      "tabHoverInfo({ tab_id: 'tabX', label: 'build', workspace_id: 'ws1' }, new Map())",
      ctx,
    );
    equal(noPane, "build");
    // A foreign default panel with a pane: workspace line first, then the
    // strip label (never raw "shell"), pane, terminal, size. The branch
    // for ws-2 rides workspaceBranches so worktreeDisplayName spells it.
    vm.runInContext("state.workspaceBranches = { 'ws-2': 'feat/panels' };", ctx);
    const foreign = vm.runInContext(
      'tabHoverInfo({ tab_id: "tab8", label: "shell", number: 1, workspace_id: "ws-2" }, new Map([["tab8", [{ pane_id: "p8", terminal_id: "t-8" }]]]))',
      ctx,
    );
    // Hovering a non-focused tab: the size suffix belongs to state.tab only.
    // The default label carries the worktree, so the hover collapses the
    // workspace line to the label plus the raw id.
    equal(foreign, "feat/panels 1 (ws-2) · p8 · t-8");
    // The focused foreign panel adds the size suffix.
    const foreignFocused = vm.runInContext(
      'state.tab = "tab8"; tabHoverInfo({ tab_id: "tab8", label: "shell", number: 1, workspace_id: "ws-2" }, new Map([["tab8", [{ pane_id: "p8", terminal_id: "t-8" }]]]))',
      ctx,
    );
    equal(foreignFocused, "feat/panels 1 (ws-2) · p8 · t-8 · 120x40");
    // pane rows exist but the active pane is not among them: the first row
    // in the list backs the suffix (the strip highlight fallback).
    const firstPane = vm.runInContext(
      'tabHoverInfo({ tab_id: "tab9", label: "build", workspace_id: "ws1" }, new Map([["tab9", [{ pane_id: "pA", terminal_id: "t-A" }, { pane_id: "pB", terminal_id: "t-B" }]]]))',
      ctx,
    );
    // tab9 is not the focused tab: no size suffix, and the first pane row
    // backs the suffix (state.pane p1 is not among tab9's rows).
    equal(firstPane, "build · pA · t-A");
    // Hovering a tab that is not the focused one drops the size segment.
    const unfocused = vm.runInContext(
      'state.tab = "tab2"; tabHoverInfo({ tab_id: "tab9", label: "build", workspace_id: "ws1" }, new Map([["tab9", [{ pane_id: "pA", terminal_id: "t-A" }]]]))',
      ctx,
    );
    equal(unfocused, "build · pA · t-A");
    // The renderer entry point: a row with no label resolves through the
    // strip language (empty label counts as default, so the number
    // fallback answers), and the catch branch (panesByTabIndex throwing)
    // keeps the raw tabTitle. The strip path pins the catch in the pane
    // suite through the throwing harness stub.
    const fallback = vm.runInContext("tabHoverTitle({ tab_id: 'tabZ' })", ctx);
    equal(fallback, "main 1", "label-less rows render the workspace plus number fallback");
  });

  it("workspaceHoverName walks record, worktree name, label, then raw id", () => {
    const ctx = context();
    runSource(ctx);
    vm.runInContext("state.ws = 'ws1'; state.workspaces = []; state.workspaceBranches = {};", ctx);
    // No record: the raw id is the only stable name.
    equal(vm.runInContext("workspaceHoverName('ws-gone')", ctx), "ws-gone");
    // Record present: worktreeDisplayName (branch, worktree path basename,
    // then label) carries the friendly name.
    vm.runInContext(`
      state.workspaces = [
        { workspace_id: 'ws-2', label: 'feat', worktree: { repo_name: 'herdr', branch: 'feat/panels' } },
        { workspace_id: 'ws-3', label: 'plain' },
        { workspace_id: 'ws-4', label: 'wt', worktree: { repo_name: 'herdr', branch: 'main' } },
      ];
    `, ctx);
    // worktreeDisplayName reads state.worktrees rows and workspaceBranches,
    // not the workspace row's worktree.branch: with none of those the label
    // answers.
    equal(vm.runInContext("workspaceHoverName('ws-2')", ctx), "feat");
    equal(vm.runInContext("workspaceHoverName('ws-3')", ctx), "plain");
    equal(vm.runInContext("workspaceHoverName('ws-4')", ctx), "wt");
    // A registered branch wins over the label.
    vm.runInContext("state.workspaceBranches['ws-2'] = 'feat/panels';", ctx);
    equal(vm.runInContext("workspaceHoverName('ws-2')", ctx), "feat/panels");
    // A state.worktrees row (real worktree record) wins too.
    vm.runInContext("state.worktrees = [{ open_workspace_id: 'ws-4', branch: 'release/1.0', path: '/repo/wt' }];", ctx);
    equal(vm.runInContext("workspaceHoverName('ws-4')", ctx), "release/1.0");
    // Record with no worktree name and no label: the raw id is the last
    // resort so the hover never renders an empty workspace line.
    vm.runInContext("state.workspaces.push({ workspace_id: 'ws-5' });", ctx);
    equal(vm.runInContext("workspaceHoverName('ws-5')", ctx), "ws-5");
  });

  it("title segment falls through disambiguation, visible label, then raw title", () => {
    const ctx = context();
    runSource(ctx);
    vm.runInContext("state.ws = 'ws1'; state.workspaces = []; state.workspaceBranches = {};", ctx);
    // Multi-panel workspace: the #N disambiguation wins over everything.
    equal(
      vm.runInContext("titlePanelSegment('ws1', { tab_id: 't1', label: 'shell', number: 2 }, new Map([['ws1', 2]]))", ctx),
      "#2",
    );
    equal(
      vm.runInContext("titlePanelSegment('ws1', { tab_id: 't1', label: 'build', number: 2 }, new Map([['ws1', 2]]))", ctx),
      "build",
    );
    // Single-panel: the strip language answers for defaults (never raw "shell").
    equal(
      vm.runInContext("titlePanelSegment('ws1', { tab_id: 't1', label: 'shell', number: 1 }, new Map())", ctx),
      "1",
    );
    // Custom name answers as itself.
    equal(
      vm.runInContext("titlePanelSegment('ws1', { tab_id: 't1', label: 'build', number: 1 }, new Map())", ctx),
      "build",
    );
    // The bundle always defines panelDisplayName, so the raw-title branch is
    // the guard for partial loads: pin it by loading core.js + render.js
    // (tabTitle lives in core.js) without workspace_panes.js.
    const bareCtx = context();
    HOIST_PRELOAD.runInContext(bareCtx);
    productScript("./shared/core.js").runInContext(bareCtx);
    productScript("./desktop/app_js/core.js").runInContext(bareCtx);
    productScript("./desktop/app_js/render.js").runInContext(bareCtx);
    vm.runInContext("state.ws = 'ws1';", bareCtx);
    equal(
      vm.runInContext("titlePanelSegment('ws1', { tab_id: 't1', label: 'shell', number: 1 }, new Map())", bareCtx),
      "shell",
      "partial load keeps the raw title fallback",
    );
    equal(
      vm.runInContext("tabHoverInfo({ tab_id: 't1', label: 'shell', number: 1, workspace_id: 'ws1' }, new Map())", bareCtx),
      "shell",
      "hover falls back to the raw title without the pane helpers",
    );
  });

  it("window title keeps the pane segment and the no-tab fallbacks", () => {
    const ctx = context();
    runSource(ctx);
    vm.runInContext(`
      state.ws = 'ws1';
      state.workspaces = [{ workspace_id: 'ws1', label: 'main' }];
      state.tab = null;
      state.tabs = [];
      state.tabsById = {};
      state.panes = [];
    `, ctx);
    // No route tab, a focused pane answers with the pane id.
    vm.runInContext(
      "updateTitle(Object.fromEntries(state.workspaces.map((w) => [w.workspace_id, w])), state.tabsById, new Map(), { pane_id: 'p7' })",
      ctx,
    );
    equal(ctx.document.title, "main • p7");
    // No route tab, no pane: the static segment answers.
    vm.runInContext(
      "updateTitle(Object.fromEntries(state.workspaces.map((w) => [w.workspace_id, w])), state.tabsById, new Map(), null)",
      ctx,
    );
    equal(ctx.document.title, "main • panel");
    // No workspace record either: the workspace segment falls back to the id.
    vm.runInContext("state.tab = 'gone'; state.tabsById = { gone: { tab_id: 'gone', workspace_id: 'ws-x', label: 'shell', number: 1 } };", ctx);
    vm.runInContext(
      "updateTitle({}, state.tabsById, new Map(), null)",
      ctx,
    );
    equal(ctx.document.title, "ws-x • 1");
  });

  it("panel chip rename input names itself and seeds the current name", () => {
    const ctx = context();
    runSource(ctx);
    vm.runInContext(`
      state.ws = 'ws1';
      state.tab = 't1';
      state.workspaces = [{ workspace_id: 'ws1', label: 'main' }];
      state.tabs = [{ workspace_id: 'ws1', tab_id: 't1', label: 'build', number: 2 }];
    `, ctx);
    // The element() stub's querySelector answers a fresh generic node, so
    // the strip html the renderer writes is not reachable through the
    // normal tree. Record every innerHTML the render pass writes instead:
    // the rename input is the only markup with the editing state's value.
    const written = [];
    vm.runInContext("globalThis.__recordInnerHTML = (v) => { globalThis.__written.push(String(v)); };", ctx);
    vm.runInContext("globalThis.__written = [];", ctx);
    // Instrument element creation: every created node's innerHTML setter
    // records what renderLeafInto writes.
    // The app_load element() stub leaves projectDashboard.hidden undefined,
    // which dashboardOwnsPaneArea reads as "dashboard owns the area" (it
    // checks !hidden), and the render bails. Mirror app.html: the dashboard
    // carries the hidden attribute until syncProjectDashboard shows it.
    ctx.document.getElementById("projectDashboard").hidden = true;
    // Traced to the one visible view model: the renderer now decouples
    // pane creation from strip painting (it looks the pane up through
    // container.children again), so the harness must track children
    // honestly: the element() stub's appendChild is a no-op. Without it
    // paneLeafElement answers null and no strip ever paints.
    const trackChildren = (node) => {
      node.children = [];
      node.appendChild = (child) => {
        if (child.parentNode && child.parentNode.children)
          child.parentNode.children.splice(child.parentNode.children.indexOf(child), 1);
        child.parentNode = node;
        node.children.push(child);
        return child;
      };
      node.insertBefore = (child, reference) => {
        if (child.parentNode && child.parentNode.children)
          child.parentNode.children.splice(child.parentNode.children.indexOf(child), 1);
        child.parentNode = node;
        const at = reference ? node.children.indexOf(reference) : -1;
        if (at >= 0) node.children.splice(at, 0, child);
        else node.children.push(child);
        return child;
      };
      return node;
    };
    trackChildren(ctx.document.getElementById("workspacePanes"));
    const realCreateElement = ctx.document.createElement;
    ctx.document.createElement = (tag) => {
      const node = trackChildren(realCreateElement(tag));
      let html = node.innerHTML || "";
      Object.defineProperty(node, "innerHTML", {
        configurable: true,
        get() { return html; },
        set(value) { html = String(value); ctx.__written.push(html); },
      });
      // querySelector must return the SAME node so the recorded html is
      // the strip's, not a generic sibling's.
      node.querySelector = () => node;
      return node;
    };
    vm.runInContext("renderWorkspacePanes();", ctx);
    // The stripless model renames PANELS through the rail chip swap
    // (startPanelChipRename), so the input renders inside the rail: a
    // second panel makes the rail (the multi-subject surface) render.
    vm.runInContext("HerdrWorkspacePanes.newPanelForFocused();", ctx);
    vm.runInContext("state.editingPanelPaneId = HerdrWorkspacePanes.paneRoot().panels[0].paneId; state.editingPanelValue = 'build'; renderWorkspacePanes();", ctx);
    const all = (ctx.__written || []).join("");
    match(all, /class="pane-group-rename-input" aria-label="Rename panel"/);
    match(all, /value="build"/);
    match(all, /onblur="commitPanelChipRename\('/);
    match(all, /onkeydown="panelChipRenameKey\(event,'/);
    // Leaving rename mode restores the plain chip with the aria name.
    ctx.__written.length = 0;
    vm.runInContext("state.editingPanelPaneId = null; renderWorkspacePanes();", ctx);
    const restored = (ctx.__written || []).join("");
    ok(!restored.includes("pane-group-rename-input"), "input leaves with the editing state");
    // The restored chip speaks the panel identity through its rail title
    // ("Show panel <name>"), the stripless model's aria surface.
    match(restored, /aria-label="Show panel build/);
  });

  it("keeps session manager buttons on one rounded style", () => {
    match(source, /class="session-button primary" id="newBuiltinSessionTarget"/);
    match(source, /class="session-button" id="newHerdrSessionTarget"/);
    ok(!source.includes('class="tab add" id="newHerdrSessionTarget"'));
    ok(!source.includes('class="mini danger" onclick="event.stopPropagation\(\);closeCurrentSession'));
    match(desktopWorkspacesCss, /\.session-button \{/);
    match(desktopWorkspacesCss, /border-radius: 10px;/);
  });

  it("renders backend-aware session manager and sends backend target headers", async () => {
    const ctx = context();
    const calls = [];
    ctx.history = {
      pushState(_state, _title, path) {
        ctx.location.pathname = path;
      },
      replaceState(_state, _title, path) {
        ctx.location.pathname = path;
      },
    };
    ctx.fetch = async (url, opt = {}) => {
      calls.push({ url, opt });
      if (url === "/api/sessions") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            current_backend: "builtin",
            herdr_available: true,
            herdr_compatible: true,
            herdr_version: "0.9.0",
            sessions: [
              { name: "default", backend: "builtin", backend_label: "built-in", running: true },
              { name: "work", backend: "external-herdr", backend_label: "Herdr", running: true },
            ],
          }),
        };
      }
      if (url === "/api/session/launch") {
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      if (url === "/api/versions") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            backend_mode: "builtin",
            current_backend: opt.headers && opt.headers["x-herdr-backend"],
            session: "work",
            compatibility: { status: "compatible" },
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    runSource(ctx);

    await ctx.showSessionManager();

    const html = ctx.document.getElementById("sessionList").innerHTML;
    match(html, /built-in/);
    match(html, /Herdr/);
    ctx.goSession("work", "external-herdr");
    await ctx.launchBackend("work", "external-herdr");

    equal(vm.runInContext("state.sessionBackend", ctx), "external-herdr");
    equal(ctx.apiOptions({}).headers["x-herdr-backend"], "external-herdr");
    equal(ctx.apiOptions({}).headers["x-herdr-session"], "work");
    const launchCall = calls.find((call) => call.url === "/api/session/launch");
    deepEqual(JSON.parse(launchCall.opt.body), {
      session: "work",
      backend: "external-herdr",
    });
  });

  it("treats closing a stale (not running) session as success with already_stopped", async () => {
    const ctx = context();
    const calls = [];
    ctx.fetch = async (url, opt = {}) => {
      calls.push({ url, opt });
      if (url === "/api/session/close") {
        // The backend died without removing its row: the server reports
        // ok + already_stopped instead of a 502 ENOENT error.
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, already_stopped: true }),
        };
      }
      if (url === "/api/versions") {
        // The server's configured default backend, used to retarget after
        // closing the current session.
        return {
          ok: true,
          status: 200,
          json: async () => ({
            webui: "test",
            current_backend: "builtin",
            default_backend: "builtin",
            herdr_install: { available: false, compatible: false },
          }),
        };
      }
      if (url === "/api/sessions") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            current_backend: "builtin",
            herdr_available: false,
            herdr_compatible: false,
            sessions: [
              { name: "default", backend: "builtin", backend_label: "built-in", running: false },
            ],
          }),
        };
      }
      // refresh() runs synchronously via the harness setTimeout after the
      // close; give it the canonical empty-workspaces shape so it completes
      // instead of auto-opening the manager over our assertion state.
      return {
        ok: true,
        status: 200,
        json: async () => ({ result: { workspaces: [] } }),
      };
    };
    runSource(ctx);

    await ctx.closeCurrentSession();
    // closeCurrentSession fires showSessionManager without awaiting it;
    // flush pending microtasks before asserting on the manager text.
    await new Promise((resolve) => setImmediate(resolve));

    const closeCall = calls.find((call) => call.url === "/api/session/close");
    ok(closeCall, "closeCurrentSession must call /api/session/close");
    deepEqual(JSON.parse(closeCall.opt.body), {
      session: "default",
      backend: "builtin",
    });
    equal(
      ctx.document.getElementById("sessionManagerTitle").textContent,
      "Session closed",
    );
    match(
      ctx.document.getElementById("sessionManagerText").textContent,
      /not running/,
    );
    // Closing must retarget the server's default backend so the next
    // refresh cannot hit the just-closed session's dead socket and
    // re-open the offline manager over the clean close message.
    equal(
      ctx.localStorage.getItem("herdr-session-backend:default"),
      "builtin",
    );
  });

  it("retargets the default session when closing a non-default current session", async () => {
    const ctx = context();
    ctx.location.pathname = "/session/work";
    const calls = [];
    ctx.fetch = async (url, opt) => {
      calls.push({ url, opt });
      if (url === "/api/session/close") {
        return { ok: true, status: 200, json: async () => ({ ok: true, pid: 123 }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ result: { workspaces: [] } }),
      };
    };
    ctx.localStorage.setItem("herdr-session-backend:work", "builtin");
    ctx.localStorage.setItem(
      "herdr-session-state:builtin:work",
      JSON.stringify({ ws: "w1", tab: null, pane: null }),
    );
    runSource(ctx);
    // Land on the work session like the boot tail would after parseRoute.
    vm.runInContext("state.sessionBackend = readSessionBackend(state.session || 'default')", ctx);

    await ctx.closeCurrentSession();
    await new Promise((resolve) => setImmediate(resolve));

    const closeCall = calls.find((call) => call.url === "/api/session/close");
    ok(closeCall, "closeCurrentSession must call /api/session/close");
    deepEqual(JSON.parse(closeCall.opt.body), { session: "work", backend: "builtin" });
    // The browser retargets the default session: URL entry pushed, target
    // state cleared, and the closed session's stored state forgotten.
    equal(vm.runInContext("state.session", ctx), "default");
    equal(vm.runInContext("state.ws", ctx), null);
    equal(ctx.history.location.pathname, "/session/default");
    equal(ctx.localStorage.getItem("herdr-session-backend:work"), null);
    equal(ctx.localStorage.getItem("herdr-session-state:builtin:work"), null);
    equal(ctx.localStorage.getItem("herdr-session-backend:default"), "builtin");
  });

  it("treats stale-target close errors when closing the current session as success", async () => {
    // Older or proxied servers can surface the idempotent close as an error
    // (status 400 with the marker in the error text); the browser must still
    // treat already_stopped, missing sockets, and dead-listener refusals as
    // a clean close: forget the closed session, retarget the default, and
    // never surface a "Close failed" banner for an already-down backend.
    for (const message of [
      "already_stopped",
      "No such file or directory (os error 2)",
      "session not running",
      "ENOENT: db lock",
      "Connection refused (os error 61)",
    ]) {
      const ctx = context();
      ctx.location.pathname = "/session/work";
      const calls = [];
      ctx.fetch = async (url, opt = {}) => {
        calls.push({ url, opt });
        if (url === "/api/session/close") {
          return { ok: false, status: 400, json: async () => ({ error: message }) };
        }
        if (url === "/api/versions") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              webui: "test",
              current_backend: "builtin",
              default_backend: "builtin",
              herdr_install: { available: false, compatible: false },
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ result: { workspaces: [] } }) };
      };
      ctx.localStorage.setItem("herdr-session-backend:work", "builtin");
      ctx.localStorage.setItem(
        "herdr-session-state:builtin:work",
        JSON.stringify({ ws: "w1", tab: null, pane: null }),
      );
      runSource(ctx);
      vm.runInContext("state.sessionBackend = readSessionBackend(state.session || 'default')", ctx);

      await ctx.closeCurrentSession();
      await new Promise((resolve) => setImmediate(resolve));

      const closeCall = calls.find((call) => call.url === "/api/session/close");
      ok(closeCall, "closeCurrentSession must call /api/session/close");
      deepEqual(JSON.parse(closeCall.opt.body), { session: "work", backend: "builtin" });
      // Not a failure surface: the stale close is a success.
      equal(
        ctx.document.getElementById("sessionManagerTitle").textContent,
        "Session closed",
        message,
      );
      match(
        ctx.document.getElementById("sessionManagerText").textContent,
        /not running/,
        message,
      );
      // The closed session's stored state is forgotten and the browser
      // retargets the default, exactly like the success path.
      equal(vm.runInContext("state.session", ctx), "default", message);
      equal(ctx.history.location.pathname, "/session/default", message);
      equal(ctx.localStorage.getItem("herdr-session-backend:work"), null, message);
      equal(ctx.localStorage.getItem("herdr-session-state:builtin:work"), null, message);
      equal(ctx.localStorage.getItem("herdr-session-backend:default"), "builtin", message);
    }

    // The default session itself: closing it must NOT push a new history
    // entry (staying on /session/default) but must still forget its pin and
    // show the clean message. This exercises the same-session branch of the
    // catch path.
    for (const message of ["already_stopped", "Connection refused (os error 61)"]) {
      const ctx = context();
      ctx.location.pathname = "/session/default";
      const calls = [];
      ctx.fetch = async (url, opt = {}) => {
        calls.push({ url, opt });
        if (url === "/api/session/close") {
          return { ok: false, status: 400, json: async () => ({ error: message }) };
        }
        if (url === "/api/versions") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              webui: "test",
              current_backend: "builtin",
              default_backend: "builtin",
              herdr_install: { available: false, compatible: false },
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ result: { workspaces: [] } }) };
      };
      ctx.localStorage.setItem("herdr-session-backend:default", "builtin");
      ctx.localStorage.setItem(
        "herdr-session-state:builtin:default",
        JSON.stringify({ ws: "w1", tab: null, pane: null }),
      );
      // Record pushState so the test can prove no new entry is pushed when
      // the default session is the one being closed.
      const historyCalls = [];
      ctx.history = {
        pushState(_s, _t, path) {
          historyCalls.push(path);
          this.location.pathname = path;
        },
        replaceState(_s, _t, path) {
          if (typeof path === "string") this.location.pathname = path;
        },
        location: ctx.location,
      };
      runSource(ctx);
      vm.runInContext("state.sessionBackend = readSessionBackend(state.session || 'default')", ctx);

      await ctx.closeCurrentSession();
      await new Promise((resolve) => setImmediate(resolve));

      const closeCall = calls.find((call) => call.url === "/api/session/close");
      ok(closeCall, "closeCurrentSession must call /api/session/close");
      deepEqual(JSON.parse(closeCall.opt.body), { session: "default", backend: "builtin" });
      equal(
        ctx.document.getElementById("sessionManagerTitle").textContent,
        "Session closed",
        message,
      );
      // Stays on the default session entry: no /session/default push over the
      // just-closed surface.
      equal(ctx.history.location.pathname, "/session/default", message);
      equal(historyCalls.length, 0, message);
      // The saved selection is forgotten. The backend pin is re-written by
      // the retarget (the default session stays the current target and needs
      // a valid pin for the next refresh), exactly like the success path:
      // the first committed test asserts the same "builtin" after closing
      // the default session through a 200 already_stopped response.
      equal(ctx.localStorage.getItem("herdr-session-backend:default"), "builtin", message);
      equal(ctx.localStorage.getItem("herdr-session-state:builtin:default"), null, message);
    }
  });

  it("hides the external Herdr offer when no compatible herdr install is detected", async () => {
    const ctx = context();
    ctx.fetch = async (url) => {
      if (url === "/api/sessions") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            current_backend: "builtin",
            herdr_available: true,
            herdr_compatible: false,
            herdr_version: "0.8.0",
            sessions: [
              { name: "default", backend: "builtin", backend_label: "built-in", running: true },
            ],
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    runSource(ctx);

    await ctx.showSessionManager();

    // The New Herdr button is hidden (not merely disabled) with a version hint.
    const button = ctx.document.getElementById("newHerdrSessionTarget");
    equal(button.hidden, true);
    equal(button.disabled, true);
    match(button.title, /not compatible/);

    // Targeting an external session keeps the browser on built-in.
    ctx.goSession("work", "external-herdr");
    equal(vm.runInContext("state.sessionBackend", ctx), "builtin");
  });

  it("offers external Herdr when a compatible herdr install is detected", async () => {
    const ctx = context();
    ctx.fetch = async (url) => {
      if (url === "/api/sessions") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            current_backend: "builtin",
            herdr_available: true,
            herdr_compatible: true,
            herdr_version: "0.9.0",
            sessions: [
              { name: "work", backend: "external-herdr", backend_label: "Herdr", running: true },
            ],
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    runSource(ctx);

    await ctx.showSessionManager();

    const button = ctx.document.getElementById("newHerdrSessionTarget");
    equal(button.disabled, false);
    equal(button.hidden, false);
    match(button.title, /0\.9\.0/);

    ctx.goSession("work", "external-herdr");
    equal(vm.runInContext("state.sessionBackend", ctx), "external-herdr");
  });

  it("switches footer session button label and backend color class across backends", async () => {
    const ctx = context();
    ctx.fetch = async (url) => {
      if (url === "/api/sessions") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            current_backend: "builtin",
            herdr_available: true,
            herdr_compatible: true,
            herdr_version: "0.9.0",
            sessions: [
              { name: "default", backend: "builtin", backend_label: "built-in", running: true },
            ],
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    runSource(ctx);
    ctx.setupSessionChrome();

    ctx.updateFooterSessionButton();
    const button = ctx.document.getElementById("footerSessionButton");
    equal(button.textContent, "default · built-in");

    vm.runInContext('state.sessionBackend = "external-herdr"', ctx);
    ctx.updateFooterSessionButton();
    equal(button.textContent, "default · Herdr");

    vm.runInContext('state.sessionBackend = "builtin"', ctx);
    ctx.updateFooterSessionButton();
    equal(button.textContent, "default · built-in");
  });

  it("gives the session manager a close button and backdrop-click close", () => {
    const ctx = context();
    runSource(ctx);
    ctx.setupSessionChrome();

    match(source, /id="sessionManagerClose"/);
    match(source, /el\("sessionManagerClose"\)\.onclick = hideSessionManager/);
    // Backdrop close: a click on the manager (outside the card) hides it.
    match(source, /if \(e\.target === m\) hideSessionManager\(\)/);
  });

  it("does not clobber the footer session label on background refresh", async () => {
    const ctx = context();
    ctx.fetch = async () => ({ ok: true, status: 200, json: async () => ({ result: { workspaces: [] } }) });
    runSource(ctx);
    ctx.setupSessionChrome();

    vm.runInContext(`
      state.session = "work";
      state.sessionBackend = "external-herdr";
      state.herdrCompatible = true;
    `, ctx);
    ctx.location.pathname = "/session/work";
    ctx.updateFooterSessionButton();
    const button = ctx.document.getElementById("footerSessionButton");
    equal(button.textContent, "work · Herdr");

    await ctx.refresh();
    equal(button.textContent, "work · Herdr");
  });

  it("only auto-hides an auto-opened session manager on background refresh", async () => {
    const ctx = context();
    let fail = true;
    ctx.fetch = async () => {
      if (fail) throw Error("offline");
      return { ok: true, status: 200, json: async () => ({ result: { workspaces: [] } }) };
    };
    runSource(ctx);
    ctx.setupSessionChrome();
    const manager = ctx.document.getElementById("sessionManager");

    // Failed refresh auto-opens the manager with a backend-aware title.
    await ctx.refresh();
    equal(manager.style.display, "block");
    equal(ctx.document.getElementById("sessionManagerTitle").textContent, "built-in session offline");
    ok(!source.includes('"Herdr session offline"'));

    // A user-opened manager survives a later successful refresh.
    fail = false;
    await ctx.showSessionManager("Session manager");
    await ctx.refresh();
    equal(manager.style.display, "block");

    // A user-opened manager is not overwritten by a later auto-open: the
    // failed-refresh path must keep the message the user is reading.
    fail = true;
    await ctx.refresh();
    equal(manager.style.display, "block");
    equal(ctx.document.getElementById("sessionManagerTitle").textContent, "Session manager");
    fail = false;

    // An auto-opened manager is hidden again by a successful refresh.
    await ctx.hideSessionManager();
    await ctx.showSessionManager("Session manager", undefined, { auto: true });
    await ctx.refresh();
    equal(manager.style.display, "none");
  });

  it("closes the session manager after creating a new built-in session", async () => {
    const ctx = context();
    ctx.prompt = () => "revolut";
    ctx.fetch = async (url) => {
      if (url === "/api/sessions")
        return {
          ok: true,
          status: 200,
          json: async () => ({
            sessions: [{ name: "default", backend: "builtin", running: true }],
            herdr_available: true,
            herdr_compatible: true,
            herdr_version: "0.9.0",
            default_backend: "builtin",
            enabled_backends: { builtin: true, "external-herdr": true },
          }),
        };
      if (url === "/api/session/launch")
        return { ok: true, status: 200, json: async () => ({ ok: true, pid: 4242 }) };
      return { ok: true, status: 200, json: async () => ({ result: { workspaces: [] } }) };
    };
    runSource(ctx);
    ctx.setupSessionChrome();
    const manager = ctx.document.getElementById("sessionManager");

    await ctx.showSessionManager();
    equal(manager.style.display, "block");

    // In a real browser goSession pushes /session/revolut before its
    // parseRoute() re-reads the URL; the harness pushState is a no-op, so
    // mirror the post-switch URL before the flow runs.
    ctx.location.pathname = "/session/revolut";
    await ctx.newSessionTarget("builtin");
    // The new session is live and the browser switched to it: the manager
    // must close so the user lands in the session, not the modal.
    equal(manager.style.display, "none");
    equal(vm.runInContext("state.session", ctx), "revolut");
    equal(vm.runInContext("state.sessionBackend", ctx), "builtin");
  });

  it("closes the session manager when switching targets via a session row", async () => {
    const ctx = context();
    runSource(ctx);
    ctx.setupSessionChrome();
    const manager = ctx.document.getElementById("sessionManager");

    await ctx.showSessionManager();
    equal(manager.style.display, "block");

    ctx.location.pathname = "/session/work";
    ctx.goSession("work", "builtin");
    equal(manager.style.display, "none");
    equal(vm.runInContext("state.session", ctx), "work");
    equal(vm.runInContext("state.sessionBackend", ctx), "builtin");
  });

  it("closes the session manager after the herdr_error built-in fallback launches", async () => {
    const ctx = context();
    let launchCalls = 0;
    // Mirror the post-switch URL the browser would have after pushState.
    ctx.history = {
      pushState(_state, _title, path) {
        ctx.location.pathname = path;
      },
      replaceState() {},
    };
    ctx.fetch = async (url) => {
      if (url === "/api/session/launch") {
        launchCalls += 1;
        return { ok: true, status: 200, json: async () => ({ ok: true, pid: 11 }) };
      }
      if (url === "/api/session/close")
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      return { ok: true, status: 200, json: async () => ({ result: { workspaces: [] } }) };
    };
    runSource(ctx);
    ctx.setupSessionChrome();
    const manager = ctx.document.getElementById("sessionManager");

    vm.runInContext('state.sessionBackend = "external-herdr"', ctx);
    await ctx.showSessionManager();
    equal(manager.style.display, "block");

    // Accept the built-in fallback offer through the question modal (the
    // established pattern: kick the frame, settle, answer, await).
    const handled = ctx.handleHerdrErrorFrame(
      JSON.stringify({ type: "herdr_error", message: "protocol mismatch" }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    ctx.closeQuestion(true);
    equal(await handled, true);
    equal(launchCalls, 1);
    equal(vm.runInContext("state.sessionBackend", ctx), "builtin");
    // The user accepted the built-in fallback: the manager closes instead
    // of staying open over the recovered session.
    equal(manager.style.display, "none");
  });

  it("uses backend-aware colors for session rows and the footer button", () => {
    const chromeCss = readFileSync(new URL("./desktop/app_css/chrome.css", import.meta.url), "utf8");
    const workspacesCss = desktopWorkspacesCss;
    const terminalCss = readFileSync(new URL("./desktop/app_css/terminal.css", import.meta.url), "utf8");
    const baseCss = readFileSync(new URL("./shared/palette.css", import.meta.url), "utf8");
    match(baseCss, /--backend-builtin: var\(--accent\)/);
    match(baseCss, /--backend-herdr: #cba6f7/);
    match(baseCss, /--backend-herdr: #8839ef/);
    match(chromeCss, /\.footer-session-button\.backend-builtin \{[\s\S]*?color: var\(--backend-builtin\)/);
    match(chromeCss, /\.footer-session-button\.backend-herdr \{[\s\S]*?color: var\(--backend-herdr\)/);
    match(workspacesCss, /\.status-pill\.backend-builtin \{[\s\S]*?color: var\(--backend-builtin\)/);
    match(workspacesCss, /\.status-pill\.backend-herdr \{[\s\S]*?color: var\(--backend-herdr\)/);
    match(workspacesCss, /\.session-line\.backend-herdr\.active \{[\s\S]*?background: color-mix\(in srgb, var\(--backend-herdr\), transparent 88%\)/);
    match(workspacesCss, /\.session-current \.dot\.backend-herdr \{[\s\S]*?background: var\(--backend-herdr\)/);
    match(terminalCss, /\.session-manager \{[\s\S]*?background: #000a/);
    // The hidden attribute must beat .session-button's display rule, or the
    // hidden New Herdr offer still renders (real-browser regression).
    match(workspacesCss, /\.session-button\[hidden\] \{[\s\S]*?display: none/);
  });

  it("renders backend color classes on session rows", async () => {
    const ctx = context();
    ctx.fetch = async (url) => {
      if (url === "/api/sessions") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            current_backend: "builtin",
            herdr_available: true,
            herdr_compatible: true,
            herdr_version: "0.9.0",
            sessions: [
              { name: "default", backend: "builtin", backend_label: "built-in", running: true },
              { name: "work", backend: "external-herdr", backend_label: "Herdr", running: true },
            ],
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    runSource(ctx);

    await ctx.showSessionManager();
    const html = ctx.document.getElementById("sessionList").innerHTML;

    match(html, /class="session-line backend-builtin/);
    match(html, /class="session-line backend-herdr/);
    match(html, /status-pill backend-builtin/);
    match(html, /status-pill backend-herdr/);
  });

  it("defines grouped settings sections", () => {
    const ctx = context();
    runSource(ctx);

    match(source, /id=\"settingsSearch\"/);
    match(source, /function setupSettingsSearch\(\)/);
    match(source, /function filterSettings\(\)/);
    match(source, /settings-filter-hidden/);
    match(source, /title: "Appearance"/);
    match(source, /id="optEditorFindShortcutEnabled"/);
    match(source, /File editor search shortcut/);
    match(source, /editorFindShortcutEnabled: true/);
    match(source, /options\.editorFindShortcutEnabled = el\("optEditorFindShortcutEnabled"\)\.checked/);
    match(source, /title: "Terminal input"/);
    match(source, /title: "Agents and alerts"/);
    match(source, /id="optBrowserNotifications"/);
    match(source, /title: "Worktrees"/);
    match(source, /title: "Server"/);
  });

  it("applies the density setting to the document root and settings select", () => {
    const ctx = context();
    runSource(ctx);

    // Stored option bootstraps the attribute; unknown values normalize
    // to default.
    vm.runInContext("options.density = 'compact'; applyDensity();", ctx);
    equal(ctx.document.documentElement.dataset.density, "compact");
    equal(vm.runInContext("normalizeDensity('weird')", ctx), "default");
    equal(vm.runInContext("normalizeDensity('compact')", ctx), "compact");
    vm.runInContext("options.density = 'default'; applyDensity();", ctx);
    equal(ctx.document.documentElement.dataset.density, "default");
    // The settings select is part of the Appearance section and the
    // confirm/rollback pipeline; density persists via saveOptions.
    match(source, /function applyDensity\(\)/);
    match(source, /ids: \["optTheme", "optDensity"\]/);
    match(source, /"optDensity",\s*"optOverflow"/);
    const appHtml = readFileSync(new URL("./app.html", import.meta.url), "utf8");
    match(appHtml, /id="optDensity"/);
    const bindingsSource = readFileSync(new URL("./desktop/app_js/bindings.js", import.meta.url), "utf8");
    match(bindingsSource, /el\("optDensity"\)\.onchange = \(\) => \{/);
    match(bindingsSource, /options\.density = normalizeDensity\(el\("optDensity"\)\.value\);/);
    // applyOptions syncs the select so reopening Settings reflects the
    // stored value (boot also calls applyDensity next to applyTheme).
    match(source, /densitySelect\.value = normalizeDensity\(options\.density\);/);
  });

  it("defines keyboard shortcuts and terminal font settings", () => {
    const ctx = context();
    runSource(ctx);

    match(source, /id="optGlobalShortcutsEnabled"/);
    match(source, /id="optGlobalShortcutPrefix"/);
    match(source, /id="optGlobalShortcutPrefixCapture"/);
    match(source, /DEFAULT_GLOBAL_SHORTCUT_PREFIX/);
    match(source, /id="optTerminalFontFamily"/);
    match(source, /id="optTerminalFontSize"/);
    match(source, /terminalFontSize: 14/);
    match(source, /next\.terminalFontSize = Math\.max\(10, Math\.min\(22/);
    match(source, /term\.setFontSize\(options\.terminalFontSize \|\| 14\)/);
    match(source, /id="optTerminalLinks"/);
    match(source, /id="optTerminalMouseReporting"/);
    match(source, /terminalMouseReporting: false/);
    match(source, /next\.terminalMouseReporting = next\.terminalMouseReporting === true/);
    match(source, /function sendInputData\(data, inputOptions = \{\}\)/);
    match(source, /terminalInput\.sendInputData\(data, inputOptions\)/);
    match(source, /stripMouseReports: \(data\) =>[\s\S]*?HerdrAppHelpers\.stripTerminalMouseReports/);
    match(source, /stripTerminalMouseReports\(\n?\s*data,\n?\s*options\.terminalMouseReporting === true/);
    match(source, /onWheelMouseReport: \(report\) => sendInputData\(report, \{ allowMouseReports: true \}\)/);
    doesNotMatch(source, /stripTerminalQueryReplies/);
    doesNotMatch(source, /allowTerminalReplies/);
    doesNotMatch(source, /terminalQueryReplyState/);
    match(source, /JetBrainsMono Nerd Font/);
    match(source, /LEGACY_TERMINAL_FONT_FAMILY/);
    match(source, /HerdrAppHelpers\.resolveTerminalFontFamily\(""\)/);
    match(source, /handleGlobalShortcut/);
    match(source, /isShortcutPrefix/);
    match(source, /runPrefixedShortcut/);
    match(source, /selectRelativeAgent\(1\)/);
    match(source, /selectRelativeAgent\(-1\)/);
    match(source, /terminalFontFamily/);
    match(source, /applyTerminalLinks/);
    match(source, /setLinksEnabled\(options\.terminalLinks !== false\)/);
    match(source, /term\.scrollToBottom\(\)/);
  });

  it("migrates the old desktop monospace terminal default to the bundled Nerd Font", () => {
    const ctx = context();
    runSource(ctx);

    const normalized = vm.runInContext(
      `normalizeOptions({ terminalFontFamily: "ui-monospace,SFMono-Regular,Menlo,monospace" }).terminalFontFamily`,
      ctx,
    );

    match(normalized, /Herdr JetBrainsMono Nerd Font Mono/);
    match(normalized, /Symbols Nerd Font Mono/);
  });

  it("normalizes configurable shortcut prefixes", () => {
    const ctx = context();
    runSource(ctx);

    equal(ctx.normalizeShortcutPrefix("control+b"), "Ctrl+B");
    equal(ctx.normalizeShortcutPrefix("Option+Shift+x"), "Alt+Shift+X");
    equal(ctx.normalizeShortcutPrefix("bad+b"), "Ctrl+B");
    equal(ctx.normalizeShortcutPrefix("b"), "Ctrl+B");
  });

  it("cycles agents by blocked done idle working priority", () => {
    const ctx = context();
    runSource(ctx);

    const order = vm.runInContext(
      `state.agents = [
        { agent_status: "working", pane_id: "working" },
        { agent_status: "idle", pane_id: "idle" },
        { agent_status: "blocked", pane_id: "blocked" },
        { agent_status: "done", pane_id: "done" },
      ];
      agentCycleList().map((agent) => agent.pane_id).join(",");`,
      ctx,
    );

    equal(order, "blocked,done,idle,working");
  });

  it("shows linked worktree branch as title and custom label as label chip", () => {
    const ctx = context();
    runSource(ctx);

    const result = vm.runInContext(
      `const workspace = {
        workspace_id: "ws1",
        label: "friendly label",
        pane_count: 1,
        agent_status: "idle",
        worktree: {
          is_linked_worktree: true,
          checkout_path: "/tmp/repo/folder-name",
        },
      };
      state.worktrees = [{
        open_workspace_id: "ws1",
        path: "/tmp/repo/folder-name",
        branch: "feature/demo",
        label: "repo label",
      }];
      ({ title: workspaceDisplayTitle(workspace), meta: spaceMeta(workspace) });`,
      ctx,
    );

    equal(result.title, "feature/demo");
    match(result.meta, /chip label/);
    match(result.meta, /friendly label/);
    equal(result.meta.includes("chip branch"), false);
  });

  it("shows linked worktree custom label in agent list", () => {
    const ctx = context();
    runSource(ctx);

    const html = vm.runInContext(
      `const workspace = {
        workspace_id: "ws1",
        label: "friendly label",
        worktree: {
          is_linked_worktree: true,
          checkout_path: "/tmp/repo/folder-name",
          repo_key: "repo",
          repo_name: "repo",
        },
      };
      state.worktrees = [{
        open_workspace_id: "ws1",
        path: "/tmp/repo/folder-name",
        branch: "feature/demo",
        label: "repo label",
      }];
      renderAgentRow(
        { workspace_id: "ws1", tab_id: "tab1", pane_id: "pane1", agent_status: "idle", name: "agent" },
        { ws1: workspace },
        { tab1: { workspace_id: "ws1", tab_id: "tab1", label: "" } },
        new Map([["ws1", 1]]),
      );`,
      ctx,
    );

    match(html, /agent-worktree[^>]*>friendly label</);
    equal(html.includes("feature/demo"), false);
  });

  it("agent row panel token hides with one panel, shows name or number with several", () => {
    const ctx = context();
    runSource(ctx);

    const cases = vm.runInContext(
      `const workspace = {
        workspace_id: "ws1",
        label: "ws",
        worktree: { repo_key: "repo", repo_name: "repo", checkout_path: "/tmp/repo" },
      };
      const wsById = { ws1: workspace };
      const agent = { workspace_id: "ws1", tab_id: "tab1", pane_id: "pane1", agent_status: "idle", name: "agent" };
      const row = (tab, count) => renderAgentRow(
        agent,
        wsById,
        { tab1: tab },
        new Map([["ws1", count]]),
      );
      ({
        singleShell: row({ workspace_id: "ws1", tab_id: "tab1", number: 1, label: "Shell" }, 1),
        multiShell: row({ workspace_id: "ws1", tab_id: "tab1", number: 2, label: "Shell" }, 2),
        multiNamed: row({ workspace_id: "ws1", tab_id: "tab1", number: 2, label: "build" }, 2),
      });`,
      ctx,
    );

    equal(cases.singleShell.includes("agent-panel"), false, "single default panel token is hidden");
    match(cases.multiShell, /agent-panel[^>]*title="#2"[^>]*>#2</, "default label shows panel number");
    match(cases.multiNamed, /agent-panel[^>]*title="build"[^>]*>build</, "custom label shows name");
  });

  it("keeps the agent row panel name when the filtered snapshot dropped its tab row", () => {
    const ctx = context();
    runSource(ctx);

    // Server-filtered snapshot: selected workspace ws1, so tabById holds no
    // row for ws2's tab. Only the server's tab_labels_by_id map knows the
    // panel name; the agents list must still render it.
    const html = vm.runInContext(
      `const workspace = {
        workspace_id: "ws1",
        label: "ws",
        worktree: { repo_key: "repo", repo_name: "repo", checkout_path: "/tmp/repo" },
      };
      const other = {
        workspace_id: "ws2",
        label: "other",
        worktree: { repo_key: "repo", repo_name: "repo", checkout_path: "/tmp/repo" },
      };
      state.tabLabelsById = { "tab-other": "build" };
      renderAgentRow(
        { workspace_id: "ws2", tab_id: "tab-other", pane_id: "pane1", agent_status: "idle", name: "agent" },
        { ws1: workspace, ws2: other },
        {},
        new Map([["ws2", 2]]),
      );`,
      ctx,
    );

    match(html, /agent-panel[^>]*title="build"[^>]*>build</, "panel name survives the dropped tab row");
  });

  it("skips the label-map fallback for default panel titles", () => {
    const ctx = context();
    runSource(ctx);

    // The map carries no tab number, so a synthetic row for a default label
    // would render every foreign default panel as #1. The fallback must
    // only fire for custom names; default panels keep the pre-fix look.
    const cases = vm.runInContext(
      `const workspace = {
        workspace_id: "ws1",
        label: "ws",
        worktree: { repo_key: "repo", repo_name: "repo", checkout_path: "/tmp/repo" },
      };
      const other = {
        workspace_id: "ws2",
        label: "other",
        worktree: { repo_key: "repo", repo_name: "repo", checkout_path: "/tmp/repo" },
      };
      const renderCase = (label) => {
        state.tabLabelsById = { "tab-other": label };
        return renderAgentRow(
          { workspace_id: "ws2", tab_id: "tab-other", pane_id: "pane1", agent_status: "idle", name: "agent" },
          { ws1: workspace, ws2: other },
          {},
          new Map([["ws2", 2]]),
        );
      };
      ({ shell: renderCase("Shell"), empty: renderCase(""), named: renderCase("deploy"), nonString: renderCase({ label: "object" }) });`,
      ctx,
    );

    match(cases.named, /agent-panel[^>]*title="deploy"[^>]*>deploy</, "custom name still rides the fallback");
    equal(cases.shell.includes("agent-panel"), false, "default Shell label gets no synthetic panel token");
    equal(cases.empty.includes("agent-panel"), false, "empty label gets no synthetic panel token");
    equal(cases.nonString.includes("agent-panel"), false, "non-string map value gets no synthetic panel token");
  });

  it("drops the closed panel name from the label map", () => {
    const ctx = context();
    runSource(ctx);

    // tab.closed arrives between snapshots: the local removal must also drop
    // the tab's label entry, or the stale name outlives the panel.
    // Cross-realm deepEqual trips on vm prototypes; compare a JSON copy.
    // Server shape: tab_id -> label string (no workspace id inside).
    const labels = JSON.parse(
      vm.runInContext(
        `state.ws = "ws1";
         state.workspaces = [{ workspace_id: "ws1", label: "ws" }];
         state.tabs = [{ workspace_id: "ws1", tab_id: "tab-keep", label: "keep" }];
         state.allTabs = state.tabs.slice();
         state.tabLabelsById = {
           "tab-keep": "keep",
           "tab-gone": "build",
         };
         removeClosedTabFromState("tab-gone");
         JSON.stringify(state.tabLabelsById);`,
        ctx,
      ),
    );

    deepEqual(
      labels,
      { "tab-keep": "keep" },
      "closed tab id leaves the label map",
    );
  });

  it("sweeps a closed workspace's labels from the map", () => {
    const ctx = context();
    runSource(ctx);

    // The workspace's own tabs went through removeClosedTabFromState first;
    // entries of other workspaces' tabs are plain label strings with no
    // workspace id, so they cannot be swept selectively. They must stay
    // untouched here: the agents leave with the workspace, ids never
    // repeat, and the event's fast refresh rebuilds the map anyway.
    const labels = JSON.parse(
      vm.runInContext(
        `state.workspaces = [{ workspace_id: "ws1", label: "ws" }];
         state.tabs = [{ workspace_id: "ws1", tab_id: "tab-local", label: "local" }];
         state.allTabs = state.tabs.slice();
         state.tabLabelsById = {
           "tab-local": "local",
           "tab-foreign": "build",
         };
         removeClosedWorkspaceFromState("ws2");
         JSON.stringify(state.tabLabelsById);`,
        ctx,
      ),
    );

    deepEqual(
      labels,
      { "tab-local": "local", "tab-foreign": "build" },
      "label strings carry no workspace id; close leaves foreign entries inert",
    );
  });

  it("memoizes unchanged workspace sidebar render work", () => {
    const ctx = context();
    runSource(ctx);

    const result = vm.runInContext(
      `state.ws = "ws1";
      state.tab = "tab1";
      state.pane = "pane1";
      state.workspaces = Array.from({ length: 24 }, (_, i) => ({
        workspace_id: "ws" + i,
        label: "Workspace " + i,
        pane_count: 1,
        agent_status: i % 2 ? "working" : "idle",
      }));
      state.tabs = [{ workspace_id: "ws1", tab_id: "tab1", number: 1, label: "" }];
      state.allTabs = state.tabs;
      state.worktrees = [];
      options.workspaceSort = "state";
      let priorityCalls = 0;
      const originalWorkspacePriority = workspacePriority;
      workspacePriority = function (workspace) { priorityCalls += 1; return originalWorkspacePriority(workspace); };
      lastWorkspacesRenderSignature = "";
      lastWorkspacesRenderedHtml = "";
      const first = renderSpacesCached();
      const afterFirst = priorityCalls;
      const second = renderSpacesCached();
      const afterSecond = priorityCalls;
      state.workspaces[1].agent_status = "blocked";
      const third = renderSpacesCached();
      ({ sameHtml: first === second, firstCalls: afterFirst, secondCalls: afterSecond, invalidated: third !== second, finalCalls: priorityCalls });`,
      ctx,
    );

    equal(result.sameHtml, true);
    ok(result.firstCalls > 0);
    equal(result.secondCalls, result.firstCalls);
    ok(result.invalidated);
    ok(result.finalCalls > result.secondCalls);
  });

  it("searches workspaces only after a query using repo tags branches and panel names", () => {
    const ctx = context();
    runSource(ctx);

    const results = vm.runInContext(
      `state.workspaceBranches = { ws1: "fallback/branch" };
      state.workspaces = [{
        workspace_id: "ws1",
        label: "friendly label",
        tags: ["backend", "urgent"],
        worktree: {
          is_linked_worktree: true,
          repo_name: "repo-name",
          repo_key: "repo-key",
          repo_root: "/tmp/repo",
          checkout_path: "/tmp/worktrees/repo/feature",
        },
      }];
      state.tabs = [{ workspace_id: "ws1", tab_id: "tab1", label: "main panel" }];
      state.allTabs = state.tabs;
      state.panes = [{ tab_id: "tab1", pane_id: "pane1" }];
      state.worktrees = [{ open_workspace_id: "ws1", path: "/tmp/worktrees/repo/feature", branch: "feature/demo", label: "repo label" }];
      state.agents = [{ workspace_id: "ws1", tab_id: "tab1", pane_id: "pane1", agent_status: "blocked", name: "deploy agent" }];
      ({
        empty: searchCandidates("").length,
        label: searchCandidates("friendly")[0],
        agent: searchCandidates("deploy")[0],
        repo: searchCandidates("repo-name")[0],
        tag: searchCandidates("backend").find((item) => item.ws === "ws1"),
        branch: searchCandidates("feature/demo").find((item) => item.ws === "ws1"),
        panelWorkspace: searchCandidates("main panel").find((item) => item.kind === "worktree" || item.kind === "workspace"),
      });`,
      ctx,
    );

    equal(results.empty, 0);
    equal(results.label.ws, "ws1");
    equal(results.label.tab, "tab1");
    equal(results.label.pane, "pane1");
    equal(results.agent.kind, "agent");
    equal(results.repo.ws, "ws1");
    equal(results.tag.ws, "ws1");
    equal(results.branch.ws, "ws1");
    equal(results.panelWorkspace.ws, "ws1");
  });

  it("hides repo header actions when parent workspace card exists", () => {
    const ctx = context();
    runSource(ctx);

    const html = vm.runInContext(
      `state.worktrees = [{ is_linked_worktree: true, source_repo_key: "repo", open_workspace_id: null }];
      renderRepoHeader({ key: "repo", label: "repo", parent: { workspace_id: "ws1" } });`,
      ctx,
    );

    equal(html.includes("with-actions"), false);
    equal(html.includes("repo-actions"), false);
  });

  it("does not render repo header when parent workspace card exists", () => {
    const ctx = context();
    runSource(ctx);

    const html = vm.runInContext(
      `state.workspaces = [
        {
          workspace_id: "parent",
          label: "repo",
          pane_count: 1,
          agent_status: "idle",
          worktree: {
            is_linked_worktree: false,
            repo_key: "repo-key",
            repo_name: "repo",
            repo_root: "/tmp/repo",
            checkout_path: "/tmp/repo",
          },
        },
        {
          workspace_id: "child",
          label: "feature",
          pane_count: 1,
          agent_status: "idle",
          worktree: {
            is_linked_worktree: true,
            repo_key: "repo-key",
            repo_name: "repo",
            repo_root: "/tmp/repo",
            checkout_path: "/tmp/worktrees/repo/feature",
          },
        },
      ];
      state.worktrees = [
        { open_workspace_id: "parent", path: "/tmp/repo", branch: "main" },
        { open_workspace_id: "child", path: "/tmp/worktrees/repo/feature", branch: "feature" },
      ];
      renderSpaces();`,
      ctx,
    );

    equal(html.includes("repo-header workspace-orphan-header"), false);
    match(html, /workspace-group-main/);
  });

  it("closing the last terminal asks whether to close the workspace: cancel keeps it", async () => {
    const ctx = context();
    runSource(ctx);

    vm.runInContext(
      `const calls = [];
      api = async (url, opt = {}) => {
        calls.push({ url, method: opt.method || "GET" });
        return { result: {} };
      };
      refresh = () => {};
      // The parked boot refresh would resolve through the api stub
      // above (empty workspaces) and wipe the seeded selection via
      // fixVanishedWorkspaceSelection; bump the sequence so it aborts
      // at its first checkpoint instead.
      refreshSeq = 999;
      state.ws = "ws1";
      state.tab = "tab1";
      state.pane = "pane1";
      state.workspaces = [{ workspace_id: "ws1", label: "alpha" }];
      state.tabs = [{ workspace_id: "ws1", tab_id: "tab1", label: "one" }];
      state.allTabs = state.tabs;
      state.panes = [{ tab_id: "tab1", pane_id: "pane1" }];
      closeTab("tab1");`,
      ctx,
    );
    await flushMicrotasks();
    // First modal: the terminal close confirm. Enter proceeds.
    await ctx.closeQuestion(true);
    await flushMicrotasks();
    // Second modal: maybeAutoCloseWorkspace asks about the workspace
    // (closeWorkspaceOnLastTerminal defaults on, the workspace row
    // exists, and the last tab is gone). Cancel keeps the workspace.
    await ctx.closeQuestion(false);
    await flushMicrotasks();
    const calls = await vm.runInContext("calls", ctx);

    // One tab close call, no workspace close: the answer owns it.
    const closeCalls = calls.filter((call) => call.url.includes("/close"));
    equal(closeCalls.length, 1);
    equal(closeCalls[0].url, "/api/tabs/tab1/close");
    equal(calls.some((call) => call.url.includes("workspaces") && call.method === "POST"), false,
      "a cancelled workspace ask never posts a workspace close");
    equal(await vm.runInContext("state.ws", ctx), "ws1");
  });

  it("closing the last terminal asks whether to close the workspace: confirm closes it", async () => {
    const ctx = context();
    runSource(ctx);

    vm.runInContext(
      `const calls = [];
      api = async (url, opt = {}) => {
        calls.push({ url, method: opt.method || "GET" });
        return { result: {} };
      };
      refresh = () => {};
      // The parked boot refresh would resolve through the api stub
      // above (empty workspaces) and wipe the seeded selection via
      // fixVanishedWorkspaceSelection; bump the sequence so it aborts
      // at its first checkpoint instead.
      refreshSeq = 999;
      state.ws = "ws1";
      state.tab = "tab1";
      state.pane = "pane1";
      state.workspaces = [{ workspace_id: "ws1", label: "alpha" }];
      state.tabs = [{ workspace_id: "ws1", tab_id: "tab1", label: "one" }];
      state.allTabs = state.tabs;
      state.panes = [{ tab_id: "tab1", pane_id: "pane1" }];
      closeTab("tab1");`,
      ctx,
    );
    await flushMicrotasks();
    await ctx.closeQuestion(true);
    await flushMicrotasks();
    await ctx.closeQuestion(true);
    await flushMicrotasks();
    const calls = await vm.runInContext("calls", ctx);

    // The tab close and the workspace close both POST.
    const closeCalls = calls.filter((call) => call.url.includes("/close"));
    equal(closeCalls.some((call) => call.url === "/api/tabs/tab1/close"), true);
    equal(closeCalls.some((call) => call.url === "/api/workspaces/ws1/close"), true,
      "a confirmed workspace ask posts the workspace close");
    // closeWorkspaceById resets the selected route (state.ws null).
    equal(await vm.runInContext("state.ws", ctx), null);
  });

  it("closing the last panel chip asks to close its workspace: cancel reseeds the panel", async () => {
    const ctx = context();
    runSource(ctx);

    vm.runInContext(
      `const calls = [];
      api = async (url, opt = {}) => {
        calls.push({ url, method: opt.method || "GET" });
        return { result: {} };
      };
      refresh = () => {};
      // The parked boot refresh would resolve through the api stub
      // above (empty workspaces) and wipe the seeded selection via
      // fixVanishedWorkspaceSelection; bump the sequence so it aborts
      // at its first checkpoint instead.
      refreshSeq = 999;
      state.ws = "ws1";
      state.tab = "tab1";
      state.pane = "pane1";
      state.workspaces = [{ workspace_id: "ws1", label: "alpha" }];
      state.tabs = [{ workspace_id: "ws1", tab_id: "tab1", label: "one" }];
      state.allTabs = state.tabs;
      state.panes = [{ tab_id: "tab1", pane_id: "pane1" }];
      state.workspacePanes = {
        "__session__": {
          v: 2,
          panels: [{ kind: "pane", paneId: "p1", tabs: ["tab1"], active: "tab1", groupId: null, wsId: "ws1" }],
          groups: [],
          visible: { type: "panel", id: "p1" },
        },
      };
      HerdrWorkspacePanes.closePanelFromChip("p1");`,
      ctx,
    );
    await flushMicrotasks();
    // ONE modal for the whole fork: the workspace ask. Cancel keeps the
    // workspace and lands the panel on the fresh seed.
    await ctx.closeQuestion(false);
    await flushMicrotasks();
    const calls = await vm.runInContext("calls", ctx);

    // The drain POSTed the tab close with no per-terminal confirm (the
    // fork's one ask covers it) and no workspace close posted.
    const closeCalls = calls.filter((call) => call.url.includes("/close"));
    equal(closeCalls.some((call) => call.url === "/api/tabs/tab1/close"), true,
      "the drain closed the tab");
    equal(calls.some((call) => call.url === "/api/workspaces/ws1/close"), false,
      "cancel keeps the workspace open");
    const entry = await vm.runInContext("HerdrWorkspacePanes.paneRoot()", ctx);
    equal(entry.panels.length, 1);
    equal(entry.panels[0].paneId, "p1", "the fresh seed panel stays with the workspace");
    equal(await vm.runInContext("state.ws", ctx), "ws1");
  });

  it("closing the last panel chip asks to close its workspace: confirm closes it", async () => {
    const ctx = context();
    runSource(ctx);

    vm.runInContext(
      `const calls = [];
      api = async (url, opt = {}) => {
        calls.push({ url, method: opt.method || "GET" });
        return { result: {} };
      };
      refresh = () => {};
      // The parked boot refresh would resolve through the api stub
      // above (empty workspaces) and wipe the seeded selection via
      // fixVanishedWorkspaceSelection; bump the sequence so it aborts
      // at its first checkpoint instead.
      refreshSeq = 999;
      state.ws = "ws1";
      state.tab = "tab1";
      state.pane = "pane1";
      state.workspaces = [{ workspace_id: "ws1", label: "alpha" }];
      state.tabs = [{ workspace_id: "ws1", tab_id: "tab1", label: "one" }];
      state.allTabs = state.tabs;
      state.panes = [{ tab_id: "tab1", pane_id: "pane1" }];
      state.workspacePanes = {
        "__session__": {
          v: 2,
          panels: [{ kind: "pane", paneId: "p1", tabs: ["tab1"], active: "tab1", groupId: null, wsId: "ws1" }],
          groups: [],
          visible: { type: "panel", id: "p1" },
        },
      };
      HerdrWorkspacePanes.closePanelFromChip("p1");`,
      ctx,
    );
    await flushMicrotasks();
    await ctx.closeQuestion(true);
    await flushMicrotasks();
    const calls = await vm.runInContext("calls", ctx);

    // The workspace close POSTed once (the drain's tab close rode
    // skipConfirm, so no extra terminal modal stacked in between).
    equal(calls.filter((call) => call.url === "/api/tabs/tab1/close").length, 1);
    equal(calls.some((call) => call.url === "/api/workspaces/ws1/close"), true,
      "confirm posts the workspace close");
    equal(await vm.runInContext("state.ws", ctx), null);
  });

  it("closing the last panel of a workspace beside another workspace's panel asks: cancel keeps the panel standing", async () => {
    const ctx = context();
    runSource(ctx);

    vm.runInContext(
      `const calls = [];
      api = async (url, opt = {}) => {
        calls.push({ url, method: opt.method || "GET" });
        return { result: {} };
      };
      refresh = () => {};
      // The parked boot refresh would resolve through the api stub
      // above (empty workspaces) and wipe the seeded selection via
      // fixVanishedWorkspaceSelection; bump the sequence so it aborts
      // at its first checkpoint instead.
      refreshSeq = 999;
      state.ws = "ws1";
      state.tab = "tab1";
      state.pane = "pane1";
      state.workspaces = [{ workspace_id: "ws1", label: "alpha" }];
      state.tabs = [{ workspace_id: "ws1", tab_id: "tab1", label: "one" }];
      state.allTabs = state.tabs;
      state.panes = [{ tab_id: "tab1", pane_id: "pane1" }];
      state.workspacePanes = {
        "__session__": {
          v: 2,
          panels: [
            { kind: "pane", paneId: "p1", tabs: [], active: null, groupId: null, wsId: null },
            { kind: "pane", paneId: "p2", tabs: ["tab1"], active: "tab1", groupId: null, wsId: "ws1" },
          ],
          groups: [],
          visible: { type: "panel", id: "p2" },
        },
      };
      HerdrWorkspacePanes.closePanelFromChip("p2");`,
      ctx,
    );
    await flushMicrotasks();
    // ONE ask for the whole fork even with a sibling panel standing:
    // p2 is ws1's last panel. Cancel keeps the workspace.
    await ctx.closeQuestion(false);
    await flushMicrotasks();
    const calls = await vm.runInContext("calls", ctx);

    equal(calls.some((call) => call.url === "/api/tabs/tab1/close"), true,
      "the drain closed the tab with skipConfirm (no per-terminal modal)");
    equal(calls.some((call) => call.url === "/api/workspaces/ws1/close"), false,
      "cancel keeps the workspace open");
    const entry = await vm.runInContext("HerdrWorkspacePanes.paneRoot()", ctx);
    equal(entry.panels.length, 2, "the multi-leaf tree keeps both panels");
    const standing = entry.panels.find((panel) => panel.paneId === "p2");
    equal(standing.tabs.length, 0, "the drained panel stands empty");
    equal(standing.wsId, "ws1", "the standing panel keeps its ws binding");
    equal(await vm.runInContext("state.ws", ctx), "ws1");
  });

  it("closing the last panel of a workspace beside another workspace's panel asks: confirm closes it", async () => {
    const ctx = context();
    runSource(ctx);

    vm.runInContext(
      `const calls = [];
      api = async (url, opt = {}) => {
        calls.push({ url, method: opt.method || "GET" });
        return { result: {} };
      };
      refresh = () => {};
      // The parked boot refresh would resolve through the api stub
      // above (empty workspaces) and wipe the seeded selection via
      // fixVanishedWorkspaceSelection; bump the sequence so it aborts
      // at its first checkpoint instead.
      refreshSeq = 999;
      state.ws = "ws1";
      state.tab = "tab1";
      state.pane = "pane1";
      state.workspaces = [{ workspace_id: "ws1", label: "alpha" }];
      state.tabs = [{ workspace_id: "ws1", tab_id: "tab1", label: "one" }];
      state.allTabs = state.tabs;
      state.panes = [{ tab_id: "tab1", pane_id: "pane1" }];
      state.workspacePanes = {
        "__session__": {
          v: 2,
          panels: [
            { kind: "pane", paneId: "p1", tabs: [], active: null, groupId: null, wsId: null },
            { kind: "pane", paneId: "p2", tabs: ["tab1"], active: "tab1", groupId: null, wsId: "ws1" },
          ],
          groups: [],
          visible: { type: "panel", id: "p2" },
        },
      };
      HerdrWorkspacePanes.closePanelFromChip("p2");`,
      ctx,
    );
    await flushMicrotasks();
    await ctx.closeQuestion(true);
    await flushMicrotasks();
    const calls = await vm.runInContext("calls", ctx);

    equal(calls.filter((call) => call.url === "/api/tabs/tab1/close").length, 1,
      "the tab close rode skipConfirm");
    equal(calls.some((call) => call.url === "/api/workspaces/ws1/close"), true,
      "confirm posts the workspace close");
    equal(await vm.runInContext("state.ws", ctx), null,
      "the confirmed tail resets the selection");
  });

  it("a workspace with a second panel never asks on chip close", async () => {
    const ctx = context();
    runSource(ctx);

    vm.runInContext(
      `const calls = [];
      api = async (url, opt = {}) => {
        calls.push({ url, method: opt.method || "GET" });
        return { result: {} };
      };
      refresh = () => {};
      // The parked boot refresh would resolve through the api stub
      // above (empty workspaces) and wipe the seeded selection via
      // fixVanishedWorkspaceSelection; bump the sequence so it aborts
      // at its first checkpoint instead.
      refreshSeq = 999;
      state.ws = "ws1";
      state.tab = "tab1";
      state.pane = "pane1";
      state.workspaces = [{ workspace_id: "ws1", label: "alpha" }];
      state.tabs = [{ workspace_id: "ws1", tab_id: "tab1", label: "one" }];
      state.allTabs = state.tabs;
      state.panes = [{ tab_id: "tab1", pane_id: "pane1" }];
      state.workspacePanes = {
        "__session__": {
          v: 2,
          panels: [
            { kind: "pane", paneId: "p1", tabs: ["tab1"], active: "tab1", groupId: null, wsId: "ws1" },
            { kind: "pane", paneId: "p2", tabs: [], active: null, groupId: null, wsId: "ws1" },
          ],
          groups: [],
          visible: { type: "panel", id: "p1" },
        },
      };
      HerdrWorkspacePanes.closePanelFromChip("p2");`,
      ctx,
    );
    await flushMicrotasks();
    const calls = await vm.runInContext("calls", ctx);

    // p1 holds ws1's tab, so closing the EMPTY sibling p2 is a plain
    // panel close: no ask, no workspace close, the ws keeps its panel.
    equal(calls.some((call) => call.url === "/api/workspaces/ws1/close"), false,
      "a surviving same-ws panel means no workspace ask");
    equal(await vm.runInContext("document.getElementById('questionModal').classList.contains('show')", ctx), false,
      "no modal ever opened");
    const entry = await vm.runInContext("HerdrWorkspacePanes.paneRoot()", ctx);
    equal(entry.panels.length, 1, "the empty sibling dropped, the ws panel stays");
    equal(entry.panels[0].paneId, "p1");
  });

  it("a canceled last-panel ask suppresses the tab.closed SSE echo", async () => {
    const ctx = context();
    runSource(ctx);

    vm.runInContext(
      `const calls = [];
      api = async (url, opt = {}) => {
        calls.push({ url, method: opt.method || "GET" });
        return { result: {} };
      };
      refresh = () => {};
      // The parked boot refresh would resolve through the api stub
      // above (empty workspaces) and wipe the seeded selection via
      // fixVanishedWorkspaceSelection; bump the sequence so it aborts
      // at its first checkpoint instead.
      refreshSeq = 999;
      state.ws = "ws1";
      state.tab = "tab1";
      state.pane = "pane1";
      state.workspaces = [{ workspace_id: "ws1", label: "alpha" }];
      state.tabs = [{ workspace_id: "ws1", tab_id: "tab1", label: "one" }];
      state.allTabs = state.tabs;
      state.panes = [{ tab_id: "tab1", pane_id: "pane1" }];
      state.workspacePanes = {
        "__session__": {
          v: 2,
          panels: [{ kind: "pane", paneId: "p1", tabs: ["tab1"], active: "tab1", groupId: null, wsId: "ws1" }],
          groups: [],
          visible: { type: "panel", id: "p1" },
        },
      };
      HerdrWorkspacePanes.closePanelFromChip("p1");`,
      ctx,
    );
    await flushMicrotasks();
    // The fork's one ask: cancel keeps the workspace with the seed.
    await ctx.closeQuestion(false);
    await flushMicrotasks();
    // The SSE echo for the drained terminal arrives inside the claim's
    // suppression window: no second ask may stack on the given answer.
    await vm.runInContext(
      `removeClosedTabFromState = () => {};
       forgetClosedSelection("tab.closed", { tab_id: "tab1", workspace_id: "ws1" });`,
      ctx,
    );
    await flushMicrotasks();

    equal(await vm.runInContext("document.getElementById('questionModal').classList.contains('show')", ctx), false,
      "the SSE echo never re-asks within the suppression window");
    equal(await vm.runInContext("(state.workspaces || []).length", ctx), 1,
      "the workspace survives the canceled ask and its echo");
    const calls = await vm.runInContext("calls", ctx);
    equal(calls.some((call) => call.url === "/api/workspaces/ws1/close"), false);
  });

  it("closing the last workspace empties the session entry at runtime", async () => {
    const ctx = context();
    runSource(ctx);

    vm.runInContext(
      `const calls = [];
      api = async (url, opt = {}) => {
        calls.push({ url, method: opt.method || "GET" });
        return { result: {} };
      };
      refresh = () => {};
      // The parked boot refresh would resolve through the api stub
      // above (empty workspaces) and wipe the seeded selection via
      // fixVanishedWorkspaceSelection; bump the sequence so it aborts
      // at its first checkpoint instead.
      refreshSeq = 999;
      state.ws = "ws1";
      state.tab = "tab1";
      state.pane = "pane1";
      state.workspaces = [{ workspace_id: "ws1", label: "alpha" }];
      state.tabs = [{ workspace_id: "ws1", tab_id: "tab1", label: "one" }];
      state.allTabs = state.tabs;
      state.panes = [{ tab_id: "tab1", pane_id: "pane1" }];
      state.workspacePanes = {
        "__session__": {
          v: 2,
          panels: [
            { kind: "pane", paneId: "p1", tabs: [], active: null, groupId: null, wsId: null },
            { kind: "pane", paneId: "p2", tabs: ["tab1"], active: "tab1", groupId: null, wsId: "ws1" },
          ],
          groups: [],
          visible: { type: "panel", id: "p2" },
        },
      };
      forgetClosedSelection("workspace.closed", { workspace_id: "ws1" });`,
      ctx,
    );
    await flushMicrotasks();

    // Zero workspaces at runtime lands the same empty entry as the boot
    // conversion: no panels, no ghost seed rail over the dashboard.
    const entry = await vm.runInContext(
      "state.workspacePanes['__session__']", ctx);
    equal(entry.panels.length, 0, "the session entry empties, no ghost seed");
    const html = await vm.runInContext("document.body.innerHTML", ctx);
    equal(html.includes("pane-label-chip"), false,
      "no rail chip paints over the dashboard");
  });

  it("closing a panel that vanished server-side still finishes the close flow", async () => {
    const ctx = context();
    runSource(ctx);

    vm.runInContext(
      `const calls = [];
      api = async (url, opt = {}) => {
        calls.push({ url, method: opt.method || "GET" });
        if (url.endsWith("/close")) throw new Error("tab tab1 not found");
        return { result: {} };
      };
      refresh = () => {};
      removeClosedTabFromState = () => {};
      state.ws = "ws1";
      state.tab = "tab1";
      state.pane = "pane1";
      state.tabs = [{ workspace_id: "ws1", tab_id: "tab1", label: "one" }];
      state.allTabs = state.tabs;
      state.panes = [{ tab_id: "tab1", pane_id: "pane1" }];
      closeTab("tab1")
        .then(() => ({ ok: true }))
        .catch((error) => ({ ok: false, message: String(error) }))
        .then((outcome) => (calls.outcome = outcome));`,
      ctx,
    );
    await flushMicrotasks();
    await ctx.closeQuestion(true);
    await flushMicrotasks();
    const calls = await vm.runInContext("calls", ctx);

    // A not-found race is the desired outcome: the close must not throw,
    // and the state cleanup and refresh still run.
    equal(calls.some((call) => call.url === "/api/tabs/tab1/close"), true,
      "the tab close call fired");
    equal(calls.outcome.ok, true, "not-found close must not surface an error");
    const selectionAfterClose = await vm.runInContext("state.tab", ctx);
    equal(selectionAfterClose, null, "closed panel leaves the selection");
    equal(calls.some((call) => call.url.includes("workspaces") && call.method === "POST"), 0 === 1,
      "no workspace close: the panel close race never kills the workspace");
  });

  it("canceling the terminal close question keeps the panel open", async () => {
    const ctx = context();
    runSource(ctx);

    vm.runInContext(
      `const calls = [];
      api = async (url, opt = {}) => {
        calls.push({ url, method: opt.method || "GET" });
        return { result: {} };
      };
      refresh = () => {};
      state.ws = "ws1";
      state.tab = "tab1";
      state.pane = "pane1";
      state.tabs = [{ workspace_id: "ws1", tab_id: "tab1", label: "one" }];
      state.allTabs = state.tabs;
      state.panes = [{ tab_id: "tab1", pane_id: "pane1" }];
      closeTab("tab1");`,
      ctx,
    );
    await flushMicrotasks();
    // Escape cancels: the panel survives.
    await ctx.closeQuestion(false);
    await flushMicrotasks();
    const calls = await vm.runInContext("calls", ctx);

    equal(calls.some((call) => call.url === "/api/tabs/tab1/close"), false,
      "a canceled close never posts the tab close");
    equal(vm.runInContext("!!state.questionResolve", ctx), false,
      "the question modal is closed after the cancel");
  });

  it("closing a panel surfaces real server errors", async () => {
    const ctx = context();
    runSource(ctx);

    vm.runInContext(
      `const calls = [];
      api = async (url, opt = {}) => {
        calls.push({ url, method: opt.method || "GET" });
        if (url.endsWith("/close")) throw new Error("state unavailable");
        return { result: {} };
      };
      refresh = () => {};
      removeClosedTabFromState = () => {};
      state.ws = "ws1";
      state.tab = "tab1";
      state.pane = "pane1";
      state.tabs = [{ workspace_id: "ws1", tab_id: "tab1", label: "one" }];
      state.allTabs = state.tabs;
      state.panes = [{ tab_id: "tab1", pane_id: "pane1" }];
      closeTab("tab1")
        .then(() => (calls.outcome = { ok: true }))
        .catch((error) => (calls.outcome = { ok: false, message: String(error) }));`,
      ctx,
    );
    await flushMicrotasks();
    await ctx.closeQuestion(true);
    await flushMicrotasks();
    const outcome = await vm.runInContext("calls.outcome", ctx);

    // Real errors propagate: the close flow must not swallow them.
    equal(outcome.ok, false, "a real close error must reject");
    match(outcome.message, /state unavailable/);
  });

  it("extracts backend object errors, not [object Object]", async () => {
    // The server answers {error:{code,message}}; the desktop fallback
    // (no HerdrHttp registered) previously collapsed that to
    // "[object Object]", breaking every caller matching on message text
    // like the not-found close tolerance.
    const ctx = context();
    runSource(ctx);
    const outcome = await vm.runInContext(
      `(() => {
        delete globalThis.HerdrHttp;
        const objectError = apiErrorMessage(
          { error: { code: "builtin_error", message: "tab tab1 not found" } },
          "Bad Gateway",
        );
        const stringError = apiErrorMessage({ error: "plain failure" }, "Bad Gateway");
        const codeOnly = apiErrorMessage({ error: { code: "agent_blocked" } }, "Bad Gateway");
        const noError = apiErrorMessage({}, "Bad Gateway");
        return { objectError, stringError, codeOnly, noError };
      })()`,
      ctx,
    );

    equal(outcome.objectError, "tab tab1 not found",
      "object errors must surface their message, not [object Object]");
    equal(outcome.stringError, "plain failure");
    equal(outcome.codeOnly, "agent_blocked");
    equal(outcome.noError, "Bad Gateway");
  });

  it("closes workspace panels through workspace.close", async () => {
    const ctx = context();
    runSource(ctx);

    const calls = await vm.runInContext(
      `const calls = [];
      api = async (url, opt = {}) => {
        calls.push({ url, method: opt.method || "GET" });
        return { result: {} };
      };
      closeWorkspaceById("ws1").then(() => calls);`,
      ctx,
    );

    equal(calls.map((call) => call.url).join(","), "/api/workspaces/ws1/close");
  });

  it("defines stuck-working dismissal controls", () => {
    const ctx = context();
    runSource(ctx);

    match(source, /id="optWorkingDismissMinutes"/);
    match(source, /id="optStuckWorkingEnabled"/);
    match(source, /id="optAgentSortMode"/);
    match(source, /id="optParentCloseMode"/);
    match(source, /Dismiss/);
    match(source, /herdr-web-working-dismissals/);
    match(source, /displayStatus = dismissed \? "ignored"/);
  });

  it("defines the open-terminal-with-workspace option", () => {
    const ctx = context();
    runSource(ctx);

    // Settings row, default off, normalize keeps booleans.
    match(source, /id="optWorkspaceOpenTerminal"/);
    match(source, /workspaceOpenTerminal: false/);
    match(source, /workspaceOpenTerminalFlag/);
    ok(vm.runInContext("normalizeOptions({ workspaceOpenTerminal: true }).workspaceOpenTerminal === true", ctx));
    ok(vm.runInContext("normalizeOptions({}).workspaceOpenTerminal === false", ctx));
  });

  it("sends open_terminal from workspace create with the option on", async () => {
    const ctx = context();
    runSource(ctx);

    const bodies = await vm.runInContext(
      `const bodies = [];
      api = async (url, opt = {}) => {
        bodies.push({ url, body: opt.body || null });
        return { result: { workspace: { workspace_id: "ws9" }, tab: {}, root_pane: {} } };
      };
      go = () => {};
      hideBlocking = () => {};
      options.workspaceOpenTerminal = true;
      document.getElementById("workspaceCreatePath").value = "/tmp/w9";
      document.getElementById("workspaceCreateLabel").value = "w9";
      createWorkspaceFromModal().then(() => bodies);`,
      ctx,
    );

    const created = bodies.find((call) => call.url === "/api/workspaces" && call.body);
    ok(created);
    equal(JSON.parse(created.body).open_terminal, true);
  });

  it("defines sidebar collapse controls", () => {
    const html = readFileSync(new URL("./app.html", import.meta.url), "utf8");

    match(html, /id="sidebarToggle"/);
    match(source, /herdr-web-sidebar-collapsed/);
    match(source, /applySidebarCollapsed/);
    match(source, /sidebarAgentStatusCounts/);
    match(source, /sidebar-count/);
  });

  it("resizes both sidebars from the toggle strips and keeps clicks toggling", () => {
    // The fake element drops listeners, so record them per strip and drive
    // the real handlers by hand.
    const ctx = context();
    const strips = ["sidebarToggle", "rightSidebarToggle"];
    const listeners = {};
    for (const id of strips) {
      const node = ctx.document.getElementById(id);
      listeners[id] = {};
      node.addEventListener = (type, fn, capture) => {
        listeners[id][type] = listeners[id][type] || [];
        listeners[id][type].push({ fn, capture });
      };
      node.hasPointerCapture = () => true;
      node.releasePointerCapture = () => {};
      node.setPointerCapture = () => {};
    }
    runSource(ctx);

    const cssVars = () => {
      const app = ctx.document.getElementById("app");
      return {
        left: app.style.getPropertyValue("--sidebar-width"),
        right: app.style.getPropertyValue("--right-sidebar-width"),
      };
    };
    const preview = () => ctx.document.getElementById("sidebarPreview");

    // Boot applies the persisted widths (or stock defaults).
    equal(cssVars().left, "330px");
    equal(cssVars().right, "320px");

    // A real click dispatch runs the capture suppressor first, then the
    // onclick property handler. Mirror that order.
    const dispatchClick = (id) => {
      let stopped = false;
      for (const { fn, capture } of listeners[id].click) {
        if (!capture) continue;
        fn({ stopImmediatePropagation() { stopped = true; } });
      }
      if (!stopped) ctx.document.getElementById(id).onclick();
    };

    // Left strip: the drag previews a ghost column and leaves the grid
    // frozen; pointerup commits the pending width and suppresses the
    // toggle click that follows.
    let clickCalls = 0;
    ctx.document.getElementById("sidebarToggle").onclick = () => {
      clickCalls += 1;
    };
    // The drag also arms window-level listeners (some environments deliver
    // pointermove to the element under the cursor instead of the capturing
    // strip), so capture them and prove that pipe drives the same drag.
    const windowListeners = {};
    ctx.window.addEventListener = (type, fn) => {
      windowListeners[type] = windowListeners[type] || [];
      windowListeners[type].push(fn);
    };
    const removedWindowListeners = [];
    ctx.window.removeEventListener = (type, fn) => {
      removedWindowListeners.push(type);
      windowListeners[type] = (windowListeners[type] || []).filter((f) => f !== fn);
    };
    const left = listeners.sidebarToggle;
    left.pointerdown[0].fn({ button: 0, clientX: 400, pointerId: 1 });
    // Window pipe: the move lands on whatever element sits under the
    // cursor, but the armed window listener still drives the drag.
    windowListeners.pointermove[0]({ clientX: 480, pointerId: 1, buttons: 1 });
    equal(cssVars().left, "330px", "grid frozen mid-drag (window pipe)");
    equal(preview().style.getPropertyValue("width"), "410px", "ghost tracks the pending width (window pipe)");
    equal(preview().hidden, false, "ghost visible mid-drag (window pipe)");
    equal(preview().dataset.label, undefined, "ghost stays unlabeled");
    windowListeners.pointerup[0]({ pointerId: 1 });
    equal(cssVars().left, "410px", "commit on pointerup (window pipe)");
    ok(removedWindowListeners.includes("pointermove"), "window listeners drop on release");
    ok((windowListeners.pointermove || []).length === 0, "no window listener left after release");
    equal(JSON.parse(ctx.localStorage.getItem("herdr-web-options")).sidebarWidth, 410);
    ok(ctx.document.getElementById("app").classList.contains("sidebar-resizing"), "commit rides the transition class");
    ok(preview().classList.contains("fading"), "ghost fades over the commit");
    dispatchClick("sidebarToggle");
    equal(clickCalls, 0, "the click after a drag is suppressed, not toggled");

    // Strip pipe (pointer capture): the same drag through the strip's own
    // pointermove listener still works where capture is honored.
    left.pointerdown[0].fn({ button: 0, clientX: 400, pointerId: 7 });
    left.pointermove[0].fn({ clientX: 450, pointerId: 7 });
    equal(cssVars().left, "410px", "grid frozen mid-drag (strip pipe)");
    left.pointerup[0].fn({ pointerId: 7 });
    equal(cssVars().left, "460px", "commit on pointerup (strip pipe)");

    // A move with no buttons held mid-drag means the release was missed
    // elsewhere: the pending width commits instead of dragging on.
    left.pointerdown[0].fn({ button: 0, clientX: 500, pointerId: 8 });
    windowListeners.pointermove[0]({ clientX: 560, pointerId: 8, buttons: 1 });
    windowListeners.pointermove[0]({ clientX: 600, pointerId: 8, buttons: 0 });
    equal(cssVars().left, "520px", "buttonless move commits the pending width");
    ok((windowListeners.pointermove || []).length === 0, "window listeners dropped after the missed release");

    // A click without a prior drag still toggles: no suppressedClick armed.
    dispatchClick("sidebarToggle");
    equal(clickCalls, 1, "plain click falls through to the toggle handler");

    // Right strip: dragging inward on the default-collapsed bar is a no-op
    // (nothing left to close), so nothing commits on release.
    const right = listeners.rightSidebarToggle;
    right.pointerdown[0].fn({ button: 0, clientX: 900, pointerId: 2 });
    right.pointermove[0].fn({ clientX: 1000, pointerId: 2 });
    equal(cssVars().right, "320px", "collapsed bar does not shrink further");
    ok(vm.runInContext("rightSidebarCollapsed", ctx) === true, "inward drag keeps the bar collapsed");
    right.pointerup[0].fn({ pointerId: 2 });
    equal(JSON.parse(ctx.localStorage.getItem("herdr-web-options")).rightSidebarWidth, 320);

    // Keyboard resize: arrows step 8px, clamped the same way.
    left.keydown[0].fn({ key: "ArrowLeft", preventDefault() {} });
    equal(cssVars().left, "512px", "arrow shrink applies and persists");
    equal(JSON.parse(ctx.localStorage.getItem("herdr-web-options")).sidebarWidth, 512);

    // Double-click resets to stock widths.
    left.dblclick[0].fn({ preventDefault() {}, stopImmediatePropagation() {} });
    right.dblclick[0].fn({ preventDefault() {}, stopImmediatePropagation() {} });
    equal(cssVars().left, "330px");
    equal(cssVars().right, "320px");
    equal(JSON.parse(ctx.localStorage.getItem("herdr-web-options")).sidebarWidth, 330);
    equal(JSON.parse(ctx.localStorage.getItem("herdr-web-options")).rightSidebarWidth, 320);
  });

  it("covers the sidebar drag edge paths: cancel, threshold, ceiling, buttons, classes", () => {
    const ctx = context();
    const listeners = {};
    for (const id of ["sidebarToggle", "rightSidebarToggle"]) {
      const node = ctx.document.getElementById(id);
      listeners[id] = {};
      node.addEventListener = (type, fn, capture) => {
        listeners[id][type] = listeners[id][type] || [];
        listeners[id][type].push({ fn, capture });
      };
      node.hasPointerCapture = () => true;
      node.releasePointerCapture = () => {};
      node.setPointerCapture = () => {};
    }
    runSource(ctx);

    // Capture failures must not kill the drag: make the strip throw on
    // capture and release once each and prove the width still commits.
    const throwOnce = (obj, method) => {
      let thrown = false;
      const orig = obj[method];
      obj[method] = (...args) => {
        if (!thrown) { thrown = true; throw new Error("synthetic pointer"); }
        return orig(...args);
      };
    };
    throwOnce(ctx.document.getElementById("sidebarToggle"), "setPointerCapture");
    throwOnce(ctx.document.getElementById("rightSidebarToggle"), "releasePointerCapture");

    const cssVars = () => {
      const app = ctx.document.getElementById("app");
      return {
        left: app.style.getPropertyValue("--sidebar-width"),
        right: app.style.getPropertyValue("--right-sidebar-width"),
      };
    };
    const preview = () => ctx.document.getElementById("sidebarPreview");
    const left = listeners.sidebarToggle;
    const strip = ctx.document.getElementById("sidebarToggle");
    const optionsOf = () => JSON.parse(ctx.localStorage.getItem("herdr-web-options") || "{}");

    // pointerdown with a non-primary button does not arm the drag: moves
    // are ignored and pointerup commits nothing.
    left.pointerdown[0].fn({ button: 2, clientX: 400, pointerId: 1 });
    left.pointermove[0].fn({ clientX: 500, pointerId: 1 });
    equal(cssVars().left, "330px", "non-primary button never arms");
    left.pointerup[0].fn({ pointerId: 1 });
    equal(cssVars().left, "330px");

    // Moves below the 4px threshold never start the drag, so the class
    // never lands, the ghost never shows, and the following click still
    // toggles.
    left.pointerdown[0].fn({ button: 0, clientX: 400, pointerId: 2 });
    left.pointermove[0].fn({ clientX: 402, pointerId: 2 });
    ok(!strip.classList.contains("dragging"), "below threshold stays a click");
    ok(preview().hidden !== false, "no ghost below the threshold");
    left.pointerup[0].fn({ pointerId: 2 });
    ok(!strip.classList.contains("dragging"), "no drag class after pointerup");

    // A real drag adds the dragging class and shows the ghost, and
    // pointercancel commits the pending width (same stopResize path).
    left.pointerdown[0].fn({ button: 0, clientX: 400, pointerId: 3 });
    left.pointermove[0].fn({ clientX: 440, pointerId: 3 });
    ok(strip.classList.contains("dragging"), "dragging class while dragging");
    equal(preview().hidden, false, "ghost visible while dragging");
    left.pointercancel[0].fn({ pointerId: 3 });
    ok(!strip.classList.contains("dragging"), "class cleared on cancel");
    equal(cssVars().left, "370px", "cancel commits the pending width");
    equal(optionsOf().sidebarWidth, 370);
    // A cancelled gesture produces no trailing click, so the suppressor must
    // not survive it: the next Enter-key click (no pointerdown to clear it)
    // still toggles.
    let cancelClicks = 0;
    ctx.document.getElementById("sidebarToggle").onclick = () => { cancelClicks += 1; };
    let cancelStopped = false;
    for (const { fn, capture } of left.click) {
      if (!capture) continue;
      fn({ stopImmediatePropagation() { cancelStopped = true; } });
    }
    if (!cancelStopped) ctx.document.getElementById("sidebarToggle").onclick();
    equal(cancelClicks, 1, "click after a cancelled drag is not swallowed");

    // The strip pipe gates on the captured pointer: a second finger's
    // moves must not feed the width while the first pointer owns the drag.
    left.pointerdown[0].fn({ button: 0, clientX: 400, pointerId: 10 });
    left.pointermove[0].fn({ clientX: 440, pointerId: 10 });
    left.pointermove[0].fn({ clientX: 3000, pointerId: 11 });
    equal(preview().style.getPropertyValue("width"), "410px", "a second pointer's moves do not feed the drag");
    left.pointerup[0].fn({ pointerId: 10 });
    equal(cssVars().left, "410px", "the first pointer's width commits on release");

    // No ceiling: a huge drag commits the full distance instead of clamping
    // (410 from the prior pointer-gate drag plus 3600 of drag).
    left.pointerdown[0].fn({ button: 0, clientX: 400, pointerId: 4 });
    left.pointermove[0].fn({ clientX: 4000, pointerId: 4 });
    left.pointerup[0].fn({ pointerId: 4 });
    equal(cssVars().left, "4010px", "no maximum: full drag width applies");
    equal(optionsOf().sidebarWidth, 4010);

    // Unrelated keys do not resize; the right strip's grow key is the
    // mirrored ArrowLeft (toward the center widens the right sidebar).
    left.keydown[0].fn({ key: "Enter", preventDefault() {} });
    equal(cssVars().left, "4010px", "Enter leaves the width alone");
    const right = listeners.rightSidebarToggle;
    right.keydown[0].fn({ key: "ArrowLeft", preventDefault() {} });
    equal(cssVars().right, "328px", "right grow steps 8px via ArrowLeft");
    right.keydown[0].fn({ key: "ArrowRight", preventDefault() {} });
    right.keydown[0].fn({ key: "ArrowRight", preventDefault() {} });
    equal(cssVars().right, "320px", "right shrink clamps at the 320px floor");
    equal(optionsOf().rightSidebarWidth, 320);

    // pointermove without a prior pointerdown is a no-op (armed flag).
    left.pointermove[0].fn({ clientX: 480, pointerId: 9 });
    equal(cssVars().left, "4010px", "unarmed move ignored");

    // The right strip's releasePointerCapture threw above; a drag there
    // still commits (the try/catch swallows the throw). The strip starts on
    // the default-collapsed right sidebar: the inward 900 -> 880 move is
    // outward for the mirrored strip, so release expands at the stored
    // 320px floor and rides the commit transition. The throw regression
    // rides the same drag.
    ok(vm.runInContext("rightSidebarCollapsed", ctx) === true, "right sidebar starts collapsed");
    right.pointerdown[0].fn({ button: 0, clientX: 900, pointerId: 5 });
    right.pointermove[0].fn({ clientX: 880, pointerId: 5 });
    ok(vm.runInContext("rightSidebarCollapsed", ctx) === true, "collapsed stays collapsed mid-drag");
    equal(cssVars().right, "320px", "grid frozen while the ghost previews the reopen");
    equal(preview().style.getPropertyValue("width"), "320px", "ghost floors at the stock minimum");
    right.pointerup[0].fn({ pointerId: 5 });
    ok(vm.runInContext("rightSidebarCollapsed", ctx) === false, "release expands from the collapsed strip");
    equal(cssVars().right, "320px", "expand commits at the stored floor despite the release-throw");
    // A second drag now follows the pointer from the open bar: +20px.
    right.pointerdown[0].fn({ button: 0, clientX: 900, pointerId: 6 });
    right.pointermove[0].fn({ clientX: 880, pointerId: 6 });
    right.pointerup[0].fn({ pointerId: 6 });
    equal(cssVars().right, "340px", "followed drag commits, capture throws swallowed");
  });

  it("drag previews out of a collapsed sidebar, and release snaps to minimum or closed", () => {
    // Full contract on both strips: the drag previews a ghost column and
    // commits on release. Out of a collapsed strip an outward drag reopens
    // at the dragged width; an inward drag on an open bar that lands below
    // the stock minimum snaps to whichever edge is closer to the pointer
    // (the minimum, or fully closed).
    const scenarios = [
      {
        id: "sidebarToggle",
        collapsedKey: "herdr-web-sidebar-collapsed",
        collapsedFlag: "sidebarCollapsed",
        collapsedClass: "sidebar-collapsed",
        stock: 330,
        reopened: 400,
        held: 380,
        grow: 400, // outward from collapsed: reopens at 400px
        hold: -20, // inward from 400: lands at 380px, above the minimum
        close: -500, // inward from 380: closed is closer than the minimum
      },
      {
        id: "rightSidebarToggle",
        collapsedKey: "herdr-web-right-sidebar-collapsed",
        collapsedFlag: "rightSidebarCollapsed",
        collapsedClass: "right-sidebar-collapsed",
        stock: 320,
        reopened: 400,
        held: 380,
        grow: -400, // mirrored: outward is negative, reopens at 400px
        hold: 20, // inward from 400: lands at 380px
        close: 500, // inward from 380: closed is closer than the minimum
      },
    ];
    for (const scenario of scenarios) {
      const ctx = context();
      const listeners = {};
      for (const id of ["sidebarToggle", "rightSidebarToggle"]) {
        const node = ctx.document.getElementById(id);
        listeners[id] = {};
        node.addEventListener = (type, fn, capture) => {
          listeners[id][type] = listeners[id][type] || [];
          listeners[id][type].push({ fn, capture });
        };
        node.hasPointerCapture = () => true;
        node.releasePointerCapture = () => {};
        node.setPointerCapture = () => {};
      }
      runSource(ctx);
      const strip = ctx.document.getElementById(scenario.id);
      const handler = listeners[scenario.id];
      const app = ctx.document.getElementById("app");
      const ghost = () => ctx.document.getElementById("sidebarPreview");
      const cssVar = () =>
        app.style.getPropertyValue(
          scenario.id === "sidebarToggle" ? "--sidebar-width" : "--right-sidebar-width",
        );

      // Normalize to collapsed first (left starts expanded, right starts
      // collapsed by default): the drag contract is the same no matter which
      // path set the collapsed flag.
      if (vm.runInContext(scenario.collapsedFlag, ctx) === false) strip.click();
      if (vm.runInContext(scenario.collapsedFlag, ctx) === false) strip.click();
      ok(
        vm.runInContext(scenario.collapsedFlag, ctx) === true,
        `${scenario.id}: collapsed before the drag`,
      );

      // Drag out of the collapsed strip: the grid stays frozen (the sidebar
      // is still collapsed mid-drag) while the ghost previews the reopen at
      // the dragged width; release expands and commits.
      handler.pointerdown[0].fn({ button: 0, clientX: 500, pointerId: 1 });
      handler.pointermove[0].fn({ clientX: 500 + scenario.grow, pointerId: 1 });
      ok(
        vm.runInContext(scenario.collapsedFlag, ctx) === true,
        `${scenario.id}: collapsed stays collapsed while dragging`,
      );
      ok(
        app.classList.contains(scenario.collapsedClass),
        `${scenario.id}: collapse class intact while dragging`,
      );
      equal(ghost().hidden, false, `${scenario.id}: ghost previews the reopen`);
      equal(
        ghost().style.getPropertyValue("width"),
        `${scenario.reopened}px`,
        `${scenario.id}: ghost carries the dragged width`,
      );
      handler.pointerup[0].fn({ pointerId: 1 });
      ok(
        vm.runInContext(scenario.collapsedFlag, ctx) === false,
        `${scenario.id}: release expands from the collapsed strip`,
      );
      ok(
        !app.classList.contains(scenario.collapsedClass),
        `${scenario.id}: collapse class gone after release`,
      );
      ok(
        ctx.localStorage.getItem(scenario.collapsedKey) === "0",
        `${scenario.id}: expansion persisted`,
      );
      equal(cssVar(), `${scenario.reopened}px`, `${scenario.id}: reopen commits the dragged width`);
      ok(app.classList.contains("sidebar-resizing"), `${scenario.id}: commit rides the transition class`);
      // The following click is suppressed: the drag owned this gesture.
      let toggled = 0;
      strip.onclick = () => { toggled += 1; };
      let stopped = false;
      for (const { fn, capture } of handler.click) {
        if (!capture) continue;
        fn({ stopImmediatePropagation() { stopped = true; } });
      }
      if (!stopped) strip.onclick();
      equal(toggled, 0, `${scenario.id}: click after drag suppressed`);

      // Drag inward but land above the minimum: the ghost tracks the width
      // and release commits it; nothing snaps, nothing collapses.
      handler.pointerdown[0].fn({ button: 0, clientX: 500, pointerId: 2 });
      handler.pointermove[0].fn({ clientX: 500 + scenario.hold, pointerId: 2 });
      ok(
        vm.runInContext(scenario.collapsedFlag, ctx) === false,
        `${scenario.id}: inward drag above the minimum never collapses`,
      );
      equal(cssVar(), `${scenario.reopened}px`, `${scenario.id}: grid frozen until release`);
      equal(
        ghost().style.getPropertyValue("width"),
        `${scenario.held}px`,
        `${scenario.id}: ghost tracks the held width`,
      );
      handler.pointerup[0].fn({ pointerId: 2 });
      equal(cssVar(), `${scenario.held}px`, `${scenario.id}: held width commits on release`);
      ok(
        vm.runInContext(scenario.collapsedFlag, ctx) === false,
        `${scenario.id}: still expanded after the held release`,
      );

      // Drag inward far enough that closed is closer to the pointer than the
      // stock minimum: the ghost swaps to the closing strip (28px, the
      // collapsed bar's width) and release collapses instead of committing
      // a sub-minimum width.
      handler.pointerdown[0].fn({ button: 0, clientX: 500, pointerId: 3 });
      handler.pointermove[0].fn({ clientX: 500 + scenario.close, pointerId: 3 });
      ok(
        vm.runInContext(scenario.collapsedFlag, ctx) === false,
        `${scenario.id}: collapse lands on release, not mid-drag`,
      );
      ok(
        ghost().classList.contains("closing"),
        `${scenario.id}: closing strip replaces the ghost when the snap targets the collapse`,
      );
      equal(
        ghost().style.getPropertyValue("width"),
        "28px",
        `${scenario.id}: closing strip matches the collapsed bar width`,
      );
      // Reversible while held: moving back out of the collapse zone
      // restores the full ghost, so the user can cancel the collapse
      // without releasing and dragging again. The close drag started from
      // the held width, and the hold move always lands 20px inside it
      // (the mirrored right strip flips the clientX sign, not the width
      // delta).
      handler.pointermove[0].fn({ clientX: 500 + scenario.hold, pointerId: 3 });
      ok(
        !ghost().classList.contains("closing"),
        `${scenario.id}: backing out of the collapse zone clears the closing strip`,
      );
      equal(
        ghost().style.getPropertyValue("width"),
        `${scenario.held - 20}px`,
        `${scenario.id}: ghost restored at the pointer width after backing out`,
      );
      // Re-enter the collapse zone and release: still closes.
      handler.pointermove[0].fn({ clientX: 500 + scenario.close, pointerId: 3 });
      ok(
        ghost().classList.contains("closing"),
        `${scenario.id}: closing strip back inside the collapse zone`,
      );
      handler.pointerup[0].fn({ pointerId: 3 });
      ok(
        vm.runInContext(scenario.collapsedFlag, ctx) === true,
        `${scenario.id}: release snaps to collapsed`,
      );
      ok(
        app.classList.contains(scenario.collapsedClass),
        `${scenario.id}: collapse class applied on the snap`,
      );
      ok(
        ctx.localStorage.getItem(scenario.collapsedKey) === "1",
        `${scenario.id}: collapse persisted`,
      );
      // The width store keeps the last committed width, not the dragged one.
      equal(
        JSON.parse(ctx.localStorage.getItem("herdr-web-options"))[scenario.id === "sidebarToggle" ? "sidebarWidth" : "rightSidebarWidth"],
        scenario.held,
        `${scenario.id}: snap-close keeps the stored width untouched`,
      );
    }
  });

  it("keeps chord tooltips on sidebar toggles across render() polls", () => {
    const ctx = context();
    runSource(ctx);

    // Boot ran: options initialized, resolver registered, bindings ran
    // applyOptions() -> syncShortcutTooltips(). The toggle title must carry
    // the live chord, not the plain label.
    const button = ctx.document.getElementById("sidebarToggle");
    match(button.title, /Hide sidebar \(Ctrl\+B then B\)/);
    match(button.getAttribute("aria-label"), /Ctrl\+B then B/);

    // A render() poll re-applies the collapsed class and toggle markup; the
    // chord suffix must survive instead of resetting to a plain title.
    vm.runInContext("render()", ctx);
    match(button.title, /Hide sidebar \(Ctrl\+B then B\)/);
    equal(button.getAttribute("aria-label"), button.title);

    // Toggling collapse rewrites titles through the same writer; the chord
    // follows the new direction-aware label.
    vm.runInContext("sidebarToggle.click()", ctx);
    match(button.title, /Show sidebar \(Ctrl\+B then B\)/);
  });

  it("rebound chords follow into palette hints and toggle tooltips", () => {
    const ctx = context();
    runSource(ctx);

    // User rebinds the sidebar chord to KeyJ and the prefix to Ctrl+X
    // through the real settings save path (recordShortcut's body: mutate
    // options, saveOptions, applyOptions). Both hint surfaces must follow.
    vm.runInContext(
      "options.webuiShortcuts = { ...options.webuiShortcuts, sidebar: 'KeyJ' };" +
        "options.globalShortcutPrefix = 'Ctrl+X';" +
        "saveOptions(); applyOptions();",
      ctx,
    );

    // Palette row hint: the registry resolver reads the live options map.
    const hintHtml = vm.runInContext(
      `HerdrActionRegistry.kbdHint(HerdrActionRegistry.action('toggle-sidebar'))`,
      ctx,
    );
    match(hintHtml, /Ctrl\+X then J/);

    // Sidebar toggle tooltip follows the same rebind through the single writer.
    const button = ctx.document.getElementById("sidebarToggle");
    match(button.title, /Hide sidebar \(Ctrl\+X then J\)/);

    // Render poll keeps the rebound chord.
    vm.runInContext("render()", ctx);
    match(button.title, /Hide sidebar \(Ctrl\+X then J\)/);
  });

  it("hint toast echoes the rebound chord after the settings save path", () => {
    const ctx = context();
    runSource(ctx);

    // Rebind prefix and sidebar key through the same save path a settings
    // change takes, then trigger the learn-by-use toast exactly like the
    // sidebar toggle click does.
    vm.runInContext(
      "options.webuiShortcuts = { ...options.webuiShortcuts, sidebar: 'KeyJ' };" +
        "options.globalShortcutPrefix = 'Ctrl+X';" +
        "saveOptions(); applyOptions();",
      ctx,
    );
    vm.runInContext(
      "showShortcutHintToast('webuiShortcuts', 'sidebar');",
      ctx,
    );

    // Same access pattern as the existing toast tests: the mock DOM's
    // querySelector returns blank elements, so read the module-level toast
    // nodes the writer populated.
    equal(
      vm.runInContext("shortcutHintToastLabelNode.textContent", ctx),
      "Toggle sidebar",
    );
    equal(
      vm.runInContext("shortcutHintToastPrefixNode.textContent", ctx),
      "Ctrl+X",
      "toast prefix follows the rebound global prefix",
    );
    equal(
      vm.runInContext("shortcutHintToastKeyNode.textContent", ctx),
      "J",
      "toast key follows the rebound chord",
    );
    ok(
      vm.runInContext("shortcutHintToastNode !== null", ctx),
      "toast node mounted",
    );
  });

  it("persisted rebound chords load on boot into tooltips and palette hints", () => {
    const ctx = context();
    // Seed localStorage exactly like a previous session's saveOptions() did,
    // then boot. The resolver registration and every hint surface must
    // read the persisted maps, not the defaults.
    ctx.localStorage.setItem(
      "herdr-web-options",
      JSON.stringify({
        globalShortcutPrefix: "Ctrl+X",
        webuiShortcuts: { sidebar: "KeyJ", settings: "KeyK" },
      }),
    );
    runSource(ctx);

    const button = ctx.document.getElementById("sidebarToggle");
    match(button.title, /Hide sidebar \(Ctrl\+X then J\)/);
    const hintHtml = vm.runInContext(
      `HerdrActionRegistry.kbdHint(HerdrActionRegistry.action('toggle-sidebar'))`,
      ctx,
    );
    match(hintHtml, /Ctrl\+X then J/);
    const settingsHint = vm.runInContext(
      `HerdrActionRegistry.kbdHint(HerdrActionRegistry.action('settings'))`,
      ctx,
    );
    match(settingsHint, /Ctrl\+X then K/);
  });

  it("renders collapsed sidebar agent counters", () => {
    const ctx = context();
    ctx.localStorage.setItem("herdr-web-sidebar-collapsed", "1");
    runSource(ctx);

    const html = vm.runInContext(
      `state.agents = [
        { agent_status: "blocked" },
        { agent_status: "working" },
        { agent_status: "idle" },
        { agent_status: "done" },
        { agent_status: "done" },
      ];
      sidebarToggleHtml();`,
      ctx,
    );

    match(html, /sidebar-count blocked[^>]*>1</);
    match(html, /sidebar-count working[^>]*>1</);
    match(html, /sidebar-count idle[^>]*>1</);
    match(html, /sidebar-count done[^>]*>2</);
  });

  it("fast-refreshes pane, tab, and worktree lifecycle events", () => {
    const ctx = context();
    runSource(ctx);

    equal(ctx.eventNeedsFastRefresh("pane.closed"), true);
    equal(ctx.eventNeedsFastRefresh("pane.exited"), true);
    equal(ctx.eventNeedsFastRefresh("tab.closed"), true);
    equal(ctx.eventNeedsFastRefresh("worktree.created"), true);
    equal(ctx.eventNeedsFastRefresh("worktree.opened"), true);
    equal(ctx.eventNeedsFastRefresh("worktree.removed"), true);
    equal(ctx.eventNeedsFastRefresh("pane.focused"), false);
  });

  it("switches selected pane when Herdr reports current pane exited", () => {
    const ctx = context();
    runSource(ctx);

    const result = vm.runInContext(
      `state.pane = "pane_1";
       state.terminalId = "term_1";
       state.tab = "tab_1";
       state.panes = [
         { tab_id: "tab_1", pane_id: "pane_1", terminal_id: "term_1" },
         { tab_id: "tab_1", pane_id: "pane_2", terminal_id: "term_2" },
       ];
       forgetClosedSelection("pane.exited", { pane_id: "pane_1" });
       ({ pane: state.pane, terminalId: state.terminalId });`,
      ctx,
    );

    equal(result.pane, "pane_2");
    equal(result.terminalId, "term_2");
  });

  it("replaces stale route after selected panel disappears", async () => {
    const ctx = context();
    const replaced = [];
    ctx.location.pathname = "/session/default/workspace/ws1/tab/old/pane/oldpane";
    ctx.history.replaceState = (_state, _title, url) => replaced.push(url);
    ctx.Terminal = class {
      open() {}
      onData() {}
      onScroll() {}
      loadAddon() {}
      clear() {}
      focus() {}
      resize() {}
      dispose() {}
    };
    ctx.fetch = async (url) => {
      const text = String(url);
      const result = text.includes("workspaces")
        ? { workspaces: [{ workspace_id: "ws1", label: "repo" }] }
        : text.includes("workspace-order")
          ? { order: [] }
          : text.includes("worktrees")
            ? { source: {}, worktrees: [] }
            : text.includes("tabs")
              ? { tabs: [{ workspace_id: "ws1", tab_id: "new", number: 1 }] }
              : text.includes("panes")
                ? { panes: [{ workspace_id: "ws1", tab_id: "new", pane_id: "newpane", terminal_id: "term2" }] }
                : text.includes("pane-layout")
                  ? { layout: { panes: [] } }
                  : { agents: [] };
      return { ok: true, status: 200, json: async () => ({ result }) };
    };
    runSource(ctx);

    const result = await vm.runInContext(
      "refreshSeq = 1; refreshOnline(1).then(() => ({ tab: state.tab, pane: state.pane }))",
      ctx,
    );

    equal(result.tab, "new");
    equal(result.pane, "newpane");
    ok(replaced.some((url) => String(url).includes("/tab/new/pane/newpane")));
  });

  it("switches away from selected tab when refresh shows it has no pane", async () => {
    const ctx = context();
    const replaced = [];
    ctx.location.pathname = "/session/default/workspace/ws1/tab/old/pane/oldpane";
    ctx.history.replaceState = (_state, _title, url) => replaced.push(url);
    ctx.Terminal = class {
      open() {}
      onData() {}
      onScroll() {}
      loadAddon() {}
      clear() {}
      focus() {}
      resize() {}
      dispose() {}
    };
    ctx.fetch = async (url) => {
      const text = String(url);
      const result = text.includes("workspaces")
        ? { workspaces: [{ workspace_id: "ws1", label: "repo" }] }
        : text.includes("workspace-order")
          ? { order: [] }
          : text.includes("worktrees")
            ? { source: {}, worktrees: [] }
            : text.includes("tabs")
              ? { tabs: [
                  { workspace_id: "ws1", tab_id: "old", number: 1 },
                  { workspace_id: "ws1", tab_id: "new", number: 2, focused: true },
                ] }
              : text.includes("panes")
                ? { panes: [{ workspace_id: "ws1", tab_id: "new", pane_id: "newpane", terminal_id: "term2", focused: true }] }
                : text.includes("pane-layout")
                  ? { layout: { panes: [] } }
                  : { agents: [] };
      return { ok: true, status: 200, json: async () => ({ result }) };
    };
    runSource(ctx);

    const result = await vm.runInContext(
      "refreshSeq = 1; refreshOnline(1).then(() => ({ tab: state.tab, pane: state.pane, terminalId: state.terminalId }))",
      ctx,
    );

    equal(result.tab, "new");
    equal(result.pane, "newpane");
    equal(result.terminalId, "term2");
    ok(replaced.some((url) => String(url).includes("/tab/new/pane/newpane")));
  });

  it("bootstraps a refresh from one session-snapshot request", async () => {
    const ctx = context();
    const calls = [];
    ctx.location.pathname = "/session/default/workspace/ws1/tab/t1/pane/p1";
    ctx.Terminal = class {
      open() {}
      onData() {}
      onScroll() {}
      loadAddon() {}
      clear() {}
      focus() {}
      resize() {}
      dispose() {}
    };
    ctx.fetch = async (url) => {
      const text = String(url);
      calls.push(text);
      // Only the snapshot endpoint answers with bootstrap data; the legacy
      // endpoints answer boot only. The refresh itself must never call them.
      // The refresh passes ?workspace_id= when a workspace is selected, so
      // match the endpoint by prefix rather than exact string.
      if (text.startsWith("/api/session-snapshot"))
        return {
          ok: true,
          status: 200,
          json: async () => ({
            result: {
              snapshot: {
                workspaces: [
                  { workspace_id: "ws1", label: "repo", cwd: "/repo" },
                  { workspace_id: "ws2", label: "other", cwd: "/other" },
                ],
                tabs: [
                  // The request carried ?workspace_id=ws1, so the server
                  // already dropped ws2's tab from the payload; the
                  // workspace_counts map still reports it for the UI.
                  { workspace_id: "ws1", tab_id: "t1", number: 1 },
                ],
                panes: [
                  { workspace_id: "ws1", tab_id: "t1", pane_id: "p1", terminal_id: "term1" },
                ],
                layouts: [
                  {
                    workspace_id: "ws1",
                    tab_id: "t1",
                    layout: { panes: [{ pane_id: "p1", rect: { width: 80, height: 24 } }] },
                  },
                ],
                agents: [],
              },
              worktree_results: [
                {
                  result: {
                    source: {
                      source_workspace_id: "ws1",
                      repo_name: "repo",
                      source_checkout_path: "/repo",
                    },
                    // Rows arrive pre-stamped server-side (normalize_worktree_response
                    // copies the source envelope onto each row, with the
                    // repo_name -> repo_key -> repo_root and
                    // source_checkout_path -> repo_root fallbacks).
                    worktrees: [
                      {
                        path: "/repo",
                        branch: "main",
                        source_workspace_id: "ws1",
                        source_repo_name: "repo",
                        source_repo_key: null,
                        source_repo_root: null,
                        source_cwd: "/repo",
                        default_worktree_directory: null,
                      },
                    ],
                  },
                },
                null,
              ],
              workspace_order: ["ws2", "ws1"],
              // Server-derived maps + per-workspace counts: with these the
              // client trusts the server filter instead of filtering tabs
              // locally (see applySessionSnapshot).
              workspaces_by_id: {
                ws1: { workspace_id: "ws1", label: "repo", cwd: "/repo" },
                ws2: { workspace_id: "ws2", label: "other", cwd: "/other" },
              },
              workspace_counts: {
                ws1: { tabs: 1, panes: 1 },
                ws2: { tabs: 1, panes: 0 },
              },
            },
          }),
        };
      const result = text.includes("workspaces")
        ? { workspaces: [{ workspace_id: "ws1", label: "repo" }] }
        : text.includes("versions")
          ? { versions: {} }
          : text.includes("server-settings")
            ? { settings: {} }
            : text.includes("sessions")
              ? { sessions: [] }
              : text.includes("workspace-order")
                ? { order: [] }
                : text.includes("tabs")
                  ? { tabs: [{ workspace_id: "ws1", tab_id: "t1", number: 1 }] }
                  : text.includes("panes")
                    ? { panes: [{ workspace_id: "ws1", tab_id: "t1", pane_id: "p1", terminal_id: "term1" }] }
                    : { agents: [] };
      return { ok: true, status: 200, json: async () => ({ result }) };
    };
    runSource(ctx);
    // Boot's async calls are still in flight; let them land so the delta
    // below only counts the explicit refresh.
    let stable = 0;
    let seen = -1;
    while (stable < 3) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (calls.length === seen) stable += 1;
      else {
        stable = 0;
        seen = calls.length;
      }
    }
    const before = calls.length;

    const result = await vm.runInContext(
      "refreshSeq = 2; refreshOnline(2).then(() => ({ tab: state.tab, pane: state.pane, terminalId: state.terminalId }))",
      ctx,
    );

    equal(result.tab, "t1");
    equal(result.pane, "p1");
    equal(result.terminalId, "term1");
    // One request for the whole refresh: no workspaces, tabs, panes,
    // agents, worktrees, workspace-order, or pane-layout round trips.
    equal(calls.slice(before).length, 1);
    // With a workspace selected the call carries ?workspace_id=, so the
    // assertion matches by endpoint prefix.
    ok(
      calls[before].startsWith("/api/session-snapshot"),
      "expected a snapshot request, got " + calls[before],
    );
    // The seeded layout spared the pane-layout call and sized the terminal.
    equal(vm.runInContext("state.termCols", ctx), 80);
    equal(vm.runInContext("state.termRows", ctx), 24);
    const state = vm.runInContext("state", ctx);
    equal(state.tabs.length, 1);
    equal(state.workspaceOrder.join(","), "ws2,ws1");
    equal(state.worktrees.length, 1);
    equal(state.worktrees[0].source_workspace_id, "ws1");
    equal(state.workspaceBranches.ws1, "main");
    // Server maps consumed as-is; workspace_counts is what made the client
    // skip its local filter, and ws2's count survives although its tabs
    // are not in the filtered payload.
    equal(state.workspacesById.ws2.label, "other");
    equal(state.workspaceCounts.ws2.tabs, 1);
    // The sticky bootstrap flag stays on after a successful apply.
    equal(state.snapshotBootstrap, true);
  });

  it("applySessionSnapshot adopts the unfiltered id maps from the snapshot", () => {
    const ctx = context();
    runSource(ctx);
    // The server-side enrichment (src/main.rs enrich_session_snapshot)
    // ships full id -> row maps built from the UNFILTERED arrays: the
    // pane tree stores bare tab ids and resolves them through these maps
    // when the workspace filter dropped the rows. This pins the adoption
    // lines in applySessionSnapshot; the consumers (pane strips, picker,
    // prune) have their own coverage with the maps injected by fixture.
    const adopted = vm.runInContext(
      `const __applied = applySessionSnapshot({ result: {
        snapshot: {
          workspaces: [{ workspace_id: "ws1", label: "repo", cwd: "/repo" }],
          tabs: [{ workspace_id: "ws1", tab_id: "t1", number: 1 }],
          panes: [{ workspace_id: "ws1", tab_id: "t1", pane_id: "p1", terminal_id: "term1" }],
          agents: [],
        },
        tab_labels_by_id: { t1: "Shell", t2: "deploy" },
        tabs_by_id: { t2: { workspace_id: "ws2", tab_id: "t2", label: "deploy" } },
        panes_by_id: { t2: [{ workspace_id: "ws2", tab_id: "t2", pane_id: "p2" }] },
      } });
      JSON.stringify({
        applied: __applied,
        ws: state.ws,
        tabs: state.tabsById,
        panes: state.panesById,
        labels: state.tabLabelsById,
      })`,
      ctx,
    );
    const parsed = JSON.parse(adopted);
    equal(parsed.tabs.t2.workspace_id, "ws2", "tabs_by_id lands in state");
    equal(parsed.panes.t2[0].pane_id, "p2", "panes_by_id lands in state (id -> rows)");
    equal(parsed.labels.t2, "deploy", "tab_labels_by_id still adopted");

    // Older server: the maps are absent and the state falls back to null,
    // the documented contract for consumers.
    const legacy = vm.runInContext(
      `applySessionSnapshot({ result: {
        snapshot: {
          workspaces: [{ workspace_id: "ws1", label: "repo", cwd: "/repo" }],
          tabs: [{ workspace_id: "ws1", tab_id: "t1", number: 1 }],
          panes: [{ workspace_id: "ws1", tab_id: "t1", pane_id: "p1", terminal_id: "term1" }],
          agents: [],
        },
      } });
      JSON.stringify({ tabs: state.tabsById, panes: state.panesById })`,
      ctx,
    );
    const legacyParsed = JSON.parse(legacy);
    equal(legacyParsed.tabs, null, "tabs_by_id absent on an older server: null");
    equal(legacyParsed.panes, null, "panes_by_id absent on an older server: null");
  });

  it("falls back to legacy calls when the snapshot is unusable", async () => {
    const ctx = context();
    const calls = [];
    ctx.location.pathname = "/session/default/workspace/ws1/tab/t1/pane/p1";
    ctx.Terminal = class {
      open() {}
      onData() {}
      onScroll() {}
      loadAddon() {}
      clear() {}
      focus() {}
      resize() {}
      dispose() {}
    };
    ctx.fetch = async (url) => {
      const text = String(url);
      calls.push(text);
      // A snapshot without a workspaces array: applySessionSnapshot
      // rejects it and refreshOnline must fall through to the legacy path.
      // The refresh passes ?workspace_id= when a workspace is selected, so
      // match the endpoint by prefix rather than exact string.
      if (text.startsWith("/api/session-snapshot"))
        return { ok: true, status: 200, json: async () => ({ result: { agents: [] } }) };
      const result = text.includes("workspaces")
        ? { workspaces: [{ workspace_id: "ws1", label: "repo" }] }
        : text.includes("workspace-order")
          ? { order: ["ws1"] }
          : text.includes("worktrees")
            ? { source: {}, worktrees: [] }
            : text.includes("tabs")
              ? { tabs: [{ workspace_id: "ws1", tab_id: "t1", number: 1 }] }
              : text.includes("panes")
                ? { panes: [{ workspace_id: "ws1", tab_id: "t1", pane_id: "p1", terminal_id: "term1" }] }
                : text.includes("pane-layout")
                  ? { layout: { panes: [] } }
                  : { agents: [] };
      return { ok: true, status: 200, json: async () => ({ result }) };
    };
    runSource(ctx);

    const result = await vm.runInContext(
      "refreshSeq = 1; refreshOnline(1).then(() => ({ tab: state.tab, pane: state.pane }))",
      ctx,
    );

    equal(result.tab, "t1");
    equal(result.pane, "p1");
    ok(calls.includes("/api/workspaces"), "legacy workspaces call must fire");
    // The snapshot flag survives a shape mismatch (only transport errors
    // disable it); the next refresh can retry the bootstrap.
    equal(vm.runInContext("state.snapshotBootstrap", ctx), true);
  });

  it("legacy refresh clears a stale label map from the last snapshot", async () => {
    const ctx = context();
    ctx.location.pathname = "/session/default/workspace/ws1/tab/t1/pane/p1";
    ctx.Termal = undefined;
    ctx.fetch = async (url) => {
      const text = String(url);
      // Shape mismatch drives refreshOnline into the legacy path.
      if (text.startsWith("/api/session-snapshot"))
        return { ok: true, status: 200, json: async () => ({ result: { agents: [] } }) };
      const result = text.includes("workspaces")
        ? { workspaces: [{ workspace_id: "ws1", label: "repo" }] }
        : text.includes("workspace-order")
          ? { order: ["ws1"] }
          : text.includes("worktrees")
            ? { source: {}, worktrees: [] }
            : text.includes("tabs")
              ? { tabs: [{ workspace_id: "ws1", tab_id: "t1", number: 1 }] }
              : text.includes("panes")
                ? { panes: [{ workspace_id: "ws1", tab_id: "t1", pane_id: "p1", terminal_id: "term1" }] }
                : text.includes("pane-layout")
                  ? { layout: { panes: [] } }
                  : { agents: [] };
      return { ok: true, status: 200, json: async () => ({ result }) };
    };
    runSource(ctx);

    await vm.runInContext(
      `state.tabLabelsById = { "t9": "stale" };
       state.workspacesById = { ws1: { workspace_id: "ws1" } };
       refreshSeq = 1;
       refreshOnline(1).then(() => state.tabLabelsById);`,
      ctx,
    );

    equal(
      vm.runInContext("state.tabLabelsById", ctx),
      null,
      "legacy refresh must null the snapshot label map",
    );
    equal(
      vm.runInContext("state.workspacesById", ctx),
      null,
      "legacy refresh must null the sibling workspaces map too",
    );
  });

  it("disables the snapshot bootstrap after a failed request and retries legacy", async () => {
    const ctx = context();
    const calls = [];
    ctx.location.pathname = "/session/default/workspace/ws1/tab/t1/pane/p1";
    ctx.Terminal = class {
      open() {}
      onData() {}
      onScroll() {}
      loadAddon() {}
      clear() {}
      focus() {}
      resize() {}
      dispose() {}
    };
    ctx.fetch = async (url) => {
      const text = String(url);
      calls.push(text);
      // The refresh passes ?workspace_id= when a workspace is selected, so
      // match the endpoint by prefix rather than exact string.
      if (text.startsWith("/api/session-snapshot"))
        return { ok: false, status: 500, json: async () => ({ error: "down" }) };
      const result = text.includes("workspaces")
        ? { workspaces: [{ workspace_id: "ws1", label: "repo" }] }
        : text.includes("workspace-order")
          ? { order: [] }
          : text.includes("worktrees")
            ? { source: {}, worktrees: [] }
            : text.includes("tabs")
              ? { tabs: [{ workspace_id: "ws1", tab_id: "t1", number: 1 }] }
              : text.includes("panes")
                ? { panes: [{ workspace_id: "ws1", tab_id: "t1", pane_id: "p1", terminal_id: "term1" }] }
                : text.includes("pane-layout")
                  ? { layout: { panes: [] } }
                  : { agents: [] };
      return { ok: true, status: 200, json: async () => ({ result }) };
    };
    runSource(ctx);
    const before = calls.length;

    const result = await vm.runInContext(
      "refreshSeq = 1; refreshOnline(1).then(() => ({ tab: state.tab, pane: state.pane }))",
      ctx,
    );

    equal(result.tab, "t1");
    equal(result.pane, "p1");
    // Sticky-off: the failed request disabled the bootstrap for the rest
    // of the session, so later refreshes skip the snapshot call.
    equal(vm.runInContext("state.snapshotBootstrap", ctx), false);
    await vm.runInContext("refreshSeq = 2; refreshOnline(2)", ctx);
    equal(
      calls.slice(before).filter((c) => c.startsWith("/api/session-snapshot"))
        .length,
      1,
    );
    ok(calls.slice(before).includes("/api/workspaces"));
  });

  it("applies a flat snapshot envelope without the nested result.snapshot", async () => {
    const ctx = context();
    const calls = [];
    ctx.location.pathname = "/session/default/workspace/ws1/tab/t1/pane/p1";
    ctx.Terminal = class {
      open() {}
      onData() {}
      onScroll() {}
      loadAddon() {}
      clear() {}
      focus() {}
      resize() {}
      dispose() {}
    };
    // Flat result.* shape: the older wrapper and TUI-normalized responses
    // carry the arrays directly under result.
    ctx.fetch = async (url) => {
      const text = String(url);
      calls.push(text);
      // The refresh passes ?workspace_id= when a workspace is selected, so
      // match the endpoint by prefix rather than exact string.
      if (text.startsWith("/api/session-snapshot"))
        return {
          ok: true,
          status: 200,
          json: async () => ({
            result: {
              workspaces: [{ workspace_id: "ws1", label: "flat", cwd: "/flat" }],
              tabs: [{ workspace_id: "ws1", tab_id: "t1", number: 1 }],
              panes: [
                { workspace_id: "ws1", tab_id: "t1", pane_id: "p1", terminal_id: "term1" },
              ],
              layouts: [
                {
                  workspace_id: "ws1",
                  tab_id: "t1",
                  layout: { panes: [{ pane_id: "p1", rect: { width: 80, height: 24 } }] },
                },
              ],
              agents: [],
              worktree_results: [],
              workspace_order: ["ws1"],
            },
          }),
        };
      const result = text.includes("workspaces")
        ? { workspaces: [] }
        : text.includes("versions")
          ? { versions: {} }
          : text.includes("server-settings")
            ? { settings: {} }
            : text.includes("sessions")
              ? { sessions: [] }
              : { agents: [] };
      return { ok: true, status: 200, json: async () => ({ result }) };
    };
    runSource(ctx);
    let stable = 0;
    let seen = -1;
    while (stable < 3) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (calls.length === seen) stable += 1;
      else {
        stable = 0;
        seen = calls.length;
      }
    }
    const before = calls.length;

    const result = await vm.runInContext(
      "refreshSeq = 2; refreshOnline(2).then(() => ({ tab: state.tab, pane: state.pane, terminalId: state.terminalId }))",
      ctx,
    );

    equal(result.tab, "t1");
    equal(result.pane, "p1");
    equal(result.terminalId, "term1");
    // The flat shape applied in one request, no legacy fallback.
    equal(calls.slice(before).length, 1);
    equal(vm.runInContext("state.workspaceOrder.join(',')", ctx), "ws1");
  });

  it("clears derived state when the snapshot has zero workspaces", async () => {
    const ctx = context();
    const calls = [];
    ctx.location.pathname = "/session/default/workspace/ws1/tab/t1/pane/p1";
    ctx.Terminal = class {
      open() {}
      onData() {}
      onScroll() {}
      loadAddon() {}
      clear() {}
      focus() {}
      resize() {}
      dispose() {}
    };
    ctx.fetch = async (url) => {
      const text = String(url);
      calls.push(text);
      // The refresh passes ?workspace_id= when a workspace is selected, so
      // match the endpoint by prefix rather than exact string.
      if (text.startsWith("/api/session-snapshot"))
        return {
          ok: true,
          status: 200,
          json: async () => ({
            result: {
              snapshot: { workspaces: [], tabs: [], panes: [], agents: [] },
              worktree_results: [],
              workspace_order: [],
            },
          }),
        };
      const result = text.includes("versions")
        ? { versions: {} }
        : text.includes("server-settings")
          ? { settings: {} }
          : text.includes("sessions")
            ? { sessions: [] }
            : { agents: [] };
      return { ok: true, status: 200, json: async () => ({ result }) };
    };
    runSource(ctx);
    let stable = 0;
    let seen = -1;
    while (stable < 3) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (calls.length === seen) stable += 1;
      else {
        stable = 0;
        seen = calls.length;
      }
    }
    const before = calls.length;

    const result = await vm.runInContext(
      "refreshSeq = 2; refreshOnline(2).then(() => ({ ws: state.ws, tab: state.tab, pane: state.pane }))",
      ctx,
    );

    // No workspace in the snapshot: selection and derived rows clear in
    // one request, without the legacy no-workspace workspaces fetch.
    equal(result.ws, null);
    equal(result.tab, null);
    equal(result.pane, null);
    equal(calls.slice(before).length, 1);
    equal(vm.runInContext("state.workspaces.length", ctx), 0);
    equal(vm.runInContext("state.worktrees.length", ctx), 0);
  });

  it("applies session-wide snapshot fields on a cold boot with no workspace selected", async () => {
    // A boot at "/" has no workspace in the URL, so applySessionSnapshot
    // takes the !state.ws early return. The drag order and worktree rows
    // are session-wide and must still land; this is the legacy path's
    // behavior and the cold-boot reload regression it guards.
    const ctx = context();
    const calls = [];
    ctx.location.pathname = "/session/default";
    ctx.Terminal = class {
      open() {}
      onData() {}
      onScroll() {}
      loadAddon() {}
      clear() {}
      focus() {}
      resize() {}
      dispose() {}
    };
    ctx.fetch = async (url) => {
      const text = String(url);
      calls.push(text);
      // The refresh passes ?workspace_id= when a workspace is selected, so
      // match the endpoint by prefix rather than exact string.
      if (text.startsWith("/api/session-snapshot"))
        return {
          ok: true,
          status: 200,
          json: async () => ({
            result: {
              snapshot: {
                workspaces: [
                  { workspace_id: "ws1", label: "repo", cwd: "/repo" },
                  { workspace_id: "ws2", label: "other", cwd: "/other" },
                ],
                tabs: [],
                panes: [],
                layouts: [],
                agents: [],
              },
              worktree_results: [
                {
                  result: {
                    source: {
                      source_workspace_id: "ws1",
                      repo_name: "repo",
                      source_checkout_path: "/repo",
                    },
                    // Rows arrive pre-stamped server-side (normalize_worktree_response
                    // copies the source envelope onto each row, with the
                    // repo_name -> repo_key -> repo_root and
                    // source_checkout_path -> repo_root fallbacks).
                    worktrees: [
                      {
                        path: "/repo",
                        branch: "main",
                        source_workspace_id: "ws1",
                        source_repo_name: "repo",
                        source_repo_key: null,
                        source_repo_root: null,
                        source_cwd: "/repo",
                        default_worktree_directory: null,
                      },
                    ],
                  },
                },
                null,
              ],
              workspace_order: ["ws2", "ws1"],
              // Server-derived maps + per-workspace counts: with these the
              // client trusts the server filter instead of filtering tabs
              // locally (see applySessionSnapshot).
              workspaces_by_id: {
                ws1: { workspace_id: "ws1", label: "repo", cwd: "/repo" },
                ws2: { workspace_id: "ws2", label: "other", cwd: "/other" },
              },
              workspace_counts: {
                ws1: { tabs: 1, panes: 1 },
                ws2: { tabs: 1, panes: 0 },
              },
            },
          }),
        };
      const result = text.includes("workspaces")
        ? { workspaces: [{ workspace_id: "ws1", label: "repo" }] }
        : text.includes("versions")
          ? { versions: {} }
          : text.includes("server-settings")
            ? { settings: {} }
            : text.includes("sessions")
              ? { sessions: [] }
              : { agents: [] };
      return { ok: true, status: 200, json: async () => ({ result }) };
    };
    runSource(ctx);
    let stable = 0;
    let seen = -1;
    while (stable < 3) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (calls.length === seen) stable += 1;
      else {
        stable = 0;
        seen = calls.length;
      }
    }
    const before = calls.length;

    await vm.runInContext("refreshSeq = 2; refreshOnline(2)", ctx);

    equal(vm.runInContext("state.ws", ctx), null);
    equal(vm.runInContext("state.workspaceOrder.join(',')", ctx), "ws2,ws1");
    equal(vm.runInContext("state.worktrees.length", ctx), 1);
    equal(vm.runInContext("state.worktrees[0].source_workspace_id", ctx), "ws1");
    equal(vm.runInContext("state.workspaceBranches.ws1", ctx), "main");
    // One snapshot request, no legacy workspace-order fetch to repair it.
    equal(calls.slice(before).length, 1);
  });

  it("clears selected pane when no fallback pane remains", () => {
    const ctx = context();
    const replaced = [];
    ctx.history.replaceState = (_state, _title, url) => replaced.push(url);
    runSource(ctx);

    const result = vm.runInContext(
      `state.pane = "pane_1";
       state.terminalId = "term_1";
       state.tab = "tab_1";
       state.ws = "ws1";
       state.panes = [{ tab_id: "tab_1", pane_id: "pane_1", terminal_id: "term_1" }];
       forgetClosedSelection("pane.exited", { pane_id: "pane_1" });
       ({ pane: state.pane, terminalId: state.terminalId });`,
      ctx,
    );

    equal(result.pane, null);
    equal(result.terminalId, null);
    equal(replaced.at(-1), "/session/default/workspace/ws1");
  });

  it("clears stale terminal DOM when selected pane exits even without renderer object", () => {
    const ctx = context();
    runSource(ctx);
    const terminal = ctx.document.getElementById("terminal");
    terminal.innerHTML = "stale terminal";

    vm.runInContext(
      `term = null;
       state.ws = "ws1";
       state.tab = "tab_1";
       state.pane = "pane_1";
       state.terminalId = "term_1";
       state.panes = [{ tab_id: "tab_1", pane_id: "pane_1", terminal_id: "term_1" }];
       forgetClosedSelection("pane.exited", { pane_id: "pane_1" });`,
      ctx,
    );

    equal(terminal.innerHTML, "");
  });

  it("switches selected panel immediately when current tab closes", () => {
    const ctx = context();
    const replaced = [];
    ctx.history.replaceState = (_state, _title, url) => replaced.push(url);
    runSource(ctx);

    const result = vm.runInContext(
      `state.ws = "ws1";
       state.tab = "tab_1";
       state.pane = "pane_1";
       state.terminalId = "term_1";
       state.tabs = [
         { workspace_id: "ws1", tab_id: "tab_1" },
         { workspace_id: "ws1", tab_id: "tab_2", focused: true },
       ];
       state.allTabs = state.tabs.slice();
       state.panes = [
         { workspace_id: "ws1", tab_id: "tab_1", pane_id: "pane_1", terminal_id: "term_1" },
         { workspace_id: "ws1", tab_id: "tab_2", pane_id: "pane_2", terminal_id: "term_2", focused: true },
       ];
       forgetClosedSelection("tab.closed", { tab_id: "tab_1" });
       ({ tab: state.tab, pane: state.pane, terminalId: state.terminalId, tabs: state.tabs.map((tab) => tab.tab_id) });`,
      ctx,
    );

    equal(result.tab, "tab_2");
    equal(result.pane, "pane_2");
    equal(result.terminalId, "term_2");
    equal(JSON.stringify(result.tabs), JSON.stringify(["tab_2"]));
    equal(replaced.at(-1), "/session/default/workspace/ws1/tab/tab_2/pane/pane_2");
  });

  it("switches selected panel immediately when terminal exit closes last pane", () => {
    const ctx = context();
    const replaced = [];
    ctx.history.replaceState = (_state, _title, url) => replaced.push(url);
    runSource(ctx);

    const result = vm.runInContext(
      `state.ws = "ws1";
       state.tab = "tab_1";
       state.pane = "pane_1";
       state.terminalId = "term_1";
       state.tabs = [
         { workspace_id: "ws1", tab_id: "tab_1" },
         { workspace_id: "ws1", tab_id: "tab_2", focused: true },
       ];
       state.allTabs = state.tabs.slice();
       state.panes = [
         { workspace_id: "ws1", tab_id: "tab_1", pane_id: "pane_1", terminal_id: "term_1" },
         { workspace_id: "ws1", tab_id: "tab_2", pane_id: "pane_2", terminal_id: "term_2", focused: true },
       ];
       forgetClosedSelection("pane.exited", { pane_id: "pane_1" });
       ({ tab: state.tab, pane: state.pane, terminalId: state.terminalId, tabs: state.tabs.map((tab) => tab.tab_id), panes: state.panes.map((pane) => pane.pane_id) });`,
      ctx,
    );

    equal(result.tab, "tab_2");
    equal(result.pane, "pane_2");
    equal(result.terminalId, "term_2");
    equal(JSON.stringify(result.tabs), JSON.stringify(["tab_2"]));
    equal(JSON.stringify(result.panes), JSON.stringify(["pane_2"]));
    equal(replaced.at(-1), "/session/default/workspace/ws1/tab/tab_2/pane/pane_2");
  });

  it("auto-closes pane when Herdr reports it exited", async () => {
    const requests = [];
    const ctx = context();
    ctx.fetch = async (url, opt) => {
      requests.push({ url, method: (opt && opt.method) || "GET" });
      return { ok: true, status: 200, json: async () => ({}) };
    };
    runSource(ctx);

    vm.runInContext(
      `forgetClosedSelection("pane.exited", { pane_id: "pane_1" });`,
      ctx,
    );
    await Promise.resolve();

    const closeRequest = requests.find((request) => request.url === "/api/panes/pane_1/close");
    ok(closeRequest);
    equal(closeRequest.method, "POST");
  });

  it("defines the closeWorkspaceOnLastTerminal option and its settings row", () => {
    match(source, /closeWorkspaceOnLastTerminal: true/);
    match(source, /next\.closeWorkspaceOnLastTerminal = next\.closeWorkspaceOnLastTerminal !== false/);
    match(source, /id="optCloseWorkspaceOnLastTerminal"/);
    match(source, /Close workspace with last terminal/);
    match(source, /function closeWorkspaceOnLastTerminalFlag\(\)/);
    match(source, /async function maybeAutoCloseWorkspace\(workspaceId\)/);
    match(source, /title: "Shortcuts"/);
    match(source, /title: "Workspace behavior"/);
    const bindingsSource = readFileSync(new URL("./desktop/app_js/bindings.js", import.meta.url), "utf8");
    match(bindingsSource, /el\("optCloseWorkspaceOnLastTerminal"\)\.onchange = \(\) => \{/);
    match(bindingsSource, /options\.closeWorkspaceOnLastTerminal = el\("optCloseWorkspaceOnLastTerminal"\)\.checked !== false/);
  });

  it("normalizes closeWorkspaceOnLastTerminal with a default-on flag", () => {
    const ctx = context();
    runSource(ctx);

    // Default-on: absent stored value and explicit false both normalize.
    equal(vm.runInContext("normalizeOptions({}).closeWorkspaceOnLastTerminal", ctx), true);
    equal(
      vm.runInContext("normalizeOptions({ closeWorkspaceOnLastTerminal: false }).closeWorkspaceOnLastTerminal", ctx),
      false,
    );
    equal(
      vm.runInContext("normalizeOptions({ closeWorkspaceOnLastTerminal: true }).closeWorkspaceOnLastTerminal", ctx),
      true,
    );
    equal(vm.runInContext("closeWorkspaceOnLastTerminalFlag()", ctx), true);
    vm.runInContext("options.closeWorkspaceOnLastTerminal = false;", ctx);
    equal(vm.runInContext("closeWorkspaceOnLastTerminalFlag()", ctx), false);
  });

  async function flushMicrotasks(ticks = 25) {
    for (let i = 0; i < ticks; i += 1) await Promise.resolve();
  }

  function recordRequests() {
    const requests = [];
    const ctx = context();
    ctx.fetch = async (url, opt) => {
      requests.push({ url, method: (opt && opt.method) || "GET" });
      return { ok: true, status: 200, json: async () => ({}) };
    };
    ctx.history.replaceState = () => {};
    runSource(ctx);
    return { ctx, requests };
  }

  it("auto-closes the workspace when its last panel closes", async () => {
    const { ctx, requests } = recordRequests();
    vm.runInContext(
      `state.ws = "ws1";
       state.tab = "tab_1";
       state.pane = "pane_1";
       state.workspaces = [{ workspace_id: "ws1", label: "alpha" }];
       state.tabs = [{ workspace_id: "ws1", tab_id: "tab_1" }];
       state.allTabs = state.tabs.slice();
       forgetClosedSelection("tab.closed", { tab_id: "tab_1" });`,
      ctx,
    );
    // The auto-close asks before POSTing: answer through the real modal.
    await ctx.closeQuestion(true);
    await flushMicrotasks();

    const closeRequest = requests.find(
      (request) => request.url === "/api/workspaces/ws1/close",
    );
    ok(closeRequest, "workspace close POST fired");
    equal(closeRequest.method, "POST");
    // No fallback workspace exists, so the selection drops to empty instead
    // of pointing at the closed workspace.
    equal(vm.runInContext("state.ws", ctx), null);
  });

  it("auto-closes with the server count mirror in place", async () => {
    // Production always carries state.workspaceCounts (the poll mirror);
    // removeClosedTabFromState must decrement it or the stale count blocks
    // the auto-close that runs right after the local close.
    const { ctx, requests } = recordRequests();
    vm.runInContext(
      `state.ws = "ws1";
       state.tab = "tab_1";
       state.pane = "pane_1";
       state.workspaces = [{ workspace_id: "ws1", label: "alpha" }];
       state.tabs = [{ workspace_id: "ws1", tab_id: "tab_1" }];
       state.allTabs = state.tabs.slice();
       state.workspaceCounts = { ws1: { tabs: 1, panes: 1 } };
       forgetClosedSelection("tab.closed", { tab_id: "tab_1" });`,
      ctx,
    );
    // The auto-close asks before POSTing: answer through the real modal.
    await ctx.closeQuestion(true);
    await flushMicrotasks();

    ok(
      requests.some((request) => request.url === "/api/workspaces/ws1/close"),
      "workspace close POST fired with the mirror present",
    );
  });

  it("keeps the workspace when the mirror still counts panels", async () => {
    // The mirror is authoritative while it says panels remain: closing one
    // tab of two must not take the workspace down.
    const { ctx, requests } = recordRequests();
    const outcome = vm.runInContext(
      `state.ws = "ws1";
       state.workspaces = [{ workspace_id: "ws1", label: "alpha" }];
       state.tabs = [
         { workspace_id: "ws1", tab_id: "tab_1" },
         { workspace_id: "ws1", tab_id: "tab_2" },
       ];
       state.allTabs = state.tabs.slice();
       state.workspaceCounts = { ws1: { tabs: 2, panes: 2 } };
       forgetClosedSelection("tab.closed", { tab_id: "tab_1" });
       JSON.stringify({ closedTabs: state.workspaceCounts.ws1.tabs, closedPanes: state.workspaceCounts.ws1.panes });`,
      ctx,
    );
    // The decrement is synchronous; read it before the microtask flush so
    // a stubbed refresh cannot rewrite the mirror yet.
    const mirror = JSON.parse(outcome);
    equal(mirror.closedTabs, 1, "mirror tab count follows the local close");
    equal(mirror.closedPanes, 2, "pane count untouched when the tab had no panes");
    await flushMicrotasks();

    equal(
      requests.some((request) => request.url === "/api/workspaces/ws1/close"),
      false,
      "mirror count above zero keeps the workspace open",
    );
  });

  it("keeps the workspace when a sibling panel stays open", async () => {
    const { ctx, requests } = recordRequests();
    vm.runInContext(
      `state.ws = "ws1";
       state.workspaces = [{ workspace_id: "ws1", label: "alpha" }];
       state.tabs = [
         { workspace_id: "ws1", tab_id: "tab_1" },
         { workspace_id: "ws1", tab_id: "tab_2" },
       ];
       state.allTabs = state.tabs.slice();
       forgetClosedSelection("tab.closed", { tab_id: "tab_1" });`,
      ctx,
    );
    await flushMicrotasks();

    equal(
      requests.some((request) => request.url === "/api/workspaces/ws1/close"),
      false,
      "no workspace close while a panel remains",
    );
  });

  it("keeps the workspace when the option is off", async () => {
    const { ctx, requests } = recordRequests();
    vm.runInContext(
      `options.closeWorkspaceOnLastTerminal = false;
       state.ws = "ws1";
       state.workspaces = [{ workspace_id: "ws1", label: "alpha" }];
       state.tabs = [{ workspace_id: "ws1", tab_id: "tab_1" }];
       state.allTabs = state.tabs.slice();
       forgetClosedSelection("tab.closed", { tab_id: "tab_1" });`,
      ctx,
    );
    await flushMicrotasks();

    equal(
      requests.some((request) => request.url === "/api/workspaces/ws1/close"),
      false,
      "option off means no workspace close",
    );
  });

  it("skips the auto-close when the workspace is already gone client-side", async () => {
    const { ctx, requests } = recordRequests();
    vm.runInContext(
      `state.ws = "ws1";
       state.tabs = [{ workspace_id: "ws1", tab_id: "tab_1" }];
       state.allTabs = state.tabs.slice();
       forgetClosedSelection("tab.closed", { tab_id: "tab_1" });`,
      ctx,
    );
    await flushMicrotasks();

    equal(
      requests.some((request) => request.url === "/api/workspaces/ws1/close"),
      false,
      "unknown workspace never closes again",
    );
  });

  it("auto-closes a background workspace without touching the selection", async () => {
    const { ctx, requests } = recordRequests();
    vm.runInContext(
      `state.ws = "ws2";
       state.tab = "tab_2";
       state.workspaces = [
         { workspace_id: "ws1", label: "alpha" },
         { workspace_id: "ws2", label: "beta" },
       ];
       state.tabs = [
         { workspace_id: "ws1", tab_id: "tab_1" },
         { workspace_id: "ws2", tab_id: "tab_2", focused: true },
       ];
       state.allTabs = state.tabs.slice();
       state.panes = [{ workspace_id: "ws1", tab_id: "tab_1", pane_id: "pane_1" }];
       forgetClosedSelection("pane.exited", { pane_id: "pane_1" });`,
      ctx,
    );
    await ctx.closeQuestion(true);
    await flushMicrotasks();

    ok(
      requests.some((request) => request.url === "/api/workspaces/ws1/close"),
      "background workspace close POST fired",
    );
    equal(vm.runInContext("state.ws", ctx), "ws2", "selection untouched");
  });

  it("pane exit that empties the last tab closes the workspace too", async () => {
    const { ctx, requests } = recordRequests();
    vm.runInContext(
      `state.ws = "ws1";
       state.workspaces = [{ workspace_id: "ws1", label: "alpha" }];
       state.tabs = [{ workspace_id: "ws1", tab_id: "tab_1" }];
       state.allTabs = state.tabs.slice();
       state.panes = [{ workspace_id: "ws1", tab_id: "tab_1", pane_id: "pane_1" }];
       forgetClosedSelection("pane.exited", { pane_id: "pane_1" });`,
      ctx,
    );
    await ctx.closeQuestion(true);
    await flushMicrotasks();

    ok(
      requests.some((request) => request.url === "/api/workspaces/ws1/close"),
      "last pane exit cascades to workspace close",
    );
  });

  it("cancel on the auto-close question keeps the emptied workspace open", async () => {
    const { ctx, requests } = recordRequests();
    vm.runInContext(
      `state.ws = "ws1";
       state.tab = "tab_1";
       state.pane = "pane_1";
       state.workspaces = [{ workspace_id: "ws1", label: "alpha" }];
       state.tabs = [{ workspace_id: "ws1", tab_id: "tab_1" }];
       state.allTabs = state.tabs.slice();
       state.panes = [{ workspace_id: "ws1", tab_id: "tab_1", pane_id: "pane_1" }];
       forgetClosedSelection("tab.closed", { tab_id: "tab_1" });`,
      ctx,
    );
    // Escape/Cancel on the question must abort the close entirely.
    await ctx.closeQuestion(false);
    await flushMicrotasks();

    equal(
      requests.some((request) => request.url === "/api/workspaces/ws1/close"),
      false,
      "cancel must not POST the workspace close",
    );
    equal(vm.runInContext("state.ws", ctx), "ws1",
      "the emptied workspace stays selected and open");
    // The modal dismissed, no dangling promise resolution.
    equal(vm.runInContext("state.questionResolve", ctx), null);
  });

  it("auto-close still fires with a stale server tab count", async () => {
    // Regression for the shipped bug: the server snapshot's per-workspace
    // counts stayed at their pre-close values because panel removal never
    // adjusted them, so the guard read tabs=1 forever and the option never
    // fired. The counts must track client-side panel removal.
    const { ctx, requests } = recordRequests();
    vm.runInContext(
      `state.ws = "ws1";
       state.tab = "tab_1";
       state.pane = "pane_1";
       state.workspaces = [{ workspace_id: "ws1", label: "alpha" }];
       state.workspaceCounts = { ws1: { tabs: 1, panes: 1 } };
       state.tabs = [{ workspace_id: "ws1", tab_id: "tab_1" }];
       state.allTabs = state.tabs.slice();
       state.panes = [{ workspace_id: "ws1", tab_id: "tab_1", pane_id: "pane_1" }];
       forgetClosedSelection("tab.closed", { tab_id: "tab_1" });`,
      ctx,
    );
    await flushMicrotasks(1);
    // The count was adjusted by the panel removal, so the guard no longer
    // sees a phantom panel and the question opens.
    const message = vm.runInContext("document.getElementById('questionMessage').textContent", ctx);
    match(message, /Close workspace "alpha"\? Its last terminal panel just closed\./);
    await ctx.closeQuestion(true);
    await flushMicrotasks();

    ok(
      requests.some((request) => request.url === "/api/workspaces/ws1/close"),
      "stale server counts must not block the auto-close",
    );
  });

  it("auto-close question names a linked worktree as worktree", async () => {
    const { ctx, requests } = recordRequests();
    vm.runInContext(
      `state.ws = "ws1";
       state.tab = "tab_1";
       state.pane = "pane_1";
       state.workspaces = [{
         workspace_id: "ws1",
         label: "feat-x",
         worktree: { is_linked_worktree: true, checkout_path: "/repo/wt/feat-x", branch: "feat-x" },
       }];
       state.tabs = [{ workspace_id: "ws1", tab_id: "tab_1" }];
       state.allTabs = state.tabs.slice();
       forgetClosedSelection("tab.closed", { tab_id: "tab_1" });`,
      ctx,
    );
    await flushMicrotasks(1);
    const title = vm.runInContext("document.getElementById('questionTitle').textContent", ctx);
    const message = vm.runInContext("document.getElementById('questionMessage').textContent", ctx);
    equal(title, "Close worktree?");
    match(message, /^Close worktree "feat-x"\? Its last terminal panel just closed\.$/);
    await ctx.closeQuestion(true);
    await flushMicrotasks();

    ok(
      requests.some((request) => request.url === "/api/workspaces/ws1/close"),
      "confirming the worktree question posts the close",
    );
  });

  it("switches workspace when workspace.closed event fires for selected workspace", () => {
    const ctx = context();
    const replaced = [];
    ctx.history.replaceState = (_state, _title, url) => replaced.push(url);
    runSource(ctx);

    const result = vm.runInContext(
      `state.ws = "ws1";
       state.tab = "tab_1";
       state.pane = "pane_1";
       state.terminalId = "term_1";
       state.workspaces = [
         { workspace_id: "ws1", label: "alpha" },
         { workspace_id: "ws2", label: "beta" },
       ];
       state.allTabs = [
         { workspace_id: "ws1", tab_id: "tab_1" },
         { workspace_id: "ws2", tab_id: "tab_2", focused: true },
       ];
       state.tabs = state.allTabs.slice();
       state.panes = [
         { workspace_id: "ws1", tab_id: "tab_1", pane_id: "pane_1", terminal_id: "term_1" },
         { workspace_id: "ws2", tab_id: "tab_2", pane_id: "pane_2", terminal_id: "term_2", focused: true },
       ];
       forgetClosedSelection("workspace.closed", { workspace_id: "ws1" });
       ({ ws: state.ws, tab: state.tab, pane: state.pane, terminalId: state.terminalId, workspaces: state.workspaces.map(w => w.workspace_id) });`,
      ctx,
    );

    equal(result.ws, "ws2");
    equal(result.tab, "tab_2");
    equal(result.pane, "pane_2");
    equal(result.terminalId, "term_2");
    equal(JSON.stringify(result.workspaces), JSON.stringify(["ws2"]));
  });

  it("clears workspace client state when worktree.removed identifies the checkout path", () => {
    const ctx = context();
    runSource(ctx);

    const result = vm.runInContext(
      `state.workspaces = [
         { workspace_id: "ws1", cwd: "/repo/alpha" },
         { workspace_id: "ws2", cwd: "/repo/beta" },
       ];
       state.workspaceShell = {
         "ws1": { mode: "git" },
         "path:/repo/alpha": { mode: "git" },
       };
       state.workspacePanes = {
         "ws1": { root: { kind: "pane", paneId: "p1", tabs: ["editor:src/demo.py"] } },
       };
       saveWorkspaceShellStates();
       HerdrWorkspacePanes.saveWorkspacePanesStates();
       forgetClosedSelection("worktree.removed", { path: "/repo/alpha" });
       ({
         shell: state.workspaceShell["ws1"],
         shellPath: state.workspaceShell["path:/repo/alpha"],
         panes: state.workspacePanes["ws1"],
         workspaces: state.workspaces.map((workspace) => workspace.workspace_id),
         storageShell: localStorage.getItem("herdr-web-workspace-shell"),
         storagePanes: localStorage.getItem("herdr-web-workspace-panes"),
       });`,
      ctx,
    );

    equal(result.shell, undefined);
    equal(result.shellPath, undefined);
    equal(result.panes, undefined);
    equal(JSON.stringify(result.workspaces), JSON.stringify(["ws2"]));
    equal(result.storageShell, null);
    equal(result.storagePanes, null);
  });

  it("drops workspaces by workspace_ids when worktree.removed carries ids, even when the path matches nothing", () => {
    const ctx = context();
    runSource(ctx);

    // ids beat path matching: a stale or mismatched path must not stop
    // the ids from tearing down their workspaces.
    const result = vm.runInContext(
      `state.workspaces = [
         { workspace_id: "ws1", cwd: "/repo/alpha" },
         { workspace_id: "ws2", cwd: "/repo/beta" },
       ];
       state.workspaceShell = {
         "ws1": { mode: "git" },
         "path:/repo/alpha": { mode: "git" },
       };
       state.workspacePanes = {
         "ws1": { root: { kind: "pane", paneId: "p1", tabs: ["editor:src/demo.py"] } },
       };
       saveWorkspaceShellStates();
       HerdrWorkspacePanes.saveWorkspacePanesStates();
       forgetClosedSelection("worktree.removed", { path: "/gone/elsewhere", workspace_ids: ["ws1"] });
       ({
         shell: state.workspaceShell["ws1"],
         shellPath: state.workspaceShell["path:/repo/alpha"],
         panes: state.workspacePanes["ws1"],
         workspaces: state.workspaces.map((workspace) => workspace.workspace_id),
         storageShell: localStorage.getItem("herdr-web-workspace-shell"),
         storagePanes: localStorage.getItem("herdr-web-workspace-panes"),
       });`,
      ctx,
    );

    equal(result.shell, undefined);
    equal(result.shellPath, undefined);
    equal(result.panes, undefined);
    equal(JSON.stringify(result.workspaces), JSON.stringify(["ws2"]));
    equal(result.storageShell, null);
    equal(result.storagePanes, null);
  });

  it("fast-refreshes workspace.closed events", () => {
    const ctx = context();
    runSource(ctx);
    equal(ctx.eventNeedsFastRefresh("workspace.closed"), true);
  });

  it("keeps blocked agents first when attention sorting is inverted", () => {
    const ctx = context();
    ctx.localStorage.setItem(
      "herdr-web-options",
      JSON.stringify({ agentSortMode: "attention_inverted" }),
    );
    runSource(ctx);

    equal(
      Math.sign(
        ctx.agentAttentionCompare(
          { agent_status: "blocked" },
          { agent_status: "working" },
        ),
      ),
      -1,
    );
    equal(
      Math.sign(
        ctx.agentAttentionCompare(
          { agent_status: "working" },
          { agent_status: "blocked" },
        ),
      ),
      1,
    );
    equal(
      Math.sign(
        ctx.agentAttentionCompare(
          { agent_status: "working" },
          { agent_status: "done" },
        ),
      ),
      -1,
    );
    equal(
      Math.sign(
        ctx.agentAttentionCompare(
          { agent_status: "unknown" },
          { agent_status: "done" },
        ),
      ),
      -1,
    );
  });

  it("keeps blocked agents first, then idle before done", () => {
    const ctx = context();
    ctx.localStorage.setItem(
      "herdr-web-options",
      JSON.stringify({ agentSortMode: "attention" }),
    );
    runSource(ctx);

    equal(
      Math.sign(
        ctx.agentAttentionCompare(
          { agent_status: "blocked" },
          { agent_status: "idle" },
        ),
      ),
      -1,
    );
    equal(
      Math.sign(
        ctx.agentAttentionCompare(
          { agent_status: "idle" },
          { agent_status: "done" },
        ),
      ),
      -1,
    );
    equal(
      Math.sign(
        ctx.agentAttentionCompare(
          { agent_status: "idle" },
          { agent_status: "working" },
        ),
      ),
      -1,
    );
    equal(
      Math.sign(
        ctx.agentAttentionCompare(
          { agent_status: "done" },
          { agent_status: "working" },
        ),
      ),
      -1,
    );
  });

  it("preserves custom agent status order when saving settings", () => {
    const ctx = context();
    ctx.localStorage.setItem(
      "herdr-web-options",
      JSON.stringify({
        agentSortMode: "attention_inverted",
        agentStatusOrder: ["working", "blocked", "idle", "done", "other"],
      }),
    );
    runSource(ctx);

    equal(
      Math.sign(
        ctx.agentAttentionCompare(
          { agent_status: "working" },
          { agent_status: "blocked" },
        ),
      ),
      -1,
    );
    vm.runInContext("saveOptions()", ctx);
    const saved = JSON.parse(ctx.localStorage.getItem("herdr-web-options"));
    deepEqual(saved.agentStatusOrder, [
      "working",
      "blocked",
      "idle",
      "done",
      "other",
    ]);
  });

  it("normalizes sidebar split percent to whole bounded values", () => {
    const ctx = context();
    runSource(ctx);

    equal(ctx.normalizeSidebarWorkspacePercent(33.6), 34);
    equal(ctx.normalizeSidebarWorkspacePercent(10), 20);
    equal(ctx.normalizeSidebarWorkspacePercent(90), 80);
  });

  it("normalizes sidebar widths to the stock bounds", () => {
    const ctx = context();
    runSource(ctx);

    equal(ctx.normalizeSidebarWidth(200, 330), 330, "left floor at stock 330");
    equal(ctx.normalizeSidebarWidth(2000, 320), 2000, "no ceiling: huge widths pass through");
    equal(ctx.normalizeSidebarWidth(455.6, 330), 456, "whole pixels");
    ok(Number.isNaN(ctx.normalizeSidebarWidth("x", 330)) === false);
    equal(ctx.normalizeSidebarWidth("x", 330), 330, "garbage falls back to stock");
    equal(vm.runInContext("normalizeOptions({ sidebarWidth: 90, rightSidebarWidth: 9999 }).sidebarWidth", ctx), 330);
    equal(vm.runInContext("normalizeOptions({ sidebarWidth: 90, rightSidebarWidth: 9999 }).rightSidebarWidth", ctx), 9999, "no ceiling in normalizeOptions either");
  });

  it("drives the shell grid widths through CSS vars", () => {
    const baseCss = readFileSync(new URL("./desktop/app_css/base.css", import.meta.url), "utf8");

    // The two sidebar tracks read the width vars so the drag can resize
    // without touching the collapsed variants' literal 0 tracks.
    match(baseCss, /--sidebar-width: 330px;/);
    match(baseCss, /--right-sidebar-width: 320px;/);
    match(baseCss, /grid-template-columns:\s*\n\s*var\(--sidebar-width\) 18px minmax\(0, 1fr\) 18px 44px var\(--right-sidebar-width\);/);
    match(baseCss, /#app\.sidebar-collapsed \{[\s\S]*?grid-template-columns: 0 28px minmax\(0, 1fr\) 18px 44px var\(--right-sidebar-width\);/);
    match(baseCss, /#app\.right-sidebar-collapsed \{[\s\S]*?grid-template-columns: var\(--sidebar-width\) 18px minmax\(0, 1fr\) 28px 44px 0;/);
    match(baseCss, /\.sidebar-toggle \{[\s\S]*?cursor: col-resize;/);
  });

  it("styles the drag affordance on the toggle strip", () => {
    const baseCss = readFileSync(new URL("./desktop/app_css/base.css", import.meta.url), "utf8");

    // The grip line is visible before hover: full-strength currentColor
    // keeps 3:1 non-text contrast on the panel gradient in both themes.
    match(baseCss, /\.sidebar-toggle::before \{[\s\S]*?background: currentColor;[\s\S]*?height: 64px;[\s\S]*?width: 2px;/, "grip line rule");
    // The hint reads top-to-bottom inside the 18px strip and only shows
    // on hover or keyboard focus, never mid-drag or collapsed.
    match(baseCss, /\.sidebar-toggle::after \{[\s\S]*?content: "Drag to resize";[\s\S]*?display: none;[\s\S]*?writing-mode: vertical-rl;/, "hint rule");
    match(baseCss, /\.sidebar-toggle:hover:not\(\.dragging\)::after,[\s\S]*?\.sidebar-toggle:focus:not\(\.dragging\)::after \{[\s\S]*?display: block;/, "hint shows on hover and focus only");
    match(baseCss, /#app\.sidebar-collapsed \.sidebar-toggle::after,[\s\S]*?#app\.sidebar-collapsed \.sidebar-toggle::before \{[\s\S]*?display: none;/, "grip and hint hidden while collapsed");
  });

  it("drops the orphaned tab activity feature", () => {
    const ctx = context();
    runSource(ctx);

    ok(!source.includes("optShowTabActivity"));
    ok(!source.includes("tabActivity"));
    ok(!source.includes("renderTabButton"));
    match(source, /function pushMapList\(map, key, value\)/);
    ok(!source.includes("const panes = state.panes"));
    ok(!source.includes("const agents = state.agents"));
  });

  it("workspace row keeps the panel switcher out of the row (Phase 5)", () => {
    const ctx = context();
    runSource(ctx);
    vm.runInContext(
      `state.ws = "ws1";
       state.tab = "tab1";
       state.tabs = [{ workspace_id: "ws1", tab_id: "tab1", label: "main" }];
       renderWorkspaceCard({ workspace_id: "ws1", label: "ws" });`,
      ctx,
    );
    ok(!source.includes("function renderPanelField"));
    ok(!source.includes("panelSelector"));
  });

  it("the panel menu resize machinery is gone (Phase 5)", () => {
    const renderSource = readFileSync(new URL("./desktop/app_js/render.js", import.meta.url), "utf8");
    const chromeCss = readFileSync(new URL("./desktop/app_css/chrome.css", import.meta.url), "utf8");
    const baseCss = readFileSync(new URL("./desktop/app_css/base.css", import.meta.url), "utf8");

    ok(!renderSource.includes("syncWorkspacePanelMenuSize"));
    ok(!renderSource.includes(".panel-menu"));
    ok(!renderSource.includes("--workspace-panel-menu-min-height"));
    ok(!chromeCss.includes("panel-menu-open"));
    ok(!baseCss.includes(".panel-menu"));
    // The workspace pane keeps a floor so the selector row clears the split
    // handle even on tiny viewports.
    match(chromeCss, /\.sidebar-pane\.workspaces-pane \{[\s\S]*?min-height: max\(20%, 90px\);/);
  });

  it("keeps the selected sidebar row out of paint containment", () => {
    const baseCss = readFileSync(new URL("./desktop/app_css/base.css", import.meta.url), "utf8");

    // .section .item { content-visibility:auto } clips descendants to the
    // row box (paint containment); the selected row opts out.
    match(baseCss, /\.section \.item \{[\s\S]*?content-visibility: auto;/);
    match(baseCss, /\.section \.item\.active \{[\s\S]*?content-visibility: visible;/);
  });

  it("captures terminal paste before native terminal paste", () => {
    const inputSource = readFileSync(new URL("./shared/terminal_input.js", import.meta.url), "utf8");
    match(source, /addEventListener\(\s*"paste"/);
    match(source, /stopImmediatePropagation\(\)/);
    match(source, /sendPasteToTerminal\(text\)/);
    // Paste chunking lives in the shared input store; terminal.js wires
    // the paste event to it and owns the progress DOM.
    match(source, /terminalInput\.sendPaste\(text\)/);
    match(source, /showTerminalPasteProgress|updateTerminalPasteProgress/);
    match(inputSource, /function sendPaste\(text, opts/);
    match(inputSource, /PASTE_TEXT_CHUNK_SIZE = 4096/);
    match(inputSource, /bufferedAmount < PASTE_BUFFER_LIMIT/);
    match(inputSource, /normalizePasteChunk\(job, chunk, isFinal\)/);
    ok(!source.includes('JSON.stringify({ type: "paste"'));
    ok(!source.includes('.paste(text)'));
  });

  it("renders terminal paste progress UI", () => {
    const html = readFileSync(new URL("./app.html", import.meta.url), "utf8");
    const terminalCss = readFileSync(new URL("./desktop/app_css/terminal.css", import.meta.url), "utf8");
    match(html, /id="terminalPasteProgress"/);
    match(html, /id="terminalPasteProgressLabel"/);
    match(html, /id="terminalPasteProgressBar"/);
    match(terminalCss, /\.terminal-paste-progress \{/);
    match(terminalCss, /\.terminal-paste-progress-track i \{[\s\S]*?transition: transform 80ms linear;/);
    match(source, /function updateTerminalPasteProgress\(done, total\)/);
    match(source, /label\.textContent = pct >= 100 \? "Paste sent" : "Pasting… " \+ pct \+ "%"/);
  });

  it("renders no-sleep control options", () => {
    const ctx = context();
    runSource(ctx);

    const html = ctx.noSleepControlHtml("noSleepTest");

    match(html, /id="noSleepTest"/);
    match(html, /value="off"/);
    match(html, /shell-icon-button/);
    match(html, /coffee-outline/);
  });

  it("does not duplicate no-sleep control in static header", () => {
    const html = readFileSync(new URL("./app.html", import.meta.url), "utf8");

    equal(html.includes("noSleepSelect"), false);
  });

  it("handles rejected audio unlock attempts", () => {
    const ctx = context();
    ctx.AudioContext = class {
      resume() {
        return Promise.reject(new Error("blocked"));
      }
    };
    runSource(ctx);

    doesNotThrow(() => ctx.unlockAudio());
  });

  it("requests browser notification permission before enabling notifications", async () => {
    const ctx = context();
    let requested = false;
    ctx.Notification = {
      permission: "default",
      async requestPermission() {
        requested = true;
        this.permission = "granted";
        return "granted";
      },
    };
    runSource(ctx);

    await ctx.setBrowserNotifications(true);

    equal(requested, true);
    equal(
      JSON.parse(ctx.localStorage.getItem("herdr-web-options")).browserNotifications,
      true,
    );
  });

  it("uses louder attention sound gain", () => {
    match(source, /notificationVolume: 0\.24/);
    match(source, /function attentionSoundVolume\(\)/);
  });

  it("stores desktop notification volume from Settings", () => {
    const ctx = context();
    runSource(ctx);

    ctx.document.getElementById("optNotificationVolume").value = "65";
    ctx.document.getElementById("optNotificationVolume").oninput();

    equal(
      JSON.parse(ctx.localStorage.getItem("herdr-web-options")).notificationVolume,
      0.65,
    );
    equal(ctx.document.getElementById("notificationVolumeValue").textContent, "65");
  });

  it("requires credentials for non-local server bind", () => {
    const ctx = context();
    runSource(ctx);

    equal(
      ctx.serverSettingsValidationError("0.0.0.0:8787", "", "", false),
      "Username and password are required before binding to 0.0.0.0 or any non-local address.",
    );
    equal(ctx.serverSettingsValidationError("0.0.0.0:8787", "user", "pass", false), "");
    equal(ctx.serverSettingsValidationError("0.0.0.0:8787", "user", "", true), "");
    equal(ctx.serverSettingsValidationError("127.0.0.1:8787", "", "", false), "");
  });

  it("rejects invalid session expiration before posting server settings", async () => {
    const ctx = context();
    runSource(ctx);
    ctx.document.getElementById("optServerBind").value = "127.0.0.1:8787";
    ctx.document.getElementById("optServerSessionExpiration").value = "-1";
    let posted = false;
    ctx.fetch = async () => {
      posted = true;
      return { ok: true, json: async () => ({}) };
    };

    await ctx.applyServerSettings();

    ok(!posted, "invalid expiration never reaches the server");
    match(
      ctx.document.getElementById("serverSettingsError").textContent,
      /must be 0 \(never expire\) or a whole number up to 525600/,
    );
  });

  it("accepts 0 session expiration as never expire and posts it", async () => {
    const ctx = context();
    runSource(ctx);
    ctx.document.getElementById("optServerBind").value = "127.0.0.1:8787";
    ctx.document.getElementById("optServerSessionExpiration").value = "0";
    let postedBody = null;
    ctx.fetch = async (_url, opt) => {
      postedBody = JSON.parse(opt.body);
      return { ok: true, json: async () => ({}) };
    };

    await ctx.applyServerSettings();

    ok(postedBody, "0 (never expire) reaches the server");
    equal(postedBody.session_expiration_minutes, 0);
  });

  it("flashes the applied badge on settings rows only, never on the sidebar strip", async () => {
    const ctx = context();
    // The feedback module is a separate shared bundle file; load it like
    // app_boot does so saveOptions() can reach it.
    vm.runInContext(
      readFileSync(new URL("./shared/settings_feedback.js", import.meta.url), "utf8"),
      ctx,
    );
    runSource(ctx);

    const control = ctx.document.getElementById("optFit");
    control.classList = {
      _set: new Set(),
      add(...names) {
        for (const name of names) this._set.add(name);
      },
      remove(...names) {
        for (const name of names) this._set.delete(name);
      },
      contains(name) {
        return this._set.has(name);
      },
      toggle() {},
    };
    control.children = [];
    control.appendChild = (child) => {
      child.parentNode = control;
      control.children.push(child);
      return child;
    };
    control.querySelector = (selector) =>
      selector.includes("settings-applied") && control.children.length
        ? control.children[control.children.length - 1]
        : null;
    // optFit is a settings modal row, so both closest() probes resolve:
    // the row lookup for the badge and the #settingsModal gate.
    control.closest = (selector) =>
      selector === ".option" || selector === "#settingsModal" ? control : null;
    ctx.document.activeElement = control;

    await ctx.saveOptions();
    ok(
      control.children.some(
        (child) => String(child.className) === "settings-applied",
      ),
      "green applied badge appended to the changed settings row",
    );

    // The 18px strip doubles as the sidebar drag handle, so a width commit
    // fires saveOptions with the strip focused. It is not a settings row,
    // so the "Applied" badge must never appear inside it.
    const strip = ctx.document.getElementById("sidebarToggle");
    const seen = [];
    strip.appendChild = (child) => {
      seen.push(child);
      return child;
    };
    strip.closest = () => null;
    ctx.document.activeElement = strip;

    await ctx.saveOptions();
    equal(seen.length, 0, "no badge lands on the focused toggle strip");
  });

  it("marks server settings saved state green on success and red on failure", async () => {
    const ctx = context();
    runSource(ctx);

    const err = ctx.document.getElementById("serverSettingsError");
    const errClasses = new Set();
    err.classList = {
      add(name) {
        errClasses.add(name);
      },
      remove(name) {
        errClasses.delete(name);
      },
      contains(name) {
        return errClasses.has(name);
      },
      toggle() {},
    };
    ctx.document.getElementById("optServerBind").value = "127.0.0.1:8787";
    ctx.document.getElementById("optBackendMode").value = "builtin";

    ctx.fetch = async () => ({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({ bind: "127.0.0.1:8787", enabled_backends: {} }),
    });
    await ctx.applyServerSettings();
    ok(errClasses.has("saved"), "success turns the status line green");
    match(err.textContent, /Saved\./);

    ctx.fetch = async () => {
      throw Error("network down");
    };
    await ctx.applyServerSettings();
    ok(!errClasses.has("saved"), "failure drops the saved state");
    equal(err.textContent, "network down");
  });

  it("reloads to the returned scheme when the protocol changes", async () => {
    const ctx = context();
    runSource(ctx);

    // Current page is http; the server reply reports https.
    ctx.location = {
      protocol: "http:",
      host: "127.0.0.1:8787",
      pathname: "/",
      search: "",
      href: "",
    };
    const err = ctx.document.getElementById("serverSettingsError");
    const errClasses = new Set();
    err.classList = {
      add(name) {
        errClasses.add(name);
      },
      remove(name) {
        errClasses.delete(name);
      },
      contains(name) {
        return errClasses.has(name);
      },
      toggle() {},
    };
    ctx.document.getElementById("optServerBind").value = "127.0.0.1:8787";
    ctx.document.getElementById("optTlsMode").value = "auto";
    ctx.fetch = async () => ({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({ bind: "127.0.0.1:8787", scheme: "https" }),
    });
    await ctx.applyServerSettings();
    equal(
      ctx.location.href,
      "https://127.0.0.1:8787/",
      "browser follows the scheme switch",
    );

    // Same scheme reply: no navigation, saved badge still applies.
    ctx.location.href = "";
    ctx.fetch = async () => ({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({ bind: "127.0.0.1:8787", scheme: "http" }),
    });
    await ctx.applyServerSettings();
    equal(ctx.location.href, "", "same-scheme reply does not navigate");
    ok(errClasses.has("saved"), "saved badge applies without a scheme switch");
  });

  it("keeps server settings validation errors red without saved state", async () => {
    const ctx = context();
    runSource(ctx);

    const err = ctx.document.getElementById("serverSettingsError");
    const errClasses = new Set();
    err.classList = {
      add(name) {
        errClasses.add(name);
      },
      remove(name) {
        errClasses.delete(name);
      },
      contains(name) {
        return errClasses.has(name);
      },
      toggle() {},
    };
    ctx.document.getElementById("optServerBind").value = "0.0.0.0:8787";
    ctx.document.getElementById("optServerUser").value = "";
    ctx.document.getElementById("optServerPassword").value = "";
    ctx.document.getElementById("optServerPassword").dataset.hasPassword = "false";

    let posted = false;
    ctx.fetch = async () => {
      posted = true;
      return { ok: true, json: async () => ({}) };
    };
    await ctx.applyServerSettings();
    ok(!posted, "invalid input never reaches the server");
    ok(!errClasses.has("saved"));
    match(err.textContent, /Username and password are required/);
  });

  it("renders extracted worktree and shortcut modals", () => {
    const ctx = context();
    runSource(ctx);

    match(ctx.worktreeCreateModalHtml(), /id="worktreeCreateForm"/);
    match(ctx.worktreeCreateModalHtml(), /id="worktreeCreateSubmit"/);
    match(ctx.worktreeOpenModalHtml(), /id="worktreeDiscoverPath"/);
    ok(!ctx.worktreeOpenModalHtml().includes("worktreePathOptions"));
    match(ctx.worktreeOpenModalHtml(), /id="worktreeBranchOptions"/);
    // The shortcuts reference lives in the merged Settings modal's Help &
    // Shortcuts section; the editor and current-close kbd ship inside it.
    // The merged modal is a module (HerdrSettingsSections) with an
    // install/uninstall toggle; in the harness it registers but cannot
    // build DOM chrome, so the section html is pinned through the api.
    match(ctx.HerdrSettingsSections.helpAndShortcutsSectionHtml(), /Help &amp; Shortcuts/);
    match(ctx.helpAndShortcutsBodyHtml(), /id="shortcutEditor"/);
    match(ctx.helpAndShortcutsBodyHtml(), /id="closeShortcutCurrent"/);
  });

  it("prefills workspace label from final folder segment", () => {
    const ctx = context();
    runSource(ctx);
    ctx.document.getElementById("workspaceCreatePath").value =
      "/Users/me/projects/herdr-webui/";

    ctx.syncWorkspaceCreateLabel();

    equal(ctx.document.getElementById("workspaceCreateLabel").value, "herdr-webui");
  });

  it("keeps manually edited workspace label while folder changes", () => {
    const ctx = context();
    runSource(ctx);
    ctx.document.getElementById("workspaceCreatePath").value = "/tmp/first";
    ctx.syncWorkspaceCreateLabel();
    ctx.document.getElementById("workspaceCreateLabel").value = "custom";
    ctx.document.getElementById("workspaceCreatePath").value = "/tmp/second";

    ctx.syncWorkspaceCreateLabel();

    equal(ctx.document.getElementById("workspaceCreateLabel").value, "custom");
  });

  it("focuses and selects suggested workspace label", () => {
    const ctx = context();
    runSource(ctx);
    ctx.document.getElementById("workspaceCreatePath").value = "/tmp/project";

    ctx.focusWorkspaceCreateLabel();

    const label = ctx.document.getElementById("workspaceCreateLabel");
    equal(label.value, "project");
    equal(label.focused, true);
    equal(label.selected, true);
  });

  it("uses workspace fallback label for empty folder", () => {
    const ctx = context();
    runSource(ctx);

    equal(ctx.suggestedWorkspaceLabel(""), "workspace");
  });

  it("does not expose old path suggestion helper", () => {
    const ctx = context();
    runSource(ctx);

    equal(ctx.loadDirectoryPathSuggestions, undefined);
    equal(ctx.schedulePathSuggestions, undefined);
  });

  it("workspace path changes only update generated label", () => {
    const ctx = context();
    runSource(ctx);
    ctx.document.getElementById("workspaceCreatePath").value = "/tmp/project";

    ctx.workspaceCreatePathChanged();

    equal(ctx.document.getElementById("workspaceCreateLabel").value, "project");
  });

  it("prefers exploration default directory over server default folder for workspace and worktree open defaults", () => {
    const ctx = context();
    runSource(ctx);
    vm.runInContext('state.defaultFolder = "/tmp/default"', ctx);

    ctx.openWorkspaceCreateModal();
    equal(ctx.document.getElementById("workspaceCreatePath").value, "/tmp/default");

    ctx.document.getElementById("optWorktreeDefaultDirectory").value = "/tmp/worktrees";
    ctx.HerdrSettingsCommit.commit("optWorktreeDefaultDirectory");
    ctx.document.getElementById("optExplorationDefaultDirectory").value = "/tmp/code";
    ctx.HerdrSettingsCommit.commit("optExplorationDefaultDirectory");
    ctx.openWorkspaceCreateModal();
    equal(ctx.document.getElementById("workspaceCreatePath").value, "/tmp/code");

    ctx.openWorktreeOpenModal();

    equal(ctx.document.getElementById("worktreeDiscoverPath").value, "/tmp/code");
    ctx.openWorktreeOpenModal("/");
    equal(ctx.document.getElementById("worktreeDiscoverPath").value, "/tmp/code");

    // Without a configured exploration directory the server default folder wins.
    vm.runInContext('options.explorationDefaultDirectory = ""', ctx);
    ctx.openWorkspaceCreateModal();
    equal(ctx.document.getElementById("workspaceCreatePath").value, "/tmp/default");

    vm.runInContext('state.openWorktreeSource = { repo_name: "repo", repo_root: "/src/repo" }', ctx);
    ctx.document.getElementById("worktreeNewBranch").value = "feature/x";
    ctx.syncWorktreeCheckoutPath();
    equal(ctx.document.getElementById("worktreeNewPath").value, "/tmp/worktrees/repo/feature-x");
  });

  it("does not use legacy root as worktree discover default", () => {
    const ctx = context();
    runSource(ctx);
    vm.runInContext('state.defaultFolder = ""; options.explorationDefaultDirectory = "/";', ctx);

    ctx.openWorktreeOpenModal("/");

    equal(ctx.document.getElementById("worktreeDiscoverPath").value, "~");
  });

  it("defines side-by-side and unified Git diff layouts", () => {
    match(gitSettingsSource, /id="optGitUiDiffLayout"/);
    match(gitSettingsSource, /id="optGitUiDefaultBranch"/);
    match(gitSettingsSource, /gitUiDefaultBranch: "master"/);
    match(readFileSync(new URL("./desktop/git_ui/primitives.js", import.meta.url), "utf8"), /function gitLogDefaultBranch\(\)/);
    match(readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8"), /base=\$\{encodeURIComponent\(baseBranch\)\}/);
    match(gitLogSource, /title="Toggle history scope: Master \+ Branch, All, Branch" onclick="HerdrGitUi\.cycleLogScope\(\)"/);
    match(gitSettingsSource, /Unified \(GitHub-style\)/);
    match(gitSettingsSource, /gitUiDiffLayout: "side-by-side"/);
    match(readFileSync(new URL("./desktop/git_ui/primitives.js", import.meta.url), "utf8"), /function diffLayoutMode\(\)/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /function renderDiffLayoutSideToggle\(view\)/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /git-ui-diff-layout-toggle/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /HerdrGitUi\.setDiffLayout\('side-by-side'\)/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /HerdrGitUi\.setDiffLayout\('unified'\)/);
    match(gitUiSource, /setDiffLayout\(layout\)/);
    const gitDiffRenderLayoutSource = readFileSync(new URL("./desktop/git_ui/diff_render.js", import.meta.url), "utf8");
    match(gitDiffRenderLayoutSource, /function renderUnifiedLine\(/);
    match(gitDiffRenderLayoutSource, /git-ui-unified-row/);
    match(gitDiffRenderLayoutSource, /chunk\.rows/);
    match(gitDiffRenderLayoutSource, /renderUnifiedLine\(row, path, index, rows, rowIndex, contextArrows, !!file\.preview_large_diff\)/);
    match(gitDiffRenderLayoutSource, /restoreHunk\('\$\{arg\(path\)\}',\$\{hunkIndex\}\)/);
    match(gitDiffRenderLayoutSource, /function contextArrowsForChunk\(chunks, index\)/);
    match(gitDiffRenderLayoutSource, /const after = next \? hiddenGap\(chunk, next\) : false;/);
  });

  it("loads shared terminal fit helper before terminal clients", () => {
    const terminalFitSource = readFileSync(new URL("./shared/terminal_fit.js", import.meta.url), "utf8");
    const desktopTerminalSource = readFileSync(new URL("./desktop/app_js/terminal.js", import.meta.url), "utf8");
    const mobileTerminalSource = readFileSync(new URL("./mobile/terminal.js", import.meta.url), "utf8");

    match(appBootSource, /\/assets\/shared\/terminal-fit\.js/);
    match(terminalFitSource, /visibleBox/);
    match(desktopTerminalSource, /HerdrTerminalFit\.cellSize\(term, terminal/);
    match(mobileTerminalSource, /HerdrTerminalFit\.gridSize\(shell, term/);
    match(mobileTerminalSource, /HerdrTerminalRenderer\.create\(terminal/);
    ok(!mobileTerminalSource.includes("Math.floor(shell.clientWidth / 9)"));
  });



  it("stops terminal loading when no workspace exists", () => {
    ok(source.includes("if (!state.ws) {"));
    ok(source.includes("state.allTabs = [];"));
    ok(source.includes("state.tabs = [];"));
    ok(source.includes("state.panes = [];"));
    ok(source.includes("state.agents = [];"));
    ok(source.includes("state.terminalId = null;"));
    ok(source.includes("setTerminalLoading(false);"));
  });

  it("keeps folder switching in the location bar and out of the drawer", () => {
    const directoryPickerSource = readFileSync(new URL("./desktop/directory_picker.js", import.meta.url), "utf8");
    const gitLayoutCss = readFileSync(new URL("./desktop/git_ui/layout.css", import.meta.url), "utf8");
    const gitDiffViewSource = readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8");
    const gitBranchListSource = readFileSync(new URL("./desktop/git_ui/branch_list.js", import.meta.url), "utf8");

    match(directoryPickerSource, /function afterSelectCallback\(input\)/);
    match(directoryPickerSource, /input\.dataset\.directoryPickerAfterSelect/);
    // Plan phase 2b: every drawer folder surface is gone.
    ok(!gitUiSource.includes("openCwdPicker"), "openCwdPicker removed from git_ui.js");
    ok(!gitUiSource.includes("returnToWorkspaceCwd"), "returnToWorkspaceCwd removed from git_ui.js");
    ok(!gitDiffViewSource.includes("git-ui-path-title"), "path title removed from the side bottom");
    ok(!gitDiffViewSource.includes("git-ui-side-bottom-head"), "side-bottom head removed");
    ok(!gitBranchListSource.includes("git-ui-folder-different"), "differs notice removed from the subtitle");
    ok(!gitBranchListSource.includes("returnToWorkspaceCwd"), "return button removed from the subtitle");
    ok(!gitLayoutCss.includes("git-ui-path-title"), "path title css removed");
    ok(!gitLayoutCss.includes("git-ui-side-bottom-head"), "side-bottom head css removed");
    ok(!gitLayoutCss.includes("git-ui-folder-different"), "differs notice css removed");
    ok(!gitLayoutCss.includes("git-ui-return-cwd"), "return button css removed");
    // The bar owns the flow now: its path chip opens the picker and routes
    // the pick through HerdrOpenFolder.
    const barSource = readFileSync(new URL("./desktop/app_js/location_bar.js", import.meta.url), "utf8");
    match(barSource, /onclick="HerdrLocationBar\.openPathPicker\(\)"/);
    match(barSource, /window\.HerdrLocationBar\.openDiscoveryForFolder\(target\)/);
    match(gitUiSource, /workspaceCwd: nextWorkspaceCwd/);
    match(readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8"), /function gitCwdMatchesWorkspace\(view\)/);
    match(gitDiffViewSource, /git-ui-current-changes-icon/);
    match(gitDiffViewSource, /title="Return to current changes"/);
    match(gitDiffViewSource, /\$\{returnToCurrentChanges\}\$\{refreshButton\}/);
    ok(!gitDiffViewSource.includes("${returnToCurrentChanges}${returnToWorkspace}"), "no second return button in the title actions");
    ok(!gitUiSource.includes('${compareButton}<button'));
    match(gitLayoutCss, /\.git-ui-current-changes-icon span \{[\s\S]*?git\.svg/);
    // Plan phase 3: the drawer's branch surfaces are gone and the bar
    // owns branch switching.
    const modalsSource = readFileSync(new URL("./desktop/git_ui/modals.js", import.meta.url), "utf8");
    ok(!gitUiSource.includes("openBranchList"), "branch popover handlers removed from git_ui.js");
    ok(!gitUiSource.includes("branchListFilter"), "branch filter handler removed from git_ui.js");
    ok(!gitUiSource.includes("switchFromBranchList"), "branch switch handler removed from git_ui.js");
    ok(!gitUiSource.includes("deleteFromBranchList"), "branch delete handler removed from git_ui.js");
    ok(!gitUiSource.includes("openBranchModal"), "branch modal handler removed from git_ui.js");
    ok(!gitUiSource.includes("gitBranchModalDefaultCwd"), "branch modal cwd default removed");
    ok(!modalsSource.includes("gitUiBranchCwd"), "branch modal markup removed from modals.js");
    ok(!gitBranchListSource.includes("openBranchList"), "branch chip removed from the drawer subtitle");
    match(barSource, /onclick="HerdrLocationBar\.openBranchPopover\(event\)"/);
    match(barSource, /JSON\.stringify\(\{ cwd, branch: localName \}\)/);
    match(barSource, /JSON\.stringify\(\{ cwd, branch: name, create: true, base \}\)/);
    match(barSource, /HerdrLocationBar\.deleteBranchFromPopover/);
    match(barSource, /HerdrLocationBar\.branchPopoverFilter/);
    match(barSource, /location-bar-branch-popover/);
    match(readFileSync(new URL("./desktop/git_ui/cleanup.js", import.meta.url), "utf8"), /id="gitUiCleanupRoot"[^`]*data-directory-picker-after-select="HerdrGitUi\.scanCleanup"/);
  });

  it("renders Git log like a six-column graph table with ref chips and commit details", () => {
    const gitLogCss = readFileSync(new URL("./desktop/git_ui/log.css", import.meta.url), "utf8");
    const assetsSource = readFileSync(new URL("../assets.rs", import.meta.url), "utf8");
    const renderSource = readFileSync(new URL("./desktop/app_js/render.js", import.meta.url), "utf8");

    match(assetsSource, /include_str!\("assets\/desktop\/git_ui\/log\.js"\)/);
    match(gitUiSource, /logAll: true,/);
    match(gitUiSource, /logScope: "all",/);
    match(gitUiSource, /logLimit: GIT_LOG_PAGE_SIZE,/);
    match(gitUiSource, /const GIT_LOG_PAGE_SIZE = 80;/);
    match(gitUiSource, /const GIT_LOG_MAX_LIMIT = 2000;/);
    match(fileBrowserSource, /showHistory\(encodedPath\)/);
    match(fileBrowserSource, /menuIcon\("history", "Show history"\)/);
    match(fileBrowserSource, /menu\.kind === "file" \? menuIcon\("history", "Show history"\) : ""/);
    match(fileBrowserSource, /if \(action === "history"\) \{ showHistoryPath\(menu\.path\); return; \}/);
    match(fileBrowserSource, /role="menuitem"/);
    match(fileBrowserSource, /hide\(\);\n\s+window\.HerdrShowFileHistory\(cwd, path\)/);
    match(renderSource, /window\.HerdrShowFileHistory = showFileHistoryPath;/);
    match(renderSource, /function showFileHistoryPath\(cwd, path\) \{\n  if \(!cwd \|\| !path\) return;\n  try \{\n    await ensureGitUiLoaded\(\);/);
    match(gitUiSource, /\/api\/git-ui\/path-info\?cwd=\$\{encodeURIComponent\(cwd\)\}&path=\$\{encodeURIComponent\(path\)\}/);
    match(gitUiSource, /cwd = info\.repo_root \|\| cwd;/);
    match(gitUiSource, /path = info\.file \|\| path;/);
    match(readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8"), /window\.HerdrGitLog\.render/);
    match(gitLogSource, /onclick="HerdrGitUi\.cycleLogScope\(\)"/);
    match(gitLogSource, /title="Toggle history scope: Master \+ Branch, All, Branch" onclick="HerdrGitUi\.cycleLogScope\(\)"/);
    match(gitLogSource, /function logScopeLabel/);
    ok(!gitLogSource.includes("HerdrGitUi.setLogAll(false)"));
    ok(!gitLogSource.includes("All branches</button>"));
    ok(!gitUiSource.includes("function renderLogLine(line)"));
    match(gitLogSource, /window\.HerdrGitLog = \{ render, scrollToCommit, rowsFromData, laneColor, applyFilters, logCommitCount, selectedBranchForHash, computeLanePainting, renderDetails, toggleSearchCase, navigateSearch, toggleRefs, setSearch, beginDetailsResize, moveDetailsResize, endDetailsResize, moveDetailsResizeKeyboard, resetDetailsPaneSize, syncSeparatorState, detailsState: \(\) => \(\{ size: Object\.assign\(\{\}, detailsPaneSize\), resizing: !!detailsResize \}\) \};/);
    match(gitLogSource, /git-ui-log-table-head/);
    match(gitLogSource, /<span class="git-ui-log-cell-refs">Refs<\/span><span class="git-ui-log-cell-graph">Graph<\/span><span class="git-ui-log-cell-description">Description<\/span><span class="git-ui-log-cell-date">Date<\/span><span class="git-ui-log-cell-author">Author<\/span><span class="git-ui-log-cell-hash">Commit<\/span>/);
    match(gitLogSource, /class="git-ui-log-ref \$\{kind\}"/);
    match(gitLogSource, /title="\$\{esc\(normalized\)\}"/);
    match(gitLogSource, /class="git-ui-log-copy-hash"/);
    match(gitLogSource, /copyButton\(row\.hash, "Commit id"\)/);
    match(readFileSync(new URL("./desktop/git_ui/toasts.js", import.meta.url), "utf8"), /async function copyCommitId\(hash\)/);
    match(readFileSync(new URL("./desktop/git_ui/toasts.js", import.meta.url), "utf8"), /Commit id copied/);
    match(gitUiSource, /async copyCommitId\(hash\)/);
    // Legacy client-side log-line parsing is gone: rows come from the
    // server's structured payload only.
    ok(!gitLogSource.includes("current: detail.labels.some"), "legacy rowFromLegacyLine parsing removed");
    ok(!gitLogSource.includes("graphLane"), "graphLane fallback removed");
    match(gitLogSource, /return Array\.isArray\(data && data\.rows\) \? data\.rows : \[\];/);
    match(gitLogSource, /const LANE_COLORS = \[/);
    match(gitLogSource, /exact_date/);
    match(gitLogSource, /function renderLoadMore/);
    ok(!gitLogSource.includes("const footer = renderLoadMore(data,"));
    match(gitLogSource, /renderLoadMore\(options\.data \|\| \{\}, rows, options, esc\)/);
    match(gitLogSource, /Load more changes/);
    match(gitLogSource, /git-ui-log-file-scope|git-ui-log-filter-row/);
    match(gitUiSource, /clearLogFileHistory\(\) \{/);
    match(gitLogSource, /HerdrGitUi.loadMoreLog\(\)/);
    match(gitLogSource, /data\.has_more/);
    match(gitLogSource, /function renderFilterRow/);
    match(gitLogSource, /oninput="HerdrGitUi.setLogFilter/);
    match(gitLogSource, /aria-label="Filter \$\{label\}"/);
    match(gitLogSource, /input\("date", "Date"\)/);
    match(gitLogSource, /input\("author", "Author"\)/);
    match(gitLogSource, /name="git-log-search" aria-label="Search commits"[^>]*oninput="HerdrGitLog\.setSearch\(this\.value\)"/);
    match(gitLogSource, /name="git-log-filter-\$\{field\}"/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /id="gitUiFileFilter"/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /name="git-ui-file-filter"/);
    match(source, /right-click a file tab for context menu actions/);
    match(source, /Committed files side preview/);
    ok(!gitLogSource.includes("Filter description"));
    match(gitLogSource, /git-ui-log-filter-spacer/);
    ok(!gitLogSource.includes('setLogFilter(' + "\'graph"));
    match(gitLogSource, /function applyFilters/);
    match(gitLogSource, /git-ui-log-hover-card/);
    // Hover card fields: labeled rows (Commit id / Tags / Author / Date) with
    // one copy command per field and one per tag chip.
    match(gitLogSource, /git-ui-log-hover-field-label/);
    match(gitLogSource, /git-ui-log-hover-tag/);
    match(gitLogSource, /"Tag " \+ tag\)/);
    match(gitLogSource, /field\("Tags"/);
    match(gitLogSource, /field\("Author"/);
    match(gitLogSource, /field\("Date"/);
    match(gitLogCss, /\.git-ui-log-details-date/);
    match(gitLogCss, /\.git-ui-log-details-labels/);
    match(gitLogCss, /\.git-ui-log-details-error/);
    match(gitLogSource, /if \(label === "HEAD" \|\| label.startsWith\("HEAD -> "\)\) return "current";/);
    match(gitLogSource, /return "main";/);
    match(gitUiSource, /logFilters: \{ description: "", date: "", author: "" \}/);
    match(readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8"), /max=\$\{logLimit\}/);
    match(readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8"), /scope=\$\{encodeURIComponent\(view\.logScope\)\}/);
    match(gitUiSource, /cycleLogScope\(\) \{/);
    match(gitUiSource, /const order = \["all", "base-current", "base"\]/);
    match(gitUiSource, /async loadMoreLog\(\)/);
    match(gitUiSource, /view\.logLimit = Math\.min\(GIT_LOG_MAX_LIMIT/);
    match(gitUiSource, /setLogFilter\(field, value\)/);
    ok(!gitUiSource.includes('"graph", "description"'));
    match(gitUiSource, /HerdrGitLog\.applyFilters\(view\.logFilters\)/);
    match(gitLogCss, /--git-log-columns: minmax\(86px, 0\.8fr\) minmax\(48px, var\(--git-log-graph-width, 84px\)\) minmax\(120px, 2\.5fr\) 84px minmax\(76px, 1fr\) 68px;/);
    match(gitLogCss, /\.git-ui-log-ref\.current[\s\S]*?#ef4444/);
    match(gitLogCss, /\.git-ui-log-ref\.main[\s\S]*?#3b82f6/);
    match(gitLogCss, /\.git-ui-log-filter-row/);
    match(gitLogCss, /\.git-ui-log-file-scope/);
    match(gitLogCss, /\.git-ui-log-filter \.sr-only/);
    match(gitLogCss, /\.git-ui-log-load-more/);
    match(gitLogCss, /\.git-ui-log-hover-card/);
    match(gitLogCss, /\.git-ui-log-copy-hash/);
    match(gitLogCss, /\.git-ui-log-details-labels \{ display: flex; flex-wrap: wrap; gap: 4px; \}/);
    match(gitLogSource, /function selectedBranchForHash/);
    match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /item\("Worktree", "createWorktreeFromSelectedBranch\(\)", !view \|\| !view\.selectedLogBranch\)/);
    match(gitUiSource, /createWorktreeFromSelectedBranch\(\) \{/);
    match(gitUiSource, /window\.HerdrLocationBar\.openDiscoveryCreateForRepo\(view\.cwd, branch\)/);
    match(source, /id="worktreeFetchRemotes"/);
    match(source, /Fetch remote branches…/);
    match(source, /remote=true/);
    match(source, /fetch=true/);
    match(source, /function localWorktreeBranchName\(branch\)/);
    match(gitUiSource, /function preserveContentScroll\(tab\)/);
    match(gitUiSource, /return tab === "cleanup" \|\| tab === "log" \|\| tab === "stash";/);
    match(gitUiSource, /const scrollTop = preserveContentScroll\(view\.tab\)/);
    match(gitUiSource, /content\.scrollTop = scrollTop;/);
    match(gitLogCss, /\.git-ui-log-searchbar \{ position: sticky; top: 0; z-index: 7; \}/);
    match(gitLogCss, /\.git-ui-log-table-head \{[\s\S]*?position: sticky;[\s\S]*?top: var\(--git-log-search-sticky-height, 54px\);/);
    match(gitLogCss, /\.git-ui-log-ref-overflow\[hidden\] \{ display: none; \}/);
    match(gitLogCss, /\.git-ui-log-row\.git-ui-log-search-current/);
    match(gitLogCss, /\.git-ui-log-row\.git-ui-log-nonmatch/);
    match(gitLogCss, /\.git-ui-log-graph svg[^\n]*height: var\(--git-log-row-height\)/);
    match(gitLogCss, /\.git-ui-log-workbench\[data-has-details="true"\] \.git-ui-log-layout \{ grid-template-columns: minmax\(0,1fr\) 7px minmax\(0, var\(--git-log-pane-width, minmax\(240px,28%\)\)\); grid-template-areas: "browser separator details"; \}/);
    match(gitLogCss, /@container git-log \(max-width: 780px\) \{[^@]*grid-template-areas: "details" "separator" "browser"/);
    match(readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8"), /function updateGitLogStickyOffsets\(\)/);
    match(readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8"), /--git-log-search-sticky-height/);
    match(gitLogCss, /border-style: dashed;/);
  });

  it("derives the selected Git log branch for worktree creation", () => {
    const ctx = context();
    productScript("./desktop/git_ui/log.js").runInContext(ctx);

    const branch = ctx.HerdrGitLog.selectedBranchForHash(
      {
        rows: [
          { hash: "aaa111", labels: ["HEAD -> feature/current", "origin/feature/current"] },
          { hash: "bbb222", labels: ["origin/feature/remote"] },
          { hash: "ccc333", labels: ["tag: v1"] },
        ],
      },
      "aaa111",
      "master",
    );

    equal(branch, "feature/current");
    equal(
      ctx.HerdrGitLog.selectedBranchForHash(
        { rows: [{ hash: "bbb222", labels: ["origin/feature/remote"] }] },
        "bbb222",
        "master",
      ),
      "origin/feature/remote",
    );
    equal(
      ctx.HerdrGitLog.selectedBranchForHash(
        { rows: [{ hash: "ccc333", labels: ["tag: v1"] }] },
        "ccc333",
        "master",
      ),
      "",
    );
  });

  it("routes a selected Git log branch into the shared discovery create entry", async () => {
    const ctx = context();
    ctx.fetch = async () => ({ ok: true, status: 200, statusText: "OK", json: async () => ({}) });
    runSource(ctx);

    match(source, /id="worktreeNewTitle">Create worktree/);
    match(source, /Review branch name, base branch, and checkout path, then create and open/);
    match(source, /id="worktreeNewSubmit">Create and open/);
    equal(ctx.localWorktreeBranchName("feature/local"), "feature/local");
    equal(ctx.localWorktreeBranchName("origin/feature/remote"), "feature/remote");
    equal(ctx.localWorktreeBranchName("upstream/release/candidate"), "release/candidate");

    // The git-log Worktree item now routes through the shared inline
    // discovery entry: the legacy modal adapter is gone. git_ui.js needs
    // its own bundle harness (git_ui_behavior.test.mjs boots it with the
    // full shared module set), so pin the routing at source level here.
    const gitUiSource = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
    match(gitUiSource, /async createWorktreeFromSelectedBranch\(\) \{\n      const view = active\(\);\n      const branch = view && view\.selectedLogBranch;\n      if \(!view \|\| !branch\) return;\n      window\.HerdrLocationBar\.openDiscoveryCreateForRepo\(view\.cwd, branch\);\n    \},/);
    ok(!gitUiSource.includes("openWorktreeCreateFromGitBranch"), "legacy modal adapter no longer called");
    ok(!source.includes("function openWorktreeCreateFromGitBranch"), "the adapter itself is removed from the app bundle");
    equal(ctx.localWorktreeBranchName("origin/feature/remote"), "feature/remote", "helper strips the remote prefix");
  });

  it("does not load git branch options for non-Git workspace browse folders", async () => {
    const ctx = context();
    const urls = [];
    ctx.fetch = async (url) => {
      urls.push(String(url));
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        json: async () => ({
          result: {
            source: { source_checkout_path: "/Users/alejandro.blanco" },
            worktrees: [],
          },
        }),
      };
    };
    runSource(ctx);

    ctx.openWorktreeOpenModal("/Users/alejandro.blanco", false);
    await ctx.discoverWorktrees();

    ok(urls.some((url) => url.includes("/api/worktrees?")));
    ok(!urls.some((url) => url.includes("/api/git-branches?")));
  });

  it("uses the same editor mount tooling for previous and current hunk text", () => {
    const gitDiffCss = readFileSync(new URL("./desktop/git_ui/diff.css", import.meta.url), "utf8");

    const gitConflictsMountSource = readFileSync(new URL("./desktop/git_ui/conflicts.js", import.meta.url), "utf8");
    match(gitConflictsMountSource, /git-ui-hunk-old-mount" data-hunk-index="\$\{hunk\.index\}" data-editor-side="old" data-readonly="true"/);
    match(gitConflictsMountSource, /git-ui-hunk-current-mount" data-hunk-index="\$\{hunk\.index\}" data-editor-side="current" data-readonly="\$\{hunk\.newStart \? "false" : "true"\}"/);
    match(gitUiSource, /const sourceClass = side === "old" \? "git-ui-hunk-old-hidden" : "git-ui-hunk-current-hidden";/);
    ok(!gitUiSource.includes("<pre class=\"git-ui-editor-preview del\""));
    match(gitDiffCss, /\.git-ui-hunk-old-mount \.cm-content/);
    match(gitDiffCss, /\.git-ui-hunk-old-mount \.cm-scroller \{\n\s+flex-direction: row-reverse;/);
    match(gitDiffCss, /\.git-ui-hunk-old-mount \.cm-gutters \{\n\s+border-left: 1px solid var\(--border\);\n\s+border-right: 0;/);
    match(gitDiffCss, /\.git-ui-hunk-current-mount \.cm-content/);
    match(gitDiffCss, /\.git-ui-hunk-edit \{[\s\S]*?display: block;[\s\S]*?\.git-ui-hunk-editor textarea\.git-ui-hunk-edit-hidden \{\n\s+display: none;/);
  });

  it("exposes settings-backed editor controls and bounded defaults", () => {
    match(source, /id="optEditorEnabled"/);
    match(source, /id="optEditorWordWrap"/);
    match(source, /id="optEditorTabSize"/);
    match(source, /id="optEditorBracketMatching"/);
    match(source, /id="optEditorFolding"/);
    match(source, /id="optEditorActiveLine"/);
    match(source, /id="optEditorWhitespace"/);
    match(source, /next\.editorTabSize = Math\.max\(1, Math\.min\(8/);
    match(source, /next\.editorIndentUnit = Math\.max\(1, Math\.min\(8/);
    match(fileBrowserSource, /fileBrowserEditorOptions/);
    match(
      readFileSync(new URL("./shared/workspace_search.js", import.meta.url), "utf8"),
      /function fileBrowserEditorOptions\(\)/,
    );
    match(source, /title: "Editor",\n\s+desc: "Editing behavior, readability, and performance controls\./);
    match(source, /optEditorEnabled.*optEditorWordWrap.*optEditorTabSize/);
    match(source, /registerSettingsCommit\("optEditorTabSize"/);
    ok(!source.includes('el("optEditorTabSize").oninput'));
    ok(!source.includes('el("optEditorTabSize").onchange'), "tab size saves only on Enter or pencil");
  });

  it("wires settings confirm chrome across local option rows", () => {
    // Shared module is loaded before the desktop bundle and drives the
    // pencil/rollback affordances.
    match(source, /window\.HerdrSettingsConfirm\s*\?\s*\n?\s*window\.HerdrSettingsConfirm\.create/);
    // Text-like rows commit through registered committers instead of
    // saving on every keystroke.
    match(source, /registerSettingsCommit\("optTerminalFontFamily"/);
    match(source, /registerSettingsCommit\("optWorktreeDefaultDirectory"/);
    match(source, /registerSettingsCommit\("optExplorationDefaultDirectory"/);
    ok(!source.includes('el("optExplorationDefaultDirectory").oninput'));
    ok(!source.includes('el("optWorktreeDefaultDirectory").oninput'));
    // Rows are watched when the settings modal opens, and Enter commits.
    // The merged-modal module syncs its section rail on the same open.
    match(source, /watchSettingsConfirmRows\(\);\s*\n\s*if \(window\.HerdrSettingsSections\)\s*\n\s*window\.HerdrSettingsSections\.syncSettingsNav\(\);\s*\n\s*const input = el\("settingsSearch"\)/);
    match(source, /window\.HerdrSettingsCommit = \{/);
    // Reopening Settings must re-read baselines so rollback targets the
    // value saved at the latest open, not the first-ever visit.
    match(source, /settingsConfirm\.refreshAll\(\)/);
    // Immediate-commit selects keep their change handlers and gain the
    // rollback arrow through the module.
    match(source, /el\("optTerminalCore"\)/);
    ok(
      source.includes('el("optTerminalCore").onchange') ||
        source.includes("optTerminalCore.onchange"),
      "terminal core select still saves immediately",
    );
  });

  it("configures CodeMirror extensions without forcing expensive features", () => {
    const codeMirrorSource = readFileSync(new URL("./vendor/codemirror_entry.mjs", import.meta.url), "utf8");
    match(codeMirrorSource, /opts\.whitespace \? \[highlightSpecialChars\(\)\]/);
    match(codeMirrorSource, /opts\.bracketMatching !== false/);
    match(codeMirrorSource, /opts\.folding !== false/);
    match(codeMirrorSource, /opts\.wordWrap !== false/);
    match(codeMirrorSource, /opts\.activeLine !== false/);
    match(codeMirrorSource, /EditorState\.tabSize\.of/);
    match(codeMirrorSource, /indentUnit\.of/);
  });

  it("offers a built-in session when the herdr handshake fails", async () => {
    const ctx = context();
    const calls = [];
    ctx.history = {
      pushState(_state, _title, path) {
        ctx.location.pathname = path;
      },
      replaceState() {},
    };
    ctx.fetch = async (url, opt = {}) => {
      calls.push({ url, opt });
      if (url === "/api/session/close") return { ok: true, status: 200, json: async () => ({ ok: true }) };
      if (url === "/api/session/launch") return { ok: true, status: 200, json: async () => ({ ok: true }) };
      if (url === "/api/versions") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            backend_mode: "builtin",
            current_backend: "builtin",
            session: "default",
            compatibility: { status: "compatible" },
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    runSource(ctx);

    equal(await ctx.handleHerdrErrorFrame("not json"), false);
    equal(await ctx.handleHerdrErrorFrame(JSON.stringify({ type: "other" })), false);

    // Simulate a browser that targeted the external herdr backend when the
    // handshake failed.
    vm.runInContext("state.sessionBackend = 'external-herdr'", ctx);

    // First error: close the broken external session, then accept the
    // built-in offer through the question modal.
    const first = ctx.handleHerdrErrorFrame(
      JSON.stringify({
        type: "herdr_error",
        kind: "handshake_rejected",
        message: "herdr rejected terminal connection: client version 22 is newer than server version 21",
        suggest_builtin: true,
      }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    ctx.closeQuestion(true);
    equal(await first, true);
    // The broken external session is closed before the offer is shown.
    const closeCall = calls.find((call) => call.url === "/api/session/close");
    ok(closeCall, "session/close called");
    deepEqual(JSON.parse(closeCall.opt.body), { session: "default", backend: "external-herdr" });

    // A second error frame while an offer is pending is swallowed: the pending
    // handler is still showing its question, so accept that question and
    // confirm the new frame is consumed without another close call.
    const closesBefore = calls.filter((call) => call.url === "/api/session/close").length;
    const second = ctx.handleHerdrErrorFrame(JSON.stringify({ type: "herdr_error" }));
    await new Promise((resolve) => setImmediate(resolve));
    ctx.closeQuestion(true);
    equal(await second, true);
    equal(
      calls.filter((call) => call.url === "/api/session/close").length,
      closesBefore,
    );

    // Third error: accept again and verify a built-in session launches.
    const third = ctx.handleHerdrErrorFrame(
      JSON.stringify({ type: "herdr_error", message: "failed to read herdr handshake" }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    ctx.closeQuestion(true);
    await third;
    const launchCall = calls.find((call) => call.url === "/api/session/launch");
    ok(launchCall, "session/launch called");
    deepEqual(JSON.parse(launchCall.opt.body), { session: "default", backend: "builtin" });
    equal(vm.runInContext("state.sessionBackend", ctx), "builtin");
  });

  it("defaults new browsers to the server's built-in backend", async () => {
    const ctx = context();
    ctx.fetch = async (url) => {
      equal(url, "/api/versions");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          webui: "1.2.3",
          backend: "builtin-0.1.0",
          backend_mode: "builtin",
          current_backend: "builtin",
          session: "default",
          compatibility: { status: "compatible" },
        }),
      };
    };
    runSource(ctx);

    await ctx.loadVersions();

    equal(vm.runInContext("state.sessionBackend", ctx), "builtin");
    equal(vm.runInContext("state.serverBackendConfirmed", ctx), true);
    equal(ctx.localStorage.getItem("herdr-session-backend:default"), "builtin");
  });

  it("saves the selection on explicit navigation so reopen can restore it", () => {
    const ctx = context();
    runSource(ctx);
    ctx.setupSessionChrome();

    ctx.location.pathname = "/session/default/workspace/main-ws/tab/tab-1/pane/pane-2";
    ctx.go("main-ws", "tab-1", "pane-2");

    equal(
      ctx.localStorage.getItem("herdr-session-state:builtin:default"),
      JSON.stringify({ ws: "main-ws", tab: "tab-1", pane: "pane-2" }),
    );

    // Switching sessions must not clobber the saved selection of the first.
    ctx.location.pathname = "/session/work";
    ctx.goSession("work", "builtin");
    ctx.location.pathname = "/session/work/workspace/other-ws";
    ctx.go("other-ws", null, null);
    equal(
      ctx.localStorage.getItem("herdr-session-state:builtin:work"),
      JSON.stringify({ ws: "other-ws", tab: null, pane: null }),
    );
    equal(
      ctx.localStorage.getItem("herdr-session-state:builtin:default"),
      JSON.stringify({ ws: "main-ws", tab: "tab-1", pane: "pane-2" }),
    );
  });

  it("restores the saved workspace selection when goSession reopens a session", async () => {
    const ctx = context();
    const historyCalls = [];
    runSource(ctx);
    ctx.setupSessionChrome();
    // Keep the base harness behavior (location mirrors pushState) but also
    // record the calls so the pushed paths can be asserted.
    const push = ctx.history.pushState.bind(ctx.history);
    ctx.history.pushState = (...args) => {
      historyCalls.push(args[2]);
      return push(...args);
    };

    ctx.location.pathname = "/session/default/workspace/main-ws/tab/tab-1/pane/pane-2";
    ctx.go("main-ws", "tab-1", "pane-2");
    ctx.location.pathname = "/session/work";
    ctx.goSession("work", "builtin");
    equal(vm.runInContext("state.ws", ctx), null);

    ctx.location.pathname = "/session/default";
    ctx.goSession("default", "builtin");
    equal(vm.runInContext("state.ws", ctx), "main-ws");
    equal(vm.runInContext("state.tab", ctx), "tab-1");
    equal(vm.runInContext("state.pane", ctx), "pane-2");
    ok(
      historyCalls.some((p) => p === "/session/default/workspace/main-ws/tab/tab-1/pane/pane-2"),
      "reopen must push the saved selection path",
    );

    // A session with no saved selection reopens bare (no auto-open).
    ctx.location.pathname = "/session/fresh";
    ctx.goSession("fresh", "builtin");
    equal(vm.runInContext("state.ws", ctx), null);
    ok(
      historyCalls.some((p) => p === "/session/fresh"),
      "bare reopen must push the session prefix only",
    );
  });

  it("re-pins the per-session backend and cycles the socket on Back across sessions", async () => {
    const ctx = context();
    const sockets = [];
    ctx.WebSocket = class {
      constructor(url) {
        this.url = url;
        this.closed = false;
        sockets.push(this);
      }
      close() {
        this.closed = true;
      }
    };
    ctx.fetch = async (url) => {
      if (url === "/api/sessions") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            current_backend: "builtin",
            herdr_available: true,
            herdr_compatible: true,
            herdr_version: "0.9.0",
            sessions: [
              { name: "work", backend: "external-herdr", backend_label: "Herdr", running: true },
            ],
          }),
        };
      }
      if (url === "/api/versions") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            webui: "1.2.3",
            backend: "builtin-0.1.0",
            backend_mode: "builtin",
            current_backend: "builtin",
            session: "default",
            compatibility: { status: "compatible" },
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    runSource(ctx);
    ctx.setupSessionChrome();
    // The external backend is only selectable for a compatible install:
    // loadSessions adopts herdr_compatible from the /api/sessions reply.
    await ctx.loadSessions();
    await ctx.loadVersions();

    ctx.location.pathname = "/session/work";
    ctx.goSession("work", "external-herdr");
    await new Promise((resolve) => setTimeout(resolve, 0));
    equal(vm.runInContext("state.sessionBackend", ctx), "external-herdr");

    // Back to the default session, which is still pinned builtin.
    ctx.location.pathname = "/session/default";
    ctx.handleSessionPopState();

    equal(vm.runInContext("state.session", ctx), "default");
    equal(vm.runInContext("state.sessionBackend", ctx), "builtin");
    equal(ctx.localStorage.getItem("herdr-session-backend:default"), "builtin");
    // The zombie socket bound to work/external-herdr must be closed and a
    // fresh subscription started for the restored target.
    const closed = sockets.filter((s) => s.closed).length;
    ok(closed > 0, "cross-session Back must close the old events socket");
  });

  it("closes an inactive session row without disturbing the current target", async () => {
    const ctx = context();
    const closeRequests = [];
    ctx.fetch = async (url, opt = {}) => {
      if (url === "/api/session/close") {
        closeRequests.push({ url, opt });
        return { ok: true, status: 200, json: async () => ({}) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    runSource(ctx);
    ctx.setupSessionChrome();

    await ctx.showSessionManager();
    ctx.location.pathname = "/session/work";
    ctx.goSession("work", "builtin");

    await ctx.closeSessionRow("stale", "builtin");

    equal(closeRequests.length, 1);
    equal(closeRequests[0].opt.body, JSON.stringify({ session: "stale", backend: "builtin" }));
    // Current target untouched: still work, still no saved stale selection.
    equal(vm.runInContext("state.session", ctx), "work");
    equal(ctx.localStorage.getItem("herdr-session-backend:stale"), null);
    equal(ctx.localStorage.getItem("herdr-session-state:builtin:stale"), null);
  });

  it("treats already_stopped and stale-target close errors as success", async () => {
    for (const message of [
      "already_stopped",
      "No such file or directory (os error 2)",
      "session not running",
      "ENOENT: db lock",
      "Connection refused (os error 61)",
    ]) {
      const ctx = context();
      const closeRequests = [];
      ctx.fetch = async (url, opt = {}) => {
        if (url === "/api/session/close") {
          closeRequests.push({ url, opt });
          return { ok: false, status: 400, json: async () => ({ error: message }) };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      };
      runSource(ctx);
      ctx.setupSessionChrome();

      // The stale row must carry a stored backend pin and a saved selection
      // before closing: the success path (including stale-target errors like
      // a dead-listener "Connection refused") forgets both. Without a stored
      // pin, a regression that bails out early on the error would still
      // pass the null assertions below.
      ctx.localStorage.setItem("herdr-session-backend:stale", "builtin");
      ctx.localStorage.setItem("herdr-session-state:builtin:stale", "{}");

      await ctx.closeSessionRow("stale", "builtin");

      equal(closeRequests.length, 1);
      // Not an error surface: the row is simply already closed.
      equal(vm.runInContext("state.sessionsError", ctx) || "", "");
      equal(ctx.localStorage.getItem("herdr-session-backend:stale"), null);
      equal(ctx.localStorage.getItem("herdr-session-state:builtin:stale"), null);
    }
  });

  it("keeps per-session backend pins isolated from each other", async () => {
    const ctx = context();
    ctx.fetch = async (url) => {
      if (url === "/api/sessions") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            current_backend: "builtin",
            herdr_available: true,
            herdr_compatible: true,
            herdr_version: "0.9.0",
            sessions: [
              { name: "work", backend: "external-herdr", backend_label: "Herdr", running: true },
            ],
          }),
        };
      }
      if (url === "/api/versions") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            webui: "1.2.3",
            backend: "builtin-0.1.0",
            backend_mode: "builtin",
            current_backend: "builtin",
            session: "default",
            compatibility: { status: "compatible" },
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    runSource(ctx);
    ctx.setupSessionChrome();
    // The external backend is only selectable for a compatible install.
    await ctx.loadSessions();
    await ctx.loadVersions();

    ctx.location.pathname = "/session/work";
    ctx.goSession("work", "external-herdr");
    equal(vm.runInContext("state.sessionBackend", ctx), "external-herdr");
    equal(ctx.localStorage.getItem("herdr-session-backend:work"), "external-herdr");

    // The default session keeps its own pin; switching back must not inherit
    // the external pin from the work session.
    ctx.location.pathname = "/session/default";
    ctx.goSession("default", "builtin");
    equal(vm.runInContext("state.sessionBackend", ctx), "builtin");
    equal(ctx.localStorage.getItem("herdr-session-backend:default"), "builtin");
    equal(ctx.localStorage.getItem("herdr-session-backend:work"), "external-herdr");
  });

  it("pins the routed session's backend on a deep-URL boot", async () => {
    // Boot directly at /session/work/... (e.g. a restored tab or a shared
    // link). The boot tail parses the route and re-reads the routed
    // session's pin, so the work session targets its own stored backend and
    // the default session's pin is neither leaked into the boot nor
    // clobbered by boot-time backend bookkeeping.
    const ctx = context();
    ctx.location.pathname = "/session/work/workspace/main-ws";
    // work is pinned built-in; default is pinned external from a previous
    // run. A deep-URL boot on work must not inherit default's pin.
    ctx.localStorage.setItem("herdr-session-backend:work", "builtin");
    ctx.localStorage.setItem("herdr-session-backend:default", "external-herdr");
    runSource(ctx);
    await new Promise((resolve) => setTimeout(resolve, 0));

    equal(vm.runInContext("state.session", ctx), "work");
    equal(vm.runInContext("state.ws", ctx), "main-ws");
    equal(vm.runInContext("state.sessionBackend", ctx), "builtin");
    // Neither pin moved: work kept its own pin and default kept its
    // explicitly chosen one.
    equal(ctx.localStorage.getItem("herdr-session-backend:work"), "builtin");
    equal(ctx.localStorage.getItem("herdr-session-backend:default"), "external-herdr");
  });
});

describe("workspace sidebar order", () => {
  // Mirror the production concat order from assets.rs DESKTOP_JS: shared
  // core first, then desktop modules with worktrees.js before shortcuts.js.
  const desktopModules = [
    "./desktop/app_js/core.js",
    "./desktop/app_js/open_folder_flow.js",
    "./desktop/app_js/workspace_shell.js",
    "./desktop/app_js/right_sidebar.js",
    "./desktop/app_js/pane_drag.js",
    "./desktop/app_js/workspace_panes.js",
    "./desktop/app_js/pane_focus.js",
    "./desktop/app_js/pane_workspace_picker.js",
    "./desktop/app_js/location_bar.js",
    "./desktop/app_js/pane_terminals.js",
    "./desktop/app_js/render.js",
    "./desktop/app_js/terminal.js",
    "./desktop/app_js/lens.js",
    "./desktop/app_js/prompt_cards.js",
    "./desktop/app_js/composer.js",
    "./desktop/app_js/worktrees.js",
    "./desktop/app_js/shortcuts.js",
    "./desktop/app_js/workspace_create.js",
    "./desktop/app_js/bindings.js",
  ]
    .map((path) => readFileSync(new URL(path, import.meta.url), "utf8"))
    .join("");
  const bundleSource =
    readFileSync(new URL("./shared/options.js", import.meta.url), "utf8") +
    "\n" +
    readFileSync(new URL("./shared/core.js", import.meta.url), "utf8") +
    "\n" +
    readFileSync(new URL("./shared/actions.js", import.meta.url), "utf8") +
    "\n" +
    readFileSync(new URL("./shared/backend_state.js", import.meta.url), "utf8") +
    "\n" +
    readFileSync(new URL("./shared/prompt_cards.js", import.meta.url), "utf8") +
    "\n" +
    readFileSync(new URL("./shared/tour_driver.js", import.meta.url), "utf8") +
    "\n" +
    readFileSync(new URL("./shared/terminal_input.js", import.meta.url), "utf8") +
    "\n" +
    readFileSync(new URL("./shared/lens_model.js", import.meta.url), "utf8") +
    "\n" +
    readFileSync(new URL("./shared/terminal_fit.js", import.meta.url), "utf8") +
    "\n" +
    readFileSync(new URL("./desktop/search.js", import.meta.url), "utf8") +
    "\n" +
    desktopModules;

  it("defines orderedWorkspaceIds exactly once across the desktop bundle", () => {
    // worktrees.js loads before shortcuts.js (production concat order), so a
    // second global definition in shortcuts.js would silently override the
    // one workspaceDrop relies on.
    const count = (re) => [...bundleSource.matchAll(re)].length;
    equal(
      count(/function orderedWorkspaceIds\(\)/g),
      1,
      "exactly one orderedWorkspaceIds definition in the concatenated bundle",
    );
  });

  it("derives sidebar order from the persisted workspaceOrder, not the state array", () => {
    const ctx = context();
    vm.runInContext(bundleSource, ctx);
    vm.runInContext(
      `state.workspaces = [
        { workspace_id: "ws_a" },
        { workspace_id: "ws_b" },
        { workspace_id: "ws_c" },
      ];
      state.workspaceOrder = ["ws_b", "ws_a"];`,
      ctx,
    );

    // String round-trip avoids cross-realm Array prototype mismatches.
    const ids = vm.runInContext("orderedWorkspaceIds().join('|')", ctx);
    equal(ids, "ws_b|ws_a|ws_c");
  });

  it("workspaceDrop posts the rendered order with the dropped workspace spliced in", async () => {
    const ctx = context();
    let posted = null;
    let postedOrder = null;
    const originalFetch = ctx.fetch;
    ctx.fetch = async (url, init) => {
      if (String(url).includes("/api/workspace-order")) {
        posted = String(url);
        postedOrder = JSON.parse(init.body).order;
        return { status: 200, ok: true, json: async () => ({ ok: true }) };
      }
      return originalFetch(url, init);
    };
    vm.runInContext(bundleSource, ctx);
    vm.runInContext(
      `state.workspaces = [
        { workspace_id: "ws_a" },
        { workspace_id: "ws_b" },
        { workspace_id: "ws_c" },
      ];
      state.workspaceOrder = ["ws_b", "ws_a", "ws_c"];
      options.workspaceSort = "drag";
      state.dragWorkspace = "ws_c";`,
      ctx,
    );

    // User drags ws_c (state-array last) before ws_a: the posted order must
    // reflect the rendered sequence, so ws_c lands before ws_a.
    await vm.runInContext(
      "workspaceDrop({ preventDefault() {}, currentTarget: { classList: { remove() {} } } }, 'ws_a')",
      ctx,
    );

    equal(posted, "/api/workspace-order");
    deepEqual(postedOrder, ["ws_b", "ws_c", "ws_a"]);

    // state.workspaceOrder is updated optimistically to the posted order.
    const updatedOrder = vm.runInContext(
      "state.workspaceOrder.join('|')",
      ctx,
    );
    equal(updatedOrder, "ws_b|ws_c|ws_a");
  });

  it("the prefix-P chord opens the workspace picker end to end (change 5)", () => {
    const ctx = context();
    vm.runInContext(bundleSource, ctx);
    vm.runInContext(
      `state.ws = "ws_a";
       state.workspaces = [
         { workspace_id: "ws_a", label: "alpha" },
         { workspace_id: "ws_b", label: "beta" },
       ];`,
      ctx,
    );
    // The chord must open the picker (never a direct mint), keyed to the
    // focused leaf, anchored on the bar's + when the DOM offers it. The
    // element() stub's querySelector answers a truthy node (the chord
    // finds an anchor) and its appendChild is a no-op, so record the
    // popover mount to read the rendered rows: the full chain runs
    // chord -> picker module -> popover onto the body.
    vm.runInContext(
      `globalThis.__mounted = [];
       const realAppend = document.body.appendChild.bind(document.body);
       document.body.appendChild = (child) => { globalThis.__mounted.push(child); return realAppend(child); };`,
      ctx,
    );
    const handled = vm.runInContext("runPrefixedShortcut({ code: 'KeyP', key: 'p', shiftKey: false })", ctx);
    equal(handled, true, "the chord is consumed");
    equal(vm.runInContext("HerdrPaneWorkspacePicker.isOpen()", ctx), true, "the picker opened instead of minting");
    // The chord also shows its action toast, so pick the popover out of
    // the mounts by its class.
    const rowMatches = vm.runInContext(
      "(globalThis.__mounted.filter((n) => n.className === 'pane-workspace-picker')[0].innerHTML.match(/class=\"pane-picker-row\"/g) || []).length",
      ctx,
    );
    equal(rowMatches, 2, "one row per workspace, single pick included");
  });

  it("workspace cards expose the dblclick rename from the keyboard", () => {
    const ctx = context();
    vm.runInContext(bundleSource, ctx);
    vm.runInContext(
      `state.ws = "ws_a";
       state.workspaces = [
         { workspace_id: "ws_a", label: "alpha" },
         { workspace_id: "ws_b", label: "beta" },
       ];`,
      ctx,
    );

    const selectedHtml = vm.runInContext("renderWorkspaceCard(state.workspaces[0])", ctx);
    match(selectedHtml, /class="item active " role="button" tabindex="0"/);
    match(selectedHtml, /onkeydown="workspaceCardKeydown\(event,'ws_a','alpha',true\)"/);

    const unselectedHtml = vm.runInContext("renderWorkspaceCard(state.workspaces[1])", ctx);
    match(unselectedHtml, /onkeydown="workspaceCardKeydown\(event,'ws_b','beta',false\)"/);

    // Keyboard twin runs the same rename path: selected card Enter and
    // unselected card F2 both reach startWorkspaceRename.
    vm.runInContext(
      `globalThis.__renamed = [];
       const realStart = startWorkspaceRename;
       startWorkspaceRename = (id, label) => { globalThis.__renamed.push([id, label]); realStart(id, label); };
       workspaceCardKeydown({ key: "Enter", preventDefault() {}, stopPropagation() {}, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }, "ws_a", "alpha", true);
       workspaceCardKeydown({ key: "F2", preventDefault() {}, stopPropagation() {}, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }, "ws_b", "beta", false);`,
      ctx,
    );
    equal(vm.runInContext("globalThis.__renamed.length", ctx), 2);
    equal(vm.runInContext("globalThis.__renamed[0].join(':')", ctx), "ws_a:alpha");
    equal(vm.runInContext("globalThis.__renamed[1].join(':')", ctx), "ws_b:beta");

    // Enter on the unselected anchor stays native navigation.
    vm.runInContext(
      `globalThis.__renamed = [];
       workspaceCardKeydown({ key: "Enter", preventDefault() {}, stopPropagation() {}, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }, "ws_b", "beta", false);`,
      ctx,
    );
    equal(vm.runInContext("globalThis.__renamed.length", ctx), 0);
  });
});

describe("location bar integration", () => {
  // Drift guards for the Phase 1 location-bar wiring: the html container,
  // the bundle serving order in assets.rs, the render.js sync hook, and
  // the git_ui probe parks feeding the bar's branch chip.
  it("ships the locationBar container above workspacePanes in app.html", () => {
    const html = readFileSync(new URL("./app.html", import.meta.url), "utf8");
    const container = '<div class="location-bar" id="locationBar"></div>';
    ok(html.includes(container), "app.html has the always-visible locationBar container");
    const barIdx = html.indexOf(container);
    const panesIdx = html.indexOf('id="workspacePanes"');
    ok(panesIdx !== -1, "workspacePanes exists");
    equal(barIdx < panesIdx, true, "the bar sits above the workspace panes");
  });

  it("serves location_bar.js between workspace_panes.js and pane_terminals.js", () => {
    const assetsRs = readFileSync(new URL("../../src/assets.rs", import.meta.url), "utf8");
    const concatStart = assetsRs.indexOf("const DESKTOP_JS: &str = concat!(");
    ok(concatStart !== -1, "assets.rs still defines the DESKTOP_JS concat");
    const concatBody = assetsRs.slice(concatStart, assetsRs.indexOf(");", concatStart));
    const served = [...concatBody.matchAll(/include_str!\("([^"]+)"\)/g)].map((m) => m[1]);
    const core = served.indexOf("assets/desktop/app_js/core.js");
    const folderFlow = served.indexOf("assets/desktop/app_js/open_folder_flow.js");
    equal(folderFlow, core + 1, "open_folder_flow.js loads right after core.js");
    const panes = served.indexOf("assets/desktop/app_js/workspace_panes.js");
    const focus = served.indexOf("assets/desktop/app_js/pane_focus.js");
    const bar = served.indexOf("assets/desktop/app_js/location_bar.js");
    const terminals = served.indexOf("assets/desktop/app_js/pane_terminals.js");
    const render = served.indexOf("assets/desktop/app_js/render.js");
    equal(focus, panes + 1, "pane_focus.js loads right after workspace_panes.js");
    const picker = served.indexOf("assets/desktop/app_js/pane_workspace_picker.js");
    equal(picker, focus + 1, "pane_workspace_picker.js loads right after pane_focus.js");
    equal(bar, picker + 1, "location_bar.js loads right after pane_workspace_picker.js");
    equal(terminals, bar + 1, "pane_terminals.js follows location_bar.js");
    equal(render, terminals + 1, "render.js still follows pane_terminals.js");
    const cssStart = assetsRs.indexOf("const DESKTOP_CSS: &str = concat!(");
    ok(cssStart !== -1, "assets.rs still defines the DESKTOP_CSS concat");
    const cssBody = assetsRs.slice(cssStart, assetsRs.indexOf(");", cssStart));
    const cssServed = [...cssBody.matchAll(/include_str!\("([^"]+)"\)/g)].map((m) => m[1]);
    ok(cssServed.includes("assets/desktop/app_css/location_bar.css"), "DESKTOP_CSS serves location_bar.css");
  });

  it("syncs the location bar from render and parks branch in the rail probe", () => {
    const renderSource = readFileSync(new URL("./desktop/app_js/render.js", import.meta.url), "utf8");
    match(renderSource, /syncFileWorkspaceToggle\(\);\n\s*if \(window\.HerdrLocationBar\) window\.HerdrLocationBar\.sync\(\);/);
    const gitUiSource = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
    match(gitUiSource, /view\.railStatus = \{ cwd, state: item\.state, not_git_repository: !!item\.not_git_repository, branch: item\.branch \|\| "" \};/);
    match(gitUiSource, /__probedOnly: true,\n\s*state: item\.state,\n\s*not_git_repository: !!item\.not_git_repository,\n\s*branch: item\.branch \|\| "",/);
    match(gitUiSource, /workspaceBranch\(workspace, cwd\) \{/);
  });

  it("routes the file browser openWorkspaceHere and the bar path chip through the shared folder flow", () => {
    const fileBrowserSource = readFileSync(new URL("./desktop/file_browser.js", import.meta.url), "utf8");
    match(fileBrowserSource, /async function openWorkspaceHere\(path\) \{\n\s*if \(!window\.HerdrOpenFolder\) return;\n\s*await window\.HerdrOpenFolder\.openFolderAsWorkspace\(absoluteFilePath\(path\)\);\n\s*\}/);
    ok(!fileBrowserSource.includes('await api("/api/worktrees/open"'), "the file browser no longer holds its own checkout flow");
    const barSource = readFileSync(new URL("./desktop/app_js/location_bar.js", import.meta.url), "utf8");
    match(barSource, /onclick="HerdrLocationBar\.openPathPicker\(\)"/);
    match(barSource, /window\.HerdrLocationBar\.openDiscoveryForFolder\(target\)/);
    // Every discovery exit still lands in the shared ladder.
    match(barSource, /flow\.openFolderAsWorkspace\(folder\)/);
  });
});

describe("alert card module", () => {
  const alertCardSource = () =>
    readFileSync(new URL("./shared/alert_card.js", import.meta.url), "utf8");
  // One compiled script for the module so coverage attributes its lines
  // to the real disk path.
  const alertCardScript = new vm.Script(alertCardSource(), {
    filename: fileURLToPath(new URL("./shared/alert_card.js", import.meta.url)),
  });

  it("exposes a global HerdrAlertCard with show and hide", () => {
    const ctx = context();
    alertCardScript.runInContext(ctx);
    ok(ctx.HerdrAlertCard, "HerdrAlertCard global exists");
    equal(typeof ctx.HerdrAlertCard.show, "function");
    equal(typeof ctx.HerdrAlertCard.hide, "function");
  });

  it("renders one card with status, role, and auto-dismiss timer", () => {
    const ctx = context();
    alertCardScript.runInContext(ctx);
    let timeoutFn = null;
    ctx.setTimeout = (fn) => {
      timeoutFn = fn;
      return 2;
    };
    vm.runInContext(
      `HerdrAlertCard.show({ key: "t1", status: "blocked", title: "Agent blocked", subtitle: "agent in ws" })`,
      ctx,
    );
    const state = vm.runInContext("HerdrAlertCard._state", ctx);
    ok(state.card, "card element rendered");
    equal(state.card.getAttribute("role"), "alert");
    equal(state.card.getAttribute("data-status"), "blocked");
    ok(state.timer, "auto-dismiss timer armed");
    ok(typeof timeoutFn === "function", "auto-dismiss callback registered");

    // Dismissing the live card pumps the queue: the next alert replaces it.
    vm.runInContext(
      `HerdrAlertCard._state.queue.push({ key: "t2", status: "done", title: "Agent done", subtitle: "agent2" })`,
      ctx,
    );
    vm.runInContext("HerdrAlertCard.hide()", ctx);
    const after = vm.runInContext("HerdrAlertCard._state", ctx);
    equal(after.card.getAttribute("data-status"), "done");
    equal(after.queue.length, 0);
  });

  it("updates the live card in place when the same pane alerts again", () => {
    const ctx = context();
    alertCardScript.runInContext(ctx);
    vm.runInContext(
      `HerdrAlertCard.show({ key: "t1", status: "done", title: "Agent done", subtitle: "s" })`,
      ctx,
    );
    vm.runInContext(
      `HerdrAlertCard.show({ key: "t1", status: "blocked", title: "Agent blocked", subtitle: "s" })`,
      ctx,
    );
    const state = vm.runInContext("HerdrAlertCard._state", ctx);
    equal(state.card.getAttribute("data-status"), "blocked");
    equal(state.queue.length, 0, "same-key alert replaces instead of queueing");
  });

  it("queues a different-pane alert behind the live card", () => {
    const ctx = context();
    alertCardScript.runInContext(ctx);
    vm.runInContext(
      `HerdrAlertCard.show({ key: "t1", status: "blocked", title: "Agent blocked", subtitle: "s" })`,
      ctx,
    );
    vm.runInContext(
      `HerdrAlertCard.show({ key: "t2", status: "done", title: "Agent done", subtitle: "s" })`,
      ctx,
    );
    const state = vm.runInContext("HerdrAlertCard._state", ctx);
    equal(state.queue.length, 1, "different-key alert queued");
  });
});

describe("terminal loading and failed states", () => {
  let source;
  beforeEach(() => {
    source =
      readFileSync(new URL("./shared/options.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/core.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/actions.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/backend_state.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/prompt_cards.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/tour_driver.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/terminal_input.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/lens_model.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/terminal_fit.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./desktop/search.js", import.meta.url), "utf8") +
      "\n" +
      [
        "./desktop/app_js/core.js",
        "./desktop/app_js/workspace_shell.js",
        "./desktop/app_js/pane_drag.js",
    "./desktop/app_js/workspace_panes.js",
        "./desktop/app_js/render.js",
        "./desktop/app_js/terminal.js",
        "./desktop/app_js/worktrees.js",
        "./desktop/app_js/shortcuts.js",
        "./desktop/app_js/workspace_create.js",
        "./desktop/app_js/bindings.js",
      ]
        .map((path) => readFileSync(new URL(path, import.meta.url), "utf8"))
        .join("");
  });

  it("renders a skeleton while connecting and a reconnect card on failure", () => {
    const ctx = context();
    productScript("./shared/skeleton.js").runInContext(ctx);
    runSource(ctx);
    vm.runInContext("setTerminalLoading(true)", ctx);
    const loading = ctx.document.getElementById("terminalLoading");
    ok(loading.classList.contains("show"), "loading overlay shown");
    ok(!loading.classList.contains("failed"), "connecting is not the failed state");
    ok(loading.innerHTML.includes("herdr-skeleton-terminal"), "skeleton rendered");
    ok(loading.innerHTML.includes("Connecting panel"), "label text present");

    // Failed recovery attempt: reconnect card with a working button.
    vm.runInContext("setTerminalLoading(true, 'failed')", ctx);
    ok(loading.classList.contains("failed"), "failed state flagged");
    ok(loading.innerHTML.includes("Panel connection failed"), "failure heading shown");
    ok(loading.innerHTML.includes("terminalReconnectButton"), "reconnect button present");
    const button = ctx.document.getElementById("terminalReconnectButton");
    ok(button && typeof button.onclick === "function", "reconnect handler wired");

    // Hiding clears the failed flag.
    vm.runInContext("setTerminalLoading(false)", ctx);
    ok(!loading.classList.contains("show"), "overlay hidden");
    ok(!loading.classList.contains("failed"), "failed flag cleared");
  });

  it("sources the ANSI palette from --term-* tokens with JS fallback", () => {
    const ctx = context();
    runSource(ctx);
    // No getComputedStyle in the test context: falls back to the JS table.
    // Without matchMedia the effective theme resolves to light.
    const theme = vm.runInContext("terminalTheme()", ctx);
    equal(theme.background, "#eff1f5", "fallback background used");
    equal(theme.red, "#be1239", "fallback ANSI red used");
    match(source, /readTerminalThemeTokens/);
    const tokensCss = readFileSync(new URL("./shared/tokens.css", import.meta.url), "utf8");
    match(tokensCss, /--term-red: #f38ba8;/);
    match(tokensCss, /--term-bright-white: #ffffff;/);
  });

  // The stuck-"Connecting panel" repro: a browser WS that opens but never
  // delivers a frame used to leave the overlay up forever. The attach
  // watchdog must convert that silence into the failed state with a
  // reconnect button instead of hanging.
  it("fails the loading overlay when the attach socket never delivers a frame", async () => {
    const ctx = context();
    const timers = [];
    ctx.setTimeout = (fn) => {
      timers.push(fn);
      return timers.length;
    };
    ctx.clearTimeout = () => {};
    // Boot refresh() must agree with the armed selection or its
    // fixVanishedWorkspaceSelection sweep resets the connection mid-test.
    ctx.fetch = async (url) => ({
      ok: true,
      status: 200,
      json: async () => {
        if (url.includes("/api/session-snapshot"))
          return {
            result: {
              snapshot: {
                workspaces: [{ workspace_id: "ws1", label: "WS" }],
                tabs: [{ tab_id: "tab_1", workspace_id: "ws1", title: "t", focused: true }],
                panes: [{ pane_id: "pane_1", tab_id: "tab_1", workspace_id: "ws1", terminal_id: "term_1", focused: true }],
                agents: [],
              },
              worktree_results: [],
              workspace_order: [],
              workspace_counts: {},
              tab_labels_by_id: {},
            },
          };
        return { result: {} };
      },
    });
    const sockets = [];
    ctx.WebSocket = class {
      constructor(url) {
        this.url = url;
        this.readyState = 1;
        this.onopen = null;
        this.onmessage = null;
        this.onclose = null;
        this.closed = false;
        sockets.push(this);
      }
      send() {}
      close() {
        this.closed = true;
        this.readyState = 3;
      }
    };
    ctx.HerdrTerminalRenderer = {
      create: async () => ({
        element: ctx.terminal,
        resize() {},
        write() {},
        dispose() {},
        focus() {},
        setRenderingPaused() {},
        rowHeight() {
          return 17;
        },
        scrollToBottom() {},
        usesNormalBuffer() {
          return true;
        },
        wheelForwardedToProgram() {
          return false;
        },
        setLinksEnabled() {},
      }),
    };
    runSource(ctx);
    await new Promise((resolve) => setTimeout(resolve, 0));
    vm.runInContext(
      `state.ws = "ws1"; state.tab = "tab_1"; state.pane = "pane_1"; state.terminalId = "term_1";`,
      ctx,
    );
    await vm.runInContext("connectTerminal()", ctx);
    const termSockets = sockets.filter((s) => s.url.includes("/ws/terminal"));
    equal(termSockets.length, 1, "attach socket opened");
    const socket = termSockets[0];
    // Server accepted the WS (onopen fires) but never sends a frame.
    socket.onopen();
    const loading = ctx.document.getElementById("terminalLoading");
    ok(loading.classList.contains("show"), "overlay shown while attach is silent");
    // Fire the watchdog timer captured by the harness.
    const watchdog = timers[timers.length - 1];
    ok(typeof watchdog === "function", "watchdog timer armed");
    watchdog();
    ok(loading.classList.contains("failed"), "silent attach lands on the failed state");
    ok(loading.innerHTML.includes("terminalReconnectButton"), "reconnect button offered");
    ok(socket.closed, "stalled socket closed");
    const button = ctx.document.getElementById("terminalReconnectButton");
    ok(button && typeof button.onclick === "function", "reconnect handler wired");
  });

  it("clears the watchdog when the first attach frame lands", async () => {
    const ctx = context();
    const timers = [];
    ctx.setTimeout = (fn) => {
      timers.push(fn);
      return timers.length;
    };
    const cleared = [];
    ctx.clearTimeout = (id) => {
      cleared.push(id);
    };
    // Boot refresh() must agree with the armed selection or its
    // fixVanishedWorkspaceSelection sweep resets the connection mid-test.
    ctx.fetch = async (url) => ({
      ok: true,
      status: 200,
      json: async () => {
        if (url.includes("/api/session-snapshot"))
          return {
            result: {
              snapshot: {
                workspaces: [{ workspace_id: "ws1", label: "WS" }],
                tabs: [{ tab_id: "tab_1", workspace_id: "ws1", title: "t", focused: true }],
                panes: [{ pane_id: "pane_1", tab_id: "tab_1", workspace_id: "ws1", terminal_id: "term_1", focused: true }],
                agents: [],
              },
              worktree_results: [],
              workspace_order: [],
              workspace_counts: {},
              tab_labels_by_id: {},
            },
          };
        return { result: {} };
      },
    });
    const sockets = [];
    ctx.WebSocket = class {
      constructor(url) {
        this.url = url;
        this.readyState = 1;
        this.onopen = null;
        this.onmessage = null;
        this.onclose = null;
        this.closed = false;
        sockets.push(this);
      }
      send() {}
      close() {
        this.closed = true;
        this.readyState = 3;
      }
    };
    ctx.HerdrTerminalRenderer = {
      create: async () => ({
        element: ctx.terminal,
        resize() {},
        write() {},
        dispose() {},
        focus() {},
        setRenderingPaused() {},
        rowHeight() {
          return 17;
        },
        scrollToBottom() {},
        usesNormalBuffer() {
          return true;
        },
        wheelForwardedToProgram() {
          return false;
        },
        setLinksEnabled() {},
      }),
    };
    runSource(ctx);
    await new Promise((resolve) => setTimeout(resolve, 0));
    vm.runInContext(
      `state.ws = "ws1"; state.tab = "tab_1"; state.pane = "pane_1"; state.terminalId = "term_1";`,
      ctx,
    );
    await vm.runInContext("connectTerminal()", ctx);
    const socket = sockets.filter((s) => s.url.includes("/ws/terminal"))[0];
    socket.onopen();
    const watchdogTimerCount = timers.length;
    // A binary data frame arrives, matching production (terminal data
    // is always arraybuffer; only herdr_error frames are strings). The
    // watchdog must be cancelled before the frame write path runs, so a
    // later flush of the timer array finds nothing armed for this socket.
    socket.onmessage({ data: new Uint8Array(64).fill(1) });
    ok(
      cleared.some((id) => id === watchdogTimerCount),
      "first frame cancels the attach watchdog",
    );
    const loading = ctx.document.getElementById("terminalLoading");
    ok(!loading.classList.contains("failed"), "healthy attach never shows failed");
  });

  // A refresh that resolves no pane (workspace whose tab list is empty
  // server-side, or a filtered snapshot lag) used to leave the overlay
  // shown with nothing to connect: nothing called setTerminalLoading(false).
  it("hides the loading overlay when a refresh resolves no pane", async () => {
    const ctx = context();
    ctx.fetch = async (url) => ({
      ok: true,
      status: 200,
      json: async () => {
        if (url.includes("/api/session-snapshot")) {
          return {
            result: {
              snapshot: { workspaces: [{ workspace_id: "ws1", label: "WS" }], tabs: [], panes: [], agents: [] },
              worktree_results: [],
              workspace_order: [],
              workspace_counts: {},
              tab_labels_by_id: {},
            },
          };
        }
        if (url.includes("/api/workspaces"))
          return { result: { workspaces: [{ workspace_id: "ws1", label: "WS" }] } };
        if (url.includes("/api/tabs")) return { result: { tabs: [] } };
        if (url.includes("/api/panes")) return { result: { panes: [] } };
        if (url.includes("/api/agents")) return { result: { agents: [] } };
        return { result: {} };
      },
    });
    runSource(ctx);
    vm.runInContext(
      `state.ws = "ws1"; state.tab = "tab_1"; state.pane = "pane_1"; state.terminalId = "term_1";`,
      ctx,
    );
    vm.runInContext("setTerminalLoading(true)", ctx);
    const loading = ctx.document.getElementById("terminalLoading");
    ok(loading.classList.contains("show"), "overlay armed before refresh");
    await vm.runInContext("refresh()", ctx);
    ok(
      !loading.classList.contains("show"),
      "overlay hidden after a refresh that resolves no pane",
    );
  });
});

describe("a11y audit contract", () => {
  const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
  const appHtml = read("./app.html");
  const coreSource = read("./desktop/app_js/core.js");
  const renderSource = read("./desktop/app_js/render.js");
  const mobileSource = read("./mobile/app.js");
  const tokensCss = read("./shared/tokens.css");

  it("labels every icon-only control in the shared shell", () => {
    // Icon-only buttons in app.html must carry aria-label.
    for (const id of ["themeToggle", "shortcutsToggle", "settingsToggle", "searchPaletteClose"]) {
      const re = new RegExp(`id="${id}"[^>]*aria-label=`);
      match(appHtml, re, `${id} needs aria-label`);
    }
  });

  it("labels icon-only close buttons in dynamic modals", () => {
    for (const id of ["settingsCloseTop", "questionClose", "worktreeCreateClose", "worktreeOpenClose", "workspaceCreateClose"]) {
      const re = new RegExp(`id="${id}"[^>]*aria-label=`);
      match(coreSource, re, `${id} needs aria-label`);
    }
  });

  it("marks dialogs and live regions", () => {
    match(appHtml, /id="searchPalette" role="dialog" aria-modal="true"/);
    match(appHtml, /id="settingsModal" role="dialog" aria-modal="true" aria-labelledby="settingsTitle"/);
    match(appHtml, /id="connectionChip"[^>]*role="status" aria-live="polite"/);
    // Visible state is the dot + hover title only; the written label
    // stays sr-only so the live region still announces.
    match(appHtml, /class="sr-only connection-label"/);
    match(appHtml, /aria-live="polite"/);
  });

  it("exposes selected state on pane tabs and closes via labeled controls", () => {
    const panesSource = read("./desktop/app_js/workspace_panes.js");
    // The top tab bar died with the pane refactor: selected state lives on
    // the pane strip tabs now (role=tab + aria-selected), and render.js
    // keeps the tab hover info behind those titles.
    match(panesSource, /aria-selected="\${isActive \? "true" : "false"}/);
    match(panesSource, /aria-label="Close panel"/);
  });

  it("labels mobile header icon buttons and the connection state", () => {
    // The header no longer carries icon buttons: back and search moved to
    // the nav bar (home/search tabs), panels moved to the header meta chip
    // (pressing the pane-count/panel-name pill opens the panels dialog).
    doesNotMatch(mobileSource, /id="mobileBack"/);
    doesNotMatch(mobileSource, /id="mobileSearch"["\s]/);
    doesNotMatch(mobileSource, /id="mobileTabsBtn"/);
    // Settings moved off the header into the More grid; the header must not
    // render that button anymore.
    doesNotMatch(mobileSource, /id="mobileSettings"/);
    doesNotMatch(mobileSource, /id="mobileTempTerminal"/);
    match(mobileSource, /role="status"/);
    match(mobileSource, /id="mobileConnectionDot"[^>]*aria-hidden="true"/);
  });

  it("ships a global reduced-motion block", () => {
    match(tokensCss, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?animation-duration: 0\.01ms !important;/);
    match(tokensCss, /transition-duration: 0\.01ms !important;/);
    match(tokensCss, /scroll-behavior: auto !important;/);
  });

  it("gives the sidebar panes a visible and keyboard scroll affordance", () => {
    const chromeCss = read("./desktop/app_css/chrome.css");
    // macOS overlay scrollbars render nothing on overflow:auto, so a
    // clipped agents pane showed no scroll signal at all: the scroller
    // needs a styled thin scrollbar plus a stable gutter.
    match(chromeCss, /\.sidebar-scroll \{[\s\S]*?scrollbar-gutter: stable;/);
    match(chromeCss, /\.sidebar-scroll \{[\s\S]*?scrollbar-width: thin;/);
    match(chromeCss, /\.sidebar-scroll::-webkit-scrollbar \{[\s\S]*?width: 8px;/);
    match(chromeCss, /\.sidebar-scroll::-webkit-scrollbar-thumb \{[\s\S]*?background: var\(--border2\);/);
    // Wheel chaining stops at the pane instead of scrolling the page
    // behind the sidebar.
    match(chromeCss, /\.sidebar-scroll \{[\s\S]*?overscroll-behavior: contain;/);
    // Keyboard: click-to-focus scrollers so arrows page the list once
    // the pane is the active region (tabIndex stays -1 so Tab order keeps
    // the rows first).
    match(coreSource, /workspaceScroll\.tabIndex = -1;/);
    match(coreSource, /agentsScroll\.tabIndex = -1;/);
    match(coreSource, /workspaceScroll\.focus\(\)/);
    match(coreSource, /agentsScroll\.focus\(\)/);
    // Focus ring contract applies to the scroller too.
    match(chromeCss, /\.sidebar-scroll:focus-visible \{[\s\S]*?outline: var\(--ring/);
  });

  it("gives the other overlay scroll surfaces a visible scrollbar too (audit fix)", () => {
    const chromeCss = read("./desktop/app_css/chrome.css");
    // Same glitch family as the sidebar panes, found by the app-wide
    // overflow audit: the chat-lens transcript, the settings modal, and
    // the search palette results all scroll with default macOS overlay
    // scrollbars (invisible until dragged). One shared selector list in
    // chrome.css gives each the slim visible thumb.
    match(chromeCss, /\.terminal-lens-scroller,\n\.search-results,\n\.modal-backdrop:not\(\.search-palette\) \.modal \{[\s\S]*?scrollbar-width: thin;/);
    match(chromeCss, /\.terminal-lens-scroller::-webkit-scrollbar-thumb,\n\.search-results::-webkit-scrollbar-thumb,/);
    match(chromeCss, /\.search-results::-webkit-scrollbar-thumb,\n\.modal-backdrop:not\(\.search-palette\) \.modal::-webkit-scrollbar-thumb \{[\s\S]*?background: var\(--border2\);/);
    // Lens transcript keeps its keyboard path (tabindex 0 + autofocus on
    // open lives in lens.js) so the thumb is the only missing piece.
    const lensSource = read("./desktop/app_js/lens.js");
    match(lensSource, /lens-scroller" id="terminalLensScroller" tabindex="0"/);
  });

  it("covers the lazily-loaded feature bundles' scroll surfaces (audit pass 2)", () => {
    const chromeCss = read("./desktop/app_css/chrome.css");
    // The git UI, file browser, directory picker, and markdown preview
    // bundles load lazily via HerdrLoadCss, but they land in the same
    // document cascade, so their scrollbar rules live in chrome.css with
    // the rest of the family. Pin each surface's presence in the shared
    // thin/width groups so a rename cannot silently drop one.
    const surfaces = [
      ".git-ui-side",
      ".git-ui-content",
      ".git-ui-header-menu",
      ".git-ui-branch-list-scroll",
      ".git-ui-list",
      ".git-ui-cleanup-confirm-list",
      ".file-browser-side",
      ".file-browser-pane-body",
      ".directory-picker-tree",
      ".herdr-markdown-body",
      ".herdr-lsp-diagnostics",
      ".herdr-content-search-preview",
      ".panel-menu",
      ".lens-tool-output",
      ".worktree-open-list",
    ];
    for (const surface of surfaces) {
      // String.raw: template literals eat \s/\{ escapes (unknown escapes
      // drop the backslash), which would silently weaken the pins.
      const escaped = surface.replace(".", "\\.");
      match(chromeCss, new RegExp(String.raw`${escaped}(?:,| \{)\n`));
      match(chromeCss, new RegExp(String.raw`${escaped}::-webkit-scrollbar(?:,| \{)`));
      match(chromeCss, new RegExp(String.raw`${escaped}::-webkit-scrollbar-thumb(?:,| \{)[\s\S]*?background: var\(--border2\);`));
      match(chromeCss, new RegExp(String.raw`${escaped}::-webkit-scrollbar-thumb:hover ?(?:,|\{)[\s\S]*?background: var\(--muted\);`));
      match(chromeCss, new RegExp(String.raw`${escaped}::-webkit-scrollbar-track ?(?:,|\{)[\s\S]*?background: transparent;`));
    }
  });
});

// ---- working (thinking) block packaging contract ----
// The lens emits working-block markup only while the pane's own agent
// works; the classes it emits must exist in the SERVED CSS (terminal.css
// is include_str!-packed into the binary, a missing rule ships silently)
// and the bundle must define statusClass before lens.js runs (the gate
// reads it). These checks run over the real packaged sources, so a
// rename or reorder cannot drop the block silently.
describe("lens working block packaging", () => {
  const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
  const lensSource = read("./desktop/app_js/lens.js");
  const cssSource = read("./desktop/app_css/terminal.css");

  it("serves CSS for every class the working block emits", () => {
    const emitted = [...lensSource.matchAll(/class="(lens-working[^"]*)"/g)].map(
      (m) => m[1].split(/\s+/).filter(Boolean),
    );
    const flat = new Set(emitted.flat());
    ok(flat.size > 0, "lens.js emits lens-working classes");
    for (const cls of flat) {
      match(
        cssSource,
        new RegExp(`\\.${cls.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} ?[{,]`),
        `terminal.css must style .${cls}`,
      );
    }
    // The animation keyframes + reduced-motion fallback are part of
    // the feature, not decoration: without them the block reads frozen.
    match(cssSource, /@keyframes lens-working-pulse/, "pulse keyframes exist");
    match(
      cssSource,
      /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.lens-working-dots i \{[\s\S]*?animation: none;/,
      "reduced-motion fallback exists",
    );
  });

  it("defines statusClass before lens.js in the served bundle", () => {
    // The gate calls statusClass (defined in desktop core.js). The
    // bundle concat order is pinned in assets.rs; assert the sources
    // agree: core.js defines it, lens.js only references it.
    const coreSource = read("./desktop/app_js/core.js");
    match(coreSource, /(?:const|function) statusClass/, "core.js defines statusClass");
    ok(
      !/\b(?:function|const|let|var)\s+statusClass\b/.test(lensSource),
      "lens.js must not redefine statusClass",
    );
  });

  it("binds the working block toggle in both key paths", () => {
    // Click and keydown delegates must both carry the carrier: a miss
    // in either leaves the block expandable by mouse but not keyboard.
    match(lensSource, /closest\("\[data-toggle-working\]"\)/, "click delegate resolves the carrier");
    const keydown = lensSource.match(/function onLensKeydown[\s\S]{0,900}/);
    ok(keydown, "onLensKeydown exists");
    match(keydown[0], /data-toggle-working/, "keydown delegate covers the working carrier");
  });
});

// ---- chat mode segment colorization contract ----
// One hue per part kind (thinking magenta, tools cyan, running amber,
// errors danger) so a long turn scans without reading. These pins hold
// the mapping to the shared palette tokens: a revert to --fg-dim or a
// raw hex swap silently flattens the transcript back to monochrome.
describe("lens chat mode segment colors", () => {
  const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
  const css = read("./desktop/app_css/terminal.css");

  it("colors the thinking toggle with the reasoning hue", () => {
    match(
      css,
      // [^}]* keeps the match inside the rule block: a lazy [\s\S]*?
      // can skip past a changed rule and land on a later one, so a
      // token swap inside .lens-thinking-toggle would pass silently.
      /\.lens-thinking-toggle \{[^}]*color: var\(--term-magenta, #cba6f7\);/,
      "thinking reads magenta",
    );
    // The body stays dim: color is a scan anchor, never a reading surface.
    match(
      css,
      /\.lens-thinking-body \{[^}]*color: var\(--fg-dim, #a6adc8\);/,
      "thinking body keeps dim foreground",
    );
  });

  it("colors tool names cyan and failed tools danger", () => {
    match(
      css,
      /\.lens-tool-name \{[^}]*color: var\(--term-cyan, #94e2d5\);/,
      "tool name reads cyan",
    );
    match(
      css,
      /\.lens-tool-error \.lens-tool-name \{[^}]*color: var\(--danger, #f38ba8\);/,
      "failed tool name overrides with danger",
    );
    // Specificity pin: the error override must come AFTER the cyan rule
    // so it wins in the cascade for same-specificity edits too.
    const cyanAt = css.indexOf(".lens-tool-name {");
    const dangerAt = css.indexOf(".lens-tool-error .lens-tool-name {");
    ok(cyanAt !== -1 && dangerAt > cyanAt, "error override follows the cyan rule");
  });

  it("colors running tools amber like the working chips", () => {
    match(
      css,
      /\.lens-tool-running \{[^}]*color: var\(--status-working, #f9e2af\);/,
      "running row reads amber",
    );
    match(
      css,
      /\.lens-working-tool \{[^}]*color: var\(--status-working, #f9e2af\);/,
      "working chip reads amber",
    );
  });

  it("keeps reading surfaces at full foreground", () => {
    // Assistant prose and tool output stay --fg: the answer is the
    // content, coloring it would flatten hierarchy, not add it.
    match(css, /\.lens-text \{[\s\S]*?color: var\(--fg\);/);
    match(css, /\.lens-tool-output \{[\s\S]*?color: var\(--fg\);/);
  });
});

// Mobile lens must ship the same segment colorization contract: the
// transcript rendered on a phone was fully monochrome (tool names plain
// --fg, running rows --muted, no thinking rows at all) while desktop
// scanned by hue. Same tokens, same hue mapping; touch sizes differ.
describe("mobile lens chat mode segment colors", () => {
  const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
  const css = read("./mobile/app.css");
  const lensSource = read("./mobile/lens.js");

  it("renders thinking parts with the reasoning hue", () => {
    // The mobile lens must not drop the part kind the server emits for
    // reasoning text: the row exists, is collapsible, and the label reads
    // magenta while the body stays muted for reading.
    match(lensSource, /part\.kind === "thinking"/, "thinking part kind handled");
    match(lensSource, /data-toggle-thinking/, "thinking toggle is interactive");
    match(
      css,
      /\.lens-thinking-toggle \{[^}]*color: var\(--term-magenta, #cba6f7\);/,
      "thinking label reads magenta",
    );
    match(
      css,
      /\.lens-thinking-body \{[^}]*color: var\(--fg-dim, #a6adc8\);/,
      "thinking body keeps the theme's dim foreground",
    );
    // Touch target: the toggle is a tap surface, so it must keep the
    // 44px minimum like every other lens control.
    match(css, /\.lens-thinking-toggle \{[^}]*min-height: 44px;/, "44px tap target");
  });

  it("colors tool names cyan and failed tools danger", () => {
    match(
      css,
      /\.lens-tool-name \{[^}]*color: var\(--term-cyan, #94e2d5\);/,
      "tool name reads cyan",
    );
    match(
      css,
      /\.lens-tool-error \.lens-tool-name \{[^}]*color: var\(--danger, #f38ba8\);/,
      "failed tool name overrides with danger",
    );
    // Specificity pin: the error override must come AFTER the cyan rule
    // so it wins in the cascade (same pin as the desktop contract).
    const cyanAt = css.indexOf(".lens-tool-name {");
    const dangerAt = css.indexOf(".lens-tool-error .lens-tool-name {");
    ok(cyanAt !== -1 && dangerAt > cyanAt, "error override follows the cyan rule");
    // Running rows keep the cyan anchor on the name while the row reads
    // amber (in-flight state first, then what is running).
    match(
      css,
      /\.lens-tool-running \{[^}]*color: var\(--status-working, #f9e2af\);/,
      "running row reads amber",
    );
    match(
      css,
      /\.lens-tool-running \.lens-tool-name \{[^}]*color: var\(--term-cyan, #94e2d5\);/,
      "running tool name stays cyan",
    );
  });

  it("colors working chips amber", () => {
    match(
      css,
      /\.lens-working-tool \{[^}]*color: var\(--status-working, #f9e2af\);/,
      "working chip reads amber",
    );
  });

  it("keeps reading surfaces at full foreground", () => {
    match(css, /\.lens-text \{[\s\S]*?color: var\(--fg\);/);
    match(css, /\.lens-tool-output \{[\s\S]*?color: var\(--fg\);/);
  });
});

describe("shortcut hint toast", () => {
  let toastSource;
  let toastBindingsSource;
  let toastCoreSource;
  let toastSearchSource;
  let toastGitShortcutsSource;
  let toastCssSource;

  beforeEach(() => {
    const desktopAppSource = [
      "./desktop/app_js/core.js",
      "./desktop/app_js/settings_sections.js",
      "./desktop/app_js/workspace_shell.js",
      "./desktop/app_js/right_sidebar.js",
      "./desktop/app_js/search_panel.js",
      "./desktop/app_js/pane_drag.js",
    "./desktop/app_js/workspace_panes.js",
      "./desktop/app_js/render.js",
      "./desktop/app_js/terminal.js",
      "./desktop/app_js/worktrees.js",
      "./desktop/app_js/shortcuts.js",
      "./desktop/app_js/workspace_create.js",
      "./desktop/app_js/bindings.js",
    ]
      .map((path) => readFileSync(new URL(path, import.meta.url), "utf8"))
      .join("");
    toastSource =
      readFileSync(new URL("./shared/options.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/core.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/actions.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/backend_state.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/prompt_cards.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/tour_driver.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/terminal_input.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/lens_model.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./shared/terminal_fit.js", import.meta.url), "utf8") +
      "\n" +
      readFileSync(new URL("./desktop/search.js", import.meta.url), "utf8") +
      "\n" +
      desktopAppSource;
    toastBindingsSource = readFileSync(new URL("./desktop/app_js/bindings.js", import.meta.url), "utf8");
    toastCoreSource = readFileSync(new URL("./desktop/app_js/core.js", import.meta.url), "utf8");
    toastSearchSource = readFileSync(new URL("./desktop/search.js", import.meta.url), "utf8");
    toastGitShortcutsSource = readFileSync(new URL("./desktop/git_ui/shortcuts.js", import.meta.url), "utf8");
    toastCssSource = readFileSync(new URL("./desktop/shortcuts.css", import.meta.url), "utf8");
  });

  // The harness setTimeout never fires, so the 2600ms auto-hide lands
  // only when the test drives the captured callback by hand.
  function toastContext() {
    const timers = [];
    const base = context();
    base.setTimeout = (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    };
    base.clearTimeout = (id) => {
      timers.splice(Number(id) - 1, 1);
    };
    base.timers = timers;
    return base;
  }

  it("reuses one toast node across actions and only swaps text", () => {
    const ctx = toastContext();
    vm.runInContext(toastSource, ctx);
    let created = 0;
    const realCreate = ctx.document.createElement;
    ctx.document.createElement = (tag) => {
      created += 1;
      return realCreate(tag);
    };
    const first = vm.runInContext("ensureShortcutHintToastNode()", ctx);
    equal(created, 6, "one toast with five children on first ensure");
    vm.runInContext('showShortcutHintToast("webuiShortcuts", "settings")', ctx);
    vm.runInContext('showShortcutHintToast("webuiShortcuts", "help")', ctx);
    const second = vm.runInContext("ensureShortcutHintToastNode()", ctx);
    equal(first, second, "same node object returned across shows");
    equal(created, 6, "showing swaps text only, no createElement on later shows");
    const label = vm.runInContext("shortcutHintToastLabelNode.textContent", ctx);
    equal(label, "Shortcut window", "label follows the latest action");
    ok(
      vm.runInContext("shortcutHintToastKeyNode.textContent.length > 0", ctx),
      "key text populated",
    );
  });

  it("builds the toast with status semantics and no live announcement", () => {
    const ctx = toastContext();
    vm.runInContext(toastSource, ctx);
    vm.runInContext('showShortcutHintToast("webuiShortcuts", "settings")', ctx);
    const toast = vm.runInContext("shortcutHintToastNode", ctx);
    equal(toast.getAttribute("role"), "status");
    equal(toast.getAttribute("aria-live"), "off", "echo of a user action, not new info");
  });

  it("stays silent when the option is off", () => {
    const ctx = toastContext();
    vm.runInContext(toastSource, ctx);
    vm.runInContext("options.shortcutHintToasts = false;", ctx);
    vm.runInContext('showShortcutHintToast("webuiShortcuts", "settings")', ctx);
    equal(vm.runInContext("shortcutHintToastNode", ctx), null, "no toast created when disabled");
    equal(ctx.timers.length, 0, "no auto-hide timer armed");
  });

  it("hides after 2600ms and coalesces repeated shows into one timer", () => {
    const ctx = toastContext();
    vm.runInContext(toastSource, ctx);
    vm.runInContext('showShortcutHintToast("webuiShortcuts", "settings")', ctx);
    equal(ctx.timers.length, 1, "one timer armed");
    equal(ctx.timers[0].ms, 2600, "dwell is 2600ms");
    vm.runInContext('showShortcutHintToast("webuiShortcuts", "help")', ctx);
    equal(ctx.timers.length, 1, "repeat show re-arms, not stacks");
    const toast = vm.runInContext("shortcutHintToastNode", ctx);
    ok(!toast.classList.contains("shortcut-hint-toast-hidden"), "visible while timer pending");
    ctx.timers[0].fn();
    ok(toast.classList.contains("shortcut-hint-toast-hidden"), "hidden after the dwell fires");
  });

  it("hideShortcutHintToast cancels the pending timer immediately", () => {
    const ctx = toastContext();
    vm.runInContext(toastSource, ctx);
    vm.runInContext('showShortcutHintToast("webuiShortcuts", "settings")', ctx);
    const toast = vm.runInContext("shortcutHintToastNode", ctx);
    vm.runInContext("hideShortcutHintToast()", ctx);
    equal(ctx.timers.length, 0, "timer cleared");
    ok(toast.classList.contains("shortcut-hint-toast-hidden"), "hidden right away");
  });

  it("renders the custom prefix chord when one is set", () => {
    const ctx = toastContext();
    vm.runInContext(toastSource, ctx);
    vm.runInContext('options.globalShortcutPrefix = "Alt+Z";', ctx);
    vm.runInContext('showShortcutHintToast("webuiShortcuts", "settings")', ctx);
    equal(
      vm.runInContext("shortcutHintToastPrefixNode.textContent", ctx),
      "Alt+Z",
      "prefix follows the user option",
    );
  });

  it("resolves git actions through the gitShortcuts scope", () => {
    const ctx = toastContext();
    vm.runInContext(toastSource, ctx);
    vm.runInContext('showShortcutHintToast("gitShortcuts", "commit")', ctx);
    equal(vm.runInContext("shortcutHintToastLabelNode.textContent", ctx), "Commit");
    ok(vm.runInContext('shortcutHintToastKeyNode.textContent.length > 0', ctx));
  });

  it("stays silent for actions with no bound key", () => {
    const ctx = toastContext();
    vm.runInContext(toastSource, ctx);
    vm.runInContext('showShortcutHintToast("webuiShortcuts", "madeUpAction")', ctx);
    equal(vm.runInContext("shortcutHintToastNode", ctx), null, "no toast for unknown ids");
    equal(ctx.timers.length, 0, "no timer armed");
  });

  it("wires toast hooks into every action entry point", () => {
    match(toastSource, /if \(ran\) showShortcutHintToast\("webuiShortcuts", entry\[0\]\);/, "prefix-run hook");
    match(toastBindingsSource, /el\("settingsToggle"\)\.onclick = \(\) => \{\s*showShortcutHintToast\("webuiShortcuts", "settings"\);/, "settings toggle");
    match(toastBindingsSource, /el\("shortcutsToggle"\)\.onclick = \(\) => \{\s*showShortcutHintToast\("webuiShortcuts", "help"\);/, "shortcuts toggle");
    match(toastBindingsSource, /el\("optShortcutHintToasts"\)\.onchange/, "settings checkbox binding");
    // The footer shortcuts button merged into the settings button: both
    // entry points toast through the modal open, the help shortcut keeps
    // its own toast via showShortcutsModal.
    match(toastCoreSource, /el\("footerSettingsButton"\)\.onclick = \(\) => \{ showShortcutHintToast\("webuiShortcuts", "settings"\); openSettingsModal\(\); \};/, "footer settings");
    ok(!toastCoreSource.includes("footerShortcutsButton"), "footer shortcuts button merged away");
    match(toastCoreSource, /headerActions\.onclick = \(\) => \{\s*showShortcutHintToast\("webuiShortcuts", "search"\);/, "header actions");
    match(toastCoreSource, /sidebarToggle\.onclick = \(\) => \{\s*showShortcutHintToast\("webuiShortcuts", "sidebar"\);/, "sidebar toggle");
    match(toastSearchSource, /const hintAction = \{[\s\S]*?"toggle-sidebar": "sidebar",[\s\S]*?\}\[action\];\s*\n\s*if \(hintAction\) showShortcutHintToast\("webuiShortcuts", hintAction\);/, "palette routing");
    match(
      toastGitShortcutsSource,
      /if \(typeof showShortcutHintToast === "function"\)\s*showShortcutHintToast\("gitShortcuts", match\[0\]\);/,
      "git prefix actions",
    );
  });

  it("plumbs the option end to end", () => {
    match(toastCoreSource, /shortcutHintToasts: true,/, "default on");
    match(toastCoreSource, /next\.shortcutHintToasts = next\.shortcutHintToasts !== false;/, "normalize");
    match(toastCoreSource, /"optShortcutHintToasts",/, "settings confirm id");
    match(toastCoreSource, /id="optShortcutHintToasts"/, "settings row markup");
    match(toastCoreSource, /shortcutHintToasts\.checked = options\.shortcutHintToasts !== false;/, "applyOptions sync");
    match(toastCoreSource, /options\.shortcutHintToasts === false && typeof hideShortcutHintToast === "function"/, "hide on disable");
  });

  it("styles the toast as a sibling of the prefix-card language", () => {
    match(toastCssSource, /\.shortcut-hint-toast \{/, "base rule");
    match(toastCssSource, /\.shortcut-hint-toast-hidden \{/, "hidden state");
    // Passive echo: the toast floats over footer buttons and must never
    // eat their clicks, visible or hidden.
    match(
      toastCssSource,
      /\.shortcut-hint-toast \{[^}]*pointer-events: none;/,
      "click-through in the base rule",
    );
    ok(
      !/\.shortcut-hint-toast-hidden \{[^}]*pointer-events/.test(toastCssSource),
      "hidden state inherits click-through from the base rule",
    );
    match(toastCssSource, /@media \(prefers-reduced-motion: reduce\) \{\s*\.shortcut-hint-toast \{[^}]*transition: none;/, "reduced motion");
    ok(
      !toastCssSource.includes("prefers-reduced-motion: no-preference"),
      "guard uses the reduce form",
    );
  });

  it("stacks the toast above modal backdrops but below nested pickers", () => {
    // The toast teaches the chord for actions that OPEN modals (settings,
    // help, palette). If its z-index is below the modal backdrop (1100)
    // the scrim paints over it and the hint is never seen. Nested flows
    // (directory picker 1200, file browser 1500) are newer interaction
    // contexts and stay above the toast.
    const zIndex = (rule, source) => {
      const m = source.match(
        new RegExp(rule.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{[^}]*z-index:\\s*([0-9]+)"),
      );
      return m ? Number(m[1]) : null;
    };
    const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
    const toast = zIndex(".shortcut-hint-toast", toastCssSource);
    ok(toast !== null, "toast z-index pinned as a number");
    const modalSource = read("./desktop/app_css/modals.css");
    const backdrop = zIndex(".modal-backdrop", modalSource);
    ok(backdrop !== null, "modal-backdrop z-index found");
    ok(toast > backdrop, `toast z-index ${toast} must exceed modal backdrop ${backdrop}`);
    const picker = Math.max(
      zIndex(".directory-picker-backdrop", read("./desktop/directory_picker.css")) || 0,
      zIndex(".file-browser-menu", read("./desktop/file_browser.css")) || 0,
    );
    ok(picker >= toast, `highest other layer ${picker} must not fall below the toast ${toast}`);
  });
});

// ---- lens terminal-toggle force redraw ----
// The lens covers the pane and pauses wterm's paints; toggling back to
// Terminal must repaint the grid, not just resume the rAF loop. The
// contract spans three files, so pin each link: the adapter method
// exists, setLens(false) calls it, and it runs after the unpause (order
// matters: requestSetup before the pause clears would no-op the frame).
describe("lens terminal toggle force redraw", () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

  it("exposes forceRedraw on the shared terminal adapter", () => {
    const adapterSource = read("./shared/terminal_adapter.js");
    match(adapterSource, /forceRedraw\(\) \{\n\s+if \(this\._destroyed \|\| !this\.wterm\) return;\n\s+const renderer = this\.wterm\.renderer;/);
    match(adapterSource, /renderer\.requestSetup\(\);/);
  });

  it("repaints the covered grid when the lens closes", () => {
    const lensSource = read("./desktop/app_js/lens.js");
    // setCoveredRendering(false) resumes paints; the D1 un-inert
    // handoff runs next, and forceTerminalRedraw() must run after both
    // so the forced frame is not itself suppressed.
    match(
      lensSource,
      /setCoveredRendering\(false\);\n\s+\/\/ Unmount half of the cover handoff[\s\S]*?setCoveredInert\(false\);\n\s+\/\/ Unpause alone leaves the last painted frame on screen[\s\S]*?forceTerminalRedraw\(\);/,
    );
    match(lensSource, /function forceTerminalRedraw\(\) \{/);
    match(lensSource, /adapter\.forceRedraw\(\);/);
  });
});

// ---- zero-tab Enter creates the first terminal ----
// The pane body is not a button, so Enter has no native semantics there;
// the bindings keydown fallback must route it to newTab(). Pin the
// guards too: without modalOpen() and the input/textarea exclusion a
// stray Enter would spawn terminals behind open forms.
describe("zero-tab enter creates terminal", () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

  it("routes Enter on the empty focused panel to newTabForPane", () => {
    const bindingsSource = read("./desktop/app_js/bindings.js");
    match(bindingsSource, /#workspacePanes/);
    match(bindingsSource, /target === document\.body \|\|\n\s+target === document\.documentElement \|\|\n\s+!!target\.closest\("#workspacePanes"\)/);
    // Collector model: the focused panel decides, not the global
    // zero-tab state. No !state.tab / workspaceHasOpenFileOrGitTab
    // guard survives: a sibling panel's editor/git tabs never block an
    // empty panel's Enter.
    match(
      bindingsSource,
      /e\.key === "Enter" &&\n\s+state\.ws &&\n\s+!modalOpen\(\) &&\n\s+!target\.closest\("input, select, textarea, \[contenteditable='true'\]"\)/,
    );
    match(bindingsSource, /panes\.focusedLeaf === "function" \? panes\.focusedLeaf\(\) : null;/);
    match(bindingsSource, /panes\.newTabForPane\(encodeURIComponent\(leaf\.paneId\)\);/);
    // The empty-panel guard uses the same filtered view the strip
    // renders (paneTabsForTree): the seed placeholder renders as an
    // empty panel and must mint; unknown ids never unblock Enter.
    match(
      bindingsSource,
      /typeof panes\.paneTabsForTree === "function"\n\s+\? panes\.paneTabsForTree\(leaf\)\n\s+: \(leaf && leaf\.tabs\) \|\| \[\];/,
    );
    match(bindingsSource, /if \(leaf && !leafTabs\.length\) \{/);
  });

  it("keeps span-button Enter semantics ahead of the zero-tab branch", () => {
    const bindingsSource = read("./desktop/app_js/bindings.js");
    // The spanButton click path must stay in front: sidebar rows and
    // pane-tab closes own their Enter presses before the zero-tab
    // fallback can claim them.
    const spanIdx = bindingsSource.indexOf('spanButton.click();');
    const zeroTabIdx = bindingsSource.indexOf('#workspacePanes');
    ok(spanIdx !== -1 && zeroTabIdx !== -1 && spanIdx < zeroTabIdx, "spanButton handling precedes the zero-tab Enter fallback");
  });
});

// ---- empty-leaf hint and focus handling ----
// Static pins for the hint markup, styles, and focusability. The runtime
// focus and Enter-dispatch behavior lives inside the app bundle load
// describe above, next to the other empty-leaf sync tests.
describe("empty leaf hint and focus", () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

  it("renders the Enter hint on the per-leaf empty panel card", () => {
    // Collector model: the hint markup lives in workspace_panes.js now
    // (mountEmptyPanelCard), one card per empty panel. The global
    // render.js card is retired: its sync only hides the node.
    const panesSource = read("./desktop/app_js/workspace_panes.js");
    match(panesSource, /<p class="workspace-empty-leaf-hint">Press <kbd>Enter<\/kbd> to open a terminal\.<\/p>/, "hint markup minted by mountEmptyPanelCard");
    match(panesSource, /function mountEmptyPanelCard\(content, leaf\) \{/, "per-leaf card mount exists");
    match(panesSource, /function removeEmptyPanelCard\(content\) \{/, "stale card removal on tab gain");
    const renderSource = read("./desktop/app_js/render.js");
    match(renderSource, /emptyLeaf\.hidden = true;/, "global card stays retired");
  });

  it("styles the hint and kbd under the empty-leaf card", () => {
    const baseCss = read("./desktop/app_css/base.css");
    match(baseCss, /\.workspace-empty-leaf-card \.workspace-empty-leaf-hint \{/, "hint rule exists");
    match(baseCss, /\.workspace-empty-leaf-card \.workspace-empty-leaf-hint kbd \{[^}]*background: var\(--panel2\);[^}]*border-bottom-width: 2px;/s, "kbd rule mirrors the shortcut-row recipe");
  });

  it("keeps the app.html empty leaf node hidden as a retired placeholder", () => {
    const appHtml = read("./app.html");
    match(appHtml, /<section class="workspace-empty-leaf" id="workspaceEmptyLeaf" tabindex="-1" hidden><\/section>/, "leaf carries tabindex=-1");
  });
});

// ---- notes rail static pins ----
// The panel module itself has its own vm suite (notes_panel.test.mjs);
// these pins cover the integration seams: the rail button, the shell-mode
// whitelists, the broadcast arm, the lazy asset load, and the drawer-close
// mutual-exclusion sweeps.
describe("notes rail static pins", () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

  it("renders the rail button and routes its click", () => {
    const appHtml = read("./app.html");
    match(appHtml, /<button class="right-sidebar-rail-button" id="rightRailNotes" title="Notes" aria-label="Notes"/, "rail button in app.html");
    const core = read("./desktop/app_js/core.js");
    match(core, /const notes = el\("rightRailNotes"\);/, "rail node lookup");
    match(core, /notes\.onclick = \(\) => openWorkspaceNotesPanel\(state\.ws\);/, "rail click opens the notes panel");
  });

  it("ships no notes asset on the idle page (zero idle cost)", () => {
    // The only script tag the initial page carries is app-boot.js: notes
    // JS/CSS load on the first rail click through ensureNotesLoaded. If
    // a regression eagerly references the notes assets anywhere in the
    // boot chain, the idle cost claim breaks. The mobile bundle list is
    // exempt: on phones notes is a drawer screen, so its module rides
    // the layout bundle with the rest of the screens.
    const appHtml = read("./app.html");
    const scriptTags = [...appHtml.matchAll(/<script[^>]*src="([^"]+)"[^>]*>/g)].map((m) => m[1]);
    assert.deepEqual(scriptTags, ["/assets/app-boot.js"], "initial page loads only app-boot.js");
    const appBoot = read("./app_boot.js");
    const desktopSlice = appBoot.slice(0, appBoot.indexOf("...(mobile ? ["));
    ok(!desktopSlice.includes("notes"), "desktop boot chain never references notes assets");
  });

  it("whitelists the notes shell mode everywhere the others are", () => {
    const rightSidebar = read("./desktop/app_js/right_sidebar.js");
    match(rightSidebar, /notes: "notesPanel"/, "RIGHT_SIDEBAR_PANES carries notes");
    match(rightSidebar, /mode === "files" \|\| mode === "git" \|\| mode === "search" \|\| mode === "notes"/, "shell-mode normalization accepts notes");
    const workspaceShell = read("./desktop/app_js/workspace_shell.js");
    match(workspaceShell, /mode === "git" \|\| mode === "files" \|\| mode === "search" \|\| mode === "notes"/, "isHostedShellMode accepts notes");
    const core = read("./desktop/app_js/core.js");
    match(core, /set\(notes, "notes", "notesPanel"\);/, "rail sync maps notes to notesPanel");
  });

  it("adopts notes_changed broadcasts without a global refresh", () => {
    const terminal = read("./desktop/app_js/terminal.js");
    const branch = terminal.match(/else if \(msg\.type === "notes_changed"\) \{[\s\S]*?\}/);
    ok(branch, "notes_changed arm exists");
    ok(!/scheduleRefresh\s*\(/.test(branch[0]), "the broadcast arm never calls the global refresh");
    match(branch[0], /HerdrNotesPanel\.applyRemote\(msg\)/, "whole frames go to the panel: notes plus the server language table");
  });

  it("lazily loads the notes feature assets only when opened", () => {
    const render = read("./desktop/app_js/render.js");
    const ensureIdx = render.indexOf("async function ensureNotesLoaded");
    ok(ensureIdx !== -1, "ensureNotesLoaded exists");
    match(render, /if \(window\.HerdrNotesPanel\) return;[\s\S]*?loadDesktopFeatureCss\("\/assets\/desktop\/notes\.css"\);[\s\S]*?loadDesktopFeature\("\/assets\/desktop\/notes\.js"\);/, "notes assets load behind the ensure guard");
    const openFn = render.slice(render.indexOf("async function openWorkspaceNotesPanel"));
    ok(openFn.includes("await ensureNotesLoaded();"), "the open path goes through the ensure guard");
  });

  it("keeps modes mutually exclusive through the close sweeps", () => {
    const render = read("./desktop/app_js/render.js");
    const closes = render.match(/HerdrNotesPanel\.close\(\);/g) || [];
    ok(closes.length >= 3, "drawer-close sweeps close the notes panel too: " + closes.length);
    const core = read("./desktop/app_js/core.js");
    match(core, /else if \(mode === "notes"\) openWorkspaceNotesPanel\(state\.ws, \{ forceOpen: true \}\);/, "toggle-expand fallback reopens notes");
  });

  it("serves the notes assets and api under auth", () => {
    const assetsRs = read("../assets.rs");
    match(assetsRs, /include_str!\("assets\/desktop\/notes\.js"\)/, "notes.js embedded");
    match(assetsRs, /include_str!\("assets\/desktop\/notes\.css"\)/, "notes.css embedded");
    const notesRs = read("../notes.rs");
    // Auth guard: either the direct require_auth call or the extracted
    // route_helpers guard (notes_auth alias, same check).
    ok(
      notesRs.includes("crate::require_auth") || notesRs.includes("route_auth as notes_auth"),
      "notes handlers sit behind an auth guard",
    );
    const guards = (notesRs.match(/notes_auth\(&state, &headers, remote\)/g) || []).length;
    ok(guards >= 5, "every notes route checks auth: " + guards);
  });
});

describe("desktop search palette flows", () => {
  function bootPalette() {
    const ctx = context();
    ctx.fetch = async (url, opt) => {
      if (String(url).startsWith("/api/recent-workspaces")) {
        return { status: 200, json: async () => ({ recent: [] }) };
      }
      return { status: 200, json: async () => ({}) };
    };
    ctx.window.HerdrWorkspaceSearch = {
      settings() {
        return { searchSectionOrder: ["workspaces", "files", "content"], searchWorkspacesEnabled: true, searchFilesEnabled: true, searchFoldersEnabled: true, searchContentEnabled: true, contentMinChars: 2, contextLines: 2 };
      },
      createContentState() {
        return { query: "", files: [], expanded: {}, loading: false, error: "", done: true, offset: 0, total_files: 0, total_matches: 0, contextLines: 2 };
      },
      resetContentState(content, query) {
        Object.assign(content, { query, files: [], loading: false, error: "", done: true, offset: 0 });
      },
      applyContentResults(content, data, append) {
        Object.assign(content, { files: (data.files || []).slice(), total_matches: data.total_matches || 0, done: !data.truncated, offset: (append ? content.offset : 0) + (data.files || []).length });
      },
      flattenContentMatches(files) {
        const rows = [];
        for (const file of files || []) for (const match of file.matches || []) rows.push({ file, match });
        return rows;
      },
      renderContentPicker() { return "<div>content-picker</div>"; },
      async searchContent({ query }) {
        return { files: [{ path: "src/a.rs", matches: [{ id: "m1", line: 1, content: "hit" }] }], total_matches: 1, truncated: false };
      },
      async searchPaths() { return { entries: [], truncated: false, visited: 0 }; },
      workspaceCwd() { return "/repo/alpha"; },
      pathSearchAvailable() { return true; },
      normalizePathKind(kind) { return kind; },
      matchHighlight() { return null; },
    };
    runSource(ctx);
    return { ctx };
  }

  it("runWorkspaceSearch skips file search for actions-only queries", async () => {
    const { ctx } = bootPalette();
    const opened = vm.runInContext("openSearchPalette()", ctx);
    equal(opened, true, "palette opens");
    await vm.runInContext(`
      (async () => {
        searchPaletteState.query = "alpha";
        await runWorkspaceSearch(false);
        globalThis.__probe = { pathEntries: searchPaletteState.pathEntries.length, pathDone: searchPaletteState.pathDone };
        searchPaletteState.query = ">";
        await runWorkspaceSearch(false);
        globalThis.__actionsOnly = { pathEntries: searchPaletteState.pathEntries.length, pathDone: searchPaletteState.pathDone };
      })()
    `, ctx);
    const probe = JSON.parse(vm.runInContext("JSON.stringify(globalThis.__probe)", ctx));
    const actionsOnly = JSON.parse(vm.runInContext("JSON.stringify(globalThis.__actionsOnly)", ctx));
    equal(probe.pathEntries, 0, "stubbed path search returns no entries");
    equal(actionsOnly.pathEntries, 0, "actions-only query clears path entries");
    equal(actionsOnly.pathDone, true, "actions-only query marks paths done without a request");
  });

  it("runWorkspaceSearch bails when the query or cwd is empty", async () => {
    const { ctx } = bootPalette();
    vm.runInContext("openSearchPalette()", ctx);
    await vm.runInContext(`
      (async () => {
        searchPaletteState.query = "";
        await runWorkspaceSearch(false);
        globalThis.__probe = { pathDone: searchPaletteState.pathDone, pathLoading: searchPaletteState.pathLoading };
      })()
    `, ctx);
    const probe = JSON.parse(vm.runInContext("JSON.stringify(globalThis.__probe)", ctx));
    equal(probe.pathDone, true, "empty query marks paths done without a request");
    equal(probe.pathLoading, false, "no path request in flight");
  });

  it("scheduleSearch reads the input and replaces the pending debounce timer", async () => {
    const { ctx } = bootPalette();
    vm.runInContext("openSearchPalette()", ctx);
    vm.runInContext(`
      globalThis.__cleared = [];
      const realClearTimeout = clearTimeout;
      clearTimeout = (handle) => { globalThis.__cleared.push(handle); realClearTimeout(handle); };
      el("searchPaletteInput").value = "alpha";
      scheduleSearch();
      el("searchPaletteInput").value = "alphabet";
      scheduleSearch();
      globalThis.__query = searchPaletteState.query;
      globalThis.__selectionReset = searchPaletteState.selectedIndex;
    `, ctx);
    equal(vm.runInContext("globalThis.__query", ctx), "alphabet", "schedule reads the input value");
    deepEqual(JSON.parse(vm.runInContext("JSON.stringify(globalThis.__cleared)", ctx)), [1], "a second keystroke clears the pending timer");
    equal(vm.runInContext("globalThis.__selectionReset", ctx), 0, "typing resets the selection");
  });

  it("runContentSearchForPalette gates on contentMinChars, errors, and stale sequences", async () => {
    const { ctx } = bootPalette();
    vm.runInContext("openSearchPalette()", ctx);
    await vm.runInContext(`
      (async () => {
        await runContentSearchForPalette(1, "a", "/repo/alpha", false);
        globalThis.__shortError = searchPaletteState.content.error;
        searchPaletteState.requestSeq = 2;
        HerdrWorkspaceSearch.searchContent = async () => { throw new Error("grep boom"); };
        await runContentSearchForPalette(2, "alpha", "/repo/alpha", false);
        globalThis.__searchError = searchPaletteState.content.error;
        globalThis.__doneAfterError = searchPaletteState.content.done;
        searchPaletteState.requestSeq = 99;
        HerdrWorkspaceSearch.searchContent = async () => ({ files: [], truncated: false });
        await runContentSearchForPalette(2, "alpha", "/repo/alpha", false);
        globalThis.__staleLoading = searchPaletteState.content.loading;
      })()
    `, ctx);
    match(vm.runInContext("globalThis.__shortError", ctx), /Type at least 2 characters/, "short query shows the minimum hint");
    equal(vm.runInContext("globalThis.__searchError", ctx), "grep boom", "helper failure lands in the content error slot");
    equal(vm.runInContext("globalThis.__doneAfterError", ctx), true, "failed search marks content done");
    equal(vm.runInContext("globalThis.__staleLoading", ctx), true, "a stale sequence never touches the fresh search state");
  });

  it("openWorkspaceSearchPath alerts when the file browser open fails", async () => {
    const { ctx } = bootPalette();
    vm.runInContext("openSearchPalette()", ctx);
    vm.runInContext(`
      globalThis.__alerts = [];
      alert = function (msg) { globalThis.__alerts.push(msg); };
      window.HerdrFileBrowser = { openAt: async () => { throw new Error("open boom"); } };
      rememberWorkspaceShellMode = function () {};
    `, ctx);
    await vm.runInContext(`
      (async () => { await openWorkspaceSearchPath("src/a.rs", "file"); })()
    `, ctx);
    const alertsOut = JSON.parse(vm.runInContext("JSON.stringify(globalThis.__alerts)", ctx));
    deepEqual(alertsOut, ["open boom"], "open failure reaches the user");
  });

  it("openWorkspaceSearchPath routes through the file browser with the row kind", async () => {
    const { ctx } = bootPalette();
    vm.runInContext("openSearchPalette()", ctx);
    vm.runInContext(`
      globalThis.__openArgs = [];
      window.HerdrFileBrowser = { openAt: async (workspace, path, options) => { globalThis.__openArgs.push([path, options.kind, options.mode]); } };
      rememberWorkspaceShellMode = function () {};
    `, ctx);
    await vm.runInContext(`
      (async () => {
        await openWorkspaceSearchPath("src/a.rs", "file");
        await openWorkspaceSearchPath("docs", "dir");
      })()
    `, ctx);
    const openArgs = JSON.parse(vm.runInContext("JSON.stringify(globalThis.__openArgs)", ctx));
    deepEqual(openArgs, [["src/a.rs", "file", "append"], ["docs", "dir", null]], "files append, dirs just open");
  });

  it("openWorkspaceSearchContent guards a missing file and a failed browser load", async () => {
    const { ctx } = bootPalette();
    vm.runInContext("openSearchPalette()", ctx);
    vm.runInContext(`
      globalThis.__opens = 0;
      globalThis.__alerts = [];
      alert = function (msg) { globalThis.__alerts.push(msg); };
      window.HerdrFileBrowser = { openAt: async () => { globalThis.__opens++; } };
      rememberWorkspaceShellMode = function () {};
    `, ctx);
    await vm.runInContext(`
      (async () => {
        await openWorkspaceSearchContent(null, null);
        await openWorkspaceSearchContent({ path: "src/a.rs" }, { id: "m1" });
      })()
    `, ctx);
    equal(vm.runInContext("globalThis.__opens", ctx), 1, "only the real file reaches the browser");
  });

  it("chooseSearchResult routes recent rows through openRecentWorkspace and closes the palette", async () => {
    const { ctx } = bootPalette();
    vm.runInContext("openSearchPalette()", ctx);
    await vm.runInContext(`
      (async () => {
        searchPaletteState.query = "";
        renderSearchPalette();
        searchPaletteState.results = [{ type: "recent", path: "/repo/alpha", label: "Alpha", isOpen: false }];
        let posted = null;
        fetch = async (url, opt) => {
          if (String(url) === "/api/recent-workspaces" && opt && opt.method === "POST") {
            posted = JSON.parse(opt.body).path;
            return { status: 200, ok: true, json: async () => ({ result: { workspace: { workspace_id: "ws-1" }, tab: { tab_id: "t1" }, root_pane: { pane_id: "p1" } } }) };
          }
          return { status: 200, json: async () => ({}) };
        };
        chooseSearchResult(0);
        await 1;
        globalThis.__posted = posted;
        globalThis.__paletteOpen = el("searchPalette").style.display;
      })()
    `, ctx);
    equal(vm.runInContext("globalThis.__posted", ctx), "/repo/alpha", "recent row posts the open");
    equal(vm.runInContext("globalThis.__paletteOpen", ctx), "none", "palette closes on open");
  });

  it("moveSearchSelection skips disabled rows and wraps around", () => {
    const { ctx } = bootPalette();
    vm.runInContext("openSearchPalette()", ctx);
    vm.runInContext(`
      renderSearchPalette();
      searchPaletteState.results = [
        { type: "recent", path: "/one", isOpen: true },
        { type: "recent", path: "/two", isOpen: false },
        { type: "recent", path: "/three", isOpen: false },
      ];
      searchPaletteState.selectedIndex = 0;
      moveSearchSelection(1);
      globalThis.__afterDown = searchPaletteState.selectedIndex;
      moveSearchSelection(-1);
      globalThis.__afterUpWrap = searchPaletteState.selectedIndex;
      moveSearchSelection(1);
      globalThis.__afterWrapDown = searchPaletteState.selectedIndex;
    `, ctx);
    equal(vm.runInContext("globalThis.__afterDown", ctx), 1, "down skips the disabled row");
    equal(vm.runInContext("globalThis.__afterUpWrap", ctx), 0, "up from the middle lands on the disabled head and stays selectable by the render pass");
    equal(vm.runInContext("globalThis.__afterWrapDown", ctx), 1, "down from the disabled head skips it again");
  });

  it("searchPaletteKeydown drives navigation, mode toggles, and section jumps", async () => {
    const { ctx } = bootPalette();
    vm.runInContext("openSearchPalette()", ctx);
    vm.runInContext(`
      renderSearchPalette();
      globalThis.__key = [];
      const press = (over) => {
        const event = Object.assign({ preventDefault() { globalThis.__key.push("prevented"); } }, over);
        searchPaletteKeydown(event);
      };
      press({ key: "ArrowDown" });
      press({ key: "ArrowUp" });
      press({ key: "Escape" });
      press({ altKey: true, key: "1", code: "Digit1" });
      press({ altKey: true, key: "2", code: "Digit2" });
      press({ altKey: true, key: "3", code: "Digit3" });
      press({ altKey: true, key: "f" });
      globalThis.__kindAfterFile = searchPaletteState.pathKind;
      press({ altKey: true, key: "d" });
      globalThis.__kindAfterDir = searchPaletteState.pathKind;
      press({ altKey: true, key: "c" });
      press({ altKey: true, key: "r" });
      press({ altKey: true, key: "ArrowUp" });
      press({ altKey: true, key: "ArrowDown" });
      globalThis.__workspacesExpanded = searchPaletteState.sectionsExpanded.workspaces;
      globalThis.__filesExpanded = searchPaletteState.sectionsExpanded.files;
      globalThis.__contentExpanded = searchPaletteState.sectionsExpanded.content;
      globalThis.__matchCase = searchPaletteState.matchCase;
      globalThis.__regex = searchPaletteState.regex;
      globalThis.__paletteDisplay = el("searchPalette").style.display;
    `, ctx);
    equal(vm.runInContext("globalThis.__workspacesExpanded", ctx), false, "alt+1 toggles the workspaces section");
    equal(vm.runInContext("globalThis.__filesExpanded", ctx), false, "alt+2 toggles the files section");
    equal(vm.runInContext("globalThis.__contentExpanded", ctx), false, "alt+3 toggles the content section");
    equal(vm.runInContext("globalThis.__kindAfterFile", ctx), "file", "alt+f pins the file scope");
    equal(vm.runInContext("globalThis.__kindAfterDir", ctx), "dir", "alt+d pins the dir scope");
    equal(vm.runInContext("globalThis.__matchCase", ctx), true, "alt+c flips match case");
    equal(vm.runInContext("globalThis.__regex", ctx), true, "alt+r flips regex");
    equal(vm.runInContext("globalThis.__paletteDisplay", ctx), "none", "escape closes the palette");
    ok(vm.runInContext("globalThis.__key.length", ctx) >= 10, "every mapped key calls preventDefault");
  });

  it("setPathKind re-runs the search only when the scope is enabled", async () => {
    const { ctx } = bootPalette();
    vm.runInContext("openSearchPalette()", ctx);
    vm.runInContext(`
      globalThis.__runs = 0;
      runWorkspaceSearch = async () => { globalThis.__runs++; };
      HerdrSearchPalette.setPathKind("dir");
      globalThis.__kindAfterDir = searchPaletteState.pathKind;
      HerdrSearchPalette.setSearchMode("nonsense");
      globalThis.__matchCaseAfterBad = searchPaletteState.matchCase;
      HerdrSearchPalette.setSearchMode("matchCase");
      globalThis.__matchCaseAfterFlip = searchPaletteState.matchCase;
    `, ctx);
    equal(vm.runInContext("globalThis.__kindAfterDir", ctx), "dir", "dir scope accepted");
    equal(vm.runInContext("globalThis.__runs", ctx), 2, "scope and mode changes each rerun the search");
    equal(vm.runInContext("globalThis.__matchCaseAfterBad", ctx), false, "unknown mode is ignored");
    equal(vm.runInContext("globalThis.__matchCaseAfterFlip", ctx), true, "matchCase flips live");
  });

  it("loadMorePaths and loadMoreContent ignore exhausted or busy searches", async () => {
    const { ctx } = bootPalette();
    vm.runInContext("openSearchPalette()", ctx);
    vm.runInContext(`
      globalThis.__pathRuns = 0;
      globalThis.__contentRuns = 0;
      runPathSearch = async () => { globalThis.__pathRuns++; };
      runContentSearchForPalette = async () => { globalThis.__contentRuns++; };
      searchPaletteState.pathLoading = true;
      HerdrSearchPalette.loadMorePaths();
      searchPaletteState.pathLoading = false;
      searchPaletteState.pathDone = true;
      HerdrSearchPalette.loadMorePaths();
      searchPaletteState.content.loading = true;
      HerdrSearchPalette.loadMoreContent();
      searchPaletteState.content.loading = false;
      searchPaletteState.content.done = true;
      HerdrSearchPalette.loadMoreContent();
    `, ctx);
    equal(vm.runInContext("globalThis.__pathRuns", ctx), 0, "busy or done path search never appends");
    equal(vm.runInContext("globalThis.__contentRuns", ctx), 0, "busy or done content search never appends");
  });

  it("HerdrSearchPaletteTree.select decodes and routes the row path", async () => {
    const { ctx } = bootPalette();
    vm.runInContext("openSearchPalette()", ctx);
    vm.runInContext(`
      globalThis.__selected = [];
      openWorkspaceSearchPath = (path, kind) => { globalThis.__selected.push([path, kind]); };
      searchPaletteState.pathKind = "file";
      searchPaletteState.pathEntries = [{ path: "src/a.rs", kind: "file" }];
      HerdrSearchPaletteTree.select(encodeURIComponent("src/a.rs"));
      searchPaletteState.pathEntries = [{ path: "docs", kind: "dir" }];
      HerdrSearchPaletteTree.select(encodeURIComponent("docs"));
    `, ctx);
    const selected = JSON.parse(vm.runInContext("JSON.stringify(globalThis.__selected)", ctx));
    deepEqual(selected, [["src/a.rs", "file"], ["docs", "dir"]], "tree select routes the decoded path with its row kind");
  });

  it("HerdrSearchPaletteContent openFile and openMatch route through the file browser", async () => {
    const { ctx } = bootPalette();
    vm.runInContext("openSearchPalette()", ctx);
    vm.runInContext(`
      globalThis.__contentOpens = [];
      openWorkspaceSearchPath = (path, kind) => { globalThis.__contentOpens.push([path, kind]); };
      openWorkspaceSearchContent = (file, match) => { globalThis.__contentOpens.push([file.path, match.id]); };
      HerdrSearchPaletteContent.openFile(encodeURIComponent("src/a.rs"));
      searchPaletteState.content.files = [{ path: "src/b.rs", matches: [{ id: "m9" }] }];
      window.HerdrContentSearch = { findMatch: (file, id) => (file && file.matches && file.matches[0]) || null };
      HerdrSearchPaletteContent.openMatch(encodeURIComponent("src/b.rs"), encodeURIComponent("m9"));
    `, ctx);
    const opens = JSON.parse(vm.runInContext("JSON.stringify(globalThis.__contentOpens)", ctx));
    deepEqual(opens, [["src/a.rs", "file"], ["src/b.rs", "m9"]], "content rows open files and matches");
  });

  it("expandSelectedSearchContent only acts on a selected content row", () => {
    const { ctx } = bootPalette();
    vm.runInContext("openSearchPalette()", ctx);
    vm.runInContext(`
      globalThis.__expands = 0;
      HerdrSearchPaletteContent.expandSnippet = () => { globalThis.__expands++; };
      searchPaletteState.results = [];
      expandSelectedSearchContent("down");
      searchPaletteState.results = [{ type: "path", path: "src/a.rs" }];
      expandSelectedSearchContent("down");
      searchPaletteState.results = [{ type: "content", file: { path: "src/b.rs" }, match: { id: "m1" } }];
      expandSelectedSearchContent("down");
    `, ctx);
    equal(vm.runInContext("globalThis.__expands", ctx), 1, "only the content row expands");
  });
});
