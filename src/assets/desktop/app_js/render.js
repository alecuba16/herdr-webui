function render() {
  cleanupWorkingDismissals();
  // Prefer the server-derived maps sent on the snapshot
  // (workspaces_by_id / workspace_counts). With server-filtered tabs the
  // local derivations undercount background workspaces, so they only run
  // when the server maps are absent (legacy multi-call path, old server).
  const wsById =
    state.workspacesById ||
    Object.fromEntries(state.workspaces.map((w) => [w.workspace_id, w]));
  const tabById = Object.fromEntries(
    state.allTabs.concat(state.tabs).map((t) => [t.tab_id, t]),
  );
  // The snapshot maps carry rows the workspace filter dropped. Fold
  // them in (id wins for the row the filter kept): the mixed tree can
  // focus a cross-workspace panel, and the title (D2) plus hover info
  // must resolve its row, not fall back to state.ws.
  if (state.tabsById) {
    for (const [id, row] of Object.entries(state.tabsById)) {
      if (row && typeof row === "object" && !tabById[id]) tabById[id] = row;
    }
  }
  let tabCountsByWorkspace = null;
  if (state.workspaceCounts) {
    tabCountsByWorkspace = new Map(
      Object.entries(state.workspaceCounts).map(([id, counts]) => [
        id,
        (counts && counts.tabs) || 0,
      ]),
    );
  } else {
    tabCountsByWorkspace = new Map();
    for (const tab of state.allTabs)
      tabCountsByWorkspace.set(
        tab.workspace_id,
        (tabCountsByWorkspace.get(tab.workspace_id) || 0) + 1,
      );
  }
  const workspacesHtml = renderSpacesCached();
  // The rename-input queries only matter while a rename is in flight; skip
  // the two querySelector calls on every poll when nothing is being edited.
  const workspaceRenameActive =
    !!state.editingWorkspace &&
    !!document.querySelector(".workspace-rename-input");
  const tabRenameActive =
    !!state.editingTab && !!document.querySelector(".tab-rename-input");
  if (
    workspacesHtml !== lastWorkspacesHtml &&
    !(state.editingWorkspace && workspaceRenameActive) &&
    !(state.editingTab && tabRenameActive)
  ) {
    workspaces.innerHTML = workspacesHtml;
    lastWorkspacesHtml = workspacesHtml;
  }
  const workspaceContextActions = el("workspaceContextActions"),
    workspaceContextHtml = renderWorkspaceContextActions();
  if (
    workspaceContextActions &&
    workspaceContextActions.innerHTML !== workspaceContextHtml
  )
    workspaceContextActions.innerHTML = workspaceContextHtml;
  const agentsHtml = renderAgents(wsById, tabById, tabCountsByWorkspace);
  if (agentsHtml !== lastAgentsHtml) {
    agents.innerHTML = agentsHtml;
    lastAgentsHtml = agentsHtml;
  }
  applySidebarCollapsed();
  syncGitWorkspaceToggle();
  syncFileWorkspaceToggle();
  if (window.HerdrLocationBar) window.HerdrLocationBar.sync();
  // Both of these rebuild static icon markup on every render. Cache the last
  // written string and only touch the DOM when the theme/icon actually
  // changed; innerHTML writes here invalidate the head chrome on every poll.
  const themeHead = el("themeToggleHead");
  if (themeHead) {
    const iconHtml = themeToggleIcon();
    if (lastThemeHeadIcon !== iconHtml) {
      themeHead.innerHTML = iconHtml;
      lastThemeHeadIcon = iconHtml;
    }
  }
  const pane = state.panes.find((p) => p.pane_id === state.pane);
  const tabsHtml = "";
  if (tabsHtml !== lastTabsHtml && !(state.editingTab && tabRenameActive)) {
    tabs.innerHTML = tabsHtml;
    lastTabsHtml = tabsHtml;
    syncNoSleepControls();
  }
  updateTitle(wsById, tabById, tabCountsByWorkspace, pane);
  syncBrowserFavicon();
  syncProjectDashboard();
  syncWorkspaceEmptyLeaf();
  if (state.editingTab) {
    const input = document.querySelector(".tab-rename-input");
    if (input && document.activeElement !== input) {
      input.focus();
    }
  }
  if (state.editingWorkspace) {
    const input = document.querySelector(".workspace-rename-input");
    if (input && document.activeElement !== input) {
      input.focus();
    }
  }
  // Terminal layout fit is driven by the dedicated resize scheduler
  // (scheduleTerminalResize, the shell ResizeObserver, and the layout.updated
  // event). Re-running the fit here forced getComputedStyle + clientHeight +
  // getBoundingClientRect reads on every refresh (every poll/event), which
  // interleaved layout reads with the DOM writes above (layout thrash) and
  // duplicated work the ResizeObserver already does when the DOM actually
  // changes. If no observer is available, keep the old behavior so the
  // terminal still fits on constrained engines.
  if (!terminalShellResizeObserverActive) {
    fitTerminalShell();
    if (typeof fitTerminalSurface === "function") fitTerminalSurface();
  }
  // Gate the pane repaint on the tree signature: render() runs on every
  // poll tick, and the pane pass is idempotent on an unchanged tree, so
  // a signature match means the paint below could only rebuild identical
  // DOM. Direct renderWorkspacePanes callers (adoptions, gestures) keep
  // painting unconditionally.
  const panesModule = window.HerdrWorkspacePanes;
  if (panesModule) {
    if (typeof panesModule.paneTreeSignature === "function") {
      const paneSignature = panesModule.paneTreeSignature();
      if (paneSignature !== lastPaneTreeSignature) {
        lastPaneTreeSignature = paneSignature;
        panesModule.renderWorkspacePanes();
      }
    } else {
      panesModule.renderWorkspacePanes();
    }
  }
  // A group chip rename in flight must survive this repaint: the panes
  // container rebuilds below, and an unguarded repaint would drop the
  // focused input mid-keystroke. The guard mirrors the workspace/tab
  // rename family above (editing state + live input check).
  if (document.querySelector(".pane-group-rename-input")) {
    const input = document.querySelector(".pane-group-rename-input");
    if (input && document.activeElement !== input) input.focus();
  }
  // Click-to-focus wiring is idempotent; the render pass is the reliable
  // first moment #workspacePanes exists with panes inside.
  if (window.HerdrPaneFocus && typeof window.HerdrPaneFocus.wire === "function")
    window.HerdrPaneFocus.wire();
  // The strip workspace picker wires its global listeners once.
  if (window.HerdrPaneWorkspacePicker && typeof window.HerdrPaneWorkspacePicker.wire === "function")
    window.HerdrPaneWorkspacePicker.wire();
  syncRightSidebarRail();
}
// Tracks whether the dedicated shell ResizeObserver owns terminal fitting.
let terminalShellResizeObserverActive = false;
// Last innerHTML written to #themeToggleHead, so render() can skip the
// write when the theme icon did not change.
let lastThemeHeadIcon = null;
// Whether the empty-leaf card already claimed focus during its current
// show. render() reruns on every poll tick; the flag stops each sync
// from stealing focus back from whatever the user opened meanwhile.
let emptyLeafFocused = false;
// Last pane-tree signature seen by render(): a match on the next poll
// tick skips the renderWorkspacePanes repaint.
let lastPaneTreeSignature = null;
// Retired with the singleton card (collector model): kept because the
// vm harnesses reference it when driving syncWorkspaceEmptyLeaf, and the
// reset below is the last write.

