import { describe, it } from "node:test";
import { deepEqual, equal } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// Compiled once so coverage attributes app_boot.js lines to the real file.
let appBootScript = null;

const SHARED_STYLES = [
  "/assets/shared/colors.css",
  "/assets/shared/palette.css",
  "/assets/shared/tokens.css",
  "/assets/shared/skeleton.css",
  "/assets/shared/primitives.css",
  "/assets/shared/scrollbars.css",
  "/assets/shared/alert-card.css",
  "/assets/vendor/wterm.css",
  "/assets/shared/file-icons.css",
  "/assets/shared/content-search.css",
];
const DESKTOP_STYLES = [
  "/assets/desktop/app.css",
  "/assets/desktop/shortcuts.css",
  "/assets/desktop/tour.css",
  "/assets/desktop/search.css",
  "/assets/shared/file-tree.css",
  ...SHARED_STYLES,
];
const MOBILE_STYLES = [
  "/assets/shared/file-tree.css",
  "/assets/mobile/app.css",
  "/assets/mobile/tour.css",
  ...SHARED_STYLES,
];
const SHARED_SCRIPTS = [
  "/assets/shared/core.js",
  "/assets/shared/http.js",
  "/assets/shared/skeleton.js",
  "/assets/shared/attention.js",
  "/assets/shared/attention-markers.js",
  "/assets/shared/alert-card.js",
  "/assets/shared/options.js",
  "/assets/shared/actions.js",
  "/assets/shared/backend-state.js",
  "/assets/shared/prompt-cards.js",
  "/assets/shared/tour-driver.js",
  "/assets/shared/terminal-input.js",
  "/assets/shared/lens-model.js",
  "/assets/shared/file-icons.js",
  "/assets/shared/file-tree.js",
  "/assets/shared/line-context.js",
  "/assets/shared/file-content-search.js",
  "/assets/shared/workspace-search.js",
  "/assets/shared/settings-feedback.js",
  "/assets/shared/settings-confirm.js",
  "/assets/vendor/wterm.js",
  "/assets/shared/markdown-preview.js",
  "/assets/shared/editor.js",
  "/assets/shared/lsp.js",
  "/assets/shared/terminal-fit.js",
  "/assets/shared/terminal-adapter.js",
  "/assets/shared/graphics-bridge.js",
];
const DESKTOP_SCRIPTS = [
  ...SHARED_SCRIPTS,
  "/assets/desktop/search.js",
  "/assets/desktop/directory-picker.js",
  "/assets/desktop/modal-drag.js",
  "/assets/desktop/app.js",
];
const MOBILE_SCRIPTS = [
  ...SHARED_SCRIPTS,
  "/assets/mobile/core.js",
  "/assets/mobile/attention.js",
  "/assets/mobile/terminal.js",
  "/assets/mobile/worktrees.js",
  "/assets/mobile/directory-picker.js",
  "/assets/mobile/file-browser.js",
  "/assets/mobile/notes.js",
  "/assets/mobile/tour-steps.js",
  "/assets/mobile/tour.js",
  "/assets/mobile/settings.js",
  "/assets/mobile/search.js",
  "/assets/mobile/git.js",
  "/assets/mobile/composer.js",
  "/assets/mobile/lens.js",
  "/assets/mobile/sessions.js",
  "/assets/mobile/events.js",
  "/assets/mobile/screens.js",
  "/assets/mobile/panels.js",
  "/assets/mobile/workmeta.js",
  "/assets/mobile/theme.js",
  "/assets/mobile/actions.js",
  "/assets/mobile/backend.js",
  "/assets/mobile/app.js",
];

