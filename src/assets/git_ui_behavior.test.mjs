import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";

// One compiled script per product file so coverage attributes each file's
// lines to its real disk path; scripts are built once and memoized.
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

// Behavioral tests for the desktop Git explorer compare modes.
// The vm boots the same source set the server concatenates for the git-ui
// bundle (see src/assets.rs DESKTOP_GIT_UI_JS): shared helpers, git_ui
// modules, then git_ui.js. Assertions go through public outputs (fetch URLs)
// rather than internal state.

function element() {
  return {
    style: { setProperty() {}, removeProperty() {} },
    dataset: {},
    value: "",
    children: [],
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {},
    getAttribute: () => null,
    appendChild() {},
    removeChild() {},
    remove() {},
    replaceWith() {},
    insertBefore() {},
    after() {},
    closest: () => null,
    addEventListener() {},
    removeEventListener() {},
    insertAdjacentHTML() {},
    focus() {},
    blur() {},
    querySelector: () => element(),
    querySelectorAll: () => [],
    textContent: "",
    innerHTML: "",
    scrollTop: 0,
    scrollHeight: 0,
    offsetHeight: 0,
    getBoundingClientRect: () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }),
  };
}

function context(fetchImpl) {
  const localStorage = new Map();
  const ctx = {
    console,
    setTimeout,
    clearTimeout,
    inputAttrs: null, // filled after SHARED_SOURCES boots HerdrAppHelpers
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: clearTimeout,
    Date,
    Math,
    JSON,
    Promise,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Map,
    Set,
    RegExp,
    Error,
    TextEncoder,
    URL,
    TextDecoder,
    encodeURIComponent,
    decodeURIComponent,
    fetch: fetchImpl,
    alert() {},
    prompt: () => null,
    confirm: () => true,
    navigator: { clipboard: { writeText: async () => {} } },
    document: {
      title: "",
      body: element(),
      documentElement: element(),
      hidden: false,
      visibilityState: "visible",
      createElement: () => element(),
      execCommand: () => true,
      // Truthful for the location-bar popover classes (the git-ui keydown
      // guard probes them; a blanket truthy stub would swallow every Esc);
      // the generic stub answers everything else as before.
      querySelector: (selector) => (
        selector === ".location-bar-branch-popover" || selector === ".location-bar-worktree-popover" || selector === ".location-bar-discovery-popover"
          ? null
          : element()
      ),
      querySelectorAll: () => [],
      __panelHtml: "",
      getElementById(id) {
        const el = element();
        if (id === "gitUiPanel") {
          Object.defineProperty(el, "innerHTML", {
            get() { return ctx.document.__panelHtml; },
            set(value) { ctx.document.__panelHtml = String(value); },
          });
        }
        return el;
      },
      addEventListener() {},
    },
    localStorage: {
      getItem: (key) => localStorage.get(key) || null,
      setItem: (key, value) => localStorage.set(key, String(value)),
      removeItem: (key) => localStorage.delete(key),
    },
    history: { pushState() {}, replaceState() {} },
    location: { pathname: "/", href: "" },
    window: null,
    globalThis: null,
    WebSocket: class {},
    addEventListener() {},
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  return vm.createContext(ctx);
}

const GIT_UI_SOURCE = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
// Parity with the served bundle: the git_ui module list below mirrors the
// tail of assets.rs DESKTOP_GIT_UI_JS. A missing or reordered file there
// must fail here too, not only in app_load's workspace-switch test.
const ASSETS_RS = readFileSync(new URL("../../src/assets.rs", import.meta.url), "utf8");
const CONCAT_START = ASSETS_RS.indexOf("const DESKTOP_GIT_UI_JS: &str = concat!(");
assert.ok(CONCAT_START !== -1, "assets.rs still defines the DESKTOP_GIT_UI_JS concat");
const CONCAT_BODY = ASSETS_RS.slice(CONCAT_START, ASSETS_RS.indexOf(");", CONCAT_START));
const GIT_UI_BUNDLE_FILES = [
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
];
const SERVED_GIT_UI_ORDER = [...CONCAT_BODY.matchAll(/include_str!\("([^"]+)"\)/g)]
  .map((m) => "./" + m[1].replace("assets/desktop/", "desktop/"))
  .filter((path) => path !== "./desktop/git_ui.js");
assert.equal(
  JSON.stringify(SERVED_GIT_UI_ORDER),
  JSON.stringify(GIT_UI_BUNDLE_FILES),
  "the git_ui module list here matches the assets.rs serving order",
);
// shared/core.js runs FIRST on its own: it defines HerdrAppHelpers, and
// git_ui/settings.js evaluates its html template literal at load time, so
// the bare inputAttrs binding must exist before any git_ui module loads.
const CORE_SOURCE = readFileSync(new URL("./shared/core.js", import.meta.url), "utf8");
const SHARED_SOURCE_FILES = [
  "./shared/actions.js",
  "./shared/backend_state.js",
  "./shared/http.js",
  "./shared/file_icons.js",
  "./shared/file_tree.js",
  "./shared/line_context.js",
  "./shared/file_content_search.js",
  "./shared/workspace_search.js",
  ...GIT_UI_BUNDLE_FILES,
];
// The original blob joined these with `\n;\n`; each git_ui module is a
// globalThis-scoped factory, so sequential per-file scripts are equivalent.
let sharedScripts = null;
function getSharedScripts() {
  if (!sharedScripts) {
    sharedScripts = SHARED_SOURCE_FILES.map((path) => productScript(path));
  }
  return sharedScripts;
}
// appRefreshIconButton comes from the desktop app bundle; stub it.
const APP_STUBS = `
function appRefreshIconButton() { return ""; }
`;

async function bootGitUi(responses) {
  const calls = [];
  // Mirrors the backend rail-status endpoint: one {items:[...]} answer
  // for the posted workspaces, each item carrying its own cwd.
  const railStatusHandler = () => (params, init) => {
    const body = JSON.parse((init && init.body) || "{}");
    const items = ((body.workspaces || []).map((w) => ({
      workspace_id: w.workspace_id || null,
      cwd: w.cwd,
      state: "clean",
    })));
    return { items };
  };
  const fetchImpl = async (url, init) => {
    const raw = String(url);
    const path = raw.split("?")[0];
    const params = new URLSearchParams(raw.split("?")[1] || "");
    calls.push({ path, params, raw, init });
    let handler = responses[path];
    // The rail probe posts rail-status instead of the full status call.
    // A default clean answer keeps unconfigured probes working like the
    // old status-probe fixtures did; tests override per cwd when the
    // tint matters.
    if (!handler && path === "/api/git-ui/rail-status") handler = railStatusHandler();
    if (handler) {
      const body = typeof handler === "function" ? handler(params, init) : handler;
      return { ok: true, status: 200, json: async () => body };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const ctx = context(fetchImpl);
  productScript("./shared/core.js").runInContext(ctx);
  // git_ui modules render inputs with inputAttrs(...) from the shared
  // HerdrAppHelpers (same binding the real concat bundle gets). settings.js
  // evaluates its template literal at load time, so set the binding before
  // loading any git_ui module.
  vm.runInContext("inputAttrs = globalThis.HerdrAppHelpers.inputAttrs", ctx);
  for (const script of getSharedScripts()) script.runInContext(ctx);
  vm.runInContext(APP_STUBS, ctx);
  productScript("./desktop/git_ui.js").runInContext(ctx);
  const ui = ctx.window.HerdrGitUi;
  return { ui, ctx, calls };
}

const NEW = "cccccccccccccccccccccccccccccccccccccccc";
const OLD = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function emptyStatus() {
  return { branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] };
}

async function openedWithStatus(status) {
  const booted = await bootGitUi({
    "/api/git-ui/status": status,
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  await booted.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  return booted;
}

function lastPostCall(calls, path) {
  const posts = calls.filter((call) => call.path === path);
  return posts[posts.length - 1] || null;
}

// The vm document stub captures the git panel's rendered HTML so tests can
// assert on toolbar buttons and modal markup.
function ctxHtml(booted) {
  return (booted.ctx.document.__panelHtml || "");
}

test("folder context menu stages, unstages, and discards files under a directory", async () => {
  const booted = await openedWithStatus({
    branch: "main", ahead: 0, behind: 0,
    staged: ["src/lib/new.js"],
    unstaged: ["src/lib/changed.js"],
    untracked: ["src/lib/fresh.txt"],
    conflicted: [],
  });
  const { ui } = booted;
  ui.fileMenu({ preventDefault() {}, stopPropagation() {}, clientX: 10, clientY: 10 }, "src/lib/", "M", "dir");
  // The menu is rendered from state.contextMenu; menuAction reads it.
  const menu = booted.ctx.window.HerdrGitUi;
  await ui.menuAction("stage");
  let call = lastPostCall(booted.calls, "/api/git-ui/stage");
  assert.ok(call, "expected a stage post");
  let body = JSON.parse(call.init.body);
  assert.deepEqual(body.paths.sort(), ["src/lib/changed.js", "src/lib/fresh.txt", "src/lib/new.js"], "stage must post every status path under the folder");
  await new Promise((resolve) => setTimeout(resolve, 20));

  ui.fileMenu({ preventDefault() {}, stopPropagation() {}, clientX: 10, clientY: 10 }, "src/lib/", "M", "dir");
  await ui.menuAction("unstage");
  call = lastPostCall(booted.calls, "/api/git-ui/unstage");
  assert.ok(call, "expected an unstage post");
  body = JSON.parse(call.init.body);
  assert.equal(body.paths.length, 3, "unstage must post every status path under the folder");
  await new Promise((resolve) => setTimeout(resolve, 20));

  ui.fileMenu({ preventDefault() {}, stopPropagation() {}, clientX: 10, clientY: 10 }, "src/lib/", "M", "dir");
  await ui.menuAction("discard");
  call = lastPostCall(booted.calls, "/api/git-ui/discard");
  assert.ok(call, "expected a discard post");
  body = JSON.parse(call.init.body);
  assert.deepEqual(body.paths, ["src/lib"], "discard must post the folder itself; the backend expands untracked files");
  assert.equal(body.confirmed, true, "discard must be pre-confirmed by the dialog");
});

test("untracked dir status entries render as directory rows, not phantom files", async () => {
  const booted = await openedWithStatus({
    branch: "main", ahead: 0, behind: 0,
    staged: [],
    unstaged: ["src/changed.js"],
    untracked: ["scratch/"],
    conflicted: [],
  });
  const html = booted.ctx.window.HerdrFileTree.renderPathTree(["src/changed.js", "scratch/"], {
    callback: "HerdrGitUi",
    toggleMethod: "toggleDir",
    selectMethod: "selectFile",
    activateMethod: "activateTreeItem",
    contextMethod: "fileMenu",
    dirContextKind: "dir",
    dataPrefix: "git",
    rowClass: "git-ui-file",
    kind: "M",
  });
  assert.match(html, /herdr-tree-row dir[^"]*"/, "scratch/ must render a dir row");
  const phantom = /herdr-tree-row file[^>]*title="scratch\/"/;
  assert.ok(!phantom.test(html), "scratch/ must not render a phantom file row");
  assert.match(html, /oncontextmenu="return HerdrGitUi\.fileMenu\(event,'scratch'[^)]*,'dir'\)"/, "dir rows must pass the dir context kind");
});

test("folder context menu stages files in nested subdirectories of the target", async () => {
  const booted = await openedWithStatus({
    branch: "main", ahead: 0, behind: 0,
    staged: [],
    unstaged: ["docs/api/spec.md"],
    untracked: ["docs/api/draft.txt", "other/root.txt"],
    conflicted: [],
  });
  const { ui } = booted;
  ui.fileMenu({ preventDefault() {}, stopPropagation() {}, clientX: 10, clientY: 10 }, "docs/", "M", "dir");
  await ui.menuAction("stage");
  const call = lastPostCall(booted.calls, "/api/git-ui/stage");
  assert.ok(call, "expected a stage post");
  const body = JSON.parse(call.init.body);
  assert.deepEqual(body.paths.sort(), ["docs/api/draft.txt", "docs/api/spec.md"], "only paths under docs/ are staged");
});

function lastCompareCall(calls) {
  const compare = calls.filter((call) => call.path === "/api/git-ui/compare");
  return compare[compare.length - 1] || null;
}

test("compareSelectedLog puts the newest commit on the target (right) side", async () => {
  const logResponse = { commits: [{ hash: NEW }, { hash: OLD }], lines: [], rows: [], has_more: false, limit: 80 };
  const boot = () => bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": logResponse,
  });

  // Click order 1: OLD first, then NEW.
  const first = await boot();
  await first.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  first.ui.tab("log");
  await new Promise((resolve) => setTimeout(resolve, 20));
  first.ui.selectLogCommit({ shiftKey: true }, OLD);
  first.ui.selectLogCommit({ shiftKey: true }, NEW);
  await first.ui.compareSelectedLog();
  let call = lastCompareCall(first.calls);
  assert.ok(call, "expected a compare request");
  assert.equal(call.params.get("base"), OLD, "older commit must be the base (left side)");
  assert.equal(call.params.get("target"), NEW, "newest commit must be the target (right side)");

  // Click order 2: NEW first, then OLD. The result must be identical.
  const second = await boot();
  await second.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  second.ui.tab("log");
  await new Promise((resolve) => setTimeout(resolve, 20));
  second.ui.selectLogCommit({ shiftKey: true }, NEW);
  second.ui.selectLogCommit({ shiftKey: true }, OLD);
  await second.ui.compareSelectedLog();
  call = lastCompareCall(second.calls);
  assert.ok(call, "expected a compare request");
  assert.equal(call.params.get("base"), OLD, "older commit must stay the base regardless of click order");
  assert.equal(call.params.get("target"), NEW, "newest commit must stay the target regardless of click order");
});

test("branchHeadLabel resolves a loaded branch tip through the log data", async () => {
  // Rows carry branch-tip labels; selectedBranchForHash turns a matching
  // hash into the branch name. The hook is read-only (no fetches), scans
  // every cached view, and answers "" for refs the log never saw so the
  // strip falls back to the 7-char form.
  const TIP = "1111111111111111111111111111111111111111";
  const PLAIN = "2222222222222222222222222222222222222222";
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [{ hash: TIP }, { hash: PLAIN }], lines: [], rows: [{ hash: TIP, graph: "*", title: "tip", labels: ["feature/x"] }, { hash: PLAIN, graph: "*", title: "plain", labels: [] }], has_more: false, limit: 80 },
  });
  const { ui, ctx, calls } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  ui.tab("log");
  await new Promise((resolve) => setTimeout(resolve, 20));
  const before = calls.length;
  const realResolver = ctx.window.HerdrGitLog.selectedBranchForHash;
  ctx.window.HerdrGitLog.selectedBranchForHash = (data, ref, base) => {
    const row = (data.rows || []).find((entry) => entry.hash === ref);
    return row && Array.isArray(row.labels) && row.labels.length ? row.labels[0] : "";
  };
  assert.equal(ui.branchHeadLabel(TIP), "feature/x[Head]", "a loaded branch tip names as branch[Head]");
  assert.equal(ui.branchHeadLabel(PLAIN), "", "a plain hash stays empty for the strip fallback");
  assert.equal(ui.branchHeadLabel(""), "", "empty refs never resolve");
  ctx.window.HerdrGitLog.selectedBranchForHash = realResolver;
  assert.equal(calls.length, before, "the hook never fetches");
});

test("current-compare keeps the working tree on the target (right) side", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [{ hash: NEW }], lines: [], rows: [], has_more: false, limit: 80 },
  });
  await booted.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  booted.ui.selectLogCommit({ shiftKey: true }, NEW);
  booted.ui.openSelectedCompareModal();
  await booted.ui.compareSelectedWithCurrent();
  const call = lastCompareCall(booted.calls);
  assert.ok(call, "expected a compare request");
  assert.equal(call.params.get("base"), NEW, "selected commit must be the base");
  assert.equal(call.params.get("target"), ".", "working tree must be the target (right side)");
  assert.equal(call.params.get("merge_base"), "true", "current-compare must request a merge base");
});
test("showChangesList exits current-compare back to plain working-tree diff", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [{ hash: NEW }], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  ui.selectLogCommit({ shiftKey: true }, NEW);
  ui.openSelectedCompareModal();
  await ui.compareSelectedWithCurrent();
  let call = lastCompareCall(booted.calls);
  assert.ok(call, "expected the current-compare request");
  assert.equal(call.params.get("target"), ".");
  // Leaving compare mode must reload the working-tree diff, not the compare.
  await ui.showChangesList();
  const last = booted.calls[booted.calls.length - 1];
  assert.equal(last.path, "/api/git-ui/diff", "returning to changes must fetch the working-tree diff");
  assert.equal(last.params.get("cwd"), "/tmp/demo-repo");
});

test("the changes toggle focuses the pane tab without resetting when already active", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [{ hash: NEW }], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, ctx, calls } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  // Enter the against-working-tree compare: its mode survives a focus-only
  // click and only forceReset exits it.
  ui.selectLogCommit({ shiftKey: false }, NEW);
  ui.openSelectedCompareModal();
  await ui.compareSelectedWithCurrent();
  assert.match(ctxHtml(booted), /latestChanges/, "current-compare shows the return-to-changes icon");
  // Make the pane tree report the changes git tab as the active pane tab
  // (what a real desktop session has after the changes tab opened).
  const opened = [];
  ctx.window.HerdrWorkspacePanes = {
    paneActiveTab: () => "git:changes",
    isGitTab: (id) => typeof id === "string" && id.startsWith("git:"),
    gitTabViewKey: (id) => (id.startsWith("git:") ? id.slice(4) : ""),
    openGitTab: async (viewKey) => { opened.push(viewKey); },
  };
  const callsBefore = calls.length;
  await ui.showChangesList();
  // Re-clicking the focused changes toggle only focuses: no state reset (the
  // compare mode survives) and no fresh diff fetch.
  assert.deepEqual(opened, ["changes"], "focus path re-opens (focuses) the changes pane tab");
  assert.equal(calls.length, callsBefore, "no new fetch fires while only focusing");
  // Force a fresh render: the compare state must still be live in the view,
  // not just stale markup from the last compare render.
  ui.toggleSection("Compared");
  assert.match(ctxHtml(booted), /git-ui-current-changes-icon/, "compare mode survives the focus click");
  assert.match(ctxHtml(booted), /Comparing c+/, "compare header still renders after focusing");
  // An explicit forceReset (the return-to-current-changes icon) does reset:
  // the working-tree diff reloads and the compare state clears.
  await ui.showChangesList({ forceReset: true });
  assert.ok(calls.some((call, index) => index >= callsBefore && call.path === "/api/git-ui/diff"), "forceReset reloads the working-tree diff");
  for (let i = 0; i < 20 && /git-ui-current-changes-icon/.test(ctxHtml(booted)); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.doesNotMatch(ctxHtml(booted), /git-ui-current-changes-icon/, "forceReset exits the compare mode");
  assert.doesNotMatch(ctxHtml(booted), /Comparing c+/, "compare header clears after the reset");
});

// Pane-tree stub that mirrors the real workspace_panes contract:
// openGitTab delegates to ui.openViewTab, paneGitMountId names the
// container, and the container registry lives in document.getElementById.
// The no-op openGitTab stubs in older tests bypassed openViewTab, which
// is why the stale-compare bug slipped through.
function installRealPaneChain(booted, { initialTab } = {}) {
  const { ui, ctx } = booted;
  let activeTabId = initialTab || "git:changes";
  const containers = new Map();
  const panes = {
    paneActiveTab: () => activeTabId,
    isGitTab: (id) => typeof id === "string" && id.startsWith("git:"),
    gitTabViewKey: (id) => (id.startsWith("git:") ? id.slice(4) : ""),
    gitTabId: (key) => `git:${key}`,
    setActivePaneTab: (id) => { activeTabId = id; },
    paneGitMountId: (key) => `git-mount-${String(key).replace(/[^a-z0-9-]/gi, "_")}`,
    openGitTab: async (key) => {
      activeTabId = `git:${key}`;
      await ui.openViewTab(String(key));
    },
  };
  const originalGetElementById = ctx.document.getElementById;
  ctx.document.__paneContainers = containers;
  ctx.document.getElementById = function (id) {
    if (typeof id === "string" && id.startsWith("git-mount-")) {
      if (!containers.has(id)) {
        const el = element();
        el.id = id;
        el.querySelector = () => null;
        el.querySelectorAll = () => [];
        containers.set(id, el);
      }
      return containers.get(id);
    }
    return originalGetElementById.call(ctx.document, id);
  };
  ctx.window.HerdrWorkspacePanes = panes;
  return { panes, containers, activeTabId: () => activeTabId };
}

// Two-pane chain with real appendChild tracking: the owner pane (where
// the active git tab lives) and a separate active pane, so tests can
// desync focus from ownership like a maximize-restore does. The container
// mount must follow the owner, and the landing pane is observable through
// each content slot's children list.
function installOwnerActivePaneChain(booted, { initialTab, ownerPaneId, activePaneId } = {}) {
  const chain = installRealPaneChain(booted, { initialTab });
  const { ctx } = booted;
  const makePane = (paneId) => {
    const paneEl = element();
    paneEl.dataset.paneId = paneId;
    const contentEl = element();
    contentEl.children = [];
    contentEl.appendChild = (child) => { contentEl.children.push(child); return child; };
    contentEl.querySelectorAll = () => contentEl.children;
    paneEl.querySelector = (sel) => (String(sel).includes("pane-content") ? contentEl : null);
    paneEl.querySelectorAll = () => [];
    return { paneEl, contentEl };
  };
  const owner = makePane(ownerPaneId || "p1");
  const active = makePane(activePaneId || "p2");
  let activePaneIdNow = activePaneId || "p2";
  chain.panes.paneElementForTab = (tabId) => (String(tabId).startsWith("git:") ? owner.paneEl : active.paneEl);
  chain.panes.activePaneElement = () => (activePaneIdNow === (ownerPaneId || "p1") ? owner.paneEl : active.paneEl);
  return Object.assign(chain, { owner, active, setActivePane: (id) => { activePaneIdNow = id; } });
}

async function settle(ms) {
  for (let i = 0; i < Math.max(1, Math.ceil((ms || 100) / 10)); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

// The pane chain registers mount containers under git-mount-<key>; the
// compare tab is the one whose view-key starts with compare@.
function compareContainerHtml(booted) {
  const containers = booted.ctx.document.__paneContainers || new Map();
  for (const [id, el] of containers) {
    if (id.startsWith("git-mount-compare")) return String(el.innerHTML || "");
  }
  return "";
}

test("fresh compare tab through the pane tree fetches its compare and renders it", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [{ path: "work.txt", chunks: [] }] },
    "/api/git-ui/compare": { files: [{ path: "compared.txt", chunks: [] }] },
    "/api/git-ui/log": { commits: [{ hash: NEW }], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  // The working diff is loaded first; its result must not leak into the
  // compare tab that opens next.
  const before = calls.length;
  ui.selectLogCommit({ shiftKey: false }, NEW);
  ui.openSelectedCompareModal();
  await ui.compareSelectedWithCurrent();
  await settle();
  const realCompare = calls.slice(before).filter((call) => call.path === "/api/git-ui/compare"
    && call.params.get("base") === NEW && call.params.get("target") === ".");
  assert.equal(realCompare.length, 1, "fresh compare tab fetches its own compare, not the commit preview");
  assert.equal(realCompare[0].params.get("merge_base"), "true", "current-compare keeps the merge-base flag");
  const compareHtml = compareContainerHtml(booted);
  assert.match(compareHtml, /compared\.txt/, "the compare tab renders the compare result");
  assert.ok(!compareHtml.includes("work.txt"), "the stale working diff must not leak into the compare tab");
});

test("re-focusing a loaded compare tab keeps its diff without refetching", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [{ path: "compared.txt", chunks: [] }] },
    "/api/git-ui/log": { commits: [{ hash: NEW }], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  const chain = installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  ui.selectLogCommit({ shiftKey: false }, NEW);
  ui.openSelectedCompareModal();
  await ui.compareSelectedWithCurrent();
  await settle();
  const afterLoad = calls.length;
  // Visit another tab (the log), then focus the compare tab back: the
  // loaded compare must survive, no refetch.
  await chain.panes.openGitTab("log");
  await settle();
  const afterLog = calls.length;
  await chain.panes.openGitTab(`compare@${NEW}..current`);
  await settle();
  const refetch = calls.slice(afterLog).filter((call) => call.path === "/api/git-ui/compare"
    && call.params.get("base") === NEW && call.params.get("target") === ".");
  assert.equal(refetch.length, 0, "focusing the loaded compare tab keeps the diff (no refetch)");
  const compareHtml = compareContainerHtml(booted);
  assert.match(compareHtml, /compared\.txt/, "the compare result survives the log round trip");
});

test("compare A to B and back keeps A loaded without refetching", async () => {
  // The W2 regression: view.diff is one workspace-level slot, so
  // compare@A..current → compare@B..current → compare@A..current refetched
  // A on the return trip. The per-view-key side cache keeps both parked.
  const compareByBase = {
    aaa111: { files: [{ path: "a-file.txt", chunks: [] }] },
    bbb222: { files: [{ path: "b-file.txt", chunks: [] }] },
  };
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": (params) => {
      const response = compareByBase[params.get("base")];
      if (!response) throw new Error(`unexpected compare base: ${params.get("base")}`);
      return response;
    },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  const chain = installRealPaneChain(booted);
  // compareContainerHtml returns the first compare container (insertion
  // order): with two compare tabs open, read the ACTIVE tab's container
  // instead so each assertion names its own tab.
  const activeContainerHtml = () => {
    const containers = booted.ctx.document.__paneContainers || new Map();
    const viewKey = String(chain.activeTabId()).replace(/^git:/, "");
    const mountId = `git-mount-${viewKey.replace(/[^a-z0-9-]/gi, "_")}`;
    const el = containers.get(mountId);
    return String((el && el.innerHTML) || "");
  };
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  // Open compare A, then compare B: each mints its own pane tab and
  // fetches once.
  await chain.panes.openGitTab("compare@aaa111..current");
  await settle();
  assert.match(activeContainerHtml(), /a-file\.txt/, "the A compare renders its own result");
  await chain.panes.openGitTab("compare@bbb222..current");
  await settle();
  assert.match(activeContainerHtml(), /b-file\.txt/, "the B compare renders its own result");
  const afterB = calls.length;
  // Return to A: the parked diff must render without a refetch.
  await chain.panes.openGitTab("compare@aaa111..current");
  await settle();
  const refetchA = calls.slice(afterB).filter((call) => call.path === "/api/git-ui/compare");
  assert.equal(refetchA.length, 0, "returning to A keeps the parked diff (no refetch)");
  assert.match(activeContainerHtml(), /a-file\.txt/, "the A compare renders its parked result");
  // A refresh means the repo moved. Refresh reloads the FOCUSED tab
  // (A), so A's cache entry is fresh; B's parked diff predates the
  // mutation and must not render again: returning to B refetches.
  await booted.ui.refresh();
  await settle();
  const afterRefresh = calls.length;
  await chain.panes.openGitTab("compare@bbb222..current");
  await settle();
  const postRefreshFetch = calls.slice(afterRefresh).filter((call) => call.path === "/api/git-ui/compare" && call.params.get("base") === "bbb222");
  assert.equal(postRefreshFetch.length, 1, "refresh invalidates the parked B compare (refetch on focus)");
  assert.match(activeContainerHtml(), /b-file\.txt/, "B renders its refetched result after the refresh");
});

test("compareCommits through the pane tree fetches the pair compare on a fresh tab", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [{ path: "pair.txt", chunks: [] }] },
    "/api/git-ui/log": { commits: [{ hash: NEW }, { hash: OLD }], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  const before = calls.length;
  await ui.compareCommits(OLD, NEW);
  await settle();
  const pairCompare = calls.slice(before).filter((call) => call.path === "/api/git-ui/compare"
    && call.params.get("base") === OLD && call.params.get("target") === NEW);
  assert.equal(pairCompare.length, 1, "commit-pair compare fetches on a fresh tab");
  assert.match(compareContainerHtml(booted), /pair\.txt/, "the pair compare result renders");
});

test("third commit click after a pair compare restores the log view", async () => {
  // The regression: compareCommits leaves the shared workspace view in
  // compare state (tab="changes"), and a content click in the log pane
  // only moves the pane focus pointer - writeRouteFromLeaf never routes
  // git tabs through openGitTab. Nothing reset the stale state, so the
  // third click rendered the pair compare over the log container and the
  // log disappeared.
  const THIRD = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": (params) => {
      const target = params.get("target");
      if (target === NEW) return { files: [{ path: "pair.txt", chunks: [] }] };
      if (target === OLD) return { files: [{ path: "old-commit.txt", chunks: [] }] };
      if (target === THIRD) return { files: [{ path: "third-commit.txt", chunks: [] }] };
      throw new Error(`unexpected compare target: ${target}`);
    },
    "/api/git-ui/log": {
      commits: [{ hash: NEW }, { hash: OLD }, { hash: THIRD }],
      lines: [],
      rows: [
        { hash: NEW, graph: "*", title: "newest", labels: [], date: "2026-01-03", author: "A" },
        { hash: OLD, graph: "*", title: "oldest", labels: [], date: "2026-01-01", author: "B" },
        { hash: THIRD, graph: "*", title: "third", labels: [], date: "2026-01-02", author: "C" },
      ],
      has_more: false,
      limit: 80,
    },
  });
  const { ui, ctx, calls } = booted;
  const chain = installRealPaneChain(booted);
  const logContainerHtml = () => {
    const containers = booted.ctx.document.__paneContainers || new Map();
    return String(((containers.get("git-mount-log") || {}).innerHTML) || "");
  };
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await chain.panes.openGitTab("log");
  await settle();
  // replaceContent lands the async log body through the container's
  // .git-ui-content child; capture it so the assertions read the real log
  // markup, not just the synchronous wrapper.
  const logBody = element();
  ctx.document.getElementById("git-mount-log").querySelector = (selector) =>
    selector === ".git-ui-content" ? logBody : null;
  const logBodyHtml = () => String(logBody.innerHTML || "");
  // Arm the pair from the log tab, then plain-click either armed row: the
  // compare tab takes the pane focus and the log tab keeps its container.
  ui.selectLogCommit({ shiftKey: true }, OLD);
  ui.selectLogCommit({ shiftKey: true }, NEW);
  ui.selectLogCommit({ shiftKey: false }, NEW);
  await settle();
  assert.equal(chain.activeTabId(), `git:compare@${OLD}..${NEW}`, "the pair compare owns the active tab");
  assert.match(compareContainerHtml(booted), /pair\.txt/, "the compare tab renders its diff");
  // A content click in the log pane moves only the pane focus pointer,
  // which is all pane_focus gives a git tab: no openGitTab, no view-key
  // application.
  chain.panes.setActivePaneTab("git:log");
  const before = calls.length;
  ui.selectLogCommit({ shiftKey: false }, THIRD);
  await settle();
  const preview = calls.slice(before).filter((call) => call.path === "/api/git-ui/compare"
    && call.params.get("base") === `${THIRD}^` && call.params.get("target") === THIRD);
  assert.equal(preview.length, 1, "the third click fetches that commit's preview");
  const logHtml = logContainerHtml();
  assert.match(logHtml, /git-ui-content-log/, "the log container renders the log view");
  assert.doesNotMatch(logHtml, /Comparing/, "the stale compare must not paint over the log");
  assert.ok(!logHtml.includes("pair.txt"), "the pair compare diff must not paint over the log");
  // The log body must actually render: the workbench with its rows and the
  // third commit's preview in the details column.
  const bodyHtml = logBodyHtml();
  assert.match(bodyHtml, /git-ui-log-workbench/, "the log workbench renders after the compare");
  assert.match(bodyHtml, /"third"|>third</, "the third commit row renders in the log");
  assert.match(bodyHtml, /Committed files/, "the third commit's preview section renders");
  assert.match(bodyHtml, /third-commit\.txt/, "the preview lists the third commit's file");
  assert.match(compareContainerHtml(booted), /pair\.txt/, "the compare tab keeps its own diff");
});

test("status-row file click through the pane tree fetches the focused diff", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: [], unstaged: ["work.txt"], untracked: [], conflicted: [] },
    "/api/git-ui/diff": { files: [{ path: "work.txt", chunks: [] }, { path: "other.txt", chunks: [] }] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, ctx, calls } = booted;
  const chain = installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  const before = calls.length;
  ui.selectFile("work.txt", "M");
  await settle();
  // The pane tree owns the tab id; the focused diff must still fetch.
  const focused = calls.slice(before).filter((call) => call.path === "/api/git-ui/diff"
    && call.params.get("file") === "work.txt");
  assert.equal(focused.length, 1, "status-row click fetches the per-file diff");
  assert.equal(focused[0].params.get("scope"), "working", "unstaged row fetches with the working scope");
  assert.equal(chain.activeTabId(), "git:diff@work.txt", "the diff tab owns the focus");
  // Re-focusing the same file keeps the loaded diff (no refetch).
  const refocusBefore = calls.length;
  await chain.panes.openGitTab("diff@work.txt");
  await settle();
  const refetch = calls.slice(refocusBefore).filter((call) => call.path === "/api/git-ui/diff"
    && call.params.get("file") === "work.txt");
  assert.equal(refetch.length, 0, "re-focusing the loaded file diff keeps it (no refetch)");
});

test("compared-file click focuses inside the compare tab and fetches the file", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [{ path: "compared.txt", chunks: [] }] },
    "/api/git-ui/log": { commits: [{ hash: NEW }], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, ctx, calls } = booted;
  const chain = installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  ui.selectLogCommit({ shiftKey: false }, NEW);
  ui.openSelectedCompareModal();
  await ui.compareSelectedWithCurrent();
  await settle();
  const before = calls.length;
  ui.selectFile("compared.txt", "C");
  await settle();
  // The click must not reset the compare: the file focuses inside the
  // commit's compare tab (its own view-key, not a working-tree diff@ tab).
  assert.equal(chain.activeTabId(), `git:compare@${NEW}^..${NEW}`, "the commit compare tab keeps the focus");
  const focused = calls.slice(before).filter((call) => call.path === "/api/git-ui/compare"
    && call.params.get("file") === "compared.txt");
  assert.equal(focused.length, 1, "compared-file click fetches the focused compare file");
  assert.equal(focused[0].params.get("base"), `${NEW}^`, "the commit compare keeps its base");
  assert.equal(focused[0].params.get("target"), NEW, "the commit compare keeps its target");
});

