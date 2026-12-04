// E5: one markers instance for the whole shell (the workspace flag and
// marker sets are global, keyed by workspace/tab/surface).
if (globalThis.HerdrAttentionMarkers && !globalThis.herdrAttention)
  globalThis.herdrAttention = globalThis.HerdrAttentionMarkers.create();

// A closed pane keeps no attention markers: its dots and the workspace
// flag must not outlive the pane (COPY-MAP C1 marker lifecycle).
function clearAttentionForClosedPane(data) {
  const markers = globalThis.herdrAttention;
  const paneId = data && data.pane_id;
  if (!markers || !paneId) return;
  // Runs before forgetClosedSelection drops the pane from state, so the
  // lookup still resolves workspace and tab ids.
  const pane = (state.panes || []).find((p) => p.pane_id === paneId);
  const workspaceId = (pane && pane.workspace_id) || data.workspace_id;
  const tabId = (pane && pane.tab_id) || data.tab_id;
  markers.markSurfaceRead(workspaceId, paneId, tabId);
  updateTitleSafe();
}

function attentionOnEdge(data) {
  const markers = globalThis.herdrAttention;
  if (!markers || !data) return;
  // Active workspace = viewed: its edges never raise the flag (Orca's
  // isWorkspaceViewed admission).
  markers.applyEdge(data, {
    isWorkspaceViewed: (id) => id === state.ws,
    isWorkspaceActive: (id) => id === state.ws,
  });
  updateTitleSafe();
  // The dots live in the tab strip and the sidebar; without a render
  // pass an idle-server edge would paint nothing until an unrelated
  // refresh.
  if (typeof renderWorkspacePanes === "function") renderWorkspacePanes();
  if (typeof render === "function") render();
}

// Repaint the title from the stored base: the counter changes without
// the panel changing.
function updateTitleSafe() {
  const base = globalThis.herdrAttentionBaseTitle;
  const markers = globalThis.herdrAttention;
  if (!base || !markers || !globalThis.HerdrAttentionMarkers) return;
  document.title = globalThis.HerdrAttentionMarkers.titleWithUnread(
    base,
    markers.unreadCount()
  );
}

// E5 read receipts: activating a tab reads it (surface + tab marker
// die; the workspace flag clears when the last marker goes). Assigned
// onto globalThis like herdrAttention: a top-level const in a classic
// script never becomes a global, and workspace_panes.js calls it there.
globalThis.activatePaneTabForAttention = (tabId) => {
  const markers = globalThis.herdrAttention;
  if (!markers) return;
  const tab = (state.tabs || []).find((t) => t.tab_id === tabId);
  const workspaceId = tab && tab.workspace_id ? tab.workspace_id : state.ws;
  // Server edges key surfaces by pane id, so the receipt must too;
  // sending the tab id never cleared the real surface marker. A split
  // tab owns several panes: reading it clears each pane's marker.
  const paneIds = (state.panes || [])
    .filter((p) => p.tab_id === tabId)
    .map((p) => p.pane_id);
  const surfaceKeys = paneIds.length ? paneIds : [tabId];
  for (const surfaceKey of surfaceKeys)
    markers.markSurfaceRead(workspaceId, surfaceKey, tabId);
  // Server-side read record (COPY-MAP C1 attention.read): fire and
  // forget over the events socket, the reverse direction of
  // attention.edge. A closed socket just drops the receipt; the local
  // markers already cleared.
  if (eventWs && eventWs.readyState === 1) {
    // One frame per pane, each in the exact server-expected shape: a
    // split tab receipts every surface it read.
    for (const surfaceKey of surfaceKeys) {
      try {
        eventWs.send(
          JSON.stringify({
            type: "attention.read",
            workspaceId,
            surfaceKey,
            tabId,
          })
        );
      } catch (_) {
        // The next read retries on a healthy socket.
        break;
      }
    }
  }
  updateTitleSafe();
};