function panesByTabIndex() {
  const map = new Map();
  for (const pane of state.panes) {
    pushMapList(map, pane.tab_id, pane);
  }
  return map;
}

window.HerdrDesktopRender = render;
function syncProjectDashboard() {
  const dashboard = el("projectDashboard"),
    shell = el("terminalShell");
  if (!dashboard) return;
  // Zero workspaces is the only show condition: drawers host in the
  // sidebar and never claim the pane slot, so they must not hide the dashboard.
  const showDashboard = state.workspaces.length === 0 && !state.ws;
  dashboard.hidden = !showDashboard;
  if (shell) shell.hidden = showDashboard;
  // Same decision, pane skeleton placement: the dashboard fills the pane
  // slot (strip hidden) instead of sharing the column with empty chrome.
  if (window.HerdrWorkspacePanes && window.HerdrWorkspacePanes.mountDashboardInPane)
    window.HerdrWorkspacePanes.mountDashboardInPane(showDashboard);
  if (!showDashboard) return;
  dashboard.innerHTML = renderProjectDashboard();
}
function syncWorkspaceEmptyLeaf() {
  const emptyLeaf = el("workspaceEmptyLeaf");
  if (!emptyLeaf) return;
  // Collector model: the singleton zero-terminal card retired. Per-leaf
  // empty panel cards (mountEmptyPanelCard in workspace_panes.js) own
  // the empty state now: one card per empty panel, naming its own bound
  // workspace. The old global condition (no route tab, no file/git tab)
  // could not express a mixed tree (empty panel beside a terminal
  // panel), and it fought the per-leaf cards for the content slot. The
  // node stays hidden at its app.html home; mountEmptyLeafInPane's
  // mount path is dead too, kept exported only for the vm harnesses.
  emptyLeaf.hidden = true;
  emptyLeafFocused = false;
}
function renderProjectDashboard() {
  const actionsMenu = window.HerdrActionRegistry.action("actions-menu");
  // Same titles the desktop tooltips get, so the card and the header
  // controls never drift apart on a rebind.
  const openTitle = titleWithWebuiShortcut("Open workspace or worktree", "newWorkspace");
  const menuTitle = titleWithWebuiShortcut(actionsMenu.title, "search");
  return `<div class="project-dashboard-card"><div class="project-dashboard-hero"><h1>Start with a project</h1><p>Open one project first. Less-used actions stay in one menu and the command palette.</p></div><div class="project-dashboard-actions"><button class="project-dashboard-action primary" title="${escapeAttr(openTitle)}" aria-label="${escapeAttr(openTitle)}" onclick="runSearchAction('open-workspace')"><strong>Open workspace or worktree</strong><span>Pick a folder, discover linked worktrees, and open the checkout.</span></button><button class="project-dashboard-action" title="${escapeAttr(menuTitle)}" aria-label="${escapeAttr(menuTitle)}" onclick="openSearchPalette()"><strong>${escapeHtml(actionsMenu.title)}</strong><span>${escapeHtml(actionsMenu.subtitle)}</span></button></div></div>`;
}
function updateTitle(wsById, tabById, tabCountsByWorkspace, pane) {
  // D2 one-indicator rule: the workspace token derives from the ACTIVE
  // TAB's row (route tab), not state.ws. A cross-workspace panel focused
  // in the mixed tree names its owning workspace in the title; the
  // selected-workspace fallback only covers tab-less states.
  const t = tabById[state.tab];
  const tabWorkspaceId = t && t.workspace_id ? t.workspace_id : state.ws;
  const w = wsById[tabWorkspaceId];
  const workspace = w
    ? w.worktree
      ? worktreeDisplayName(w)
      : w.label
    : tabWorkspaceId || state.session || "herdr";
  const panel = t
    ? titlePanelSegment(tabWorkspaceId, t, tabCountsByWorkspace)
    : pane
      ? pane.pane_id
      : "panel";
  // Default panel labels now carry the worktree ("feat/panels 1"), so
  // the leading workspace token would duplicate the label's own head:
  // the title collapses to the label alone in that case, keeping
  // "workspace • panel" for custom names and #N disambiguation.
  const baseTitle = panel.startsWith(`${workspace} `)
    ? panel
    : `${workspace} • ${panel}`;
  // E5: the unread workspace counter rides the title (Orca's title
  // carries the marker count). The plain title is the base so the badge
  // never compounds across refreshes.
  globalThis.herdrAttentionBaseTitle = baseTitle;
  const unread =
    globalThis.HerdrAttentionMarkers && globalThis.herdrAttention
      ? globalThis.herdrAttention.unreadCount()
      : 0;
  document.title = globalThis.HerdrAttentionMarkers
    ? globalThis.HerdrAttentionMarkers.titleWithUnread(baseTitle, unread)
    : baseTitle;
}
function pushMapList(map, key, value) {
  const rows = map.get(key) || [];
  rows.push(value);
  map.set(key, rows);
}
function tabHoverInfo(t, panesByTab) {
  const panes = panesByTab.get(t.tab_id) || [];
  const pane = panes.find((p) => p.pane_id === state.pane) || panes[0];
  // The tooltip must speak the strip's language. A default panel now
  // reads "<worktree> N" there, so when the label already carries the
  // workspace name the hover collapses the workspace line to the raw
  // id suffix; custom names keep the full "Workspace <name> (<id>)"
  // line (the name alone does not spell the origin).
  const label =
    typeof panelDisplayName === "function" ? panelDisplayName(t) : tabTitle(t);
  const foreignWs = t.workspace_id && t.workspace_id !== state.ws ? t.workspace_id : null;
  const wsName = foreignWs ? workspaceHoverName(foreignWs) : "";
  const head = wsName && label.startsWith(`${wsName} `)
    ? `${label} (${foreignWs})`
    : foreignWs
      ? `Workspace ${wsName} (${foreignWs}) · ${label}`
      : label;
  if (!pane) return head;
  const size =
    t.tab_id === state.tab && state.termCols && state.termRows
      ? ` · ${state.termCols}x${state.termRows}`
      : "";
  return `${head} · ${pane.pane_id} · ${pane.terminal_id}${size}`;
}