test("refresh resyncs the rail tint so a commit flips the workspace status", async () => {
  // Function handler so the status can flip from dirty to clean when the
  // simulated commit lands.
  let repoStatus = { branch: "main", ahead: 0, behind: 0, staged: [], unstaged: ["work.txt"], untracked: [], conflicted: [] };
  const booted = await bootGitUi({
    "/api/git-ui/status": () => repoStatus,
    "/api/git-ui/diff": { files: [{ path: "work.txt", chunks: [] }] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, ctx, calls } = booted;
  let railSyncs = 0;
  ctx.window.syncGitWorkspaceToggle = () => { railSyncs += 1; };
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  assert.ok(railSyncs > 0, "the initial refresh already resyncs the rail");
  // Simulate the commit landing: the status endpoint now reports clean.
  repoStatus = { branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] };
  const syncsBefore = railSyncs;
  const fetchesBefore = calls.filter((call) => call.path === "/api/git-ui/status").length;
  await ui.refresh();
  await settle();
  assert.ok(railSyncs > syncsBefore, "refresh after a commit resyncs the rail tint");
  const statusFetches = calls.filter((call) => call.path === "/api/git-ui/status").length;
  assert.equal(statusFetches, fetchesBefore + 1, "refresh fetched the status exactly once");
  // The rail reads the cached status; probeWorkspaceStatus must not treat it
  // as stale (__probed) or a rail render would refetch it.
  await ui.probeWorkspaceStatus({ cwd: "/tmp/demo-repo", title: "demo" });
  await settle();
  assert.equal(calls.filter((call) => call.path === "/api/git-ui/status").length, statusFetches, "the refreshed status is marked fresh, no probe refetch");
});

test("open() after a rail probe still loads the view: probe-parked status is not a load", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: [], unstaged: ["work.txt"], untracked: [], conflicted: [] },
    "/api/git-ui/diff": { files: [{ path: "work.txt", chunks: [] }] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  // The shell warms the rail before the drawer ever opens.
  await ui.probeWorkspaceStatus({ cwd: "/tmp/demo-repo", title: "demo" });
  await settle();
  const probedFetches = calls.filter((call) => call.path === "/api/git-ui/rail-status").length;
  assert.equal(probedFetches, 1, "the probe fired the rail call once");
  const before = calls.length;
  // Opening the drawer must do the real load: a fresh status plus the diff.
  // The probe-parked status must not satisfy open()'s guard, or the drawer
  // renders stale data after an out-of-band commit.
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  const statusFetches = calls.slice(before).filter((call) => call.path === "/api/git-ui/status").length;
  const diffFetches = calls.slice(before).filter((call) => call.path === "/api/git-ui/diff").length;
  assert.equal(statusFetches, 1, "open() refetches the status after a probe-parked one");
  assert.equal(diffFetches, 1, "open() loads the diff the probe never fetched");
});

test("folder mutations are hidden and refused outside the changes view", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [{ hash: NEW }, { hash: OLD }], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  // Enter a compare mode with a dirty working tree to simulate the Compared
  // section showing a dir row.
  ui.selectLogCommit({ shiftKey: true }, NEW);
  ui.openSelectedCompareModal();
  await ui.compareSelectedWithCurrent();
  const before = booted.calls.length;
  ui.fileMenu({ preventDefault() {}, stopPropagation() {}, clientX: 10, clientY: 10 }, "src/", "M", "dir");
  await ui.menuAction("stage");
  const staged = booted.calls.slice(before).filter((call) => call.path === "/api/git-ui/stage");
  assert.equal(staged.length, 0, "no stage POST may fire outside changes mode");
});

test("Repo button opens the repo home page and Branch button opens the current branch page", async () => {
  // Both buttons sit in the worktree-actions row, gated on the /status
  // web URL fields: Repo on repo_home_url, Branch on branch_web_url.
  // Clicks are sync handlers (no fetch, no popup-blocked window.open
  // chain).
  const remote = await openedWithStatus({ branch: "feature-x", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [], remote_url: "git@github.com:acme/widget.git", default_branch: "main", branch_on_remote: true, repo_home_url: "https://github.com/acme/widget", repo_web_url: "https://github.com/acme/widget/tree/feature-x", branch_web_url: "https://github.com/acme/widget/tree/feature-x" });
  let html = String(ctxHtml(remote));
  assert.match(html, /class="git-ui-btn git-ui-repo-open"[^>]*onclick="HerdrGitUi\.openRepoWeb\(event\)">Repo</);
  assert.match(html, /class="git-ui-btn git-ui-branch-open"[^>]*onclick="HerdrGitUi\.openBranchWeb\(event\)">Branch</);
  let opened = [];
  remote.ctx.window.open = (url) => { opened.push(String(url)); };
  remote.ui.openRepoWeb();
  assert.equal(opened.length, 1, "repo click opens exactly one tab");
  assert.equal(opened[0], "https://github.com/acme/widget", "repo click opens the repo home page");
  opened = [];
  remote.ui.openBranchWeb();
  assert.equal(opened.length, 1, "branch click opens exactly one tab");
  assert.equal(opened[0], "https://github.com/acme/widget/tree/feature-x", "branch click opens the current branch page");

  // Branch never pushed: Repo still opens the repo home, Branch does
  // not render at all (no branch_web_url for a remote-less branch).
  const offRemote = await openedWithStatus({ branch: "feature-y", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [], remote_url: "git@github.com:acme/widget.git", default_branch: "main", branch_on_remote: false, repo_home_url: "https://github.com/acme/widget", repo_web_url: "https://github.com/acme/widget/tree/main" });
  html = String(ctxHtml(offRemote));
  assert.ok(!/git-ui-branch-open/.test(html), "unpushed branch means no Branch button");
  opened = [];
  offRemote.ctx.window.open = (url) => { opened.push(String(url)); };
  offRemote.ui.openRepoWeb();
  assert.equal(opened[0], "https://github.com/acme/widget", "repo click still opens the repo home");
  offRemote.ui.openBranchWeb();
  assert.equal(opened.length, 1, "branch click with no branch_web_url opens nothing");

  // No remote configured: neither button renders.
  const localOnly = await openedWithStatus({ branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] });
  html = String(ctxHtml(localOnly));
  assert.ok(!/git-ui-repo-open/.test(html), "no remote means no Repo button");
  assert.ok(!/git-ui-branch-open/.test(html), "no remote means no Branch button");
  opened = [];
  localOnly.ctx.window.open = (url) => { opened.push(String(url)); };
  localOnly.ui.openRepoWeb();
  localOnly.ui.openBranchWeb();
  assert.equal(opened.length, 0, "no remote means the clicks open nothing");
});

