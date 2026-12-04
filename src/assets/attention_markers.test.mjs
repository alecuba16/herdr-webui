import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// Behavioral tests for shared/attention_markers.js: the pure
// resolveAgentAttention policy port (exact check order from
// findings/7 section 5) and the three-state workspace flag with the
// marker sets keyed by tab/surface.

const SOURCE_PATH = fileURLToPath(
  new URL("./shared/attention_markers.js", import.meta.url)
);
const source = readFileSync(SOURCE_PATH, "utf8");

function boot() {
  const sandbox = {};
  vm.createContext(sandbox);
  new vm.Script(source, { filename: SOURCE_PATH }).runInContext(sandbox);
  return {
    markers: sandbox.HerdrAttentionMarkers.create(),
    helpers: sandbox.HerdrAttentionMarkers,
  };
}

const edge = (overrides = {}) => ({
  workspaceId: "ws1",
  surfaceKey: "pane-a",
  tabId: "tab-a",
  reason: "completion",
  settlesTurn: true,
  hasFreshActivityEvidence: true,
  ...overrides,
});

describe("resolveAgentAttention check order", () => {
  it("rejects unknown workspaces first", () => {
    const { markers } = boot();
    const d = markers.resolveAgentAttention(edge({ workspaceId: "" }));
    assert.equal(d.admitted, false);
    assert.equal(d.cause, "unknown-workspace");
  });

  it("muted beats coordinator-only and bot-spawned", () => {
    const { markers } = boot();
    const d = markers.resolveAgentAttention(
      edge({ coordinatorOnlyNews: true, botSpawnedNews: true }),
      { isWorkspaceMuted: () => true }
    );
    assert.equal(d.admitted, false);
    assert.equal(d.cause, "muted-workspace");
  });

  it("coordinator-only news is not admitted", () => {
    const { markers } = boot();
    const d = markers.resolveAgentAttention(edge({ coordinatorOnlyNews: true }));
    assert.equal(d.admitted, false);
    assert.equal(d.cause, "coordinator-only-news");
  });

  it("bot-spawned news is not admitted", () => {
    const { markers } = boot();
    const d = markers.resolveAgentAttention(edge({ botSpawnedNews: true }));
    assert.equal(d.admitted, false);
    assert.equal(d.cause, "bot-spawned-news");
  });

  it("dead session without fresh activity evidence is not admitted", () => {
    const { markers } = boot();
    const d = markers.resolveAgentAttention(
      edge({ hasFreshActivityEvidence: false }),
      { hasLiveSession: () => false }
    );
    assert.equal(d.admitted, false);
    assert.equal(d.cause, "no-live-session");
  });

  it("dead session with fresh activity evidence is admitted", () => {
    const { markers } = boot();
    const d = markers.resolveAgentAttention(
      edge({ hasFreshActivityEvidence: true }),
      { hasLiveSession: () => false }
    );
    assert.equal(d.admitted, true);
  });
});

describe("unread flag and marker sets", () => {
  it("an edge on an unviewed workspace raises the flag and writes markers", () => {
    const { markers } = boot();
    const d = markers.applyEdge(edge(), { isWorkspaceViewed: () => false });
    assert.equal(d.admitted, true);
    assert.equal(markers.workspaceState("ws1"), "unread-raised");
    const m = markers.markersFor("ws1");
    assert.equal(m.surfaces["pane-a"], "completion");
    assert.equal(m.tabs["tab-a"], "completion");
    assert.equal(markers.unreadCount(), 1);
  });

  it("viewed workspace edges write no unread", () => {
    const { markers } = boot();
    const d = markers.applyEdge(edge(), { isWorkspaceViewed: () => true });
    assert.equal(d.admitted, true);
    assert.equal(d.unread, null);
    assert.equal(markers.workspaceState("ws1"), "read");
  });

  it("unread-user is never downgraded to unread-raised", () => {
    const { markers } = boot();
    markers.setWorkspaceState("ws1", "unread-user");
    markers.applyEdge(edge(), {});
    assert.equal(markers.workspaceState("ws1"), "unread-user");
  });

  it("markSurfaceRead clears the flag only on the last marker", () => {
    const { markers } = boot();
    markers.applyEdge(edge({ surfaceKey: "p1", tabId: "t1" }), {});
    markers.applyEdge(
      edge({ surfaceKey: "p2", tabId: "t2" }),
      {}
    );
    markers.markSurfaceRead("ws1", "p1", "t1");
    assert.equal(markers.workspaceState("ws1"), "unread-raised");
    markers.markSurfaceRead("ws1", "p2", "t2");
    assert.equal(markers.workspaceState("ws1"), "read");
    assert.equal(markers.unreadCount(), 0);
  });

  it("markRead clears both flag kinds on a visit", () => {
    const { markers } = boot();
    markers.applyEdge(edge(), {});
    markers.setWorkspaceState("ws1", "unread-user");
    markers.markRead("ws1");
    assert.equal(markers.workspaceState("ws1"), "read");
  });
});

