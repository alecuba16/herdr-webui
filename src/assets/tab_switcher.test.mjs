// Tab MRU switcher coverage: model order (MRU newest-first with the
// active-first guard), open/advance/commit-on-release, and the cancel
// paths. The module is a classic script, so each case boots it in a
// fresh vm context with a stubbed pane module and DOM.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";

const SWITCHER_PATH = fileURLToPath(new URL("./desktop/app_js/tab_switcher.js", import.meta.url));
const switcherScript = new vm.Script(readFileSync(SWITCHER_PATH, "utf8"), { filename: SWITCHER_PATH });

function makeNode(id) {
  const node = {
    id,
    children: [],
    parentNode: null,
    listeners: {},
    style: {},
    dataset: {},
    setAttribute() {},
    addEventListener(type, handler) {
      (node.listeners[type] = node.listeners[type] || []).push(handler);
    },
    appendChild(child) {
      child.parentNode = node;
      node.children.push(child);
      return child;
    },
    removeChild(child) {
      const at = node.children.indexOf(child);
      if (at >= 0) node.children.splice(at, 1);
      child.parentNode = null;
    },
    querySelector() {
      return null;
    },
  };
  if (id === "tabSwitcherOverlay") node.__html = "";
  node.innerHTML = "";
  Object.defineProperty(node, "innerHTML", {
    set(html) {
      node.__html = String(html);
      // Track rows so querySelector(".selected") style checks work.
      node.__rows = String(html).split("<div class=\"tab-switcher-row").length - 1;
    },
    get() {
      return node.__html || "";
    },
  });
  return node;
}