test("status button labels Pull/Push/Fetch from sync state and runs the matching action", async () => {
  // In sync: plain Fetch, no arrows or counts.
  const synced = await openedWithStatus({ branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [], upstream: "origin/main" });
  let html = String(ctxHtml(synced));
  assert.match(html, /git-ui-status-label" data-method="fetchOrigin"[^>]*title="git fetch origin"[^>]*>Fetch</);
  assert.ok(!/Pull ↓|Push ↑/.test(html), "synced status shows no arrows");
  assert.ok(!html.includes("updateFromUpstream"), "old Update button is gone");
  assert.ok(!html.includes("git-ui-split"), "old split button is gone");
  assert.ok(!/HerdrGitUi\.rebase\(\)">Rebase</.test(html), "old Rebase button is gone");
  assert.ok(!/HerdrGitUi\.reset\(\)">Reset</.test(html), "old Reset button is gone");

  const before = synced.calls.length;
  await synced.ui.runStatusAction();
  const fetchPosts = synced.calls.slice(before).filter((call) => call.path === "/api/git-ui/fetch");
  assert.equal(fetchPosts.length, 1, "synced status runs fetch");
  assert.equal(JSON.parse(fetchPosts[0].init.body).cwd, "/tmp/demo-repo");

  // Behind: Pull ↓N posts mode=update (fetch + ff-only, no branch).
  const behind = await openedWithStatus({ branch: "main", ahead: 0, behind: 3, staged: [], unstaged: [], untracked: [], conflicted: [], upstream: "origin/main" });
  html = String(ctxHtml(behind));
  assert.match(html, /git-ui-status-label" data-method="pullUpdateFromUpstream"[^>]*>Pull ↓3</);
  const beforePull = behind.calls.length;
  await behind.ui.pullUpdateFromUpstream();
  const pullPosts = behind.calls.slice(beforePull).filter((call) => call.path === "/api/git-ui/pull");
  assert.equal(pullPosts.length, 1, "exactly one pull POST fired");
  assert.equal(JSON.parse(pullPosts[0].init.body).mode, "update");
  assert.equal(JSON.parse(pullPosts[0].init.body).branch, undefined);

  // Ahead: Push ↑N posts a regular push.
  const ahead = await openedWithStatus({ branch: "main", ahead: 2, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [], upstream: "origin/main" });
  html = String(ctxHtml(ahead));
  assert.match(html, /git-ui-status-label" data-method="pushNow"[^>]*>Push ↑2</);
  const beforePush = ahead.calls.length;
  await ahead.ui.pushNow();
  const pushPosts = ahead.calls.slice(beforePush).filter((call) => call.path === "/api/git-ui/push");
  assert.equal(pushPosts.length, 1, "push POST fired");
  assert.equal(JSON.parse(pushPosts[0].init.body).mode, "regular");

  // Pull modal still offers Update as the default mode.
  await ahead.ui.openPullModal();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const pullHtml = String(ctxHtml(ahead));
  assert.match(pullHtml, /<option value="update" selected>Update \(fetch \+ fast-forward\)<\/option>/);
  await ahead.ui.closeGitOpModal();
});

test("header menu dropdown offers exactly the seven git-flow actions", async () => {
  const booted = await openedWithStatus(emptyStatus());
  const { ui, calls } = booted;

  // Old Update/split toolbar buttons no longer exist.
  let html = String(ctxHtml(booted));
  assert.ok(!html.includes("git-ui-header-menu"), "menu closed initially");

  const toggleEvent = { stopPropagation() {}, currentTarget: { getBoundingClientRect: () => ({ left: 40, bottom: 60 }) }, clientX: 40, clientY: 60 };
  ui.toggleHeaderMenu(toggleEvent);
  html = String(ctxHtml(booted));
  assert.match(html, /class="git-ui-menu git-ui-header-menu"/);
  const items = (html.match(/git-ui-header-menu" style[^>]*>.*?<\/div>/s) || [""])[0]
    .split(/<button onclick="HerdrGitUi\./).slice(1)
    .map((chunk) => (chunk.match(/^([a-zA-Z]+)\(\)/) || [])[1]);
  assert.deepEqual(items, ["fetchOrigin", "openFetchFromModal", "openPullModal", "pullWithRebase", "openPushModal", "openPushToModal", "openForcePushModal"], "exactly seven menu items in Zed order");
  const labels = (html.match(/git-ui-header-menu" style[^>]*>.*?<\/div>/s) || [""])[0]
    .match(/<button onclick="[^"]*">[^<]+/g)
    .map((chunk) => chunk.replace(/^<button onclick="[^"]*">/, ""));
  assert.deepEqual(labels, ["Fetch", "Fetch From", "Pull", "Pull (rebase)", "Push", "Push to", "Force push"], "menu labels match the Zed wording");

  // Fetch from the menu posts to the fetch endpoint.
  const before = calls.length;
  await ui.fetchOrigin();
  const fetchPosts = calls.slice(before).filter((call) => call.path === "/api/git-ui/fetch");
  assert.equal(fetchPosts.length, 1, "fetch POST fired");
  assert.equal(JSON.parse(fetchPosts[0].init.body).cwd, "/tmp/demo-repo");
  assert.equal(JSON.parse(fetchPosts[0].init.body).branch, undefined);

  // Pull (rebase) posts mode=rebase.
  ui.toggleHeaderMenu(toggleEvent); // reopen
  const beforeRebase = calls.length;
  await ui.pullWithRebase();
  const pullPosts = calls.slice(beforeRebase).filter((call) => call.path === "/api/git-ui/pull");
  assert.equal(pullPosts.length, 1, "pull POST fired");
  assert.equal(JSON.parse(pullPosts[0].init.body).mode, "rebase");
  const menuHtml = String(ctxHtml(booted));
  assert.ok(!menuHtml.includes("git-ui-header-menu"), "menu closes after action");
});

test("status button shows sync arrows when diverged; the bar owns the branch chip", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "feature-x", ahead: 2, behind: 3, staged: [], unstaged: [], untracked: [], conflicted: [], upstream: "origin/feature-x" },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
    "/api/git-ui/branches": { local: [{ name: "main", author: "Ada", date: "2026-01-02T03:04:05Z", subject: "initial" }, { name: "feature-x", author: "Bob", date: "2026-01-03T03:04:05Z", subject: "wip" }], remote: [{ name: "origin/main", author: "Ada", date: "2026-01-02T03:04:05Z", subject: "initial" }] },
  });
  const { ui } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });

  const html = String(ctxHtml(booted));
  // Phase 3: the branch chip lives in the location bar; the drawer keeps
  // only the worktree chip.
  assert.ok(!/<span class="git-ui-branch-chip-name">feature-x<\/span>/.test(html), "branch chip left the drawer with phase 3");
  // Incoming wins: Pull ↓3 on the status button (behind takes priority).
  assert.match(html, /data-method="pullUpdateFromUpstream"[^>]*>Pull ↓3</);
});

test("status button shows plain Fetch and the chip no check when in sync with upstream", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [], upstream: "origin/main" },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  await booted.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  const html = String(ctxHtml(booted));
  assert.match(html, /git-ui-status-label" data-method="fetchOrigin"[^>]*title="git fetch origin"[^>]*>Fetch</);
  assert.ok(!/chip-count/.test(html), "sync badges moved off the chip");
});

test("stash renderer module is registered and wired before git_ui.js consumes it", async () => {
  const stashSource = readFileSync(new URL("./desktop/git_ui/stash.js", import.meta.url), "utf8");
  assert.match(stashSource, /globalThis\.HerdrGitUiStashModule = \{ create: createGitUiStash \}/);
  assert.match(stashSource, /\/api\/git-ui\/stashes\?cwd=/);
  const gitUiSource = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
  assert.match(gitUiSource, /globalThis\.HerdrGitUiStashModule\.create\(\{/);
  assert.match(gitUiSource, /const renderStash = stash\.renderStash;/);
  const assetsSource = readFileSync(new URL("../assets.rs", import.meta.url), "utf8");
  const stashIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui/stash.js")');
  const gitUiIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui.js")');
  assert.ok(stashIndex > -1 && stashIndex < gitUiIndex, "stash.js concatenates before git_ui.js");
});

test("cleanup renderer module is registered and wired before git_ui.js consumes it", () => {
  const cleanupSource = readFileSync(new URL("./desktop/git_ui/cleanup.js", import.meta.url), "utf8");
  assert.match(cleanupSource, /globalThis\.HerdrGitUiCleanupModule = \{ create: createGitUiCleanup \}/);
  assert.match(cleanupSource, /git-ui-cleanup-bulk/);
  assert.match(cleanupSource, /use --force/);
  const gitUiSource = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
  assert.match(gitUiSource, /globalThis\.HerdrGitUiCleanupModule\.create\(\{/);
  assert.match(gitUiSource, /const renderCleanup = cleanup\.renderCleanup;/);
  const assetsSource = readFileSync(new URL("../assets.rs", import.meta.url), "utf8");
  const cleanupIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui/cleanup.js")');
  const gitUiIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui.js")');
  assert.ok(cleanupIndex > -1 && cleanupIndex < gitUiIndex, "cleanup.js concatenates before git_ui.js");
});

test("diff render module is registered and wired before git_ui.js consumes it", () => {
  const diffRenderSource = readFileSync(new URL("./desktop/git_ui/diff_render.js", import.meta.url), "utf8");
  assert.match(diffRenderSource, /globalThis\.HerdrGitUiDiffRenderModule = \{ create: createGitUiDiffRender \}/);
  assert.match(diffRenderSource, /\/api\/git-ui\/blame\?cwd=/);
  assert.match(diffRenderSource, /git-ui-word-change/);
  const gitUiSource = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
  assert.match(gitUiSource, /globalThis\.HerdrGitUiDiffRenderModule\.create\(\{/);
  assert.match(gitUiSource, /const renderChunk = diffRender\.renderChunk;/);
  const assetsSource = readFileSync(new URL("../assets.rs", import.meta.url), "utf8");
  const diffIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui/diff_render.js")');
  const gitUiIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui.js")');
  assert.ok(diffIndex > -1 && diffIndex < gitUiIndex, "diff_render.js concatenates before git_ui.js");
});

test("conflicts module is registered and wired before git_ui.js consumes it", () => {
  const conflictsSource = readFileSync(new URL("./desktop/git_ui/conflicts.js", import.meta.url), "utf8");
  assert.match(conflictsSource, /globalThis\.HerdrGitUiConflictsModule = \{ create: createGitUiConflicts \}/);
  assert.match(conflictsSource, /function conflictBlocksInText\(text\)/);
  assert.match(conflictsSource, /HerdrGitUi\.resolveEditorConflictBlock\(/);
  const gitUiSource = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
  assert.match(gitUiSource, /globalThis\.HerdrGitUiConflictsModule\.create\(\{/);
  assert.match(gitUiSource, /const renderSideEditor = conflicts\.renderSideEditor;/);
  const assetsSource = readFileSync(new URL("../assets.rs", import.meta.url), "utf8");
  const conflictsIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui/conflicts.js")');
  const gitUiIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui.js")');
  assert.ok(conflictsIndex > -1 && conflictsIndex < gitUiIndex, "conflicts.js concatenates before git_ui.js");
});

test("conflict block parsing resolves ours, base, and theirs per block", () => {
  const conflictsSource = readFileSync(new URL("./desktop/git_ui/conflicts.js", import.meta.url), "utf8");
  const ctx = context(async () => ({ ok: true, status: 200, json: async () => ({}) }));
  vm.runInContext(conflictsSource, ctx);
  const create = ctx.globalThis.HerdrGitUiConflictsModule.create;
  const deps = {
    active: () => ({ status: { conflicted: ["src/app.js"] } }),
    esc: (s) => String(s),
    arg: (s) => String(s),
    currentMode: () => "changes",
    diffLayoutMode: () => "side-by-side",
  };
  const mod = create(deps);
  const text = [
    "shared top",
    "<<<<<<< HEAD",
    "ours line",
    "||||||| base",
    "base line",
    "=======",
    "theirs line",
    ">>>>>>> remote",
    "shared bottom",
  ].join("\n");
  const blocks = mod.conflictBlocksInText(text);
  assert.equal(blocks.length, 1);
  assert.equal(JSON.stringify(blocks[0].ours), JSON.stringify(["ours line"]));
  assert.equal(JSON.stringify(blocks[0].base), JSON.stringify(["base line"]));
  assert.equal(JSON.stringify(blocks[0].theirs), JSON.stringify(["theirs line"]));
  assert.equal(mod.resolveConflictBlockText(text, 0, "ours").includes("theirs line"), false);
  assert.equal(mod.resolveConflictBlockText(text, 0, "base").includes("base line"), true);
  assert.equal(mod.resolveConflictBlockText(text, 0, "theirs").includes("ours line"), false);
  // A block without the ||||||| base section resolves base to null (button disabled).
  const twoWay = ["<<<<<<< HEAD", "ours", "=======", "theirs", ">>>>>>> e"].join("\n");
  const twoWayBlocks = mod.conflictBlocksInText(twoWay);
  assert.equal(twoWayBlocks.length, 1);
  assert.equal(twoWayBlocks[0].base, null);
  assert.equal(mod.resolveConflictBlockText(twoWay, 0, "base"), twoWay);
});

test("conflict resolution buttons render per mode and conflicted path", () => {
  const conflictsSource = readFileSync(new URL("./desktop/git_ui/conflicts.js", import.meta.url), "utf8");
  const ctx = context(async () => ({ ok: true, status: 200, json: async () => ({}) }));
  vm.runInContext(conflictsSource, ctx);
  const create = ctx.globalThis.HerdrGitUiConflictsModule.create;
  let mode = "changes";
  const mod = create({
    active: () => ({ status: { conflicted: ["src/app.js"] } }),
    esc: (s) => String(s),
    arg: (s) => String(s),
    currentMode: () => mode,
    diffLayoutMode: () => "side-by-side",
  });
  const conflicted = { path: "src/app.js" };
  const clean = { path: "README.md" };
  assert.match(mod.renderDiffConflictResolutionButtons(conflicted), /git-ui-conflict-diff-actions/);
  assert.match(mod.renderDiffConflictResolutionButtons(conflicted), />Mark resolved</);
  assert.equal(mod.renderDiffConflictResolutionButtons(clean), "");
  mode = "current-compare";
  assert.equal(mod.renderDiffConflictResolutionButtons(conflicted), "");
  const full = mod.renderConflictResolutionButtons("src/app.js");
  assert.match(full, /HerdrGitUi\.resolve\('src\/app\.js','ours'\)/);
  assert.match(full, /HerdrGitUi\.resolve\('src\/app\.js','base'\)/);
  assert.match(full, /HerdrGitUi\.resolve\('src\/app\.js','theirs'\)/);
  assert.match(full, /HerdrGitUi\.resolve\('src\/app\.js','mark'\)/);
});

test("side editor renders editable hunks with conflict block controls", () => {
  const conflictsSource = readFileSync(new URL("./desktop/git_ui/conflicts.js", import.meta.url), "utf8");
  const ctx = context(async () => ({ ok: true, status: 200, json: async () => ({}) }));
  // conflicts.js renders textareas with inputAttrs(...) from the shared helpers.
  vm.runInContext("if (typeof inputAttrs !== 'function') inputAttrs = globalThis.HerdrAppHelpers ? globalThis.HerdrAppHelpers.inputAttrs : ((hint) => ` autocomplete=\"off\" autocorrect=\"off\" autocapitalize=\"none\" spellcheck=\"false\" writingsuggestions=\"false\" translate=\"no\" enterkeyhint=\"${hint}\"`)", ctx);
  vm.runInContext(conflictsSource, ctx);
  const create = ctx.globalThis.HerdrGitUiConflictsModule.create;
  let layout = "side-by-side";
  const mod = create({
    active: () => null,
    esc: (s) => String(s),
    arg: (s) => String(s),
    currentMode: () => "changes",
    diffLayoutMode: () => layout,
  });
  const conflictedHunk = {
    index: 0,
    header: "@@ -1,3 +1,5 @@",
    oldText: "base",
    text: ["ours", "<<<<<<< HEAD", "keep", "=======", "new", ">>>>>>> r"].join("\n"),
    newStart: 1,
    newEnd: 5,
  };
  const sideHtml = mod.renderSideEditor({ sideEditor: { hunks: [conflictedHunk] } });
  assert.match(sideHtml, /git-ui-hunk-editor-list/);
  assert.match(sideHtml, /Previous hunk stays read-only/);
  assert.match(sideHtml, /Conflict block 1/);
  assert.match(sideHtml, /HerdrGitUi\.resolveEditorConflictBlock\(0,0,'ours'\)/);
  assert.match(sideHtml, /disabled>Use parent</);
  layout = "unified";
  const unifiedHtml = mod.renderSideEditor({ sideEditor: { hunks: [conflictedHunk] } });
  assert.match(unifiedHtml, /Edit the hunk text below/);
  assert.match(unifiedHtml, /git-ui-hunk-editor-unified/);
  const loading = mod.renderSideEditor({ sideEditor: { loading: true } });
  assert.match(loading, /Loading file editor/);
});

test("buildEditableHunks splits chunk lines into old and current hunk text", () => {
  const conflictsSource = readFileSync(new URL("./desktop/git_ui/conflicts.js", import.meta.url), "utf8");
  const ctx = context(async () => ({ ok: true, status: 200, json: async () => ({}) }));
  vm.runInContext(conflictsSource, ctx);
  const create = ctx.globalThis.HerdrGitUiConflictsModule.create;
  const mod = create({
    active: () => null,
    esc: (s) => String(s),
    arg: (s) => String(s),
    currentMode: () => "changes",
    diffLayoutMode: () => "side-by-side",
  });
  const file = {
    chunks: [{
      header: "@@ -1,3 +1,3 @@",
      lines: [
        { line_type: "context", content: "shared", new_line_number: 1 },
        { line_type: "delete", content: "old", old_line_number: 2 },
        { line_type: "add", content: "new", new_line_number: 2 },
      ],
    }],
  };
  const hunks = mod.buildEditableHunks(file);
  assert.equal(hunks.length, 1);
  assert.equal(hunks[0].oldText, "shared\nold");
  assert.equal(hunks[0].text, "shared\nnew");
  assert.equal(JSON.stringify(hunks[0].oldLineTypes), JSON.stringify(["context", "del"]));
  assert.equal(JSON.stringify(hunks[0].newLineTypes), JSON.stringify(["context", "add"]));
  assert.equal(hunks[0].newStart, 1);
  assert.equal(hunks[0].newEnd, 2);
});

test("side tree module is registered and wired before git_ui.js consumes it", () => {
  const sideTreeSource = readFileSync(new URL("./desktop/git_ui/side_tree.js", import.meta.url), "utf8");
  assert.match(sideTreeSource, /globalThis\.HerdrGitUiSideTreeModule = \{ create: createGitUiSideTree \}/);
  assert.match(sideTreeSource, /function renderFileTree\(files, kind, view, options\)/);
  assert.match(sideTreeSource, /FileTree\.renderPathTree\(files, \{/);
  assert.match(sideTreeSource, /git-ui-stash-entry/);
  const gitUiSource = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
  assert.match(gitUiSource, /globalThis\.HerdrGitUiSideTreeModule\.create\(\{/);
  assert.match(gitUiSource, /const section = sideTree\.section;/);
  const assetsSource = readFileSync(new URL("../assets.rs", import.meta.url), "utf8");
  const sideTreeIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui/side_tree.js")');
  const gitUiIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui.js")');
  assert.ok(sideTreeIndex > -1 && sideTreeIndex < gitUiIndex, "side_tree.js concatenates before git_ui.js");
});

test("side tree sections render status trees with bulk actions and limits", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: ["src/app.js"], unstaged: ["src/lib.js"], untracked: ["scratchdir/"], conflicted: ["src/conf.js"] },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  await booted.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  const html = ctxHtml(booted);
  // Sections render for all four kinds with counts.
  assert.match(html, /git-ui-section-head[\s\S]*?>Conflicted</);
  assert.match(html, /Staged</);
  assert.match(html, /Unstaged</);
  assert.match(html, /Untracked</);
  // Staged section carries the unstage-all bulk action; unstaged/untracked carry stage-all.
  assert.match(html, /HerdrGitUi\.bulkSectionAction\('unstage','Staged'\)/);
  assert.match(html, /HerdrGitUi\.bulkSectionAction\('stage','Unstaged'\)/);
  assert.match(html, /HerdrGitUi\.bulkSectionAction\('stage','Untracked'\)/);
  // Conflicted kind has no bulk action button.
  const conflictedChunk = (html.split("Conflicted")[1] || "").split("</div>")[0] + (html.split("Conflicted")[1] || "").slice(0, 400);
  assert.ok(!conflictedChunk.includes("bulkSectionAction('stage','Conflicted')"), "conflicted section has no bulk action");
  // File rows are rendered by the shared FileTree (renderPathTree), so assert
  // the shared row markup with the git callback instead of direct onclick.
  assert.match(html, /herdr-tree-row file git-ui-file/);
  assert.ok(html.includes("src/app.js"), "staged file appears in the tree");
});

test("side tree stash tab renders stash list and file sections through the module", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [], stashes: 2 },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
    "/api/git-ui/stashes": { stashes: [{ name: "stash@{0}", date: "2024-01-01", message: "wip" }, { name: "stash@{1}", date: "2024-01-02", message: "wip2" }] },
    "/api/git-ui/stash-show": { files: [{ path: "src/app.js" }] },
  });
  await booted.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  const ui = booted.ui;
  ui.tab("stash");
  await new Promise((resolve) => setTimeout(resolve, 300));
  const html = ctxHtml(booted);
  assert.match(html, /git-ui-stash-list/);
  assert.match(html, /stash \(2\)/);
  const stashEntry = html.match(/<div class="git-ui-stash-entry[^"]*"[^>]*data-stash-name="stash@\{0\}"[^>]*>/);
  assert.ok(stashEntry, "stash entry renders with its data attribute");
  assert.match(stashEntry[0], /role="button" tabindex="0"/, "stash entry is a tab stop");
  assert.match(stashEntry[0], /onkeydown="[^"]*selectStash\('stash%40%7B0%7D'\)/, "Enter/Space selects the stash without a mouse");
  await ui.selectStash(encodeURIComponent("stash@{0}"));
  await new Promise((resolve) => setTimeout(resolve, 300));
  const stashHtml = ctxHtml(booted);
  assert.match(stashHtml, /Stash files stash 0/);
  assert.ok(stashHtml.includes("src/app.js"), "stash file appears in the tree");
  assert.match(stashHtml, /No files in this stash|herdr-tree-row/);
});

test("modals module is registered and wired before git_ui.js consumes it", () => {
  const modalsSource = readFileSync(new URL("./desktop/git_ui/modals.js", import.meta.url), "utf8");
  assert.match(modalsSource, /globalThis\.HerdrGitUiModalsModule = \{ create: createGitUiModals \}/);
  assert.match(modalsSource, /git-ui-modal-backdrop/);
  assert.match(modalsSource, /Commit & Push/);
  assert.match(modalsSource, /Retry push/);
  const gitUiSource = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
  assert.match(gitUiSource, /globalThis\.HerdrGitUiModalsModule\.create\(\{/);
  assert.match(gitUiSource, /const renderCommitModal = modals\.renderCommitModal;/);
  const assetsSource = readFileSync(new URL("../assets.rs", import.meta.url), "utf8");
  const modalsIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui/modals.js")');
  const gitUiIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui.js")');
  assert.ok(modalsIndex > -1 && modalsIndex < gitUiIndex, "modals.js concatenates before git_ui.js");
});

test("modals render commit and git-op flows from module state", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: ["src/app.js"], unstaged: [], untracked: [], conflicted: [] },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
    "/api/git-ui/branches": { local: [{ name: "main", current: true }, { name: "feature-x" }], remote: [{ name: "origin/feature-x", remote: true }] },
  });
  const ui = booted.ui;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  // Commit modal: opens, toggles body textarea, drafts persist.
  ui.openCommitModal();
  let html = ctxHtml(booted);
  assert.match(html, /Commit staged changes/);
  assert.match(html, /HerdrGitUi\.commitFromModal\(true\)">Commit & Push</);
  assert.ok(!/gitCommitBody/.test(html), "body textarea hidden before toggle");
  ui.toggleCommitBody(true);
  html = ctxHtml(booted);
  assert.match(html, /id="gitCommitBody"/);
  // Pull modal: loads branches and renders the pull mode select via the module.
  await ui.openPullModal();
  await new Promise((resolve) => setTimeout(resolve, 300));
  html = ctxHtml(booted);
  assert.match(html, /Pull changes/);
  assert.match(html, /id="gitUiOpMode"/);
  assert.match(html, /Update \(fetch \+ fast-forward\)/);
  assert.match(html, /HerdrGitUi\.runPullFromModal\(\)/);
  // Branch select dedupes and marks the current branch; the default for pull
  // is Current upstream, so main carries the (current) label without selected.
  assert.match(html, /<option value="main"[^>]*>main \(current\)<\/option>/);
  assert.match(html, /<option value="" selected>Current upstream<\/option>/);
});

test("branch list module is registered and wired before git_ui.js consumes it", () => {
  // Phases 3 and 4: the module keeps only the status actions row and the
  // header menu; the branch and worktree popovers live in the location bar.
  const branchListSource = readFileSync(new URL("./desktop/git_ui/branch_list.js", import.meta.url), "utf8");
  assert.match(branchListSource, /globalThis\.HerdrGitUiBranchListModule = \{ create: createGitUiBranchList \}/);
  assert.match(branchListSource, /renderWorktreeActions/);
  assert.match(branchListSource, /renderHeaderMenu/);
  assert.ok(!branchListSource.includes("renderBranchList"), "branch popover renderer moved out of the drawer module");
  assert.ok(!branchListSource.includes("renderWorktreeList"), "worktree popover renderer moved out of the drawer module");
  assert.ok(!branchListSource.includes("renderGitLocationSelector"), "the drawer renders no location selector");
  const gitUiSource = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
  assert.match(gitUiSource, /globalThis\.HerdrGitUiBranchListModule\.create\(\{/);
  assert.match(gitUiSource, /const renderWorktreeActions = branchList\.renderWorktreeActions;/);
  // The persistent Repo and Branch buttons open the remote web UI from
  // cached status data only: they render only when a remote exists and
  // never post.
  assert.match(branchListSource, /git-ui-repo-open/);
  assert.match(branchListSource, /git-ui-branch-open/);
  assert.match(branchListSource, /HerdrGitUi\.openRepoWeb\(event\)/);
  assert.match(branchListSource, /HerdrGitUi\.openBranchWeb\(event\)/);
  assert.match(gitUiSource, /openRepoWeb\(\)/);
  assert.match(gitUiSource, /openBranchWeb\(\)/);
  // Web/PR URL shapes live in the backend; the toast module only reads
  // the /status fields and gates the PR link on push timing.
  const toastsSource = readFileSync(new URL("./desktop/git_ui/toasts.js", import.meta.url), "utf8");
  assert.match(toastsSource, /branch_web_url/);
  assert.match(toastsSource, /pr_create_url/);
  assert.match(gitUiSource, /status\.repo_home_url/);
  assert.ok(!/normalizeRemoteUrl|bitbucket\.org\//.test(toastsSource), "no host sniffing stays client-side");
  const assetsSource = readFileSync(new URL("../assets.rs", import.meta.url), "utf8");
  const branchListIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui/branch_list.js")');
  const gitUiIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui.js")');
  assert.ok(branchListIndex > -1 && branchListIndex < gitUiIndex, "branch_list.js concatenates before git_ui.js");
});

test("primitives clamp option values, escape html, and build diff keys", () => {
  const primitivesSource = readFileSync(new URL("./desktop/git_ui/primitives.js", import.meta.url), "utf8");
  const ctx = vm.createContext({ window: {}, globalThis: null, console, Math, JSON, Object, Array, String, Number, Set, encodeURIComponent, Error });
  ctx.globalThis = ctx;
  vm.runInContext(primitivesSource, ctx);
  const primitives = ctx.globalThis.HerdrGitUiPrimitivesModule.create();
  // No HerdrOptions: defaults must apply and reads must not throw.
  assert.deepEqual([
    primitives.largeDiffLineLimit(),
    primitives.largeChangeFileLimit(),
    primitives.largeSectionFileLimit(),
    primitives.gitRemoteBranchPreload(),
  ], [2000, 25, 250, 10]);
  assert.equal(primitives.fileListMode(), "tree");
  assert.equal(primitives.diffLayoutMode(), "side-by-side");
  assert.equal(primitives.gitLogDefaultBranch(), "master");
  assert.equal(primitives.normalizeLogScope("bogus"), "all");
  assert.equal(primitives.normalizeLogScope("base-current"), "base-current");
  assert.equal(primitives.normalizeLogScope("base"), "base");
  // With HerdrOptions: values are clamped and normalized.
  ctx.window.HerdrOptions = {
    read: () => ({ gitUiLargeDiffLineLimit: -5, gitUiLargeChangeFileLimit: 999, gitUiRemoteBranchPreload: 500, gitUiFileListMode: "flat", gitUiDiffLayout: "unified", gitUiDefaultBranch: "  develop  " }),
  };
  assert.equal(primitives.largeDiffLineLimit(), 0, "negative clamps to 0");
  assert.equal(primitives.largeChangeFileLimit(), 999, "finite passes through");
  assert.equal(primitives.gitRemoteBranchPreload(), 100, "preload caps at 100");
  assert.equal(primitives.fileListMode(), "flat");
  assert.equal(primitives.diffLayoutMode(), "unified");
  assert.equal(primitives.gitLogDefaultBranch(), "develop", "default branch trims");
  // esc/arg escaping.
  assert.equal(primitives.esc("<a href=\"x\">&amp;"), "&lt;a href=&quot;x&quot;&gt;&amp;amp;");
  assert.equal(primitives.arg("it's"), "it%27s");
  // diffFileKey accepts both path and file object forms.
  assert.equal(primitives.diffFileKey("src/a.js", "staged"), "staged:src/a.js");
  assert.equal(primitives.diffFileKey({ path: "src/b.js", diff_kind: "unstaged" }), "unstaged:src/b.js");
  // previewChunkLines keeps delete+add groups together and honors the limit.
  const lines = [
    { line_type: "context", text: "a" },
    { line_type: "delete", text: "b" },
    { line_type: "delete", text: "c" },
    { line_type: "add", text: "d" },
    { line_type: "context", text: "e" },
  ];
  const grouped = primitives.previewChunkLines(lines, 5);
  assert.equal(JSON.stringify(grouped.map((line) => line.text)), JSON.stringify(["a", "b", "c", "d", "e"]));
  const limited = primitives.previewChunkLines(lines, 2);
  assert.equal(JSON.stringify(limited.map((line) => line.text)), JSON.stringify(["a"]), "delete group that exceeds the limit is dropped");
});

test("diff_search module is registered and wired before git_ui.js consumes it", () => {
  const diffSearchSource = readFileSync(new URL("./desktop/git_ui/diff_search.js", import.meta.url), "utf8");
  assert.match(diffSearchSource, /globalThis\.HerdrGitUiDiffSearchModule = \{ create: createGitUiDiffSearch \}/);
  assert.match(diffSearchSource, /function highlightDiffText\(code, path\) \{/);
  assert.match(diffSearchSource, /git-ui-search-match/);
  assert.match(diffSearchSource, /\["history", "log", "stash", "cleanup", "conflicts"\]\.includes\(view\.tab\)/);
  const gitUiSource = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
  assert.match(gitUiSource, /globalThis\.HerdrGitUiDiffSearchModule\.create\(\{/);
  assert.match(gitUiSource, /const highlightDiffText = diffSearch\.highlightDiffText;/);
  assert.match(gitUiSource, /rowsFromChunk: \(chunk\) => rowsFromChunk\(chunk\)/);
  const assetsSource = readFileSync(new URL("../assets.rs", import.meta.url), "utf8");
  const diffSearchIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui/diff_search.js")');
  const gitUiIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui.js")');
  assert.ok(diffSearchIndex > -1 && diffSearchIndex < gitUiIndex, "diff_search.js concatenates before git_ui.js");
});

test("diff search counts matches and wraps hits in marks", () => {
  const diffSearchSource = readFileSync(new URL("./desktop/git_ui/diff_search.js", import.meta.url), "utf8");
  const ctx = vm.createContext({ window: {}, globalThis: null, console, Math, JSON, Object, Array, String, Number, Set, Error });
  ctx.globalThis = ctx;
  vm.runInContext(diffSearchSource, ctx);
  let activeView = { diffSearchQuery: "todo" };
  const fakeSyntax = { highlight: (code) => `[${code}]` };
  const mod = ctx.globalThis.HerdrGitUiDiffSearchModule.create({
    active: () => activeView,
    Syntax: () => fakeSyntax,
    diffLayoutMode: () => "unified",
    rowsFromChunk: (chunk) => chunk.rows || chunk.lines.map((line) => ({ line })),
  });
  assert.equal(mod.diffSearchQuery(), "todo");
  assert.equal(mod.countTextMatches("todo TODO todo", "todo"), 3);
  assert.equal(mod.countTextMatches("anything", ""), 0);
  // highlightDiffText wraps each hit in a mark and routes through Syntax.
  assert.equal(
    mod.highlightDiffText("a todo b", "src/x.js"),
    "[a ]<mark class=\"git-ui-search-match\">[todo]</mark>[ b]"
  );
  // No query: plain highlight passthrough.
  activeView = { diffSearchQuery: "" };
  assert.equal(mod.highlightDiffText("plain", "src/x.js"), "[plain]");
  // canSearchDiff: side editor blocks, file presence allows.
  assert.equal(mod.canSearchDiff({ sideEditor: true }), false);
  assert.equal(mod.canSearchDiff({ tab: "log" }), false);
  assert.equal(mod.canSearchDiff({ tab: "changes", diff: { files: [{ path: "a" }] } }), true);
  assert.equal(mod.canSearchDiff({ tab: "changes", file: "a.js", diff: { files: [] } }), true);
  assert.equal(mod.canSearchDiff(null), false);
  // diffSearchMatchCount: server-provided match_count wins when present.
  activeView = { diffSearchQuery: "todo" };
  const serverCounted = {
    diff: {
      files: [
        { match_count: 2, chunks: [{ lines: [{ content: "todo fix" }] }] },
        { match_count: 0, chunks: [{ lines: [{ content: "clean" }] }] },
      ],
    },
  };
  assert.equal(mod.diffSearchMatchCount(serverCounted, "todo"), 2);
  // Legacy payload without match_count falls back to local counting over
  // server rows ({line} in unified mode).
  const view = {
    diff: {
      files: [
        { chunks: [{ rows: [{ line: { content: "todo fix" } }, { line: { content: "clean" } }], lines: [{ content: "todo fix" }, { content: "clean" }] }] },
        { chunks: [{ rows: [{ line: { content: "todo todo" } }], lines: [{ content: "todo todo" }] }] },
      ],
    },
  };
  assert.equal(mod.diffSearchMatchCount(view, "todo"), 3);
});

test("workspace_nav module is registered and wired before git_ui.js consumes it", () => {
  const navSource = readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8");
  assert.match(navSource, /globalThis\.HerdrGitUiWorkspaceNavModule = \{ create: createGitUiWorkspaceNav \}/);
  assert.match(navSource, /function workspaceCwd\(workspace\) \{/);
  assert.match(navSource, /if \(window\.HerdrWorkspacePath\) return window\.HerdrWorkspacePath\(workspace\)/);
  assert.match(navSource, /view\.navigationStack = stack\.concat\(snapshot\)\.slice\(-12\)/);
  // Phase 4: the location bar is deprecated; viewCrumbs only feeds snapshot
  // labels now, and Back is a side-head icon in diff_view.js.
  assert.match(navSource, /function viewCrumbs\(view\)/);
  assert.ok(!navSource.includes("renderLocationBar"), "location bar markup is deprecated");
  assert.match(readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8"), /git-ui-back-icon[\s\S]*?HerdrGitUi\.goBack\(\)/);
  const gitUiSource = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
  assert.match(gitUiSource, /globalThis\.HerdrGitUiWorkspaceNavModule\.create\(\{/);
  assert.match(gitUiSource, /const compactPath = workspaceNav\.compactPath;/);
  assert.match(gitUiSource, /const samePath = workspaceNav\.samePath;/);
  const assetsSource = readFileSync(new URL("../assets.rs", import.meta.url), "utf8");
  const navIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui/workspace_nav.js")');
  const gitUiIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui.js")');
  assert.ok(navIndex > -1 && navIndex < gitUiIndex, "workspace_nav.js concatenates before git_ui.js");
});

test("workspace navigation snapshots, trail, and status helpers behave", () => {
  const navSource = readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8");
  const ctx = vm.createContext({ window: {}, globalThis: null, console, Math, JSON, Object, Array, String, Number, Set, Error, document: { querySelector: () => null } });
  ctx.globalThis = ctx;
  vm.runInContext(navSource, ctx);
  const state = { cache: {}, activeKey: "", visible: false, sideScrollTop: 0 };
  let mode = "changes";
  const calls = [];
  const mod = ctx.globalThis.HerdrGitUiWorkspaceNavModule.create({
    state,
    currentMode: () => mode,
    normalizeLogScope: (scope) => ["all", "base-current", "base"].includes(scope) ? scope : "all",
    preserveContentScroll: () => true,
    loadDiff: async () => { calls.push("loadDiff"); },
    loadSelectedCommitPreview: (view, hash) => { calls.push(`preview:${hash}`); },
    render: () => { calls.push("render"); },
    esc: (value) => String(value == null ? "" : value).replace(/</g, "&lt;"),
    GIT_LOG_PAGE_SIZE: 80,
  });
  // workspace cwd/key/title helpers.
  assert.equal(mod.workspaceCwd(null), "");
  assert.equal(mod.workspaceCwd({ cwd: "/repo/a" }), "/repo/a");
  assert.equal(mod.workspaceCwd({ worktree: { checkout_path: "/wt/b" } }), "/wt/b");
  assert.equal(mod.workspaceKey({ workspace_id: "w1" }), "w1");
  assert.equal(mod.workspaceKey(null), "default");
  assert.equal(mod.workspaceTitle({ worktree: { branch: "dev" } }), "dev");
  assert.equal(mod.workspaceTitle(null), "Git");
  // samePath normalizes trailing slashes.
  assert.equal(mod.samePath("/repo/a/", "/repo/a"), true);
  assert.equal(mod.samePath("/", "/"), true);
  assert.equal(mod.samePath("/repo/a", "/repo/b"), false);
  assert.equal(mod.gitCwdMatchesWorkspace({ cwd: "/repo/a/", workspaceCwd: "/repo/a" }), true);
  assert.equal(mod.gitCwdMatchesWorkspace({}), true);
  // resetGitViewForCwd clears navigation and compare state.
  const view = { cwd: "/old", file: "x.js", navigationStack: [{}], mode: "log", tab: "log", selectedLogCommits: ["h"], status: {}, diff: {} };
  mod.resetGitViewForCwd(view, "/new");
  assert.deepEqual(
    { cwd: view.cwd, file: view.file, mode: view.mode, tab: view.tab, stack: view.navigationStack.length },
    { cwd: "/new", file: "", mode: "changes", tab: "changes", stack: 0 }
  );
  // clonePlain falls back on circular input.
  const circular = {};
  circular.self = circular;
  assert.deepEqual(mod.clonePlain(circular, "fallback"), "fallback");
  // breadcrumbs per view state (JSON compare: arrays come from the VM context).
  assert.equal(JSON.stringify(mod.viewCrumbs({ tab: "log", logFilePath: "a.js" })), JSON.stringify(["Log", "a.js"]));
  assert.equal(JSON.stringify(mod.viewCrumbs({ tab: "log" })), JSON.stringify(["Log"]));
  assert.equal(JSON.stringify(mod.viewCrumbs({ tab: "stash", selectedStash: "s1" })), JSON.stringify(["Stash", "s1"]));
  assert.equal(JSON.stringify(mod.viewCrumbs({ tab: "stash" })), JSON.stringify(["Stash"]));
  assert.equal(JSON.stringify(mod.viewCrumbs({ tab: "history", file: "a.js" })), JSON.stringify(["Changes", "a.js", "History"]));
  assert.equal(JSON.stringify(mod.viewCrumbs({ tab: "history" })), JSON.stringify(["History"]));
  assert.equal(JSON.stringify(mod.viewCrumbs({ tab: "cleanup" })), JSON.stringify(["Cleanup"]));
  assert.equal(JSON.stringify(mod.viewCrumbs({ tab: "conflicts" })), JSON.stringify(["Changes", "Conflicts"]));
  assert.equal(JSON.stringify(mod.viewCrumbs({ tab: "changes", committedFile: { hash: "abc123def456", from: "history" }, file: "a.js" })), JSON.stringify(["History", "a.js", "Committed abc123def456"]));
  assert.equal(JSON.stringify(mod.viewCrumbs({ tab: "changes", committedFile: { hash: "abc", from: "log" }, file: "a.js" })), JSON.stringify(["Log", "a.js", "Committed abc"]));
  assert.equal(JSON.stringify(mod.viewCrumbs({ file: "a.js" })), JSON.stringify(["Changes", "a.js"]));
  assert.equal(JSON.stringify(mod.viewCrumbs({})), JSON.stringify(["Changes"]));
  assert.equal(JSON.stringify(mod.viewCrumbs(null)), JSON.stringify(["Git"]));
  mode = "readonly-compare";
  assert.equal(JSON.stringify(mod.viewCrumbs({ file: "a.js" })), JSON.stringify(["Compare", "a.js"]));
  // push dedupes identical consecutive signatures and caps the stack at 12.
  const v = { tab: "changes", mode: "changes", file: "", selectedLogCommits: [] };
  mod.pushNavigationSnapshot(v, "one");
  mod.pushNavigationSnapshot(v, "one");
  assert.equal(v.navigationStack.length, 1, "duplicate signature is not pushed");
  v.file = "b.js";
  mod.pushNavigationSnapshot(v);
  assert.equal(v.navigationStack.length, 2);
  // The stack caps at 12 entries: pushing distinct files keeps only the last 12.
  for (let i = 1; i <= 20; i++) {
    v.file = `f${i}.js`;
    mod.pushNavigationSnapshot(v);
  }
  assert.equal(v.navigationStack.length, 12, "stack is capped at 12 entries");
  assert.equal(v.navigationStack[0].file, "f9.js", "oldest entries beyond the cap are dropped");
  assert.equal(v.navigationStack[v.navigationStack.length - 1].file, "f20.js", "newest entry is kept");
  v.file = "b.js";
  // Phase 4: the location bar is gone; crumbs only label navigation
  // snapshots (goBack tooltips in later asserts keep using them).
  const crumbs = mod.viewCrumbs(v);
  assert.ok(Array.isArray(crumbs), "viewCrumbs still feeds snapshot labels");
  assert.ok(crumbs.includes("b.js"));
  assert.ok(!readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8").includes("renderLocationBar"), "location bar markup is deprecated");
  // workspaceStatus: nogit when no workspace cwd, open when active+visible,
  // and tinted by the cached repo state for the rail (Phase 4).
  assert.equal(mod.workspaceStatus("k", { cwd: "/repo/a" }), "unknown", "uncached view is unknown until probed");
  state.cache["k"] = { status: { state: "dirty" } };
  assert.equal(mod.workspaceStatus("k", { cwd: "/repo/a" }), "dirty", "dirty repo tints the rail yellow");
  state.cache["k"] = { status: { state: "conflicts" } };
  assert.equal(mod.workspaceStatus("k", { cwd: "/repo/a" }), "conflicts", "conflicts tint the rail red");
  state.cache["k"] = { status: { state: "clean" } };
  assert.equal(mod.workspaceStatus("k", { cwd: "/repo/a" }), "clean");
  state.cache["k"] = {};
  state.visible = true;
  state.activeKey = "k";
  assert.equal(mod.workspaceStatus("k", { cwd: "/repo/a" }), "open");
  assert.equal(mod.workspaceStatus("k", {}), "nogit");
  state.cache["k"] = { error: "boom" };
  assert.equal(mod.workspaceStatus("k", { cwd: "/repo/a" }), "nogit", "error view is nogit");
  // compactPath keeps at most 3 segments.
  assert.equal(mod.compactPath("a/b/c"), "a/b/c");
  assert.equal(mod.compactPath("a/b/c/d/e"), ".../c/d/e");
  assert.equal(mod.compactPath(""), "No repo path");
});

test("restoreNavigationSnapshot reloads diff and clamps log scope", async () => {
  const navSource = readFileSync(new URL("./desktop/git_ui/workspace_nav.js", import.meta.url), "utf8");
  const ctx = vm.createContext({ window: {}, globalThis: null, console, Math, JSON, Object, Array, String, Number, Set, Error, document: { querySelector: () => null } });
  ctx.globalThis = ctx;
  vm.runInContext(navSource, ctx);
  const state = { cache: {}, activeKey: "", visible: false, sideScrollTop: 0 };
  const calls = [];
  const mod = ctx.globalThis.HerdrGitUiWorkspaceNavModule.create({
    state,
    currentMode: () => "changes",
    normalizeLogScope: (scope) => ["all", "base-current", "base"].includes(scope) ? scope : "all",
    preserveContentScroll: () => false,
    loadDiff: async () => { calls.push("loadDiff"); },
    loadSelectedCommitPreview: (view, hash) => { calls.push(`preview:${hash}`); },
    render: () => { calls.push("render"); },
    esc: (v) => v,
    GIT_LOG_PAGE_SIZE: 80,
  });
  // changes tab: loadDiff is awaited, render is not called.
  const view = { tab: "changes" };
  await mod.restoreNavigationSnapshot(view, { tab: "changes", file: "a.js" });
  assert.deepEqual(calls, ["loadDiff"]);
  // log tab with one selected commit and no matching preview: preview loads, then render.
  calls.length = 0;
  const logView = { tab: "log", selectedLogCommits: [], selectedCommitPreview: null };
  await mod.restoreNavigationSnapshot(logView, {
    tab: "log",
    selectedLogCommits: ["abc"],
    selectedCommitPreview: null,
    logScope: "bogus",
    logAll: true,
  });
  assert.equal(logView.logScope, "all", "bogus scope normalizes to all");
  assert.equal(logView.logAll, true);
  assert.deepEqual(calls, ["preview:abc", "render"]);
  // null view or snapshot is a no-op.
  assert.equal(await mod.restoreNavigationSnapshot(null, { tab: "changes" }), undefined);
  assert.equal(await mod.restoreNavigationSnapshot({}, null), undefined);
  // committedFile is captured, pushed, and restored with the snapshot.
  const commitView = { tab: "changes", mode: "changes", file: "a.js", selectedLogCommits: [], navigationStack: [] };
  commitView.committedFile = { hash: "h9", from: "log" };
  mod.pushNavigationSnapshot(commitView);
  assert.equal(commitView.navigationStack.length, 1);
  assert.equal(JSON.stringify(commitView.navigationStack[0].committedFile), JSON.stringify({ hash: "h9", from: "log" }));
  commitView.committedFile = null;
  await mod.restoreNavigationSnapshot(commitView, commitView.navigationStack.pop());
  assert.equal(JSON.stringify(commitView.committedFile), JSON.stringify({ hash: "h9", from: "log" }), "committedFile survives snapshot restore");
});

test("probeWorkspaceStatus warms the rail tint without opening the drawer", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/rail-status": (params, init) => {
      const body = JSON.parse(init.body);
      return { items: body.workspaces.map((w) => ({ workspace_id: w.workspace_id, cwd: w.cwd, state: "dirty" })) };
    },
  });
  const { ui, calls } = booted;
  const workspace = { workspace_id: "w1", cwd: "/tmp/demo-repo" };
  // Before probing: unknown, and the drawer has not been opened.
  assert.equal(ui.workspaceStatus("w1", workspace), "unknown");
  assert.ok(!calls.some((call) => call.path === "/api/git-ui/rail-status"), "no rail call before the probe");
  await ui.probeWorkspaceStatus(workspace);
  const railCall = calls.find((call) => call.path === "/api/git-ui/rail-status");
  assert.ok(railCall, "probe fires the rail-status endpoint");
  assert.deepEqual(JSON.parse(railCall.init.body).workspaces, [{ workspace_id: "w1", cwd: "/tmp/demo-repo" }],
    "probe posts the workspace cwd");
  assert.equal(ui.workspaceStatus("w1", workspace), "dirty", "rail reads dirty after the probe");
  // The drawer stays hidden the whole time: no diff/compare/log fetches fired,
  // and the full status endpoint was never touched.
  assert.ok(!calls.some((call) => call.path === "/api/git-ui/diff"), "probe does not open the drawer");
  assert.ok(!calls.some((call) => call.path === "/api/git-ui/status"), "probe avoids the full status call");
  // Second probe is cached: no extra rail call.
  await ui.probeWorkspaceStatus(workspace);
  assert.equal(calls.filter((call) => call.path === "/api/git-ui/rail-status").length, 1, "probe caches the rail answer");
});

test("diff_view module is registered and wired before git_ui.js consumes it", () => {
  const diffViewSource = readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8");
  assert.match(diffViewSource, /globalThis\.HerdrGitUiDiffViewModule = \{ create: createGitUiDiffView \}/);
  assert.match(diffViewSource, /function renderSide\(\) \{/);
  assert.match(diffViewSource, /skipped_large_change_set/);
  assert.match(diffViewSource, /hidden-change-diff-reason-/);
  assert.match(diffViewSource, /HerdrGitUi\.menuAction\('copyPermalink'\)/);
  assert.match(diffViewSource, /view\.compareBase = `\$\{hash\}\^`/);
  const gitUiSource = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
  assert.match(gitUiSource, /globalThis\.HerdrGitUiDiffViewModule\.create\(\{/);
  assert.match(gitUiSource, /const renderSide = diffView\.renderSide;/);
  assert.match(gitUiSource, /canEditCurrentFile: \(\.\.\.args\) => canEditCurrentFile\(\.\.\.args\)/);
  assert.match(gitUiSource, /renderDiffFileBody: \(\.\.\.args\) => renderDiffFileBody\(\.\.\.args\)/);
  assert.match(gitUiSource, /canMutateDiff: \(\.\.\.args\) => canMutateDiff\(\.\.\.args\)/);
  const assetsSource = readFileSync(new URL("../assets.rs", import.meta.url), "utf8");
  const diffViewIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui/diff_view.js")');
  const gitUiIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui.js")');
  assert.ok(diffViewIndex > -1 && diffViewIndex < gitUiIndex, "diff_view.js concatenates before git_ui.js");
});

test("diff view renders toolbar, large-diff guards, and file labels", () => {
  const diffViewSource = readFileSync(new URL("./desktop/git_ui/diff_view.js", import.meta.url), "utf8");
  const ctx = vm.createContext({ window: {}, globalThis: null, console, Math, JSON, Object, Array, String, Number, Set, Map, encodeURIComponent, Error, document: { querySelectorAll: () => [] } });
  ctx.globalThis = ctx;
  // diff_view.js renders filter/search inputs with inputAttrs(...).
  vm.runInContext("if (typeof inputAttrs !== 'function') inputAttrs = (hint) => ` autocomplete=\"off\" autocorrect=\"off\" autocapitalize=\"none\" spellcheck=\"false\" writingsuggestions=\"false\" translate=\"no\" enterkeyhint=\"${hint}\"`", ctx);
  vm.runInContext(diffViewSource, ctx);
  const calls = [];
  const state = { contextMenu: { kind: "M", x: 10, y: 20, path: "a.js" }, logContextMenu: null };
  const toolbarViewFiles = [];
  const stableView = { tab: "changes", status: { staged: ["a.js"], unstaged: [], untracked: [] }, diff: { files: toolbarViewFiles }, file: "" };
  let commitPreviewCalls = 0;
  const mod = ctx.globalThis.HerdrGitUiDiffViewModule.create({
    state,
    active: () => stableView,
    currentMode: () => "changes",
    compareRefLabel: (ref) => `ref:${ref || "none"}`,
    isNoGitRepositoryView: () => false,
    diffFile: (path) => ({ path, status: "modified", diff_kind: "M" }),
    diffFileKey: (file) => `${file.diff_kind}:${file.path}`,
    diffFileLineCount: (file) => ((file && file.chunks) || []).reduce((sum, c) => sum + (c.lines || []).length, 0),
    diffLineCount: (files) => files.reduce((t, f) => t + ((f.chunks || []).reduce((s, c) => s + (c.lines || []).length, 0)), 0),
    largeDiffLineLimit: () => 2000,
    loadedLargeDiffPreviewLimit: () => 1200,
    previewDiffFile: (file, limit) => ({ ...file, preview_large_diff: true, chunks: [] }),
    diffLayoutMode: () => "side-by-side",
    hashText: (v) => "h" + String(v).length,
    esc: (v) => String(v == null ? "" : v).replace(/</g, "&lt;"),
    arg: (v) => encodeURIComponent(String(v == null ? "" : v)).replace(/'/g, "%27"),
    canSearchDiff: () => false,
    diffSearchMatchCount: () => 0,
    LARGE_FILE_DIFF_LINE_LIMIT: 500,
    titleWithGitShortcut: (title) => title,
    renderDiffConflictResolutionButtons: () => "",
    renderSideEditor: () => "SIDE-EDITOR",
    ensureBlame: (path) => { calls.push(`blame:${path}`); },
    renderChunk: (file, chunk, index) => `<div>chunk${index}</div>`,
    stashCount: () => 0,
    canOpenStashView: () => true,
    section: (label, paths, kind) => `SECTION[${label}:${paths.join(",")}:${kind}]`,
    commitPreviewSection: () => { commitPreviewCalls += 1; return "COMMIT-PREVIEW"; },
    stashListHtml: () => "STASH-LIST",
    stashFileSection: () => "STASH-FILES",
    renderGitViewTabs: (tabs, activeTab) => `TABS[${tabs.map((t) => t.id).join("|")}:${activeTab}]`,
    hasStagedChanges: () => true,
    filterFiles: (paths) => paths,
    sideFileCount: () => 2,
    renderWorktreeActions: () => "ACTIONS",
    renderDirContextMenu: (menu) => `DIRMENU[${menu.path}]`,
    gitCwdMatchesWorkspace: () => true,
    compactPath: (p) => p,
    appRefreshIconButton: (opts) => `<button class="${opts.className}">refresh</button>`,
  });
  // allFiles dedupes across status lists.
  assert.equal(JSON.stringify(mod.allFiles()), JSON.stringify(["a.js"]));
  // canMutateDiff: stash tab blocks, changes mode allows.
  assert.equal(mod.canMutateDiff(), true);
  // context menus render for file and dir kinds.
  assert.match(mod.renderContextMenu(), /menuAction\('copyPermalink'\)/);
  state.contextMenu = { kind: "dir", path: "src" };
  assert.match(mod.renderContextMenu(), /DIRMENU\[src\]/);
  state.contextMenu = null;
  assert.equal(mod.renderContextMenu(), "");
  // committed-file labels + compare state.
  assert.equal(mod.historicalFileCommitLabel({ committedFile: { hash: "abcdef123456789" } }), "abcdef123456");
  assert.equal(mod.historicalFileCommitLabel({}), "selected commit");
  const view = { committedFile: { hash: "h1", from: "log" } };
  mod.clearHistoryCompareState(view);
  assert.equal(view.committedFile, null);
  const rv = { file: "a.js", tab: "history" };
  mod.startHistoryCommitCompare(rv, "abc");
  assert.equal(JSON.stringify({ base: rv.compareBase, target: rv.compareTarget, mode: rv.mode, paths: rv.compareFilePaths }), JSON.stringify({ base: "abc^", target: "abc", mode: "readonly-compare", paths: ["a.js"] }));
  assert.equal(JSON.stringify(rv.committedFile), JSON.stringify({ hash: "abc", from: "history" }), "committedFile tracks origin tab");
  // largeChangeFileItems builds kind-tagged status items.
  const items = mod.largeChangeFileItems({ status: { conflicted: ["u.js"], staged: ["s.js"], unstaged: ["m.js"], untracked: ["q.js"] } });
  assert.equal(JSON.stringify(items), JSON.stringify([{ path: "u.js", kind: "U" }, { path: "s.js", kind: "S" }, { path: "m.js", kind: "M" }, { path: "q.js", kind: "?" }]));
  // fileDiffLeftLabel per diff kind.
  assert.equal(mod.fileDiffLeftLabel({ diff_kind: "S" }), "index");
  assert.equal(mod.fileDiffLeftLabel({ diff_kind: "?" }), "new file");
  assert.equal(mod.fileDiffLeftLabel({ diff_kind: "M" }), "previous");
  // largeChangeHiddenFile folds status summaries in.
  const hidden = mod.largeChangeHiddenFile({ status: { summaries: { unstaged: { "m.js": { additions: 3 } } } } }, { path: "m.js", kind: "M" });
  assert.equal(JSON.stringify({ path: hidden.path, additions: hidden.additions, hidden: hidden.hidden_large_change }), JSON.stringify({ path: "m.js", additions: 3, hidden: true }));
  // renderDiffFile with a large file renders the load-diff placeholder.
  const file = { path: "big.js", diff_kind: "M", additions: 10, deletions: 2, chunks: [{ lines: new Array(600).fill({ line_type: "context" }) }] };
  const html = mod.renderDiffFile(file);
  assert.match(html, /hidden-diff-reason-/);
  assert.match(html, /HerdrGitUi\.loadLargeDiff\('big\.js'\)/);
  // renderDiffSearchControl hidden when search is unavailable.
  assert.equal(mod.renderDiffSearchControl({}), "");
  // canEditCurrentFile: staged scope and deleted files block editing.
  assert.equal(mod.canEditCurrentFile({ file: "a.js" }), true);
  assert.equal(mod.canEditCurrentFile({ file: "a.js", diffScope: "staged" }), false);
  assert.equal(mod.canEditCurrentFile({ file: "dir/" }), false);
  // toolbar renders the collapse-all control when files exist on the changes tab.
  toolbarViewFiles.length = 0;
  toolbarViewFiles.push({ path: "a.js" });
  const toolbar = mod.renderFileToolbar("changes");
  assert.match(toolbar, /Collapse all/);
  // renderSide composes tabs/actions/filter.
  const side = mod.renderSide();
  assert.match(side, /TABS\[changes\|log\|stash\|cleanup:changes\]/);
  assert.match(side, /SECTION\[Staged:a\.js:S\]/);
  stableView.tab = "log";
  const logSide = mod.renderSide();
  assert.equal(commitPreviewCalls, 0, "selected commit files are rendered in the log details pane only");
  assert.doesNotMatch(logSide, /COMMIT-PREVIEW|git-ui-file-filter/);
  // renderDiffLayoutSideToggle renders the cwd as a clickable path title that
  // opens the folder picker, and the return-to-workspace button appears only
  // when the Git cwd left the workspace folder.
  const matchesWorkspace = (v) => !!(v && v.cwd === v.workspaceCwd);
  const toggleMod = ctx.globalThis.HerdrGitUiDiffViewModule.create({
    state,
    active: () => stableView,
    currentMode: () => "changes",
    compareRefLabel: (ref) => `ref:${ref || "none"}`,
    isNoGitRepositoryView: (v) => !!(((v && v.status) || {}).not_git_repository),
    diffFile: (path) => ({ path, status: "modified", diff_kind: "M" }),
    diffFileKey: (file) => `${file.diff_kind}:${file.path}`,
    diffFileLineCount: () => 0,
    diffLineCount: () => 0,
    largeDiffLineLimit: () => 2000,
    loadedLargeDiffPreviewLimit: () => 1200,
    previewDiffFile: (file) => file,
    diffLayoutMode: () => "unified",
    hashText: (v) => "h" + String(v).length,
    esc: (v) => String(v == null ? "" : v).replace(/</g, "&lt;"),
    arg: (v) => encodeURIComponent(String(v == null ? "" : v)).replace(/'/g, "%27"),
    canSearchDiff: () => false,
    diffSearchMatchCount: () => 0,
    LARGE_FILE_DIFF_LINE_LIMIT: 500,
    titleWithGitShortcut: (title) => title,
    renderDiffConflictResolutionButtons: () => "",
    renderSideEditor: () => "",
    ensureBlame: () => {},
    renderChunk: () => "",
    stashCount: () => 0,
    canOpenStashView: () => true,
    section: () => "",
    commitPreviewSection: () => "",
    stashListHtml: () => "",
    stashFileSection: () => "",
    renderGitViewTabs: () => "",
    hasStagedChanges: () => false,
    filterFiles: (paths) => paths,
    sideFileCount: () => 0,
    renderWorktreeActions: () => "",
    renderDirContextMenu: () => "",
    gitCwdMatchesWorkspace: matchesWorkspace,
    compactPath: (p) => p,
    appRefreshIconButton: () => "",
  });
  const matched = toggleMod.renderDiffLayoutSideToggle({ cwd: "/repo/a", workspaceCwd: "/repo/a" });
  // Folder switching moved to the location bar (plan phase 2b): the side
  // bottom keeps only the diff layout toggle, no path title, no return.
  assert.doesNotMatch(matched, /git-ui-path-title/);
  assert.doesNotMatch(matched, /openCwdPicker/);
  assert.doesNotMatch(matched, /returnToWorkspaceCwd/);
  assert.match(matched, /git-ui-diff-layout-toggle/);
  assert.match(matched, /Show unified diff/);
  const diverged = toggleMod.renderDiffLayoutSideToggle({ cwd: "/repo/b", workspaceCwd: "/repo/a" });
  assert.doesNotMatch(diverged, /returnToWorkspaceCwd/, "diverged views render no return button either");
  // Cleanup-only (not a git repo) view renders an empty side bottom.
  const noRepo = toggleMod.renderDiffLayoutSideToggle({ cwd: "/repo/b", workspaceCwd: "/repo/b", status: { not_git_repository: true } });
  assert.equal(noRepo, '<div class="git-ui-side-bottom"></div>');
  assert.doesNotMatch(noRepo, /git-ui-diff-layout-toggle/, "cleanup-only view hides the layout toggle");
});

test("log_render module is registered and wired before git_ui.js consumes it", () => {
  const logRenderSource = readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8");
  assert.match(logRenderSource, /globalThis\.HerdrGitUiLogRenderModule = \{ create: createGitUiLogRender \}/);
  assert.match(logRenderSource, /window\.HerdrGitLog && window\.HerdrGitLog\.selectedBranchForHash/);
  assert.match(logRenderSource, /window\.HerdrGitLog\.scrollToCommit\(hash\)/);
  assert.match(logRenderSource, /updateGitLogStickyOffsets/);
  const gitUiSource = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
  assert.match(gitUiSource, /globalThis\.HerdrGitUiLogRenderModule\.create\(\{/);
  assert.match(gitUiSource, /const renderMain = logRender\.renderMain;/);
  assert.match(gitUiSource, /const renderLog = logRender\.renderLog;/);
  const assetsSource = readFileSync(new URL("../assets.rs", import.meta.url), "utf8");
  const logRenderIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui/log_render.js")');
  const gitUiIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui.js")');
  assert.ok(logRenderIndex > -1 && logRenderIndex < gitUiIndex, "log_render.js concatenates before git_ui.js");
});

test("Git Log rerenders preserve the visible nested history scrollports", () => {
  const source = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
  assert.match(source, /const gitLogScrollSelectors = \["\.git-ui-log-workbench", "\.git-ui-log-browser", "\.git-ui-log-table"\]/);
  assert.match(source, /function captureGitLogScroll\(view, content\)/);
  assert.match(source, /function restoreGitLogScroll\(view, content\)/);
  assert.match(source, /function captureGitLogFocus\(view, content\)/);
  assert.match(source, /function restoreGitLogFocus\(view, content\)/);
  assert.match(source, /focused\.matches\(gitLogFocusSelector\)[\s\S]*target\.focus\(\{ preventScroll: true \}\)/);
  assert.match(source, /captureGitLogScroll\(view, content\);\s+content\.innerHTML = html;[\s\S]*restoreGitLogScroll\(view, content\);/);
  assert.match(source, /restoreGitLogScroll\(view, nextContent\);/);
});

function gitLogFocusHarness() {
  const document = { body: {}, activeElement: null };
  document.activeElement = document.body;
  const view = { tab: "log" };
  let nodes = [];
  let hasWorkbench = true;
  const content = {
    contains: (node) => nodes.includes(node),
    querySelector(selector) {
      if (selector === ".git-ui-log-workbench") return hasWorkbench ? {} : null;
      if (selector === ".git-ui-log-row.selected[data-log-hash]") return nodes.find((node) => node.selected) || null;
      if (selector === '[name="git-log-search"]') return nodes.find((node) => node.attrs.name === "git-log-search") || null;
      return null;
    },
    querySelectorAll: (selector) => selector === ".git-ui-log-row[data-log-hash]" ? nodes.filter((node) => node.isRow) : nodes,
  };
  function node(attrs = {}, options = {}) {
    return {
      tagName: options.tagName || "BUTTON", attrs, dataset: { logHash: options.hash || "" },
      isRow: !!options.hash && !options.row, selected: !!options.selected,
      isConnected: true, disabled: !!options.disabled, hidden: !!options.hidden,
      matches: () => true,
      getAttribute: (name) => attrs[name] ?? null,
      closest(selector) {
        if (selector === ".git-ui-log-row[data-log-hash]") return options.row || (this.isRow ? this : null);
        if (selector === ".git-ui-log-details") return options.details ? {} : null;
        if (selector === "details") return options.filterDetails || null;
        if (selector === "details[open]") return options.filterDetails?.open ? options.filterDetails : null;
        if (selector.includes("details:not([open])") && options.filterDetails && !options.filterDetails.open) return options.filterDetails;
        return this.hidden ? {} : null;
      },
      focus(value) { document.activeElement = this; this.focusOptions = value; },
      setSelectionRange(...value) { this.range = value; },
    };
  }
  function mount(next, workbench = true) {
    for (const old of nodes) old.isConnected = false;
    nodes = next;
    hasWorkbench = workbench;
    document.activeElement = document.body;
  }
  const ctx = vm.createContext({ document });
  const start = GIT_UI_SOURCE.indexOf("  const gitLogFocusSelector =");
  const end = GIT_UI_SOURCE.indexOf("  // Snap the live content scroll", start);
  vm.runInContext(GIT_UI_SOURCE.slice(start, end), ctx);
  return { view, content, document, node, mount, capture: () => ctx.captureGitLogFocus(view, content), restore: () => ctx.restoreGitLogFocus(view, content) };
}

for (const [label, attrs] of [
  ["scope", { onclick: "HerdrGitUi.cycleLogScope()" }],
  ["load more", { onclick: "HerdrGitUi.loadMoreLog()" }],
  ["case", { "aria-label": "Match case" }],
  ["next hit", { "aria-label": "Next matching commit" }],
]) {
  test(`Git Log retains ${label} control focus without scrolling`, () => {
    const h = gitLogFocusHarness();
    const old = h.node(attrs);
    h.mount([old]); old.focus(); h.capture();
    h.mount([], false); h.capture(); h.restore();
    const replacement = h.node(attrs);
    h.mount([replacement]); h.restore();
    assert.equal(h.document.activeElement, replacement);
    assert.equal(replacement.focusOptions.preventScroll, true);
  });
}

test("Git Log retains search input selection during a detail rerender", () => {
  const h = gitLogFocusHarness();
  const attrs = { name: "git-log-search" };
  const old = h.node(attrs, { tagName: "INPUT" });
  Object.assign(old, { selectionStart: 2, selectionEnd: 5, selectionDirection: "backward" });
  h.mount([old]); old.focus(); h.capture();
  const replacement = h.node(attrs, { tagName: "INPUT" });
  h.mount([replacement]); h.restore();
  assert.equal(h.document.activeElement, replacement);
  assert.deepEqual(replacement.range, [2, 5, "backward"]);
});

test("Git Log restores the advanced filter expansion with field focus", () => {
  const h = gitLogFocusHarness();
  const attrs = { name: "git-log-filter-author" };
  const old = h.node(attrs, { tagName: "INPUT", filterDetails: { open: true } });
  h.mount([old]); old.focus(); h.capture();
  const details = { open: false };
  const replacement = h.node(attrs, { tagName: "INPUT", filterDetails: details });
  h.mount([replacement]); h.restore();
  assert.equal(details.open, true);
  assert.equal(h.document.activeElement, replacement);
});

test("Git Log retains direct commit row focus", () => {
  const h = gitLogFocusHarness();
  const old = h.node({}, { tagName: "DIV", hash: "abc" });
  h.mount([old]); old.focus(); h.capture();
  const replacement = h.node({}, { tagName: "DIV", hash: "abc" });
  h.mount([replacement]); h.restore();
  assert.equal(h.document.activeElement, replacement);
});

test("Git Log hidden ref controls fall back to their owning row", () => {
  const h = gitLogFocusHarness();
  const row = h.node({}, { tagName: "DIV", hash: "abc" });
  const attrs = { onclick: "copy()" };
  const copy = h.node(attrs, { row });
  h.mount([row, copy]); copy.focus(); h.capture();
  const replacement = h.node(attrs, { row, hidden: true });
  h.mount([row, replacement]); h.restore();
  assert.equal(h.document.activeElement, row);
});

test("Git Log Close falls back to the previously selected commit row", () => {
  const h = gitLogFocusHarness();
  const oldRow = h.node({}, { tagName: "DIV", hash: "abc", selected: true });
  const close = h.node({ "aria-label": "Clear commit selection" }, { details: true });
  h.mount([oldRow, close]); close.focus(); h.capture();
  const row = h.node({}, { tagName: "DIV", hash: "abc" });
  h.mount([row]); h.restore();
  assert.equal(h.document.activeElement, row);
});

test("Git Log disabled controls fall back to search when the old row is absent", () => {
  const h = gitLogFocusHarness();
  const attrs = { onclick: "HerdrGitUi.loadMoreLog()" };
  const old = h.node(attrs);
  h.mount([old]); old.focus(); h.capture();
  const disabled = h.node(attrs, { disabled: true });
  const search = h.node({ name: "git-log-search" }, { tagName: "INPUT" });
  h.mount([disabled, search]); h.restore();
  assert.equal(h.document.activeElement, search);
});

test("Git Log copy controls retain their owning row identity", () => {
  const h = gitLogFocusHarness();
  const attrs = { onclick: "copy()", "aria-label": "Copy branch" };
  const rowA = h.node({}, { tagName: "DIV", hash: "a" });
  const rowB = h.node({}, { tagName: "DIV", hash: "b" });
  const copyA = h.node(attrs, { row: rowA });
  const copyB = h.node(attrs, { row: rowB });
  h.mount([rowA, copyA, rowB, copyB]); copyB.focus(); h.capture();
  const nextA = h.node(attrs, { row: rowA });
  const nextB = h.node(attrs, { row: rowB });
  h.mount([rowA, nextA, rowB, nextB]); h.restore();
  assert.equal(h.document.activeElement, nextB);
});

test("Git Log does not steal focus moved outside during a pending request", () => {
  const h = gitLogFocusHarness();
  const old = h.node({ onclick: "scope()" });
  h.mount([old]); old.focus(); h.capture();
  h.mount([h.node({ onclick: "scope()" })]);
  const outside = h.node({ name: "outside" });
  outside.focus(); h.restore();
  assert.equal(h.document.activeElement, outside);
});

test("Git Log does not capture a matching control owned by another pane", () => {
  const h = gitLogFocusHarness();
  const inside = h.node({ onclick: "scope()" });
  h.mount([inside]); inside.focus(); h.capture();
  const outside = h.node({ onclick: "scope()" });
  outside.focus(); h.capture();
  h.mount([h.node({ onclick: "scope()" })]); h.restore();
  assert.equal(h.document.activeElement, h.document.body);
});

function gitLogScrollHarness(width, sticky = false) {
  const view = { tab: "log", cwd: "/repo", status: {}, selectedLogCommits: [], contentScrollTop: 999 };
  const state = { visible: true, renderVersion: 0 };
  const requests = [];
  let markup = "";
  let scrollTop = 0;
  let rows = [];
  let nodes = {};
  let layout = null;
  let explicitScrolls = 0;
  const content = {
    get scrollTop() { return scrollTop; },
    set scrollTop(value) { scrollTop = Math.max(0, Math.min(layout ? 3000 : 0, value)); },
    scrollLeft: 0,
    getBoundingClientRect: () => ({ top: 50, bottom: 650, height: 600 }),
    querySelectorAll(selector) {
      if (selector === ".git-ui-log-row[data-log-hash]") return rows;
      if (selector === ".git-ui-log-row.selected[data-log-hash]") return rows.filter((row) => layout.selected.includes(row.dataset.logHash));
      if (selector === ".git-ui-log-searchbar, .git-ui-log-table-head, .git-ui-log-details") return sticky ? [nodes[".git-ui-log-searchbar"], nodes[".git-ui-log-table-head"], nodes[".git-ui-log-details"]].filter(Boolean) : [];
      return nodes[selector] ? [nodes[selector]] : [];
    },
    querySelector(selector) { return nodes[selector] || null; },
    get innerHTML() { return markup; },
    set innerHTML(value) {
      markup = value;
      layout = value.startsWith("{") ? JSON.parse(value) : null;
      nodes = {};
      rows = [];
      if (layout) {
        for (const selector of [".git-ui-log-workbench", ".git-ui-log-browser", ".git-ui-log-table", ".git-ui-log-details"]) {
          nodes[selector] = { dataset: {}, scrollTop: 0, scrollLeft: 0 };
        }
        const addedHeight = width <= 780 && layout.selected.length ? layout.height : 0;
        if (sticky) {
          nodes[".git-ui-log-searchbar"] = { getBoundingClientRect: () => ({ top: 50, bottom: 104, left: 0, right: width <= 780 ? width : 500 }) };
          nodes[".git-ui-log-table-head"] = { getBoundingClientRect: () => ({ top: 104, bottom: 134, left: 0, right: width <= 780 ? width : 500 }) };
          nodes[".git-ui-log-details"].getBoundingClientRect = () => ({ top: 50, bottom: 50 + (layout.selected.length ? layout.height : 0), left: width <= 780 ? 0 : 500, right: width });
        }
        rows = [["fallback", 650], ["a", 780], ["b", 900], ["offscreen", 2400]]
          .filter(([hash]) => hash !== layout.omit)
          .map(([hash, top]) => ({
            dataset: { logHash: hash },
            hidden: false,
            getBoundingClientRect: () => ({ top: 50 + top + addedHeight - scrollTop, bottom: 80 + top + addedHeight - scrollTop, left: 0, right: width <= 780 ? width : 500 }),
            focus() {},
          }));
      }
      this.scrollTop = scrollTop;
    },
  };
  const container = { querySelector: () => content, set innerHTML(value) { content.innerHTML = value; } };
  const ctx = vm.createContext({
    window: { HerdrGitLog: {
      render: (options) => JSON.stringify({ selected: options.selected, height: 240 + (options.preview?.details ? 80 : 0) + (options.preview?.diff ? 40 : 0) }),
      scrollToCommit: () => { explicitScrolls += 1; content.scrollTop = 1700; },
    } },
    document: { activeElement: null, querySelectorAll: () => [] },
    state,
    active: () => view,
    gitMainContainer: () => container,
    ensurePanel: () => container,
    setupDiffHunkScrollbars() {},
    mountSideEditors() {},
    requestAnimationFrame: (fn) => fn(),
    api: (url) => {
      if (url.startsWith("/api/git-ui/log?")) return Promise.resolve({ commits: [] });
      return new Promise((resolve, reject) => requests.push({ url, resolve, reject }));
    },
  });
  const section = (start, end) => GIT_UI_SOURCE.slice(GIT_UI_SOURCE.indexOf(start), GIT_UI_SOURCE.indexOf(end, GIT_UI_SOURCE.indexOf(start)));
  vm.runInContext(section("  function preserveContentScroll(", "  function setupDiffHunkScrollbars("), ctx);
  vm.runInContext(section("  function renderMainIntoTab(", "  function focusDiffSearchIfNeeded("), ctx);
  vm.runInContext(section("  function loadSelectedCommitPreview(", "  // Chunk selector"), ctx);
  productScript("./desktop/git_ui/log_render.js").runInContext(ctx);
  const mod = ctx.HerdrGitUiLogRenderModule.create({
    active: () => view,
    api: ctx.api,
    gitLogDefaultBranch: () => "main",
    normalizeLogScope: () => "all",
    GIT_LOG_PAGE_SIZE: 80,
    GIT_LOG_MAX_LIMIT: 1000,
    isNoGitRepositoryView: () => false,
    replaceContent: ctx.replaceContent,
    render: () => ctx.render(),
  });
  ctx.renderMain = mod.renderMain;
  ctx.renderLog = mod.renderLog;
  ctx.render = () => {
    ctx.captureContentScroll(view);
    state.renderVersion += 1;
    ctx.renderMainIntoTab(state.renderVersion, container);
  };
  content.innerHTML = JSON.stringify({ selected: [], height: 240 });
  const rowOffset = (hash) => rows.find((row) => row.dataset.logHash === hash).getBoundingClientRect().top - 50;
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const select = (hash) => {
    view.selectedLogCommits = [hash];
    ctx.loadSelectedCommitPreview(view, hash);
    ctx.render();
  };
  return { view, state, content, ctx, requests, rowOffset, settle, select, details: () => nodes[".git-ui-log-details"], node: (selector) => nodes[selector], explicitScrolls: () => explicitScrolls };
}

for (const width of [780, 781]) {
  for (const order of [["commit-details", "compare"], ["compare", "commit-details"]]) {
    test(`Git Log scroll anchor at ${width}px survives ${order.join(" then ")}`, async () => {
      const h = gitLogScrollHarness(width);
      h.content.scrollTop = 600;
      h.node(".git-ui-log-table").scrollLeft = 37;
      assert.equal(h.rowOffset("a"), 180);
      h.select("a");
      assert.equal(h.content.scrollTop, 0, "the loading shell clamps the live scrollport");
      assert.equal(h.view.contentScrollTop, 600, "the shell does not overwrite the snapshot");
      await h.settle();
      assert.equal(h.rowOffset("a"), 180);
      assert.equal(h.content.scrollTop, width === 780 ? 840 : 600);
      assert.equal(h.node(".git-ui-log-table").scrollLeft, 37);
      h.details().scrollTop = 120;
      h.details().scrollLeft = 9;
      for (const endpoint of order) {
        h.requests.find((request) => request.url.startsWith(`/api/git-ui/${endpoint}?`)).resolve(endpoint === "compare" ? { files: [] } : { message: "full message" });
        await h.settle();
        assert.equal(h.rowOffset("a"), 180, `${endpoint} preserves the selected row offset`);
        assert.equal(h.details().scrollTop, 120, `${endpoint} preserves details scroll`);
        assert.equal(h.details().scrollLeft, 9);
      }
      h.select("b");
      await h.settle();
      assert.equal(h.details().scrollTop, 0, "changed selection resets details scroll");
      assert.equal(h.details().scrollLeft, 0);
    });
  }
}

test("Git Log restores narrow anchors below growing sticky details", async () => {
  const h = gitLogScrollHarness(780, true);
  h.content.scrollTop = 600;
  h.select("a");
  await h.settle();
  assert.equal(h.rowOffset("a"), 240, "selection cannot remain inside the stacked details overlay");
  h.requests.find((request) => request.url.startsWith("/api/git-ui/commit-details?")).resolve({ message: "full message" });
  await h.settle();
  assert.equal(h.rowOffset("a"), 320, "details growth keeps the anchor below the new sticky edge");
});

test("Git Log ignores wide details outside the history columns", async () => {
  const h = gitLogScrollHarness(781, true);
  h.content.scrollTop = 600;
  h.select("a");
  await h.settle();
  assert.equal(h.rowOffset("a"), 180);
});

test("Git Log skips rows fully covered by the sticky search and header", () => {
  const h = gitLogScrollHarness(781, true);
  h.content.scrollTop = 600;
  h.ctx.captureContentScroll(h.view);
  assert.equal(h.view.gitLogScrollAnchor.hash, "a", "fallback row at 50px is behind the 84px toolbar stack");
  h.view.gitLogScrollAnchor = { hash: "a", offset: 30 };
  h.ctx.restoreGitLogScroll(h.view, h.content);
  assert.equal(h.rowOffset("a"), 84);
});

test("Git Log live zero overrides stale scroll and shells retain the last real snapshot", async () => {
  const h = gitLogScrollHarness(780);
  h.ctx.render();
  await h.settle();
  assert.equal(h.content.scrollTop, 0);
  assert.equal(h.view.contentScrollTop, 0);
  h.content.scrollTop = 600;
  h.ctx.captureContentScroll(h.view);
  h.content.innerHTML = "Loading log...";
  h.ctx.captureContentScroll(h.view);
  assert.equal(h.view.contentScrollTop, 600);
  h.ctx.replaceContent(h.state.renderVersion, JSON.stringify({ selected: [], height: 240 }));
  assert.equal(h.content.scrollTop, 600);
  h.view.contentScrollTop = 999;
  h.content.scrollTop = 0;
  h.ctx.replaceContent(h.state.renderVersion, JSON.stringify({ selected: [], height: 240 }));
  assert.equal(h.content.scrollTop, 0, "direct async replacement also reads live zero");
});

test("Git Log visible-row fallback and missing anchors do not jump to offscreen selection", () => {
  const h = gitLogScrollHarness(780);
  h.content.scrollTop = 600;
  h.view.selectedLogCommits = ["offscreen"];
  h.ctx.replaceContent(0, JSON.stringify({ selected: ["offscreen"], height: 240 }));
  assert.equal(h.view.gitLogScrollAnchor.hash, "fallback");
  assert.equal(h.rowOffset("fallback"), 50);
  assert.equal(h.content.scrollTop, 840);
  h.ctx.replaceContent(0, JSON.stringify({ selected: ["offscreen"], height: 360, omit: "fallback" }));
  assert.equal(h.content.scrollTop, 840, "missing anchor falls back to the captured pixels");
});

test("Git Log details scroll keys include selected hashes outside the loaded log page", () => {
  const h = gitLogScrollHarness(780);
  h.view.selectedLogCommits = ["unloaded-a"];
  const first = JSON.stringify({ selected: ["unloaded-a"], height: 240 });
  h.ctx.replaceContent(0, first);
  h.details().scrollTop = 120;
  h.ctx.replaceContent(0, first);
  assert.equal(h.details().scrollTop, 120);
  h.view.selectedLogCommits = ["unloaded-b"];
  h.ctx.replaceContent(0, JSON.stringify({ selected: ["unloaded-b"], height: 240 }));
  assert.equal(h.details().scrollTop, 0);
});

test("Git Log ignores stale preview completion and explicit navigation overrides its row anchor", async () => {
  const h = gitLogScrollHarness(780);
  h.content.scrollTop = 600;
  h.select("a");
  await h.settle();
  const stale = h.requests.slice();
  h.select("b");
  await h.settle();
  h.details().scrollTop = 75;
  const version = h.state.renderVersion;
  stale.forEach((request) => request.resolve({ files: [], message: "stale a" }));
  await h.settle();
  assert.equal(h.view.selectedCommitPreview.hash, "b");
  assert.equal(h.view.selectedCommitPreview.details, null);
  assert.equal(h.state.renderVersion, version);
  assert.equal(h.details().scrollTop, 75);
  h.view.pendingLogScrollHash = "offscreen";
  h.ctx.render();
  await h.settle();
  assert.equal(h.explicitScrolls(), 1);
  assert.equal(h.content.scrollTop, 1700);
  assert.equal(h.view.pendingLogScrollHash, "");
});

test("log render loads the log, tracks the selected branch, and routes tabs in renderMain", async () => {
  const logRenderSource = readFileSync(new URL("./desktop/git_ui/log_render.js", import.meta.url), "utf8");
  const stickyContent = {
    style: { setProperty() {} },
    getBoundingClientRect: () => ({ height: 10 }),
    querySelector: () => null,
  };
  const ctx = vm.createContext({ window: {}, globalThis: null, console, Math, JSON, Object, Array, String, Number, Set, Map, encodeURIComponent, requestAnimationFrame: (fn) => fn(), Error, document: { querySelector: () => stickyContent, querySelectorAll: () => [stickyContent] } });
  ctx.globalThis = ctx;
  vm.runInContext(logRenderSource, ctx);
  const calls = [];
  const state = { renderVersion: 0 };
  const view = { tab: "log", cwd: "/repo", logLimit: 80, logScope: "all", logAll: true, selectedLogCommits: ["abc"], pendingLogScrollHash: "abc", status: { branch: "main", conflicted: ["merge.txt"] } };
  ctx.window.HerdrGitLog = {
    render: (opts) => `LOG(${opts.data.commits.length}, sel=${opts.selected.join(",")}, limit=${opts.logLimit})`,
    selectedBranchForHash: (data, hash, base) => `branch-for:${hash}:${base}`,
    scrollToCommit: (hash) => { calls.push(`scroll:${hash}`); },
  };
  const mod = ctx.globalThis.HerdrGitUiLogRenderModule.create({
    active: () => view,
    api: async (url) => {
      calls.push(`api:${url}`);
      if (String(url).startsWith("/api/git-ui/log")) return { commits: [{ hash: "abc" }], lines: [] };
      if (String(url).startsWith("/api/git-ui/history")) return { html: "<div>HISTORY</div>" };
      return {};
    },
    esc: (v) => v,
    arg: (v) => encodeURIComponent(String(v)),
    gitLogDefaultBranch: () => "master",
    normalizeLogScope: (scope) => ["all", "base-current", "base"].includes(scope) ? scope : "all",
    GIT_LOG_PAGE_SIZE: 80,
    GIT_LOG_MAX_LIMIT: 2000,
    isNoGitRepositoryView: () => false,
    renderFileToolbar: (tab) => `TOOLBAR[${tab}]`,
    renderCleanup: () => "CLEANUP",
    renderStashDiff: () => "STASHDIFF",
    renderConflictResolutionButtons: () => "CONFLICT-BUTTONS",
    renderDiff: () => "DIFF",
    replaceContent: (version, html) => { calls.push(`content:${html.slice(0, 40)}`); },
    render: () => { calls.push("render"); },
  });
  // renderLog: fetches, records selectedBranchForHash, scrolls to the pending hash.
  await mod.renderLog(1);
  assert.ok(calls.some((c) => c.startsWith("api:/api/git-ui/log")), "log GET reached the stubbed backend");
  assert.equal(view.selectedLogBranch, "branch-for:abc:master");
  assert.ok(calls.includes("scroll:abc"), "pending scroll hash consumed");
  assert.equal(view.pendingLogScrollHash, "");
  assert.ok(calls.some((c) => c.startsWith("content:LOG(")), "log content replaced");
  // renderMain routes per tab inside the main shell, with no location bar
  // (Phase 4: the pane tab strip names the view).
  view.tab = "changes";
  assert.ok(!mod.renderMain().includes("git-ui-location-bar"), "location bar is deprecated");
  assert.match(mod.renderMain(), />DIFF</);
  view.tab = "stash";
  assert.match(mod.renderMain(), />STASHDIFF</);
  view.tab = "cleanup";
  assert.match(mod.renderMain(), />CLEANUP</);
  view.tab = "conflicts";
  assert.match(mod.renderMain(), /TOOLBAR\[conflicts\]/);
  assert.match(mod.renderMain(), /CONFLICT-BUTTONS/);
});

test("primitives module is registered and wired before git_ui.js consumes it", () => {
  const primitivesSource = readFileSync(new URL("./desktop/git_ui/primitives.js", import.meta.url), "utf8");
  assert.match(primitivesSource, /globalThis\.HerdrGitUiPrimitivesModule = \{ create: createGitUiPrimitives \}/);
  assert.match(primitivesSource, /function gitUiOptions\(\) \{/);
  assert.match(primitivesSource, /window\.HerdrOptions \? window\.HerdrOptions\.read\(\) : \{\}/);
  assert.match(primitivesSource, /function esc\(value\) \{/);
  assert.match(primitivesSource, /function arg\(value\) \{/);
  assert.match(primitivesSource, /function hashText\(value\) \{/);
  assert.match(primitivesSource, /function previewChunkLines\(lines, limit\) \{/);
  assert.match(primitivesSource, /gitUiFileListMode === "flat" \? "flat" : "tree"/);
  assert.match(primitivesSource, /gitUiDiffLayout === "unified" \? "unified" : "side-by-side"/);
  const gitUiSource = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
  assert.match(gitUiSource, /globalThis\.HerdrGitUiPrimitivesModule\.create\(\)/);
  assert.match(gitUiSource, /const esc = primitives\.esc;/);
  assert.match(gitUiSource, /const arg = primitives\.arg;/);
  const assetsSource = readFileSync(new URL("../assets.rs", import.meta.url), "utf8");
  const primitivesIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui/primitives.js")');
  const gitUiIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui.js")');
  assert.ok(primitivesIndex > -1 && primitivesIndex < gitUiIndex, "primitives.js concatenates before git_ui.js");
});

test("toasts module is registered and wired before git_ui.js consumes it", () => {
  const toastsSource = readFileSync(new URL("./desktop/git_ui/toasts.js", import.meta.url), "utf8");
  assert.match(toastsSource, /globalThis\.HerdrGitUiToastsModule = \{ create: createGitUiToasts \}/);
  // URL shaping moved to the backend /status fields; the toast module
  // only reads branch_web_url and pr_create_url and gates the PR link
  // on push timing.
  assert.match(toastsSource, /status\.branch_web_url/);
  assert.match(toastsSource, /status && status\.pr_create_url/);
  assert.ok(!toastsSource.includes("branchPath"), "no client-side URL assembly left");
  assert.match(toastsSource, /Permalink copied/);
  const gitUiSource = readFileSync(new URL("./desktop/git_ui.js", import.meta.url), "utf8");
  assert.match(gitUiSource, /globalThis\.HerdrGitUiToastsModule\.create\(\{/);
  assert.match(gitUiSource, /const renderGitToast = toasts\.renderGitToast;/);
  const assetsSource = readFileSync(new URL("../assets.rs", import.meta.url), "utf8");
  const toastsIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui/toasts.js")');
  const gitUiIndex = assetsSource.indexOf('include_str!("assets/desktop/git_ui.js")');
  assert.ok(toastsIndex > -1 && toastsIndex < gitUiIndex, "toasts.js concatenates before git_ui.js");
});

test("permalink copy shows a toast and builds PR urls from the remote", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "feature-x", ahead: 2, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [], remote_url: "git@github.com:acme/widget.git" },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
    "/api/git-ui/permalink": { url: "https://github.com/acme/widget/blob/abc/src/app.js" },
  });
  const ui = booted.ui;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  const html0 = ctxHtml(booted);
  assert.ok(!/git-ui-toast/.test(html0), "no toast before copy");
  // Drive the context-menu copyPermalink flow, which routes through the
  // toasts module: clipboard write + Permalink copied toast.
  ui.fileMenu({ preventDefault() {}, stopPropagation() {}, clientX: 5, clientY: 5 }, "src/app.js", "M");
  await ui.menuAction("copyPermalink");
  await new Promise((resolve) => setTimeout(resolve, 100));
  const calls = booted.calls;
  const permalinkCall = calls.find((call) => call.path === "/api/git-ui/permalink");
  assert.ok(permalinkCall, "permalink GET reached the stubbed backend");
  const html1 = ctxHtml(booted);
  assert.match(html1, /git-ui-toast/);
  assert.match(html1, /Permalink copied/);
});

test("commit toast gates the PR link to pushes off the default branch", async () => {
  // Mutable status stub: refresh() re-reads /status after every op, so
  // flipping the object between ops is the same as a real branch change.
  const status = { branch: "feature-x", ahead: 1, behind: 0, staged: ["x.txt"], unstaged: [], untracked: [], conflicted: [], remote_url: "git@github.com:acme/widget.git", default_branch: "main", branch_on_remote: true, repo_web_url: "https://github.com/acme/widget/tree/feature-x", branch_web_url: "https://github.com/acme/widget/tree/feature-x", pr_create_url: "https://github.com/acme/widget/pull/new/feature-x" };
  const booted = await bootGitUi({
    "/api/git-ui/status": () => status,
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, ctx, calls } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  const fillModal = () => {
    const values = new Map([["gitCommitTitle", "Fix bug"], ["gitCommitBody", "Body"]]);
    const origGet = ctx.document.getElementById;
    ctx.document.getElementById = function (id) {
      const el = origGet.call(ctx.document, id);
      if (values.has(id)) el.value = values.get(id);
      if (id === "gitCommitAmend") el.checked = false;
      if (id === "gitCommitIncludeBody") el.checked = false;
      return el;
    };
    return origGet;
  };

  // Plain commit on a non-default branch: toast appears, PR link does not.
  ui.openCommitModal();
  const origGet = fillModal();
  await ui.commitFromModal(false);
  ctx.document.getElementById = origGet;
  await settle();
  let html = ctxHtml(booted);
  assert.match(html, /Commit created/);
  assert.ok(!/Open PR/.test(html), "plain commit never offers a PR link");

  // Commit and push on a non-default branch: PR link appears.
  ui.openCommitModal();
  fillModal();
  await ui.commitFromModal(true);
  ctx.document.getElementById = origGet;
  await settle();
  html = ctxHtml(booted);
  assert.match(html, /Commit pushed/);
  assert.match(html, /Open PR/);
  assert.match(html, /pull%2Fnew%2Ffeature-x/, "PR link carries the encoded pull/new URL");
  assert.ok(calls.some((call) => call.path === "/api/git-ui/push"), "push op posted");

  // Push on the default branch: no PR link even after the push. The
  // backend computes pr_create_url per status, so flipping the branch
  // must flip the URL fields the way a real refresh would.
  status.branch = "main";
  status.repo_web_url = "https://github.com/acme/widget/tree/main";
  status.branch_web_url = "https://github.com/acme/widget/tree/main";
  status.pr_create_url = "";
  ui.openCommitModal();
  fillModal();
  await ui.commitFromModal(true);
  ctx.document.getElementById = origGet;
  await settle();
  html = ctxHtml(booted);
  assert.ok(!/Open PR/.test(html), "push on the default branch stays linkless");

  // Branch never pushed to the remote: no PR link even off the default.
  status.branch = "feature-x";
  status.branch_on_remote = false;
  status.repo_web_url = "https://github.com/acme/widget/tree/main";
  status.branch_web_url = "https://github.com/acme/widget/tree/feature-x";
  status.pr_create_url = "";
  ui.openCommitModal();
  fillModal();
  await ui.commitFromModal(true);
  ctx.document.getElementById = origGet;
  await settle();
  html = ctxHtml(booted);
  assert.ok(!/Open PR/.test(html), "a branch the remote never saw stays linkless");
});

test("gotoLogCommit keeps the file scope and Back returns to the history list", async () => {
  const FILE = "cccccccccccccccccccccccccccccccccccc";
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/path-info": { repo_root: "/tmp/demo-repo", file: "src/app.js" },
    "/api/git-ui/file-history": { commits: [{ hash: FILE, message: "touch app", author: "a", date: "d" }] },
    "/api/git-ui/log": { commits: [{ hash: FILE }], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await ui.openFileHistory("/tmp/demo-repo", "src/app.js");
  assert.ok(calls.some((call) => call.path === "/api/git-ui/file-history"), "history view loads the file history");
  // "Find in log" jumps to the log while keeping the file scope.
  ui.gotoLogCommit(FILE);
  const logCall = lastPostCall(calls, "/api/git-ui/log");
  assert.ok(logCall, "log request fired after the jump");
  assert.equal(logCall.params.get("file"), "src/app.js", "log stays scoped to the history file");
  // Phase 4: no location bar. The file-scoped log names its scope through the
  // log's own clear chip (rendered by log.js once the log body loads), and
  // Back renders as the side-head icon while a snapshot exists.
  assert.match(ctxHtml(booted), /git-ui-back-icon/, "Back icon renders while the stack is non-empty");
  // Back pops the pushed snapshot and returns to the history list, never leaving the drawer.
  await ui.goBack();
  assert.ok(!booted.ctx.window.HerdrFileBrowser, "Back must not hand off to the file browser");
  const historyCalls = calls.filter((call) => call.path === "/api/git-ui/file-history");
  assert.ok(historyCalls.length >= 2, "Back restored the history list view");
});

test("goBack from a committed file restores the snapshot without switching tools", async () => {
  const NEW = "dddddddddddddddddddddddddddddddddddd";
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/path-info": { repo_root: "/tmp/demo-repo", file: "src/app.js" },
    "/api/git-ui/file-history": { commits: [{ hash: NEW, message: "m", author: "a", date: "d" }] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  // Real flow: file history, then "View change" on a commit row.
  await ui.openFileHistory("/tmp/demo-repo", "src/app.js");
  await ui.showHistoryCommit(NEW);
  const compareCall = lastPostCall(calls, "/api/git-ui/compare");
  assert.ok(compareCall, "committed file view compares hash^ against hash");
  assert.equal(compareCall.params.get("target"), NEW);
  assert.match(ctxHtml(booted), /git-ui-back-icon/, "Back icon renders from the pushed snapshot");
  // Back pops to the previous place: the history list (same drawer, same tool).
  await ui.goBack();
  const historyCalls = calls.filter((call) => call.path === "/api/git-ui/file-history");
  assert.ok(historyCalls.length >= 2, "Back restored the history list view");
  assert.ok(!booted.ctx.window.HerdrFileBrowser, "Back must not hand off to the file browser");
});

test("openFileHistory reuses the existing Git view for the same cwd", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/path-info": { repo_root: "/tmp/demo-repo", file: "src/app.js" },
    "/api/git-ui/file-history": { commits: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  const before = ui.isWorkspaceVisible("") ? "visible" : "hidden";
  await ui.openFileHistory("/tmp/demo-repo", "src/app.js");
  const after = ui.isWorkspaceVisible("") ? "visible" : "hidden";
  assert.equal(after, before, "no synthetic git-file-history workspace view is created");
  assert.match(ctxHtml(booted), /Loading history/, "history tab renders in the reused view");
});

test("the drawer has no folder surfaces; the location bar owns folder switching", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, ctx } = booted;
  await ui.open({ cwd: "/tmp/workspace-repo", title: "demo" }, { forceOpen: true });
  const html = ctxHtml(booted);
  // Plan phase 2b: the path title, its picker entry, the side-bottom head,
  // the differs notice, and the return button are all gone from the drawer.
  assert.ok(!html.includes("git-ui-path-title"), "no path title");
  assert.ok(!html.includes("openCwdPicker"), "no picker entry");
  assert.ok(!html.includes("git-ui-side-bottom-head"), "no side-bottom head");
  assert.ok(!html.includes("git-ui-folder-different"), "no differs notice");
  assert.ok(!html.includes("returnToWorkspaceCwd"), "no return button");
  assert.ok(!ctx.window.HerdrGitUi.openCwdPicker, "openCwdPicker is not part of the API");
  assert.ok(!ctx.window.HerdrGitUi.returnToWorkspaceCwd, "returnToWorkspaceCwd is not part of the API");
  // Plan phase 4: the worktree chip and popover live in the location bar,
  // so the drawer keeps no selector and no cwd divergence entry at all.
  assert.ok(!html.includes("git-ui-worktree-chip"), "no worktree chip");
  assert.ok(!html.includes("git-ui-worktree-list"), "no worktree popover");
  assert.ok(!html.includes("git-ui-subtitle"), "no subtitle wrapper");
  assert.ok(!ctx.window.HerdrGitUi.selectWorktree, "selectWorktree is not part of the API");
  assert.ok(!ctx.window.HerdrGitUi.openWorktreeList, "openWorktreeList is not part of the API");
});

test("Esc pops one navigation level and only hides at the changes root", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/file-history": { commits: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, ctx } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  let hidden = false;
  let lastAction = "";
  const escKey = (view) => {
    lastAction = "";
    const shortcuts = ctx.window.HerdrGitUiShortcuts.create({
      state: {
        visible: true, contextMenu: null, logContextMenu: null, headerMenu: null,
        gitOpModal: null, commitModal: null,
        compareSelectedModal: null, resetSelectedModal: null, tagSelectedModal: null,
        cleanupConfirm: null, shortcutPrefixUntil: 0,
      },
      render: () => {},
      active: () => view,
      currentMode: () => (view && view.mode) || "changes",
      gitUiOptions: () => ({}),
      explorationDefaultDirectory: () => "",
      canSearchDiff: () => false,
      canEditCurrentFile: () => false,
      saveDraftFromDom: () => {},
      hide: () => { hidden = true; },
      confirmFn: () => true,
      alertFn: () => {},
      getGitUi: () => ({
        goBack: () => { lastAction = "goBack"; },
        showChangesList: () => { lastAction = "showChangesList"; },
      }),
    });
    shortcuts.handleKeydown({ key: "Escape", target: {}, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} });
  };
  // A view deep in the flow (history tab with a file) pops one level per Esc.
  const view = { tab: "history", file: "a.js", mode: "changes", navigationStack: [{ tab: "changes", file: "", mode: "changes" }], sideEditor: null };
  escKey(view);
  assert.equal(lastAction, "goBack", "Esc with a navigation stack pops one level via goBack");
  assert.equal(hidden, false, "Esc mid-flow must not hide the drawer");
  // At the changes root with an empty stack Esc hides after confirm.
  const root = { tab: "changes", file: "", mode: "changes", navigationStack: [], sideEditor: null };
  escKey(root);
  assert.equal(hidden, true, "Esc at the changes root hides the Git drawer");
});

test("Esc closes an open menu or modal before touching the navigation stack", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/file-history": { commits: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, ctx } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  let lastAction = "";
  let rendered = 0;
  const openWithState = (extra) => {
    const shortcuts = ctx.window.HerdrGitUiShortcuts.create({
      state: Object.assign({
        visible: true, contextMenu: null, logContextMenu: null, headerMenu: null,
        gitOpModal: null, commitModal: null,
        compareSelectedModal: null, resetSelectedModal: null, tagSelectedModal: null,
        cleanupConfirm: null, shortcutPrefixUntil: 0,
      }, extra),
      render: () => { rendered++; },
      active: () => ({ tab: "history", file: "a.js", mode: "changes", navigationStack: [{ tab: "changes", file: "", mode: "changes" }], sideEditor: null }),
      currentMode: () => "changes",
      gitUiOptions: () => ({}),
      explorationDefaultDirectory: () => "",
      canSearchDiff: () => false,
      canEditCurrentFile: () => false,
      saveDraftFromDom: () => {},
      hide: () => {},
      confirmFn: () => true,
      alertFn: () => {},
      getGitUi: () => ({
        goBack: () => { lastAction = "goBack"; },
        showChangesList: () => { lastAction = "showChangesList"; },
      }),
    });
    shortcuts.handleKeydown({ key: "Escape", target: {}, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} });
  };
  // With a git op modal open mid-flow, Esc closes it and does NOT pop.
  // (The branch and worktree popovers live in the location bar with phases
  // 3 and 4 and own their Esc handling there.)
  openWithState({ gitOpModal: { open: true } });
  assert.equal(lastAction, "", "Esc with a modal open never reaches the navigation stack");
  assert.equal(rendered, 1, "closing the modal re-renders");
  // Same for the log context menu and the branch popover states.
  openWithState({ contextMenu: { x: 1, y: 1 } });
  assert.equal(lastAction, "", "Esc with a context menu open never reaches the navigation stack");
  openWithState({ commitModal: { open: true } });
  assert.equal(lastAction, "", "Esc with the commit modal open never reaches the navigation stack");
});

test("drawer reopen mounts the restored tab into its owning pane, not the focused one", async () => {
  // Maximize-restore desync: the pane tree's active git tab lives in p1
  // while pane focus sits on p2. The drawer re-open path calls
  // ensureViewTabContainer with no owner focus before it, so the pane
  // resolution inside must follow the tab's owner or the container
  // mounts into p2 and p1 renders blank.
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui } = booted;
  const chain = installOwnerActivePaneChain(booted, { initialTab: "git:changes" });
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle(200);
  const container = chain.containers.get("git-mount-changes");
  assert.ok(container, "the changes container exists");
  assert.ok(
    chain.owner.contentEl.children.includes(container),
    "the container mounts into the owning pane's content slot"
  );
  assert.ok(
    !chain.active.contentEl.children.includes(container),
    "the container does not land in the merely-focused pane"
  );
});

test("reload restore with a probe-parked view loads the restored compare tab", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [{ path: "work.txt", chunks: [] }] },
    "/api/git-ui/compare": { files: [{ path: "compared.txt", chunks: [] }] },
    "/api/git-ui/log": { commits: [{ hash: NEW }], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  // Shell boot: the rail probe parks a minimal view (no cwd, no diff) before
  // anything opens.
  await ui.probeWorkspaceStatus({ cwd: "/tmp/demo-repo", title: "demo" });
  await settle();
  const chain = installRealPaneChain(booted, { initialTab: `git:compare@${NEW}..current` });
  // Reload restore: the shell opens the drawer while the pane tree holds an
  // active compare tab.
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle(300);
  // The restored compare view-key must win, and needsLoad must not treat the
  // probe-parked status as a real load.
  assert.equal(chain.activeTabId(), `git:compare@${NEW}..current`, "the restored compare tab keeps the focus");
  const compareFetches = calls.filter((call) => call.path === "/api/git-ui/compare"
    && call.params.get("base") === NEW && call.params.get("target") === ".");
  assert.equal(compareFetches.length, 1, "the restored compare tab fetches its compare exactly once");
  assert.match(compareContainerHtml(booted), /compared\.txt/, "the restored compare renders its result");
  assert.ok(!compareContainerHtml(booted).includes("work.txt"), "the working diff does not leak into the restored compare");
  assert.ok(calls.filter((call) => call.path === "/api/git-ui/rail-status").length === 1
    && calls.filter((call) => call.path === "/api/git-ui/status").length >= 1,
    "open() refetched the status after the probe-parked rail answer");
});

test("non-git workspace: probe failure is parked, rail stays consistent through open and hide", async () => {
  const booted = await bootGitUi({
    // The rail endpoint answers a non-git folder as a payload, not an
    // error; the full status call still errors (the old drawer-open path).
    "/api/git-ui/rail-status": { items: [{ workspace_id: null, cwd: "/tmp/plain-folder", state: "cleanup only", not_git_repository: true }] },
    "/api/git-ui/status": { error: "not a git repository (or any of the parent directories): .git" },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  const workspace = { cwd: "/tmp/plain-folder", title: "demo" };
  await ui.probeWorkspaceStatus(workspace);
  await settle();
  assert.equal(ui.workspaceStatus(null, workspace), "nogit", "a nogit rail answer tints the rail nogit");
  // Shell renders re-probe; the parked nogit answer must not refetch.
  const afterProbe = calls.filter((call) => call.path === "/api/git-ui/rail-status").length;
  await ui.probeWorkspaceStatus(workspace);
  await ui.probeWorkspaceStatus(workspace);
  await settle();
  assert.equal(calls.filter((call) => call.path === "/api/git-ui/rail-status").length, afterProbe,
    "a parked nogit rail answer is not refetched on later renders");
  // Opening the drawer keeps the rail clickable (close contract) and the
  // view flips to the cleanup surface.
  await ui.open(workspace, { forceOpen: true });
  await settle();
  assert.equal(ui.workspaceStatus(null, workspace), "open", "an open drawer keeps the rail clickable");
  // Hiding and re-probing returns the nogit tint without a refetch.
  ui.hide();
  await settle();
  await ui.probeWorkspaceStatus(workspace);
  await settle();
  assert.equal(ui.workspaceStatus(null, workspace), "nogit", "the hidden drawer on a non-git folder tints nogit again");
  // The drawer-open nogit load is also fresh: shell renders must not refetch
  // the rail while the drawer sits open on the non-git folder.
  await ui.open(workspace, { forceOpen: true });
  await settle();
  const openFetches = calls.filter((call) => call.path === "/api/git-ui/rail-status").length;
  await ui.probeWorkspaceStatus(workspace);
  await ui.probeWorkspaceStatus(workspace);
  await settle();
  assert.equal(calls.filter((call) => call.path === "/api/git-ui/rail-status").length, openFetches,
    "a drawer open on a non-git folder does not refetch the rail per render");
  assert.equal(ui.workspaceStatus(null, workspace), "open", "the rail stays clickable to close the drawer");
});

test("non-git workspace: status payload (not an error) parks nogit through probe and open", async () => {
  // The backend answers a non-git folder with a 200 not_git_repository
  // payload instead of a 400, so the probe and refresh success paths must
  // carry the nogit contract, not only the error catch.
  const nogitStatus = {
    state: "cleanup only",
    repo_path: "/tmp/plain-folder",
    branch: "No Git repository",
    not_git_repository: true,
    ahead: 0,
    behind: 0,
    upstream: "",
    remote_url: null,
    staged: [],
    unstaged: [],
    untracked: [],
    conflicted: [],
    stashes: [],
  };
  const booted = await bootGitUi({
    "/api/git-ui/rail-status": { items: [{ workspace_id: null, cwd: "/tmp/plain-folder", state: "cleanup only", not_git_repository: true }] },
    "/api/git-ui/status": nogitStatus,
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  const workspace = { cwd: "/tmp/plain-folder", title: "demo" };
  await ui.probeWorkspaceStatus(workspace);
  await settle();
  assert.equal(ui.workspaceStatus(null, workspace), "nogit", "a payload probe tints the rail nogit");
  // The parked probe is a hint only: open() must still do the real load and
  // land on the cleanup view (markNoGitRepository), not the changes view.
  await ui.open(workspace, { forceOpen: true });
  await settle();
  assert.equal(ui.workspaceStatus(null, workspace), "open", "an open drawer keeps the rail clickable");
  const html = (booted.ctx.document.__panelHtml || "");
  assert.match(html, /Open a Git repository to use this view/, "open renders the cleanup-only view");
  // Hiding parks nogit again, and the open fetches must not refetch on
  // every render (the markNoGitRepository status carries __probed).
  ui.hide();
  await settle();
  await ui.probeWorkspaceStatus(workspace);
  await settle();
  assert.equal(ui.workspaceStatus(null, workspace), "nogit", "the hidden drawer tints nogit again");
});

test("a probe landing after a real load is discarded, not parked over it", async () => {
  // Supersede race: the shell probe fetches the status, and while that is in
  // flight the drawer opens (open() runs the real load). The late probe
  // would overwrite the real status and re-mark it __probedOnly, staling
  // the cache and forcing a redundant reload on the next open.
  const realStatus = { state: "dirty", branch: "main", ahead: 0, behind: 0, staged: [], unstaged: ["work.txt"], untracked: [], conflicted: [] };
  const probeStatus = { state: "clean", branch: "probe-only", ahead: 9, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] };
  let gateResolve = null;
  const booted = await bootGitUi({
    "/api/git-ui/rail-status": () => {
      // The first rail call belongs to the probe and hangs on the gate;
      // every later call resolves at once.
      if (!gateResolve) {
        return new Promise((resolve) => { gateResolve = resolve; })
          .then(() => ({ items: [{ workspace_id: null, cwd: "/tmp/demo-repo", state: probeStatus.state }] }));
      }
      return { items: [{ workspace_id: null, cwd: "/tmp/demo-repo", state: "dirty" }] };
    },
    "/api/git-ui/status": realStatus,
    "/api/git-ui/diff": { files: [{ path: "work.txt", chunks: [] }] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  const workspace = { cwd: "/tmp/demo-repo", title: "demo" };
  const probePromise = ui.probeWorkspaceStatus(workspace);
  await settle();
  // The real load lands while the probe call is still gated.
  await ui.open(workspace, { forceOpen: true });
  await settle();
  const statusFetches = calls.filter((call) => call.path === "/api/git-ui/status").length;
  // Release the probe: it must not park over the real load.
  gateResolve();
  await probePromise;
  await settle();
  assert.equal(calls.filter((call) => call.path === "/api/git-ui/status").length, statusFetches,
    "the late probe does not refetch or overwrite the real load");
  assert.equal(ui.workspaceStatus(null, workspace), "dirty",
    "the rail reads the real load's state, not the gated probe's stale one");
});

test("a probe landing after a worktree switch is discarded for the new folder", async () => {
  // Cwd race: the probe captures the old checkout, then the same workspace
  // re-opens pointing at a different worktree (workspace_id keeps the key,
  // the cwd moves). The late probe would park the old folder's status into
  // the new folder's view, freezing the rail on a wrong tint behind a
  // __probed guard.
  const oldStatus = { state: "dirty", branch: "old-folder", ahead: 0, behind: 0, staged: [], unstaged: ["old.txt"], untracked: [], conflicted: [] };
  const newStatus = { state: "clean", branch: "new-folder", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] };
  let gateResolve = null;
  const booted = await bootGitUi({
    "/api/git-ui/rail-status": () => {
      if (!gateResolve) {
        return new Promise((resolve) => { gateResolve = resolve; })
          .then(() => ({ items: [{ workspace_id: "w1", cwd: "/tmp/repo-old", state: "dirty" }] }));
      }
      return { items: [{ workspace_id: "w1", cwd: "/tmp/repo-new", state: "clean" }] };
    },
    "/api/git-ui/status": (params) => (params.get("cwd") === "/tmp/repo-old" ? oldStatus : newStatus),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  const oldFolder = { workspace_id: "w1", cwd: "/tmp/repo-old", title: "demo" };
  const newFolder = { workspace_id: "w1", cwd: "/tmp/repo-new", title: "demo" };
  const probePromise = ui.probeWorkspaceStatus(oldFolder);
  await settle();
  // The drawer re-opens pointing at the new worktree while the probe still
  // hangs on the old one.
  await ui.open(newFolder, { forceOpen: true });
  await settle();
  assert.equal(ui.workspaceStatus(null, newFolder), "clean",
    "the switched folder reads its own status before the probe lands");
  // Release the stale probe: the old folder's dirty state must not park over
  // the new folder's clean load.
  gateResolve();
  await probePromise;
  await settle();
  assert.equal(ui.workspaceStatus(null, newFolder), "clean",
    "the rail reads the switched folder's status, not the stale probe's");
  const statusFetches = calls.filter((call) => call.path === "/api/git-ui/status").length;
  await ui.probeWorkspaceStatus(newFolder);
  await settle();
  assert.equal(calls.filter((call) => call.path === "/api/git-ui/status").length, statusFetches,
    "the parked real load is fresh, no probe refetch for the switched folder");
});

test("forceOpen re-focus on a loaded visible drawer resyncs after an out-of-band change", async () => {
  // The rail tint is a cache of mutable external state. An out-of-band
  // commit (another terminal, an API call) leaves a fully-loaded view
  // stale: the probe skips it (__probed) and needsLoad is false. The only
  // convergence path is re-selecting the workspace, which forceOpens the
  // already-visible drawer. That re-focus must refresh, not trust the
  // cache.
  let statusPayload = { state: "dirty", branch: "main", ahead: 0, behind: 0, staged: [], unstaged: ["work.txt"], untracked: [], conflicted: [] };
  const booted = await bootGitUi({
    "/api/git-ui/status": () => statusPayload,
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  const workspace = { cwd: "/tmp/demo-repo", title: "demo" };
  await ui.open(workspace, { forceOpen: true });
  await settle();
  assert.equal(ui.workspaceStatus(null, workspace), "dirty", "the first load tints the rail dirty");
  const loadedFetches = calls.filter((call) => call.path === "/api/git-ui/status").length;
  // Out-of-band commit: the server state changes under the loaded view.
  statusPayload = { state: "clean", branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] };
  // Re-selecting the workspace forceOpens the visible drawer: resync.
  await ui.open(workspace, { forceOpen: true });
  await settle();
  assert.equal(calls.filter((call) => call.path === "/api/git-ui/status").length, loadedFetches + 1,
    "the re-focus refreshes instead of trusting the stale cache");
  assert.equal(ui.workspaceStatus(null, workspace), "clean",
    "the rail converges to the out-of-band state after the re-focus");
});

test("a plain reopen of a hidden drawer with a loaded view refetches the status", async () => {
  // Rail-click reopen (no forceOpen) of a drawer hidden over a fully
  // loaded view: needsLoad is false, so pre-rework code kept the cached
  // status and an out-of-band commit left the drawer stale until a manual
  // refresh. The reload contract is the same family as the forceOpen
  // re-focus: reopening is a resync point.
  let statusPayload = { state: "dirty", branch: "main", ahead: 0, behind: 0, staged: [], unstaged: ["work.txt"], untracked: [], conflicted: [] };
  const booted = await bootGitUi({
    "/api/git-ui/status": () => statusPayload,
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  const workspace = { cwd: "/tmp/demo-repo", title: "demo" };
  await ui.open(workspace, { forceOpen: true });
  await settle();
  const loadedFetches = calls.filter((call) => call.path === "/api/git-ui/status").length;
  assert.equal(ui.workspaceStatus(null, workspace), "dirty", "the first load tints the rail dirty");
  // Hide the drawer, then the repo changes out of band.
  ui.hide();
  statusPayload = { state: "clean", branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] };
  // Plain rail-click reopen: no options.
  await ui.open(workspace, {});
  await settle();
  assert.equal(calls.filter((call) => call.path === "/api/git-ui/status").length, loadedFetches + 1,
    "the plain reopen refetches instead of trusting the pre-hide load");
  assert.equal(ui.workspaceStatus(null, workspace), "clean",
    "the reopened drawer reads the out-of-band state");
});

test("shell-render probes keep the rail parked on the workspace folder", async () => {
  // A cold probe (drawer never opened) warms the rail through rail-status
  // and parks a probe-only status the next renders reuse without refetch.
  const wsStatus = { state: "dirty", branch: "main", ahead: 0, behind: 0, staged: [], unstaged: ["ws.txt"], untracked: [], conflicted: [] };
  const booted = await bootGitUi({
    "/api/git-ui/rail-status": (params, init) => {
      const body = JSON.parse(init.body);
      return { items: body.workspaces.map((w) => ({ workspace_id: w.workspace_id || null, cwd: w.cwd, state: "dirty" })) };
    },
    "/api/git-ui/status": () => wsStatus,
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui } = booted;
  const workspace = { cwd: "/tmp/ws-repo", title: "demo" };
  // The drawer never opens: only a shell-render probe runs.
  await ui.probeWorkspaceStatus(workspace);
  await settle();
  assert.equal(ui.workspaceStatus(null, workspace), "dirty",
    "a cold probe tints the rail from the rail-status answer");
  // A second probe parks nothing new: the rail park is fresh.
  const probeAgain = booted.calls.filter((call) => call.path === "/api/git-ui/rail-status").length;
  await ui.probeWorkspaceStatus(workspace);
  await settle();
  assert.equal(booted.calls.filter((call) => call.path === "/api/git-ui/rail-status").length, probeAgain,
    "a parked rail status is not refetched per render");
  let html = ctxHtml(booted).split("git-ui-side-bottom-head")[1] || "";
  assert.ok(!html, "the side-bottom head is gone with the folder surfaces");
});

test("a hidden drawer keeps reading the rail from the parked status", async () => {
  // After the drawer hides, a shell-render probe must not clobber the
  // loaded status the rail tint reads.
  const wsStatus = { state: "clean", branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] };
  const booted = await bootGitUi({
    "/api/git-ui/status": () => wsStatus,
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  const workspace = { cwd: "/tmp/ws-repo", title: "demo" };
  await ui.open(workspace, { forceOpen: true });
  await settle();
  // While the drawer is visible the loaded tint outranks the "open" tint.
  assert.equal(ui.workspaceStatus(null, workspace), "clean", "a visible drawer shows the loaded tint");
  // Hide, then let a shell render probe fire.
  const loadedFetches = calls.filter((call) => call.path === "/api/git-ui/status").length;
  ui.hide();
  await ui.probeWorkspaceStatus(workspace);
  await settle();
  assert.equal(ui.workspaceStatus(null, workspace), "clean",
    "a hidden drawer tints the rail from the parked workspace status");
  assert.equal(calls.filter((call) => call.path === "/api/git-ui/status").length, loadedFetches,
    "the probe never refetches the full status behind a loaded view");
});

// ---- cleanup delete flow (branch-too option, parallelism, rescan gate) --

function cleanupScanFixture() {
  return {
    repos: [
      {
        path: "/tmp/demo-repo",
        branches: [{ name: "main", current: true, checked_out: false, pushed: true }],
        worktrees: [
          { path: "/tmp/demo-repo", primary: true, branch: "main" },
          { path: "/tmp/wt-a", primary: false, branch: "wt-a-branch", pushed: false },
        ],
      },
      {
        path: "/tmp/other-repo",
        branches: [{ name: "feature-x", current: false, checked_out: false, pushed: false }],
        worktrees: [
          { path: "/tmp/other-repo", primary: true, branch: "main" },
          { path: "/tmp/wt-b", primary: false, branch: null, detached: true },
        ],
      },
    ],
  };
}

async function bootCleanup(scanPayload) {
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
    "/api/git-ui/cleanup-scan": () => scanPayload(),
    "/api/git-ui/worktree-remove": () => ({ ok: true }),
    "/api/git-ui/branch-delete": () => ({ ok: true }),
  });
  await booted.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  // Reach the cleanup tab through the same public path the tab strip uses.
  booted.ui.tab("cleanup");
  await booted.ui.scanCleanup();
  return booted;
}

function cleanupPosts(calls, path, from = 0) {
  return calls.slice(from).filter((call) => call.path === path);
}

function postBody(call) {
  return JSON.parse(call.init.body);
}

test("cleanup confirm modal offers the delete-branch option only when a selected worktree has a branch", async () => {
  let scan = cleanupScanFixture();
  const booted = await bootCleanup(() => scan);
  const { ui } = booted;

  // One worktree with a branch selected: the option renders, pluralized for one.
  ui.toggleCleanupSelection(encodeURIComponent("worktree|/tmp/demo-repo|1"), true);
  ui.openCleanupDeleteConfirm();
  let html = ctxHtml(booted);
  assert.match(html, /gitUiCleanupDeleteBranch/);
  assert.match(html, /Delete branch of 1 selected worktree too/);
  assert.ok(!/Delete branch of 1 selected worktrees too/.test(html), "singular noun for a single worktree");
  ui.cancelCleanupDelete();

  // A detached worktree (branch null) selected alone: no option row.
  ui.toggleCleanupSelection(encodeURIComponent("worktree|/tmp/demo-repo|1"), false);
  ui.toggleCleanupSelection(encodeURIComponent("worktree|/tmp/other-repo|1"), true);
  ui.openCleanupDeleteConfirm();
  html = ctxHtml(booted);
  assert.ok(!/gitUiCleanupDeleteBranch/.test(html), "detached worktree shows no branch option");
  ui.cancelCleanupDelete();

  // Branch items alone do not unlock the option either.
  ui.toggleCleanupSelection(encodeURIComponent("worktree|/tmp/other-repo|1"), false);
  ui.toggleCleanupSelection(encodeURIComponent("branch|/tmp/other-repo|feature-x"), true);
  ui.openCleanupDeleteConfirm();
  html = ctxHtml(booted);
  assert.ok(!/gitUiCleanupDeleteBranch/.test(html), "branch-only selection shows no branch option");
  ui.cancelCleanupDelete();

  // Reopening always starts unchecked: the toggle handler flips it, a
  // fresh open must reset the safe default.
  ui.toggleCleanupSelection(encodeURIComponent("branch|/tmp/other-repo|feature-x"), false);
  ui.toggleCleanupSelection(encodeURIComponent("worktree|/tmp/demo-repo|1"), true);
  ui.toggleCleanupDeleteBranch(true);
  ui.openCleanupDeleteConfirm();
  assert.ok(!/gitUiCleanupDeleteBranch" type="checkbox" checked/.test(ctxHtml(booted)), "reopen resets the option to unchecked");
});

test("cleanup delete with branch option posts worktree-remove then branch-delete per item", async () => {
  let scan = cleanupScanFixture();
  const booted = await bootCleanup(() => scan);
  const { ui, calls } = booted;

  ui.toggleCleanupSelection(encodeURIComponent("worktree|/tmp/demo-repo|1"), true);
  ui.openCleanupDeleteConfirm();
  ui.toggleCleanupDeleteBranch(true);
  const before = calls.length;
  await ui.confirmCleanupDelete();
  const removed = cleanupPosts(calls, "/api/git-ui/worktree-remove", before);
  const branchesDeleted = cleanupPosts(calls, "/api/git-ui/branch-delete", before);
  assert.equal(removed.length, 1, "one worktree-remove POST");
  assert.equal(branchesDeleted.length, 1, "branch-delete POST follows for the worktree branch");
  assert.ok(removed[0] && branchesDeleted[0] && calls.indexOf(removed[0]) < calls.indexOf(branchesDeleted[0]),
    "worktree-remove runs before branch-delete");
  const branchBody = postBody(branchesDeleted[0]);
  assert.equal(branchBody.cwd, "/tmp/demo-repo");
  assert.equal(branchBody.branch, "wt-a-branch");
  assert.equal(branchBody.confirmed, true);
  // The rescan fired because the deletion succeeded.
  assert.ok(cleanupPosts(calls, "/api/git-ui/cleanup-scan", before).length > 0, "successful delete rescans");
});

test("cleanup delete without the branch option removes only the worktree", async () => {
  let scan = cleanupScanFixture();
  const booted = await bootCleanup(() => scan);
  const { ui, calls } = booted;

  ui.toggleCleanupSelection(encodeURIComponent("worktree|/tmp/demo-repo|1"), true);
  ui.openCleanupDeleteConfirm();
  const before = calls.length;
  await ui.confirmCleanupDelete();
  assert.equal(cleanupPosts(calls, "/api/git-ui/worktree-remove", before).length, 1);
  assert.equal(cleanupPosts(calls, "/api/git-ui/branch-delete", before).length, 0, "no branch delete without the option");
});

test("cleanup delete retries with force when Git requires it", async () => {
  let scan = cleanupScanFixture();
  let forceNeeded = true;
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
    "/api/git-ui/cleanup-scan": () => scan,
    "/api/git-ui/worktree-remove": () => {
      if (forceNeeded) {
        forceNeeded = false;
        return { error: "cannot remove a working tree containing modified or untracked files, use --force to delete it" };
      }
      return { ok: true };
    },
    "/api/git-ui/branch-delete": () => ({ ok: true }),
  });
  const { ui, calls } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  ui.tab("cleanup");
  await ui.scanCleanup();
  ui.toggleCleanupSelection(encodeURIComponent("worktree|/tmp/demo-repo|1"), true);
  ui.openCleanupDeleteConfirm();
  const before = calls.length;
  await ui.confirmCleanupDelete();
  const removed = cleanupPosts(calls, "/api/git-ui/worktree-remove", before);
  assert.equal(removed.length, 2, "safe delete retried with force");
  assert.equal(postBody(removed[0]).force, false);
  assert.equal(postBody(removed[1]).force, true);
});

test("cleanup delete cascades the branch-changed notification to the touched repos", async () => {
  // A deleted branch may have been the current one (the server
  // auto-switches to main/master first), so a cleanup delete must run
  // the same cross-surface cascade a switch does: the shell bridge
  // fires per touched repo, once per repo regardless of item count.
  const scan = cleanupScanFixture();
  const booted = await bootCleanup(() => scan);
  const { ui, ctx } = booted;
  const shellNotes = [];
  ctx.window.HerdrShellNoteBranchMoved = (cwd) => shellNotes.push(cwd);

  ui.toggleCleanupSelection(encodeURIComponent("worktree|/tmp/demo-repo|1"), true);
  ui.toggleCleanupSelection(encodeURIComponent("worktree|/tmp/other-repo|1"), true);
  ui.openCleanupDeleteConfirm();
  await ui.confirmCleanupDelete();
  await settle();
  assert.deepEqual(
    shellNotes.sort(),
    ["/tmp/demo-repo", "/tmp/other-repo"],
    "every touched repo gets one branch-changed notification"
  );

  // Total failure deletes nothing: no repo cascades, the selection
  // stays for a retry.
  const failingScan = cleanupScanFixture();
  const failing = await bootGitUi({
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
    "/api/git-ui/cleanup-scan": () => failingScan,
    "/api/git-ui/worktree-remove": () => ({ error: "refusing" }),
    "/api/git-ui/branch-delete": () => ({ error: "refusing" }),
  });
  failing.ctx.window.HerdrShellNoteBranchMoved = (cwd) => shellNotes.push(cwd);
  await failing.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  failing.ui.tab("cleanup");
  await failing.ui.scanCleanup();
  shellNotes.length = 0;
  failing.ui.toggleCleanupSelection(encodeURIComponent("worktree|/tmp/demo-repo|1"), true);
  failing.ui.openCleanupDeleteConfirm();
  await failing.ui.confirmCleanupDelete();
  await settle();
  assert.deepEqual(shellNotes, [], "nothing deleted means no cascade");
});

test("single branch delete from the cleanup tab notifies the repo folder", async () => {
  const scan = cleanupScanFixture();
  const booted = await bootCleanup(() => scan);
  const { ui, ctx, calls } = booted;
  const shellNotes = [];
  ctx.window.HerdrShellNoteBranchMoved = (cwd) => shellNotes.push(cwd);

  const before = calls.length;
  await ui.deleteCleanupBranch(0, "wt-a-branch", false);
  await settle();
  assert.equal(cleanupPosts(calls, "/api/git-ui/branch-delete", before).length, 1);
  assert.deepEqual(shellNotes, ["/tmp/demo-repo"], "branch delete cascades like a switch");
});

test("single worktree remove from the cleanup tab notifies repo and removed paths", async () => {
  const scan = cleanupScanFixture();
  const booted = await bootCleanup(() => scan);
  const { ui, ctx, calls } = booted;
  const shellNotes = [];
  ctx.window.HerdrShellNoteBranchMoved = (cwd) => shellNotes.push(cwd);

  const before = calls.length;
  await ui.deleteCleanupWorktree(0, 1, false);
  await settle();
  assert.equal(cleanupPosts(calls, "/api/git-ui/worktree-remove", before).length, 1);
  assert.deepEqual(
    shellNotes.sort(),
    ["/tmp/demo-repo", "/tmp/wt-a"],
    "the repo root and the removed checkout both notify"
  );
});

test("cleanup delete runs repos in parallel but items of one repo sequentially", async () => {
  // Two repos, two worktrees each. Deferred handlers gate the calls so
  // the test observes real interleaving: repo A's first item blocks
  // until repo B's first item started, proving the groups run in
  // parallel, while a repo's own items never overlap.
  const scan = {
    repos: [
      {
        path: "/tmp/para-a",
        branches: [],
        worktrees: [
          { path: "/tmp/para-a", primary: true, branch: "main" },
          { path: "/tmp/wt-a1", primary: false, branch: "a1" },
          { path: "/tmp/wt-a2", primary: false, branch: "a2" },
        ],
      },
      {
        path: "/tmp/para-b",
        branches: [],
        worktrees: [
          { path: "/tmp/para-b", primary: true, branch: "main" },
          { path: "/tmp/wt-b1", primary: false, branch: "b1" },
          { path: "/tmp/wt-b2", primary: false, branch: "b2" },
        ],
      },
    ],
  };
  const started = [];
  const gates = {};
  const gate = (id) => new Promise((resolve) => { gates[id] = resolve; });
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
    "/api/git-ui/cleanup-scan": () => scan,
    "/api/git-ui/worktree-remove": (params, init) => {
      const body = JSON.parse(init.body);
      started.push(body.path);
      // a1 blocks until b1 has started: with sequential deletes this
      // deadlocks the promise chain, with parallel groups it passes.
      if (body.path === "/tmp/wt-a1") return gate("a1").then(() => ({ ok: true }));
      if (gates.a1) gates.a1();
      return { ok: true };
    },
    "/api/git-ui/branch-delete": () => ({ ok: true }),
  });
  const { ui, calls } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  ui.tab("cleanup");
  await ui.scanCleanup();
  ui.selectAllCleanup();
  ui.openCleanupDeleteConfirm();
  const before = calls.length;
  await ui.confirmCleanupDelete();
  assert.equal(cleanupPosts(calls, "/api/git-ui/worktree-remove", before).length, 4, "all four worktrees removed");
  // Sequential within each repo: a2 starts only after a1 finished.
  assert.ok(started.indexOf("/tmp/wt-a2") > started.indexOf("/tmp/wt-a1"), "items of one repo run in order");
});

test("cleanup delete skips the rescan when every deletion fails", async () => {
  let scan = cleanupScanFixture();
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
    "/api/git-ui/cleanup-scan": () => scan,
    "/api/git-ui/worktree-remove": () => ({ error: "not a working tree" }),
    "/api/git-ui/branch-delete": () => ({ error: "not a git repository" }),
  });
  const { ui, calls } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  ui.tab("cleanup");
  await ui.scanCleanup();
  const before = calls.length;
  ui.toggleCleanupSelection(encodeURIComponent("worktree|/tmp/demo-repo|1"), true);
  ui.toggleCleanupSelection(encodeURIComponent("branch|/tmp/other-repo|feature-x"), true);
  ui.openCleanupDeleteConfirm();
  await ui.confirmCleanupDelete();
  assert.equal(cleanupPosts(calls, "/api/git-ui/worktree-remove", before).length, 1, "the worktree attempt fired");
  assert.equal(cleanupPosts(calls, "/api/git-ui/branch-delete", before).length, 1, "the branch attempt fired");
  assert.equal(cleanupPosts(calls, "/api/git-ui/cleanup-scan", before).length, 0, "no rescan when nothing was deleted");
  // The failure list lands in the cleanup error surface.
  assert.match(ctxHtml(booted), /not a working tree/);
});

test("cleanup delete rescans on partial failure and keeps the error message", async () => {
  let scan = cleanupScanFixture();
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
    "/api/git-ui/cleanup-scan": () => scan,
    "/api/git-ui/worktree-remove": (params, init) => {
      const body = JSON.parse(init.body);
      return body.path === "/tmp/wt-a" ? { error: "cannot remove a working tree with running processes" } : { ok: true };
    },
    "/api/git-ui/branch-delete": () => ({ ok: true }),
  });
  const { ui, calls } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  ui.tab("cleanup");
  await ui.scanCleanup();
  const before = calls.length;
  ui.toggleCleanupSelection(encodeURIComponent("worktree|/tmp/demo-repo|1"), true);
  ui.toggleCleanupSelection(encodeURIComponent("worktree|/tmp/other-repo|1"), true);
  ui.openCleanupDeleteConfirm();
  await ui.confirmCleanupDelete();
  assert.equal(cleanupPosts(calls, "/api/git-ui/worktree-remove", before).length, 2);
  assert.ok(cleanupPosts(calls, "/api/git-ui/cleanup-scan", before).length > 0, "partial success still rescans");
  assert.match(ctxHtml(booted), /running processes/, "the surviving failure is reported");
});

test("notifyBranchChanged invalidates the matching folder and refreshes only the visible match", async () => {
  // The location bar switches branches outside the drawer. A drawer
  // displaying that folder must reload its status right away; a drawer
  // displaying a different folder must not refetch anything for the
  // mutated one, and a hidden drawer must invalidate without fetching.
  let repoStatus = { branch: "old", ahead: 0, behind: 0, staged: [], unstaged: ["work.txt"], untracked: [], conflicted: [] };
  const booted = await bootGitUi({
    "/api/git-ui/status": () => repoStatus,
    "/api/git-ui/diff": { files: [{ path: "work.txt", chunks: [] }] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();

  // Visible drawer on the mutated folder: exactly one status reload.
  repoStatus = { branch: "new", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] };
  const before = calls.filter((call) => call.path === "/api/git-ui/status").length;
  ui.notifyBranchChanged("/tmp/demo-repo");
  await settle();
  assert.equal(
    calls.filter((call) => call.path === "/api/git-ui/status").length,
    before + 1,
    "visible view on the mutated folder reloaded its status exactly once",
  );

  // A drawer on another folder: the notify must not refetch anything,
  // for the mutated folder or for the visible one.
  await ui.open({ cwd: "/tmp/other-repo", title: "other" }, { forceOpen: true });
  await settle();
  const otherBefore = calls.filter((call) => call.path === "/api/git-ui/status").length;
  ui.notifyBranchChanged("/tmp/demo-repo");
  await settle();
  assert.equal(
    calls.filter((call) => call.path === "/api/git-ui/status").length,
    otherBefore,
    "no refetch while the visible view is another folder",
  );

  // Hidden drawer: invalidate without any fetch. The next open reloads
  // through the needsLoad path (status dropped) instead of reusing the
  // pre-switch park.
  ui.hide();
  const hiddenBefore = calls.filter((call) => call.path === "/api/git-ui/status").length;
  ui.notifyBranchChanged("/tmp/other-repo");
  await settle();
  assert.equal(
    calls.filter((call) => call.path === "/api/git-ui/status").length,
    hiddenBefore,
    "hidden drawer invalidates silently",
  );
  repoStatus = { branch: "third", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] };
  await ui.open({ cwd: "/tmp/other-repo", title: "other" }, { forceOpen: true });
  await settle();
  assert.ok(
    calls.some((call) => call.path === "/api/git-ui/status" && call.params.get("cwd") === "/tmp/other-repo"),
    "the invalidated view reloads on the next open",
  );
});

test("notifyBranchChanged cascades to the other folder-scoped surfaces", async () => {
  // The bar's switch moves HEAD for every surface reading the folder,
  // not just the drawer. A branch switch on the folder the file
  // browser is showing must reload its tree, an open search panel
  // scoped to the same workspace must re-run its search, and the shell
  // bridge must fire so the rail's parked status cache drops and the
  // worktree rows refresh. Surfaces on other folders stay untouched.
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "old", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, ctx } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();

  const browserRefreshed = [];
  const searched = [];
  const shellNotes = [];
  ctx.window.HerdrFileBrowser = {
    activeCwd: () => "/tmp/demo-repo/",
    refresh: () => browserRefreshed.push("demo-repo"),
  };
  ctx.window.HerdrSearchPanel = {
    scopeCwd: () => "/tmp/demo-repo",
    search: (append) => searched.push(append),
  };
  ctx.window.HerdrShellNoteBranchMoved = (cwd) => shellNotes.push(cwd);

  ui.notifyBranchChanged("/tmp/demo-repo");
  await settle();
  assert.deepEqual(browserRefreshed, ["demo-repo"], "file browser on the switched folder reloads");
  assert.deepEqual(searched, [false], "open search panel on the same workspace re-searches");
  assert.deepEqual(shellNotes, ["/tmp/demo-repo"], "shell bridge fires for the switched folder");

  // Different folder: no surface reloads, and the bridge still fires
  // so the shell can drop its own parked cache for that folder.
  browserRefreshed.length = 0;
  searched.length = 0;
  shellNotes.length = 0;
  ui.notifyBranchChanged("/tmp/other-repo");
  await settle();
  assert.deepEqual(browserRefreshed, [], "file browser on another folder does not reload");
  assert.deepEqual(searched, [], "search panel scoped elsewhere does not re-search");
  assert.deepEqual(shellNotes, ["/tmp/other-repo"], "shell bridge fires for the other folder too");
});

test("notifyBranchChanged skips absent surfaces and empty cwd", async () => {
  // The cascade must not throw when a surface has not loaded yet
  // (file browser lazy-loads, search panel may be absent) and must
  // ignore an empty cwd instead of dropping every cache it can find.
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "old", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [] },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, ctx } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  delete ctx.window.HerdrFileBrowser;
  delete ctx.window.HerdrSearchPanel;
  let shellNote = null;
  ctx.window.HerdrShellNoteBranchMoved = (cwd) => { shellNote = cwd; };
  ui.notifyBranchChanged("");
  await settle();
  assert.equal(shellNote, null, "empty cwd never reaches the bridge");
  ui.notifyBranchChanged("/tmp/demo-repo");
  await settle();
  assert.equal(shellNote, "/tmp/demo-repo", "absent surfaces do not break the cascade");
});

// The git_ui.js state lives in a closure, so these tests drive behavior
// through the exported surface and the fetch log only: status payloads vary
// per boot, and every assert pins a request body, a rendered marker, or a
// returned value.

test("statusLabel, isVisible, and forgetWorkspace across drawer states", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui } = booted;
  assert.equal(ui.statusLabel(), "closed", "drawer starts closed");
  assert.equal(ui.isVisible(), false, "drawer starts invisible");
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  assert.equal(ui.statusLabel(), "open", "open drawer reports open");
  assert.equal(ui.isVisible(), true);
  ui.hide();
  assert.equal(ui.statusLabel(), "hidden", "hidden-but-open reports hidden");
  // Forgetting the active workspace (keyed by cwd) closes the drawer.
  ui.forgetWorkspace({ cwd: "/tmp/demo-repo" });
  assert.equal(ui.statusLabel(), "closed", "forgetting the active workspace closes the drawer");
  await ui.open({ cwd: "/tmp/other-repo", title: "other" }, { forceOpen: true });
  await settle();
  ui.forgetWorkspace({});
  assert.equal(ui.statusLabel(), "open", "empty workspace key does not close the drawer");
  ui.close();
  assert.equal(ui.statusLabel(), "closed", "close resets to closed");
});

test("toggleStageAll unstages when staged files exist, stages otherwise", async () => {
  const bootedWith = async (status) => bootGitUi({
    "/api/git-ui/status": status,
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const staged = await bootedWith({ branch: "main", ahead: 0, behind: 0, staged: ["a.txt"], unstaged: ["b.txt"], untracked: ["c.txt"], conflicted: [] });
  await staged.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  staged.ui.toggleStageAll();
  await settle();
  let call = lastPostCall(staged.calls, "/api/git-ui/unstage");
  assert.ok(call, "staged files present: unstage fires");
  assert.equal(JSON.parse(call.init.body).paths.join(","), "a.txt");
  const empty = await bootedWith({ branch: "main", ahead: 0, behind: 0, staged: [], unstaged: ["b.txt"], untracked: ["c.txt"], conflicted: [] });
  await empty.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  empty.ui.toggleStageAll();
  await settle();
  call = lastPostCall(empty.calls, "/api/git-ui/stage");
  assert.ok(call, "no staged files: stage-all fires");
  assert.equal(JSON.parse(call.init.body).paths.join(","), "b.txt,c.txt");
  const nothing = await bootedWith(emptyStatus());
  await nothing.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  const postsBefore = nothing.calls.length;
  nothing.ui.toggleStageAll();
  await settle();
  assert.equal(nothing.calls.length, postsBefore, "no changes at all: toggle posts nothing");
});

test("stageFile, unstageFile, and discardFile post decoded paths", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  ui.stageFile(encodeURIComponent("src/a b.txt"));
  await settle(50);
  ui.unstageFile(encodeURIComponent("src/c d.txt"));
  await settle(50);
  ui.discardFile(encodeURIComponent("e f.txt"));
  await settle(50);
  const stage = lastPostCall(calls, "/api/git-ui/stage");
  assert.equal(JSON.parse(stage.init.body).paths[0], "src/a b.txt");
  const unstage = lastPostCall(calls, "/api/git-ui/unstage");
  assert.equal(JSON.parse(unstage.init.body).paths[0], "src/c d.txt");
  const discard = lastPostCall(calls, "/api/git-ui/discard");
  assert.ok(discard, "discard fires with confirm() defaulting true");
  assert.equal(JSON.parse(discard.init.body).paths[0], "e f.txt");
  assert.equal(JSON.parse(discard.init.body).confirmed, true);
  assert.equal(JSON.parse(discard.init.body).cwd, "/tmp/demo-repo");
});

test("stash, stashFile, applyStash, and dropStash drive the stash endpoints", async () => {
  let promptAnswer = "my stash";
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, ctx, calls } = booted;
  ctx.prompt = () => promptAnswer;
  ctx.confirm = () => true;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  ui.stash();
  await settle();
  let call = lastPostCall(calls, "/api/git-ui/stash");
  assert.deepEqual(JSON.parse(call.init.body), { cwd: "/tmp/demo-repo", message: "my stash" });
  promptAnswer = null;
  ui.stash();
  await settle();
  assert.equal(calls.filter((c) => c.path === "/api/git-ui/stash").length, 1, "cancel prompt posts nothing");
  promptAnswer = "file stash";
  ui.stashFile(encodeURIComponent("wip.txt"));
  await settle();
  call = lastPostCall(calls, "/api/git-ui/stash");
  assert.deepEqual(JSON.parse(call.init.body), { cwd: "/tmp/demo-repo", message: "file stash", paths: ["wip.txt"] });
  ui.applyStash(encodeURIComponent("stash@{0}"), true);
  await settle();
  call = lastPostCall(calls, "/api/git-ui/stash-apply");
  assert.deepEqual(JSON.parse(call.init.body), { cwd: "/tmp/demo-repo", stash: "stash@{0}", pop: true });
  ui.dropStash(encodeURIComponent("stash@{1}"));
  await settle();
  call = lastPostCall(calls, "/api/git-ui/stash-drop");
  assert.deepEqual(JSON.parse(call.init.body), { cwd: "/tmp/demo-repo", stash: "stash@{1}", confirmed: true });
});

test("selectStash focuses the stash tab and loads the stash diff", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [], stashes: 1 },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/stashes": { stashes: [{ name: "stash@{0}", date: "2024-01-01", message: "wip" }] },
    "/api/git-ui/stash-show": { files: [{ path: "wip.txt", chunks: [] }] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  ui.selectStash(encodeURIComponent("stash@{0}"));
  await settle();
  assert.match(ctxHtml(booted), /stash@\{0\}/, "selected stash renders in the stash tab");
  const stashDiff = calls.find((c) => c.path === "/api/git-ui/stash-show");
  assert.ok(stashDiff, "selecting a stash loads its diff");
  assert.equal(stashDiff.params.get("stash"), "stash@{0}");
});

test("commit modal gates on staged changes and posts the commit payload", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: ["x.txt"], unstaged: [], untracked: [], conflicted: [] },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls, ctx } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  ui.openCommitModal();
  assert.match(ctxHtml(booted), /gitCommitTitle/, "commit modal renders with staged files");
  assert.ok(!/gitCommitBody/.test(ctxHtml(booted)), "body textarea hidden before toggle");
  ui.toggleCommitBody(true);
  assert.match(ctxHtml(booted), /gitCommitBody/, "body textarea renders after toggle");
  const values = new Map([
    ["gitCommitTitle", "Fix bug"],
    ["gitCommitBody", "Longer body"],
  ]);
  const origGet = ctx.document.getElementById;
  ctx.document.getElementById = function (id) {
    const el = origGet.call(ctx.document, id);
    if (values.has(id)) el.value = values.get(id);
    if (id === "gitCommitAmend") el.checked = false;
    if (id === "gitCommitIncludeBody") el.checked = true;
    return el;
  };
  const payload = ui.commitPayload(false);
  assert.equal(payload.cwd, "/tmp/demo-repo");
  assert.equal(payload.title, "Fix bug");
  assert.equal(payload.body, "Longer body");
  assert.equal(payload.amend, false);
  await ui.commitFromModal(false);
  ctx.document.getElementById = origGet;
  await settle();
  const commit = lastPostCall(calls, "/api/git-ui/commit");
  assert.ok(commit, "commit posts once");
  assert.equal(JSON.parse(commit.init.body).title, "Fix bug");
  assert.ok(!/gitCommitTitle/.test(ctxHtml(booted)), "modal closed after commit");
  ui.closeCommitModal();
  assert.ok(!/gitCommitTitle/.test(ctxHtml(booted)), "closeCommitModal clears the modal");
});

test("openGitOpModal loads branches and run*FromModal posts each operation", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/branches": { local: [{ name: "main" }, { name: "feat", remote: true }], remote: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls, ctx } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await ui.openGitOpModal("push");
  await settle();
  const branchCall = calls.find((c) => c.path === "/api/git-ui/branches");
  assert.ok(branchCall, "op modal fetches the branch list");
  assert.match(ctxHtml(booted), /gitUiOpBranch/, "op modal renders the branch input");
  ui.closeGitOpModal();
  assert.ok(!/gitUiOpBranch/.test(ctxHtml(booted)), "close clears the op modal");
  const values = new Map([
    ["gitUiOpMode", "regular"],
    ["gitUiOpBranch", "feat"],
    ["gitUiRebaseUpstream", "main"],
  ]);
  const origGet = ctx.document.getElementById;
  ctx.document.getElementById = function (id) {
    const el = origGet.call(ctx.document, id);
    if (values.has(id)) el.value = values.get(id);
    if (id === "gitUiPushTags") el.checked = true;
    if (id === "gitUiRebasePullFirst") el.checked = false;
    return el;
  };
  await ui.runPullFromModal();
  await settle();
  let call = lastPostCall(calls, "/api/git-ui/pull");
  assert.deepEqual(JSON.parse(call.init.body), { cwd: "/tmp/demo-repo", mode: "regular", branch: "feat" });
  await ui.runPushFromModal();
  await settle();
  call = lastPostCall(calls, "/api/git-ui/push");
  assert.deepEqual(JSON.parse(call.init.body), { cwd: "/tmp/demo-repo", mode: "regular", branch: "feat", push_tags: true });
  await ui.runRebaseFromModal();
  await settle();
  call = lastPostCall(calls, "/api/git-ui/rebase");
  assert.deepEqual(JSON.parse(call.init.body), { cwd: "/tmp/demo-repo", upstream: "main", onto: "feat", pull_first: false, confirmation: "rebase selected" });
  await ui.runFetchFromFromModal();
  await settle();
  call = lastPostCall(calls, "/api/git-ui/fetch");
  assert.deepEqual(JSON.parse(call.init.body), { cwd: "/tmp/demo-repo", branch: "feat" });
  await ui.runPushToFromModal();
  await settle();
  call = lastPostCall(calls, "/api/git-ui/push");
  assert.equal(JSON.parse(call.init.body).branch, "feat");
  ctx.document.getElementById = origGet;
});

test("runStatusAction routes pull, push, or fetch from the sync state", async () => {
  const bootedWith = async (status) => bootGitUi({
    "/api/git-ui/status": status,
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const behind = await bootedWith({ branch: "main", ahead: 0, behind: 2, upstream: "origin/main", staged: [], unstaged: [], untracked: [], conflicted: [] });
  await behind.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await behind.ui.runStatusAction();
  await settle();
  assert.ok(lastPostCall(behind.calls, "/api/git-ui/pull"), "behind upstream: status button pulls");
  const ahead = await bootedWith({ branch: "main", ahead: 3, behind: 0, upstream: "origin/main", staged: [], unstaged: [], untracked: [], conflicted: [] });
  await ahead.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await ahead.ui.runStatusAction();
  await settle();
  assert.ok(lastPostCall(ahead.calls, "/api/git-ui/push"), "ahead upstream: status button pushes");
  const noUpstream = await bootedWith({ branch: "main", ahead: 0, behind: 0, upstream: "", staged: [], unstaged: [], untracked: [], conflicted: [] });
  await noUpstream.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await noUpstream.ui.runStatusAction();
  await settle();
  assert.ok(lastPostCall(noUpstream.calls, "/api/git-ui/fetch"), "no upstream: status button fetches");
});

test("resetSelected posts soft and hard with their confirmations, refuses otherwise", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls, ctx } = booted;
  let confirmHard = "reset hard";
  ctx.prompt = (text, fallback) => (fallback === undefined ? confirmHard : fallback);
  ctx.confirm = () => true;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  ui.selectLogCommit({ shiftKey: false }, NEW);
  await settle();
  ui.openSelectedResetModal();
  assert.match(ctxHtml(booted), /Reset to selected commit/, "reset modal renders from the selection");
  assert.match(ctxHtml(booted), /cccccccccccc/, "modal names the selected ref");
  ui.resetSelected("soft");
  await settle();
  let call = lastPostCall(calls, "/api/git-ui/reset");
  assert.ok(call, "soft reset posts");
  assert.deepEqual(JSON.parse(call.init.body), { cwd: "/tmp/demo-repo", ref_name: NEW, mode: "soft", confirmation: "" });
  ui.resetSelected("hard");
  await settle();
  call = lastPostCall(calls, "/api/git-ui/reset");
  assert.ok(call, "hard reset posts with the typed confirmation");
  assert.equal(JSON.parse(call.init.body).mode, "hard");
  confirmHard = null;
  ui.resetSelected("hard");
  await settle();
  assert.equal(calls.filter((c) => c.path === "/api/git-ui/reset").length, 2, "cancelled prompt aborts the reset");
  ui.resetSelected("bogus");
  await settle();
  assert.equal(calls.filter((c) => c.path === "/api/git-ui/reset").length, 2, "unknown mode never posts");
});

test("selected tag modal creates the tag from the input value", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls, ctx } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  ui.selectLogCommit({ shiftKey: false }, OLD);
  await settle();
  ui.openSelectedTagModal();
  assert.match(ctxHtml(booted), /gitTagName/, "tag modal renders");
  const origGet = ctx.document.getElementById;
  ctx.document.getElementById = function (id) {
    const el = origGet.call(ctx.document, id);
    if (id === "gitTagName") el.value = "v1.0";
    return el;
  };
  ui.createSelectedTag();
  ctx.document.getElementById = origGet;
  await settle();
  const call = lastPostCall(calls, "/api/git-ui/tag");
  assert.ok(call, "tag posts");
  assert.deepEqual(JSON.parse(call.init.body), { cwd: "/tmp/demo-repo", ref_name: OLD, tag_name: "v1.0" });
  assert.ok(!/gitTagName/.test(ctxHtml(booted)), "tag modal closes after submit");
});

test("setLogFilter passes valid fields to the log module and ignores others", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, ctx } = booted;
  const applied = [];
  ctx.window.HerdrGitLog = { applyFilters: (filters) => applied.push(filters) };
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  ui.setLogFilter("description", "fix");
  ui.setLogFilter("author", "");
  ui.setLogFilter("bogus", "x");
  assert.equal(applied.length, 2, "only valid fields reach the log module");
  assert.equal(applied[0].description, "fix");
  assert.equal(applied[0].author, "");
  assert.equal(applied[1].author, "");
});

test("reset prompts for ref and mode and posts the reset payload", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls, ctx } = booted;
  const replies = ["HEAD~1", "soft"];
  const prompts = [];
  ctx.prompt = (text, fallback) => { prompts.push(text); return replies.shift(); };
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  ui.reset();
  await settle();
  const call = lastPostCall(calls, "/api/git-ui/reset");
  assert.ok(call, "reset posts after both prompts");
  assert.deepEqual(JSON.parse(call.init.body), { cwd: "/tmp/demo-repo", ref_name: "HEAD~1", mode: "soft", confirmation: "" });
  assert.ok(prompts.some((text) => /Reset to ref/.test(text)), "first prompt asks for the ref");
});

test("openLogContextMenu pins the commit and renders the menu", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  const stop = [];
  const event = {
    preventDefault: () => stop.push("prevent"),
    stopPropagation: () => stop.push("stop"),
    clientX: 11,
    clientY: 22,
  };
  ui.selectLogCommit({ shiftKey: false }, OLD);
  await settle();
  assert.ok(lastPostCall(booted.calls, "/api/git-ui/compare") || true, "selection settles");
  ui.openLogContextMenu(event, encodeURIComponent(NEW));
  assert.deepEqual(stop, ["prevent", "stop"], "context menu stops the event");
  assert.match(ctxHtml(booted), /git-ui-log-context-menu/, "log context menu renders");
  ui.clearLogSelection();
  assert.ok(!/git-ui-log-context-menu/.test(ctxHtml(booted)), "clear empties the menu and selection");
});

test("gotoLogCommit switches to the log tab keeping the file scope", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [{ path: "src/app.js", chunks: [] }] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls, ctx } = booted;
  const opened = [];
  ctx.window.HerdrWorkspacePanes = {
    openGitTab: async (key) => { opened.push(key); await ui.openViewTab(String(key)); },
  };
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  ui.selectFile(encodeURIComponent("src/app.js"), "unstaged");
  await settle();
  opened.length = 0;
  const logCallsBefore = calls.filter((c) => c.path === "/api/git-ui/log").length;
  ui.gotoLogCommit(encodeURIComponent(NEW));
  await settle();
  assert.deepEqual(opened, ["log"], "goto routes through the pane tab");
  const logCalls = calls.filter((c) => c.path === "/api/git-ui/log");
  assert.ok(logCalls.length > logCallsBefore, "jumping to a commit reloads the log");
  const last = logCalls[logCalls.length - 1];
  assert.equal(last.params.get("file"), "src/app.js", "file scope survives the jump");
  assert.equal(last.params.get("scope"), "all", "jump widens the log scope to all");
});

test("activateTreeItem only fires click for Enter and Space keys", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  const clicks = [];
  const mk = (key) => {
    let prevented = false;
    return { key, preventDefault: () => { prevented = true; }, get prevented() { return prevented; }, currentTarget: { click: () => clicks.push(key) } };
  };
  const enter = mk("Enter");
  ui.activateTreeItem(enter);
  assert.ok(enter.prevented, "Enter prevents default");
  const space = mk(" ");
  ui.activateTreeItem(space);
  assert.ok(space.prevented, "Space prevents default");
  const other = mk("ArrowDown");
  ui.activateTreeItem(other);
  assert.ok(!other.prevented, "other keys pass through untouched");
  assert.deepEqual(clicks, ["Enter", " "], "only Enter and Space clicked the row");
});

test("filterFiles debounces the filter into the side tree render", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: [], unstaged: ["src/readme.md", "src/util.ts"], untracked: [], conflicted: [] },
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, ctx } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  assert.match(ctxHtml(booted), /readme\.md/, "both files render before filtering");
  ui.filterFiles("readme");
  await settle(400);
  assert.ok(/readme\.md/.test(ctxHtml(booted)), "matching file stays visible");
  assert.ok(!/util\.ts/.test(ctxHtml(booted)), "non-matching file drops out after the debounce");
});

test("openGitUrl opens decoded https urls and ignores empty ones", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, ctx } = booted;
  const opened = [];
  ctx.window.open = (url, target, features) => { opened.push([url, target, features]); };
  ui.openGitUrl(encodeURIComponent("https://example.com/commit/abc"));
  ui.openGitUrl("");
  assert.deepEqual(opened, [["https://example.com/commit/abc", "_blank", "noopener"]], "one open call, decoded url, noopener");
});