// The hover's workspace line uses the same friendly name the pane badge
// shows (worktreeDisplayName, else label), so the two surfaces reconcile
// without a mental id-to-name mapping.
function workspaceHoverName(workspaceId) {
  const workspace = (state.workspaces || []).find(
    (candidate) => candidate.workspace_id === workspaceId,
  );
  if (!workspace) return workspaceId;
  return (
    (typeof worktreeDisplayName === "function" &&
      worktreeDisplayName(workspace)) ||
    workspace.label ||
    workspaceId
  );
}
function renderSpaces() {
  const groups = new Map(),
    usedParents = new Set(),
    linkedIds = new Set();
  for (const w of state.workspaces) {
    if (!isLinkedWorktree(w)) continue;
    const k = worktreeGroupKey(w);
    linkedIds.add(w.workspace_id);
    if (!groups.has(k))
      groups.set(k, {
        type: "group",
        key: k,
        label: w.worktree.repo_name || w.label,
        children: [],
        parent: null,
      });
    groups.get(k).children.push(w);
  }
  for (const g of groups.values()) {
    g.parent = findWorktreeParent(g);
    if (g.parent) usedParents.add(g.parent.workspace_id);
  }
  let items = [];
  for (const w of state.workspaces) {
    if (linkedIds.has(w.workspace_id) || usedParents.has(w.workspace_id))
      continue;
    items.push({ type: "single", workspace: w });
  }
  for (const g of groups.values()) items.push(g);
  items = sortWorkspaceItems(items);
  const selectedIndex = items.findIndex((item) =>
    workspaceItemIds(item).includes(state.ws),
  );
  if (selectedIndex > 0) items.unshift(items.splice(selectedIndex, 1)[0]);
  let html = "";
  for (const item of items) {
    if (item.type === "single") {
      html += renderWorkspaceCard(item.workspace, "");
      continue;
    }
    const children = sortGroupChildren(item.children);
    const selectedChildIndex = children.findIndex((w) => w.workspace_id === state.ws);
    if (selectedChildIndex > 0) children.unshift(children.splice(selectedChildIndex, 1)[0]);
    if (!item.parent) html += renderRepoHeader(item);
    if (item.parent)
      html += renderWorkspaceCard(item.parent, "workspace-group-main");
    const selectedChild = children.find((w) => w.workspace_id === state.ws);
    if (selectedChild)
      html += renderWorkspaceCard(selectedChild, "workspace-child selected-pin");
    html += children
      .filter((w) => w.workspace_id !== state.ws)
      .map((w, i, list) =>
        renderWorkspaceCard(
          w,
          "workspace-child " + (i === list.length - 1 ? "last" : ""),
        ),
      )
      .join("");
  }
  return html;
}

function renderSpacesCached() {
  const signature = workspaceSidebarSignature();
  if (signature === lastWorkspacesRenderSignature) return lastWorkspacesRenderedHtml;
  const html = renderSpaces();
  lastWorkspacesRenderSignature = signature;
  lastWorkspacesRenderedHtml = html;
  return html;
}

function workspaceSidebarSignature() {
  // per-row workspaceBranch/worktreeForWorkspace would scan state.worktrees
  // twice per workspace; index once per pass instead. byPath keeps empty
  // keys on purpose: samePath("","") is a match in the original helper,
  // and the signature must not diverge from what the row renders.
  const byId = new Map(),
    byPath = new Map();
  for (const t of state.worktrees || []) {
    if (t.open_workspace_id && !byId.has(t.open_workspace_id))
      byId.set(t.open_workspace_id, t);
    const p = String(t.path || "").replace(/\/+$/, "");
    if (!byPath.has(p)) byPath.set(p, t);
  }
  const wtFor = (w) => {
    const wt = w && w.worktree;
    if (!wt) return null;
    return (
      byId.get(w.workspace_id) ||
      byPath.get(String(wt.checkout_path || "").replace(/\/+$/, "")) ||
      null
    );
  };
  return JSON.stringify({
    session: state.session || "default",
    selected: [state.ws, state.tab, state.pane],
    editing: [state.editingWorkspace, state.editingWorkspaceValue, state.editingTab, state.editingTabValue],
    sort: [options.workspaceSort, state.workspaceOrder],
    shortcuts: [options.globalShortcutPrefix, options.webuiShortcuts || null],
    workspaces: (state.workspaces || []).map((w) => workspaceSidebarRowSignature(w, wtFor)),
    worktrees: (state.worktrees || []).map(worktreeSidebarRowSignature),
    tabs: (state.tabs || []).map(tabSidebarRowSignature),
  });
}

function workspaceSidebarRowSignature(w, wtFor) {
  const wt = (w && w.worktree) || {};
  const match = w && w.worktree ? wtFor(w) : null;
  const branch =
    (match && (match.branch || (match.is_detached ? "detached" : ""))) ||
    state.workspaceBranches[w && w.workspace_id] ||
    "";
  return [
    w && w.workspace_id,
    w && w.label,
    w && w.pane_count,
    statusClass(w && w.agent_status),
    branch,
    wt.is_linked_worktree === true,
    wt.repo_key || "",
    wt.repo_root || "",
    wt.repo_name || "",
    wt.checkout_path || "",
  ];
}

function worktreeSidebarRowSignature(w) {
  return [
    w && w.open_workspace_id,
    w && w.path,
    textValue(w && w.branch),
    textValue(w && w.label),
    w && w.source_repo_key,
    w && w.source_repo_root,
    w && w.source_repo_name,
    w && w.is_prunable,
  ];
}

