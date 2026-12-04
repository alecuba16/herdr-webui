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

  function bootTerminal(tabs, eventWs, extra = {}) {
    const renders = { renderWorkspacePanes: 0, render: 0 };
    const websockets = [];
    const sandbox = {
      state: { tabs: tabs || [], panes: extra.panes || [], ws: "ws-1", session: "s1" },
      // core.js declares eventWs in the real page; the vm boot supplies
      // it so the receipt path reads a closed-by-default socket.
      eventWs: eventWs || null,
      WebSocket: function WebSocket() {
        websockets.push(this);
        this.close = () => {};
      },
      document: { hidden: false, title: "herdr" },
      wsUrl: (path) => path,
      HerdrHttp: { wsUrl: (path) => path },
      el: () => null,
      window: { addEventListener: () => {} },
      setEventsConnectionState: () => {},
      forgetClosedSelection: () => {},
      renderWorkspacePanes: () => { renders.renderWorkspacePanes += 1; },
      render: () => { renders.render += 1; },
      console,
      ...extra.overrides,
    };
    sandbox.globalThis = sandbox;
    sandbox.self = sandbox;
    const ctx = vm.createContext(sandbox);
    // Serving order: markers land before terminal.js (app_boot list).
    new vm.Script(markersSource, { filename: "attention_markers.js" }).runInContext(ctx);
    new vm.Script(terminalSource, { filename: "terminal.js" }).runInContext(ctx);
    return { sandbox, renders, websockets };
  }

  it("exposes activatePaneTabForAttention on globalThis after script load", () => {
    const { sandbox } = bootTerminal([{ tab_id: "t1", workspace_id: "ws-1" }]);
    assert.equal(
      typeof sandbox.activatePaneTabForAttention,
      "function",
      "classic script must assign the receipt onto globalThis"
    );
  });

  it("tab activation sends attention.read keyed by the pane id, like server edges", () => {
    const sent = [];
    const eventWs = { readyState: 1, send: (raw) => sent.push(raw) };
    const { sandbox } = bootTerminal(
      [
        { tab_id: "t1", workspace_id: "ws-2" },
        { tab_id: "t2", workspace_id: "ws-3" },
      ],
      eventWs,
      { panes: [{ tab_id: "t2", workspace_id: "ws-3", pane_id: "pane-42" }] }
    );
    sandbox.herdrAttention = sandbox.HerdrAttentionMarkers.create();
    sandbox.activatePaneTabForAttention("t2");
    assert.deepEqual(sent, [
      JSON.stringify({
        type: "attention.read",
        workspaceId: "ws-3",
        surfaceKey: "pane-42",
        tabId: "t2",
      }),
    ]);
  });

  it("a split tab sends one receipt per pane and clears every marker", () => {
    const sent = [];
    const eventWs = { readyState: 1, send: (raw) => sent.push(raw) };
    const panes = [
      { tab_id: "t1", workspace_id: "ws-1", pane_id: "pane-a" },
      { tab_id: "t1", workspace_id: "ws-1", pane_id: "pane-b" },
    ];
    const { sandbox } = bootTerminal(
      [{ tab_id: "t1", workspace_id: "ws-1" }],
      eventWs,
      { panes }
    );
    const markers = sandbox.HerdrAttentionMarkers.create();
    sandbox.herdrAttention = markers;
    for (const pane of panes)
      markers.applyEdge(
        { workspaceId: "ws-1", surfaceKey: pane.pane_id, tabId: "t1", hasFreshActivityEvidence: true },
        {}
      );
    sandbox.activatePaneTabForAttention("t1");
    assert.deepEqual(
      sent.map((raw) => JSON.parse(raw).surfaceKey),
      ["pane-a", "pane-b"]
    );
    assert.equal(markers.workspaceState("ws-1"), "read");
    assert.equal(markers.unreadCount(), 0);
  });

  it("falls back to the tab id when the tab owns no panes yet", () => {
    const sent = [];
    const eventWs = { readyState: 1, send: (raw) => sent.push(raw) };
    const { sandbox } = bootTerminal([], eventWs);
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
      const { sandbox } = bootTerminal(
        [{ tab_id: "t1", workspace_id: "ws-1" }],
        eventWs,
        { panes: [{ tab_id: "t1", workspace_id: "ws-1", pane_id: "pane-1" }] }
      );
      sandbox.herdrAttention = sandbox.HerdrAttentionMarkers.create();
      sandbox.activatePaneTabForAttention("t1");
    }
    assert.equal(sent.length, 1, "only the open socket carried the receipt");
  });

  it("a throwing send must not break the activation", () => {
    const { sandbox } = bootTerminal(
      [{ tab_id: "t1", workspace_id: "ws-1" }],
      { readyState: 1, send: () => { throw new Error("dead socket"); } },
      { panes: [{ tab_id: "t1", workspace_id: "ws-1", pane_id: "pane-1" }] }
    );
    const markers = sandbox.HerdrAttentionMarkers.create();
    sandbox.herdrAttention = markers;
    markers.applyEdge(
      { workspaceId: "ws-1", surfaceKey: "pane-1", tabId: "t1", hasFreshActivityEvidence: true },
      {}
    );
    assert.doesNotThrow(() => sandbox.activatePaneTabForAttention("t1"));
    assert.equal(markers.workspaceState("ws-1"), "read", "local clear still ran");
    assert.equal(
      markers.markersFor("ws-1").surfaces["pane-1"],
      undefined,
      "the real pane-keyed surface marker died"
    );
  });

  it("tab activation clears the pane-keyed marker left by a server-shaped edge", () => {
    const { sandbox } = bootTerminal(
      [{ tab_id: "t1", workspace_id: "ws-1" }, { tab_id: "t2", workspace_id: "ws-2" }],
      null,
      { panes: [{ tab_id: "t2", workspace_id: "ws-2", pane_id: "pane-2" }] }
    );
    const markers = sandbox.HerdrAttentionMarkers.create();
    sandbox.herdrAttention = markers;
    // Server shape: surfaceKey is the pane id, never the tab id.
    markers.applyEdge(
      { workspaceId: "ws-2", surfaceKey: "pane-2", tabId: "t2", hasFreshActivityEvidence: true },
      {}
    );
    assert.equal(markers.workspaceState("ws-2"), "unread-raised");
    sandbox.activatePaneTabForAttention("t2");
    assert.equal(markers.workspaceState("ws-2"), "read", "receipt clears the last marker");
    assert.equal(markers.markersFor("ws-2").tabs["t2"], undefined);
    assert.equal(markers.markersFor("ws-2").surfaces["pane-2"], undefined);
  });

  it("an attention.edge frame repaints the tab strip and sidebar", () => {
    const { sandbox, renders, websockets } = bootTerminal(
      [{ tab_id: "t1", workspace_id: "ws-9" }]
    );
    const markers = sandbox.HerdrAttentionMarkers.create();
    sandbox.herdrAttention = markers;
    sandbox.connectEvents();
    const ws = websockets[websockets.length - 1];
    ws.onmessage({
      data: JSON.stringify({
        type: "event",
        event: {
          event: "attention.edge",
          data: {
            workspaceId: "ws-9",
            surfaceKey: "pane-9",
            tabId: "t1",
            paneId: "pane-9",
            reason: "completion",
            settlesTurn: true,
            hasFreshActivityEvidence: true,
          },
        },
      }),
    });
    assert.equal(renders.renderWorkspacePanes, 1, "tab strip repainted after the edge");
    assert.equal(renders.render, 1, "sidebar repainted after the edge");
    assert.equal(markers.workspaceState("ws-9"), "unread-raised");
  });

  it("pane.closed clears the closing pane's markers and the flag", () => {
    const { sandbox } = bootTerminal(
      [{ tab_id: "t1", workspace_id: "ws-4" }],
      null,
      { panes: [{ tab_id: "t1", workspace_id: "ws-4", pane_id: "pane-4" }] }
    );
    const markers = sandbox.HerdrAttentionMarkers.create();
    sandbox.herdrAttention = markers;
    markers.applyEdge(
      { workspaceId: "ws-4", surfaceKey: "pane-4", tabId: "t1", hasFreshActivityEvidence: true },
      {}
    );
    assert.equal(markers.workspaceState("ws-4"), "unread-raised");
    sandbox.clearAttentionForClosedPane({ pane_id: "pane-4" });
    assert.equal(markers.workspaceState("ws-4"), "read");
    assert.equal(markers.markersFor("ws-4").surfaces["pane-4"], undefined);
    assert.equal(markers.unreadCount(), 0);
  });

  it("a closed pane keeps its workspace flag when a sibling still holds a marker", () => {
    const { sandbox } = bootTerminal(
      [{ tab_id: "t1", workspace_id: "ws-5" }],
      null,
      {
        panes: [
          { tab_id: "t1", workspace_id: "ws-5", pane_id: "pane-5a" },
          { tab_id: "t1", workspace_id: "ws-5", pane_id: "pane-5b" },
        ],
      }
    );
    const markers = sandbox.HerdrAttentionMarkers.create();
    sandbox.herdrAttention = markers;
    for (const paneId of ["pane-5a", "pane-5b"])
      markers.applyEdge(
        { workspaceId: "ws-5", surfaceKey: paneId, tabId: "t1", hasFreshActivityEvidence: true },
        {}
      );
    sandbox.clearAttentionForClosedPane({ pane_id: "pane-5a" });
    assert.equal(markers.workspaceState("ws-5"), "unread-raised");
    assert.equal(markers.markersFor("ws-5").surfaces["pane-5b"], "completion");
  });
});