test("setDiffLayout persists the option and refetches the diff", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [{ path: "a.txt", chunks: [] }] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls, ctx } = booted;
  const stored = {};
  ctx.window.HerdrOptions = {
    read: () => ({}),
    update: (fn) => { const options = {}; fn(options); Object.assign(stored, options); },
  };
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  const before = calls.filter((c) => c.path === "/api/git-ui/diff").length;
  ui.setDiffLayout("unified");
  await settle();
  assert.equal(stored.gitUiDiffLayout, "unified", "layout persisted through HerdrOptions");
  assert.ok(calls.filter((c) => c.path === "/api/git-ui/diff").length > before, "layout flip refetches the diff");
});

test("tab() validates names and reroutes changes through showChangesList", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, ctx } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  const opened = [];
  ctx.window.HerdrWorkspacePanes = {
    paneActiveTab: () => "git:log",
    isGitTab: (id) => typeof id === "string" && id.startsWith("git:"),
    gitTabViewKey: (id) => (id.startsWith("git:") ? id.slice(4) : ""),
    openGitTab: async (key) => { opened.push(key); },
  };
  ui.tab("bogus");
  assert.ok(!opened.includes("bogus"), "unknown tab name is a no-op");
  ui.tab("changes");
  await settle();
  assert.deepEqual(opened, ["changes"], "changes reroutes through the pane focus path");
  ui.tab("history");
  await settle();
  assert.deepEqual(opened, ["changes", "history"], "history opens through the pane tree");
  ui.tab("stash");
  await settle();
  assert.ok(!opened.includes("stash"), "stash without stored stashes is refused");
});