function bootCtx(leaf, activated) {
  const body = makeNode("body");
  const document = {
    getElementById: (id) => (id === "tabSwitcherOverlay" ? body.children[0] || null : null),
    createElement: makeNode,
    body,
  };
  const panes = {
    focusedLeaf: () => leaf,
    sanitizeRecentTabIds: (recent, tabs) => recent.filter((id) => tabs.includes(id) && recent.indexOf(id) === recent.lastIndexOf(id)),
    isEditorTab: (id) => String(id).startsWith("editor:"),
    isGitTab: (id) => String(id).startsWith("git:"),
    editorTabLabel: (path) => path.split("/").pop(),
    gitTabLabel: (key) => `git ${key}`,
    gitTabViewKey: (id) => id.slice(4),
    activatePaneTab: (tabId) => activated.push(tabId),
  };
  const listeners = {};
  const ctx = {
    document,
    escapeHtml: (v) => String(v),
    escapeAttr: (v) => String(v),
    HerdrWorkspacePanes: panes,
    addEventListener(type, handler) {
      (listeners[type] = listeners[type] || []).push(handler);
    },
    removeEventListener() {},
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  switcherScript.runInContext(ctx);
  ctx.__listeners = listeners;
  ctx.__body = body;
  ctx.__overlayGetter = () => body.children[0] || null;
  return { ctx, switcher: ctx.window.HerdrTabSwitcher, panes };
}

function leaf(tabs, active, recentTabIds, tabRecords) {
  return { tabs, active, recentTabIds, tabRecords: tabRecords || {} };
}

function ids(model) {
  // Collect into a test-realm array: vm arrays fail deepStrictEqual on
  // realm identity even with identical contents.
  const out = [];
  for (const item of model) out.push(item.tabId);
  return out;
}

test("the model orders MRU newest-first with the active tab pinned first", () => {
  const { switcher } = bootCtx(leaf(["t1", "t2", "t3", "t4"], "t1", ["t1", "t3", "t4", "t2"]));
  const model = switcher.buildModel({
    focusedLeaf: () => leaf(["t1", "t2", "t3", "t4"], "t1", ["t1", "t3", "t4", "t2"]),
    sanitizeRecentTabIds: (recent, tabs) => recent.filter((id) => tabs.includes(id)),
    isEditorTab: () => false,
    isGitTab: () => false,
  });
  assert.deepEqual(ids(model), ["t1", "t2", "t4", "t3"],
    "active first, then MRU newest-first; the first advance lands on the previous tab");
});

test("the active-first guard quick-toggles even with stale or empty MRU", () => {
  const { switcher } = bootCtx(leaf(["t1", "t2", "t3"], "t3", []));
  const model = switcher.buildModel({
    focusedLeaf: () => leaf(["t1", "t2", "t3"], "t3", []),
    sanitizeRecentTabIds: (recent) => recent,
    isEditorTab: () => false,
    isGitTab: () => false,
  });
  assert.deepEqual(ids(model), ["t3", "t1", "t2"],
    "no MRU: strip order applies, active still pinned first");
});

test("a one-tab leaf builds no model", () => {
  const { switcher } = bootCtx(leaf(["t1"], "t1", []));
  const model = switcher.buildModel({
    focusedLeaf: () => leaf(["t1"], "t1", []),
    sanitizeRecentTabIds: (r) => r,
    isEditorTab: () => false,
    isGitTab: () => false,
  });
  assert.equal(model, null, "nothing to switch");
});

test("open, advance, and commit-on-release activate the selected tab", () => {
  const activated = [];
  const { switcher, ctx } = bootCtx(leaf(["t1", "t2", "t3"], "t1", ["t1", "t2", "t3"]), activated);
  const event = { key: "Tab" };
  assert.equal(switcher.handleKey(event), true, "first prefix Tab opens");
  assert.ok(switcher.isOpen(), true, "overlay open");
  const overlay = ctx.__overlayGetter();
  assert.ok(overlay && overlay.parentNode, "overlay attached to the body");
  assert.ok(overlay.innerHTML.includes("t2"), "rows render");
  switcher.handleKey(event);
  const keyups = (ctx.__listeners.keyup || []);
  assert.equal(keyups.length, 1, "release listener armed");
  keyups[0]({ key: "Tab" });
  assert.deepEqual(activated, ["t2"], "release commits the advanced row");
  assert.equal(switcher.isOpen(), false, "overlay closed after commit");
});

test("Escape cancels without committing", () => {
  const activated = [];
  const { switcher } = bootCtx(leaf(["t1", "t2"], "t1", ["t1", "t2"]), activated);
  switcher.handleKey({ key: "Tab" });
  assert.equal(switcher.handleKey({ key: "Escape" }), true, "Escape handled");
  assert.deepEqual(activated, [], "no tab activated on cancel");
  assert.equal(switcher.isOpen(), false, "overlay closed on cancel");
});

test("window blur cancels the open switcher", () => {
  const activated = [];
  const { switcher, ctx } = bootCtx(leaf(["t1", "t2"], "t1", ["t1", "t2"]), activated);
  switcher.handleKey({ key: "Tab" });
  (ctx.__listeners.blur || []).forEach((handler) => handler());
  assert.equal(switcher.isOpen(), false, "blur tears the overlay down");
  assert.deepEqual(activated, [], "blur never commits");
});

test("editor and git rows carry their kind label and dirty dot", () => {
  const { switcher } = bootCtx(leaf(["t1", "editor:src/a.py", "git:changes"], "t1", []));
  const model = switcher.buildModel({
    focusedLeaf: () => ({
      tabs: ["t1", "editor:src/a.py", "git:changes"],
      active: "t1",
      recentTabIds: [],
      tabRecords: { "editor:src/a.py": { dirty: true } },
    }),
    sanitizeRecentTabIds: (r) => r,
    isEditorTab: (id) => id.startsWith("editor:"),
    isGitTab: (id) => id.startsWith("git:"),
    editorTabLabel: (path) => path.split("/").pop(),
    gitTabLabel: (key) => `git ${key}`,
    gitTabViewKey: (id) => id.slice(4),
  });
  const editor = model.find((i) => i.tabId === "editor:src/a.py");
  assert.equal(editor.label, "a.py", "editor label derives from the path");
  assert.equal(editor.kind, "editor");
  assert.equal(editor.dirty, true, "dirty rides the tab record");
  const git = model.find((i) => i.tabId === "git:changes");
  assert.equal(git.kind, "git");
});