function tabSidebarRowSignature(t) {
  return [t && t.workspace_id, t && t.tab_id, t && t.label, t && t.number];
}
function selectedWorkspace() {
  return state.workspaces.find((w) => w.workspace_id === state.ws) || null;
}
function selectedWorkspaceRepoPath() {
  const w = selectedWorkspace();
  if (!w) return "";
  if (w.worktree && w.worktree.repo_root) return w.worktree.repo_root;
  return workspacePath(w) || "";
}
function renderWorkspaceContextActions() {
  return "";
}
function selectedWorkspaceActionButtons(w) {
  if (!w) return "";
  const linked = isLinkedWorktree(w);
  const isSelected = w.workspace_id === state.ws;
  const buttons = [];
  // tabindex/role plus the delegated keydown in bindings.js make these
  // spans keyboard-operable: Enter/Space runs the same click path.
  buttons.push(
    `<span class="mini warn" role="button" tabindex="0" data-workspace-action="close" title="${escapeAttr(titleWithWebuiShortcut(`Close ${linked ? "worktree" : "workspace"} and its panels`, "closeWorkspace"))}" onclick="event.preventDefault();event.stopPropagation();runWorkspaceContextAction('close', this, '${escapeAttr(w.workspace_id)}')">✕</span>`,
  );
  if (linked)
    buttons.push(
      `<span class="mini danger" role="button" tabindex="0" data-workspace-action="remove-worktree" title="${escapeAttr(titleWithWebuiShortcut("Remove worktree from disk after confirmation", "removeWorktree"))}" onclick="event.preventDefault();event.stopPropagation();runWorkspaceContextAction('remove-worktree', this, '${escapeAttr(w.workspace_id)}')">🗑</span>`,
    );
  const className = isSelected ? "selected-space-actions" : "space-actions";
  return `<span class="space-actions ${className}">${buttons.join("")}</span>`;
}
function renderRepoHeader(group) {
  return `<div class="repo-header workspace-orphan-header"><span>${escapeHtml(group.label)}</span></div>`;
}
function workspaceItemIds(item) {
  return item.type === "single"
    ? [item.workspace.workspace_id]
    : [
        (item.parent && item.parent.workspace_id) || "",
        ...item.children.map((w) => w.workspace_id),
      ].filter(Boolean);
}
function workspaceOrderIndex(id) {
  const i = state.workspaceOrder.indexOf(id);
  return i < 0 ? 999999 : i;
}
function workspaceItemOrder(item) {
  return Math.min(...workspaceItemIds(item).map(workspaceOrderIndex));
}
function workspacePriority(w) {
  return (
    { blocked: 0, done: 1, unknown: 2, idle: 3, working: 4 }[
      statusClass(w.agent_status)
    ] ?? 2
  );
}
function workspaceItemPriority(item) {
  const all =
    item.type === "single"
      ? [item.workspace]
      : [item.parent, ...item.children].filter(Boolean);
  return Math.min(...all.map(workspacePriority));
}
function sortWorkspaceItems(items) {
  if (options.workspaceSort === "state")
    return items
      .slice()
      .sort((a, b) => workspaceItemPriority(a) - workspaceItemPriority(b));
  if (options.workspaceSort === "drag")
    return items
      .slice()
      .sort((a, b) => workspaceItemOrder(a) - workspaceItemOrder(b));
  return items;
}
function sortGroupChildren(children) {
  if (options.workspaceSort === "state")
    return children
      .slice()
      .sort((a, b) => workspacePriority(a) - workspacePriority(b));
  if (options.workspaceSort === "drag")
    return children
      .slice()
      .sort(
        (a, b) =>
          workspaceOrderIndex(a.workspace_id) -
          workspaceOrderIndex(b.workspace_id),
      );
  return children;
}
function renderWorkspaceCard(w, extraClass) {
  const editing = state.editingWorkspace === w.workspace_id;
  const title = workspaceDisplayTitle(w);
  const label = editing
    ? `<input class="workspace-rename-input" value="${escapeAttr(state.editingWorkspaceValue)}"${inputAttrs("done")} onmousedown="event.stopPropagation()" onclick="event.stopPropagation()" onblur="commitWorkspaceRename('${w.workspace_id}')" oninput="state.editingWorkspaceValue=this.value" onkeydown="workspaceRenameKey(event,'${w.workspace_id}')">`
    : `<span class="label">${escapeHtml(title)}</span>`;
  // Cards drag in every sort mode (D3); workspaceDragAttrs lives with the
  // drag handlers in worktrees.js.
  const drag = workspaceDragAttrs(w.workspace_id);
  const selected = w.workspace_id === state.ws;
  const meta = selected ? selectedSpaceMeta(w) : spaceMeta(w);
  const body = `<div class="space-title"><span>${statusDot(w.agent_status)}</span>${label}${selectedWorkspaceActionButtons(w)}</div><div class="muted space-meta-line">${meta}</div>`;
  if (selected)
    return `<div class="item active ${extraClass || ""}" role="button" tabindex="0" data-workspace-id="${escapeAttr(w.workspace_id)}"${drag} ondblclick="event.preventDefault();event.stopPropagation();startWorkspaceRename('${w.workspace_id}','${escapeAttr(w.label)}')" onkeydown="workspaceCardKeydown(event,'${w.workspace_id}','${escapeAttr(w.label)}',true)">${body}</div>`;
  return `<a class="item ${extraClass || ""}" data-workspace-id="${escapeAttr(w.workspace_id)}" href="${escapeAttr(selectionPath(w.workspace_id))}" target="herdr-selection"${drag} onclick="if(state.editingWorkspace){event.preventDefault();return false}return navigateSelection(event,'${w.workspace_id}')" ondblclick="event.preventDefault();event.stopPropagation();startWorkspaceRename('${w.workspace_id}','${escapeAttr(w.label)}')" onkeydown="workspaceCardKeydown(event,'${w.workspace_id}','${escapeAttr(w.label)}',false)">${body}</a>`;
}