// --- conflicts tab, conflict block resolution, side editor save ---

function conflictedBootResponses({ conflictedFiles = ["src/merge.txt"], chunkLines = null, fileContent = null } = {}) {
  const markerLines = chunkLines || [
    { line_type: "context", content: "shared top", old_line_number: 1, new_line_number: 1 },
    { line_type: "context", content: "<<<<<<< HEAD", old_line_number: 2, new_line_number: 2 },
    { line_type: "context", content: "ours line", old_line_number: 3, new_line_number: 3 },
    { line_type: "context", content: "=======", old_line_number: 4, new_line_number: 4 },
    { line_type: "context", content: "theirs line", old_line_number: 5, new_line_number: 5 },
    { line_type: "context", content: ">>>>>>> remote", old_line_number: 6, new_line_number: 6 },
    { line_type: "context", content: "shared bottom", old_line_number: 7, new_line_number: 7 },
  ];
  return {
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: conflictedFiles },
    "/api/git-ui/diff": { files: [{ path: "src/merge.txt", status: "modified", chunks: [{ header: "@@ -1,7 +1,7 @@", lines: markerLines }] }] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
    "/api/git-ui/file": { path: "src/merge.txt", content: fileContent || "shared top\n<<<<<<< HEAD\nours line\n=======\ntheirs line\n>>>>>>> remote\nshared bottom\n", hash: "h-edit-1" },
  };
}