function connectEvents() {
  if (document.hidden || eventWs) return;
  const eventSession = state.session;
  const ws = new WebSocket(wsUrl("/ws/events"));
  eventWs = ws;
  setEventsConnectionState("connecting");
  // Tell the shared lsp.js module a page-level events socket exists;
  // while frames keep arriving it will not open its own private one.
  if (window.HerdrLsp && window.HerdrLsp.registerEventsBus) {
    try { window.HerdrLsp.registerEventsBus(); } catch (_) {}
  }
  ws.onopen = () => {
    if (eventWs === ws) setEventsConnectionState("live");
  };
  ws.onmessage = (e) => {
    if (eventWs !== ws || eventSession !== state.session) return;
    if (ws.readyState === WebSocket.OPEN) setEventsConnectionState("live");
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch (_) {
      scheduleRefresh();
      return;
    }
    // Feed every frame to the LSP diagnostics bus before the per-kind
    // handling: the shared lsp.js module filters lsp.diagnostics and
    // skips its own private socket while this feed stays fresh.
    if (window.HerdrLsp && window.HerdrLsp.feedEventsFrame) {
      try { window.HerdrLsp.feedEventsFrame(e.data); } catch (_) {}
    }
    if (msg.type === "server_settings_changed") {
      // Settings changed on the server (possibly another tab). Adopt the new
      // enabled_backends immediately so a disabled backend stops being
      // targeted/offered without requiring a page reload. The frame also
      // carries the server's default backend so retargeting is accurate
      // without waiting for the next /api/versions poll.
      const enabled = msg.enabled_backends;
      if (enabled) {
        state.backendsEnabled = {
          builtin: enabled.builtin !== false,
          "external-herdr": enabled["external-herdr"] !== false,
        };
        if (msg.default_backend) state.serverDefaultBackend = msg.default_backend;
        syncSessionBackendFromServer();
      }
      scheduleRefresh();
    }
    else if (msg.type === "notes_changed") {
      // Another client (or this one) changed the shared notes. The panel
      // repaints from the snapshot only while it is hosted; a closed panel
      // does nothing and self-heals on the next open's GET. Never hit the
      // global scheduleRefresh here: a notes save must not refresh the
      // whole workspace tree.
      if (window.HerdrNotesPanel && window.HerdrNotesPanel.applyRemote)
        window.HerdrNotesPanel.applyRemote(msg);
    }
    else if (msg.type === "worktree_create_checkout_progress") {
      // Checkout progress from the server's create route; the worktrees
      // module paints it into whichever create modal is open.
      if (typeof applyWorktreeCheckoutProgress === "function")
        applyWorktreeCheckoutProgress(msg);
    }
    else if (msg.type === "workspace_panes_changed") {
      // Another client changed the shared panels/groups. The panes module
      // adopts the full entry and repaints; no scheduleRefresh, a group
      // drag on a second client must not flicker this client's whole
      // workspace tree. The sender's own op response already adopted the
      // same entry, and the adoption overlays this client's subject and
      // runtime markers, so the frame is idempotent here.
      if (window.HerdrWorkspacePanes && typeof window.HerdrWorkspacePanes.applyRemoteEntry === "function")
        window.HerdrWorkspacePanes.applyRemoteEntry(msg.entry || msg);
    }
    else if (msg.type === "event") {
      const evt = msg.event || {},
        kind = evt.event || evt.type,
        data = evt.data || {};
      if (kind === "pane.agent_status_changed") {
        const d = data;
        // Prompt cards re-evaluate on every status change: a blocked pane
        // may hold a question dialog the card can answer.
        if (globalThis.HerdrPromptCards) globalThis.HerdrPromptCards.evaluate();
        // The lens decision chooser tracks the freshest per-pane status
        // (its blocked gate reads this cache, not the poll-delayed row).
        if (globalThis.HerdrLens && globalThis.HerdrLens.onAgentStatusChanged)
          globalThis.HerdrLens.onAgentStatusChanged(d);
        // The agent process is gone: its mouse-tracking DECSET must not
        // outlive it. The backend synthesizes DECRST on exit, but the
        // frames can be lost, so the event also clears the sniffed mode
        // directly (B2 belt-and-suspenders; garbage SGR wheel bytes
        // otherwise reach the shell).
        if (
          term &&
          typeof term.resetMouseMode === "function" &&
          d.pane_id === state.pane &&
          (d.agent_status === "done" || d.agent_status === "exited")
        ) {
          term.resetMouseMode();
        }
        if (statusClass(d.agent_status) !== "working") {
          for (const agent of state.agents) {
            if (
              agent.pane_id === d.pane_id &&
              agent.workspace_id === d.workspace_id
            ) {
              const key = agentOverrideKey(agent);
              if (workingDismissals[key]) {
                delete workingDismissals[key];
                saveWorkingDismissals();
              }
            }
          }
        }
      }
      if (kind === "pane.closed" || kind === "pane.exited")
        clearAttentionForClosedPane(data);
      forgetClosedSelection(kind, data);
      if (kind === "attention.edge") {
        // E5: badge edges update markers + title without a full refresh.
        attentionOnEdge(data);
      } else if (kind === "worktree.create.progress") {
        // Native backend create progress: the worktrees module paints
        // the live checkout state into the create modal.
        if (typeof applyWorktreeCreateProgress === "function")
          applyWorktreeCreateProgress(data);
      } else if (kind === "layout.updated") {
        applyLayoutUpdated(data.layout || data);
        // layout.updated is handled directly by applyLayoutUpdated which
        // updates terminal sizing without a full refresh. Skip the refresh
        // to avoid flicker and unnecessary re-fetches.
      } else {
        scheduleRefresh(eventNeedsFastRefresh(kind) ? 50 : 500);
      }
    }
  };
  ws.onclose = () => {
    if (eventWs === ws) {
      eventWs = null;
      setEventsConnectionState("offline");
    }
    if (!document.hidden && eventSession === state.session)
      setTimeout(connectEvents, 1500);
  };
}
// One place that answers "am I connected?" and paints the connection chip.
// States: live (events socket open), connecting (socket down, retrying),
// offline (hidden tab, dropped events socket with no backend refresh yet).
// The chip is a dot plus a hover title; the written label is sr-only
// so the role=status live region keeps announcing state changes to
// screen readers. Reconnecting pulses so the user knows the tab is
// trying, not dead.
function eventsConnectionState() {
  if (eventWs && eventWs.readyState === WebSocket.OPEN) return "live";
  if (document.hidden) return "offline";
  return state.backendOnline === false ? "offline" : "reconnecting";
}
function setEventsConnectionState(explicit) {
  const chip = el("connectionChip");
  if (!chip) return;
  const next = explicit || eventsConnectionState();
  if (chip.dataset.state === next) return;
  chip.dataset.state = next;
  chip.title =
    next === "live"
      ? "Live: events stream connected"
      : next === "reconnecting"
        ? "Reconnecting: events stream retrying"
        : "Offline: no events stream";
  const label = chip.querySelector(".connection-label");
  if (label)
    label.textContent =
      next === "live" ? "Live" : next === "reconnecting" ? "Reconnecting" : "Offline";
}
function updateConnectionChip() {
  setEventsConnectionState();
}
// Close any live events socket and reconnect immediately. The events
// subscription is bound to the session + backend captured in the wsUrl()
// query params at connect time; after a session or backend switch the old
// socket is a zombie (its stale-session guard silently drops every message
// while the server keeps the dead subscription alive). Every switch path
// (goSession, syncSessionBackendFromServer, handleSessionPopState) cycles
// through here so no stale subscription outlives a switch.
function cycleEventsSocket() {
  if (eventWs) {
    eventWs.onclose = null;
    try {
      eventWs.close();
    } catch (e) {}
    eventWs = null;
  }
  connectEvents();
}
async function connectTerminal(fitOverride = null) {
  if (document.hidden) return;
  if (!state.terminalId) {
    resetTerminalConnection(true);
    setTerminalLoading(false);
    return;
  }
  if (!fitOverride) fitTerminalShell();
  if (shouldFitFocusedWebTerminal() || options.fitToBrowser) {
    const fit = fitOverride || browserTerminalSize();
    if (fit) {
      state.termCols = fit.cols;
      state.termRows = fit.rows;
    }
  }
  const cols = state.termCols || 100,
    rows = state.termRows || 30,
    size = `${cols}x${rows}`;
  const target = `${state.session}|${currentSessionBackend()}|${state.ws}|${state.tab}|${state.pane}|${state.terminalId}`;
  // Pane switch converges here: the composer swaps its per-pane draft so
  // the box shows what was typed for the pane now in view.
  if (globalThis.HerdrComposer) globalThis.HerdrComposer.sync();
  // The lens resets its scroll/reading state for the pane now in view, and
  // re-renders from the (still old) bridge so a mid-switch flip never shows
  // the previous pane's transcript as if it were current. The target keys
  // the lens's same-pane guard: refresh() polls land here with an
  // unchanged pane and must NOT reset follow (the reader stays scrolled
  // up with the New output pill instead of being snapped to the tail).
  if (globalThis.HerdrLens && globalThis.HerdrLens.onPaneChanged)
    globalThis.HerdrLens.onPaneChanged(target);
  if (
    termWs &&
    termWs.readyState === 1 &&
    connectedTerminalId === target &&
    connectedSize === size
  ) {
    setTerminalLoading(false);
    fitTerminalSurface();
    focusTerminal();
    return;
  }
  // Live resize on the open socket: when only the grid changed (same
  // terminal, socket healthy), send a resize message instead of tearing
  // down and re-attaching. The re-attach path replays the whole scrollback
  // buffer (up to 8MB) and is the main source of visible flicker at the
  // tail; the resize message resizes the pty in place with no repaint.
  // The backend maps {"type":"resize"} to ClientMessage::Resize for both
  // the builtin and external backends (terminal_text_messages in main.rs),
  // and falls back gracefully if the send fails mid-resize (onclose clears
  // connectedSize, so the next connectTerminal() re-attaches cleanly).
  if (
    termWs &&
    termWs.readyState === 1 &&
    connectedTerminalId === target &&
    connectedSize &&
    connectedSize !== size
  ) {
    // connectedSize and size both come from the same `${cols}x${rows}`
    // template, so a difference can only mean the grid itself changed.
    connectedSize = size;
    try { term.resize(cols, rows); } catch (e) {}
    try {
      termWs.send(JSON.stringify({ type: "resize", cols: cols, rows: rows }));
    } catch (e) {
      // Socket died mid-resize: onclose clears connectedSize, so the next
      // connectTerminal() tears down and re-attaches cleanly.
    }
    if (window.HerdrGraphicsBridge) {
      window.HerdrGraphicsBridge.resize({ cols, rows });
    }
    setTerminalLoading(false);
    fitTerminalSurface();
    focusTerminal();
    return;
  }
  // Live resize while the attach socket is still CONNECTING: tearing it
  // down and opening a fresh one per resize frame was the original storm, so
  // instead resize the local renderer now and remember the grid; onopen sends
  // it once. Without this, resize during CONNECTING fell through to a full
  // teardown + re-attach per frame.
  if (
    termWs &&
    termWs.readyState === 0 &&
    connectedTerminalId === target &&
    connectedSize !== size
  ) {
    connectedSize = size;
    pendingTerminalResize = { cols, rows };
    try { term.resize(cols, rows); } catch (e) {}
    if (window.HerdrGraphicsBridge) {
      window.HerdrGraphicsBridge.resize({ cols, rows });
    }
    setTerminalLoading(false);
    fitTerminalSurface();
    return;
  }
  // Reconnect backoff: after a failed attach (backend outage, herdr_error
  // teardown), suppress the teardown-and-reattach path until the backoff
  // window elapses. Resize frames during a drag would otherwise reattach
  // at frame cadence (~60/s), and each failure schedules a refresh burst
  // that re-enters connectTerminal: the storm. A scheduled reconnect is
  // already pending; the success path resets the delay.
  if (terminalAttachInBackoff(target)) {
    setTerminalLoading(false);
    return;
  }
  resetTerminalConnection(true);
  setTerminalLoading(true);
  connectedTerminalId = target;
  connectedSize = size;
  if (!term) {
    if (!window.HerdrTerminalRenderer) {
      setTerminalLoading(false);
      return;
    }
    try {
      term = await window.HerdrTerminalRenderer.create(terminal, {
        cols,
        rows,
        core: options.terminalCore,
        theme: terminalTheme(),
        fontFamily: terminalFontFamily(),
        fontSize: options.terminalFontSize || 14,
        links: options.terminalLinks !== false,
        mouseReporting: options.terminalMouseReporting === true,
        scrollback: 10000,
        onData: sendInputData,
        onWheelMouseReport: (report) => sendInputData(report, { allowMouseReports: true }),
      });
    } catch (e) {
      setTerminalLoading(false);
      throw e;
    }
    if (connectedTerminalId !== target) return;
    refreshTerminalAfterFontLoad(target);
    applyTerminalLinks();
    applyTheme();
  }
  if (!termScrollBound) {
    el("terminalShell").addEventListener(
      "paste",
      (e) => {
        // Capture-phase paste takeover: only claim the event when the
        // terminal surface is the typing target. While the chat lens is
        // open, or focus sits in another input inside the shell (composer,
        // question card), the paste belongs to that surface; claiming it
        // here sent the clipboard into the hidden pty instead. The wterm
        // textarea lives inside term's own element, so that one still
        // takes the chunked-paste pipeline.
        if (terminalFocusBlocked()) return;
        const active = document.activeElement;
        if (
          active &&
          (active.isContentEditable ||
            ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName)) &&
          !(term && term.element && term.element.contains(active))
        )
          return;
        const text = e.clipboardData && e.clipboardData.getData("text/plain");
        if (!text) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        sendPasteToTerminal(text);
      },
      true,
    );
    el("terminalShell").addEventListener(
      "keydown",
      (e) => {
        if (window.HerdrGitUi && window.HerdrGitUi.isVisible && window.HerdrGitUi.isVisible()) return;
        if (handleCloseShortcut(e)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          return;
        }
        if (
          !e.altKey &&
          !e.ctrlKey &&
          !e.metaKey &&
          (e.key === "PageUp" || e.key === "PageDown")
        ) {
          // When the program owns the viewport (SGR mouse tracking on either
          // buffer, or alt screen), PageUp/PageDown must reach the program
          // through the pty: jcode scrolls its chat 10 lines natively on
          // PageUp. Only local-scrollback panes consume the key here.
          if (
            state.backendMode !== "builtin" ||
            (!termWheelForwardedToProgram() && terminalUsesNormalBuffer())
          ) {
            e.preventDefault();
            e.stopImmediatePropagation();
            scrollTerminalLines(e.key === "PageUp" ? -Math.max(1, (state.termRows || rows) - 1) : Math.max(1, (state.termRows || rows) - 1));
            return;
          }
        }
        if (
          options.shiftEnterNewline !== false &&
          e.shiftKey &&
          !e.altKey &&
          !e.ctrlKey &&
          !e.metaKey &&
          (e.key === "Enter" || e.code === "Enter" || e.keyCode === 13)
        ) {
          e.preventDefault();
          e.stopImmediatePropagation();
          sendInputData(shiftEnterSequence());
        }
      },
      true,
    );
    const shell = el("terminalShell");
    if (window.HerdrTerminalRenderer && window.HerdrTerminalRenderer.attachClickFocus) {
      window.HerdrTerminalRenderer.attachClickFocus(shell, focusTerminal);
    } else {
      shell.addEventListener("mousedown", () => setTimeout(focusTerminal, 0));
    }
    terminal.addEventListener("wheel", handleTerminalWheel, { passive: false, capture: true });
    terminal.addEventListener("touchstart", handleTerminalTouchStart, { passive: true, capture: true });
    terminal.addEventListener("touchmove", handleTerminalTouchMove, { passive: false, capture: true });
    terminal.addEventListener("touchend", handleTerminalTouchEnd, { passive: true, capture: true });
    terminal.addEventListener("touchcancel", handleTerminalTouchEnd, { passive: true, capture: true });
    // Parked-shell render pause. workspace_panes parks #terminalShell
    // display:none in #workspacePanes whenever a git/editor tab owns the
    // leaf; the ws stays open and wterm keeps its per-RAF rebuild running
    // (document visibility is the only gate wterm checks itself). The
    // IntersectionObserver watches the terminal element: not intersecting
    // means parked, and un-park triggers one repaint of the buffered rows.
    // isIntersecting alone is the signal: ratio alone would also trip on a
    // visible zero-area element before its first paint (ratio 0 while
    // isIntersecting true per spec), which would deadlock a fresh terminal.
    // The observer outlives the term instance and re-reads the current
    // `term` per callback, so pane moves and session switches need no
    // rewiring. Off-screen (scrolled-away) pause comes free with the same
    // signal and repaints on return, so it is allowed.
    if (typeof IntersectionObserver === "function") {
      new IntersectionObserver((entries) => {
        if (!term) return;
        // One element observed, but a report may still batch stale records
        // after re-parks; pick by target so the signal is never the
        // wrong element's.
        const entry = entries.find((candidate) => candidate.target === terminal);
        const paused = !entry || !entry.isIntersecting;
        if (typeof term.setRenderingPaused === "function") term.setRenderingPaused(paused);
      }).observe(terminal);
    }
    termScrollBound = true;
  }
  try {
    term.resize(cols, rows);
    fitTerminalSurface();
  } catch (e) {}
  // External-backend Kitty graphics: open the parallel shell-graphics
  // bridge pinned to this tab. No-op (and auto-disconnected) in builtin
  // mode or when the adapter is unavailable.
  if (window.HerdrGraphicsBridge) {
    window.HerdrGraphicsBridge.connect(state, { terminal: term, wsUrl });
    // Every grid renegotiation funnels through connectTerminal, so the
    // shell surface stays in sync with the attach grid here.
    window.HerdrGraphicsBridge.resize({ cols, rows });
  }
  const ws = new WebSocket(
    wsUrl(
      `/ws/terminal?terminal_id=${encodeURIComponent(state.terminalId)}&cols=${cols}&rows=${rows}`,
    ),
  );
  termWs = ws;
  // Recovery attempt for a previously failed target: remember the socket
  // so resize frames arriving while it is still connecting cannot tear it
  // down and churn a fresh one per frame. Cleared on settle (success note,
  // failure note, or the socket's own readyState going past OPEN).
  if (terminalReconnectTarget === target) {
    terminalReconnectAttemptWs = ws;
  }
  ws.binaryType = "arraybuffer";
  armTerminalAttachWatchdog(ws, target);
  ws.onopen = () => {
    if (termWs === ws) {
      terminalAttachPending = true;
      // Send the grid that arrived while the socket was still CONNECTING
      // (see the pendingTerminalResize path in connectTerminal).
      if (pendingTerminalResize) {
        const pending = pendingTerminalResize;
        pendingTerminalResize = null;
        try {
          ws.send(JSON.stringify({ type: "resize", cols: pending.cols, rows: pending.rows }));
        } catch (e) {}
      }
      scrollTerminalToBottom(false);
      focusTerminal();
    }
  };
  ws.onmessage = (e) => {
    if (termWs !== ws || connectedTerminalId !== target) return;
    if (typeof e.data === "string" && handleHerdrErrorFrame(e.data)) {
      // Backend attach failed (e.g. protocol mismatch or connect_failed
      // during a daemon outage). The handler offered recovery; drop this
      // socket so a clean reconnect happens later. Error frames are NOT
      // attach success: resetting the backoff here would re-open the gate
      // for the very next resize frame and rebuild the per-frame storm.
      ws.close();
      return;
    }
    // Any real frame means the attach reached a live backend: reset the
    // reconnect backoff so the next genuine outage starts from the base
    // delay instead of the accumulated one. herdr_error frames never
    // reach this reset: the structured error arrives FIRST on connect
    // failure (see terminal_socket in main.rs) and the branch above drops
    // the socket, so no raw binary preamble can be mistaken for
    // terminal data (the storm's per-cycle backoff reset).
    noteTerminalAttachSuccess();
    cancelTerminalAttachWatchdog();
    // Don't hide loading overlay here for attach frames; the write callback
    // in flushTerminalFrames will reveal the terminal once parsing completes.
    // For normal frames, hide it immediately.
    if (!terminalAttachPending) setTerminalLoading(false);
    enqueueTerminalFrame(typeof e.data === "string" ? e.data : new Uint8Array(e.data));
  };
  ws.onclose = (event) => {
    if (termWs === ws) {
      cancelTerminalAttachWatchdog();
      const wasRecoveryAttempt = terminalReconnectTarget === target;
      flushTerminalFramesFor(target);
      termWs = null;
      connectedTerminalId = null;
      connectedSize = "";
      // Explicit stall close (4404) from the server: the backend attach
      // stream died. Banner it instead of hanging; the recovery flow
      // below still covers the reconnect path.
      if (event && event.code === 4404 && window.HerdrAlertCard) {
        window.HerdrAlertCard.show({
          key: `terminal-stall:${target}`,
          status: "blocked",
          title: "Terminal stream stalled",
          subtitle: "The backend closed this panel stream. Reconnect to resume.",
          onOpen: () => connectTerminal(),
        });
      }
      // Attach failed (backend unreachable or herdr_error teardown): start
      // the reconnect backoff so resize frames cannot reattach at frame
      // cadence. Deliberate teardowns null onclose before closing, so they
      // skip this path. A failed recovery attempt surfaces the failed
      // state with a manual reconnect button; the first close (live
      // attach) stays silent because the backoff already reattaches fast.
      if (wasRecoveryAttempt) setTerminalLoading(true, "failed");
      else setTerminalLoading(false);
      noteTerminalAttachFailure(target);
      scheduleRefreshBurst();
    }
  };
}
function refreshTerminalAfterFontLoad(terminalKey) {
  const fonts = globalThis.document && globalThis.document.fonts;
  if (!fonts || !fonts.load) return;
  Promise.all([
    fonts.load('14px "Herdr JetBrainsMono Nerd Font Mono"'),
    fonts.ready,
  ])
    .then(() => {
      if (!term || connectedTerminalId !== terminalKey) return;
      applyTerminalFont();
      if ((shouldFitFocusedWebTerminal() || options.fitToBrowser) && applyBrowserTerminalSize()) {
        connectTerminal();
        return;
      }
      fitTerminalSurface();
    })
    .catch(() => {});
}
function applyTerminalLinks() {
  if (term && typeof term.setLinksEnabled === "function")
    term.setLinksEnabled(options.terminalLinks !== false);
}
// Threshold below which a single frame is written immediately to the terminal renderer
// instead of waiting for the next requestAnimationFrame. Small frames (a
// few lines of output, a cursor move) have negligible render cost and the
// RAF delay adds ~16ms of latency for no benefit. Above the threshold we
// coalesce bursts to avoid overwhelming the renderer.
const IMMEDIATE_WRITE_THRESHOLD = 8192;
// Frames above this size are likely full-screen repaints from the backend
// (the initial attach frame). wterm renders these in 12ms time-slices with
// setTimeout(0) between slices, and each slice triggers a browser paint of
// the partially-parsed screen. We keep the loading overlay visible until
// the write callback fires so the user sees a single clean reveal.
const LARGE_FRAME_THRESHOLD = 32768;