function syncGitWorkspaceToggle() {
  if (!gitUiEnabled()) {
    if (window.HerdrGitUi) window.HerdrGitUi.hide();
    const railGit = el("rightRailGit");
    if (railGit) railGit.remove();
    return;
  }
  const button = el("rightRailGit");
  if (!button) {
    setupRightSidebarRail();
    return;
  }
  const workspace = selectedOrDefaultWorkspace();
  // Warm the rail tint in the background. When git_ui is loaded, the probe
  // fills its view cache and re-syncs; before it loads (git_ui lazy-loads
  // on first open), a shell-side fetch parks the state on the button so the
  // tint shows at boot. Both paths re-use cached results to avoid one fetch
  // per render pass. A non-git folder answers a payload (not_git_repository)
  // rather than an error status, so the boot probe never logs a console 400.
  if (workspace) {
    const cwd = window.HerdrWorkspacePath ? window.HerdrWorkspacePath(workspace) : workspace.cwd || workspace.path || "";
    if (cwd && window.HerdrGitUi && window.HerdrGitUi.probeWorkspaceStatus) {
      window.HerdrGitUi.probeWorkspaceStatus(workspace);
    } else if (cwd && (!state.gitStatusCache || state.gitStatusCache.cwd !== cwd)) {
      state.gitStatusCache = { cwd, pending: true };
      fetch(`/api/git-ui/status?cwd=${encodeURIComponent(cwd)}`)
        .then((res) => res.json())
        .then((payload) => {
          state.gitStatusCache = payload && payload.state ? Object.assign({ cwd }, payload) : { cwd, failed: true };
          syncGitWorkspaceToggle();
        })
        .catch(() => { state.gitStatusCache = { cwd, failed: true }; });
    }
  }
  let status = window.HerdrGitUi && window.HerdrGitUi.workspaceStatus ? window.HerdrGitUi.workspaceStatus(state.ws, workspace) : "unknown";
  // Pre-load fallback: the parked shell-side status feeds the tint until
  // git_ui loads and the probe takes over. Only clean/dirty/conflicts map;
  // a parked nogit payload disables the rail the same way the probe would,
  // and failed lookups leave the rail neutral.
  if (status === "unknown" && state.gitStatusCache && !state.gitStatusCache.pending && !state.gitStatusCache.failed && state.gitStatusCache.cwd === (window.HerdrWorkspacePath ? window.HerdrWorkspacePath(workspace) : "")) {
    if (state.gitStatusCache.state === "clean" || state.gitStatusCache.state === "dirty" || state.gitStatusCache.state === "conflicts")
      status = state.gitStatusCache.state;
    else if (state.gitStatusCache.not_git_repository)
      status = "nogit";
  }
  button.dataset.gitStatus = status;
  const ariaLabel = status === "nogit" ? "No Git repository detected" : "Show or hide Git view";
  const title = status === "nogit" ? "No Git repository detected" : "Show or hide Git view";
  if (typeof button.getAttribute === "function" && button.getAttribute("aria-label") !== ariaLabel)
    button.setAttribute("aria-label", ariaLabel);
  if (button.title !== title) button.title = title;
  button.disabled = status === "nogit";
  syncShellModeButtons();
}

// Reset the desktop window layout to its fresh-boot shape: one pane per
// workspace, no splits, no maximized pane, terminal as the hosted view,
// both sidebars expanded, and no remembered panel/pane selection. The
// per-workspace shell modes and pane trees are client state persisted in
// this browser (herdr-web-workspace-shell, herdr-web-workspace-panes), so
// the reset clears both stores and rebuilds; backend panels, workspaces,
// and agents are untouched. Terminal/editor drafts and git views reload
// from the server on the next open.
async function resetWindowLayout({ skipConfirm = false } = {}) {
  if (!skipConfirm && typeof askQuestion === "function") {
    const ok = await askQuestion({
      title: "Reset window layout?",
      message: "Clears saved panes, splits, panel choices, and the remembered workspace/tab selection in this browser. Workspaces, panels, and agents are untouched.",
      confirmText: "Reset layout",
      danger: true,
    });
    if (!ok) return false;
  }
  // Drop the persisted layout stores first: a reload between here and
  // the in-place rebuild would boot from the same stale layout otherwise.
  try {
    localStorage.removeItem("herdr-web-workspace-shell");
    localStorage.removeItem("herdr-web-workspace-panes");
    localStorage.removeItem("herdr-web-sidebar-collapsed");
    localStorage.removeItem("herdr-web-right-sidebar-collapsed");
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("herdr-session-state:")) localStorage.removeItem(key);
    }
  } catch (e) {}
  state.workspaceShell = {};
  state.workspacePanes = {};
  // Hide the hosted drawers so the column rebuilds from the terminal
  // view; showTerminalShellMode also re-renders and re-fits the surface.
  if (window.HerdrGitUi) window.HerdrGitUi.hide();
  if (window.HerdrFileBrowser) window.HerdrFileBrowser.hide();
  if (window.HerdrSearchPanel) window.HerdrSearchPanel.close();
  if (window.HerdrNotesPanel) window.HerdrNotesPanel.close();
  // Expand both sidebars. The right setter re-stores "0" so the next boot
  // opens expanded (absent now means collapsed); the left one mirrors the
  // toggle's write path. Stock widths come back too: the resize drag is
  // part of the same window layout this reset restores.
  setRightSidebarCollapsedFlag(false);
  sidebarCollapsed = false;
  storeFlag(SIDEBAR_COLLAPSED_KEY, false);
  applySidebarCollapsed();
  resetSidebarWidths();
  showTerminalShellMode({ forceOpen: true });
  if (window.HerdrWorkspacePanes) window.HerdrWorkspacePanes.renderWorkspacePanes();
  if (typeof fitTerminalShell === "function") fitTerminalShell();
  if (typeof fitTerminalSurface === "function") fitTerminalSurface();
  return true;
}
window.resetWindowLayout = resetWindowLayout;

async function loadDesktopFeature(src) {
  if (window.HerdrLoadScript) {
    await window.HerdrLoadScript(src);
    return;
  }
  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.async = true;
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(Error("Failed to load " + src));
    document.body.appendChild(script);
  });
}