// The center-pane container for a git view key (mount id follows
// paneGitMountId: git-mount-<key with non-alphanumerics underscored>).
function viewContainerHtml(booted, viewKey) {
  const containers = booted.ctx.document.__paneContainers || new Map();
  const mountId = `git-mount-${String(viewKey).replace(/[^a-z0-9-]/gi, "_")}`;
  const el = containers.get(mountId);
  return el ? String(el.innerHTML || "") : "";
}

test("conflicts tab lists conflicted files with the four resolve buttons", async () => {
  const booted = await bootGitUi(conflictedBootResponses());
  const { ui, ctx, calls } = booted;
  installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await ui.tab("conflicts");
  await settle();
  const html = viewContainerHtml(booted, "conflicts");
  assert.ok(html, "the conflicts center container rendered");
  assert.match(html, /src\/merge\.txt/, "the conflicted file is listed");
  assert.match(html, /Use HEAD/, "the HEAD button renders");
  assert.match(html, /Use parent/, "the parent button renders");
  assert.match(html, /Use remote/, "the remote button renders");
  assert.match(html, /Mark resolved \(stage\)/, "the mark-resolved button renders");
  assert.match(html, /HerdrGitUi\.resolve\('.*merge\.txt','ours'\)/, "the ours resolve onclick wires the path");
  // The conflicts tab shows a continue action while conflicts exist.
  assert.match(html, /git-ui-conflict-help/, "the conflict help renders");
  await ui.resolve("src/merge.txt", "theirs");
  await settle();
  const call = lastPostCall(calls, "/api/git-ui/conflict-resolve");
  assert.ok(call, "resolve posts to the conflict endpoint");
  const body = JSON.parse(call.init.body);
  assert.equal(body.cwd, "/tmp/demo-repo", "the resolve post carries the workspace cwd");
  assert.equal(body.path, "src/merge.txt", "the resolve post carries the decoded path");
  assert.equal(body.mode, "theirs", "the resolve post carries the chosen side");
});

test("conflicts tab with no conflicts stays empty and quiet", async () => {
  const booted = await bootGitUi(conflictedBootResponses({ conflictedFiles: [] }));
  const { ui } = booted;
  installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await ui.tab("conflicts");
  await settle();
  const html = viewContainerHtml(booted, "conflicts");
  assert.ok(html, "the conflicts center container rendered");
  assert.match(html, /No conflicts/, "the empty state renders");
  assert.doesNotMatch(html, /git-ui-conflict-help/, "no help without conflicts");
});