// Shared chunked input/paste store (shared/terminal_input.js): owns the
// byte queue, buffered-amount backpressure, and the paste frame. This
// bundle wires it to the live socket, the mouse-report stripper, and the
// paste progress DOM. The null check keeps harnesses that load
// terminal.js alone on the simple direct-send fallback above.
const terminalInput = globalThis.HerdrTerminalInput
  ? globalThis.HerdrTerminalInput.createTerminalInput({
      ws: () => termWs,
      encode: (s) => inputEncoder.encode(s),
      stripMouseReports: (data) =>
        globalThis.HerdrAppHelpers && globalThis.HerdrAppHelpers.stripTerminalMouseReports
          ? globalThis.HerdrAppHelpers.stripTerminalMouseReports(
              data,
              options.terminalMouseReporting === true,
            )
          : data,
      progress: {
        show: showTerminalPasteProgress,
        update: updateTerminalPasteProgress,
        hide: () => {
          hideTerminalPasteProgress();
          scheduleTerminalLayoutFit();
        },
      },
    })
  : null;
// Set true on WS open, cleared after the first large frame is fully written.
let terminalAttachPending = false;
// Overlay hooks (lens/prompt cards) RAF-coalesce through this flag: one
// notify per paint no matter how many terminal frames landed.
let overlayNotifyPending = false;

