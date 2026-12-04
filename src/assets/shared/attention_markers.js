(function () {
  // Orca attention minimal port (findings/7 section 5): three-state
  // workspace flag, marker sets keyed by tab/surface, and the pure
  // resolveAgentAttention policy with the exact check order. Coordinator
  // and bot fields exist but stay false: herdr has neither layer.

  function createAttentionMarkers() {
    const workspaceStates = {};
    const tabMarkers = {};
    const surfaceMarkers = {};

    function workspaceState(workspaceId) {
      return workspaceStates[workspaceId] || "read";
    }

    function setWorkspaceState(workspaceId, state) {
      if (workspaceId) workspaceStates[workspaceId] = state;
    }

    function unreadWorkspaces() {
      return Object.keys(workspaceStates).filter(
        (id) => workspaceStates[id] !== "read"
      );
    }

    function unreadCount() {
      return unreadWorkspaces().length;
    }

    function markRead(workspaceId) {
      // A visit clears both flag kinds: unread-raised and unread-user
      // both die on an actual look (Orca's visit semantics).
      if (workspaceId) delete workspaceStates[workspaceId];
    }

    function markersFor(workspaceId) {
      return {
        tabs: tabMarkers[workspaceId] || {},
        surfaces: surfaceMarkers[workspaceId] || {},
      };
    }

    // The policy port. Check order is the contract (findings/7 section 2):
    // muted, coordinator-only, bot-spawned, liveness, admission, then
    // unread-before-delivery. Herdr has no mute list or orchestration yet,
    // so the context hooks answer permissive defaults and the structure is
    // the port.
    function resolveAgentAttention(request, context) {
      const ctx = context || {};
      const isWorkspaceMuted = ctx.isWorkspaceMuted || (() => false);
      const hasLiveSession = ctx.hasLiveSession || (() => true);
      const isSurfaceViewed = ctx.isSurfaceViewed || (() => false);
      const isWorkspaceViewed = ctx.isWorkspaceViewed || (() => false);
      const isWorkspaceActive = ctx.isWorkspaceActive || (() => false);

      const request1 = request || {};
      const workspaceId = String(request1.workspaceId || "");
      if (!workspaceId) return { admitted: false, cause: "unknown-workspace" };
      if (isWorkspaceMuted(workspaceId)) {
        return { admitted: false, cause: "muted-workspace" };
      }
      if (request1.coordinatorOnlyNews) {
        return { admitted: false, cause: "coordinator-only-news" };
      }
      if (request1.botSpawnedNews) {
        return { admitted: false, cause: "bot-spawned-news" };
      }
      const subject = { workspaceId, surfaceKey: request1.surfaceKey };
      if (!hasLiveSession(subject) && !request1.hasFreshActivityEvidence) {
        return { admitted: false, cause: "no-live-session" };
      }
      // Admission only applies when the edge settles a turn: bells never
      // write unread through the policy (they ride the bell path).
      if (request1.settlesTurn) {
        if (isSurfaceViewed(subject)) {
          return {
            admitted: true,
            unread: null,
            delivery: {
              workspaceId,
              surfaceKey: request1.surfaceKey,
              workspaceIsActive: isWorkspaceActive(workspaceId),
            },
          };
        }
      }
      const unread = isWorkspaceViewed(workspaceId)
        ? null
        : {
            workspaceId,
            surfaceKey: request1.surfaceKey,
            reason: request1.reason || "completion",
          };
      return {
        admitted: true,
        unread,
        delivery: {
          workspaceId,
          surfaceKey: request1.surfaceKey,
          workspaceIsActive: isWorkspaceActive(workspaceId),
        },
      };
    }

    // The client edge handler: apply the policy, write markers and the
    // workspace flag, and answer what the title counter needs.
    function applyEdge(request, context) {
      const decision = resolveAgentAttention(request, context);
      if (!decision.admitted || !decision.unread) return decision;
      const { workspaceId, surfaceKey, reason } = decision.unread;
      const workspace = workspaceId;
      if (surfaceKey) {
        const surfaces = (surfaceMarkers[workspace] =
          surfaceMarkers[workspace] || {});
        surfaces[surfaceKey] = reason;
      }
      const request2 = request || {};
      if (request2.tabId) {
        const tabs = (tabMarkers[workspace] = tabMarkers[workspace] || {});
        tabs[request2.tabId] = reason;
      }
      // Settle downward only: an explicit unread-user flag must not be
      // downgraded by a later marker edge.
      if (workspaceStates[workspaceId] !== "unread-user") {
        workspaceStates[workspaceId] = "unread-raised";
      }
      return decision;
    }

    // Read receipt for one surface: drop its markers; the workspace flag
    // clears only when no live marker remains (Orca's last-marker rule).
    function markSurfaceRead(workspaceId, surfaceKey, tabId) {
      if (!workspaceId) return;
      if (surfaceKey && surfaceMarkers[workspaceId]) {
        delete surfaceMarkers[workspaceId][surfaceKey];
      }
      if (tabId && tabMarkers[workspaceId]) {
        delete tabMarkers[workspaceId][tabId];
      }
      const surfaces = surfaceMarkers[workspaceId] || {};
      const tabs = tabMarkers[workspaceId] || {};
      if (!Object.keys(surfaces).length && !Object.keys(tabs).length) {
        // Unknown presence clears nothing; this path runs only on a real
        // read, so the flag may clear.
        delete workspaceStates[workspaceId];
      }
    }

    return {
      workspaceState,
      setWorkspaceState,
      unreadWorkspaces,
      unreadCount,
      markRead,
      markersFor,
      resolveAgentAttention,
      applyEdge,
      markSurfaceRead,
      _state: { workspaceStates, tabMarkers, surfaceMarkers },
    };
  }

  const root = globalThis;
  root.HerdrAttentionMarkers = {
    create: createAttentionMarkers,
    // Title counter: "(N) base", capped display at 99+, integer kept.
    titleWithUnread(base, count) {
      const total = Number(count) || 0;
      if (total <= 0) return base;
      return `(${total > 99 ? "99+" : total}) ${base}`;
    },
  };
})();