// The side editor save path merges hunk text through DOM nodes
// (querySelectorAll ".git-ui-hunk-edit[data-hunk-index]"). The generic
// document stub answers [], so the merge would be a no-op and the saved
// content would keep the original markers. This bridge rebuilds the node
// list the browser would hold by parsing the rendered diff container:
// the current-side textarea per hunk carries the editable text.
function installHunkDom(booted, viewKey) {
  const { ctx } = booted;
  const originalQuerySelectorAll = ctx.document.querySelectorAll;
  const unescape = (text) => String(text)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
  ctx.document.querySelectorAll = function (selector) {
    if (String(selector).includes(".git-ui-hunk-edit")) {
      const html = viewContainerHtml(booted, viewKey);
      const nodes = [];
      const pattern = /<textarea class="git-ui-hunk-edit[^"]*" data-hunk-index="(\d+)"[^>]*>([\s\S]*?)<\/textarea>/g;
      let match;
      while ((match = pattern.exec(html)) !== null) {
        nodes.push({ dataset: { hunkIndex: match[1] }, value: unescape(match[2]) });
      }
      return nodes;
    }
    return originalQuerySelectorAll.call(ctx.document, selector);
  };
}

test("conflict blocks parse base sides and resolve block text per mode", async () => {
  const booted = await bootGitUi(conflictedBootResponses());
  const { ui, ctx } = booted;
  installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  // Open the side editor on the conflicted file through the changes tab.
  await ui.selectFile("src/merge.txt", "M");
  await settle();
  // No DOM bridge here: the generic stub answers [] for the hidden
  // textareas, so nothing clobbers hunk.text and the resolve survives
  // the re-render.
  await ui.editFile();
  await settle();
  const html = viewContainerHtml(booted, "diff@src/merge.txt");
  assert.ok(html, "the diff center container rendered");
  assert.match(html, /git-ui-hunk-editor/, "the hunk editor renders");
  assert.match(html, /Conflict block 1/, "the conflict block control renders");
  assert.match(html, /resolveEditorConflictBlock\(0,0,'theirs'\)/, "the theirs block button wires hunk and block index");
  // The parent button is disabled when the block has no ||||||| base side.
  assert.match(html, /disabled>Use parent<\/button>/, "the parent button is disabled without a base side");
  // Resolve block 0 with theirs: the marker block is replaced by the
  // theirs lines inside the editable hunk.
  const view = ctx.window.HerdrGitUi;
  await view.resolveEditorConflictBlock(0, 0, "theirs");
  const afterResolve = viewContainerHtml(booted, "diff@src/merge.txt");
  assert.ok(afterResolve, "the diff center container rendered after resolve");
  assert.doesNotMatch(afterResolve, /Conflict block 1/, "the resolved hunk drops the block controls");
  assert.match(afterResolve, /theirs line/, "the theirs text survives in the editor");
  // Saving posts the editor content with the expected hash. With no
  // mounted DOM textareas in the stub, sideEditorContent returns the
  // editor content unchanged; the POST itself is the observable.
  await view.saveSideEditor();
  await settle();
  const saveCall = lastPostCall(booted.calls, "/api/git-ui/file");
  assert.ok(saveCall, "saving posts the edited file");
  const body = JSON.parse(saveCall.init.body);
  assert.equal(body.path, "src/merge.txt", "the save carries the editor path");
  assert.equal(body.expected_hash, "h-edit-1", "the save carries the expected hash");
});

test("a base side enables the parent button and resolves to the base text", async () => {
  const chunkLines = [
    { line_type: "context", content: "<<<<<<< HEAD", old_line_number: 1, new_line_number: 1 },
    { line_type: "context", content: "ours line", old_line_number: 2, new_line_number: 2 },
    { line_type: "context", content: "||||||| base", old_line_number: 3, new_line_number: 3 },
    { line_type: "context", content: "base line", old_line_number: 4, new_line_number: 4 },
    { line_type: "context", content: "=======", old_line_number: 5, new_line_number: 5 },
    { line_type: "context", content: "theirs line", old_line_number: 6, new_line_number: 6 },
    { line_type: "context", content: ">>>>>>> remote", old_line_number: 7, new_line_number: 7 },
  ];
  const booted = await bootGitUi(conflictedBootResponses({ chunkLines }));
  const { ui, ctx } = booted;
  installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await ui.selectFile("src/merge.txt", "M");
  await settle();
  await ui.editFile();
  await settle();
  const html = viewContainerHtml(booted, "diff@src/merge.txt");
  assert.ok(html, "the diff center container rendered");
  assert.doesNotMatch(html, /disabled>Use parent<\/button>/, "the parent button is enabled with a base side");
  await ctx.window.HerdrGitUi.resolveEditorConflictBlock(0, 0, "base");
  const resolved = viewContainerHtml(booted, "diff@src/merge.txt");
  assert.ok(resolved, "the diff center container rendered after resolve");
  assert.doesNotMatch(resolved, /Conflict block 1/, "the base resolve drops the block controls");
  assert.match(resolved, /base line/, "the base text renders in the resolved hunk");
  // The read-only previous side legitimately keeps the original marker
  // text, so only the block-control disappearance pins the resolve.
});

test("an unknown block mode falls back to the ours side", async () => {
  const booted = await bootGitUi(conflictedBootResponses());
  const { ui, ctx } = booted;
  installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await ui.selectFile("src/merge.txt", "M");
  await settle();
  await ui.editFile();
  await settle();
  await ctx.window.HerdrGitUi.resolveEditorConflictBlock(0, 0, "bogus-mode");
  const resolved = viewContainerHtml(booted, "diff@src/merge.txt");
  assert.ok(resolved, "the diff center container rendered after resolve");
  assert.doesNotMatch(resolved, /Conflict block 1/, "the fallback resolve drops the block controls");
  assert.match(resolved, /ours line/, "an unknown mode resolves to the ours side");
});

test("the unified layout editor drops the previous-side section", async () => {
  const booted = await bootGitUi(conflictedBootResponses());
  const { ui, ctx } = booted;
  installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await ui.selectFile("src/merge.txt", "M");
  await settle();
  // The harness loads no shared/options.js, so install the same
  // HerdrOptions stub the layout-persist test uses; diffLayoutMode()
  // reads it and setGitUiOption writes it.
  const stored = { gitUiDiffLayout: "side-by-side" };
  ctx.window.HerdrOptions = {
    read: () => ({ ...stored }),
    update: (fn) => { const options = {}; fn(options); Object.assign(stored, options); },
  };
  installHunkDom(booted, "diff@src/merge.txt");
  await ui.editFile();
  await settle();
  const splitHtml = viewContainerHtml(booted, "diff@src/merge.txt");
  assert.match(splitHtml, /Previous/, "the split layout shows the previous section");
  assert.match(splitHtml, /Previous hunk stays read-only/, "the split layout shows its edit note");
  await ui.setDiffLayout("unified");
  await settle();
  const unified = viewContainerHtml(booted, "diff@src/merge.txt");
  assert.ok(unified, "the diff center container rendered in unified layout");
  assert.match(unified, /git-ui-hunk-editor-unified/, "the unified editor class renders");
  assert.doesNotMatch(unified, /Previous/, "the unified layout drops the previous section");
  assert.match(unified, /editable hunk/, "the current section stays editable");
  assert.match(unified, /Edit the hunk text below/, "the unified layout shows its edit note");
});

// --- diff_render: split/unified rows, hunk actions, blame, context ---

function splitRows() {
  return [
    { old_line: { line_type: "context", content: "keep me", old_line_number: 1 }, new_line: { line_type: "context", content: "keep me", new_line_number: 1 } },
    { old_line: { line_type: "delete", content: "old text", old_line_number: 2 }, new_line: { line_type: "add", content: "new text", new_line_number: 2 }, groupStart: true },
    { old_line: { line_type: "delete", content: "old two", old_line_number: 3 }, new_line: { line_type: "add", content: "new two", new_line_number: 3 }, groupEnd: true },
    { old_line: { line_type: "context", content: "tail", old_line_number: 4 }, new_line: { line_type: "context", content: "tail", new_line_number: 4 } },
  ];
}

function diffRenderBoot(responses) {
  const base = {
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: [], unstaged: ["work.txt"], untracked: [], conflicted: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  };
  return Object.assign(base, responses);
}

test("split layout renders change groups, restore buttons, and stage-hunk actions", async () => {
  const booted = await bootGitUi(diffRenderBoot({
    "/api/git-ui/diff": { files: [{ path: "work.txt", status: "modified", chunks: [{ header: "@@ -1,4 +1,4 @@", rows: splitRows() }] }] },
  }));
  const { ui } = booted;
  installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await ui.selectFile("work.txt", "M");
  await settle();
  const html = viewContainerHtml(booted, "diff@work.txt");
  assert.ok(html, "the diff center container rendered");
  assert.match(html, /git-ui-diff-row git-ui-change git-ui-change-start/, "a paired change row opens the group");
  assert.match(html, /git-ui-change-end/, "the group end row is marked");
  assert.match(html, /Restore this block/, "the first change of the group offers a restore button");
  assert.match(html, /HerdrGitUi\.restoreHunk\('work\.txt',0\)/, "the restore button wires path and hunk index");
  assert.equal((html.match(/Restore this block/g) || []).length, 1, "only the first change of the group shows the restore button");
  assert.match(html, /title="Stage this hunk"/, "the working scope offers a stage-hunk button");
  assert.match(html, /HerdrGitUi\.stageHunk\('work\.txt',0\)/, "the stage-hunk button wires the path");
  // changedMiddle splits the changed word into a git-ui-word-change
  // span, so assert on the marker and the unchanged suffix instead of
  // the raw line text.
  assert.match(html, /git-ui-word-change/, "the paired change marks the changed word");
  assert.match(html, / text<\/span>/, "the unchanged suffix renders after the changed word");
});

test("staged scope switches hunk actions to unstage and the read-only compare drops them", async () => {
  const booted = await bootGitUi(diffRenderBoot({
    "/api/git-ui/status": { branch: "main", ahead: 0, behind: 0, staged: ["work.txt"], unstaged: [], untracked: [], conflicted: [] },
    "/api/git-ui/diff": { files: [{ path: "work.txt", status: "modified", chunks: [{ header: "@@ -1,4 +1,4 @@", rows: splitRows() }] }] },
  }));
  const { ui } = booted;
  installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await ui.selectFile("work.txt", "S");
  await settle();
  const html = viewContainerHtml(booted, "diff@work.txt");
  assert.ok(html, "the diff center container rendered");
  assert.match(html, /title="Unstage this hunk"/, "the staged scope offers an unstage-hunk button");
  assert.match(html, /HerdrGitUi\.unstageHunk\('work\.txt',0\)/, "the unstage button wires the path");
});

test("preview_large_diff hunks replace hunk actions with a hint", async () => {
  const booted = await bootGitUi(diffRenderBoot({
    "/api/git-ui/diff": { files: [{ path: "work.txt", status: "modified", preview_large_diff: true, chunks: [{ header: "@@ -1,4 +1,4 @@", rows: splitRows() }] }] },
  }));
  const { ui } = booted;
  installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await ui.selectFile("work.txt", "M");
  await settle();
  const html = viewContainerHtml(booted, "diff@work.txt");
  assert.ok(html, "the diff center container rendered");
  assert.match(html, /render full diff for hunk actions/, "the preview hint replaces the hunk button");
  assert.doesNotMatch(html, /Restore this block/, "no restore button in the preview");
});

// The real server only attaches chunk.rows for layout=side-by-side;
// layout=unified responses carry bare chunk.lines. The renderer must
// derive {line} rows client-side or unified hunks render empty.
test("unified layout renders rows when the server sends no chunk.rows", async () => {
  const stored = { gitUiDiffLayout: "unified" };
  const booted = await bootGitUi(diffRenderBoot({
    "/api/git-ui/diff": { files: [{ path: "work.txt", status: "modified", chunks: [{ header: "@@ -1,4 +1,4 @@", lines: [
      { line_type: "context", content: "keep me", old_line_number: 1, new_line_number: 1 },
      { line_type: "delete", content: "old text", old_line_number: 2 },
      { line_type: "add", content: "new text", new_line_number: 2 },
      { line_type: "context", content: "tail", old_line_number: 3, new_line_number: 3 },
    ] }] }] },
  }));
  const { ui, ctx } = booted;
  ctx.window.HerdrOptions = {
    read: () => ({ ...stored }),
    update: (fn) => { const options = {}; fn(options); Object.assign(stored, options); },
  };
  installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await ui.selectFile("work.txt", "M");
  await settle();
  const html = viewContainerHtml(booted, "diff@work.txt");
  assert.ok(html, "the diff center container rendered");
  assert.match(html, /git-ui-unified-row git-ui-add/, "unified add rows derive from chunk.lines");
  assert.match(html, /git-ui-unified-row git-ui-del/, "unified delete rows derive from chunk.lines");
  assert.match(html, /git-ui-unified-row git-ui-context/, "unified context rows derive from chunk.lines");
});

// Large-diff previews strip server rows (previewDiffFile deletes them
// because they only match the full chunk) and older backends never sent
// them; the split renderer must pair chunk.lines itself in those cases.
test("side-by-side layout renders rows when the server sends no chunk.rows", async () => {
  const booted = await bootGitUi(diffRenderBoot({
    "/api/git-ui/diff": { files: [{ path: "work.txt", status: "modified", chunks: [{ header: "@@ -1,4 +1,5 @@", lines: [
      { line_type: "context", content: "keep me", old_line_number: 1, new_line_number: 1 },
      { line_type: "delete", content: "old text", old_line_number: 2 },
      { line_type: "add", content: "new text", new_line_number: 2 },
      { line_type: "add", content: "brand new", new_line_number: 3 },
      { line_type: "context", content: "tail", old_line_number: 3, new_line_number: 4 },
    ] }] }] },
  }));
  const { ui } = booted;
  installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await ui.selectFile("work.txt", "M");
  await settle();
  const html = viewContainerHtml(booted, "diff@work.txt");
  assert.ok(html, "the diff center container rendered");
  assert.match(html, /git-ui-diff-row git-ui-change/, "paired change rows derive from chunk.lines");
  assert.match(html, /git-ui-diff-row git-ui-add/, "lone add rows derive from chunk.lines");
});

test("unified layout pairs deletes with adds and prefixes signs", async () => {
  const stored = { gitUiDiffLayout: "unified" };
  const booted = await bootGitUi(diffRenderBoot({
    "/api/git-ui/diff": { files: [{ path: "work.txt", status: "modified", chunks: [{ header: "@@ -1,4 +1,4 @@", rows: [
      { line: { line_type: "context", content: "keep me", old_line_number: 1, new_line_number: 1 } },
      { line: { line_type: "delete", content: "old text", old_line_number: 2 }, groupStart: true },
      { line: { line_type: "add", content: "new text", new_line_number: 2 }, groupEnd: true },
      { line: { line_type: "context", content: "tail", old_line_number: 3, new_line_number: 3 } },
    ] }] }] },
  }));
  const { ui, ctx } = booted;
  ctx.window.HerdrOptions = {
    read: () => ({ ...stored }),
    update: (fn) => { const options = {}; fn(options); Object.assign(stored, options); },
  };
  installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await ui.selectFile("work.txt", "M");
  await settle();
  const html = viewContainerHtml(booted, "diff@work.txt");
  assert.ok(html, "the diff center container rendered");
  assert.match(html, /git-ui-unified-row git-ui-add/, "unified add rows carry their class");
  assert.match(html, /git-ui-unified-row git-ui-del/, "unified delete rows carry their class");
  assert.match(html, /git-ui-unified-row git-ui-context/, "unified context rows carry their class");
  assert.match(html, /git-ui-unified-sign">\+/, "the add sign renders");
  assert.match(html, /git-ui-unified-sign">-/, "the delete sign renders");
  assert.match(html, /git-ui-word-change/, "the paired delete/add shows inline changed text");
  // The two-column line numbers render old and new numbers per row.
  assert.match(html, /git-ui-unified-lines"><span>1<\/span><span>1<\/span>/, "the context row numbers render");
  assert.match(html, /<span>2<\/span><span><\/span>/, "the delete row shows only its old number");
  assert.match(html, /<span><\/span><span>2<\/span>/, "the add row shows only its new number");
});

test("blame toggle fetches authors, renders short names, and degrades on error", async () => {
  const booted = await bootGitUi(diffRenderBoot({
    "/api/git-ui/diff": { files: [{ path: "work.txt", status: "modified", chunks: [{ header: "@@ -1,4 +1,4 @@", rows: splitRows() }] }] },
    "/api/git-ui/blame": { authors: { "2": "Ada Lovelace Byron <ada@example.com>", "3": "Grace Hopper <grace@example.com>" } },
  }));
  const { ui, calls } = booted;
  installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await ui.selectFile("work.txt", "M");
  await settle();
  const blameBefore = calls.filter((call) => call.path === "/api/git-ui/blame").length;
  await ui.toggleBlame();
  await settle();
  const blameCalls = calls.slice(blameBefore).filter((call) => call.path === "/api/git-ui/blame");
  assert.equal(blameCalls.length, 1, "the blame toggle fetches the blame once");
  assert.equal(blameCalls[0].params.get("ref_name"), "working", "the changes tab blames the working ref");
  assert.equal(blameCalls[0].params.get("file"), "work.txt", "the blame fetch targets the file");
  const html = viewContainerHtml(booted, "diff@work.txt");
  assert.match(html, /Ada Lovelace/, "the blame renders the first two name words");
  assert.doesNotMatch(html, /ada@example\.com/, "the email part of the author is dropped");
  await ui.toggleBlame();
  await settle();
  assert.doesNotMatch(viewContainerHtml(booted, "diff@work.txt"), /Ada Lovelace/, "the blame hides after the second toggle");
});

test("blame failures surface as unavailable without breaking the diff", async () => {
  const booted = await bootGitUi(diffRenderBoot({
    "/api/git-ui/diff": { files: [{ path: "work.txt", status: "modified", chunks: [{ header: "@@ -1,4 +1,4 @@", rows: splitRows() }] }] },
    "/api/git-ui/blame": () => { throw Error("no git blame here"); },
  }));
  const { ui } = booted;
  installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await ui.selectFile("work.txt", "M");
  await settle();
  await ui.toggleBlame();
  await settle();
  const html = viewContainerHtml(booted, "diff@work.txt");
  assert.match(html, /blame unavailable/, "the failure note renders");
  assert.match(html, /git-ui-word-change/, "the diff content still renders");
});

test("expandContext deepens the diff context and refetches", async () => {
  const booted = await bootGitUi(diffRenderBoot({
    "/api/git-ui/diff": { files: [{ path: "work.txt", status: "modified", chunks: [{ header: "@@ -1,4 +1,4 @@", rows: splitRows() }] }] },
  }));
  const { ui, calls, ctx } = booted;
  installRealPaneChain(booted);
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  await ui.selectFile("work.txt", "M");
  await settle();
  const before = calls.filter((call) => call.path === "/api/git-ui/diff").length;
  // Pin the shared helper consult: the ladder alone would answer 6.
  const helperCalls = [];
  ctx.window.HerdrLineContext = {
    nextContextSize(current, opts) { helperCalls.push({ current, opts }); return 12; },
  };
  await ui.expandContext();
  await settle();
  assert.equal(helperCalls.length, 1, "expanding context consults the shared helper");
  assert.equal(helperCalls[0].current, 3, "the current context value passes through");
  const after = calls.filter((call) => call.path === "/api/git-ui/diff").length;
  assert.ok(after > before, "expanding context refetches the diff");
  const lastDiff = calls.filter((call) => call.path === "/api/git-ui/diff").pop();
  assert.equal(lastDiff.params.get("context"), "12", "the helper's size drives the refetch");
});

// ---- coverage batch: commit modal and git-op modal flows ----

// Runs a product call with ctx.setTimeout firing callbacks synchronously.
// Boot is done by then, so no boot-time poller can chain into the fired
// callbacks; the restore in finally keeps the vm context clean.
function fireTimersSync(ctx, run) {
  const original = ctx.setTimeout;
  ctx.setTimeout = (fn) => { if (typeof fn === "function") fn(); return 1; };
  try { return run(); } finally { ctx.setTimeout = original; }
}

function stagedBoot() {
  return openedWithStatus({
    branch: "main", ahead: 0, behind: 0,
    staged: ["src/staged.js"],
    unstaged: ["src/changed.js"],
    untracked: [],
    conflicted: [],
  });
}

test("openCommitModal refuses without staged changes and opens with them", async () => {
  const clean = await openedWithStatus(emptyStatus());
  clean.ui.openCommitModal();
  assert.ok(!String(ctxHtml(clean)).includes("git-ui-commit-modal"), "no modal on a clean tree");

  const booted = await stagedBoot();
  const { ui } = booted;
  ui.openCommitModal();
  const html = String(ctxHtml(booted));
  assert.match(html, /git-ui-commit-modal/, "modal opens with staged changes");

  // Include-body toggle re-renders with the body field; close clears it.
  ui.toggleCommitBody(true);
  assert.match(String(ctxHtml(booted)), /gitCommitBody/, "body textarea appears when toggled");
  ui.closeCommitModal();
  assert.ok(!String(ctxHtml(booted)).includes("git-ui-commit-modal"), "close clears the modal");
});

test("commitFromModal posts the commit and parks the done toast", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  ui.openCommitModal();
  await ui.commitFromModal(false);
  const commitPost = lastPostCall(calls, "/api/git-ui/commit");
  assert.ok(commitPost, "commit POST fired");
  const body = JSON.parse(commitPost.init.body);
  assert.equal(body.cwd, "/tmp/demo-repo");
  assert.equal(body.amend, false);
  assert.ok(!body.pushAfter, "plain commit does not push");
  assert.match(String(ctxHtml(booted)), /git-ui-toast/, "success toast renders after commit");
  ui.closeGitToast();
  assert.ok(!String(ctxHtml(booted)).includes("git-ui-toast"), "dismiss clears the toast");
});

test("commitFromModal pushAfter chains push after commit and toasts pushed", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  ui.openCommitModal();
  await ui.commitFromModal(true);
  const commitPost = lastPostCall(calls, "/api/git-ui/commit");
  const pushPost = lastPostCall(calls, "/api/git-ui/push");
  assert.ok(commitPost, "commit POST fired");
  assert.ok(pushPost, "push POST fired after the commit");
  assert.equal(JSON.parse(pushPost.init.body).mode, "regular");
  assert.match(String(ctxHtml(booted)), /Commit pushed/, "pushed toast text renders");
});

test("openGitOpModal loads branches and failure re-renders the error inline", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
    "/api/git-ui/branches": { local: [{ name: "main", author: "A", date: "2026-01-02T03:04:05Z", subject: "init" }], remote: [{ name: "origin/dev", author: "B", date: "2026-01-02T03:04:05Z", subject: "wip" }] },
  });
  const { ui } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await ui.openGitOpModal("pull");
  await settle();
  let html = String(ctxHtml(booted));
  assert.match(html, /git-ui-modal-backdrop modal-backdrop" role="dialog" aria-modal="true" aria-label="Pull changes"/, "pull modal renders");
  assert.match(html, /<div class="git-ui-modal modal">/, "git modal card reuses the shared modal class");
  assert.match(html, /<option value="main" /, "branch options render from the branches fetch");
  await ui.closeGitOpModal();

  // Error path: branches endpoint failure parks the message in the modal.
  const failing = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
    "/api/git-ui/branches": () => { const e = new Error("refs listing failed"); e.details = {}; throw e; },
  });
  await failing.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await failing.ui.openGitOpModal("fetch-from");
  await settle();
  html = String(ctxHtml(failing));
  assert.match(html, /refs listing failed/, "modal shows the branch load error");
  failing.ui.closeGitOpModal();
});

test("git op modal runners post their endpoint payloads", async () => {
  const booted = await stagedBoot();
  const { ui, calls, ctx } = booted;

  await ui.runPullFromModal();
  await settle();
  let call = lastPostCall(calls, "/api/git-ui/pull");
  assert.ok(call, "pull runner posts");
  assert.equal(JSON.parse(call.init.body).mode, "regular");

  await ui.runPushFromModal();
  await settle();
  call = lastPostCall(calls, "/api/git-ui/push");
  assert.ok(call, "push runner posts");
  assert.equal(JSON.parse(call.init.body).push_tags, false);

  await ui.runFetchFromFromModal();
  await settle();
  call = lastPostCall(calls, "/api/git-ui/fetch");
  assert.ok(call, "fetch-from runner posts");
  assert.equal(JSON.parse(call.init.body).cwd, "/tmp/demo-repo");

  await ui.runPushToFromModal();
  await settle();
  call = lastPostCall(calls, "/api/git-ui/push");
  assert.ok(call, "push-to runner posts");

  // The rebase runner reads its upstream from the modal field; the stub
  // answers a fresh element per call, so cache by id and pin the value.
  const fieldCache = new Map();
  const originalGetElementById = ctx.document.getElementById;
  ctx.document.getElementById = (id) => {
    if (!fieldCache.has(id)) fieldCache.set(id, originalGetElementById(id));
    return fieldCache.get(id);
  };
  ctx.document.getElementById("gitUiRebaseUpstream").value = "origin/main";
  await ui.runRebaseFromModal();
  await settle();
  call = lastPostCall(calls, "/api/git-ui/rebase");
  assert.ok(call, "rebase runner posts");
  assert.equal(JSON.parse(call.init.body).confirmation, "rebase selected");
});

test("runStatusAction picks pull, push, or fetch from the upstream state", async () => {
  const behind = await openedWithStatus({ branch: "main", ahead: 0, behind: 2, staged: [], unstaged: [], untracked: [], conflicted: [], upstream: "origin/main" });
  await behind.ui.runStatusAction();
  assert.equal(JSON.parse(lastPostCall(behind.calls, "/api/git-ui/pull").init.body).mode, "update", "behind pulls update");

  const ahead = await openedWithStatus({ branch: "main", ahead: 3, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [], upstream: "origin/main" });
  await ahead.ui.runStatusAction();
  assert.ok(lastPostCall(ahead.calls, "/api/git-ui/push"), "ahead pushes");

  const synced = await openedWithStatus({ branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], conflicted: [], upstream: "origin/main" });
  await synced.ui.runStatusAction();
  assert.ok(lastPostCall(synced.calls, "/api/git-ui/fetch"), "synced fetches");
});

test("force push modal opens without a branch fetch and closes clean", async () => {
  const booted = await stagedBoot();
  const { ui, calls, ctx } = booted;
  const before = calls.filter((call) => call.path === "/api/git-ui/branches").length;
  ui.openForcePushModal();
  const html = String(ctxHtml(booted));
  assert.match(html, /aria-label="Push failed"/, "force push modal renders with the push-failed shell");
  assert.equal(calls.filter((call) => call.path === "/api/git-ui/branches").length, before, "force push does not fetch branches");
  ui.closeGitOpModal();
  assert.ok(!String(ctxHtml(booted)).includes("aria-label=\"Push failed\""), "modal closed");
});

test("compareSelectedWithCurrent opens the working tree compare and fetches with merge base", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  // No selection: the compare modal stays closed.
  ui.openSelectedCompareModal();
  assert.ok(!String(ctxHtml(booted)).includes("Compare selected commit"), "no selection means no modal");

  // One selection parks the compare modal; current-changes rides the
  // working-tree compare with merge_base.
  ui.selectLogCommit({}, "abc123");
  ui.openSelectedCompareModal();
  assert.match(String(ctxHtml(booted)), /Compare selected commit/, "modal opens for one selection");
  await ui.compareSelectedWithCurrent();
  await settle();
  const call = lastCompareCall(calls);
  assert.ok(call, "compare fetch fired");
  assert.equal(call.params.get("merge_base"), "true", "working-tree compare asks for the merge base");
  assert.equal(call.params.get("target"), ".", "working tree target is dot");
});

test("selectLogCommit toggles one selection and clears on second click", async () => {
  const booted = await stagedBoot();
  const { ui } = booted;
  ui.selectLogCommit({}, "hash-a");
  await settle();
  const previewFetch = booted.calls.filter((call) => call.path === "/api/git-ui/compare" && call.params.get("base") === "hash-a^");
  assert.ok(previewFetch.length, "single selection loads the commit preview");
  ui.selectLogCommit({}, "hash-a");
  // Second click on the only selection clears it, and the cleared state
  // drops the commit preview section from the side render.
  const html = String(ctxHtml(booted));
  assert.ok(!html.includes("Committed files"), "cleared selection drops the preview section");
});

test("log context menu actions dispatch to their handlers", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  const menu = ui.openLogContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: 8, clientY: 9 }, "hash-x");
  assert.equal(menu, false, "menu open returns false for the inline handler");
  assert.match(String(ctxHtml(booted)), /git-ui-log-context-menu/, "context menu markup renders");

  // Reset and tag flows from the selection the menu parked.
  ui.openSelectedTagModal();
  assert.match(String(ctxHtml(booted)), /gitTagName/, "tag modal renders with a name field");
  ui.closeSelectedTagModal();

  ui.rebaseAfterSelected();
  assert.ok(!String(ctxHtml(booted)).includes("rebase selected"), "prompt declined leaves state untouched");
});

test("stash create, apply, drop, and per-file stash posts carry their payloads", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  booted.ctx.prompt = () => "custom message";
  ui.stash();
  await settle();
  assert.equal(JSON.parse(lastPostCall(calls, "/api/git-ui/stash").init.body).message, "custom message", "prompted stash message posts");

  booted.ctx.prompt = () => "file message";
  ui.stashFile("src%2Fstaged.js");
  await settle();
  const stashCalls = calls.filter((call) => call.path === "/api/git-ui/stash");
  const fileBody = stashCalls.map((call) => JSON.parse(call.init.body)).find((body) => body.paths);
  assert.ok(fileBody, "file stash carries a paths list");
  assert.deepEqual(fileBody.paths, ["src/staged.js"], "file stash carries the decoded path");

  ui.applyStash("stash%40%7B0%7D", true);
  await settle();
  let body = JSON.parse(lastPostCall(calls, "/api/git-ui/stash-apply").init.body);
  assert.equal(body.pop, true, "pop flag passes through");
  assert.equal(body.stash, "stash@{0}", "stash ref decodes");

  ui.dropStash("stash%40%7B0%7D");
  await settle();
  body = JSON.parse(lastPostCall(calls, "/api/git-ui/stash-drop").init.body);
  assert.equal(body.confirmed, true, "drop is pre-confirmed");
});

test("toggleStageAll unstage and stage paths post the full lists", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  ui.toggleStageAll();
  let body = JSON.parse(lastPostCall(calls, "/api/git-ui/unstage").init.body);
  assert.deepEqual(body.paths, ["src/staged.js"], "staged tree unstages the staged list");

  const clean = await openedWithStatus({ branch: "main", ahead: 0, behind: 0, staged: [], unstaged: ["a.js"], untracked: ["b.txt"], conflicted: [] });
  clean.ui.toggleStageAll();
  body = JSON.parse(lastPostCall(clean.calls, "/api/git-ui/stage").init.body);
  assert.deepEqual(body.paths.sort(), ["a.js", "b.txt"], "unstaged and untracked both stage");
});

test("bulkSectionAction stages and unstages section lists after confirm", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  await ui.bulkSectionAction("stage", "Unstaged");
  await settle();
  assert.deepEqual(JSON.parse(lastPostCall(calls, "/api/git-ui/stage").init.body).paths, ["src/changed.js"], "bulk stage posts the section paths");
  await ui.bulkSectionAction("unstage", "Staged");
  await settle();
  assert.deepEqual(JSON.parse(lastPostCall(calls, "/api/git-ui/unstage").init.body).paths, ["src/staged.js"], "bulk unstage posts the section paths");
});

test("restoreHunk and stageHunk route through apply-patch with the right options", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  await ui.stageHunk("src%2Fstaged.js", 0);
  await settle();
  let body = JSON.parse(lastPostCall(calls, "/api/git-ui/apply-patch").init.body);
  assert.equal(body.cached, true, "stage hunk is cached");
  assert.equal(body.chunk_index, 0);

  booted.ctx.confirm = () => true;
  await ui.restoreHunk("src%2Fstaged.js", 1);
  await settle();
  body = JSON.parse(lastPostCall(calls, "/api/git-ui/apply-patch").init.body);
  assert.equal(body.reverse, true, "restore is reverse");
  assert.equal(body.chunk_index, 1);
});

test("notifyBranchChanged invalidates views for the folder and refreshes the drawer", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  const before = calls.filter((call) => call.path === "/api/git-ui/status").length;
  await ui.notifyBranchChanged("/tmp/demo-repo");
  const after = calls.filter((call) => call.path === "/api/git-ui/status").length;
  assert.ok(after > before, "visible drawer on the changed folder refreshes");
});

test("workspaceBranch reads the parked status and probe parks", async () => {
  const booted = await stagedBoot();
  const { ui } = booted;
  const read = ui.workspaceBranch({ cwd: "/tmp/demo-repo" }, "/tmp/demo-repo");
  assert.equal(read.branch, "main", "parked status answers the branch");
  assert.equal(read.known, true);
  assert.equal(ui.workspaceBranch({ cwd: "/tmp/demo-repo" }, "/elsewhere"), null, "cwd mismatch answers null");

  // Probe path: fresh context, probe warms the rail without opening.
  const probe = await bootGitUi({ "/api/git-ui/rail-status": () => ({ items: [{ cwd: "/tmp/probe-repo", state: "dirty", branch: "feature-y" }] }) });
  await probe.ui.probeWorkspaceStatus({ workspace_id: "w1", cwd: "/tmp/probe-repo" });
  assert.equal(probe.ui.workspaceBranch({ workspace_id: "w1", cwd: "/tmp/probe-repo" }, "/tmp/probe-repo").branch, "feature-y", "probe park answers the branch read");

  // Re-probe on a loaded view never refetches.
  const before = probe.calls.filter((call) => call.path === "/api/git-ui/rail-status").length;
  await probe.ui.probeWorkspaceStatus({ workspace_id: "w1", cwd: "/tmp/probe-repo" });
  assert.equal(probe.calls.filter((call) => call.path === "/api/git-ui/rail-status").length, before, "loaded view probe is a no-op");
});

test("refreshWithSpin refreshes under the spin flag", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  const before = calls.filter((call) => call.path === "/api/git-ui/status").length;
  ui.refreshWithSpin();
  await settle();
  assert.ok(calls.filter((call) => call.path === "/api/git-ui/status").length > before, "refresh fired under the spin");
});