// Grid that arrived while the attach socket was still CONNECTING; sent
// once on open instead of tearing the socket down per resize frame.
let pendingTerminalResize = null;

// Reconnect backoff for terminal attach. The browser-to-webui WebSocket
// always opens (webui is the endpoint); an attach failure only surfaces
// when webui closes the socket after the herdr_error frame, or when the
// backend is unreachable and onclose fires. Without backoff, every resize
// frame during a backend outage reattaches at frame cadence (~60/s), and
// each failed cycle schedules another refresh burst: the resize storm.
// Deliberate teardowns (navigation, tab close) null onclose first, so
// they never count as failures. Reset on the first successful data frame.
const TERMINAL_RECONNECT_BASE_MS = 500;
const TERMINAL_RECONNECT_MAX_MS = 8000;
let terminalReconnectNotBefore = 0;
let terminalReconnectDelay = TERMINAL_RECONNECT_BASE_MS;
let terminalReconnectTimer = null;
// Target (session|backend|ws|tab|pane|terminalId) whose attach failed:
// the backoff only gates the SAME target. Navigating to a different pane
// or tab must attach immediately (its backend may be alive).
let terminalReconnectTarget = null;
// Socket of the in-flight backoff-recovery attempt for the failed target.
// While it exists and is still open/connecting, resize frames must not tear
// it down and open a fresh one per frame (that rebuilds the storm inside
// every backoff window). Unlike a boolean flag, a stale reference self-heals:
// once the socket settles (readyState > 1) the gate reopens even if the
// settle callbacks never ran (e.g. a deliberate teardown nulled onclose).
let terminalReconnectAttemptWs = null;