describe("title counter", () => {
  it("prefixes the base title with the unread count", () => {
    const { helpers } = boot();
    assert.equal(helpers.titleWithUnread("herdr", 0), "herdr");
    assert.equal(helpers.titleWithUnread("herdr", 3), "(3) herdr");
    assert.equal(helpers.titleWithUnread("herdr", 250), "(99+) herdr");
  });
});
describe("read receipt wiring in terminal.js", () => {
  const terminalSource = readFileSync(
    fileURLToPath(new URL("./desktop/app_js/terminal.js", import.meta.url)),
    "utf8"
  );
  const markersSource = readFileSync(
    fileURLToPath(new URL("./shared/attention_markers.js", import.meta.url)),
    "utf8"
  );

  function bootTerminal(tabs, eventWs) {
    const sandbox = {
      state: { tabs, ws: "ws-1" },
      // core.js declares eventWs in the real page; the vm boot supplies
      // it so the receipt path reads a closed-by-default socket.
      eventWs: eventWs || null,
      WebSocket: function WebSocket() {
        this.close = () => {};
      },
      wsUrl: (path) => path,
      el: () => null,
      window: { addEventListener: () => {} },
      console,
    };
    sandbox.globalThis = sandbox;
    sandbox.self = sandbox;
    const ctx = vm.createContext(sandbox);
    // Serving order: markers land before terminal.js (app_boot list).
    new vm.Script(markersSource, { filename: "attention_markers.js" }).runInContext(ctx);
    new vm.Script(terminalSource, { filename: "terminal.js" }).runInContext(ctx);
    return sandbox;
  }

  it("exposes activatePaneTabForAttention on globalThis after script load", () => {
    const sandbox = bootTerminal([{ tab_id: "t1", workspace_id: "ws-1" }]);
    assert.equal(
      typeof sandbox.activatePaneTabForAttention,
      "function",
      "classic script must assign the receipt onto globalThis"
    );
  });

  it("tab activation sends the exact attention.read JSON on an open socket", () => {
    const sent = [];
    const eventWs = { readyState: 1, send: (raw) => sent.push(raw) };
    const sandbox = bootTerminal(
      [
        { tab_id: "t1", workspace_id: "ws-2" },
        { tab_id: "t2", workspace_id: "ws-3" },
      ],
      eventWs
    );
    sandbox.herdrAttention = sandbox.HerdrAttentionMarkers.create();
    sandbox.activatePaneTabForAttention("t2");
    assert.deepEqual(sent, [
      JSON.stringify({
        type: "attention.read",
        workspaceId: "ws-3",
        surfaceKey: "t2",
        tabId: "t2",
      }),
    ]);
  });

  it("falls back to the active workspace id when the tab is unknown", () => {
    const sent = [];
    const eventWs = { readyState: 1, send: (raw) => sent.push(raw) };
    const sandbox = bootTerminal([], eventWs);
    sandbox.herdrAttention = sandbox.HerdrAttentionMarkers.create();
    sandbox.activatePaneTabForAttention("missing");
    const frame = JSON.parse(sent[0]);
    assert.equal(frame.workspaceId, "ws-1");
    assert.equal(frame.surfaceKey, "missing");
  });

  it("sends nothing on a closed or absent socket", () => {
    const sent = [];
    const openWs = { readyState: 1, send: (raw) => sent.push(raw) };
    for (const eventWs of [null, { readyState: 0, send: () => {} }, openWs]) {
      const sandbox = bootTerminal([{ tab_id: "t1", workspace_id: "ws-1" }], eventWs);
      sandbox.herdrAttention = sandbox.HerdrAttentionMarkers.create();
      sandbox.activatePaneTabForAttention("t1");
    }
    assert.equal(sent.length, 1, "only the open socket carried the receipt");
  });

  it("a throwing send must not break the activation", () => {
    const sandbox = bootTerminal(
      [{ tab_id: "t1", workspace_id: "ws-1" }],
      { readyState: 1, send: () => { throw new Error("dead socket"); } }
    );
    const markers = sandbox.HerdrAttentionMarkers.create();
    sandbox.herdrAttention = markers;
    markers.applyEdge(
      { workspaceId: "ws-1", surfaceKey: "t1", tabId: "t1", hasFreshActivityEvidence: true },
      {}
    );
    assert.doesNotThrow(() => sandbox.activatePaneTabForAttention("t1"));
    assert.equal(markers.workspaceState("ws-1"), "read", "local clear still ran");
  });

  it("tab activation drives markSurfaceRead through the global", () => {
    const sandbox = bootTerminal([
      { tab_id: "t1", workspace_id: "ws-1" },
      { tab_id: "t2", workspace_id: "ws-2" },
    ]);
    const markers = sandbox.HerdrAttentionMarkers.create();
    sandbox.herdrAttention = markers;
    markers.applyEdge(
      { workspaceId: "ws-2", surfaceKey: "t2", tabId: "t2", hasFreshActivityEvidence: true },
      {}
    );
    assert.equal(markers.workspaceState("ws-2"), "unread-raised");
    sandbox.activatePaneTabForAttention("t2");
    assert.equal(markers.workspaceState("ws-2"), "read", "receipt clears the last marker");
    assert.equal(markers.markersFor("ws-2").tabs["t2"], undefined);
  });
});