function context({ mobile = false, preference = null, storageThrows = false, legacyMedia = false } = {}) {
  const links = [];
  const scripts = [];
  let mediaListener = null;
  let reloads = 0;
  let matches = mobile;
  const storage = new Map(preference ? [["herdr-web-layout", preference]] : []);
  const ctx = {
    document: {
      documentElement: { dataset: {} },
      head: { appendChild: (node) => links.push(node) },
      body: { appendChild: (node) => scripts.push(node) },
      createElement: (tag) => ({ tag }),
    },
    localStorage: {
      getItem: (key) => {
        if (storageThrows) throw new Error("storage unavailable");
        return storage.get(key) || null;
      },
    },
    window: null,
  };
  ctx.window = {
    location: {
      reload() {
        reloads += 1;
      },
    },
    matchMedia: () => {
      const query = {
        get matches() {
          return matches;
        },
      };
      if (legacyMedia) query.addListener = (listener) => { mediaListener = listener; };
      else query.addEventListener = (_event, listener) => { mediaListener = listener; };
      return query;
    },
  };
  return {
    ctx: vm.createContext(ctx),
    links,
    scripts,
    async flushScripts() {
      // The mobile bundle crossed 50 scripts once shared/attention-markers
      // joined it; the cap exists only to catch non-settling loops.
      for (let i = 0; i < 200; i += 1) {
        const script = scripts.find((node) => !node.__loaded);
        if (!script) return;
        script.__loaded = true;
        script.onload && script.onload();
        await Promise.resolve();
      }
      throw new Error("script loader did not settle");
    },
    setMobile(value) {
      matches = value;
    },
    triggerMediaChange() {
      mediaListener && mediaListener();
    },
    reloads() {
      return reloads;
    },
  };
}

function scriptSrcs(scripts) {
  return scripts.map((script) => script.src);
}

function linkHrefs(links) {
  return links.map((link) => link.href);
}

describe("app boot", () => {
  const source = readFileSync(
    new URL("./app_boot.js", import.meta.url),
    "utf8",
  );
  // Compiled once so coverage attributes app_boot.js lines to the real file.
  if (!appBootScript) {
    const bootPath = fileURLToPath(new URL("./app_boot.js", import.meta.url));
    appBootScript = new vm.Script(readFileSync(bootPath, "utf8"), { filename: bootPath });
  }

  it("loads desktop bundle by default on wide screens", async () => {
    const { ctx, links, scripts, flushScripts } = context();
    appBootScript.runInContext(ctx);
    await flushScripts();
    equal(ctx.document.documentElement.dataset.herdrLayout, "desktop");
    deepEqual(linkHrefs(links), DESKTOP_STYLES);
    deepEqual(scriptSrcs(scripts), DESKTOP_SCRIPTS);
  });

  it("loads mobile bundle for narrow screens", async () => {
    const { ctx, links, scripts, flushScripts } = context({ mobile: true });
    appBootScript.runInContext(ctx);
    await flushScripts();
    equal(ctx.document.documentElement.dataset.herdrLayout, "mobile");
    deepEqual(linkHrefs(links), MOBILE_STYLES);
    deepEqual(scriptSrcs(scripts), MOBILE_SCRIPTS);
  });

  it("honors explicit desktop override", async () => {
    const { ctx, links, scripts, flushScripts } = context({
      mobile: true,
      preference: "desktop",
    });
    appBootScript.runInContext(ctx);
    await flushScripts();
    equal(ctx.document.documentElement.dataset.herdrLayout, "desktop");
    equal(links[0].href, "/assets/desktop/app.css");
    equal(scripts[0].src, "/assets/shared/core.js");
  });

  it("reloads to switch layout when auto viewport crosses breakpoint", async () => {
    const env = context({ mobile: false });
    appBootScript.runInContext(env.ctx);
    await env.flushScripts();
    equal(env.ctx.document.documentElement.dataset.herdrLayout, "desktop");
    env.setMobile(true);
    env.triggerMediaChange();
    equal(env.reloads(), 1);
  });

  it("does not reload on viewport change with explicit override", async () => {
    const env = context({ mobile: false, preference: "desktop" });
    appBootScript.runInContext(env.ctx);
    await env.flushScripts();
    env.setMobile(true);
    env.triggerMediaChange();
    equal(env.reloads(), 0);
  });

  it("falls back to viewport layout when localStorage is unavailable", async () => {
    const { ctx, scripts, flushScripts } = context({
      mobile: true,
      storageThrows: true,
    });
    appBootScript.runInContext(ctx);
    await flushScripts();

    equal(ctx.document.documentElement.dataset.herdrLayout, "mobile");
    deepEqual(scriptSrcs(scripts), MOBILE_SCRIPTS);
  });

  it("uses the legacy addListener API when addEventListener is missing on media queries", async () => {
    const env = context({ mobile: false, legacyMedia: true });
    appBootScript.runInContext(env.ctx);
    await env.flushScripts();
    equal(env.ctx.document.documentElement.dataset.herdrLayout, "desktop");
    env.setMobile(true);
    env.triggerMediaChange();
    equal(env.reloads(), 1, "legacy listener still triggers the layout reload");
  });
});