// Monotonic-ish clock for the backoff window. Some embedders/tests run
// this fragment without a `performance` global; Date.now() is a fine
// fallback because only elapsed deltas matter.
function terminalReconnectNow() {
  if (typeof performance !== "undefined" && performance && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

function terminalAttemptInFlight() {
  return !!(
    terminalReconnectAttemptWs &&
    terminalReconnectAttemptWs.readyState <= 1
  );
}

function terminalAttachInBackoff(target) {
  return (
    (terminalReconnectNow() < terminalReconnectNotBefore ||
      terminalAttemptInFlight()) &&
    terminalReconnectTarget === target
  );
}

// Schedules a connectTerminal attempt once the backoff window elapses, so
// recovery does not depend on the next resize/poll event arriving.
function scheduleTerminalReconnect() {
  if (terminalReconnectTimer) clearTimeout(terminalReconnectTimer);
  const delay = terminalReconnectDelay;
  terminalReconnectTimer = setTimeout(() => {
    terminalReconnectTimer = null;
    // Skip if an attempt for the failed target is still settling: its
    // own failure callback re-arms the timer.
    if (terminalReconnectTarget && !terminalAttemptInFlight()) {
      connectTerminal();
    }
  }, delay);
  terminalReconnectNotBefore = terminalReconnectNow() + delay;
  terminalReconnectDelay = Math.min(
    TERMINAL_RECONNECT_MAX_MS,
    terminalReconnectDelay * 2,
  );
}

function noteTerminalAttachFailure(target) {
  terminalReconnectTarget = target;
  terminalReconnectAttemptWs = null;
  scheduleTerminalReconnect();
}

function noteTerminalAttachSuccess() {
  terminalReconnectTarget = null;
  terminalReconnectAttemptWs = null;
  terminalReconnectDelay = TERMINAL_RECONNECT_BASE_MS;
  if (terminalReconnectTimer) {
    clearTimeout(terminalReconnectTimer);
    terminalReconnectTimer = null;
  }
}

// Attach watchdog. Nothing on the browser side guarantees the attach
// makes progress: a relay that stops forwarding or a silent stall between
// WS open and the first data frame left the "Connecting panel" overlay
// up forever. The watchdog closes the stalled socket and drives the
// existing failure flow (failed overlay + backoff reconnect).
// 15s > the server's own 10s handshake deadline in terminal_hub.rs, so a
// healthy attach that beats the server's budget always clears it first.
const TERMINAL_ATTACH_TIMEOUT_MS = 15000;
let terminalAttachWatchdogTimer = null;

function cancelTerminalAttachWatchdog() {
  if (terminalAttachWatchdogTimer) {
    clearTimeout(terminalAttachWatchdogTimer);
    terminalAttachWatchdogTimer = null;
  }
}

function armTerminalAttachWatchdog(ws, target) {
  cancelTerminalAttachWatchdog();
  terminalAttachWatchdogTimer = setTimeout(() => {
    terminalAttachWatchdogTimer = null;
    if (termWs !== ws || connectedTerminalId !== target) return;
    // Same failure bookkeeping as a server-side stall close, so the
    // overlay lands on the reconnect card and the backoff gates the
    // retry instead of an immediate reconnect storm.
    noteTerminalAttachFailure(target);
    setTerminalLoading(true, "failed");
    try {
      ws.onclose = null;
      ws.close();
    } catch (e) {}
    termWs = null;
    connectedTerminalId = null;
    connectedSize = "";
  }, TERMINAL_ATTACH_TIMEOUT_MS);
}

function enqueueTerminalFrame(data) {
  // Attach frame path: the first frame after connecting is a full-screen
  // repaint from the backend (50KB-425KB depending on terminal size).
  // wterm renders it in 12ms time-slices with setTimeout(0) between
  // slices, and each slice triggers a browser paint of the partially-parsed
  // screen -> the "line-by-line refresh" effect.
  // We queue it via RAF and use the write callback to reveal only when done.
  const isAttachFrame = terminalAttachPending && frameSize(data) >= LARGE_FRAME_THRESHOLD;
  if (isAttachFrame) {
    // Don't clear terminalAttachPending here; flushTerminalFrames uses it
    // to decide whether to suppress the loading overlay until write completes.
    terminalWriteQueue.push({ terminalId: connectedTerminalId, data });
    if (terminalWriteFlushPending) return;
    terminalWriteFlushPending = true;
    requestAnimationFrame(flushTerminalFrames);
    return;
  }
  // Clear the attach flag for small initial frames (e.g. empty terminal)
  if (terminalAttachPending) {
    terminalAttachPending = false;
    setTerminalLoading(false);
  }
  // Fast path: when no flush is pending and the frame is small, write it
  // directly. This avoids the requestAnimationFrame round-trip (~16ms) for
  // the common case of a few characters or a cursor move.
  if (
    !terminalWriteFlushPending &&
    terminalWriteQueue.length === 0 &&
    term &&
    frameSize(data) <= IMMEDIATE_WRITE_THRESHOLD
  ) {
    writeTerminalFrame(data);
    clearDismissedWorkingForTerminal(state.terminalId);
    scheduleOverlayNotify();
    return;
  }
  terminalWriteQueue.push({ terminalId: connectedTerminalId, data });
  if (terminalWriteFlushPending) return;
  terminalWriteFlushPending = true;
  requestAnimationFrame(flushTerminalFrames);
}
// Overlay hooks (chat lens, prompt cards) re-read the live bridge, so they
// must run AFTER the write landed. RAF-coalescing bounds the work to one
// re-read per frame regardless of how many terminal frames arrived in the
// same tick (the backend chunks streaming into <=1KB WS messages, so bursts
// can mean dozens of fast-path writes per paint).
function scheduleOverlayNotify() {
  if (overlayNotifyPending) return;
  overlayNotifyPending = true;
  requestAnimationFrame(() => {
    overlayNotifyPending = false;
    if (globalThis.HerdrLens && globalThis.HerdrLens.isActive())
      globalThis.HerdrLens.onTerminalFrame();
    if (globalThis.HerdrPromptCards) globalThis.HerdrPromptCards.evaluate();
  });
}
function frameSize(data) {
  return typeof data === "string" ? data.length : data.length;
}
function flushTerminalFrames() {
  terminalWriteFlushPending = false;
  if (!terminalWriteQueue.length || !term) return;
  const terminalId = connectedTerminalId;
  const frames = takeTerminalFrames(terminalId);
  if (!frames.length) return;
  const data = coalesceTerminalFrames(frames);
  // Check if any frame in this batch was an attach frame
  const isAttachBatch = terminalAttachPending && frameSize(data) >= LARGE_FRAME_THRESHOLD;
  if (isAttachBatch) {
    terminalAttachPending = false;
    writeTerminalFrame(data, () => {
      clearDismissedWorkingForTerminal(state.terminalId);
      // Wait one RAF so wterm renders the complete screen before revealing
      requestAnimationFrame(() => {
        setTerminalLoading(false);
        scrollTerminalToBottom(false);
        focusTerminal();
      });
    });
    // Chat lens re-reads the live bridge AFTER the write so the transcript
    // view reflects the bytes that just landed (reading before the write
    // would show the pre-write grid).
    scheduleOverlayNotify();
    return;
  }
  // Clear attach flag if it was set but the coalesced frame ended up small
  if (terminalAttachPending) {
    terminalAttachPending = false;
    setTerminalLoading(false);
  }
  writeTerminalFrame(data);
  clearDismissedWorkingForTerminal(state.terminalId);
  scheduleOverlayNotify();
}
function flushTerminalFramesFor(terminalId) {
  if (!terminalWriteQueue.length || !term || !terminalId) return;
  const frames = takeTerminalFrames(terminalId);
  if (!frames.length) return;
  writeTerminalFrame(coalesceTerminalFrames(frames));
  clearDismissedWorkingForTerminal(terminalId);
}
function takeTerminalFrames(terminalId) {
  const frames = [];
  const remaining = [];
  for (const frame of terminalWriteQueue) {
    if (frame.terminalId === terminalId) frames.push(frame.data);
    else remaining.push(frame);
  }
  terminalWriteQueue = remaining;
  return frames;
}
function coalesceTerminalFrames(frames) {
  if (frames.every((frame) => typeof frame === "string")) return frames.join("");
  const bytes = frames.map((frame) => typeof frame === "string" ? inputEncoder.encode(frame) : frame);
  const size = bytes.reduce((sum, frame) => sum + frame.length, 0);
  const merged = new Uint8Array(size);
  let offset = 0;
  for (const frame of bytes) {
    merged.set(frame, offset);
    offset += frame.length;
  }
  return merged;
}

function terminalCellHeight() {
  return Math.max(1, term && typeof term.rowHeight === "function" ? term.rowHeight() : 17);
}
function terminalUsesNormalBuffer() {
  return !term || typeof term.usesNormalBuffer !== "function" || term.usesNormalBuffer();
}
// True when the attached program owns the wheel via SGR mouse tracking,
// regardless of buffer. Mirrors the adapter's own gate so both wheel
// listeners stay in agreement about who owns the event.
function termWheelForwardedToProgram() {
  return !!(term && typeof term.wheelForwardedToProgram === "function" && term.wheelForwardedToProgram());
}
function terminalWheelLines(e) {
  const rowHeight = terminalCellHeight();
  const stepLines = Math.max(1, Number(options.scrollLines) || 1);
  if (e.deltaMode === 1) return e.deltaY > 0 ? stepLines : -stepLines;
  if (e.deltaMode === 2) return e.deltaY > 0 ? (state.termRows || 30) : -(state.termRows || 30);
  terminalWheelDeltaPixels += e.deltaY;
  if (Math.abs(terminalWheelDeltaPixels) < rowHeight) return 0;
  const steps = Math.trunc(terminalWheelDeltaPixels / rowHeight);
  terminalWheelDeltaPixels -= steps * rowHeight;
  return steps * stepLines;
}
function scrollTerminalLines(lines) {
  if (!term || !Number.isFinite(lines) || lines === 0) return false;
  if (state.backendMode === "builtin") {
    // The program owns the viewport when it tracks the mouse (SGR) or holds
    // the alt screen. Local scrollback would show stale repaint history
    // instead of the program's own viewport, so yield: touch scroll relies
    // on this too, and the adapter forwards wheel events to the program.
    if (termWheelForwardedToProgram() || !terminalUsesNormalBuffer()) return false;
    try {
      term.scrollLines(Math.trunc(lines));
      setTerminalFollowPaused(!terminalAtBottom());
      return true;
    } catch (e) {
      return false;
    }
  }
  if (sendBackendScroll(lines)) {
    updateTerminalScrollbackEstimate(lines);
    return true;
  }
  if (!terminalUsesNormalBuffer()) return false;
  try {
    term.scrollLines(Math.trunc(lines));
    setTerminalFollowPaused(!terminalAtBottom());
    return true;
  } catch (e) {
    return false;
  }
}
function updateTerminalScrollbackEstimate(lines) {
  const count = Math.max(1, Math.abs(Math.trunc(lines)));
  terminalScrollbackOffsetEstimate = Math.max(
    0,
    terminalScrollbackOffsetEstimate + (lines < 0 ? count : -count),
  );
  setTerminalFollowPaused(terminalScrollbackOffsetEstimate > 0);
}
function sendBackendScroll(lines) {
  if (state.backendMode === "builtin") return false;
  if (!termWs || termWs.readyState !== 1 || !Number.isFinite(lines) || lines === 0) return false;
  try {
    const message = JSON.stringify({
      type: "scroll",
      direction: lines < 0 ? "up" : "down",
      lines: Math.max(1, Math.abs(Math.trunc(lines))),
    });
    termWs.send(message);
    return true;
  } catch (e) {
    return false;
  }
}
function sendBackendTail() {
  let sent = false;
  for (let i = 0; i < 120; i += 1) {
    sent = sendBackendScroll(200) || sent;
  }
  return sent;
}
function handleTerminalWheel(e) {
  if (e.ctrlKey || e.metaKey) return;
  // Builtin backend: the shared adapter owns wheel behavior whenever the
  // program enabled SGR mouse tracking (either buffer) or the alt screen
  // holds the viewport, so never consume. External backends still scroll
  // through their server-side buffer.
  // The SGR check must run on the NORMAL buffer too: inline TUIs (jcode,
  // tmux `mouse on`) never enter the alt screen, and before this gate they
  // scrolled stale local repaint history instead of the program viewport.
  if (
    state.backendMode === "builtin" &&
    (termWheelForwardedToProgram() || !terminalUsesNormalBuffer())
  )
    return;
  const lines = terminalWheelLines(e);
  if (!lines) {
    e.preventDefault();
    e.stopImmediatePropagation();
    return;
  }
  const signedLines = lines > 0 ? Math.max(1, Math.ceil(lines)) : Math.min(-1, Math.floor(lines));
  if (!scrollTerminalLines(signedLines)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}
function handleTerminalTouchStart(e) {
  terminalTouchLastY = e.touches && e.touches.length === 1 ? e.touches[0].clientY : null;
}
function handleTerminalTouchMove(e) {
  if (!e.touches || e.touches.length !== 1 || terminalTouchLastY === null) return;
  const y = e.touches[0].clientY;
  const deltaY = terminalTouchLastY - y;
  terminalTouchLastY = y;
  const lines = deltaY / terminalCellHeight();
  const signedLines = lines > 0 ? Math.max(1, Math.ceil(lines)) : Math.min(-1, Math.floor(lines));
  if (!scrollTerminalLines(signedLines)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}
function handleTerminalTouchEnd() {
  terminalTouchLastY = null;
}

function terminalAtBottom() {
  try {
    if (term && typeof term.atBottom === "function") return term.atBottom();
    return true;
  } catch (e) {
    return true;
  }
}
function setTerminalFollowPaused(paused) {
  terminalScrollbackOffsetEstimate = paused ? terminalScrollbackOffsetEstimate : 0;
  const button = el("terminalFollowButton");
  if (!button) return;
  button.hidden = !paused;
  button.setAttribute("aria-hidden", paused ? "false" : "true");
}

// Auto-scroll to bottom after writing new data when the user is
// following (not paused). This keeps the latest output visible while
// preserving manual scrollback positions.
function terminalFollowPaused() {
  const button = el("terminalFollowButton");
  return !!(button && !button.hidden);
}
function maybeAutoScrollToBottom() {
  if (terminalFollowPaused() || terminalScrollbackOffsetEstimate > 0) return;
  try { term.scrollToBottom(); } catch (e) {}
}
function followTerminalAfterWrite() {
  requestAnimationFrame(maybeAutoScrollToBottom);
}
function writeTerminalFrame(data, onDone) {
  const finish = onDone
    ? () => { onDone(); }
    : () => { followTerminalAfterWrite(); };
  // For large frames (the initial attach repaint), use the write callback
  // to know when the terminal renderer finishes parsing. This avoids the caller
  // revealing the terminal while wterm render queue is still in its
  // 12ms time-slice loop, which would show partial renders.
  if (onDone) {
    try { term.write(data, finish); return; }
    catch (e) { term.write(data); finish(); return; }
  }
  try {
    term.write(data, finish);
  } catch (e) {
    term.write(data);
    finish();
  }
}
function scrollTerminalToBottom(focus = true) {
  sendBackendTail();
  setTerminalFollowPaused(false);
  try {
    if (term) term.scrollToBottom();
  } catch (e) {}
  if (focus) focusTerminal(true);
}
function modalOpen() {
  const staticModals = [
    "settingsModal",
    "workspaceCreateModal",
    "worktreeCreateModal",
    "worktreeOpenModal",
    "searchPalette",
    "questionModal",
  ];
  if (staticModals.some((id) => {
    const m = el(id);
    return m && m.style.display && m.style.display !== "none";
  })) return true;
  // The session manager opens with display:block, not grid, and the
  // directory picker root never sets inline display at all; both own
  // the keyboard while up, so global terminal shortcuts must pause
  // behind them too. The picker check is class-based: the node exists
  // only while open, and requiring the backdrop class keeps this honest
  // on DOM stubs that answer any id query.
  const sessionManager = el("sessionManager");
  if (sessionManager && sessionManager.style.display === "block") return true;
  const picker = document.getElementById("directoryPickerModal");
  return !!(picker && picker.classList && picker.classList.contains("directory-picker-backdrop"));
}
function preserveActiveElementFocus() {
  const active = document.activeElement;
  if (!active || active === document.body) return false;
  if (active.isContentEditable) return true;
  return !!active.closest("input, select, textarea, button, [role='button']");
}
// Whether the terminal surface may take keyboard focus right now. The
// lens overlay covers the terminal while the Chat view is open, so a
// focusTerminal() landing then would put typing and paste back on the
// hidden terminal instead of the lens scroller / composer the user sees.
// The wterm textarea lives inside the same shell, so a caret parked there
// is exactly the "I type in chat and it goes to the terminal" bug.
function terminalFocusBlocked() {
  return !!(globalThis.HerdrLens && globalThis.HerdrLens.isActive && globalThis.HerdrLens.isActive());
}
function focusTerminal(force = false) {
  if (
    state.editingTab ||
    state.editingWorkspace ||
    modalOpen() ||
    terminalFocusBlocked() ||
    (!force && preserveActiveElementFocus()) ||
    !term
  )
    return;
  try {
    term.focus();
  } catch (e) {}
}
// Called after paste, resize, connect, or layout changes to ensure the
// terminal surface fits its shell. This is the only place layout reads
// should happen -- never on every data frame.
function scheduleTerminalLayoutFit() {
  if (terminalFramePending) return;
  terminalFramePending = true;
  requestAnimationFrame(() => {
    terminalFramePending = false;
    fitTerminalShell();
    fitTerminalSurface();
    focusTerminal();
  });
}
async function copySelection() {
  const text = term && term.getSelection ? term.getSelection() : "";
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }

  return true;
}
async function pasteClipboard() {
  let text = "";
  try {
    text = await navigator.clipboard.readText();
  } catch (e) {
    text = prompt("Paste text") || "";
  }
  if (text) sendPasteToTerminal(text);
}
function sendInputData(data, inputOptions = {}) {
  if (terminalInput) return terminalInput.sendInputData(data, inputOptions);
  if (!termWs || termWs.readyState !== 1 || !data) return;
  const bytes = inputEncoder.encode(data);
  if (bytes.length) termWs.send(bytes);
}

// Chunked input queue + paste frame live in shared/terminal_input.js
// (HerdrTerminalInput). The paste progress UI stays here: it owns the
// shell's DOM nodes and the post-paste layout fit.
function sendPasteToTerminal(text) {
  if (terminalInput) return terminalInput.sendPaste(text);
  if (!termWs || termWs.readyState !== 1 || !text) return;
  const bytes = inputEncoder.encode(String(text || "").replace(/\r\n|\r/g, "\n"));
  if (bytes.length) termWs.send(bytes);
}
function showTerminalPasteProgress(total) {
  if (pasteProgressHideTimer) {
    clearTimeout(pasteProgressHideTimer);
    pasteProgressHideTimer = null;
  }
  const progress = el("terminalPasteProgress");
  if (progress) progress.hidden = false;
  const shell = el("terminalShell");
  if (shell) shell.classList.add("pasting");
  updateTerminalPasteProgress(0, total);
}
function updateTerminalPasteProgress(done, total) {
  const pct = Math.max(0, Math.min(100, Math.round((Math.max(0, done) / Math.max(1, total)) * 100)));
  const label = el("terminalPasteProgressLabel");
  if (label) label.textContent = pct >= 100 ? "Paste sent" : "Pasting… " + pct + "%";
  // Drive the bar with a scaleX variable so progress updates stay on the
  // compositor instead of triggering layout (width transitions did).
  const bar = el("terminalPasteProgressBar");
  if (bar) bar.style.setProperty("--paste-progress", String(pct / 100));
}
function hideTerminalPasteProgress() {
  if (pasteProgressHideTimer) {
    clearTimeout(pasteProgressHideTimer);
    pasteProgressHideTimer = null;
  }
  const progress = el("terminalPasteProgress");
  if (progress) progress.hidden = true;
  const shell = el("terminalShell");
  if (shell) shell.classList.remove("pasting");
}

function fitTerminalSurface() {
  const cols = state.termCols || 100,
    rows = state.termRows || 30;
  const shell = el("terminalShell");
  if (shell) {
    shell.scrollTop = 0;
    shell.scrollLeft = 0;
  }
  const cell = HerdrTerminalFit.cellSize(term, terminal, { width: 9, height: 20 });
  const cellWidth = cell.width;
  const rowHeight = cell.height;
  const width = Math.ceil(cellWidth * cols);
  const height = Math.ceil(rowHeight * rows);
  const shellHeight = terminalShellInnerHeight(shell);
  if (options.overflow) {
    terminal.style.width = width + "px";
    terminal.style.height = height + "px";
    terminal.style.maxHeight = "";
    terminal.style.minWidth = width + "px";
    terminal.style.minHeight = height + "px";
    terminal.style.overflow = "";
    return;
  }
  // Fill the shell vertically so short terminal content never leaves empty
  // space at the bottom. Grid renegotiation (state.termCols/termRows, see
  // applyBrowserTerminalSize and the shell ResizeObserver) keeps the actual
  // rows in sync with the space, so the surface and the grid always match.
  const visibleHeight = shellHeight > 0 ? shellHeight : height;
  // Align the surface to whole terminal rows. When the shell height is not
  // an exact multiple of the row height, a full-shell surface leaves a
  // sub-row gap at the bottom. wterm's follow-scroll snaps scrollTop to
  // whole rows while the app's scrollToBottom targets the exact bottom, so
  // the two fight on every frame (visible "shaking"). Keeping at most one
  // row of reserved gap at the bottom makes both land on the same value.
  const alignedHeight =
    rows > 0 && rowHeight > 0
      ? Math.min(visibleHeight, Math.floor(visibleHeight / rowHeight) * rowHeight)
      : visibleHeight;
  // Skip style writes that did not change: this runs on resize frames, and
  // redundant writes invalidate style on every frame of a drag.
  const style = terminal.style;
  const heightPx = alignedHeight > 0 ? alignedHeight + "px" : "";
  if (style.width !== "100%") style.width = "100%";
  if (style.height !== heightPx) style.height = heightPx;
  if (style.maxHeight !== heightPx) style.maxHeight = heightPx;
  if (style.minWidth !== "0") style.minWidth = "0";
  if (style.minHeight !== "0") style.minHeight = "0";
  // Don't force overflow:hidden - wterm needs overflow:auto on .terminal for internal scrollback
  // terminal.style.overflow = "hidden";  // REMOVED: breaks wterm scrollTop
  if (lastFitTerminalHeight !== alignedHeight) {
    lastFitTerminalHeight = alignedHeight;
    HerdrTerminalFit.fitTerminalToContainer(terminal, { height: alignedHeight });
  }
}
let lastFitTerminalHeight = -1;
function cssPixels(value) {
  const parsed = Number.parseFloat(value || "0");
  return Number.isFinite(parsed) ? parsed : 0;
}
function terminalShellPadding(shell) {
  if (!shell || typeof getComputedStyle !== "function") return { x: 16, y: 16 };
  const style = getComputedStyle(shell);
  return {
    x: cssPixels(style.paddingLeft) + cssPixels(style.paddingRight),
    y: cssPixels(style.paddingTop) + cssPixels(style.paddingBottom),
  };
}
function terminalShellInnerHeight(shell) {
  if (!shell) return 0;
  const padding = terminalShellPadding(shell);
  return Math.max(0, Math.floor(shell.clientHeight - padding.y));
}
function fitTerminalShell() {
  const shell = el("terminalShell");
  if (!shell) return null;
  const shellStyle =
    typeof getComputedStyle === "function" ? getComputedStyle(shell) : { display: "", visibility: "" };
  const shellRects = typeof shell.getClientRects === "function" ? shell.getClientRects() : null;
  if (
    shellStyle.display === "none" ||
    shellStyle.visibility === "hidden" ||
    (shellRects && shellRects.length === 0)
  )
    return null;
  const rect = shell.getBoundingClientRect();
  return {
    width: Math.max(0, Math.floor(shell.clientWidth || rect.width)),
    height: Math.max(0, Math.floor(shell.clientHeight || rect.height)),
  };
}
function browserTerminalSize() {
  const shell = el("terminalShell");
  if (!shell) return null;
  const shellSize = fitTerminalShell();
  if (!shellSize) return null;
  const padding = terminalShellPadding(shell);
  // Single-pass: fitTerminalShell() already measured the shell box, so compute
  // the grid here instead of routing through HerdrTerminalFit.gridSize(),
  // which re-ran visibleBox (getComputedStyle + getClientRects + clientWidth)
  // on every call.
  const cell = HerdrTerminalFit.cellSize(term, terminal, { width: 9, height: 20 });
  const width = Math.max(0, shellSize.width - padding.x);
  const height = Math.max(0, shellSize.height - padding.y);
  return {
    cols: Math.max(80, Math.floor(width / Math.max(1, cell.width))),
    rows: Math.max(24, Math.floor(height / Math.max(1, cell.height))),
    width: shellSize.width,
    height: shellSize.height,
    cell,
  };
}
function shouldFitFocusedWebTerminal() {
  return !document.hidden;
}
function applyBrowserTerminalSize() {
  const fit = browserTerminalSize();
  if (!fit) return false;
  const changed = state.termCols !== fit.cols || state.termRows !== fit.rows;
  state.termCols = fit.cols;
  state.termRows = fit.rows;
  return changed;
}
function shouldAutoFitDetachedTerminal() {
  if (options.fitToBrowser) return false;
  const fit = browserTerminalSize();
  if (!fit) return false;
  const singlePane = (state.layoutPaneCount || 1) === 1;
  return (
    singlePane &&
    state.layoutCols === state.termCols &&
    state.layoutRows === state.termRows &&
    (fit.cols > state.termCols || fit.rows > state.termRows)
  );
}
function fitFocusedTerminal() {
  if (!state.terminalId || !shouldFitFocusedWebTerminal()) return;
  const fit = browserTerminalSize();
  if (!fit) return;
  if (applyBrowserTerminalSize()) connectTerminal();
  else fitTerminalSurface();
}
const TERMINAL_RESIZE_MIN_INTERVAL_MS = 32;
let terminalResizeFrame = null;
let terminalResizeTimer = null;
let terminalResizeLastAppliedAt = 0;

function terminalResizeNow() {
  return typeof performance !== "undefined" && performance && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function applyScheduledTerminalResize() {
  terminalResizeFrame = null;
  terminalResizeLastAppliedAt = terminalResizeNow();
  // Aux surfaces refit even when the primary is unattached or hidden:
  // the session tree can host aux terminals while state.terminalId is
  // null (dashboard boot, owner showing an editor tab). Their fit is
  // self-contained (grid from the slot box, pty notified per entry).
  if (window.HerdrPaneTerminals && typeof window.HerdrPaneTerminals.fitAll === "function")
    window.HerdrPaneTerminals.fitAll();
  if (!state.terminalId || document.hidden) return;

  // Display/raster changes (cross-monitor moves, fullscreen, zoom) can
  // invalidate cached cell metrics even when the grid itself did not
  // change; detect and revalidate before measuring the new grid (see
  // observeDisplayGeometry at the bottom of this file).
  detectTerminalGeometryDrift();
  applyTerminalGeometryRevalidation();

  const shouldFit =
    options.fitToBrowser ||
    shouldFitFocusedWebTerminal() ||
    shouldAutoFitDetachedTerminal();
  if (!shouldFit) {
    fitTerminalShell();
    fitTerminalSurface();
    return;
  }

  const fit = browserTerminalSize();
  if (!fit) return;
  const changed = state.termCols !== fit.cols || state.termRows !== fit.rows;
  state.termCols = fit.cols;
  state.termRows = fit.rows;
  if (changed) connectTerminal(fit);
  else fitTerminalSurface();
}

function scheduleTerminalResize() {
  // Remember that a resize is wanted even while a frame/timer is already
  // pending: the applied frame may measure before the final layout settles
  // (mid-drag), and without a trailing run the last drag position would be
  // dropped.
  terminalResizeWanted = true;
  if (terminalResizeFrame !== null || terminalResizeTimer !== null) return;
  const elapsed = terminalResizeNow() - terminalResizeLastAppliedAt;
  const delay = Math.max(0, TERMINAL_RESIZE_MIN_INTERVAL_MS - elapsed);
  const queueFrame = () => {
    terminalResizeTimer = null;
    terminalResizeFrame = requestAnimationFrame(() => {
      terminalResizeFrame = null;
      terminalResizeWanted = false;
      applyScheduledTerminalResize();
      if (terminalResizeWanted) scheduleTerminalResize();
    });
  };
  if (delay > 0) terminalResizeTimer = setTimeout(queueFrame, delay);
  else queueFrame();
}

// Revalidate terminal geometry after a display/rasterization change (window
// moved between monitors, fullscreen enter/exit, zoom, GPU raster change).
// wterm 0.5.4 only re-measures its font probe when the probe element itself
// resizes, and its row height is circular (the .term-row probe measures
// var(--term-row-height) it wrote itself). Moving a window between displays
// with different device pixel ratios leaves wterm's --term-cell-width and
// the app's cell caches stale while the renderer lays out with fresh
// geometry: partial bottom rows ("one line overlapping another") and
// follow-scroll oscillation (flicker). Invalidating the caches and running
// one wterm.fit() re-measures the font probe at the new raster and resizes
// the grid only if it actually changed, so the common case is a no-op.
// Minimize+restore healed this by chance: teardown dropped the probe, and
// the re-attach's term.resize() rebuilt the renderer with fresh metrics.
let terminalGeometryInvalidated = false;
function invalidateTerminalGeometry() {
  terminalGeometryInvalidated = true;
  scheduleTerminalResize();
}

function applyTerminalGeometryRevalidation() {
  if (!terminalGeometryInvalidated) return;
  // Nothing attached yet: keep the flag armed; the attach path measures
  // fresh anyway, and the next scheduled tick after attach consumes it.
  if (!term) return;
  terminalGeometryInvalidated = false;
  const wterm = term.wterm;
  // wterm's fit() re-measures its font probe, refreshes --term-cell-width
  // and its internal row height, and re-grids only if its own measurement
  // basis says the grid changed. wterm 0.5.4's fit() is cheap when the
  // grid is unchanged.
  if (wterm && typeof wterm.fit === "function") {
    try { wterm.fit(); } catch (e) {}
    // The app owns the grid (it drives the pty resize), so snap wterm
    // back to the app's cols/rows if fit() re-gridded from its own basis.
    const gridCols = state.termCols || term.cols;
    const gridRows = state.termRows || term.rows;
    if (
      (wterm.cols !== gridCols || wterm.rows !== gridRows) &&
      typeof term.resize === "function"
    ) {
      try { term.resize(gridCols, gridRows); } catch (e) {}
    }
  }
  // Both caches were filled from the previous raster's spans: drop them
  // so the grid/surface math in this tick re-measures.
  if (typeof term.invalidateCellMetrics === "function") term.invalidateCellMetrics();
  if (window.HerdrTerminalFit && window.HerdrTerminalFit.invalidateCellSizeCache)
    window.HerdrTerminalFit.invalidateCellSizeCache();
}

// Cheap per-tick drift check: if wterm's own metrics moved (its probe
// ResizeObserver re-measures on raster/layout changes even when autoResize
// is off) or the rendered row geometry changed, the app's cached cell is
// stale. One computed-style read plus one rect read, both after the
// hidden/attach guards, so the common path costs a couple of checks.
function detectTerminalGeometryDrift() {
  if (terminalGeometryInvalidated || !term) return;
  const host =
    (term && term.element) ||
    (typeof el === "function" && el("terminal")) ||
    null;
  if (!host) return;
  const cached = typeof term.cellSize === "function" ? term.cellSize() : null;
  if (!cached || !(cached.width > 0) || !(cached.height > 0)) return;
  if (typeof getComputedStyle === "function") {
    const liveWidth = parseFloat(
      getComputedStyle(host).getPropertyValue("--term-cell-width")
    );
    if (Number.isFinite(liveWidth) && liveWidth > 0 && Math.abs(liveWidth - cached.width) > 0.25) {
      invalidateTerminalGeometry();
      return;
    }
  }
  const row = host.querySelector ? host.querySelector(".term-row") : null;
  const rect = row && row.getBoundingClientRect ? row.getBoundingClientRect() : null;
  if (rect && rect.height > 0 && Math.abs(rect.height - cached.height) > 0.5)
    invalidateTerminalGeometry();
}
// Cross-module hook: core.js's sidebar toggle refits the terminal grid
// after the shell geometry change. Guarded at the call site, so a missing
// hook (older core.js) is a no-op rather than an error.
globalThis.HerdrScheduleTerminalResize = scheduleTerminalResize;
let terminalResizeWanted = false;

// Window resize and shell resize can fire together during a drag. Both feed
// the same scheduler so an expensive renderer resize happens at most once per
// frame and never more often than the terminal can usefully consume it.
window.addEventListener("resize", scheduleTerminalResize);

// Refit the terminal whenever the shell itself changes size, even when the
// window does not (sidebar toggle, Git drawer / Files browser open-close,
// project dashboard appearing, panel switcher, zoom).
(function observeTerminalShell() {
  const shell =
    (typeof el === "function" && el("terminalShell")) ||
    (typeof document !== "undefined" &&
      document.getElementById &&
      document.getElementById("terminalShell"));
  if (!shell || typeof ResizeObserver !== "function") return;
  const refitAfterShellResize = scheduleTerminalResize;
  const observer = new ResizeObserver(refitAfterShellResize);
  observer.observe(shell);
  // The observer owns refits whenever the shell geometry changes, so render()
  // does not need to re-fit on every refresh (see render.js).
  terminalShellResizeObserverActive = true;
})();

// Display geometry changes: moving a window between monitors (UWQHD@1x ->
// MacBook@2x flips the effective devicePixelRatio), fullscreen transitions,
// zoom, and refocusing a window that was moved while unfocused all change
// rasterization or CSS-px geometry without necessarily resizing the shell.
// wterm 0.5.4 is DPR-blind (no devicePixelRatio anywhere) and its probe
// ResizeObserver only re-measures when the probe's own CSS-px box changes,
// so these transitions leave every cached metric stale until something
// tears the layout down (the accidental minimize+restore heal). Arm the
// revalidation flag on each signal and let the scheduled resize tick do
// the work: one wterm.fit() re-measure, cache drop, and refit - not per-event
// layout thrash.
(function observeDisplayGeometry() {
  // Resolution media query: fires exactly when the effective DPR changes.
  // Re-arm the query after each change: a query built for the initial DPR
  // only reports flips across that one value, so a third display with
  // another DPR (1 -> 2 -> 3) would go unnoticed by a static query.
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    let query = null;
    const armResolutionQuery = () => {
      const next = window.matchMedia(
        "(resolution: " + (window.devicePixelRatio || 1) + "dppx)"
      );
      const onResolutionChange = () => {
        invalidateTerminalGeometry();
        if (query && typeof query.removeEventListener === "function")
          query.removeEventListener("change", onResolutionChange);
        else if (query && typeof query.removeListener === "function")
          query.removeListener(onResolutionChange);
        query = next;
        armResolutionQuery();
      };
      if (typeof next.addEventListener === "function")
        next.addEventListener("change", onResolutionChange);
      else if (typeof next.addListener === "function")
        next.addListener(onResolutionChange);
    };
    try { armResolutionQuery(); } catch (e) {}
  }
  // Fullscreen can cross displays while keeping the window's CSS size.
  if (typeof document !== "undefined" && typeof document.addEventListener === "function")
    document.addEventListener("fullscreenchange", () => invalidateTerminalGeometry());
  // Focus is the user-visible end of a cross-display drag: macOS moves the
  // window unfocused and the geometry settles before focus returns. The
  // existing focus handler fits with cached metrics; this listener arms
  // revalidation so the tick immediately after it re-measures and corrects
  // any drift the move introduced.
  if (typeof window !== "undefined" && typeof window.addEventListener === "function")
    window.addEventListener("focus", () => invalidateTerminalGeometry());
})();
window.addEventListener("focus", () =>
  requestAnimationFrame(fitFocusedTerminal),
);
// External-backend graphics bridge: keep the shell client's focus state
// in sync with the browser window so herdr routes input correctly.
window.addEventListener("focus", () => {
  if (window.HerdrGraphicsBridge) window.HerdrGraphicsBridge.focus(true);
});
window.addEventListener("blur", () => {
  if (window.HerdrGraphicsBridge) window.HerdrGraphicsBridge.focus(false);
});
// window.wsUrl stays a desktop-bundle API (graphics_bridge and the lazy
// pane-terminal surfaces resolve it from the window), but the URL building
// itself lives once in the shared client: the override carries this
// bundle's live session/backend so the socket pins the same context the
// HTTP headers send.
function wsUrl(path) {
  return HerdrHttp.wsUrl(path, {
    session: state.session,
    backend: typeof currentSessionBackend === "function" ? currentSessionBackend() : "",
  });
}
// escapeHtml/escapeAttr come from the shared core (HerdrAppHelpers), which
// app_boot.js loads before the desktop bundle. The hoisted function form
// (not a const) keeps the names visible on window for the lazily loaded
// feature modules that reference them bare (search.js escapeAttr etc.);
// same trick core.js's top-level bundle scope relies on.
function escapeHtml(s) {
  return HerdrAppHelpers.escapeHtml(s);
}
function escapeAttr(s) {
  return escapeHtml(s).replace(/'/g, "&#39;");
}