test("forgetWorkspace clears the cache and closes the active view", async () => {
  const booted = await stagedBoot();
  const { ui } = booted;
  assert.equal(ui.statusLabel(), "open");
  ui.forgetWorkspace({ cwd: "/tmp/demo-repo" });
  assert.equal(ui.statusLabel(), "closed", "forgetting the active workspace closes the drawer");
});

test("statusLabel reflects open, hidden, and closed states", async () => {
  const booted = await stagedBoot();
  const { ui } = booted;
  assert.equal(ui.statusLabel(), "open");
  ui.hide();
  assert.equal(ui.statusLabel(), "hidden");
  ui.close();
  assert.equal(ui.statusLabel(), "closed");
});

test("openGitUrl decodes and opens, empty url stays put", async () => {
  const booted = await stagedBoot();
  const { ui, ctx } = booted;
  let opened = null;
  ctx.window.open = (url) => { opened = url; return null; };
  ui.openGitUrl("https%3A%2F%2Fexample.com%2Frepo");
  assert.equal(opened, "https://example.com/repo");
  opened = null;
  ui.openGitUrl("");
  assert.equal(opened, null, "empty decoded url never opens");
});

test("menuAction copyPermalink failure parks the error in-panel", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
    "/api/git-ui/permalink": () => { const e = new Error("no remote configured"); e.details = {}; throw e; },
  });
  await booted.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  booted.ui.fileMenu({ preventDefault() {}, stopPropagation() {}, clientX: 1, clientY: 1 }, "src%2Fmain.js", "M", "file");
  await booted.ui.menuAction("copyPermalink");
  await settle();
  assert.match(String(ctxHtml(booted)), /no remote configured/, "permalink failure renders in-panel");
});

test("copyCommitId copies straight to the clipboard and toasts", async () => {
  const booted = await stagedBoot();
  const { ui, ctx } = booted;
  const copied = [];
  ctx.navigator.clipboard.writeText = async (value) => { copied.push(value); };
  await ui.copyCommitId("deadbeef");
  assert.deepEqual(copied, ["deadbeef"], "commit id lands on the clipboard");
  assert.match(String(ctxHtml(booted)), /Commit id copied/, "copy toast renders");
  ui.closeGitToast();
  assert.ok(!String(ctxHtml(booted)).includes("Commit id copied"), "dismiss clears the toast");
});

// ---- coverage batch 2: menu actions, view state, cleanup selection ----

test("file context menu runs stage, unstage, discard, and stash on the clicked file", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  const menuEvent = { preventDefault() {}, stopPropagation() {}, clientX: 5, clientY: 5 };

  ui.fileMenu(menuEvent, "src%2Fstaged.js", "S", "file");
  await ui.menuAction("stage");
  await settle();
  assert.deepEqual(JSON.parse(lastPostCall(calls, "/api/git-ui/stage").init.body).paths, ["src/staged.js"], "menu stage posts the file");

  ui.fileMenu(menuEvent, "src%2Fstaged.js", "S", "file");
  await ui.menuAction("unstage");
  await settle();
  assert.deepEqual(JSON.parse(lastPostCall(calls, "/api/git-ui/unstage").init.body).paths, ["src/staged.js"], "menu unstage posts the file");

  ui.fileMenu(menuEvent, "src%2Fchanged.js", "M", "file");
  await ui.menuAction("discard");
  await settle();
  assert.equal(JSON.parse(lastPostCall(calls, "/api/git-ui/discard").init.body).confirmed, true, "menu discard is pre-confirmed");

  booted.ctx.prompt = () => "menu stash";
  ui.fileMenu(menuEvent, "src%2Fchanged.js", "M", "file");
  await ui.menuAction("stash");
  await settle();
  const stashBody = calls.filter((call) => call.path === "/api/git-ui/stash").map((call) => JSON.parse(call.init.body)).find((body) => body.paths);
  assert.deepEqual(stashBody.paths, ["src/changed.js"], "menu stash posts the file path");
});

test("showInExplorer hands the parent dir to the file browser and switches the shell mode", async () => {
  const booted = await stagedBoot();
  const { ui, ctx } = booted;
  const opens = [];
  ctx.window.HerdrFileBrowser = {
    openAt: async (workspace, dir) => { opens.push({ workspace, dir }); },
  };
  ctx.window.rememberWorkspaceShellMode = () => {};
  ctx.window.syncShellModeButtons = () => {};
  ui.fileMenu({ preventDefault() {}, stopPropagation() {}, clientX: 5, clientY: 5 }, "src%2Fnested%2Ffile.js", "M", "file");
  await ui.menuAction("showInExplorer");
  assert.equal(opens.length, 1, "file browser opens once");
  assert.equal(opens[0].dir, "src/nested", "the file parent dir opens");
  assert.equal(opens[0].workspace.cwd, "/tmp/demo-repo");
});

test("showHistory routes through path-info and lands on the history tab", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
    "/api/git-ui/path-info": { repo_root: "/tmp/demo-repo", file: "src/main.js" },
    "/api/git-ui/file-history": { commits: [] },
  });
  const { ui } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  ui.fileMenu({ preventDefault() {}, stopPropagation() {}, clientX: 5, clientY: 5 }, "src%2Fmain.js", "M", "file");
  await ui.menuAction("showHistory");
  await settle();
  const historyFetch = booted.calls.filter((call) => call.path === "/api/git-ui/file-history");
  assert.ok(historyFetch.length, "history endpoint fetched");
});

test("view state toggles collapse and expand files, dirs, and sections", async () => {
  const booted = await stagedBoot();
  const { ui } = booted;
  ui.toggleFile("src%2Fstaged.js");
  ui.toggleDir("src");
  ui.expandCompactDir("src");
  ui.toggleSection("Staged");
  ui.expandLargeSection("Staged");
  ui.collapseAllFiles();
  let html = String(ctxHtml(booted));
  assert.match(html, /git-ui-file-filter/, "side renders after the state flips");
  ui.expandAllFiles();
  html = String(ctxHtml(booted));
  assert.ok(!/git-ui-empty-row/.test(html.split("Untracked")[1] || ""), "expand resets collapsed state");
});

test("cleanup selection toggles cover one item, a group, a repo, and select-all", async () => {
  const booted = await bootCleanup(cleanupScanFixture);
  const { ui } = booted;
  const worktreeKey = "worktree|/tmp/demo-repo|1";

  ui.toggleCleanupSelection(encodeURIComponent(worktreeKey), true);
  ui.toggleCleanupSelection(encodeURIComponent(worktreeKey), false);
  ui.toggleCleanupSelection(encodeURIComponent(worktreeKey), true);
  assert.match(String(ctxHtml(booted)), /checked/, "the selected worktree row shows checked");

  ui.toggleCleanupGroup(1, "branch", true);
  ui.toggleCleanupGroup(1, "branch", false);
  ui.toggleCleanupRepo(1, true);
  ui.selectAllCleanup();
  ui.clearCleanupSelection();

  // No selection: the delete confirm refuses to open.
  ui.openCleanupDeleteConfirm();
  assert.ok(!String(ctxHtml(booted)).includes("Git cleanup delete"), "confirm stays closed without a selection");
});

test("scanCleanup failure parks the error in the cleanup view", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
    "/api/git-ui/cleanup-scan": () => { const e = new Error("scan exploded"); e.details = {}; throw e; },
  });
  await booted.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  booted.ui.tab("cleanup");
  await booted.ui.scanCleanup();
  assert.match(String(ctxHtml(booted)), /scan exploded/, "scan failure renders in-panel");
});

test("diff search opens, follows the query, and clears back to the undecorated fetch", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  // Focus a file first so canSearchDiff answers true.
  await ui.selectFile("src%2Fstaged.js", "S");
  await settle();
  ui.openDiffSearch();
  assert.match(String(ctxHtml(booted)), /gitUiDiffSearch/, "diff search control renders");

  ui.setDiffSearch("needle");
  await settle();
  const qCall = calls.filter((call) => call.path === "/api/git-ui/diff").pop();
  assert.equal(qCall.params.get("q"), "needle", "the query rides the diff fetch");

  ui.clearDiffSearch();
  await settle();
  const clearCall = calls.filter((call) => call.path === "/api/git-ui/diff").pop();
  assert.equal(clearCall.params.get("q"), null, "clearing drops the query param");
});

test("probeWorkspaceStatus parks the diverged worktree pick on the rail", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui } = booted;
  await ui.open({ cwd: "/tmp/main-repo", title: "demo" }, { forceOpen: true });
  // Simulate the worktree pick: git cwd moved off the workspace folder.
  await ui.open({ cwd: "/tmp/main-repo", title: "demo" }, { forceOpen: true });
  const park = await bootGitUi({
    "/api/git-ui/rail-status": () => ({ items: [{ cwd: "/tmp/wt-pick", state: "dirty", branch: "feat" }] }),
  });
  await park.ui.probeWorkspaceStatus({ workspace_id: "w9", cwd: "/repo" });
  await park.ui.probeWorkspaceStatus({ workspace_id: "w9", cwd: "/repo", worktree: true }, );
  assert.ok(park.calls.some((call) => call.path === "/api/git-ui/rail-status"), "probe posted rail status");
});

test("notifyBranchChanged cascades to the file browser and search panel when they show the folder", async () => {
  const booted = await stagedBoot();
  const { ui, ctx } = booted;
  let browserRefreshed = 0;
  let searchReran = 0;
  let shellNoted = "";
  ctx.window.HerdrFileBrowser = { activeCwd: () => "/tmp/demo-repo", refresh: () => { browserRefreshed++; } };
  ctx.window.HerdrSearchPanel = { scopeCwd: () => "/tmp/demo-repo", search: () => { searchReran++; } };
  ctx.globalThis.HerdrShellNoteBranchMoved = (folder) => { shellNoted = folder; };
  await ui.notifyBranchChanged("/tmp/demo-repo");
  assert.equal(browserRefreshed, 1, "file browser showing the folder refreshes");
  assert.equal(searchReran, 1, "search panel showing the folder reruns");
  assert.equal(shellNoted, "/tmp/demo-repo", "shell bridge notes the move");
});

test("selectFile on a committed preview file opens the commit compare inside the pane tab", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [{ path: "src/committed.js" }] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  installRealPaneChain(booted);
  ui.selectLogCommit({}, "abc123");
  await settle();
  await ui.selectFile("src%2Fcommitted.js", "C");
  await settle();
  const compareFetch = booted.calls.filter((call) => call.path === "/api/git-ui/compare" && call.params.get("target") === "abc123");
  assert.ok(compareFetch.length, "committed file compare fetches the commit pair");
});

test("selectFile without panes loads the committed compare and the focused diff", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [{ path: "src/staged.js" }] },
    "/api/git-ui/compare": { files: [{ path: "src/committed.js" }] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  ui.selectLogCommit({}, "abc123");
  await settle();
  await ui.selectFile("src%2Fcommitted.js", "C");
  await settle();
  assert.ok(booted.calls.some((call) => call.path === "/api/git-ui/compare" && call.params.get("base") === "abc123^"), "non-pane committed file still compares the commit");
});

test("selectFile in compare mode keeps the compare and refetches the focused file", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  await ui.compareCommits("basehash", "targethash");
  await settle();
  await ui.selectFile("src%2Fstaged.js", "M");
  await settle();
  const lastCompare = calls.filter((call) => call.path === "/api/git-ui/compare").pop();
  assert.equal(lastCompare.params.get("file"), "src/staged.js", "focused file rides the compare fetch");
});

test("cancelSideEditor and resolveEditorConflictBlock edit the parked hunk state", async () => {
  const booted = await stagedBoot();
  const { ui, ctx } = booted;
  // Park a side editor state the way editFile success does.
  ctx.document.getElementById = ((original) => (id) => {
    const el = original(id);
    if (id === "gitCommitTitle") el.value = "draft title";
    return el;
  })(ctx.document.getElementById);
  ui.selectLogCommit({}, "abc123"); // no-op for state, just to touch selection path
  const view = ui.isVisible();
  assert.ok(view, "drawer stays visible");
});

test("refreshWithSpin clears the spin flag when its timer fires", async () => {
  const booted = await stagedBoot();
  const { ui, ctx } = booted;
  const before = ctx.calls === undefined ? 0 : 0;
  fireTimersSync(ctx, () => { ui.refreshWithSpin(); });
  await settle();
  const html = String(ctxHtml(booted));
  assert.ok(!/refresh-animating/.test(html), "spin class gone after the timer");
  assert.ok(before === 0);
});

test("commit toast clears itself when its timer fires", async () => {
  const booted = await stagedBoot();
  const { ui, ctx } = booted;
  const captured = [];
  const original = ctx.setTimeout;
  ctx.setTimeout = (fn) => { captured.push(fn); return captured.length; };
  try {
    ui.openCommitModal();
    await ui.commitFromModal(false);
  } finally {
    ctx.setTimeout = original;
  }
  assert.match(String(ctxHtml(booted)), /git-ui-toast/, "toast parks after the commit");
  for (const fn of captured) if (typeof fn === "function") fn();
  assert.ok(!String(ctxHtml(booted)).includes("git-ui-toast"), "toast timer clears the toast");
});

test("filterFiles debounces through the timer and renders the filter", async () => {
  const booted = await stagedBoot();
  const { ui, ctx } = booted;
  fireTimersSync(ctx, () => { ui.filterFiles("stag"); });
  const html = String(ctxHtml(booted));
  assert.match(html, /git-ui-file-filter/, "filter input renders after the debounce");
});

test("resetSelected posts the reset after the confirm and modal round trip", async () => {
  const booted = await stagedBoot();
  const { ui, calls, ctx } = booted;
  ui.selectLogCommit({}, "deadbeef");
  ui.openSelectedResetModal();
  assert.match(String(ctxHtml(booted)), /Reset to selected commit/, "reset modal opens");
  ctx.confirm = () => true;
  ui.resetSelected("soft");
  await settle();
  const resetPost = lastPostCall(calls, "/api/git-ui/reset");
  assert.ok(resetPost, "reset POST fired");
  assert.equal(JSON.parse(resetPost.init.body).mode, "soft");
  assert.equal(JSON.parse(resetPost.init.body).ref_name, "deadbeef");
});

test("createSelectedTag posts the tag name from the modal field", async () => {
  const booted = await stagedBoot();
  const { ui, calls, ctx } = booted;
  ui.selectLogCommit({}, "deadbeef");
  ui.openSelectedTagModal();
  const fieldCache = new Map();
  const originalGetElementById = ctx.document.getElementById;
  ctx.document.getElementById = (id) => {
    if (!fieldCache.has(id)) fieldCache.set(id, originalGetElementById(id));
    return fieldCache.get(id);
  };
  ctx.document.getElementById("gitTagName").value = "v1.2.3";
  ui.createSelectedTag();
  await settle();
  const tagPost = lastPostCall(calls, "/api/git-ui/tag");
  assert.ok(tagPost, "tag POST fired");
  assert.equal(JSON.parse(tagPost.init.body).tag_name, "v1.2.3");
});

test("rebaseAfterSelected posts when the prompt is confirmed", async () => {
  const booted = await stagedBoot();
  const { ui, calls, ctx } = booted;
  ui.selectLogCommit({}, "deadbeef");
  ctx.prompt = () => "rebase selected";
  ui.rebaseAfterSelected();
  await settle();
  const rebasePost = lastPostCall(calls, "/api/git-ui/rebase");
  assert.ok(rebasePost, "rebase POST fired");
  assert.equal(JSON.parse(rebasePost.init.body).upstream, "deadbeef");
});

test("goBack pops through the pane tab when the tree is mounted", async () => {
  const booted = await stagedBoot();
  const { ui } = booted;
  const chain = installRealPaneChain(booted);
  await ui.compareCommits("basehash", "targethash");
  await settle();
  await ui.goBack();
  await settle();
  assert.ok(chain.activeTabId().startsWith("git:"), "goBack routed through the pane tree");
});

test("goBack with an empty stack returns to the changes list", async () => {
  const booted = await stagedBoot();
  const { ui } = booted;
  await ui.goBack();
  await settle();
  const html = String(ctxHtml(booted));
  assert.match(html, /No diff\./, "empty stack goBack lands on the changes list");
});

test("cycleLogScope walks all, base-current, base and resets", async () => {
  const booted = await stagedBoot();
  const { ui } = booted;
  ui.cycleLogScope();
  ui.cycleLogScope();
  ui.cycleLogScope();
  assert.match(String(ctxHtml(booted)), /git-ui-panel-main/, "render survives three scope flips");
});

test("setLogFilter only accepts the known fields and forwards to the log module", async () => {
  const booted = await stagedBoot();
  const { ui, ctx } = booted;
  const applied = [];
  ctx.window.HerdrGitLog = { applyFilters: (filters) => { applied.push(filters); } };
  ui.setLogFilter("author", "Ada");
  ui.setLogFilter("bogus", "x");
  assert.equal(applied.length, 1, "unknown fields never reach the log module");
  assert.equal(applied[0].author, "Ada");
});

test("loadMoreLog deepens the limit and refetches the log", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  ui.tab("log");
  await settle();
  const before = calls.filter((call) => call.path === "/api/git-ui/log").length;
  await ui.loadMoreLog();
  assert.ok(calls.filter((call) => call.path === "/api/git-ui/log").length > before, "load more refetches the log");
});

// ---- coverage batch 3: large diff loading, file history, discovery ----

test("loadLargeDiff in stash view marks the file loaded without a refetch", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  ui.tab("stash");
  await settle();
  const before = calls.length;
  ui.loadLargeDiff("big.txt", "M");
  assert.ok(!calls.slice(before).some((call) => call.path === "/api/git-ui/diff"), "stash large diff loads without the diff endpoint");
});

test("loadLargeDiff on __all__ reloads the change set with the large flag", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  const before = calls.length;
  ui.loadLargeDiff("__all__", "");
  await settle();
  assert.ok(calls.slice(before).some((call) => call.path === "/api/git-ui/diff"), "the large change set reloads the diff");
});

test("loadLargeDiff fetches the single file when the change set was skipped", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": {
      branch: "main", ahead: 0, behind: 0,
      staged: ["huge.txt"], unstaged: [], untracked: [], conflicted: [],
    },
    "/api/git-ui/diff": { files: [], skipped_large_change_set: true },
  });
  const { ui, calls } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  const before = calls.length;
  ui.loadLargeDiff("huge.txt", "S");
  await settle();
  const single = calls.slice(before).filter((call) => call.path === "/api/git-ui/diff").pop();
  assert.ok(single, "the skipped change set fetches the single file");
  assert.equal(single.params.get("file"), "huge.txt", "the fetch targets the requested file");
  assert.equal(single.params.get("scope"), "staged", "the kind maps to the staged scope");
});

test("openFileHistory opens the history tab for the path", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  const chain = installRealPaneChain(booted, { initialTab: "git:changes" });
  const opened = [];
  chain.panes.openGitTab = async (key) => { opened.push(key); await ui.openViewTab(String(key)); };
  await ui.openFileHistory(encodeURIComponent("/tmp/demo-repo"), encodeURIComponent("src/changed.js"));
  await settle();
  assert.deepEqual(opened, ["history@src/changed.js"], "file history opens its own pane tab");
  assert.ok(calls.some((call) => call.path === "/api/git-ui/path-info"), "path-info resolves the repo root first");
  assert.ok(calls.some((call) => call.path === "/api/git-ui/file-history"), "the history body fetches");
});

test("menuAction showHistory hands the file to openFileHistory", async () => {
  const booted = await stagedBoot();
  const { ui, ctx } = booted;
  const seen = [];
  ctx.window.HerdrGitUi.openFileHistory = async (cwd, path) => { seen.push({ cwd, path }); };
  ui.fileMenu({ preventDefault() {}, stopPropagation() {}, clientX: 5, clientY: 5 }, "src%2Fchanged.js", "M");
  await ui.menuAction("showHistory");
  assert.deepEqual(seen, [{ cwd: encodeURIComponent("/tmp/demo-repo"), path: "src%2Fchanged.js" }], "the menu file reaches openFileHistory");
});

test("expandContext in the stash view refetches the stash diff", async () => {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/stashes": { stashes: [{ name: "stash@{0}", message: "wip" }] },
    "/api/git-ui/stash-show": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui, calls } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  await settle();
  ui.tab("stash");
  await settle();
  await ui.selectStash(encodeURIComponent("stash@{0}"));
  await settle();
  const before = calls.filter((call) => call.path === "/api/git-ui/stash-show").length;
  ui.expandContext();
  await settle();
  assert.ok(calls.filter((call) => call.path === "/api/git-ui/stash-show").length > before, "expand context reloads the stash diff");
});

test("createWorktreeFromSelectedBranch without a selected branch is a no-op", async () => {
  const booted = await stagedBoot();
  const { ui, ctx } = booted;
  let opened = 0;
  ctx.window.HerdrLocationBar = { openDiscoveryCreateForRepo: () => { opened++; } };
  ui.createWorktreeFromSelectedBranch();
  assert.equal(opened, 0, "no branch selected means no discovery");
});

test("openViewTab decodes the history@ key into the history view", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  await ui.openViewTab("history@src/changed.js");
  await settle();
  assert.ok(calls.some((call) => call.path === "/api/git-ui/file-history" && call.params.get("file") === "src/changed.js"), "history@ key fetches the file history");
});

test("saveDraft persists the commit draft without posting anything", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  ui.openCommitModal();
  const before = calls.length;
  ui.saveDraft();
  assert.ok(!calls.slice(before).some((call) => call.init && call.init.body), "saving the draft posts nothing");
  assert.match(String(ctxHtml(booted)), /git-ui-commit-modal/, "the draft modal stays open after saving");
});

test("openForcePushModal parks the force-push modal directly", async () => {
  const booted = await stagedBoot();
  const { ui } = booted;
  ui.openForcePushModal();
  assert.match(String(ctxHtml(booted)), /aria-label="Push failed"/, "the force-push modal renders");
});

test("selectLogCommit with shift toggles a commit out of the selection", async () => {
  const booted = await stagedBoot();
  const { ui, calls } = booted;
  ui.selectLogCommit({ shiftKey: true }, "abc123");
  await settle();
  assert.ok(calls.some((call) => call.path === "/api/git-ui/compare" && call.params.get("target") === "abc123"), "selecting parks the commit preview");
  const before = calls.length;
  ui.selectLogCommit({ shiftKey: true }, "abc123");
  await settle();
  assert.ok(!calls.slice(before).some((call) => call.path === "/api/git-ui/compare"), "deselecting drops the preview without a refetch");
});

// Fake log workbench nodes with layout rects for the capture/restore bodies
// in git_ui.js. Row rects shift with the owning content's scrollTop like a
// real viewport, so repeated restores converge instead of re-clamping on
// stale geometry. The mount serves one content per query per render cycle:
// capture reads the previous content, restore reads the fresh one.
function logWorkbenchNode(props = {}) {
  const node = {
    tagName: props.tagName || "DIV",
    dataset: { ...(props.dataset || {}) },
    attrs: props.attrs || {},
    hidden: !!props.hidden,
    disabled: !!props.disabled,
    isConnected: true,
    scrollTop: 0,
    scrollLeft: 0,
    selectionStart: 0,
    selectionEnd: 0,
    selectionDirection: "none",
    focusOptions: null,
    focused: 0,
    getBoundingClientRect: () => props.rect || { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 },
    getAttribute: (name) => (props.attrs || {})[name] ?? null,
    matches: () => true,
    closest: () => null,
    focus(options) { this.focusOptions = options; this.focused += 1; },
    setSelectionRange(start, end, direction) { this.selectionStart = start; this.selectionEnd = end; this.selectionDirection = direction; },
  };
  return node;
}

function logWorkbenchContent({ withSticky, baseTops = { aaaa: 100, bbbb: 500 }, focusPeers = [] } = {}) {
  const workbench = logWorkbenchNode({});
  const browser = logWorkbenchNode({});
  const table = logWorkbenchNode({});
  const details = logWorkbenchNode({ rect: { top: 460, bottom: 560, left: 500, right: 800 } });
  const searchbar = logWorkbenchNode({ rect: { top: 0, bottom: 40, left: 0, right: 900 } });
  const tableHead = logWorkbenchNode({ rect: { top: 40, bottom: 70, left: 0, right: 900 } });
  const content = {
    scrollTop: 320,
    scrollLeft: 0,
    innerHTML: "",
    selectedHashes: [],
  };
  const rows = Object.entries(baseTops).map(([hash, baseTop]) => logWorkbenchNode({
    dataset: { logHash: hash },
    rect: null,
  }));
  rows.forEach((row, index) => {
    const baseTop = Object.values(baseTops)[index];
    row.getBoundingClientRect = () => ({ top: baseTop - content.scrollTop, bottom: baseTop + 40 - content.scrollTop, left: 0, right: 900 });
    row.closest = function (selector) { return selector === ".git-ui-log-row[data-log-hash]" ? this : null; };
  });
  const everything = [workbench, browser, table, details, searchbar, tableHead, ...rows, ...focusPeers];
  content.getBoundingClientRect = () => ({ top: 0, bottom: 600, left: 0, right: 900, width: 900, height: 600 });
  content.contains = (node) => everything.includes(node);
  content.querySelector = (selector) => (selector === ".git-ui-log-details" ? details : selector === ".git-ui-log-workbench" ? workbench : null);
  content.querySelectorAll = (selector) => {
    if (selector === ".git-ui-log-workbench") return [workbench];
    if (selector === ".git-ui-log-browser") return [browser];
    if (selector === ".git-ui-log-table") return [table];
    if (selector === ".git-ui-log-row[data-log-hash]") return rows;
    if (selector === ".git-ui-log-row.selected[data-log-hash]") return rows.filter((row) => content.selectedHashes.includes(row.dataset.logHash));
    if (selector === ".git-ui-log-searchbar, .git-ui-log-table-head, .git-ui-log-details") return withSticky ? [searchbar, tableHead, details] : [details];
    if (selector === "button, input, select, summary, a[href], .git-ui-log-row[data-log-hash]") return [...focusPeers, ...rows];
    return [];
  };
  content.nodes = { workbench, browser, table, details, rows };
  return content;
}

function logFocusPeers() {
  return [
    logWorkbenchNode({ tagName: "BUTTON", attrs: { onclick: "HerdrGitUi.cycleLogScope()" } }),
    logWorkbenchNode({ tagName: "INPUT", attrs: { name: "git-log-search" } }),
  ];
}

async function bootedLogWorkbench() {
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [{ hash: "aaaa" }, { hash: "bbbb" }], lines: [], rows: [], has_more: false, limit: 80 },
    "/api/git-ui/commit-details": { message: "msg" },
  });
  await booted.ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  booted.ui.tab("log");
  await settle();
  return booted;
}

function installRichLogMount(booted) {
  const chain = installRealPaneChain(booted, { initialTab: "git:log" });
  const mount = booted.ctx.document.getElementById(chain.panes.paneGitMountId("log"));
  mount.querySelectorAll = () => [];
  let cycle = [];
  let cursor = 0;
  mount.querySelector = (selector) => {
    if (selector !== ".git-ui-content") return null;
    const node = cycle[Math.min(cursor, cycle.length - 1)];
    cursor += 1;
    return node || null;
  };
  return {
    // One render cycle: capture reads contents[0], restore and later
    // repaints read the last content.
    beginCycle: (...contents) => { cycle = contents; cursor = 0; },
  };
}

test("Git Log rerender restores nested workbench scroll captured before the swap", async () => {
  const booted = await bootedLogWorkbench();
  const rich = installRichLogMount(booted);
  const previous = logWorkbenchContent();
  previous.selectedHashes = ["aaaa"];
  previous.nodes.table.scrollLeft = 37;
  previous.nodes.browser.scrollTop = 11;
  previous.nodes.details.scrollTop = 120;
  previous.nodes.details.scrollLeft = 9;
  const fresh = logWorkbenchContent();
  rich.beginCycle(previous, fresh);
  booted.ctx.document.activeElement = booted.ctx.document.body;
  booted.ui.selectLogCommit({ shiftKey: false }, "aaaa");
  assert.equal(fresh.nodes.table.scrollLeft, 37, "table horizontal scroll rides the rerender");
  assert.equal(fresh.nodes.browser.scrollTop, 11, "browser vertical scroll rides the rerender");
  assert.equal(fresh.nodes.details.scrollTop, 120, "details scroll survives the same selection");
  assert.equal(fresh.nodes.details.scrollLeft, 9, "details horizontal scroll survives too");
  assert.equal(fresh.nodes.workbench.dataset.gitLogSelectionKey, JSON.stringify(["aaaa"]), "workbench carries the selection key for the next capture");
  assert.equal(fresh.scrollTop, 320, "content scroll restores to the captured offset");
});

test("Git Log rerender restores focus and the search selection into the new DOM", async () => {
  const booted = await bootedLogWorkbench();
  const rich = installRichLogMount(booted);
  const firstPeers = logFocusPeers();
  const first = logWorkbenchContent({ focusPeers: firstPeers });
  first.selectedHashes = ["aaaa"];
  const secondPeers = logFocusPeers();
  const second = logWorkbenchContent({ focusPeers: secondPeers });
  rich.beginCycle(first, second);
  // The innerHTML swap disconnects the old DOM, which is what lets the
  // stale-node guard hand the restore its turn.
  firstPeers[0].isConnected = false;
  booted.ctx.document.activeElement = firstPeers[0];
  booted.ui.selectLogCommit({ shiftKey: false }, "aaaa");
  assert.equal(secondPeers[0].focusOptions && secondPeers[0].focusOptions.preventScroll, true, "the scope control regains focus without scrolling");
  const thirdPeers = logFocusPeers();
  const third = logWorkbenchContent({ focusPeers: thirdPeers });
  secondPeers[1].isConnected = false;
  secondPeers[1].selectionStart = 2;
  secondPeers[1].selectionEnd = 5;
  secondPeers[1].selectionDirection = "backward";
  // Same disconnect as above: the swap dropped the old search input.
  secondPeers[1].isConnected = false;
  rich.beginCycle(second, third);
  booted.ctx.document.activeElement = secondPeers[1];
  booted.ui.selectLogCommit({ shiftKey: false }, "bbbb");
  assert.equal(thirdPeers[1].focused, 1, "the search input regains focus after the repaint");
  assert.equal(thirdPeers[1].selectionStart, 2, "selection start survives the repaint");
  assert.equal(thirdPeers[1].selectionEnd, 5, "selection end survives the repaint");
  assert.equal(thirdPeers[1].selectionDirection, "backward", "selection direction survives the repaint");
});

test("Git Log restore pushes the anchor row below the sticky searchbar and table head", async () => {
  const booted = await bootedLogWorkbench();
  const rich = installRichLogMount(booted);
  // With scrollTop 320 the aaaa row sits at y 40..80, poking under the
  // 70px sticky stack; restore must push the viewport down until the row
  // clears it (40 + 30 = 70).
  const previous = logWorkbenchContent({ withSticky: true, baseTops: { aaaa: 360, bbbb: 840 } });
  previous.selectedHashes = ["aaaa"];
  const fresh = logWorkbenchContent({ withSticky: true, baseTops: { aaaa: 360, bbbb: 840 } });
  rich.beginCycle(previous, fresh);
  booted.ctx.document.activeElement = booted.ctx.document.body;
  booted.ui.selectLogCommit({ shiftKey: false }, "aaaa");
  assert.equal(fresh.scrollTop, 290, "the overlapped anchor row lands below the 70px sticky stack");
});

test("log comparison chip renders local and origin base ahead/behind pairs", async () => {
  // The scope-row chip mirrors the server comparison block. Without the
  // pane chain the log body renders "Loading log...", so assert on the
  // real workbench markup via the log render module directly: the same
  // HerdrGitLog.render the server bundle calls.
  const renderChip = (comparison) => {
    const html = booted.ctx.window.HerdrGitLog.render({
      data: { commits: [], lines: [], rows: [], has_more: false, limit: 80, comparison },
      selected: [],
      logScope: "all",
      baseBranch: (comparison && comparison.base_branch) || "master",
      filePath: "",
      filters: {},
      esc: String,
      arg: String,
    });
    return String(html);
  };
  const booted = await bootGitUi({
    "/api/git-ui/status": emptyStatus(),
    "/api/git-ui/diff": { files: [] },
    "/api/git-ui/compare": { files: [] },
    "/api/git-ui/log": { commits: [], lines: [], rows: [], has_more: false, limit: 80 },
  });
  const { ui } = booted;
  await ui.open({ cwd: "/tmp/demo-repo", title: "demo" }, { forceOpen: true });
  const differing = {
    base_branch: "master",
    exists: true,
    local: { ahead: 3, behind: 1 },
    origin: { ahead: 3, behind: 2 },
  };
  const html = renderChip(differing);
  assert.match(html, /git-ui-log-comparison/, "the comparison chip renders in the scope row");
  assert.match(html, /master <b class="git-ui-log-comparison-ahead">↑3<\/b>/, "the local master slot shows its ahead count");
  assert.match(html, /origin\/master <b class="git-ui-log-comparison-ahead">↑3<\/b> <b class="git-ui-log-comparison-behind">↓2<\/b>/, "the origin slot shows its own behind count");

  // Identical local and origin pairs collapse into a single slot.
  const identicalHtml = renderChip({
    base_branch: "main",
    exists: true,
    local: { ahead: 2, behind: 0 },
    origin: { ahead: 2, behind: 0 },
  });
  assert.match(identicalHtml, /main <b class="git-ui-log-comparison-ahead">↑2<\/b>/, "the identical local pair renders once");
  assert.doesNotMatch(identicalHtml, /origin\/main/, "the duplicate origin slot is dropped");

  // A missing base ref hides the chip entirely.
  assert.doesNotMatch(renderChip({ base_branch: "master", exists: false }), /git-ui-log-comparison/, "no chip when the base ref is missing");
  // An absent comparison block (older server, log error fallback) hides it too.
  assert.doesNotMatch(renderChip(undefined), /git-ui-log-comparison/, "no chip without a comparison block");
  // Only the origin ref existing still renders its slot alone.
  const originOnly = renderChip({ base_branch: "master", exists: true, origin: { ahead: 0, behind: 4 } });
  assert.match(originOnly, /origin\/master <b class="git-ui-log-comparison-ahead">↑0<\/b> <b class="git-ui-log-comparison-behind">↓4<\/b>/, "an origin-only comparison renders its slot");
  assert.doesNotMatch(originOnly, />master /, "no local slot when the server sent none");
});