function loadDesktopFeatureCss(href) {
  if (window.HerdrLoadCss) {
    window.HerdrLoadCss(href);
    return;
  }
  if (document.querySelector && document.querySelector(`link[href="${href}"]`)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  document.head.appendChild(link);
}

async function ensureGitUiLoaded() {
  if (window.HerdrGitUi) return;
  loadDesktopFeatureCss("/assets/desktop/git-ui.css");
  await loadDesktopFeature("/assets/desktop/directory-picker.js");
  await loadDesktopFeature("/assets/desktop/git-ui.js");
}

// File-history entry point for the file browser context menu. git_ui
// lazy-loads, so this loads the module before opening the history view
// (a center git tab since Phase 3c).
async function showFileHistoryPath(cwd, path) {
  if (!cwd || !path) return;
  try {
    await ensureGitUiLoaded();
  } catch (error) {
    alert(error.message || String(error));
    return;
  }
  if (window.HerdrGitUi && window.HerdrGitUi.openFileHistory)
    window.HerdrGitUi.openFileHistory(encodeURIComponent(cwd), encodeURIComponent(path));
}
window.HerdrShowFileHistory = showFileHistoryPath;

async function ensureFileBrowserLoaded() {
  if (window.HerdrFileBrowser) return;
  loadDesktopFeatureCss("/assets/desktop/file-browser.css");
  await loadDesktopFeature("/assets/desktop/file-browser.js");
}

async function ensureNotesLoaded() {
  if (window.HerdrNotesPanel) return;
  loadDesktopFeatureCss("/assets/desktop/notes.css");
  await loadDesktopFeature("/assets/desktop/notes.js");
}

async function openWorkspaceGitUi(id, options) {
  if (!gitUiEnabled()) return;
  const openOptions = options || {};
  const workspace = selectedOrDefaultWorkspace(id);
  if (!workspace) return;
  try {
    await ensureGitUiLoaded();
  } catch (error) {
    alert(error.message || String(error));
    return;
  }
  if (!openOptions.forceOpen && currentWorkspaceShellMode(id) === "git" && window.HerdrGitUi.isWorkspaceVisible(workspaceShellKey(workspace)) && (!window.HerdrRightSidebar || window.HerdrRightSidebar.isHosted("gitUiPanel"))) {
    // Rail Git already owns this workspace's git side in the column: clicking
    // the active rail button toggles the column (Zed contract).
    if (window.HerdrRightSidebar) window.HerdrRightSidebar.setCollapsed(!window.HerdrRightSidebar.collapsed());
    return;
  }
  // A rail click on a collapsed column expands it (Zed contract); a
  // workspace switch (forceOpen) preserves the global collapse flag.
  if (!openOptions.forceOpen && window.HerdrRightSidebar && window.HerdrRightSidebar.collapsed())
    window.HerdrRightSidebar.setCollapsed(false);
  if (window.HerdrFileBrowser) window.HerdrFileBrowser.hide();
  if (window.HerdrSearchPanel) window.HerdrSearchPanel.close();
  if (window.HerdrNotesPanel) window.HerdrNotesPanel.close();
  rememberWorkspaceShellMode("git", id);
  window.HerdrGitUi.open(workspace, openOptions);
  render();
}

function syncFileWorkspaceToggle() {
  const button = el("rightRailFiles");
  if (!button) {
    setupRightSidebarRail();
    return;
  }
  const workspace = selectedOrDefaultWorkspace();
  const hasPath = !!workspacePath(workspace);
  button.disabled = !hasPath;
  button.title = hasPath ? "Show file browser" : "No workspace or default folder available";
  syncShellModeButtons();
}

async function openWorkspaceFileBrowser(id, options) {
  const openOptions = options || {};
  const workspace = selectedOrDefaultWorkspace(id);
  if (!workspace) return;
  try {
    await ensureFileBrowserLoaded();
  } catch (error) {
    alert(error.message || String(error));
    return;
  }
  if (!openOptions.forceOpen && currentWorkspaceShellMode(id) === "files" && window.HerdrFileBrowser.isWorkspaceVisible(workspace) && (!window.HerdrRightSidebar || window.HerdrRightSidebar.isHosted("fileBrowserPanel"))) {
    // Same toggle contract as the git branch above.
    if (window.HerdrRightSidebar) window.HerdrRightSidebar.setCollapsed(!window.HerdrRightSidebar.collapsed());
    return;
  }
  // Same expand-on-rail-click contract as the git branch above.
  if (!openOptions.forceOpen && window.HerdrRightSidebar && window.HerdrRightSidebar.collapsed())
    window.HerdrRightSidebar.setCollapsed(false);
  if (window.HerdrGitUi) window.HerdrGitUi.hide();
  if (window.HerdrSearchPanel) window.HerdrSearchPanel.close();
  if (window.HerdrNotesPanel) window.HerdrNotesPanel.close();
  rememberWorkspaceShellMode("files", id);
  window.HerdrFileBrowser.open(workspace, openOptions).catch((error) => alert(error.message || String(error)));
  render();
}

// Rail Search opens the embedded search panel in the sidebar column. The
// modal palette stays on the header Actions button and the palette
// shortcut; this wrapper follows the same rail contracts as Files/Git:
// re-click toggles the column collapse, a click on a collapsed column
// expands it, forceOpen (workspace switch) keeps the collapse flag.
async function openWorkspaceSearchPanel(id, options) {
  const openOptions = options || {};
  const workspace = selectedOrDefaultWorkspace(id);
  if (!workspace) return;
  if (window.HerdrSearchPanel && !openOptions.forceOpen && currentWorkspaceShellMode(id) === "search" && window.HerdrSearchPanel.isOpen() && (!window.HerdrRightSidebar || window.HerdrRightSidebar.isHosted("searchPanel"))) {
    if (window.HerdrRightSidebar) window.HerdrRightSidebar.setCollapsed(!window.HerdrRightSidebar.collapsed());
    return;
  }
  if (!openOptions.forceOpen && window.HerdrRightSidebar && window.HerdrRightSidebar.collapsed())
    window.HerdrRightSidebar.setCollapsed(false);
  await window.HerdrSearchPanel.open(id, openOptions);
  render();
}
window.HerdrOpenWorkspaceSearchPanel = openWorkspaceSearchPanel;

// Rail Notes hosts the shared notes panel in the sidebar column. Notes are
// server-wide, so unlike Files/Git/Search there is nothing workspace-scoped
// to resolve: the wrapper exists to follow the same rail contracts (re-click
// toggles the column, collapsed-click expands it, forceOpen preserves the
// collapse flag) and to keep the shell mode bookkeeping consistent.
async function openWorkspaceNotesPanel(id, options) {
  const openOptions = options || {};
  if (window.HerdrNotesPanel && !openOptions.forceOpen && currentWorkspaceShellMode(id) === "notes" && window.HerdrNotesPanel.isOpen() && (!window.HerdrRightSidebar || window.HerdrRightSidebar.isHosted("notesPanel"))) {
    if (window.HerdrRightSidebar) window.HerdrRightSidebar.setCollapsed(!window.HerdrRightSidebar.collapsed());
    return;
  }
  try {
    await ensureNotesLoaded();
  } catch (error) {
    alert(error.message || String(error));
    return;
  }
  if (!openOptions.forceOpen && window.HerdrRightSidebar && window.HerdrRightSidebar.collapsed())
    window.HerdrRightSidebar.setCollapsed(false);
  await window.HerdrNotesPanel.open(id, openOptions);
  render();
}
window.HerdrOpenWorkspaceNotesPanel = openWorkspaceNotesPanel;
function runWorkspaceContextAction(action, button, workspaceId) {
  const w = workspaceId
    ? state.workspaces.find((x) => x.workspace_id === workspaceId)
    : selectedWorkspace();
  if (!w) return;
  if (action === "create-worktree") window.HerdrLocationBar.openDiscoveryCreateForRepo(w.worktree && w.worktree.repo_root ? w.worktree.repo_root : workspacePath(w), workspaceBranch(w));
  else if (action === "open-worktrees") openWorktreesForWorkspace(w, button.dataset.key || "");
  else if (action === "close") closeWorkspace(w.workspace_id);
  else if (action === "remove-worktree") removeWorktree(w.workspace_id);
}
function workspaceDisplayTitle(w) {
  if (!isLinkedWorktree(w)) return w.label;
  return workspaceBranch(w) || worktreeDisplayName(w) || w.label;
}
function spaceMeta(w) {
  return [`${w.pane_count} panes`, spaceChipsHtml(w)].filter(Boolean).join(" ");
}
function selectedSpaceMeta(w) {
  return spaceChipsHtml(w);
}
// Label chip for linked worktrees, branch chip for plain workspaces; empty
// when the source field is absent.
function spaceChipsHtml(w) {
  const wt = worktreeForWorkspace(w);
  const parts = [];
  if (isLinkedWorktree(w)) {
    const label = worktreeCustomLabel(w, wt);
    if (label)
      parts.push(`<span class="chip label"><span class="chip-icon" aria-hidden="true">🏷</span>${escapeHtml(label)}</span>`);
  } else {
    const branch = workspaceBranch(w);
    if (branch)
      parts.push(`<span class="chip branch">${escapeHtml(branch)}</span>`);
  }
  return parts.join(" ");
}
function worktreeCustomLabel(w, wt = worktreeForWorkspace(w)) {
  const label = textValue(w.label || (wt && wt.label));
  if (!label) return "";
  const branch = workspaceBranch(w);
  const folder = pathBasename((wt && wt.path) || (w.worktree && w.worktree.checkout_path));
  if (label === branch || label === folder) return "";
  return label;
}
function isLinkedWorktree(w) {
  return !!(w && w.worktree && w.worktree.is_linked_worktree);
}
function worktreeSourceWorkspaceIds() {
  const idsByKey = new Map();
  for (const w of state.workspaces) {
    if (!w || !w.workspace_id) continue;
    const key = worktreeGroupKey(w);
    if (!idsByKey.has(key) || (w.worktree && !w.worktree.is_linked_worktree))
      idsByKey.set(key, w.workspace_id);
  }
  return [...idsByKey.values()];
}
function worktreeGroupKey(w) {
  // Identity must come from an absolute repo path. The bare repo folder
  // name (repo_name) is display-only: two repos in different parent
  // folders can share it, so using it here merges unrelated projects
  // into one sidebar group. When no path is available the workspace
  // gets a unique per-workspace key instead of a colliding one.
  return (
    (w &&
      w.worktree &&
      (w.worktree.repo_key || w.worktree.repo_root)) ||
    (w && w.workspace_id ? `workspace:${w.workspace_id}` : "")
  );
}
function worktreeRowGroupKey(w) {
  // Rows are discovered per repo, so identity is the absolute source repo
  // path. The bare source_repo_name is display-only and collides across
  // same-named repos in different parent folders.
  return (w && (w.source_repo_key || w.source_repo_root)) || "";
}
function findWorktreeParent(group) {
  // The parent is the open main checkout of the SAME repo, matched by
  // the absolute repo path only. Falling back to a bare workspace-label
  // comparison adopted same-named folders from other projects as the
  // parent, so that fallback is gone.
  const childKey = group.children[0]
    ? worktreeGroupKey(group.children[0])
    : "";
  if (!childKey || childKey.startsWith("workspace:")) return null;
  return (
    state.workspaces.find(
      (w) =>
        w.worktree &&
        !w.worktree.is_linked_worktree &&
        worktreeGroupKey(w) === childKey,
    ) || null
  );
}
function worktreeForWorkspace(w) {
  if (!w.worktree) return null;
  return (
    state.worktrees.find((t) => t.open_workspace_id === w.workspace_id) ||
    state.worktrees.find((t) => samePath(t.path, w.worktree.checkout_path)) ||
    null
  );
}
function samePath(a, b) {
  return (
    String(a || "").replace(/\/+$/, "") === String(b || "").replace(/\/+$/, "")
  );
}
function renderAgents(wsById, tabById, tabCountsByWorkspace) {
  const list = state.agents.slice();
  if (options.agentSortMode !== "off") {
    // Hoist the normalized order out of the comparator: sorting n agents
    // used to rebuild it O(n log n) times via normalizeAgentStatusOrder.
    const order = normalizeAgentStatusOrder(options.agentStatusOrder),
      orderMap = new Map(),
      rankOf = (a) => agentAttentionRank(a, order, orderMap);
    list.sort((a, b) => agentAttentionCompare(a, b, rankOf));
  }
  return list
    .map((a) => renderAgentRow(a, wsById, tabById, tabCountsByWorkspace))
    .join("");
}
function agentAttentionCompare(a, b, rankOf) {
  // rankOf is injected by renderAgents so the normalized order is built once
  // per sort; direct 2-arg callers (tests) fall back to building it here.
  if (!rankOf) {
    const order = normalizeAgentStatusOrder(options.agentStatusOrder),
      orderMap = new Map();
    rankOf = (x) => agentAttentionRank(x, order, orderMap);
  }
  return rankOf(a) - rankOf(b);
}
function agentAttentionRank(a, order, orderMap) {
  const status = isWorkingDismissed(a) ? "idle" : statusClass(a.agent_status);
  const group = ["idle", "working", "blocked", "done"].includes(status)
    ? status
    : "other";
  // orderMap caches the group -> rank lookup so the sort comparator does not
  // rebuild the normalized order array per comparison.
  if (orderMap) {
    let rank = orderMap.get(group);
    if (rank === undefined) {
      rank = order.indexOf(group);
      rank = rank >= 0 ? rank : order.length;
      orderMap.set(group, rank);
    }
    return rank;
  }
  const rank = order.indexOf(group);
  return rank >= 0 ? rank : order.length;
}
function agentToken(cls, value) {
  const s = String(value || "");
  return `<span class="agent-token ${cls}" title="${escapeAttr(s)}">${escapeHtml(s)}</span>`;
}
function renderAgentRow(a, wsById, tabById, tabCountsByWorkspace) {
  const w = wsById[a.workspace_id];
  const repo = w && w.worktree ? parentWorkspaceName(w, wsById) : null;
  const worktree =
    w && w.worktree ? agentWorktreeDisplayName(w) : w ? w.label : a.workspace_id;
  let t = tabById[a.tab_id];
  // Filtered snapshots drop other workspaces' tab rows. The server ships
  // a full tab_id -> label map for exactly this case; a synthetic row with
  // just the label keeps the panel token working. Only named panels ride
  // the fallback: a default label needs the tab's number for the #N token,
  // and the map carries no number, so the synthetic row would render every
  // such panel as #1. Default-label foreign panels keep the pre-fix look
  // (no token), which workspace_counts still counts correctly.
  if (!t && state.tabLabelsById) {
    const label = state.tabLabelsById[a.tab_id];
    if (typeof label === "string" && !isDefaultPanelTitle(label))
      t = { workspace_id: a.workspace_id, label };
  }
  const tab = agentTabLabel(a.workspace_id, t, tabCountsByWorkspace);
  const fullTitle =
    (repo ? `${repo} › ${worktree}` : worktree) + (tab ? ` › ${tab}` : "");
  const titleParts = repo
    ? [
        agentToken("agent-repo", repo),
        `<span class="agent-sep">›</span>`,
        agentToken("agent-worktree", worktree),
      ]
    : [agentToken("agent-worktree", worktree)];
  if (tab)
    titleParts.push(
      `<span class="agent-sep">›</span>${agentToken("agent-panel", tab)}`,
    );
  const label = a.name || a.display_agent || a.agent || a.terminal_id;
  const status = statusClass(a.agent_status);
  const dismissed = isWorkingDismissed(a);
  const displayStatus = dismissed ? "ignored" : status;
  const action =
    status === "working" && options.stuckWorkingEnabled
      ? dismissed
        ? `<span class="mini agent-action" role="button" tabindex="0" title="Show this working agent again" onclick="event.preventDefault();event.stopPropagation();restoreWorkingAgent('${a.workspace_id}','${a.tab_id}','${a.pane_id}','${a.terminal_id || ""}')">Undo</span>`
        : `<span class="mini agent-action" role="button" tabindex="0" title="Locally ignore this stuck working state" onclick="event.preventDefault();event.stopPropagation();dismissWorkingAgent('${a.workspace_id}','${a.tab_id}','${a.pane_id}','${a.terminal_id || ""}')">Dismiss</span>`
      : "";
  const active =
    a.workspace_id === state.ws &&
    a.tab_id === state.tab &&
    a.pane_id === state.pane;
  // E5: unread marker dot on backgrounded agents (Orca's surface
  // marker set, keyed by pane id).
  const markers =
    globalThis.HerdrAttentionMarkers && globalThis.herdrAttention
      ? globalThis.herdrAttention.markersFor(a.workspace_id)
      : { tabs: {}, surfaces: {} };
  const unreadDot = !active && markers.surfaces[a.pane_id] ? `<span class="agent-unread-dot" aria-hidden="true"></span>` : "";
  return `<a class="item ${active ? "active" : ""} ${dismissed ? "agent-dismissed" : ""}" title="${escapeAttr(fullTitle)}" href="${escapeAttr(selectionPath(a.workspace_id, a.tab_id, a.pane_id))}" target="herdr-selection" onclick="return navigateSelection(event,'${a.workspace_id}','${a.tab_id}','${a.pane_id}')"><div class="agent-title">${statusMark(displayStatus, status === "blocked")}${titleParts.join("")}</div><div class="agent-meta">${unreadDot}<span class="agent-status ${displayStatus}">${escapeHtml(displayStatus)}</span><span>•</span><span class="agent-name">${escapeHtml(label)}</span>${action}</div></a>`;
}
function agentWorktreeDisplayName(w) {
  if (!isLinkedWorktree(w)) return worktreeDisplayName(w);
  return worktreeCustomLabel(w) || worktreeDisplayName(w);
}
function agentTabLabel(wsId, t, tabCountsByWorkspace) {
  if (!t) return "";
  const count = tabCountsByWorkspace.get(wsId) || 0;
  // Single-panel workspaces need no disambiguation. With several panels show
  // the custom name, or the panel number when the label is a default like
  // "Shell" (isDefaultPanelTitle treats "Shell"/"Terminal"/"tab N" as defaults).
  if (count <= 1) return "";
  const label = String(t.label || "").trim();
  return isDefaultPanelTitle(label) ? `#${panelNumberLabel(t)}` : label;
}

// The title's panel segment (D15): agentTabLabel disambiguates
// multi-panel workspaces with #N, and every other case must show the
// same visible name the strip shows (panelDisplayName, prefix included on
// a foreign default panel). The raw backend "shell" never reaches the
// window title.
function titlePanelSegment(wsId, t, tabCountsByWorkspace) {
  const disambiguated = agentTabLabel(wsId, t, tabCountsByWorkspace);
  if (disambiguated) return disambiguated;
  if (typeof panelDisplayName === "function") return panelDisplayName(t);
  return tabTitle(t);
}
function pathBasename(path) {
  // Shared core helper; the local copy was a byte-level duplicate. The
  // fallback keeps render.js usable in vm tests that load it standalone
  // without the shared bundle.
  if (globalThis.HerdrAppHelpers && globalThis.HerdrAppHelpers.pathBasename)
    return globalThis.HerdrAppHelpers.pathBasename(path);
  const parts = String(path || "")
    .replace(/\/+$/, "")
    .split("/")
    .filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "";
}
function worktreeDisplayName(w) {
  if (!w) return "worktree";
  const wt = worktreeForWorkspace(w);
  return (
    workspaceBranch(w) ||
    pathBasename((wt && wt.path) || (w.worktree && w.worktree.checkout_path)) ||
    (wt && wt.label) ||
    w.label
  );
}
function parentWorkspaceName(w, wsById) {
  if (!w || !w.worktree) return "workspace";
  // Match the main checkout of the same repo by absolute path only.
  // repo_name (bare folder name) is display-only: same-named repos in
  // different parent folders must never adopt each other as parent, so
  // the old workspace-label fallback is gone.
  const key = w.worktree.repo_key || w.worktree.repo_root;
  if (!key) return w.worktree.repo_name || w.label || "workspace";
  const match = Object.values(wsById).find(
    (x) =>
      x.workspace_id !== w.workspace_id &&
      x.worktree &&
      !x.worktree.is_linked_worktree &&
      (x.worktree.repo_key || x.worktree.repo_root) === key,
  );
  return match ? match.label : w.worktree.repo_name || "workspace";
}
