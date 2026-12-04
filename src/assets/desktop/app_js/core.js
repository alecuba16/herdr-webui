// Per-session storage helpers come from shared/core.js (HerdrAppHelpers;
// app_boot.js loads it before this bundle). The backend pin used to be a
// single global `herdr-session-backend` value, which leaked the last-used
// backend into every other session: reopening session A after using
// external Herdr in session B made A's first /api/versions request run
// against Herdr while its URL said builtin. Each session keeps its own
// backend pin, and each session+backend pair keeps its own last selection
// (workspace/tab/pane) so Back and session rows restore the exact surface
// the user left, per the no-auto-open-on-startup rule (fresh boot starts
// clean). Bound before `state` below: the state literal reads the default
// session's pin at load time.
const {
  sessionBackendKey,
  sessionStateKey,
  readSessionBackend,
  writeSessionBackend,
  forgetSessionState,
  saveSessionSelection,
  readSessionSelection,
  branchPathSlug,
  normalizeAbsolutePath,
  normalizeOrder,
  normalizeThemeColors,
  resolveTerminalFontFamily,
  textValue,
  resolveWorktreeSource: resolveWorktreeSourceHelper,
  checkedOutWorktreeForBranch: checkedOutWorktreeForBranchHelper,
  worktreeActivityLabel,
  sortWorktreesByRecent,
  validateWorktreeCreate: validateWorktreeCreateHelper,
  buildWorktreeCreateBody,
  createFaviconNotifier,
  terminalPasteInput,
  inputAttrs,
} = globalThis.HerdrAppHelpers;
let state = {
  session: "default",
  sessions: [],
  workspaces: [],
  // Server-derived snapshot maps (see applySessionSnapshot); null until
  // the first snapshot arrives, and null on servers that predate them.
  workspacesById: null,
  workspaceCounts: null,
  // Same map family: full tab_id -> label map, read by renderAgentRow
  // when a filtered snapshot dropped the agent's tab row.
  tabLabelsById: null,
  // Full id -> row maps from the unfiltered snapshot: the pane tree's
  // strips and prune logic resolve bare tab ids through these so rows
  // the workspace filter dropped (cross-workspace trees) survive.
  tabsById: null,
  panesById: null,
  worktrees: [],
  workspaceBranches: {},
  workspaceOrder: [],
  dragWorkspace: null,
  tabs: [],
  allTabs: [],
  panes: [],
  agents: [],
  ws: null,
  tab: null,
  pane: null,
  terminalId: null,
  termCols: null,
  termRows: null,
  fitDefault: false,
  editingTab: null,
  editingTabValue: "",
  editingPaneGroup: null,
  editingPaneGroupValue: "",
  editingPanelPaneId: null,
  editingPanelValue: "",
  editingWorkspace: null,
  editingWorkspaceValue: "",
  workspaceCreateSuggestedLabel: "",
  createWorktreeOriginalSource: "",
  createWorktreeSource: null,
  createWorktreeAutodiscoverTimer: null,
  createWorktreeDefaultPath: "",
  openWorktreeSuggestionLocked: false,
  openWorktreeIncludeRemoteBranches: false,
  // Per-tab layout snapshots keyed by `${workspace_id}/${tab_id}`. Populated
  // by layout.updated events. Used to size the terminal without a per-pane
  // pane.layout round trip.
  layouts: {},
  // Sticky-off switch for the single-request bootstrap (/api/session-snapshot).
  // Starts true so the first refresh tries the one-call path; the first
  // failure (older server without the endpoint, or a proxy hiccup) flips it
  // false and every later refresh uses the legacy multi-call path without
  // re-paying the failed request. Reset on reload.
  snapshotBootstrap: true,
  backendMode: "builtin",
  // Per-session pin (see sessionBackendKey); the boot path calls
  // parseRoute() before this matters, so read the pin for the default
  // session here and let every switch path re-read for its own session.
  sessionBackend: readSessionBackend("default"),
  // True until the first /api/versions response confirms which backend the
  // server defaults to. Browsers used to hardcode a backend here and race
  // loadVersions(); now the server's default (built-in) is authoritative.
  serverBackendConfirmed: false,
  // External herdr install detection from /api/sessions and /api/versions;
  // external sessions are only offered when compatible is true.
  herdrAvailable: false,
  herdrCompatible: false,
  herdrVersion: null,
  // Backend enablement from the server's enabled_backends (settings). A
  // long-lived tab may outlive a settings change that disabled a backend;
  // null means "unknown yet" (older servers) and never gates anything.
  backendsEnabled: { builtin: null, "external-herdr": null },
  // fzf detection from /api/versions (boot probe). null means the versions
  // response has not landed yet; the settings hint waits for it.
  fzfAvailable: null,
  defaultFolder: "",
  workspaceShell: {},
  workspacePanes: {},
};
let term,
  termWs,
  eventWs,
  terminalLinkProvider,
  hiddenTimer,
  refreshTimer,
  connectedTerminalId = null,
  connectedSize = "",
  termScrollBound = false,
  terminalViewportScrollElement = null,
  terminalTouchLastY = null,
  terminalWheelDeltaPixels = 0,
  terminalScrollbackOffsetEstimate = 0,
  audioCtx = null,
  audioUnlocked = false,
  knownAttention = null,
  lastAttentionSound = 0,
  creatingDefaultWorkspace = false,
  refreshSeq = 0,
  terminalFramePending = false,
  lastWorkspacesRenderSignature = "",
  lastWorkspacesRenderedHtml = "",
  lastWorkspacesHtml = "",
  lastAgentsHtml = "",
  lastTabsHtml = "",
  closeChordUntil = 0,
  pasteProgressHideTimer = null,
  terminalWriteQueue = [],
  terminalWriteFlushPending = false,
  shortcutPrefixUntil = 0,
  shortcutPrefixTimer = null,
  searchFramePending = false,
  searchResults = [],
  searchSelectedIndex = 0;
const SIDEBAR_COLLAPSED_KEY = "herdr-web-sidebar-collapsed";
const RIGHT_SIDEBAR_COLLAPSED_KEY = "herdr-web-right-sidebar-collapsed";
// Boot-clean rule: with no stored flag the column starts collapsed, so
// the remembered shell mode alone never expands it at boot or on a
// workspace switch. "0" (set by resetWindowLayout) still boots expanded.
const DEFAULT_GLOBAL_SHORTCUT_PREFIX = "Ctrl+B";
const DEFAULT_WEBUI_SHORTCUTS = {
  search: "Slash",
  help: "Shift+Slash",
  settings: "KeyS",
  sidebar: "KeyB",
  rightSidebar: "KeyQ",
  newWorkspace: "KeyN",
  newPanel: "KeyP",
  openWorktrees: "KeyW",
  createWorktree: "KeyT",
  closePanel: "KeyX",
  closeWorkspace: "Shift+KeyX",
  removeWorktree: "Delete",
  removeWorktreeAlt: "Backspace",
  nextAgent: "KeyA",
  prevAgent: "Shift+KeyA",
  nextWorkspace: "KeyJ",
  prevWorkspace: "KeyK",
  nextPanel: "BracketRight",
  prevPanel: "BracketLeft",
  focusTerminal: "KeyF",
  focusNext: "Period",
  focusPrev: "Comma",
  closePane: "KeyE",
  // Shift+letter keys: the plain letters are Git chord keys (u/g/y/r/i/
  // c/z answer the git drawer first), so cross-scope duplicates here
  // would be ambiguous after the shared prefix and the editor blocks them.
  sessions: "Shift+KeyU",
  terminalTail: "End",
  lensToggle: "Shift+KeyY",
  rightRail: "Shift+KeyV",
  markdownView: "Shift+KeyI",
  notesNew: "Shift+KeyC",
  notesBack: "Shift+KeyZ",
};
const DEFAULT_GIT_SHORTCUTS = globalThis.HerdrAppHelpers.gitShortcutDefaults();
// Bare keys, no prefix: these fire only while the file browser pane is the
// active view, so they can stay single-key unlike the prefixed maps.
const DEFAULT_FILE_BROWSER_SHORTCUTS = {
  filter: "Slash",
  nextMatch: "ArrowDown",
};
const FAST_REFRESH_EVENTS = new Set([
  "pane.closed",
  "pane.exited",
  "tab.closed",
  "workspace.closed",
  "worktree.created",
  "worktree.opened",
  "worktree.removed",
]);
let sidebarCollapsed = storedFlag(SIDEBAR_COLLAPSED_KEY);
function storedRightSidebarCollapsed() {
  try {
    return localStorage.getItem(RIGHT_SIDEBAR_COLLAPSED_KEY) !== "0";
  } catch (_) {
    return true;
  }
}
let rightSidebarCollapsed = storedRightSidebarCollapsed();
// The right_sidebar.js host module reads the collapse state through this
// mirror (module init order differs from this let), so keep it in sync at
// every mutation point.
window.__herdrRightSidebarCollapsed = rightSidebarCollapsed;
function setRightSidebarCollapsedFlag(value) {
  rightSidebarCollapsed = !!value;
  window.__herdrRightSidebarCollapsed = rightSidebarCollapsed;
  storeFlag(RIGHT_SIDEBAR_COLLAPSED_KEY, rightSidebarCollapsed);
  applyRightSidebarCollapsed();
}
let blockingOverlayDepth = 0;
function showBlocking(message) {
  const overlay = document.getElementById("blockingOverlay");
  if (!overlay) return;
  const label = document.getElementById("blockingOverlayLabel");
  if (label) label.textContent = message || "Working...";
  blockingOverlayDepth = Math.max(0, blockingOverlayDepth) + 1;
  overlay.classList.add("show");
  overlay.setAttribute("aria-hidden", "false");
}
function hideBlocking() {
  blockingOverlayDepth = Math.max(0, blockingOverlayDepth - 1);
  if (blockingOverlayDepth > 0) return;
  const overlay = document.getElementById("blockingOverlay");
  if (!overlay) return;
  overlay.classList.remove("show");
  overlay.setAttribute("aria-hidden", "true");
}
function resetBlocking() {
  blockingOverlayDepth = 0;
  const overlay = document.getElementById("blockingOverlay");
  if (!overlay) return;
  overlay.classList.remove("show");
  overlay.setAttribute("aria-hidden", "true");
}
window.showBlocking = showBlocking;
window.hideBlocking = hideBlocking;
window.resetBlocking = resetBlocking;
window.addEventListener("unhandledrejection", () => resetBlocking());
// Tracks the workspace id whose shell mode (terminal/git/files) was last
// applied to the DOM. When refreshOnline finishes for a *different* workspace
// than the one currently shown, the shell surfaces (terminal/git/file panels)
// still reflect the previous workspace. Calling applyWorkspaceShellForSelection
// after render() restores the correct surface for the newly selected workspace.
// Set to null to force a shell sync on the next refreshOnline.
let lastShellWorkspace = null;
// Pane repaint signature for the refresh tail. render() paints the panes
// once per tick already; the calls between it and the tail (shell surface
// swap, connectTerminal) can only move the terminal grid or the workspace,
// so these two values decide whether the tail needs a second paint.
let lastPanePaintWs = null;
let lastPanePaintGrid = null;
let lastPanePaintSession = null;
let noSleepState = { mode: "off", until_ms: null, error: null, supported: true };
let noSleepPollTimer = null;
let noSleepRequestSeq = 0;
const inputEncoder = new TextEncoder();
const browserFavicon = createFaviconNotifier(document);
let browserFaviconError = false;
// refreshSidebarToggleTitles (called by the appliers below) reads the
// `let options` binding that initializes far below; the boot-time
// applySidebarCollapsed() runs before that line evaluates. Until the flag
// flips, the sidebar toggles keep plain titles; afterwards every writer
// path goes through the chord-suffixed tooltip.
let shortcutTooltipsReady = false;
const workspaces = el("workspaces"),
  agents = el("agents"),
  tabs = el("tabs");
applySidebarCollapsed();
const sidebarToggle = el("sidebarToggle");
if (sidebarToggle)
  sidebarToggle.onclick = () => {
    showShortcutHintToast("webuiShortcuts", "sidebar");
    sidebarCollapsed = !sidebarCollapsed;
    storeFlag(SIDEBAR_COLLAPSED_KEY, sidebarCollapsed);
    applySidebarCollapsed();
    syncShortcutTooltips();
    // Refit the terminal grid to the new shell geometry. The shell
    // ResizeObserver also fires, but the explicit schedule covers
    // layouts where the observer missed the change and keeps the
    // original sidebar-toggle intent. Defined in terminal.js, which
    // loads after core.js, so resolve through globalThis at click time.
    if (typeof globalThis.HerdrScheduleTerminalResize === "function")
      globalThis.HerdrScheduleTerminalResize();
  };
// Shared reopen path for the right column: expanding out of terminal
// mode opens the workspace's last hosted view so the column never
// renders empty. Callers keep their own guards and resize scheduling.
function openLastHostedShellView() {
  const mode = typeof resolveHostedShellMode === "function" ? resolveHostedShellMode() : "files";
  if (mode === "git") openWorkspaceGitUi(state.ws, { forceOpen: true });
  else if (mode === "search") openWorkspaceSearchPanel(state.ws, { forceOpen: true });
  else if (mode === "notes") openWorkspaceNotesPanel(state.ws, { forceOpen: true });
  else openWorkspaceFileBrowser(state.ws, { forceOpen: true });
}
const rightSidebarToggle = el("rightSidebarToggle");
if (rightSidebarToggle)
  rightSidebarToggle.onclick = () => {
    showShortcutHintToast("webuiShortcuts", "rightSidebar");
    const expanding = rightSidebarCollapsed;
    setRightSidebarCollapsedFlag(!rightSidebarCollapsed);
    syncShortcutTooltips();
    // The expanded column always hosts a view (Files/Git/Search).
    // Expanding from terminal mode opens the workspace's last hosted
    // view (resolveHostedShellMode) so the column never renders empty.
    if (expanding && currentWorkspaceShellMode() === "terminal") {
      openLastHostedShellView();
      if (typeof globalThis.HerdrScheduleTerminalResize === "function")
        globalThis.HerdrScheduleTerminalResize();
      return;
    }
    if (window.HerdrRightSidebar) window.HerdrRightSidebar.apply();
    if (typeof globalThis.HerdrScheduleTerminalResize === "function")
      globalThis.HerdrScheduleTerminalResize();
  };
// Drag-driven versions of the two toggles above for the width strips
// (bindings.js). Unlike the click handlers they stay silent (no shortcut
// hint toast mid-drag) and return whether the collapsed state actually
// changed, so a drag that expands keeps following the pointer while a
// drag on an already-visible bar does not re-run the expand side effects.
function expandLeftSidebarFromDrag() {
  if (!sidebarCollapsed) return false;
  sidebarCollapsed = false;
  storeFlag(SIDEBAR_COLLAPSED_KEY, sidebarCollapsed);
  applySidebarCollapsed();
  syncShortcutTooltips();
  if (typeof globalThis.HerdrScheduleTerminalResize === "function")
    globalThis.HerdrScheduleTerminalResize();
  return true;
}
function collapseLeftSidebarFromDrag() {
  if (sidebarCollapsed) return false;
  sidebarCollapsed = true;
  storeFlag(SIDEBAR_COLLAPSED_KEY, sidebarCollapsed);
  applySidebarCollapsed();
  syncShortcutTooltips();
  if (typeof globalThis.HerdrScheduleTerminalResize === "function")
    globalThis.HerdrScheduleTerminalResize();
  return true;
}
function expandRightSidebarFromDrag() {
  if (!rightSidebarCollapsed) return false;
  setRightSidebarCollapsedFlag(false);
  syncShortcutTooltips();
  // Same hosted-view contract as the click: a drag-expand out of terminal
  // mode opens the workspace's last view so the column never sits empty.
  if (currentWorkspaceShellMode() === "terminal") {
    openLastHostedShellView();
  }
  if (typeof globalThis.HerdrScheduleTerminalResize === "function")
    globalThis.HerdrScheduleTerminalResize();
  return true;
}
function collapseRightSidebarFromDrag() {
  if (rightSidebarCollapsed) return false;
  setRightSidebarCollapsedFlag(true);
  syncShortcutTooltips();
  if (window.HerdrRightSidebar) window.HerdrRightSidebar.apply();
  if (typeof globalThis.HerdrScheduleTerminalResize === "function")
    globalThis.HerdrScheduleTerminalResize();
  return true;
}
function storedFlag(key) {
  try {
    return localStorage.getItem(key) === "1";
  } catch (_) {
    return false;
  }
}
function storeFlag(key, value) {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch (_) {}
}
function applySidebarCollapsed() {
  const app = el("app"),
    button = el("sidebarToggle");
  if (app) app.classList.toggle("sidebar-collapsed", sidebarCollapsed);
  if (button) {
    button.innerHTML = sidebarToggleHtml();
    refreshSidebarToggleTitles();
  }
  applyRightSidebarCollapsed();
}
function applyRightSidebarCollapsed() {
  const app = el("app"),
    button = el("rightSidebarToggle");
  if (app) app.classList.toggle("right-sidebar-collapsed", rightSidebarCollapsed);
  if (button) {
    button.innerHTML = `<span class="sidebar-toggle-arrow">${rightSidebarCollapsed ? "‹" : "›"}</span>`;
    refreshSidebarToggleTitles();
  }
}
function sidebarAgentStatusCounts() {
  const counts = { blocked: 0, working: 0, idle: 0, done: 0 };
  for (const agent of state.agents || []) {
    const status = isWorkingDismissed(agent) ? "idle" : statusClass(agent.agent_status);
    if (Object.prototype.hasOwnProperty.call(counts, status)) counts[status] += 1;
  }
  return counts;
}
function sidebarToggleHtml() {
  const arrow = `<span class="sidebar-toggle-arrow">${sidebarCollapsed ? "›" : "‹"}</span>`;
  if (!sidebarCollapsed) return arrow;
  const counts = sidebarAgentStatusCounts();
  const badges = [
    ["blocked", counts.blocked],
    ["working", counts.working],
    ["idle", counts.idle],
    ["done", counts.done],
  ]
    .filter(([, count]) => count > 0)
    .map(
      ([status, count]) =>
        `<span class="badge sidebar-count ${status}" title="${count} ${status} agent${count === 1 ? "" : "s"}">${count}</span>`,
    )
    .join("");
  return arrow + (badges ? `<span class="sidebar-counts">${badges}</span>` : "");
}
function appIcon(name) {
  const iconName = String(name || "").replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  return `<span class="app-icon app-icon-${iconName}" aria-hidden="true"></span>`;
}
function syncShellModeButtons() {
  syncRightSidebarRail();
}
window.syncShellModeButtons = syncShellModeButtons;
window.syncGitWorkspaceToggle = syncGitWorkspaceToggle;
function workspacePath(workspace) {
  if (!workspace) return "";
  if (workspace.worktree && workspace.worktree.checkout_path)
    return workspace.worktree.checkout_path;
  if (workspace.cwd) return workspace.cwd;
  if (workspace.path) return workspace.path;
  const pane = (state.panes || []).find(
    (p) => p.workspace_id === workspace.workspace_id,
  );
  return (pane && (pane.foreground_cwd || pane.cwd)) || "";
}
function defaultFolderPath() {
  const exploration = usefulDirectoryDefault(options.explorationDefaultDirectory);
  return exploration || state.defaultFolder || "";
}
function defaultFolderWorkspace() {
  const cwd = defaultFolderPath();
  if (!cwd) return null;
  return { workspace_id: "__default_folder__", label: "Default folder", cwd, default_folder: true };
}
function selectedOrDefaultWorkspace(id = state.ws) {
  return state.workspaces.find((w) => w.workspace_id === id) || defaultFolderWorkspace();
}
window.defaultFolderPath = defaultFolderPath;
window.HerdrWorkspacePath = workspacePath;
// Keyboard users lose their place when a modal closes: focus falls to
// body and the next Tab restarts from the top of the document. Every
// opener-side modal records the focused element before opening and hands
// focus back on close, the same contract the question modal always had.
// The record is keyed per modal id so stacked overlays (picker over a
// modal) restore in the right order, and a vanished opener is skipped
// instead of throwing.
const modalOpeners = new Map();
function rememberModalOpener(id) {
  const active = document.activeElement;
  if (!active || active === document.body) return;
  modalOpeners.set(id, active);
}
function restoreModalOpener(id) {
  const opener = modalOpeners.get(id);
  modalOpeners.delete(id);
  if (opener && document.contains(opener) && typeof opener.focus === "function")
    opener.focus();
}
window.HerdrModalFocus = { rememberModalOpener, restoreModalOpener };
function appRefreshIconButton({ className = "", title = "Refresh", label = "Refresh", spinning = false, onclick = "" } = {}) {
  const classes = ["app-refresh-icon", className, spinning ? "spinning" : ""]
    .filter(Boolean)
    .join(" ");
  const clickAttr = onclick ? ` onclick="${escapeAttr(onclick)}"` : "";
  return `<button class="${escapeAttr(classes)}" title="${escapeAttr(title)}" aria-label="${escapeAttr(label)}"${clickAttr}><span></span></button>`;
}
function showTerminalShellMode(options = {}) {
  rememberWorkspaceShellMode("terminal", state.ws);
  if (window.HerdrGitUi) window.HerdrGitUi.hide();
  if (window.HerdrFileBrowser) window.HerdrFileBrowser.hide();
  if (window.HerdrSearchPanel) window.HerdrSearchPanel.close();
  if (window.HerdrNotesPanel) window.HerdrNotesPanel.close();
  const shell = el("terminalShell");
  if (shell) shell.style.display = "";
  if (typeof render === "function") render();
  if (state.terminalId && !term && window.HerdrTerminalRenderer) connectTerminal();
  fitTerminalShell();
  if (typeof fitTerminalSurface === "function") fitTerminalSurface();
  if (typeof requestAnimationFrame === "function")
    requestAnimationFrame(() => {
      fitTerminalShell();
      if (typeof fitTerminalSurface === "function") fitTerminalSurface();
    });
}
const headTitle = document.querySelector(".head strong");
if (headTitle) {
  const brand = document.createElement("div");
  brand.className = "brand";
  brand.innerHTML =
    '<img src="/favicon.svg" alt=""><div class="brand-text"><span class="brand-title">Herdr</span><span class="brand-subtitle">WebUI</span></div>';
  headTitle.replaceWith(brand);
}
const sectionEl = document.querySelector(".side .section");
if (sectionEl && !el("workspacePane")) {
  const versionsEl = el("versions"),
    workspacesEl = el("workspaces"),
    agentsEl = el("agents"),
    oldAgentsHeader = document.querySelector(".section-header");
  const split = document.createElement("div");
  split.className = "sidebar-split";
  const workspacePane = document.createElement("div");
  workspacePane.id = "workspacePane";
  workspacePane.className = "sidebar-pane workspaces-pane";
  workspacePane.insertAdjacentHTML(
    "beforeend",
    '<div class="section-header">Workspaces</div><div class="workspace-context-actions" id="workspaceContextActions"></div>',
  );
  const workspaceScroll = document.createElement("div");
  workspaceScroll.className = "sidebar-scroll";
  // Keyboard scrolling: the scroller takes focus on click (mousedown) so
  // arrow keys page the list. tabIndex would add it to the natural Tab
  // order BEFORE the rows, stealing focus from them; click-to-focus
  // keeps Tab order intact while making arrows work when the pane is
  // the active region.
  workspaceScroll.tabIndex = -1;
  workspaceScroll.addEventListener("mousedown", () => workspaceScroll.focus());
  workspaceScroll.appendChild(workspacesEl);
  workspacePane.appendChild(workspaceScroll);
  const agentsPane = document.createElement("div");
  agentsPane.className = "sidebar-pane agents-pane";
  agentsPane.innerHTML = '<div class="section-header">Agents</div>';
  const agentsScroll = document.createElement("div");
  agentsScroll.className = "sidebar-scroll";
  agentsScroll.tabIndex = -1;
  agentsScroll.addEventListener("mousedown", () => agentsScroll.focus());
  agentsScroll.appendChild(agentsEl);
  agentsPane.appendChild(agentsScroll);
  if (oldAgentsHeader) oldAgentsHeader.remove();
  const resizeHandle = document.createElement("div");
  resizeHandle.id = "sidebarSplitHandle";
  resizeHandle.className = "sidebar-split-handle";
  resizeHandle.title = "Drag to resize workspace and agents panels";
  resizeHandle.setAttribute("role", "separator");
  resizeHandle.setAttribute("aria-orientation", "horizontal");
  resizeHandle.tabIndex = 0;
  split.appendChild(workspacePane);
  split.appendChild(resizeHandle);
  split.appendChild(agentsPane);
  sectionEl.appendChild(split);
  if (versionsEl) {
    versionsEl.classList.add("side-footer");
    document.querySelector(".side").appendChild(versionsEl);
  }
}
insertMissingHtml("worktreeCreateModal", worktreeCreateModalHtml());
insertMissingHtml("worktreeOpenModal", worktreeOpenModalHtml());
insertMissingHtml("workspaceCreateModal", workspaceCreateModalHtml());
insertMissingHtml("questionModal", questionModalHtml());
const settingsModal = el("settingsModal");
if (settingsModal && !settingsModal.dataset.ux) {
  const modal = settingsModal.querySelector(".modal");
  const heading = modal && modal.querySelector("h2");
  if (modal && heading) {
    const head = document.createElement("div");
    head.className = "settings-head";
    head.innerHTML =
      `<div><h2>Settings</h2><p>Browser-local preferences for terminal, theme, and agent behavior.</p></div><label class="settings-search"><span>Search settings</span><input id="settingsSearch" type="search" placeholder="Search theme, terminal, Git..."${inputAttrs("search")}></label><button class="mini settings-close" id="settingsCloseTop" title="Close (Esc)" aria-label="Close settings"><span aria-hidden="true">✕</span></button>`;
    heading.replaceWith(head);
    const body = document.createElement("div");
    body.className = "settings-body";
    [...modal.querySelectorAll("label.option")].forEach((node) =>
      body.appendChild(node),
    );
    const actions = modal.querySelector(":scope > .modal-actions");
    if (actions) modal.insertBefore(body, actions);
    else modal.appendChild(body);
    el("settingsCloseTop").onclick = () => {
      settingsModal.style.display = "none";
      if (window.HerdrModalDrag) window.HerdrModalDrag.resetByBackdrop(settingsModal);
      if (window.HerdrModalFocus) window.HerdrModalFocus.restoreModalOpener("settingsModal");
    };
  }
  settingsModal.dataset.ux = "1";
}
// The merged modal (section rail + in-modal Help & Shortcuts) lives in
// settings_sections.js, which loads after this file and installs itself.
// core.js only builds the plain modal chrome above.
function insertMissingHtml(id, html) {
  if (!el(id)) document.body.insertAdjacentHTML("beforeend", html);
}
function questionModalHtml() {
  return `
    <div class="modal-backdrop question-modal" id="questionModal" role="dialog" aria-modal="true" aria-labelledby="questionTitle" aria-describedby="questionMessage">
      <div class="modal question-modal-card">
        <div class="settings-head">
          <div>
            <h2 id="questionTitle">Confirm action</h2>
            <p id="questionMessage"></p>
          </div>
          <button class="mini settings-close" id="questionClose" title="Cancel" aria-label="Cancel dialog"><span aria-hidden="true">✕</span></button>
        </div>
        <div class="modal-actions">
          <button type="button" class="tab add" id="questionCancel">Cancel</button>
          <button type="button" class="btn question-confirm" id="questionConfirm">Confirm</button>
        </div>
      </div>
    </div>`;
}
function worktreeCreateModalHtml() {
  return `
    <div class="modal-backdrop" id="worktreeCreateModal" role="dialog" aria-modal="true" aria-labelledby="worktreeCreateTitle">
      <div class="modal">
        <div class="settings-head">
          <div>
            <h2 id="worktreeCreateTitle">Create worktree</h2>
            <p>Creates a linked Git worktree from the selected parent workspace and opens it.</p>
          </div>
          <button class="mini settings-close" id="worktreeCreateClose" title="Close (Esc)" aria-label="Close dialog"><span aria-hidden="true">✕</span></button>
        </div>
        <div class="worktree-open-controls">
          <label>
            <span>Source repo path</span>
            <input id="worktreeCreateSource" placeholder="parent workspace path"${inputAttrs()}>
          </label>
          <div class="worktree-loading" id="worktreeCreateLoading">Discovering worktrees...</div>
        </div>
        <div class="worktree-new">
          <div class="worktree-new-head">
            <strong>Create a new worktree</strong>
            <small>Uses the repo path above. Leave base blank to use the repo default branch.</small>
          </div>
          <form class="worktree-form" id="worktreeCreateForm">
            <div class="worktree-grid">
              <label><span>Branch name</span><input id="worktreeBranch" placeholder="feature/my-branch"${inputAttrs()}></label>
              <label><span>Base branch</span><input id="worktreeBase" placeholder="default branch"${inputAttrs()}></label>
            </div>
            <div class="worktree-grid">
              <label><span>Label</span><input id="worktreeLabel" placeholder="optional"${inputAttrs()}></label>
              <label><span>Checkout path</span><input id="worktreePath" placeholder="backend default if blank"${inputAttrs()}></label>
            </div>
            <label class="option"><input type="checkbox" id="worktreePullBase"><span>Pull base branch before create<small>Runs a fast-forward Git update in the source repo first.</small></span></label>
            <div class="worktree-error" id="worktreeCreateError"></div>
            <div class="worktree-open-footer">
              <button type="button" class="tab add" id="worktreeCreateCancel">Cancel</button>
              <button type="button" class="tab add" id="worktreeCreateRetry" title="Retry the last failed create with the same parameters">Retry</button>
              <button type="submit" class="btn" id="worktreeCreateSubmit">Create and open</button>
            </div>
          </form>
        </div>
      </div>
    </div>`;
}
function worktreeOpenModalHtml() {
  return `
    <div class="modal-backdrop" id="worktreeOpenModal" role="dialog" aria-modal="true" aria-labelledby="worktreeOpenTitle">
      <div class="modal">
        <div class="settings-head">
          <div>
            <h2 id="worktreeOpenTitle">Open workspace or worktree</h2>
            <p>Pick a folder. Git repos show branches and worktrees; normal folders can be opened as workspaces.</p>
          </div>
          <button class="mini settings-close" id="worktreeOpenClose" title="Close (Esc)" aria-label="Close dialog"><span aria-hidden="true">✕</span></button>
        </div>
        <div class="worktree-open-controls">
          <label>
            <span>Folder</span>
            <input id="worktreeDiscoverPath" placeholder="~/Documents/code/repo-or-worktrees"${inputAttrs()}>
          </label>
          <div class="worktree-loading" id="worktreeLoading">Discovering worktrees...</div>
        </div>
        <div class="worktree-open-list" id="worktreeOpenList"></div>
        <div class="worktree-new" id="worktreeNewSection">
          <div class="worktree-new-head">
            <strong id="worktreeNewTitle">Create worktree</strong>
            <small id="worktreeNewHint">Review branch name, base branch, and checkout path, then create and open.</small>
          </div>
          <form class="worktree-form" id="worktreeNewForm">
            <div class="worktree-grid">
              <label><span>Branch name</span><input id="worktreeNewBranch" placeholder="feature/my-branch"${inputAttrs()}></label>
              <label><span>Base branch</span><span class="worktree-base-picker"><input id="worktreeNewBase" list="worktreeBranchOptions" placeholder="default branch"${inputAttrs()}><button type="button" class="mini" id="worktreeFetchRemotes" title="Fetch remote branches and add them to this list">Fetch remotes</button></span></label>
              <datalist id="worktreeBranchOptions"></datalist>
            </div>
            <div class="worktree-grid">
              <label><span>Label</span><input id="worktreeNewLabel" placeholder="optional"${inputAttrs()}></label>
              <label><span>Checkout path</span><input id="worktreeNewPath" placeholder="select base branch or enter branch name"${inputAttrs()}></label>
            </div>
            <label class="option worktree-pull-option"><input type="checkbox" id="worktreeNewPullBase"><span><strong>Update base first</strong><small>Fast-forward only. If the branch diverged, you can continue without pulling.</small></span></label>
            <button class="btn" id="worktreeNewSubmit">Create and open</button>
          </form>
        </div>
        <div class="worktree-new" id="worktreeWorkspaceSection">
          <div class="worktree-new-head">
            <strong>Create workspace</strong>
            <small id="worktreeWorkspaceHint">Opens this folder directly and ignores Git worktrees.</small>
            <label class="worktree-workspace-name"><span>Workspace name</span><input id="worktreeWorkspaceLabel" placeholder="project name"${inputAttrs()}></label>
          </div>
          <div class="worktree-form">
            <button type="button" class="btn" id="worktreeWorkspaceSubmit">Create workspace</button>
          </div>
        </div>
        <div class="worktree-error" id="worktreeOpenError"></div>
        <div class="worktree-open-footer">
          <button type="button" class="app-refresh-icon" id="worktreeOpenRefresh" title="Refresh" aria-label="Refresh worktrees"><span></span></button>
        </div>
      </div>
    </div>`;
}
function workspaceCreateModalHtml() {
  return `
    <div class="modal-backdrop" id="workspaceCreateModal" role="dialog" aria-modal="true" aria-labelledby="workspaceCreateTitle">
      <div class="modal">
        <div class="settings-head">
          <div>
            <h2 id="workspaceCreateTitle">New workspace</h2>
            <p>Pick an existing folder first, then confirm the workspace name.</p>
          </div>
          <button class="mini settings-close" id="workspaceCreateClose" title="Close (Esc)" aria-label="Close dialog"><span aria-hidden="true">✕</span></button>
        </div>
        <form class="worktree-form" id="workspaceCreateForm">
          <label>
            <span>Folder</span>
            <input id="workspaceCreatePath" placeholder="~/Documents/code/project"${inputAttrs()} required>
          </label>
          <label>
            <span>Workspace name</span>
            <input id="workspaceCreateLabel" placeholder="project name"${inputAttrs()} required>
          </label>
          <div class="worktree-error" id="workspaceCreateError"></div>
          <div class="modal-actions">
            <button type="button" class="tab add" id="workspaceCreateCancel">Cancel</button>
            <button class="btn" id="workspaceCreateSubmit">Create workspace</button>
          </div>
        </form>
      </div>
    </div>`;
}
function helpAndShortcutsBodyHtml() {
  // Reference rows derive from the configured maps, so a remap in the
  // shortcut editor (or a rebound prefix) never leaves stale key text
  // here next to the editor's own configured rows (audit W1).
  const wkeys = shortcutMapFor("webuiShortcuts");
  const chord = (action) => escapeHtml(shortcutLabel("webuiShortcuts", action));
  const pair = (a, b) => `${escapeHtml(globalShortcutPrefixLabel())} then ${escapeHtml(shortcutDisplay(wkeys[a]))} / ${escapeHtml(shortcutDisplay(wkeys[b]))}`;
  return `
        <div class="help-shortcut-mount-inner">
        <section class="help-section">
          <h3>Functionality map</h3>
          <p class="settings-note">Main Herdr areas and what each control does.</p>
          <div class="help-grid">
            <div class="help-row"><strong>Sidebar</strong><span>Workspaces show open roots/worktrees; agents list status. Click to open; double-click names to rename. Drag the workspace/agents separator to resize by percent. Colored badges show blocked, done, working, and idle.</span></div>
            <div class="help-row"><strong>Header</strong><span>＋ opens/creates workspace; ? jumps to Help &amp; Shortcuts; gear opens Settings (both live in one modal); moon/theme toggles color mode; sidebar chevron hides/shows navigation. Each sidebar chevron strip also resizes its sidebar: drag it horizontally, press the arrow keys with it focused (±8px), or double-click to restore the stock width.</span></div>
            <div class="help-row"><strong>Panels/Tabs</strong><span>Each pane has a tab strip: click a tab to activate it, double-click a terminal tab to rename, ✕ closes the tab. Editor and git tabs open from the sidebar and can sit beside terminal tabs in any pane.</span></div>
            <div class="help-row"><strong>Panes</strong><span>One view is visible at a time. The label rail above the view lists every panel and group; press a label to switch. Every label chip carries a ✕: it closes the panel (the last one asks whether to close its workspace; cancel keeps the workspace with a fresh empty panel) and a group chip's ✕ dissolves the split back to the rail. Drag a label onto the view: a half-position preview marks where the panel lands, the neighbor panel fills the other half, and the pair becomes a group. Drag more labels in to grow the group at the previewed position. Drag a group member's tab to the location bar to pull it out of the group; a group under two panels dissolves. Double-click a chip in the rail to rename it. The location bar carries the focused pane's controls: + creates a panel in it and ⌕ finds in its editor tab.</span></div>
            <div class="help-row"><strong>Terminal</strong><span>Desktop and mobile terminals use the shared renderer adapter. Settings → Terminal → Renderer switches between the default Ghostty core and the lightweight wterm core and reconnects the current terminal; the Ghostty core renders Kitty graphics images inline, wterm shows a placeholder summary. Wheel, trackpad, touch, and PageUp/PageDown scroll normal scrollback; external Herdr sessions try backend scroll first, built-in sessions use local renderer scrollback, and alternate-screen apps keep their own scroll keys. Tail appears after scrolling up and jumps back to latest output. Links are enabled by default, mouse reporting is opt-in, paste uses bounded WebSocket chunks, and scroll speed is configurable in Settings → Terminal.</span></div>
            <div class="help-row"><strong>Files</strong><span>Files selector opens browser/editor; the current folder row has an Up button; file rows use license-safe type glyphs while folders stay plain except for Git status colors. Header search (⌕, or prefix then /) is the single search entry point for workspaces/worktrees, file names, folder names, and file contents. File/folder and content search run in the backend for the focused workspace/worktree, lazy-load pages, preserve parent folders for path context, and use Settings to enable sections and sort their order. Content results show as grouped files with highlighted match text, match-case and regex options, colored matched-line context, configurable default expanded/collapsed file groups, per-file disclosure arrows, Git-style arrow controls for more context above/below with overlap merging, lazy per-file loading, opening at the matched line with editor highlight, and full-file open. Text files open editable by default with a lock toggle in the toolbar that flips the file to read-only and back; markdown files open read-only as a rendered preview with an eye toggle in the toolbar that flips between the preview and the source view; unsaved edits mark the tab dirty and save with Cmd/Ctrl+S (undo/redo stays free for CodeMirror history); right-click a file tab for context menu actions: Focus, Split, Find, Preview/Source (markdown), Lock, Save, Show history, Reload, Copy path, and Close; line numbers show by default, fold controls work for supported languages, editor find supports match case and regex, replace works while a file is editable (locked files keep replace disabled), and syntax/search colors use shared theme tokens. Search selections, selected files, split panes, and unsaved edit drafts stay attached to each open workspace/worktree while switching panels; closing the workspace/worktree forgets them. Git colors are computed server-side and propagate up directories with priority red deleted, yellow modified, green new.</span></div>
            <div class="help-row"><strong>Git</strong><span>Git selector opens repo tools for diff, stage/unstage, discard, commit modal, commit & push, pull, push with force fallback, tag push option, rebase, conflicts, stash, branches, cleanup, and worktree prune. The location bar's folder chip switches the workspace folder; its worktree chip (linked worktrees) opens a popover that switches the workspace to any checkout of the repository; its branch chip opens a branch popover that switches, creates, and deletes branches. Changes, log, stash, and cleanup use one exclusive segmented toggle; the file filter sits below the action toolbar; cleanup uses the shared broom icon. Git log has sticky scope and column headers while scrolling; selected commits show compact actions for Compare, Tag, Worktree…, Reset, Rebase…, and Clear. Selecting one commit shows a Committed files side preview; choosing a file opens the commit-vs-parent diff.</span></div>
            <div class="help-row"><strong>Worktrees</strong><span>Use the header ＋ button to open/create workspaces and linked worktrees. WebUI no longer opens a workspace automatically on startup; file browser, Git, and workspace/worktree pickers start from the configured default folder when no workspace is selected. Selected workspace rows keep only close/remove actions so the sidebar stays simple.</span></div>
            <div class="help-row"><strong>Search</strong><span>Prefix then / or the header magnifier opens one palette for workspaces, repos, worktrees, labels, agents, panels, file/folder results, and file-content matches. In search, arrows move, Enter opens, Esc closes, Alt+F selects files, Alt+D selects folders, Alt+1/2/3 toggles sections, and Alt+↑/↓ expands content context for the selected match. Content search can be match-case or regex from Settings. Editor find uses Enter/Shift+Enter for next/previous and enables replace controls while the file is editable (locked files keep replace disabled). Running a prefix action also shows a small toast naming the action and its chord, so shortcuts are learned by use; hide it in Settings with Shortcut hint toasts.</span></div>
            <div class="help-row"><strong>Settings</strong><span>Configure shortcuts, terminal font/links/scroll speed, themes, file browser, Git UI, worktree defaults, agent group order, sidebar split percent, and notification/no-sleep behavior.</span></div>
          </div>
        </section>
        <div id="shortcutEditor"></div>
        <div class="help-tour-row"><button type="button" class="btn" id="helpTourButton" onclick="window.HerdrOnboardingTour && window.HerdrOnboardingTour.start()">Replay the tour</button><span class="settings-note">Walk the main areas again with their shortcuts.</span></div>
        <h3 class="shortcut-section-title">Keyboard shortcuts</h3>
        <div class="shortcuts-list">
          <div class="shortcut-row"><kbd id="closeShortcutCurrent">Disabled</kbd><span>Close current Herdr panel. Configure in Settings.</span></div>
          <div class="shortcut-row"><kbd>${escapeHtml(globalShortcutPrefixLabel())}</kbd><span>Open WebUI shortcut prefix overlay. Next shortcut key is handled by WebUI and not sent to terminal. Esc cancels.</span></div>
          <div class="shortcut-row"><kbd>${chord("search")}</kbd><span>Open unified header search for workspaces, repos, agents, panels, files, folders, and file-content matches. Use Alt+F/Alt+D inside the palette to switch file or folder search, Alt+1/2/3 to collapse or expand search sections, and Alt+↑/↓ to expand selected content-match context. In editor find, Enter moves next and Shift+Enter moves previous.</span></div>
          <div class="shortcut-row"><kbd>${chord("help")}</kbd><span>Open this help and shortcuts reference.</span></div>
          <div class="shortcut-row"><kbd>${chord("settings")}</kbd><span>Open Settings.</span></div>
          <div class="shortcut-row"><kbd>${chord("sidebar")}</kbd><span>Show or hide the workspace/agents sidebar.</span></div>
          <div class="shortcut-row"><kbd>${chord("rightSidebar")}</kbd><span>Show or hide the workspace views sidebar.</span></div>
          <div class="shortcut-row"><kbd>${chord("newWorkspace")}</kbd><span>Open or create workspace.</span></div>
          <div class="shortcut-row"><kbd>${chord("newPanel")}</kbd><span>Open the workspace picker and create the panel in the picked workspace.</span></div>
          <div class="shortcut-row"><kbd>${chord("openWorktrees")}</kbd><span>Open workspace/worktrees browser. Without an open workspace, it starts from the configured default folder.</span></div>
          <div class="shortcut-row"><kbd>${chord("createWorktree")}</kbd><span>Create worktree from current workspace.</span></div>
          <div class="shortcut-row"><kbd>${chord("closePanel")}</kbd><span>Close current panel.</span></div>
          <div class="shortcut-row"><kbd>${chord("closeWorkspace")}</kbd><span>Close current workspace or linked worktree.</span></div>
          <div class="shortcut-row"><kbd>${pair("removeWorktree", "removeWorktreeAlt")}</kbd><span>Remove current linked worktree from disk.</span></div>
          <div class="shortcut-row"><kbd>${chord("nextAgent")}</kbd><span>Jump agents by status priority: blocked, done, idle, working.</span></div>
          <div class="shortcut-row"><kbd>${chord("prevAgent")}</kbd><span>Jump agents in reverse priority order.</span></div>
          <div class="shortcut-row"><kbd>${pair("nextWorkspace", "prevWorkspace")}</kbd><span>Jump to next or previous workspace.</span></div>
          <div class="shortcut-row"><kbd>${pair("nextPanel", "prevPanel")}</kbd><span>Jump to next or previous panel.</span></div>
          <div class="shortcut-row"><kbd>${chord("focusTerminal")}</kbd><span>Focus the main terminal.</span></div>
          <div class="shortcut-row"><kbd>${escapeHtml(shortcutLabel("gitShortcuts", "branch"))}</kbd><span>In Git UI, open the location bar's branch popover. The popover switches, creates, and deletes branches in the workspace folder.</span></div>
          <div class="shortcut-row"><kbd>${pair("focusNext", "focusPrev")}</kbd><span>Focus next or previous visible UI control.</span></div>
          <div class="shortcut-row"><kbd>${chord("closePane")}</kbd><span>Close the active pane and hand its tabs to the next panel.</span></div>
          <div class="shortcut-row"><kbd>${chord("sessions")}</kbd><span>Open the session manager.</span></div>
          <div class="shortcut-row"><kbd>${chord("terminalTail")}</kbd><span>Jump the terminal back to the latest output and resume follow, same as the strip's Follow button.</span></div>
          <div class="shortcut-row"><kbd>${chord("lensToggle")}</kbd><span>Toggle the chat/terminal lens over the active pane.</span></div>
          <div class="shortcut-row"><kbd>Ctrl+P</kbd><span>In the chat composer, send the message queued: the agent picks it up at its next turn boundary while it works, or sends it straight away while idle. Hold the Send button for the same queue on touch.</span></div>
          <div class="shortcut-row"><kbd>${chord("rightRail")}</kbd><span>Cycle the right rail through Files, Git, Search, and Notes; a collapsed rail reopens on Files.</span></div>
          <div class="shortcut-row"><kbd>${chord("markdownView")}</kbd><span>Switch a markdown editor tab between rendered preview, source, and edit, same as the strip eye.</span></div>
          <div class="shortcut-row"><kbd>${chord("notesNew")}</kbd><span>Create a new note; opens the Notes rail first when it is closed.</span></div>
          <div class="shortcut-row"><kbd>${chord("notesBack")}</kbd><span>In Notes, go back to the notes list.</span></div>
          <div class="shortcut-row"><kbd>Enter/Space</kbd><span>Activate the focused control: sidebar workspace close/remove actions, agent Undo/Dismiss, pane tab ✕, file tree rows, session lines, Git stash entries, Git log commits, and the zero-terminal New terminal card all respond to the focused key press. On file tree folder rows, Enter/Space expands or collapses the folder in place.</span></div>
          <div class="shortcut-row"><kbd>Esc</kbd><span>Cancel the confirmation dialog; Enter confirms it.</span></div>
          <div class="shortcut-row"><kbd>Shift+Enter</kbd><span>Send the configured newline sequence to the main terminal when Shift+Enter newline is enabled.</span></div>
          <div class="shortcut-row"><kbd>PageUp/PageDown</kbd><span>Scroll terminal output by one visible page in normal scrollback.</span></div>
          <div class="shortcut-row"><kbd>Wheel/trackpad/touch drag</kbd><span>Scroll terminal output; trackpad deltas accumulate by row height and line-wheel events use the configured Scroll speed.</span></div>
          <div class="shortcut-row"><kbd>Cmd/Ctrl+C</kbd><span>Copy selected terminal text.</span></div>
          <div class="shortcut-row"><kbd>Cmd/Ctrl+V</kbd><span>Paste clipboard text into terminal through bounded WebSocket chunks.</span></div>
          <div class="shortcut-row"><kbd>Double-click</kbd><span>Rename workspaces and panels.</span></div>
          <div class="shortcut-row"><kbd>Cmd/Middle-click</kbd><span>Open workspace, agent, or panel link using browser tab behavior.</span></div>
          <div class="shortcut-row"><kbd>Middle-click on a tab</kbd><span>Close the tab. Terminals and files with unsaved changes ask first.</span></div>
          <div class="shortcut-row"><kbd>◑ / ✎ / ◔</kbd><span>Markdown strip button: switch a markdown file between rendered preview, source, and edit.</span></div>
        </div>
        </div>
      `;
}

const shortcutEditorGroups = [
  {
    scope: "webuiShortcuts",
    title: "WebUI Prefix Shortcuts",
    items: [
      ["search", "Search palette"],
      ["help", "Shortcut window"],
      ["settings", "Settings"],
      ["sidebar", "Toggle sidebar"],
      ["rightSidebar", "Toggle workspace views sidebar"],
      ["newWorkspace", "Open/create workspace"],
      ["newPanel", "New panel"],
      ["openWorktrees", "Open workspace/worktrees"],
      ["createWorktree", "Create worktree"],
      ["closePanel", "Close panel"],
      ["closeWorkspace", "Close workspace/worktree"],
      ["removeWorktree", "Remove linked worktree"],
      ["removeWorktreeAlt", "Remove linked worktree alternate"],
      ["nextAgent", "Next agent"],
      ["prevAgent", "Previous agent"],
      ["nextWorkspace", "Next workspace"],
      ["prevWorkspace", "Previous workspace"],
      ["nextPanel", "Next panel"],
      ["prevPanel", "Previous panel"],
      ["focusTerminal", "Focus terminal"],
      ["focusNext", "Focus next control"],
      ["focusPrev", "Focus previous control"],
      ["closePane", "Close active pane"],
      ["sessions", "Open session manager"],
      ["terminalTail", "Jump terminal to latest output"],
      ["lensToggle", "Toggle chat/terminal lens"],
      ["rightRail", "Cycle right rail view"],
      ["markdownView", "Cycle markdown preview/source/edit"],
      ["notesNew", "Create a note"],
      ["notesBack", "Back to notes list"],
    ],
  },
  {
    scope: "gitShortcuts",
    title: "Git UI Prefix Shortcuts",
    items: [
      ["changes", "Changes list"],
      ["commit", "Commit"],
      ["log", "Log"],
      ["stash", "Stash"],
      ["commitAlt", "Commit alternate"],
      ["logAlt", "Log alternate"],
      ["refresh", "Refresh"],
      ["stageAll", "Stage/unstage all"],
      ["stageFile", "Stage file"],
      ["unstageFile", "Unstage file"],
      ["discardFile", "Discard file"],
      ["stashFile", "Stash file"],
      ["history", "File history"],
      ["blame", "Blame"],
      ["edit", "Edit file"],
      ["compare", "Current compare"],
      ["branch", "Branch switch"],
      ["focusFile", "Focus file list"],
      ["help", "Git shortcut help"],
      ["cleanup", "Cleanup tab"],
      ["pull", "Pull update"],
      ["push", "Push"],
      ["fetch", "Fetch origin"],
      ["pullRebase", "Pull with rebase"],
      ["stashPush", "Stash push"],
      ["stashApply", "Apply selected stash"],
      ["stashPop", "Pop selected stash"],
      ["stashDrop", "Drop selected stash"],
      ["conflictOurs", "Resolve conflict: use HEAD"],
      ["conflictBase", "Resolve conflict: use parent"],
      ["conflictTheirs", "Resolve conflict: use remote"],
      ["conflictMark", "Resolve conflict: mark resolved"],
    ],
  },
  {
    scope: "fileBrowserShortcuts",
    title: "File Browser Shortcuts",
    items: [
      ["filter", "Focus file filter"],
      ["nextMatch", "Next match"],
    ],
  },
];

function defaultShortcutMap(scope) {
  if (scope === "gitShortcuts") return DEFAULT_GIT_SHORTCUTS;
  if (scope === "fileBrowserShortcuts") return DEFAULT_FILE_BROWSER_SHORTCUTS;
  return DEFAULT_WEBUI_SHORTCUTS;
}

function normalizeShortcutMap(value, defaults) {
  const next = { ...defaults };
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const key of Object.keys(defaults)) {
      if (typeof value[key] === "string" && value[key].trim())
        next[key] = value[key].trim();
    }
  }
  return next;
}

function shortcutKeyFromEvent(e) {
  const base = e.code || e.key;
  if (!base || ["ControlLeft", "ControlRight", "AltLeft", "AltRight", "ShiftLeft", "ShiftRight", "MetaLeft", "MetaRight"].includes(base))
    return "";
  return `${e.shiftKey ? "Shift+" : ""}${base}`;
}

// Shared display text from HerdrAppHelpers; the function form keeps the
// bare cross-file calls in shortcuts.js/tour_steps.js working.
function shortcutDisplay(value) {
  return HerdrAppHelpers.shortcutDisplay(value);
}

function shortcutMapFor(scope) {
  const legacy = (typeof options !== "undefined" && options && options[scope]) || defaultShortcutMap(scope);
  // Registry overlay: the flat id map (Settings writes both shapes for
  // one release) wins per action when it carries an entry.
  const registry = window.HerdrKeybindRegistry;
  const keybinds = typeof options !== "undefined" && options ? options.keybinds : null;
  if (!registry || !keybinds || typeof keybinds !== "object") return legacy;
  const prefix = registry.commandIdFor(scope, "");
  if (!prefix) return legacy;
  const next = { ...legacy };
  const actionDefaults = defaultShortcutMap(scope);
  for (const action of Object.keys(actionDefaults)) {
    const value = keybinds[`${prefix}${action}`];
    // A flat entry equal to the default was only seeded at boot, never
    // customized: it must not shadow a legacy scope edit. Only an
    // explicitly changed flat entry wins the overlay.
    if (typeof value === "string" && value.trim() && value !== actionDefaults[action]) next[action] = value.trim();
  }
  return next;
}

function shortcutLabel(scope, action) {
  const key = shortcutMapFor(scope)[action];
  if (!key) return "";
  return `${globalShortcutPrefixLabel()} then ${shortcutDisplay(key)}`;
}

function titleWithShortcut(title, scope, action) {
  const label = shortcutLabel(scope, action);
  return label ? `${title} (${label})` : title;
}

function titleWithWebuiShortcut(title, action) {
  return titleWithShortcut(title, "webuiShortcuts", action);
}

function setShortcutTooltip(id, title, action) {
  const node = el(id);
  if (!node) return;
  const text = titleWithWebuiShortcut(title, action);
  node.title = text;
  node.setAttribute("aria-label", text);
}

// Single writer for the two sidebar-toggle titles. The boot-time
// applySidebarCollapsed() runs before `let options` initializes below, so
// until options lands the toggles keep plain titles; after that every call
// (applier, syncShortcutTooltips, settings save) writes the chord-suffixed
// one. Keeping one writer means render() polls can no longer wipe the
// chord with a plain title.
function refreshSidebarToggleTitles() {
  const sidebarLabel = sidebarCollapsed ? "Show sidebar" : "Hide sidebar";
  const rightLabel = rightSidebarCollapsed ? "Show workspace views" : "Hide workspace views";
  if (!shortcutTooltipsReady) {
    plainTitle("sidebarToggle", sidebarLabel);
    plainTitle("rightSidebarToggle", rightLabel);
    return;
  }
  setShortcutTooltip("sidebarToggle", sidebarLabel, "sidebar");
  setShortcutTooltip("rightSidebarToggle", rightLabel, "rightSidebar");
}

function plainTitle(id, title) {
  const node = el(id);
  if (!node) return;
  node.title = title;
  node.setAttribute("aria-label", title);
}

function syncShortcutTooltips() {
  setShortcutTooltip("shortcutsToggle", "Help & Shortcuts", "help");
  setShortcutTooltip("settingsToggle", "Settings", "settings");
  setShortcutTooltip("footerSettingsButton", "Settings", "settings");
  setShortcutTooltip("headerActionsButton", "Search and actions", "search");
  refreshSidebarToggleTitles();
  const searchClose = el("searchPaletteClose");
  if (searchClose) searchClose.title = "Close (Esc)";
}

// Flat registry view of every default binding, keyed by command id
// (webui:/git:/files: + action). The registry uses it to migrate legacy
// scope maps into the single options.keybinds map.
function defaultKeybindsById() {
  return {
    ...Object.fromEntries(Object.entries(DEFAULT_WEBUI_SHORTCUTS).map(([action, key]) => [`webui:${action}`, key])),
    ...Object.fromEntries(Object.entries(DEFAULT_GIT_SHORTCUTS).map(([action, key]) => [`git:${action}`, key])),
    ...Object.fromEntries(Object.entries(DEFAULT_FILE_BROWSER_SHORTCUTS).map(([action, key]) => [`files:${action}`, key])),
  };
}

// Identity keys come from the registry when present, so bindings that
// only differ in spelling (Mod+S vs Ctrl+S on non-mac) collide too.
function shortcutIdentity(key) {
  const registry = window.HerdrKeybindRegistry;
  if (registry) return registry.identityForBinding(key);
  return key;
}

function shortcutCollisionMap() {
  const byKey = {};
  for (const group of shortcutEditorGroups) {
    const map = options[group.scope] || defaultShortcutMap(group.scope);
    for (const [action, label] of group.items) {
      const key = map[action];
      if (!key) continue;
      (byKey[shortcutIdentity(key)] ||= []).push(`${group.title}: ${label}`);
    }
  }
  return byKey;
}

function shortcutCollisionFor(scope, action, key) {
  const collisions = [];
  const identity = shortcutIdentity(key);
  for (const group of shortcutEditorGroups) {
    const map = options[group.scope] || defaultShortcutMap(group.scope);
    for (const [otherAction, label] of group.items) {
      if (group.scope === scope && otherAction === action) continue;
      if (shortcutIdentity(map[otherAction]) === identity) collisions.push(`${group.title}: ${label}`);
    }
  }
  return collisions;
}

function renderShortcutEditor() {
  const target = el("shortcutEditor");
  if (!target) return;
  const collisions = shortcutCollisionMap();
  target.innerHTML = `<div class="settings-section"><h3>Shortcut Editor</h3><p class="settings-note">Entries use the configured prefix (${escapeHtml(globalShortcutPrefixLabel())}) first, except File Browser entries: those are bare keys, active only while the file browser view is open. Recording a duplicate is blocked.</p>${shortcutEditorGroups.map((group) => {
    const map = options[group.scope] || defaultShortcutMap(group.scope);
    const bare = group.scope === "fileBrowserShortcuts";
    return `<h4>${escapeHtml(group.title)}</h4><div class="shortcuts-list">${group.items.map(([action, label]) => {
      const key = map[action];
      const duplicate = (collisions[key] || []).length > 1;
      const keyLabel = bare ? escapeHtml(shortcutDisplay(key)) : `${escapeHtml(globalShortcutPrefixLabel())} then ${escapeHtml(shortcutDisplay(key))}`;
      return `<div class="shortcut-row ${duplicate ? "conflict" : ""}"><kbd>${keyLabel}</kbd><span>${escapeHtml(label)}${duplicate ? `<small>Conflict: ${escapeHtml((collisions[key] || []).join("; "))}</small>` : ""}</span><button class="mini" data-shortcut-record="${group.scope}:${action}">Record</button><button class="mini" data-shortcut-reset="${group.scope}:${action}">Reset</button></div>`;
    }).join("")}</div>`;
  }).join("")}</div>`;
}

function recordShortcut(scope, action, button) {
  if (button) button.textContent = "Press key...";
  const capture = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    const key = shortcutKeyFromEvent(e);
    if (!key) return renderShortcutEditor();
    const conflicts = shortcutCollisionFor(scope, action, key);
    if (conflicts.length) {
      alert(`Shortcut conflict with: ${conflicts.join(", ")}`);
      return renderShortcutEditor();
    }
    options[scope] = { ...(options[scope] || defaultShortcutMap(scope)), [action]: key };
    // Dual-write for one release: the flat id map carries the same value
    // the legacy scope map keeps, so registry readers never drift.
    if (window.HerdrKeybindRegistry) {
      const id = window.HerdrKeybindRegistry.commandIdFor(scope, action);
      if (id) options.keybinds = { ...(options.keybinds || {}), [id]: key };
    }
    saveOptions();
    applyOptions();
    renderShortcutEditor();
    flashShortcutRow(scope, action);
  };
  window.addEventListener("keydown", capture, { once: true, capture: true });
}

function resetShortcut(scope, action) {
  options[scope] = { ...(options[scope] || defaultShortcutMap(scope)), [action]: defaultShortcutMap(scope)[action] };
  if (window.HerdrKeybindRegistry) {
    const id = window.HerdrKeybindRegistry.commandIdFor(scope, action);
    if (id) {
      const rest = { ...(options.keybinds || {}) };
      delete rest[id];
      options.keybinds = rest;
    }
  }
  saveOptions();
  applyOptions();
  renderShortcutEditor();
  flashShortcutRow(scope, action);
}
// The shortcut editor rebuilds its own DOM on every save, so the generic
// saveOptions() badge lands on the clicked button and is immediately wiped.
// Flash the rebuilt row instead, keyed by its data attributes.
function flashShortcutRow(scope, action) {
  if (!settingsFeedback) return;
  const button = document.querySelector(
    `[data-shortcut-record="${scope}:${action}"]`,
  );
  const row = button && button.closest ? button.closest(".shortcut-row") : null;
  if (row) settingsFeedback.flashAppliedRow(row);
}
function themeCustomizerHtml() {
  const rows = (mode) =>
    themeColorFields
      .map(
        ([key, label]) =>
          `<label><span>${label}</span><input class="theme-color-input" type="color" data-theme-mode="${mode}" data-theme-key="${key}" id="${themeColorInputId(mode, key)}"></label>`,
      )
      .join("");
  return `<div class="theme-customizer"><div><strong>Theme colors</strong><small>Saved in this browser. Uses current defaults as reset reference.</small></div><div class="theme-customizer-actions"><label><span>Profile</span><select class="settings-select" id="themeColorProfile"><option value="default">Default</option><option value="catppuccin">Catppuccin</option><option value="tokyo">Tokyo Night</option><option value="nord">Nord</option><option value="dracula">Dracula</option><option value="monokai">Monokai</option><option value="apple">Apple</option></select></label><button type="button" class="tab add" id="themeColorsApplyProfile">Apply profile</button><button type="button" class="tab add" id="themeColorsApply">Apply / reload UI</button><button type="button" class="tab add" id="themeColorsReset">Reset theme colors</button></div><div class="theme-customizer-grid"><section><h3>Dark</h3>${rows("dark")}</section><section><h3>Light</h3>${rows("light")}</section></div></div>`;
}
function serverSettingsHtml() {
  return `<div class="server-settings"><section class="settings-section"><div class="settings-section-head"><h3>Network access</h3><p>Saved in ~/.config/herdr-webui/webui-settings.json. Changing Bind restarts the WebUI listener.</p></div><label class="option"><span>Bind address<small>Use 127.0.0.1:8787 for local only or 0.0.0.0:8787 for LAN/public access.</small></span><input id="optServerBind" placeholder="127.0.0.1:8787"${inputAttrs()}></label><label class="option"><span>Protocol<small>HTTP for LAN relays and local use; HTTPS uses a self-signed cert unless certificate files are configured. Changing the protocol restarts the listener and reloads this page.</small></span><select class="settings-select" id="optTlsMode"><option value="off">HTTP only</option><option value="both">HTTP + HTTPS (HTTPS on port+1)</option><option value="auto">HTTPS only (auto)</option><option value="self-signed">HTTPS only (self-signed)</option><option value="files">HTTPS only (certificate files)</option></select></label><label class="option"><span>Username<small>Required when binding outside localhost.</small></span><input id="optServerUser" autocomplete="username"></label><label class="option"><span>Password<small>Required when binding outside localhost. Leave blank to keep current password.</small></span><input id="optServerPassword" type="password" autocomplete="new-password"></label><label class="option"><input type="checkbox" id="optServerLocalBypass"><span>Allow localhost without login<small>Only applies to loopback requests.</small></span></label><label class="option"><span>Session expiration<small>Minutes until authenticated sessions expire. 0 means sessions never expire; only Settings &gt; Logout or saving server settings invalidates them. Existing sessions are invalidated when settings are saved.</small></span><input id="optServerSessionExpiration" type="number" min="0" max="525600" step="1"${inputAttrs("done")}></label></section><section class="settings-section"><div class="settings-section-head"><h3>Backend</h3><p>Switch between external Herdr and the built-in terminal backend. Restart WebUI after changing backend mode.</p></div><label class="option"><span>Backend mode<small>Built-in is the default and starts local PTYs from this WebUI process. External Herdr uses Herdr sockets. Auto uses Herdr when available, otherwise built-in.</small></span><select class="settings-select" id="optBackendMode"><option value="builtin">Built-in terminal backend</option><option value="external-herdr">External Herdr</option><option value="auto">Auto</option></select></label><label class="option"><input type="checkbox" id="optBuiltinBackendEnabled"><span>Enable built-in backend<small>Allows local PTY sessions managed by this WebUI process.</small></span></label><label class="option"><input type="checkbox" id="optExternalHerdrBackendEnabled"><span>Enable external Herdr<small>Allows detecting and explicitly launching external Herdr sessions. Discovery stays passive until you create one.</small></span></label><label class="option"><span>Built-in shell<small>Optional shell or command path for new built-in panes. Leave empty for SHELL or /bin/zsh.</small></span><input id="optBuiltinShell" placeholder="/bin/zsh"${inputAttrs()}></label><label class="option"><span>Default folder<small>Used by Files and Git when no workspace is selected. The server asks for folder access at startup when macOS denies it, and falls back to home if the prompt is cancelled.</small></span><input id="optDefaultFolder" placeholder="~"${inputAttrs()}></label></section><section class="settings-section"><div class="settings-section-head"><h3>Power behavior</h3><p>Server-side sleep prevention defaults.</p></div><label class="option"><span>No-sleep Auto cooldown<small>Seconds to wait after agents stop working before releasing no-sleep.</small></span><input id="optNoSleepAutoCooldown" type="number" min="0" max="3600" step="1"${inputAttrs("done")}></label></section><div class="worktree-error" id="serverSettingsError"></div><div class="modal-actions"><button type="button" class="tab add" id="serverSettingsLoad">Reload server settings</button><button type="button" class="btn" id="serverSettingsApply">Apply server settings</button><button type="button" class="btn question-confirm" id="serverSettingsLogout" title="Log out from this server">Logout</button></div></div>`;
}
function themeColorInputId(mode, key) {
  return `optThemeColor-${mode}-${key}`;
}
const themes = {
  dark: {
    background: "#11111b",
    foreground: "#cdd6f4",
    cursor: "#89b4fa",
    cursorAccent: "#11111b",
    selectionBackground: "#89b4faaa",
    black: "#6c7086",
    brightBlack: "#9399b2",
    red: "#f38ba8",
    green: "#a6e3a1",
    yellow: "#f9e2af",
    blue: "#89b4fa",
    magenta: "#cba6f7",
    cyan: "#94e2d5",
    white: "#cdd6f4",
    brightWhite: "#ffffff",
  },
  light: {
    background: "#eff1f5",
    foreground: "#4c4f69",
    cursor: "#1957d2",
    cursorAccent: "#ffffff",
    selectionBackground: "#1957d299",
    black: "#5c5f77",
    brightBlack: "#6c6f85",
    red: "#be1239",
    green: "#116329",
    yellow: "#91600a",
    blue: "#1957d2",
    magenta: "#6d28d9",
    cyan: "#0a5a86",
    white: "#acb0be",
    brightWhite: "#4c4f69",
  },
};
const themeColorFields = [
  ["background", "Background", "--bg"],
  ["foreground", "Text", "--fg"],
  ["panel", "Panel", "--panel"],
  ["panel2", "Panel 2", "--panel2"],
  ["border", "Border", "--border"],
  ["border2", "Border 2", "--border2"],
  ["muted", "Muted", "--muted"],
  ["accent", "Accent", "--accent"],
  ["cursor", "Cursor", ""],
  ["selectionBackground", "Selection", ""],
];
const themeColorDefaults = {
  dark: {
    background: "#11111b",
    foreground: "#cdd6f4",
    panel: "#181825",
    panel2: "#1e1e2e",
    border: "#313244",
    border2: "#45475a",
    muted: "#a6adc8",
    accent: "#89b4fa",
    cursor: "#89b4fa",
    selectionBackground: "#89b4fa",
  },
  light: {
    background: "#eff1f5",
    foreground: "#4c4f69",
    panel: "#e6e9ef",
    panel2: "#ccd0da",
    border: "#bcc0cc",
    border2: "#7a8296",
    muted: "#525769",
    accent: "#1957d2",
    cursor: "#1957d2",
    selectionBackground: "#1957d2",
  },
};
const themeColorProfiles = {
  default: themeColorDefaults,
  catppuccin: {
    dark: {
      background: "#11111b",
      foreground: "#cdd6f4",
      panel: "#181825",
      panel2: "#1e1e2e",
      border: "#313244",
      border2: "#45475a",
      muted: "#a6adc8",
      accent: "#89b4fa",
      cursor: "#89b4fa",
      selectionBackground: "#89b4fa",
    },
    light: {
      background: "#eff1f5",
      foreground: "#363a4f",
      panel: "#e6e9ef",
      panel2: "#ccd0da",
      border: "#bcc0cc",
      border2: "#7a8296",
      muted: "#525769",
      accent: "#1957d2",
      cursor: "#1957d2",
      selectionBackground: "#1957d2",
    },
  },
  tokyo: {
    dark: {
      background: "#1a1b26",
      foreground: "#c0caf5",
      panel: "#24283b",
      panel2: "#292e42",
      border: "#414868",
      border2: "#565f89",
      muted: "#9aa5ce",
      accent: "#7aa2f7",
      cursor: "#7aa2f7",
      selectionBackground: "#7aa2f7",
    },
    light: {
      background: "#d5d6db",
      foreground: "#343b58",
      panel: "#e1e2e7",
      panel2: "#c4c8da",
      border: "#9699a8",
      border2: "#7e8294",
      muted: "#565a6e",
      accent: "#34548a",
      cursor: "#34548a",
      selectionBackground: "#34548a",
    },
  },
  nord: {
    dark: {
      background: "#2e3440",
      foreground: "#d8dee9",
      panel: "#3b4252",
      panel2: "#434c5e",
      border: "#4c566a",
      border2: "#607087",
      muted: "#a3b1c2",
      accent: "#88c0d0",
      cursor: "#88c0d0",
      selectionBackground: "#88c0d0",
    },
    light: {
      background: "#eceff4",
      foreground: "#2e3440",
      panel: "#e5e9f0",
      panel2: "#d8dee9",
      border: "#c2c9d3",
      border2: "#a9b4c2",
      muted: "#5e6878",
      accent: "#5e81ac",
      cursor: "#5e81ac",
      selectionBackground: "#5e81ac",
    },
  },
  dracula: {
    dark: {
      background: "#282a36",
      foreground: "#f8f8f2",
      panel: "#21222c",
      panel2: "#343746",
      border: "#44475a",
      border2: "#6272a4",
      muted: "#b7bce0",
      accent: "#bd93f9",
      cursor: "#bd93f9",
      selectionBackground: "#bd93f9",
    },
    light: {
      background: "#f8f8f2",
      foreground: "#282a36",
      panel: "#eff0eb",
      panel2: "#e3e4d8",
      border: "#c5c6b0",
      border2: "#82839a",
      muted: "#565f89",
      accent: "#8f4cd9",
      cursor: "#8f4cd9",
      selectionBackground: "#8f4cd9",
    },
  },
  monokai: {
    dark: {
      background: "#272822",
      foreground: "#f8f8f2",
      panel: "#1e1f1c",
      panel2: "#3e3d32",
      border: "#49483e",
      border2: "#75715e",
      muted: "#b8b294",
      accent: "#66d9ef",
      cursor: "#f8f8f2",
      selectionBackground: "#66d9ef",
    },
    light: {
      background: "#f2eeea",
      foreground: "#444155",
      panel: "#eae6e1",
      panel2: "#dcd8d3",
      border: "#c9c5c0",
      border2: "#84817d",
      muted: "#5c5a57",
      accent: "#017085",
      cursor: "#017085",
      selectionBackground: "#017085",
    },
  },
  apple: {
    dark: {
      background: "#1c1c1e",
      foreground: "#f5f5f7",
      panel: "#242426",
      panel2: "#2c2c2e",
      border: "#3a3a3c",
      border2: "#717175",
      muted: "#98989d",
      accent: "#0a84ff",
      cursor: "#0a84ff",
      selectionBackground: "#0a84ff",
    },
    light: {
      background: "#f5f5f7",
      foreground: "#1d1d1f",
      panel: "#ececef",
      panel2: "#dcdce0",
      border: "#c7c7cc",
      border2: "#848489",
      muted: "#6e6e73",
      accent: "#0069d9",
      cursor: "#0069d9",
      selectionBackground: "#0069d9",
    },
  },
};
const settingsModules = window.HerdrSettingsModules || [];
window.HerdrSettingsModules = settingsModules;
window.HerdrWebUiModules = settingsModules;
const moduleOptionDefaults = {};
function syncModuleOptionDefaults() {
  for (const key of Object.keys(moduleOptionDefaults)) delete moduleOptionDefaults[key];
  for (const module of settingsModules) Object.assign(moduleOptionDefaults, module.defaults || {});
}
syncModuleOptionDefaults();
const settingsBody =
  settingsModal && settingsModal.querySelector(".settings-body");
function injectSettingsModuleHtml() {
  if (!settingsBody) return;
  if (!el("optServerBind"))
    settingsBody.insertAdjacentHTML("beforeend", serverSettingsHtml());
  if (!el("themeColorsApply"))
    settingsBody.insertAdjacentHTML("beforeend", themeCustomizerHtml());
  for (const module of settingsModules) {
    // The wrapper div is removed again right below (unwrap), so it cannot
    // serve as the injection guard. Guard on the module's first control id
    // instead — re-running injection (e.g. when a later module pushes after
    // core.js) must not insert the section twice, or the DOM ends up with
    // duplicate element ids like optLayoutMode.
    const alreadyInjected = (module.ids || []).some((id) => el(id)) ||
      (module.html && settingsBody.querySelector(`[data-settings-module="${module.id}"]`));
    if (module.html && !alreadyInjected) {
      settingsBody.insertAdjacentHTML(
        "beforeend",
        `<div id="moduleSettings-${module.id}" data-settings-module="${module.id}">${module.html}</div>`,
      );
    }
    // Some modules ship a complete .settings-section in their html. Unwrap
    // it into the body so it becomes a real peer section (not a duplicate
    // built from ids) and the wrapper cannot orphan its extra rows.
    const wrapper = el(`moduleSettings-${module.id}`);
    if (wrapper) {
      for (const section of Array.from(
        wrapper.querySelectorAll(":scope > .settings-section"),
      )) {
        wrapper.parentElement.insertBefore(section, wrapper);
      }
      if (!wrapper.children.length) wrapper.remove();
    }
  }
}
injectSettingsModuleHtml();
// Modules that load after core.js (lsp_settings.js is concatenated after
// app_js in the desktop bundle) still need their section rendered, their
// defaults merged, and their controls bound. Intercept late pushes and run
// the same registration path core.js uses at startup.
const settingsModulesPush = settingsModules.push.bind(settingsModules);
settingsModules.push = function (...items) {
  const out = settingsModulesPush(...items);
  syncModuleOptionDefaults();
  injectSettingsModuleHtml();
  groupSettingsSections();
  if (typeof bindSettingsModule === "function") {
    for (const module of items) bindSettingsModule(module);
  }
  return out;
};
function bindSettingsModule(module) {
  if (!module || typeof module.bind !== "function") return;
  module.bind({
    el,
    saveOptions,
    applyOptions,
    setOption(key, value) {
      options[key] = value;
    },
  });
}
function normalizeThemeMode(value) {
  if (value === "night") return "dark";
  if (value === "day") return "light";
  return ["auto", "light", "dark"].includes(value) ? value : "auto";
}
function normalizeShortcutPrefix(value, fallback = DEFAULT_GLOBAL_SHORTCUT_PREFIX) {
  const parts = String(value || "")
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) return fallback;
  const key = parts.pop();
  const mods = new Set(
    parts.map((part) => {
      const lower = part.toLowerCase();
      if (lower === "control") return "Ctrl";
      if (lower === "cmd" || lower === "command" || lower === "meta")
        return "Meta";
      return lower === "ctrl"
        ? "Ctrl"
        : lower === "alt" || lower === "option"
          ? "Alt"
          : lower === "shift"
            ? "Shift"
            : "";
    }),
  );
  mods.delete("");
  const cleanKey = key.length === 1 ? key.toUpperCase() : key;
  if (!cleanKey || !mods.size) return fallback;
  return ["Ctrl", "Alt", "Shift", "Meta"]
    .filter((mod) => mods.has(mod))
    .concat(cleanKey)
    .join("+");
}
let themeMode = normalizeThemeMode(localStorage.getItem("herdr-web-theme")),
  lastEffectiveTheme = null;
const LEGACY_TERMINAL_FONT_FAMILY = "ui-monospace,SFMono-Regular,Menlo,monospace";
const defaultOptions = {
  overflow: false,
  terminalOverflowOptIn: false,
  fitToBrowser: false,
  sound: true,
  notificationVolume: 0.24,
  browserNotifications: false,
  soundScope: "current",
  shiftEnterNewline: true,
  closeShortcut: "off",
  globalShortcutsEnabled: true,
  globalShortcutPrefix: DEFAULT_GLOBAL_SHORTCUT_PREFIX,
  terminalPrefixPassthrough: false,
  shortcutHintToasts: true,
  webuiShortcuts: DEFAULT_WEBUI_SHORTCUTS,
  gitShortcuts: DEFAULT_GIT_SHORTCUTS,
  fileBrowserShortcuts: DEFAULT_FILE_BROWSER_SHORTCUTS,
  searchShortcut: "off",
  headerSearchEnabled: true,
  terminalFontFamily: HerdrAppHelpers.resolveTerminalFontFamily(""),
  terminalCore: HerdrAppHelpers.resolveTerminalCore(""),
  terminalLinks: true,
  promptCardsEnabled: true,
  terminalMouseReporting: false,
  agentSortMode: "off",
  agentStatusOrder: ["blocked", "idle", "done", "other", "working"],
  sidebarWorkspacePercent: 68,
  sidebarWidth: 330,
  rightSidebarWidth: 320,
  parentCloseMode: "panels",
  paneGroupAutoJoin: "right",
  workspaceOpenTerminal: false,
  // Dragged position of the Chat|Terminal lens switch (container-relative
  // px). null = default anchored spot (top-right over the shell).
  lensSwitchPos: null,
  closeWorkspaceOnLastTerminal: true,
  stuckWorkingEnabled: true,
  workingDismissMinutes: 30,
  workspaceSort: "default",
  scrollLines: 3,
  paneTabMaxChars: 20,
  terminalFontSize: 14,
  treeIndentPx: 14,
  fileBrowserGitStatus: true,
  fileBrowserLineNumbers: true,
  editorEnabled: true,
  editorWordWrap: true,
  editorTabSize: 2,
  editorIndentUnit: 2,
  editorBracketMatching: true,
  editorFolding: true,
  editorActiveLine: true,
  editorWhitespace: false,
  editorLargeFileBytes: 1048576,
  searchWorkspacesEnabled: true,
  searchFilesEnabled: true,
  searchFoldersEnabled: true,
  searchContentEnabled: true,
  searchSectionOrder: "workspaces,files,content",
  fileBrowserSearchPageSize: 100,
  fileContentSearchMinChars: 3,
  fileContentSearchPageSize: 50,
  fileContentSearchContextLines: 2,
  fileContentSearchAutoCollapseFiles: 0,
  fileContentSearchDefaultExpanded: true,
  fileContentSearchMatchesPerFile: 5,
  fileContentSearchMatchCase: false,
  fileContentSearchRegex: false,
  editorFindShortcutEnabled: true,
  worktreeAutoDiscoverSeconds: 3,
  generateWorktreeNames: false,
  worktreeDefaultDirectory: "",
  explorationDefaultDirectory: "",
  themeColors: themeColorDefaults,
  ...moduleOptionDefaults,
};
const agentStatusGroups = [
  ["idle", "Idle", "green"],
  ["working", "Working", "yellow"],
  ["blocked", "Blocked", "red"],
  ["done", "Done", "blue"],
  ["other", "Others", "gray"],
];
const agentStatusGroupKeys = agentStatusGroups.map(([key]) => key);
const agentStatusGroupByKey = Object.fromEntries(
  agentStatusGroups.map((group) => [group[0], group]),
);
const workingFirstAgentStatusOrder = [
  "blocked",
  "working",
  "other",
  "done",
  "idle",
];
const searchSectionGroups = [
  ["workspaces", "Workspaces", "Workspaces, worktrees, panels, agents"],
  ["files", "Files", "File path results for current workspace"],
  ["content", "Content", "Text matches for current workspace"],
];
const searchSectionGroupKeys = searchSectionGroups.map(([key]) => key);
const searchSectionGroupByKey = Object.fromEntries(
  searchSectionGroups.map((group) => [group[0], group]),
);
function searchSectionOptionKey(key) {
  return { workspaces: "searchWorkspacesEnabled", files: "searchFilesEnabled", content: "searchContentEnabled" }[key] || "";
}
function searchSectionEnabled(key) {
  const optionKey = searchSectionOptionKey(key);
  return !optionKey || options[optionKey] !== false;
}
function normalizeAgentStatusOrder(value) {
  const seen = new Set();
  const order = [];
  for (const key of Array.isArray(value) ? value : []) {
    if (agentStatusGroupKeys.includes(key) && !seen.has(key)) {
      seen.add(key);
      order.push(key);
    }
  }
  for (const key of defaultOptions.agentStatusOrder) {
    if (!seen.has(key)) order.push(key);
  }
  return order;
}
function normalizeSearchSectionOrder(value) {
  return normalizeOrder(value, searchSectionGroupKeys);
}
function normalizeSidebarWorkspacePercent(value) {
  return Math.round(Math.max(
    20,
    Math.min(80, Number.isFinite(Number(value)) ? Number(value) : 68),
  ));
}
// Min = the layout's stock widths (330/320): narrower breaks the sidebar's
// dense rows. No ceiling: the sidebar can eat the whole main pane.
function normalizeSidebarWidth(value, fallback) {
  return Math.round(
    Math.max(
      fallback,
      Number.isFinite(Number(value)) ? Number(value) : fallback,
    ),
  );
}
function loadOptions() {
  try {
    const stored = window.HerdrOptions ? window.HerdrOptions.read() : {};
    if (stored.overflow === true && stored.terminalOverflowOptIn !== true)
      stored.overflow = false;
    return stored;
  } catch (_) {
    return { ...defaultOptions };
  }
}
function normalizeOptions(value) {
  const next = { ...defaultOptions, ...(value || {}) };
  const hasStoredAgentStatusOrder = Object.prototype.hasOwnProperty.call(
    value || {},
    "agentStatusOrder",
  );
  delete next.shiftEnter;
  if (next.captureCmdW === true || next.closeShortcut === true)
    next.closeShortcut = "altw";
  delete next.captureCmdW;
  if (!["off", "altw", "shiftspacew"].includes(next.closeShortcut))
    next.closeShortcut = defaultOptions.closeShortcut;
  next.shiftEnterNewline = next.shiftEnterNewline !== false;
  next.globalShortcutsEnabled = next.globalShortcutsEnabled !== false;
  // Off by default: when on, the prefix chord is skipped while the
  // terminal surface holds focus so Ctrl+B reaches the shell (readline
  // backward-char, tmux prefix). Chords still work with focus elsewhere.
  next.terminalPrefixPassthrough = next.terminalPrefixPassthrough === true;
  next.shortcutHintToasts = next.shortcutHintToasts !== false;
  next.globalShortcutPrefix = normalizeShortcutPrefix(
    next.globalShortcutPrefix,
    defaultOptions.globalShortcutPrefix,
  );
  next.webuiShortcuts = normalizeShortcutMap(
    next.webuiShortcuts,
    DEFAULT_WEBUI_SHORTCUTS,
  );
  next.gitShortcuts = normalizeShortcutMap(
    next.gitShortcuts,
    DEFAULT_GIT_SHORTCUTS,
  );
  next.fileBrowserShortcuts = normalizeShortcutMap(
    next.fileBrowserShortcuts,
    DEFAULT_FILE_BROWSER_SHORTCUTS,
  );
  // Flat registry map: one options.keybinds object keyed by command id.
  // Legacy scope maps are translated in place for one release so both
  // readers (old rollback, new registry) stay valid.
  const registry = globalThis.HerdrKeybindRegistry;
  if (registry) {
    next.keybinds = registry.keybindsFromOptions(
      next,
      defaultKeybindsById(),
    );
  }
  next.searchShortcut =
    String(next.searchShortcut || "").toLowerCase() === "off"
      ? "off"
      : normalizeShortcutPrefix(next.searchShortcut, "off");
  next.headerSearchEnabled = next.headerSearchEnabled !== false;
  next.terminalFontFamily = String(next.terminalFontFamily || "").trim().slice(0, 260);
  if (
    !next.terminalFontFamily ||
    next.terminalFontFamily === LEGACY_TERMINAL_FONT_FAMILY
  ) {
    next.terminalFontFamily = defaultOptions.terminalFontFamily;
  }
  next.terminalLinks = next.terminalLinks !== false;
  next.promptCardsEnabled = next.promptCardsEnabled !== false;
  // Migrate pre-Ghostty-default stored blobs to the new default once. See
  // resolveTerminalCoreChoice in shared/core.js: browsers that saved while
  // wterm was default carry terminalCore:"wterm" without ever choosing it.
  const terminalCoreMigrated = next.terminalCoreGhosttyMigrated === true;
  next.terminalCore = HerdrAppHelpers.resolveTerminalCoreChoice(
    next.terminalCore,
    terminalCoreMigrated,
  );
  next.terminalCoreGhosttyMigrated = true;
  next.terminalMouseReporting = next.terminalMouseReporting === true;
  if (!["off", "attention", "attention_inverted"].includes(next.agentSortMode))
    next.agentSortMode = defaultOptions.agentSortMode;
  next.agentStatusOrder = normalizeAgentStatusOrder(next.agentStatusOrder);
  if (next.agentSortMode === "attention_inverted" && !hasStoredAgentStatusOrder)
    next.agentStatusOrder = normalizeAgentStatusOrder(workingFirstAgentStatusOrder);
  if (!["panels", "close"].includes(next.parentCloseMode))
    next.parentCloseMode = defaultOptions.parentCloseMode;
  if (!["right", "left"].includes(next.paneGroupAutoJoin))
    next.paneGroupAutoJoin = defaultOptions.paneGroupAutoJoin;
  next.workspaceOpenTerminal = next.workspaceOpenTerminal !== false;
  next.closeWorkspaceOnLastTerminal = next.closeWorkspaceOnLastTerminal !== false;
  next.stuckWorkingEnabled = next.stuckWorkingEnabled !== false;
  if (next.sortAgentsByStatus === true) next.agentSortMode = "attention";
  delete next.sortAgentsByStatus;
  next.sidebarWorkspacePercent = normalizeSidebarWorkspacePercent(
    next.sidebarWorkspacePercent,
  );
  next.sidebarWidth = normalizeSidebarWidth(next.sidebarWidth, 330);
  // Dragged lens switch position: an object with finite x/y survives,
  // anything else falls back to the anchored default.
  const pos = next.lensSwitchPos;
  next.lensSwitchPos =
    pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)
      ? { x: Math.round(pos.x), y: Math.round(pos.y) }
      : null;
  next.rightSidebarWidth = normalizeSidebarWidth(next.rightSidebarWidth, 320);
  next.workingDismissMinutes = Math.max(
    1,
    Math.min(1440, Number(next.workingDismissMinutes) || 30),
  );
  if (!["all", "current"].includes(next.soundScope))
    next.soundScope = defaultOptions.soundScope;
  next.notificationVolume = Math.max(
    0,
    Math.min(
      1,
      Number.isFinite(Number(next.notificationVolume))
        ? Number(next.notificationVolume)
        : defaultOptions.notificationVolume,
    ),
  );
  next.browserNotifications = next.browserNotifications === true;
  if (!["default", "drag", "state"].includes(next.workspaceSort))
    next.workspaceSort = defaultOptions.workspaceSort;
  next.scrollLines = Math.max(1, Math.min(20, Number(next.scrollLines) || 3));
  next.paneTabMaxChars = Math.max(4, Math.min(60, Math.round(Number(next.paneTabMaxChars) || 20)));
  next.terminalFontSize = Math.max(10, Math.min(22, Math.round(Number(next.terminalFontSize) || 14)));
  next.treeIndentPx = Math.max(0, Math.min(40, Number(next.treeIndentPx) || 14));
  next.fileBrowserGitStatus = next.fileBrowserGitStatus !== false;
  next.fileBrowserLineNumbers = next.fileBrowserLineNumbers !== false;
  next.editorEnabled = next.editorEnabled !== false;
  next.editorWordWrap = next.editorWordWrap !== false;
  next.editorTabSize = Math.max(1, Math.min(8, Number(next.editorTabSize) || 2));
  next.editorIndentUnit = Math.max(1, Math.min(8, Number(next.editorIndentUnit) || 2));
  next.editorBracketMatching = next.editorBracketMatching !== false;
  next.editorFolding = next.editorFolding !== false;
  next.editorActiveLine = next.editorActiveLine !== false;
  next.editorWhitespace = next.editorWhitespace === true;
  next.editorLargeFileBytes = Math.max(65536, Math.min(52428800, Number(next.editorLargeFileBytes) || 1048576));
  next.searchWorkspacesEnabled = next.searchWorkspacesEnabled !== false;
  next.searchFilesEnabled = next.searchFilesEnabled !== false;
  next.searchFoldersEnabled = next.searchFoldersEnabled !== false;
  next.searchContentEnabled = next.searchContentEnabled !== false;
  next.searchSectionOrder = normalizeSearchSectionOrder(next.searchSectionOrder).join(",");
  next.fileBrowserSearchPageSize = Math.max(10, Math.min(500, Number(next.fileBrowserSearchPageSize) || 100));
  next.fileContentSearchMinChars = Math.max(1, Math.min(20, Number(next.fileContentSearchMinChars) || 3));
  next.fileContentSearchPageSize = Math.max(10, Math.min(500, Number(next.fileContentSearchPageSize) || 50));
  const fileContentSearchContextRaw = Number(next.fileContentSearchContextLines);
  next.fileContentSearchContextLines = Math.max(0, Math.min(20, Number.isFinite(fileContentSearchContextRaw) ? fileContentSearchContextRaw : 2));
  const fileContentSearchAutoCollapseRaw = Number(next.fileContentSearchAutoCollapseFiles);
  next.fileContentSearchAutoCollapseFiles = Math.max(0, Math.min(200, Number.isFinite(fileContentSearchAutoCollapseRaw) ? fileContentSearchAutoCollapseRaw : 0));
  next.fileContentSearchDefaultExpanded = next.fileContentSearchDefaultExpanded !== false;
  next.fileContentSearchMatchesPerFile = Math.max(1, Math.min(50, Number(next.fileContentSearchMatchesPerFile) || 5));
  next.fileContentSearchMatchCase = next.fileContentSearchMatchCase === true;
  next.fileContentSearchRegex = next.fileContentSearchRegex === true;
  next.editorFindShortcutEnabled = next.editorFindShortcutEnabled !== false;
  next.worktreeAutoDiscoverSeconds = Math.max(
    0,
    Math.min(
      30,
      Number.isFinite(Number(next.worktreeAutoDiscoverSeconds))
        ? Number(next.worktreeAutoDiscoverSeconds)
        : defaultOptions.worktreeAutoDiscoverSeconds,
    ),
  );
  next.generateWorktreeNames = next.generateWorktreeNames === true;
  next.worktreeDefaultDirectory = String(next.worktreeDefaultDirectory || "").trim();
  next.explorationDefaultDirectory = String(next.explorationDefaultDirectory || "").trim();
  next.themeColors = normalizeThemeColors(next.themeColors, themeColorDefaults);
  for (const module of settingsModules) {
    if (typeof module.normalize === "function") module.normalize(next);
  }
  return next;
}
let options = normalizeOptions(loadOptions());
shortcutTooltipsReady = true;
// The shared action registry renders palette kbd hints through this
// resolver, so rows show the live configured chord (prefix + key, rebound
// or not) instead of a stale hardcoded string. Registered after options
// initializes; kbdHint reads it lazily at render time.
if (window.HerdrActionRegistry && window.HerdrActionRegistry.setChordResolver)
  window.HerdrActionRegistry.setChordResolver((id) => shortcutLabel("webuiShortcuts", id));
// The merged-modal module (settings_sections.js, loaded after this file)
// renders the in-settings Help & Shortcuts body once it installs, so the
// editor targets exist before the first applyOptions() pass.
// Single source for the open_terminal body flag the workspace-open endpoints
// take: every frontend entry (create modal, worktree open, recents, file
// browser, search) sends this value so a workspace opens with a terminal
// only when the user asked for one. Options may be undefined in isolated
// module harnesses (file browser tests run without the desktop bundle),
// so a missing options object means "off", never a crash.
function workspaceOpenTerminalFlag() {
  return typeof options !== "undefined" && options.workspaceOpenTerminal === true;
}
function closeWorkspaceOnLastTerminalFlag() {
  return (
    typeof options !== "undefined" && options.closeWorkspaceOnLastTerminal !== false
  );
}
localStorage.removeItem("herdr-web-shiftenter-migrated");
let workingDismissals = loadWorkingDismissals();
// Green "Applied" confirmation badge for settings rows. Every local option
// save goes through saveOptions(), so flashing there covers every binding
// (checkboxes, selects, number inputs, module settings) without touching
// each handler. Rows that persist through a dedicated Apply button (theme
// colors) or that re-render their editor (shortcut editor) flash from their
// own handlers instead.
const settingsFeedback = window.HerdrSettingsFeedback
  ? window.HerdrSettingsFeedback.create({ document, setTimeout, clearTimeout })
  : null;
function flashSettingsApplied(control, label) {
  if (!settingsFeedback) return;
  settingsFeedback.flashApplied(control, label);
}
// Explicit confirm/rollback chrome for local settings rows. Text-like
// inputs only save after Enter or the yellow pencil; selects and
// checkboxes save immediately but expose a rollback arrow. The registry
// maps control ids to their save/read functions so the shared module
// stays layout- and option-pipeline-agnostic.
const settingsConfirmCommitters = new Map();
function registerSettingsCommit(id, save, read) {
  settingsConfirmCommitters.set(id, { save, read });
}
// Public hook so tests (and any embedding UI) can trigger the same commit
// path the pencil button and Enter key use.
window.HerdrSettingsCommit = {
  commit(id) {
    const committer = settingsConfirmCommitters.get(id);
    if (committer) committer.save();
  },
  has(id) {
    return settingsConfirmCommitters.has(id);
  },
};
function settingsConfirmSave(control) {
  const committer = settingsConfirmCommitters.get(control && control.id);
  if (committer) committer.save();
  else saveOptions();
  // Idle commits can land after focus moved elsewhere; saveOptions() only
  // flashes the focused control, so flash the row that actually saved. Same
  // row: the badge is reused, never duplicated.
  if (control && typeof flashSettingsApplied === "function")
    flashSettingsApplied(control);
}
function settingsConfirmRead(control) {
  const committer = settingsConfirmCommitters.get(control && control.id);
  if (committer) return committer.read();
  return controlValueForConfirm(control);
}
function controlValueForConfirm(control) {
  if (!control) return "";
  if (control.type === "checkbox") return control.checked === true;
  return String(control.value == null ? "" : control.value).trim();
}
const settingsConfirm = window.HerdrSettingsConfirm
  ? window.HerdrSettingsConfirm.create({
      document,
      save: settingsConfirmSave,
      read: settingsConfirmRead,
      onRollback: (control) => {
        // Rollback restores the saved option; route it through the same
        // committers so dependent UI (terminal font, renders) syncs.
        const committer = settingsConfirmCommitters.get(control && control.id);
        if (committer) committer.save();
        else saveOptions();
      },
      // Idle auto-commit for text-like inputs: save shortly after the
      // last keystroke instead of demanding Enter or the pencil.
      setTimeout,
      clearTimeout,
      debounceMs: 800,
    })
  : null;
// Attach confirm/rollback chrome to every local settings row. Ids without a
// dedicated committer keep the generic pipeline: commit runs saveOptions()
// after the row's own change handler already applied the control value.
const SETTINGS_CONFIRM_IDS = [
  "optTheme",
  "optDensity",
  "optOverflow",
  "optFit",
  "optShiftEnterNewline",
  "optSound",
  "optBrowserNotifications",
  "optGlobalShortcutsEnabled",
  "optGlobalShortcutPrefix",
  "optShortcutHintToasts",
  "optSearchShortcut",
  "optTerminalCore",
  "optTerminalFontFamily",
  "optTerminalFontSize",
  "optTerminalLinks",
  "optTerminalMouseReporting",
  "optCloseShortcut",
  "optAgentSortMode",
  "optSidebarWorkspacePercent",
  "optParentCloseMode",
  "optPaneGroupAutoJoin",
  "optWorkspaceOpenTerminal",
  "optCloseWorkspaceOnLastTerminal",
  "optPromptCardsEnabled",
  "optStuckWorkingEnabled",
  "optWorkingDismissMinutes",
  "optWorkspaceSort",
  "optSoundScope",
  "optNotificationVolume",
  "optGenerateWorktreeNames",
  "optWorktreeDefaultDirectory",
  "optExplorationDefaultDirectory",
  "optScrollLines",
  "optPaneTabMaxChars",
  "optWorktreeAutoDiscover",
  "optTreeIndentPx",
  "optFileBrowserGitStatus",
  "optFileBrowserLineNumbers",
  "optEditorFindShortcutEnabled",
  "optEditorEnabled",
  "optEditorWordWrap",
  "optEditorTabSize",
  "optEditorBracketMatching",
  "optEditorFolding",
  "optEditorActiveLine",
  "optEditorWhitespace",
  "optHeaderSearchEnabled",
  "optFileBrowserSearchPageSize",
  "optFileContentSearchMinChars",
  "optFileContentSearchPageSize",
  "optFileContentSearchContextLines",
  "optFileContentSearchAutoCollapseFiles",
  "optFileContentSearchDefaultExpanded",
  "optFileContentSearchMatchesPerFile",
  "optFileContentSearchMatchCase",
  "optFileContentSearchRegex",
  "optLspEnabled",
];
const settingsConfirmSkip = new Set([
  // Shortcut capture rows are readonly inputs driven by Record buttons; the
  // value only changes through those buttons, so pending chrome never shows.
  "optGlobalShortcutPrefix",
  "optSearchShortcut",
]);
function watchSettingsConfirmRows() {
  if (!settingsConfirm) return;
  for (const id of SETTINGS_CONFIRM_IDS) {
    if (settingsConfirmSkip.has(id)) continue;
    const control = document.getElementById(id);
    if (!control) continue;
    const row =
      control.closest && control.closest(".option")
        ? control.closest(".option")
        : control;
    if (!row) continue;
    if (row.dataset.confirmWatched === "1") continue;
    row.dataset.confirmWatched = "1";
    settingsConfirm.watch(row, control);
  }
  // Rows watched during an earlier modal visit keep stale open-time
  // baselines; re-read them so rollback always targets the value saved
  // when Settings was (re)opened.
  settingsConfirm.refreshAll();
}
function saveOptions() {
  options = normalizeOptions(options);
  if (window.HerdrOptions) window.HerdrOptions.write(options);
  else localStorage.setItem("herdr-web-options", JSON.stringify(options));
  // The control that triggered this save is the focused element for change
  // events; fall back to the row owning the last settings interaction so
  // saves from buttons (theme profiles) still get their badge. Only rows
  // inside the settings modal flash: the badge means "settings row saved",
  // and a focused strip elsewhere (sidebar width drag) must not grow one.
  const control =
    document.activeElement && document.activeElement.closest
      ? document.activeElement
      : null;
  const inSettingsModal =
    control && control.closest ? control.closest("#settingsModal") : null;
  if (inSettingsModal) flashSettingsApplied(control);
}
function loadWorkingDismissals() {
  try {
    const parsed = JSON.parse(
      localStorage.getItem("herdr-web-working-dismissals") || "{}",
    );
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch (_) {
    return {};
  }
}
function saveWorkingDismissals() {
  localStorage.setItem(
    "herdr-web-working-dismissals",
    JSON.stringify(workingDismissals),
  );
}
function agentOverrideKey(a) {
  return a.terminal_id || `${a.workspace_id}:${a.tab_id}:${a.pane_id}`;
}
function agentSignature(a) {
  return [
    a.workspace_id,
    a.tab_id,
    a.pane_id,
    a.terminal_id,
    a.name || a.display_agent || a.agent || "",
  ].join("|");
}
function cleanupWorkingDismissals() {
  if (!options.stuckWorkingEnabled) {
    if (Object.keys(workingDismissals).length) {
      workingDismissals = {};
      saveWorkingDismissals();
    }
    return;
  }
  const now = Date.now();
  const ttl =
    Math.max(1, Number(options.workingDismissMinutes) || 30) * 60 * 1000;
  const seen = new Set();
  let changed = false;
  for (const agent of state.agents) {
    const key = agentOverrideKey(agent);
    seen.add(key);
    const dismissal = workingDismissals[key];
    if (!dismissal) continue;
    if (
      statusClass(agent.agent_status) !== "working" ||
      dismissal.signature !== agentSignature(agent) ||
      now - dismissal.dismissedAt > ttl
    ) {
      delete workingDismissals[key];
      changed = true;
    }
  }
  for (const key of Object.keys(workingDismissals)) {
    if (!seen.has(key)) {
      delete workingDismissals[key];
      changed = true;
    }
  }
  if (changed) saveWorkingDismissals();
}
function isWorkingDismissed(agent) {
  return (
    options.stuckWorkingEnabled &&
    !!workingDismissals[agentOverrideKey(agent)] &&
    statusClass(agent.agent_status) === "working"
  );
}
function dismissWorkingAgent(workspaceId, tabId, paneId, terminalId) {
  const agent = state.agents.find(
    (item) =>
      item.workspace_id === workspaceId &&
      item.tab_id === tabId &&
      item.pane_id === paneId &&
      (!terminalId || item.terminal_id === terminalId),
  );
  if (!agent) return;
  workingDismissals[agentOverrideKey(agent)] = {
    dismissedAt: Date.now(),
    signature: agentSignature(agent),
  };
  saveWorkingDismissals();
  render();
}
function restoreWorkingAgent(workspaceId, tabId, paneId, terminalId) {
  const key = terminalId || `${workspaceId}:${tabId}:${paneId}`;
  delete workingDismissals[key];
  saveWorkingDismissals();
  render();
}
function clearDismissedWorkingForTerminal(terminalId) {
  if (!terminalId || !workingDismissals[terminalId]) return;
  delete workingDismissals[terminalId];
  saveWorkingDismissals();
  render();
}
function noSleepLabel(mode) {
  if (mode === "auto") return "Coffee auto";
  if (mode === "1h") return "Coffee 1h";
  if (mode === "2h") return "Coffee 2h";
  if (mode === "4h") return "Coffee 4h";
  if (mode === "infinite") return "Coffee infinite";
  return "Coffee off";
}
function noSleepSubscript(mode) {
  if (mode === "auto") return "A";
  if (["1h", "2h", "4h"].includes(mode)) return "◷";
  if (mode === "infinite") return "∞";
  return "";
}
function noSleepButtonHtml(mode) {
  const sub = noSleepSubscript(mode);
  return `<span class="coffee-outline" aria-hidden="true"></span>${sub ? `<sub>${sub}</sub>` : ""}`;
}
function noSleepControlHtml(extraId) {
  const suffix = extraId ? ` id="${extraId}"` : "";
  return `<span class="no-sleep-wrap"><button type="button" class="btn shell-action shell-icon-button no-sleep-control"${suffix} value="off" title="Prevent computer sleep" aria-haspopup="menu" aria-expanded="false">${noSleepButtonHtml("off")}</button><span class="no-sleep-menu" hidden role="menu"><button type="button" data-mode="off">${noSleepButtonHtml("off")}<span>Off</span></button><button type="button" data-mode="auto">${noSleepButtonHtml("auto")}<span>Auto</span></button><button type="button" data-mode="1h">${noSleepButtonHtml("1h")}<span>1 hour</span></button><button type="button" data-mode="2h">${noSleepButtonHtml("2h")}<span>2 hours</span></button><button type="button" data-mode="4h">${noSleepButtonHtml("4h")}<span>4 hours</span></button><button type="button" data-mode="infinite">${noSleepButtonHtml("infinite")}<span>Infinite</span></button></span></span>`;
}
function noSleepControls() {
  return Array.from(document.querySelectorAll(".no-sleep-control"));
}
function closeNoSleepMenus(except) {
  document.querySelectorAll(".no-sleep-menu").forEach((menu) => {
    if (menu !== except) {
      menu.hidden = true;
      const wrap = menu.closest && menu.closest(".no-sleep-wrap");
      const control = wrap && wrap.querySelector && wrap.querySelector(".no-sleep-control");
      if (control && control.setAttribute) control.setAttribute("aria-expanded", "false");
    }
  });
}
function syncNoSleepControls() {
  const mode = noSleepState.mode || "off";
  for (const control of noSleepControls()) {
    control.dataset.mode = mode;
    control.value = mode;
    control.innerHTML = noSleepButtonHtml(mode);
    control.title = noSleepState.error
      ? `No-sleep error: ${noSleepState.error}`
      : !noSleepState.supported
        ? "No-sleep mode is not supported on this host"
        : mode === "auto" && !noSleepState.active
          ? "Auto no-sleep: monitoring agents"
          : mode === "off"
            ? "Prevent computer sleep from WebUI server"
            : `WebUI server preventing sleep: ${noSleepLabel(mode)}`;
    control.classList.toggle("active", mode !== "off");
    control.classList.toggle("unsupported", !!noSleepState.error || !noSleepState.supported);
    const wrap = control.closest && control.closest(".no-sleep-wrap");
    if (wrap) {
      wrap.querySelectorAll(".no-sleep-menu [data-mode]").forEach((option) => {
        option.classList.toggle("active", option.dataset.mode === mode);
      });
    }
  }
}
function bindHost(bind) {
  const value = String(bind || "").trim();
  if (value.startsWith("[")) return value.slice(1, value.indexOf("]"));
  const index = value.lastIndexOf(":");
  return index >= 0 ? value.slice(0, index) : value;
}
function isNonLocalBind(bind) {
  const host = bindHost(bind).toLowerCase();
  return !(
    host === "localhost" ||
    host === "::1" ||
    host === "127.0.0.1" ||
    host.startsWith("127.")
  );
}
function serverSettingsValidationError(bind, username, password, hasSavedPassword) {
  if (isNonLocalBind(bind) && (!username || (!password && !hasSavedPassword)))
    return "Username and password are required before binding to 0.0.0.0 or any non-local address.";
  return "";
}
async function loadNoSleep() {
  const seq = ++noSleepRequestSeq;
  const previous = noSleepState;
  try {
    const next = await api("/api/no-sleep");
    if (seq !== noSleepRequestSeq) return;
    noSleepState = next;
  } catch (_) {
    if (seq !== noSleepRequestSeq) return;
    noSleepState = {
      mode: previous.mode || "off",
      until_ms: previous.until_ms || null,
      error: "server unavailable",
      supported: true,
    };
  }
  syncNoSleepControls();
  scheduleNoSleepPoll();
}
function scheduleNoSleepPoll() {
  clearTimeout(noSleepPollTimer);
  if (document.hidden || (noSleepState.mode === "off" && !noSleepState.error)) return;
  noSleepPollTimer = setTimeout(loadNoSleep, 10000);
}
async function setNoSleepMode(mode, trigger) {
  const seq = ++noSleepRequestSeq;
  // Pending badge near the control that opened the menu while the POST is
  // in flight; the button text swaps to the new mode only after the server
  // confirms.
  const target = trigger || noSleepControls()[0];
  const sleepHandle = settingsFeedback && target
    ? settingsFeedback.flashSaving(target, "Saving...")
    : null;
  try {
    const next = await api("/api/no-sleep", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode }),
    });
    if (seq !== noSleepRequestSeq) return;
    noSleepState = next;
    if (sleepHandle) sleepHandle.done("Saved");
  } catch (ex) {
    if (seq !== noSleepRequestSeq) return;
    noSleepState = { mode: "off", until_ms: null, error: ex.message || String(ex), supported: true };
    if (sleepHandle) sleepHandle.fail(ex.message || String(ex));
  }
  syncNoSleepControls();
  scheduleNoSleepPoll();
}
saveOptions();
const soundSetting = el("optSound");
if (soundSetting && !el("optBrowserNotifications"))
  soundSetting
    .closest("label")
    .insertAdjacentHTML(
      "afterend",
      '<label class="option"><input type="checkbox" id="optBrowserNotifications"><span>Browser notifications<small>Ask this browser to show system notifications when an agent becomes blocked or done.</small></span></label>',
    );
if (soundSetting && !el("optAgentSortMode"))
  (el("optBrowserNotifications") || soundSetting)
    .closest("label")
    .insertAdjacentHTML(
      "afterend",
      `<label class="option"><input type="checkbox" id="optGlobalShortcutsEnabled"><span>Global keyboard shortcuts<small>Enable prefix WebUI navigation shortcuts listed under ?.</small></span></label><label class="option"><span>Shortcut prefix<small>Click Record, press desired key combination, then use it before WebUI shortcuts.</small></span><span class="shortcut-capture"><input id="optGlobalShortcutPrefix" readonly${inputAttrs("done")}><button type="button" class="tab add" id="optGlobalShortcutPrefixCapture">Record</button></span></label><label class="option"><input type="checkbox" id="optTerminalPrefixPassthrough"><span>Terminal prefix passthrough<small>While the terminal is focused, send the shortcut prefix to the shell instead of arming shortcuts. Needed for readline Ctrl+B and tmux prefix users; chords still work when focus is elsewhere.</small></span></label><label class="option"><input type="checkbox" id="optShortcutHintToasts"><span>Shortcut hint toasts<small>Show a small toast naming the shortcut each time an action runs, so the prefix keys are learned by use.</small></span></label><label class="option"><span>Search shortcut<small>Optional direct shortcut. Leave disabled if it conflicts with terminal apps.</small></span><span class="shortcut-capture"><input id="optSearchShortcut" readonly${inputAttrs("done")}><button type="button" class="tab add" id="optSearchShortcutCapture">Record</button><button type="button" class="tab add" id="optSearchShortcutClear">Clear</button></span></label><label class="option"><span>Terminal renderer<small>Ghostty is the default: it loads a larger WASM core for stronger VT compatibility and renders Kitty graphics inline. wterm is lightweight but shows an image placeholder. Stored wterm settings migrate to Ghostty once unless you re-choose wterm. Requires reload after switching.</small></span><select class="settings-select" id="optTerminalCore"><option value="ghostty">Ghostty VT core</option><option value="wterm">wterm VT core</option></select></label><label class="option"><span>Terminal font<small>Use installed monospaced font family, including Nerd Fonts used by Neovim.</small></span><input id="optTerminalFontFamily" list="terminalFontPresets" placeholder="&quot;MesloLGS Nerd Font Mono&quot;, monospace"${inputAttrs()}><datalist id="terminalFontPresets"><option value="&quot;MesloLGS Nerd Font Mono&quot;, &quot;MesloLGS NF&quot;, monospace"><option value="&quot;MesloLGS Nerd Font&quot;, &quot;MesloLGS NF&quot;, monospace"><option value="&quot;JetBrainsMono Nerd Font Mono&quot;, &quot;JetBrainsMono Nerd Font&quot;, monospace"><option value="&quot;Hack Nerd Font Mono&quot;, &quot;Hack Nerd Font&quot;, monospace"><option value="&quot;FiraCode Nerd Font Mono&quot;, &quot;FiraCode Nerd Font&quot;, monospace"><option value="&quot;CaskaydiaCove Nerd Font Mono&quot;, &quot;CaskaydiaCove Nerd Font&quot;, monospace"><option value="ui-monospace,SFMono-Regular,Menlo,monospace"></datalist></label><label class="option"><span>Terminal font size<small><span id="terminalFontSizeValue">14</span>px. Applied live; grid re-fits after the change.</small></span><input type="range" id="optTerminalFontSize" min="10" max="22" step="1"></label><label class="option"><input type="checkbox" id="optTerminalLinks"><span>Terminal links<small>Detect http/https URLs in terminal output and open them in a new tab when clicked.</small></span></label><label class="option"><input type="checkbox" id="optTerminalMouseReporting"><span>Terminal mouse reporting<small>Forward mouse clicks and movement to terminal apps. Disabled by default so text stays selectable and pointer movement cannot type raw mouse codes into the shell; scrolling still works.</small></span></label><label class="option"><span>Close panel shortcut<small>Stored in browser storage and available after reopening the tab.</small></span><select class="settings-select" id="optCloseShortcut"><option value="off">Disabled</option><option value="altw">Option+W</option><option value="shiftspacew">Shift+Space then W</option></select></label><label class="option"><span>Agent sorting<small>Turn on status group sorting for the agents sidebar.</small></span><select class="settings-select" id="optAgentSortMode"><option value="off">Default order</option><option value="attention">Custom group order</option><option value="attention_inverted">Working-first preset</option></select></label><div class="option agent-sort-order" id="optAgentStatusOrder"><div><strong>Agent group order</strong><small>Move status groups with arrows. Idle green, working yellow, blocked red, done blue, others gray. Saved in this browser.</small></div><div class="agent-sort-list" id="agentStatusOrderList"></div></div><label class="option"><span>Workspace panel size<small>Percent of sidebar height used by Workspaces. Drag separator or type a percent.</small></span><input id="optSidebarWorkspacePercent" type="number" min="20" max="80" step="1"${inputAttrs("done")}></label><label class="option"><span>Parent workspace close<small>Close panels only (keeps linked worktrees running) or full close with re-open (stops processes, re-opens worktrees with fresh shells).</small></span><select class="settings-select" id="optParentCloseMode"><option value="panels">Close panels only</option><option value="close">Full close + re-open worktrees</option></select></label><label class="option"><span>Group auto-join side<small>Which neighbor panel fills the other half when a rail label drag forms a group: the panel to the right, or to the left.</small></span><select class="settings-select" id="optPaneGroupAutoJoin"><option value="right">Right neighbor</option><option value="left">Left neighbor</option></select></label><label class="option"><input type="checkbox" id="optWorkspaceOpenTerminal"><span>Open terminal with workspace<small>Start a terminal when a workspace opens. Off by default: the workspace opens empty and you add terminals from its surface.</small></span></label><label class="option"><input type="checkbox" id="optCloseWorkspaceOnLastTerminal"><span>Close workspace with last terminal<small>Close the workspace or worktree once its last terminal panel closes, after asking for confirmation. On by default; turn off to keep workspaces open while empty.</small></span></label><label class="option"><input type="checkbox" id="optStuckWorkingEnabled"><span>Ignore stuck working agents<small>Dismiss working agents that appear stuck. Clears automatically on status changes and terminal output.</small></span></label><label class="option"><input type="checkbox" id="optPromptCardsEnabled"><span>Prompt cards in terminal<small>Show a clickable question card when the pane agent is blocked on a dialog. Turn off to answer only inside the terminal.</small></span></label><label class="option"><span>Ignore stuck working for<small>Minutes to keep a local dismissed-working override before showing working again.</small></span><input id="optWorkingDismissMinutes" type="number" min="1" max="1440" step="1"${inputAttrs("done")}></label><label class="option"><span>Workspace sorting<small>Default tree order, shared drag-and-drop order, or attention state priority.</small></span><select class="settings-select" id="optWorkspaceSort"><option value="default">Default</option><option value="drag">Drag&drop</option><option value="state">State</option></select></label><label class="option"><span>Notification scope<small>Choose whether alerts fire in every open tab or only the tab viewing the agent panel.</small></span><select class="settings-select" id="optSoundScope"><option value="current">Current agent tab</option><option value="all">All tabs</option></select></label><label class="option"><span>Notification volume<small><span id="notificationVolumeValue">24</span>% for local attention tone.</small></span><input type="range" id="optNotificationVolume" min="0" max="100" step="1"></label><label class="option"><input type="checkbox" id="optGenerateWorktreeNames"><span>Generate worktree branch names<small>Allow blank Branch name in Worktrees modal. Herdr generates worktree/&lt;name&gt;.</small></span></label><label class="option"><span>Worktree default directory<small>Base directory for generated worktree checkout paths. Relative paths resolve from repo root. Example: ../worktrees.</small></span><input id="optWorktreeDefaultDirectory" placeholder="../worktrees"${inputAttrs()}></label><label class="option"><span>Exploration default directory<small>Prefills new/open workspace, worktree discovery, and Git cleanup scan paths.</small></span><input id="optExplorationDefaultDirectory" placeholder="~/Documents/code"${inputAttrs()}></label><label class="option"><span>Scroll speed<small><span id="scrollLinesValue">3</span> terminal lines per wheel step.</small></span><input type="range" id="optScrollLines" min="1" max="20" step="1"></label><label class="option"><span>Panel tab width<small>Character budget before a tab label ellipsizes. Short labels stay their natural width.</small></span><input id="optPaneTabMaxChars" type="number" min="4" max="60" step="1"${inputAttrs("done")}></label><label class="option"><span>Worktree autodiscover<small>Seconds to wait after path input stops. Set 0 for immediate.</small></span><input type="number" id="optWorktreeAutoDiscover" min="0" max="30" step="0.5"${inputAttrs("done")}></label>`,
    );
const treeIndentSettingAnchor = el("optWorkingDismissMinutes");
if (treeIndentSettingAnchor && !el("optTreeIndentPx"))
  treeIndentSettingAnchor
    .closest("label")
    .insertAdjacentHTML(
      "afterend",
      `<label class="option"><span>Tree indentation<small>Pixels added per folder level in file trees.</small></span><input id="optTreeIndentPx" type="number" min="0" max="40" step="1"${inputAttrs("done")}></label><label class="option"><input type="checkbox" id="optFileBrowserGitStatus"><span>File browser git status colors<small>Color files and directories in the file browser by Git status: red for deleted, yellow for modified, green for new.</small></span></label><label class="option"><input type="checkbox" id="optFileBrowserLineNumbers"><span>File browser line numbers<small>Show line numbers by default when previewing text files.</small></span></label><label class="option"><input type="checkbox" id="optEditorFindShortcutEnabled"><span>File editor search shortcut<small>Let text editors capture Cmd/Ctrl-F for in-editor search. Disable to keep global browser search.</small></span></label><label class="option"><input type="checkbox" id="optEditorEnabled"><span>Code editor enhancements<small>Enable CodeMirror editing enhancements. Files remain editable when this is disabled.</small></span></label><label class="option"><input type="checkbox" id="optEditorWordWrap"><span>Editor word wrap</span></label><label class="option"><span>Editor tab size</span><input id="optEditorTabSize" type="number" min="1" max="8" step="1"${inputAttrs("done")}></label><label class="option"><input type="checkbox" id="optEditorBracketMatching"><span>Editor bracket matching</span></label><label class="option"><input type="checkbox" id="optEditorFolding"><span>Editor code folding</span></label><label class="option"><input type="checkbox" id="optEditorActiveLine"><span>Editor active line highlight</span></label><label class="option"><input type="checkbox" id="optEditorWhitespace"><span>Editor whitespace markers</span></label><label class="option"><input type="checkbox" id="optHeaderSearchEnabled"><span>Header search button and shortcut<small>Show the header magnifier and allow the configured search shortcut to open the palette.</small></span></label><div class="option" id="optSearchSectionOrder"><span>Header search section order<small>Use arrows to move sections. Use the middle button to show or hide each section.</small></span><div id="searchSectionOrderList" class="agent-sort-list"></div></div><label class="option"><span>File/folder search page size<small>Backend result count loaded per lazy page.</small></span><input id="optFileBrowserSearchPageSize" type="number" min="10" max="500" step="10"${inputAttrs("done")}></label><div class="option" id="optSearchFzfStatus" hidden><span>Search ranking<small id="optSearchFzfHint"></small></span></div><label class="option"><span>Content search minimum characters<small>Minimum typed characters before searching file contents.</small></span><input id="optFileContentSearchMinChars" type="number" min="1" max="20" step="1"${inputAttrs("done")}></label><label class="option"><span>Content search page size<small>Backend file groups loaded per lazy page.</small></span><input id="optFileContentSearchPageSize" type="number" min="10" max="500" step="10"${inputAttrs("done")}></label><label class="option"><span>Content search context lines<small>Default lines above and below each match.</small></span><input id="optFileContentSearchContextLines" type="number" min="0" max="20" step="1"${inputAttrs("done")}></label><label class="option"><span>Content search auto-collapse<small>Collapse file groups when result files exceed this count. 0 means never auto-collapse.</small></span><input id="optFileContentSearchAutoCollapseFiles" type="number" min="0" max="200" step="1"${inputAttrs("done")}></label><label class="option"><input type="checkbox" id="optFileContentSearchDefaultExpanded"><span>Content results expanded by default<small>Expand each file group when content results load. Auto-collapse can still collapse very large result sets.</small></span></label><label class="option"><span>Content search matches per file<small>Initial match count loaded per file before lazy expansion.</small></span><input id="optFileContentSearchMatchesPerFile" type="number" min="1" max="50" step="1"${inputAttrs("done")}></label><label class="option"><input type="checkbox" id="optFileContentSearchMatchCase"><span>Content search match case<small>Match upper/lower case exactly in backend content search.</small></span></label><label class="option"><input type="checkbox" id="optFileContentSearchRegex"><span>Content search regular expression<small>Treat content search text as a Rust regex pattern.</small></span></label>`,
    );
groupSettingsSections();
function settingsCollapseKey(title) {
  return "herdr-settings-collapsed:" + String(title).toLowerCase();
}
function isSettingsSectionCollapsed(title) {
  try {
    return localStorage.getItem(settingsCollapseKey(title)) === "1";
  } catch (_) {
    return false;
  }
}
function setSettingsSectionCollapsed(title, collapsed) {
  try {
    if (collapsed) localStorage.setItem(settingsCollapseKey(title), "1");
    else localStorage.removeItem(settingsCollapseKey(title));
  } catch (_) {}
}
function settingsSectionStateKey(title) {
  return String(title).toLowerCase();
}
function decorateSettingsSectionHead(section) {
  const head = section.querySelector(":scope > .settings-section-head");
  if (!head || head.dataset.collapsible === "1") return;
  head.dataset.collapsible = "1";
  head.classList.add("settings-collapsible");
  head.setAttribute("role", "button");
  head.tabIndex = 0;
  head.insertAdjacentHTML(
    "afterbegin",
    '<span class="settings-caret" aria-hidden="true">▾</span>',
  );
  const title = head.querySelector("h3");
  const titleText = title ? title.textContent : "";
  applySettingsSectionCollapsed(section, isSettingsSectionCollapsed(titleText));
  const toggle = () => {
    const next = !section.classList.contains("settings-collapsed");
    applySettingsSectionCollapsed(section, next);
    setSettingsSectionCollapsed(titleText, next);
  };
  head.addEventListener("click", toggle);
  head.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggle();
    }
  });
}
function applySettingsSectionCollapsed(section, collapsed) {
  section.classList.toggle("settings-collapsed", !!collapsed);
  const head = section.querySelector(":scope > .settings-section-head");
  if (head) head.setAttribute("aria-expanded", collapsed ? "false" : "true");
}
function groupSettingsSections() {
  if (!settingsBody) return;
  const sectionDefs = [
    {
      title: "Appearance",
      desc: "Theme mode, color palette, and density.",
      ids: ["optTheme", "optDensity"],
      blocks: ["themeColorsApply"],
    },
    {
      title: "Terminal input",
      desc: "Viewport sizing, scrolling, and keyboard behavior.",
      ids: [
        "optOverflow",
        "optFit",
        "optShiftEnterNewline",
        "optScrollLines",
        "optPaneTabMaxChars",
        "optTerminalCore",
        "optTerminalFontFamily",
        "optTerminalFontSize",
        "optTerminalLinks",
        "optTerminalMouseReporting",
      ],
    },
    {
      title: "Shortcuts",
      desc: "Global shortcut prefix and direct shortcuts.",
      ids: [
        "optGlobalShortcutsEnabled",
        "optGlobalShortcutPrefix",
        "optTerminalPrefixPassthrough",
        "optShortcutHintToasts",
        "optSearchShortcut",
        "optCloseShortcut",
      ],
    },
    {
      title: "Workspace behavior",
      desc: "How workspaces open, sort, split, and close.",
      ids: [
        "optParentCloseMode",
        "optWorkspaceOpenTerminal",
        "optCloseWorkspaceOnLastTerminal",
        "optWorkspaceSort",
        "optSidebarWorkspacePercent",
      ],
    },
    {
      title: "Worktrees",
      desc: "Discovery, naming, and default workspace/worktree locations.",
      ids: [
        "optGenerateWorktreeNames",
        "optWorktreeDefaultDirectory",
        "optExplorationDefaultDirectory",
        "optWorktreeAutoDiscover",
      ],
    },
    {
      title: "File browser",
      desc: "Tree display, navigation, and Git status colors.",
      ids: ["optTreeIndentPx", "optFileBrowserGitStatus", "optFileBrowserLineNumbers", "optEditorFindShortcutEnabled", "optHeaderSearchEnabled", "optSearchSectionOrder", "optFileBrowserSearchPageSize", "optFileContentSearchMinChars", "optFileContentSearchPageSize", "optFileContentSearchContextLines", "optFileContentSearchAutoCollapseFiles", "optFileContentSearchDefaultExpanded", "optFileContentSearchMatchesPerFile", "optFileContentSearchMatchCase", "optFileContentSearchRegex"],
    },
    {
      title: "Editor",
      desc: "Editing behavior, readability, and performance controls.",
      ids: ["optEditorEnabled", "optEditorWordWrap", "optEditorTabSize", "optEditorBracketMatching", "optEditorFolding", "optEditorActiveLine", "optEditorWhitespace"],
    },
    {
      title: "Agents and alerts",
      desc: "Attention sorting and notification alerts.",
      ids: [
        "optSound",
        "optBrowserNotifications",
        "optSoundScope",
        "optNotificationVolume",
        "optAgentSortMode",
        "optAgentStatusOrder",
        "optStuckWorkingEnabled",
        "optPromptCardsEnabled",
        "optWorkingDismissMinutes",
      ],
    },
    {
      title: "Server",
      desc: "Network access and server-side power behavior.",
      blocks: ["optServerBind"],
    },
    ...settingsModules.flatMap((module) => {
      // A module whose html already contains a complete .settings-section
      // is unwrapped into the body; building another section from ids would
      // duplicate it, so only modules without their own section get one.
      const hasOwnSection = module.html && module.html.includes("settings-section-head");
      if (hasOwnSection) return [];
      return [{
        title: module.title,
        desc: module.desc || "Module settings.",
        ids: module.ids || [],
        blocks: module.blocks || [],
      }];
    }),
  ];
  const existing = new Map();
  for (const section of Array.from(settingsBody.querySelectorAll(":scope > .settings-section"))) {
    const head = section.querySelector(":scope > .settings-section-head h3");
    if (head) existing.set(settingsSectionStateKey(head.textContent), section);
  }
  for (const def of sectionDefs) {
    const nodes = [];
    for (const id of def.ids || []) {
      const control = el(id);
      const row = control && control.closest(".option");
      if (row && !nodes.includes(row)) nodes.push(row);
    }
    for (const id of def.blocks || []) {
      const control = el(id);
      const block =
        control &&
        (control.closest(".theme-customizer") ||
          control.closest(".server-settings"));
      if (block && !nodes.includes(block)) nodes.push(block);
    }
    if (!nodes.length) continue;
    let section = existing.get(settingsSectionStateKey(def.title));
    if (section) {
      for (const node of nodes) {
        if (node.parentElement !== section) section.appendChild(node);
      }
      continue;
    }
    section = document.createElement("section");
    section.className = "settings-section";
    section.innerHTML = `<div class="settings-section-head"><h3>${def.title}</h3><p>${def.desc}</p></div>`;
    for (const node of nodes) section.appendChild(node);
    settingsBody.appendChild(section);
    existing.set(settingsSectionStateKey(def.title), section);
  }
  for (const section of Array.from(settingsBody.querySelectorAll(":scope > .settings-section"))) {
    decorateSettingsSectionHead(section);
  }
  if (window.HerdrSettingsSections)
    window.HerdrSettingsSections.syncSettingsNav();
  if (typeof filterSettings === "function") filterSettings();
}
function setupSettingsSearch() {
  const input = el("settingsSearch"),
    body = settingsBody;
  if (!input || !body || body.dataset.search === "1") return;
  const empty = document.createElement("div");
  empty.className = "settings-empty settings-filter-hidden";
  empty.textContent = "No settings match your search.";
  body.appendChild(empty);
  input.addEventListener("input", filterSettings);
  body.dataset.search = "1";
  filterSettings();
}
function openSettingsModal() {
  // Plain open; the merged-modal module layers the section rail and the
  // Help & Shortcuts target on top through its own openSettingsModalAt.
  const sections = window.HerdrSettingsSections;
  if (sections) {
    sections.openSettingsModalAt();
    return;
  }
  const m = el("settingsModal");
  if (!m) return;
  if (window.HerdrModalFocus) window.HerdrModalFocus.rememberModalOpener("settingsModal");
  m.style.display = "grid";
  prepareSettingsModalOpen();
}
function prepareSettingsModalOpen() {
  applyOptions();
  loadServerSettings();
  watchSettingsConfirmRows();
  if (window.HerdrSettingsSections)
    window.HerdrSettingsSections.syncSettingsNav();
  const input = el("settingsSearch");
  if (!input) return;
  input.value = "";
  filterSettings();
  requestAnimationFrame(() => input.focus());
}
function filterSettings() {
  const input = el("settingsSearch"),
    body = settingsBody;
  if (!input || !body) return;
  const query = input.value.trim().toLowerCase();
  // An active search expands collapsed sections so matching rows are
  // visible; clearing the search restores the user's collapse choices.
  const searching = !!query;
  let visibleSections = 0;
  const sections = Array.from(body.children || []).filter((node) =>
    node.classList.contains("settings-section"),
  );
  for (const section of sections) {
    // Help & Shortcuts (a merged-modal section) holds a reference
    // document, not settings rows; the search filters settings sections
    // only. The merged-modal module owns that section — when it is not
    // installed there is no help section in the loop.
    if (section.classList.contains("settings-help-section")) {
      section.classList.toggle("settings-filter-hidden", searching);
      continue;
    }
    const sectionHead = section.querySelector(".settings-section-head");
    const sectionMatches =
      !query ||
      (sectionHead && sectionHead.textContent.toLowerCase().includes(query));
    let visibleRows = 0;
    const rows = Array.from(section.children || []).filter(
      (node) => !node.classList.contains("settings-section-head"),
    );
    for (const row of rows) {
      const match = sectionMatches || row.textContent.toLowerCase().includes(query);
      row.classList.toggle("settings-filter-hidden", !match);
      if (match) visibleRows += 1;
    }
    const visible = sectionMatches || visibleRows > 0;
    section.classList.toggle("settings-filter-hidden", !visible);
    if (visible) visibleSections += 1;
    if (searching && visible) {
      section.classList.add("settings-search-expanded");
    } else {
      section.classList.remove("settings-search-expanded");
    }
  }
  const empty = body.querySelector(".settings-empty");
  if (empty) empty.classList.toggle("settings-filter-hidden", visibleSections > 0);
}
setupSettingsSearch();
function applyOptions() {
  const shell = el("terminalShell");
  if (shell) shell.classList.toggle("no-overflow", !options.overflow);
  const overflow = el("optOverflow"),
    fitOpt = el("optFit"),
    shiftEnterNewline = el("optShiftEnterNewline"),
    sound = el("optSound"),
    browserNotifications = el("optBrowserNotifications"),
    globalShortcutsEnabled = el("optGlobalShortcutsEnabled"),
    globalShortcutPrefix = el("optGlobalShortcutPrefix"),
    shortcutHintToasts = el("optShortcutHintToasts"),
    searchShortcut = el("optSearchShortcut"),
    terminalFontFamily = el("optTerminalFontFamily"),
    terminalFontSize = el("optTerminalFontSize"),
    terminalFontSizeValue = el("terminalFontSizeValue"),
    terminalCore = el("optTerminalCore"),
    terminalLinks = el("optTerminalLinks"),
    terminalMouseReporting = el("optTerminalMouseReporting"),
    themeSelect = el("optTheme"),
    closeShortcut = el("optCloseShortcut"),
    sortAgents = el("optAgentSortMode"),
    sidebarWorkspacePercent = el("optSidebarWorkspacePercent"),
    parentCloseMode = el("optParentCloseMode"),
    paneGroupAutoJoin = el("optPaneGroupAutoJoin"),
    workspaceOpenTerminal = el("optWorkspaceOpenTerminal"),
    closeWorkspaceOnLastTerminal = el("optCloseWorkspaceOnLastTerminal"),
    stuckWorkingEnabled = el("optStuckWorkingEnabled"),
    promptCardsEnabled = el("optPromptCardsEnabled"),
    workingDismissMinutes = el("optWorkingDismissMinutes"),
    workspaceSort = el("optWorkspaceSort"),
    soundScope = el("optSoundScope"),
    notificationVolume = el("optNotificationVolume"),
    notificationVolumeValue = el("notificationVolumeValue"),
    scrollLines = el("optScrollLines"),
    paneTabMaxChars = el("optPaneTabMaxChars"),
    treeIndentPx = el("optTreeIndentPx"),
    fileBrowserGitStatus = el("optFileBrowserGitStatus"),
    fileBrowserLineNumbers = el("optFileBrowserLineNumbers"),
    editorFindShortcutEnabled = el("optEditorFindShortcutEnabled"),
    editorEnabled = el("optEditorEnabled"),
    editorWordWrap = el("optEditorWordWrap"),
    editorTabSize = el("optEditorTabSize"),
    editorBracketMatching = el("optEditorBracketMatching"),
    editorFolding = el("optEditorFolding"),
    editorActiveLine = el("optEditorActiveLine"),
    editorWhitespace = el("optEditorWhitespace"),
    headerSearchEnabled = el("optHeaderSearchEnabled"),
    fileBrowserSearchPageSize = el("optFileBrowserSearchPageSize"),
    fileContentSearchMinChars = el("optFileContentSearchMinChars"),
    fileContentSearchPageSize = el("optFileContentSearchPageSize"),
    fileContentSearchContextLines = el("optFileContentSearchContextLines"),
    fileContentSearchAutoCollapseFiles = el("optFileContentSearchAutoCollapseFiles"),
    fileContentSearchDefaultExpanded = el("optFileContentSearchDefaultExpanded"),
    fileContentSearchMatchesPerFile = el("optFileContentSearchMatchesPerFile"),
    fileContentSearchMatchCase = el("optFileContentSearchMatchCase"),
    fileContentSearchRegex = el("optFileContentSearchRegex"),
    scrollLinesValue = el("scrollLinesValue"),
    worktreeAutoDiscover = el("optWorktreeAutoDiscover"),
    generateWorktreeNames = el("optGenerateWorktreeNames"),
    worktreeDefaultDirectory = el("optWorktreeDefaultDirectory"),
    explorationDefaultDirectory = el("optExplorationDefaultDirectory"),
    closeShortcutCurrent = el("closeShortcutCurrent");
  if (overflow) overflow.checked = !!options.overflow;
  if (fitOpt) fitOpt.checked = !!options.fitToBrowser;
  if (shiftEnterNewline)
    shiftEnterNewline.checked = options.shiftEnterNewline !== false;
  if (sound) sound.checked = !!options.sound;
  if (browserNotifications) {
    browserNotifications.checked = !!options.browserNotifications;
    browserNotifications.disabled = !("Notification" in window);
  }
  if (globalShortcutsEnabled)
    globalShortcutsEnabled.checked = options.globalShortcutsEnabled !== false;
  const terminalPrefixPassthrough = el("optTerminalPrefixPassthrough");
  if (terminalPrefixPassthrough)
    terminalPrefixPassthrough.checked = options.terminalPrefixPassthrough === true;
  if (shortcutHintToasts)
    shortcutHintToasts.checked = options.shortcutHintToasts !== false;
  if (options.shortcutHintToasts === false && typeof hideShortcutHintToast === "function")
    hideShortcutHintToast();
  if (globalShortcutPrefix)
    globalShortcutPrefix.value = globalShortcutPrefixLabel();
  if (searchShortcut) searchShortcut.value = searchShortcutLabel();
  const prefixKey = el("shortcutPrefixKey");
  if (prefixKey) prefixKey.textContent = globalShortcutPrefixLabel();
  renderShortcutEditor();
  if (terminalFontFamily)
    terminalFontFamily.value = options.terminalFontFamily || "";
  if (terminalFontSize)
    terminalFontSize.value = String(options.terminalFontSize || 14);
  if (terminalFontSizeValue)
    terminalFontSizeValue.textContent = String(options.terminalFontSize || 14);
  if (terminalCore)
    terminalCore.value = HerdrAppHelpers.resolveTerminalCore(options.terminalCore);
  if (terminalLinks)
    terminalLinks.checked = options.terminalLinks !== false;
  if (terminalMouseReporting)
    terminalMouseReporting.checked = options.terminalMouseReporting === true;
  if (themeSelect) themeSelect.value = themeMode;
  const densitySelect = el("optDensity");
  if (densitySelect) densitySelect.value = normalizeDensity(options.density);
  if (closeShortcut) closeShortcut.value = options.closeShortcut || "off";
  if (closeShortcutCurrent)
    closeShortcutCurrent.textContent = closeShortcutLabel();
  if (sortAgents) sortAgents.value = options.agentSortMode || "off";
  if (sidebarWorkspacePercent)
    applySidebarWorkspacePercent(options.sidebarWorkspacePercent ?? 68);
  applySidebarWidth(options.sidebarWidth ?? 330);
  applyRightSidebarWidth(options.rightSidebarWidth ?? 320);
  renderAgentStatusOrderSettings();
  if (parentCloseMode)
    parentCloseMode.value = options.parentCloseMode || "panels";
  if (paneGroupAutoJoin)
    paneGroupAutoJoin.value = options.paneGroupAutoJoin || "right";
  if (workspaceOpenTerminal)
    workspaceOpenTerminal.checked = options.workspaceOpenTerminal === true;
  if (closeWorkspaceOnLastTerminal)
    closeWorkspaceOnLastTerminal.checked =
      options.closeWorkspaceOnLastTerminal !== false;
  if (stuckWorkingEnabled)
    stuckWorkingEnabled.checked = options.stuckWorkingEnabled !== false;
  if (promptCardsEnabled)
    promptCardsEnabled.checked = options.promptCardsEnabled !== false;
  if (workingDismissMinutes)
    workingDismissMinutes.value = String(options.workingDismissMinutes || 30);
  if (workspaceSort) workspaceSort.value = options.workspaceSort || "default";
  if (soundScope) soundScope.value = options.soundScope || "current";
  if (notificationVolume)
    notificationVolume.value = String(Math.round((options.notificationVolume ?? 0.24) * 100));
  if (notificationVolumeValue)
    notificationVolumeValue.textContent = String(
      Math.round((options.notificationVolume ?? 0.24) * 100),
    );
  if (scrollLines) scrollLines.value = String(options.scrollLines || 3);
  if (paneTabMaxChars)
    paneTabMaxChars.value = String(options.paneTabMaxChars || 20);
  if (treeIndentPx) treeIndentPx.value = String(options.treeIndentPx ?? 14);
  if (fileBrowserGitStatus)
    fileBrowserGitStatus.checked = !!options.fileBrowserGitStatus;
  if (fileBrowserLineNumbers)
    fileBrowserLineNumbers.checked = !!options.fileBrowserLineNumbers;
  if (editorFindShortcutEnabled)
    editorFindShortcutEnabled.checked = options.editorFindShortcutEnabled !== false;
  if (editorEnabled) editorEnabled.checked = options.editorEnabled !== false;
  if (editorWordWrap) editorWordWrap.checked = options.editorWordWrap !== false;
  if (editorTabSize) editorTabSize.value = String(options.editorTabSize || 2);
  if (editorBracketMatching) editorBracketMatching.checked = options.editorBracketMatching !== false;
  if (editorFolding) editorFolding.checked = options.editorFolding !== false;
  if (editorActiveLine) editorActiveLine.checked = options.editorActiveLine !== false;
  if (editorWhitespace) editorWhitespace.checked = options.editorWhitespace === true;
  if (headerSearchEnabled)
    headerSearchEnabled.checked = options.headerSearchEnabled !== false;
  renderSearchSectionOrderSettings();
  if (fileBrowserSearchPageSize)
    fileBrowserSearchPageSize.value = String(options.fileBrowserSearchPageSize ?? 100);
  // fzf status from the boot probe: shown once /api/versions answered,
  // so the hint never lags behind the actual ranking engine.
  const fzfStatus = el("optSearchFzfStatus");
  const fzfHint = el("optSearchFzfHint");
  if (fzfStatus && fzfHint && typeof state.fzfAvailable === "boolean") {
    fzfStatus.hidden = false;
    fzfHint.textContent = state.fzfAvailable
      ? "fzf is installed. Search results are ranked with fzf."
      : "fzf is not installed. Search still ranks results, better with fzf (brew install fzf).";
  }
  if (fileContentSearchMinChars)
    fileContentSearchMinChars.value = String(options.fileContentSearchMinChars ?? 3);
  if (fileContentSearchPageSize)
    fileContentSearchPageSize.value = String(options.fileContentSearchPageSize ?? 50);
  if (fileContentSearchContextLines)
    fileContentSearchContextLines.value = String(options.fileContentSearchContextLines ?? 2);
  if (fileContentSearchAutoCollapseFiles)
    fileContentSearchAutoCollapseFiles.value = String(options.fileContentSearchAutoCollapseFiles ?? 0);
  if (fileContentSearchDefaultExpanded)
    fileContentSearchDefaultExpanded.checked = options.fileContentSearchDefaultExpanded !== false;
  if (fileContentSearchMatchesPerFile)
    fileContentSearchMatchesPerFile.value = String(options.fileContentSearchMatchesPerFile ?? 5);
  if (fileContentSearchMatchCase)
    fileContentSearchMatchCase.checked = options.fileContentSearchMatchCase === true;
  if (fileContentSearchRegex)
    fileContentSearchRegex.checked = options.fileContentSearchRegex === true;
  document.body.style.setProperty("--herdr-tree-indent", `${options.treeIndentPx ?? 14}px`);
  document.body.style.setProperty("--pane-tab-max-chars", String(options.paneTabMaxChars || 20));
  if (scrollLinesValue)
    scrollLinesValue.textContent = String(options.scrollLines || 3);
  if (worktreeAutoDiscover)
    worktreeAutoDiscover.value = String(
      options.worktreeAutoDiscoverSeconds ?? 3,
    );
  if (generateWorktreeNames)
    generateWorktreeNames.checked = !!options.generateWorktreeNames;
  if (worktreeDefaultDirectory)
    worktreeDefaultDirectory.value = options.worktreeDefaultDirectory || "";
  if (explorationDefaultDirectory)
    explorationDefaultDirectory.value = options.explorationDefaultDirectory || "";
  for (const module of settingsModules) {
    if (typeof module.apply === "function") module.apply(options);
  }
  const actionsButton = el("headerActionsButton");
  if (actionsButton) {
    actionsButton.hidden = options.headerSearchEnabled === false;
    actionsButton.disabled = options.headerSearchEnabled === false;
  }
  syncGitWorkspaceToggle();
  syncThemeColorInputs();
  const worktreeNewBranch = el("worktreeNewBranch"),
    worktreeNewPath = el("worktreeNewPath");
  if (worktreeNewBranch)
    worktreeNewBranch.placeholder = options.generateWorktreeNames
      ? "optional, generated if blank"
      : "required unless selecting existing branch";
  if (worktreeNewPath)
    worktreeNewPath.placeholder = options.generateWorktreeNames
      ? "filled after branch name"
      : "auto-filled from branch name";
  fitTerminalShell();
  if (options.fitToBrowser) {
    const fit = browserTerminalSize();
    if (fit) {
      state.termCols = fit.cols;
      state.termRows = fit.rows;
      if (window.HerdrTerminalRenderer) connectTerminal();
    }
  }
  syncShortcutTooltips();
}
function renderAgentStatusOrderSettings() {
  const list = el("agentStatusOrderList"),
    container = el("optAgentStatusOrder");
  if (!list || !container) return;
  const disabled = options.agentSortMode === "off";
  container.classList.toggle("disabled", disabled);
  list.innerHTML = normalizeAgentStatusOrder(options.agentStatusOrder)
    .map((key, index, order) => {
      const [, label, color] = agentStatusGroupByKey[key] || [key, key, "gray"];
      return `<div class="agent-sort-row" data-status="${escapeAttr(key)}"><span class="agent-sort-chip ${escapeAttr(color)}">${escapeHtml(label)}</span><span class="agent-sort-buttons"><button type="button" class="mini" ${index === 0 ? "disabled" : ""} onclick="moveAgentStatusGroup('${escapeAttr(key)}',-1)">↑</button><button type="button" class="mini" ${index === order.length - 1 ? "disabled" : ""} onclick="moveAgentStatusGroup('${escapeAttr(key)}',1)">↓</button></span></div>`;
    })
    .join("");
}
function moveAgentStatusGroup(key, delta) {
  const order = normalizeAgentStatusOrder(options.agentStatusOrder);
  const index = order.indexOf(key);
  const nextIndex = index + delta;
  if (index < 0 || nextIndex < 0 || nextIndex >= order.length) return;
  [order[index], order[nextIndex]] = [order[nextIndex], order[index]];
  options.agentStatusOrder = order;
  if (options.agentSortMode === "off") options.agentSortMode = "attention";
  saveOptions();
  applyOptions();
  render();
}
function renderSearchSectionOrderSettings() {
  const list = el("searchSectionOrderList"),
    container = el("optSearchSectionOrder");
  if (!list || !container) return;
  const disabled = options.headerSearchEnabled === false;
  container.classList.toggle("disabled", disabled);
  list.innerHTML = normalizeSearchSectionOrder(options.searchSectionOrder)
    .map((key, index, order) => {
      const [, label, desc] = searchSectionGroupByKey[key] || [key, key, ""];
      const enabled = searchSectionEnabled(key);
      return `<div class="agent-sort-row" data-section="${escapeAttr(key)}"><span class="agent-sort-chip gray"><strong>${escapeHtml(label)}</strong><small>${escapeHtml(desc)}</small></span><span class="agent-sort-buttons"><button type="button" class="mini" ${index === 0 ? "disabled" : ""} onclick="moveSearchSectionGroup('${escapeAttr(key)}',-1)" title="Move ${escapeAttr(label)} up">↑</button><button type="button" class="mini ${enabled ? "active" : ""}" onclick="toggleSearchSectionGroup('${escapeAttr(key)}')" title="${enabled ? "Hide" : "Show"} ${escapeAttr(label)}">${enabled ? "Shown" : "Hidden"}</button><button type="button" class="mini" ${index === order.length - 1 ? "disabled" : ""} onclick="moveSearchSectionGroup('${escapeAttr(key)}',1)" title="Move ${escapeAttr(label)} down">↓</button></span></div>`;
    })
    .join("");
}
function toggleSearchSectionGroup(key) {
  const optionKey = searchSectionOptionKey(String(key || ""));
  if (!optionKey) return;
  options[optionKey] = options[optionKey] === false;
  saveOptions();
  applyOptions();
}
function moveSearchSectionGroup(key, delta) {
  const order = normalizeSearchSectionOrder(options.searchSectionOrder);
  const index = order.indexOf(key);
  const nextIndex = index + delta;
  if (index < 0 || nextIndex < 0 || nextIndex >= order.length) return;
  [order[index], order[nextIndex]] = [order[nextIndex], order[index]];
  options.searchSectionOrder = order.join(",");
  saveOptions();
  applyOptions();
}
function setSidebarWorkspacePercent(value) {
  options.sidebarWorkspacePercent = normalizeSidebarWorkspacePercent(value);
  saveOptions();
  applySidebarWorkspacePercent(options.sidebarWorkspacePercent);
}
function applySidebarWorkspacePercent(value) {
  const percent = normalizeSidebarWorkspacePercent(value);
  document.body.style.setProperty("--sidebar-workspace-percent", `${percent}%`);
  const input = el("optSidebarWorkspacePercent");
  if (input) input.value = String(percent);
  return percent;
}
function previewSidebarWorkspacePercent(value) {
  return applySidebarWorkspacePercent(value);
}
// Width state is an inline custom property on #app itself: the element
// declares the stock fallbacks, so a body-level write would be shadowed by
// #app's own --sidebar-width when grid-template-columns resolves.
function applySidebarWidth(value) {
  const width = normalizeSidebarWidth(value, 330);
  const app = el("app");
  if (app) app.style.setProperty("--sidebar-width", `${width}px`);
  return width;
}
function applyRightSidebarWidth(value) {
  const width = normalizeSidebarWidth(value, 320);
  const app = el("app");
  if (app) app.style.setProperty("--right-sidebar-width", `${width}px`);
  return width;
}
function setSidebarWidth(value) {
  options.sidebarWidth = normalizeSidebarWidth(value, 330);
  saveOptions();
  applySidebarWidth(options.sidebarWidth);
}
function setRightSidebarWidth(value) {
  options.rightSidebarWidth = normalizeSidebarWidth(value, 320);
  saveOptions();
  applyRightSidebarWidth(options.rightSidebarWidth);
}
function resetSidebarWidths() {
  setSidebarWidth(defaultOptions.sidebarWidth);
  setRightSidebarWidth(defaultOptions.rightSidebarWidth);
}
function syncThemeColorInputs() {
  for (const mode of ["dark", "light"]) {
    const colors = options.themeColors[mode] || themeColorDefaults[mode];
    for (const [key] of themeColorFields) {
      const input = el(themeColorInputId(mode, key));
      if (input) input.value = colors[key];
    }
  }
}
function closeShortcutLabel() {
  if (options.closeShortcut === "altw") return "Option+W";
  if (options.closeShortcut === "shiftspacew") return "Shift+Space, W";
  return "Disabled";
}
function saveCloseShortcutOption() {
  options.closeShortcut = el("optCloseShortcut").value;
  closeChordUntil = 0;
  saveOptions();
  applyOptions();
}
function readThemeColorInputs() {
  for (const mode of ["dark", "light"]) {
    for (const [key] of themeColorFields) {
      const input = el(themeColorInputId(mode, key));
      if (input) options.themeColors[mode][key] = input.value;
    }
  }
  options.themeColors = normalizeThemeColors(
    options.themeColors,
    themeColorDefaults,
  );
}
function applyThemeColorsFromSettings() {
  readThemeColorInputs();
  saveOptions();
  syncThemeColorInputs();
  applyTheme();
  render();
  // Buttons do not reliably take focus on click (Safari), so the
  // activeElement fallback in saveOptions() may miss; flash the row
  // explicitly for a guaranteed saved confirmation.
  const row = el("themeColorsApply");
  if (row && row.closest) flashSettingsApplied(row.closest(".theme-customizer"));
}
function applyThemeColorProfile(name) {
  options.themeColors = normalizeThemeColors(
    themeColorProfiles[name] || themeColorProfiles.default,
    themeColorDefaults,
  );
  saveOptions();
  syncThemeColorInputs();
  applyTheme();
  render();
  const row = el("themeColorsApply");
  if (row && row.closest) flashSettingsApplied(row.closest(".theme-customizer"));
}
function effectiveTheme() {
  const mode = normalizeThemeMode(themeMode);
  if (mode === "dark") return "dark";
  if (mode === "light") return "light";
  if (window.matchMedia)
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  return "light";
}
function terminalTheme() {
  const mode = effectiveTheme();
  const colors = options.themeColors[mode] || themeColorDefaults[mode];
  // ANSI palette comes from --term-* tokens in shared/tokens.css so the
  // terminal follows the CSS palette; the JS table stays as fallback for
  // environments where getComputedStyle is unavailable (tests, SSR).
  const tokenPalette = window.HerdrAppHelpers && window.HerdrAppHelpers.readTerminalThemeTokens
    ? window.HerdrAppHelpers.readTerminalThemeTokens()
    : null;
  return {
    ...(themes[mode] || themes.light),
    ...(tokenPalette || {}),
    background: colors.background,
    foreground: colors.foreground,
    cursor: colors.cursor,
    selectionBackground: colors.selectionBackground,
  };
}
function shiftEnterSequence() {
  return "\n";
}
function terminalFontFamily() {
  return HerdrAppHelpers.resolveTerminalFontFamily(options.terminalFontFamily);
}
function applyTerminalFont() {
  if (!term) return;
  const family = terminalFontFamily();
  if (term.setFontFamily) term.setFontFamily(family);
  if (term.setFontSize) term.setFontSize(options.terminalFontSize || 14);
  // Font geometry changed: drop the cached cell metrics so the next fit
  // re-measures instead of reusing stale dimensions.
  if (window.HerdrTerminalFit && window.HerdrTerminalFit.invalidateCellSizeCache)
    window.HerdrTerminalFit.invalidateCellSizeCache();
}
function applyTheme() {
  themeMode = normalizeThemeMode(themeMode);
  const current = effectiveTheme();
  lastEffectiveTheme = current;
  const light = current === "light";
  document.body.classList.toggle("light", light);
  document.documentElement.dataset.herdrTheme = current;
  applyThemeColorVars(current);
  const toggle = el("themeToggle");
  if (toggle) {
    toggle.textContent =
      themeMode === "auto" ? "A" : themeMode === "dark" ? "☾" : "☀";
    toggle.dataset.themeMode = themeMode;
    toggle.dataset.effectiveTheme = current;
    toggle.title = themeModeTitle(current);
    toggle.setAttribute("aria-pressed", light ? "true" : "false");
    toggle.setAttribute(
      "aria-label",
      "Theme: " + themeMode + ", currently " + current + ". Activate to switch.",
    );
  }
  const themeSelect = el("optTheme");
  if (themeSelect) themeSelect.value = themeMode;
  localStorage.setItem("herdr-web-theme", themeMode);
  if (term && term.setTheme) term.setTheme(terminalTheme());
  if (window.HerdrPaneTerminals && typeof window.HerdrPaneTerminals.applyThemeAll === "function")
    window.HerdrPaneTerminals.applyThemeAll();
  if (window.HerdrMarkdownPreview && window.HerdrMarkdownPreview.refreshTheme)
    window.HerdrMarkdownPreview.refreshTheme();
  fitTerminalShell();
}
function normalizeDensity(value) {
  return value === "compact" ? "compact" : "default";
}
function applyDensity() {
  // Compact scales down chrome UI only: the [data-density] attribute
  // overrides the type scale and control heights in tokens.css. The
  // terminal keeps its own font size setting and is refit against the
  // changed shell geometry.
  const density = normalizeDensity(options.density);
  document.documentElement.dataset.density = density;
  const select = el("optDensity");
  if (select) select.value = density;
  if (typeof HerdrScheduleTerminalResize === "function")
    HerdrScheduleTerminalResize();
  else if (typeof fitTerminalShell === "function") fitTerminalShell();
}
function themeModeTitle(current) {
  if (themeMode === "auto")
    return "Theme: auto (currently " + current + ") - follows system. Activate for dark.";
  if (themeMode === "dark") return "Theme: dark. Activate for light.";
  return "Theme: light. Activate for auto (follows system).";
}
function applyThemeColorVars(mode) {
  const colors = options.themeColors[mode] || themeColorDefaults[mode];
  for (const [key, , cssVar] of themeColorFields) {
    if (cssVar) document.body.style.setProperty(cssVar, colors[key]);
  }
}
function el(id) {
  return document.getElementById(id);
}
function askQuestion({ title = "Confirm action", message = "Continue?", confirmText = "Confirm", danger = false } = {}) {
  const modal = el("questionModal");
  if (!modal) return Promise.resolve(confirm(message));
  el("questionTitle").textContent = title;
  el("questionMessage").textContent = message;
  // remember the opener before confirm steals focus so closeQuestion can
  // hand it back on every close path (confirm, cancel, x, esc, enter)
  state.questionOpener =
    document.activeElement && typeof document.activeElement.focus === "function"
      ? document.activeElement
      : null;
  const confirmButton = el("questionConfirm");
  if (confirmButton) {
    confirmButton.textContent = confirmText;
    confirmButton.classList.toggle("danger", !!danger);
  }
  // display flips before focus: focusing a node inside a display:none
  // subtree is a silent no-op, which strands keyboard users on the
  // element behind the modal (Escape then routes to that surface's own
  // keydown handler instead of the modal cascade).
  modal.style.display = "grid";
  if (confirmButton) confirmButton.focus();
  return new Promise((resolve) => {
    state.questionResolve = resolve;
  });
}
function closeQuestion(answer) {
  const modal = el("questionModal");
  if (modal) {
    modal.style.display = "none";
    if (window.HerdrModalDrag) window.HerdrModalDrag.resetByBackdrop(modal);
  }
  const resolve = state.questionResolve;
  state.questionResolve = null;
  const opener = state.questionOpener;
  state.questionOpener = null;
  if (opener && document.contains(opener)) opener.focus();
  if (resolve) resolve(!!answer);
}
function gitUiEnabled() {
  return options.gitUiEnabled !== false;
}
// Right sidebar rail: Files/Git/Search select the right sidebar column
// view (clicking the active one toggles the column collapse), Search
// hosts the embedded search panel there. The center-area terminal stays
// available from pane tabs.
function setupRightSidebarRail() {
  const rail = el("rightSidebarRail");
  if (!rail) return;
  const files = el("rightRailFiles");
  if (files && !files.innerHTML) files.innerHTML = appIcon("file");
  const git = el("rightRailGit");
  if (git && !git.innerHTML) git.innerHTML = appIcon("git");
  const search = el("rightRailSearch");
  if (search && !search.innerHTML) search.innerHTML = '<span aria-hidden="true">⌕</span>';
  const notes = el("rightRailNotes");
  if (notes && !notes.innerHTML) notes.innerHTML = appIcon("pencil");
  if (!rail.__herdrWired) {
    rail.__herdrWired = true;
    if (files) files.onclick = () => openWorkspaceFileBrowser(state.ws);
    if (git) git.onclick = () => openWorkspaceGitUi(state.ws);
    if (search) search.onclick = () => openWorkspaceSearchPanel(state.ws);
    if (notes) notes.onclick = () => openWorkspaceNotesPanel(state.ws);
  }
  syncRightSidebarRail();
}
function syncRightSidebarRail() {
  const files = el("rightRailFiles"),
    git = el("rightRailGit"),
    search = el("rightRailSearch"),
    notes = el("rightRailNotes");
  if (!files && !git) return;
  const mode = currentWorkspaceShellMode();
  const collapsed = !!(window.HerdrRightSidebar && window.HerdrRightSidebar.collapsed && window.HerdrRightSidebar.collapsed());
  // The remembered mode alone must not light a rail button: a fresh boot
  // never auto-opens a panel (boot-clean rule), so the column can hold
  // nothing while the persisted mode says files/git/search. Active reads
  // the hosted panel instead, and the rail stays neutral until a drawer
  // actually mounts its panel in the column.
  const hosted = window.HerdrRightSidebar && window.HerdrRightSidebar.isHosted
    ? (panelId) => window.HerdrRightSidebar.isHosted(panelId)
    : () => false;
  const set = (button, value, panelId) => {
    if (!button) return;
    const active = mode === value && !collapsed && hosted(panelId);
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  };
  set(files, "files", "fileBrowserPanel");
  set(git, "git", "gitUiPanel");
  set(search, "search", "searchPanel");
  set(notes, "notes", "notesPanel");
}
function themeToggleIcon() {
  if (themeMode === "auto") return `${appIcon("themeAuto")}<sub>A</sub>`;
  return themeMode === "dark" ? '<span aria-hidden="true">☾</span>' : '<span aria-hidden="true">☀</span>';
}
function setupSessionChrome() {
  const head = document.querySelector(".head");
  const headerActions = el("headerActionsButton");
  const oldSessionButton = el("sessionButton");
  if (oldSessionButton) oldSessionButton.remove();
  const oldSearchButton = el("searchButtonHead");
  if (oldSearchButton) oldSearchButton.remove();
  if (headerActions) {
    headerActions.hidden = options.headerSearchEnabled === false;
    headerActions.disabled = options.headerSearchEnabled === false;
    headerActions.onclick = () => {
      showShortcutHintToast("webuiShortcuts", "search");
      openSearchPalette();
    };
  }
  if (!el("themeToggleHead")) {
    const b = document.createElement("button");
    b.className = "btn shell-action shell-icon-button";
    b.id = "themeToggleHead";
    b.title = "Toggle theme";
    b.innerHTML = themeToggleIcon();
    head.insertBefore(b, headerActions);
    b.onclick = () => {
      themeMode = themeMode === "auto" ? "dark" : themeMode === "dark" ? "light" : "auto";
      applyTheme();
      render();
    };
  }
  if (!el("noSleepHead")) {
    const wrap = document.createElement("span");
    wrap.innerHTML = noSleepControlHtml("noSleepHead");
    head.insertBefore(wrap.firstChild, headerActions);
    syncNoSleepControls();
  }
  setupRightSidebarRail();
  syncShellModeButtons();
  const side = document.querySelector(".side");
  const workspacePane = el("workspacePane");
  if (workspacePane && !el("workspaceContextActions")) {
    const header = workspacePane.querySelector(".section-header");
    const actions = document.createElement("div");
    actions.id = "workspaceContextActions";
    actions.className = "workspace-context-actions";
    if (header) header.insertAdjacentElement("afterend", actions);
    else workspacePane.insertBefore(actions, workspacePane.firstChild);
  }
  const stalePanelActions = el("panelContextActions");
  if (stalePanelActions) stalePanelActions.remove();
  const versionsEl = el("versions");
  let footer = el("sideFooterBar");
  if (!footer) {
    footer = document.createElement("div");
    footer.id = "sideFooterBar";
    footer.className = "side-footer-bar";
    side.appendChild(footer);
  }
  if (head && head.parentNode !== footer) footer.insertBefore(head, footer.firstChild);
  const brand = document.querySelector(".brand");
  if (brand && brand.parentNode !== head && brand.parentNode !== footer) footer.appendChild(brand);
  if (!el("footerSessionButton")) {
    const b = document.createElement("button");
    b.id = "footerSessionButton";
    b.className = "footer-session-button";
    b.title = "Session manager";
    b.textContent = footerSessionButtonLabel();
    b.onclick = () =>
      showSessionManager(
        state.backendOnline ? "Session manager" : `${sessionBackendLabel(currentSessionBackend())} session offline`,
      );
    const brandText = brand && brand.querySelector(".brand-text");
    if (brandText) brandText.appendChild(b);
    else footer.appendChild(b);
  } else {
    const button = el("footerSessionButton"),
      brandText = brand && brand.querySelector(".brand-text");
    if (button && brandText && button.parentNode !== brandText)
      brandText.appendChild(button);
  }
  updateFooterSessionButton();
  if (versionsEl && versionsEl.parentNode !== footer) {
    versionsEl.remove();
    versionsEl.classList.add("side-footer", "footer-meta");
    footer.appendChild(versionsEl);
  }
  if (versionsEl) versionsEl.classList.add("side-footer", "footer-meta");
  if (!el("footerSettingsButton")) {
    const actions = document.createElement("span");
    actions.className = "footer-actions";
    actions.innerHTML = `<button class="mini footer-icon-button" id="footerSettingsButton" title="${escapeAttr(titleWithWebuiShortcut("Settings", "settings"))}" aria-label="${escapeAttr(titleWithWebuiShortcut("Settings", "settings"))}">${appIcon("settings")}</button>`;
    (head || footer).appendChild(actions);
    el("footerSettingsButton").onclick = () => { showShortcutHintToast("webuiShortcuts", "settings"); openSettingsModal(); };
  }
  const footerSettingsButton = el("footerSettingsButton");
  if (footerSettingsButton) {
    footerSettingsButton.classList.add("footer-icon-button");
    footerSettingsButton.innerHTML = appIcon("settings");
  }
  if (!el("sessionManager")) {
    const m = document.createElement("div");
    m.className = "session-manager";
    m.id = "sessionManager";
    m.innerHTML =
      '<div class="session-card"><div class="session-hero"><div><h1 id="sessionManagerTitle">Sessions</h1><p id="sessionManagerText">Choose a built-in or Herdr backend session to open.</p></div><div class="session-current"><span class="dot unknown"></span><span id="sessionCurrentLabel">default · built-in</span></div><button class="mini settings-close" id="sessionManagerClose" title="Close (Esc)" aria-label="Close session manager">✕</button></div><div class="session-actions"><div class="session-list" id="sessionList"></div><div class="session-line session-new"><span><strong>Create or target session</strong><small>Choose where to create/open it. Built-in starts inside WebUI. Herdr starts external daemon.</small></span><span class="session-controls"><button class="session-button primary" id="newBuiltinSessionTarget">New built-in</button><button class="session-button" id="newHerdrSessionTarget">New Herdr</button></span></div><div class="session-line session-cleanup"><span><strong>Clean up closed sessions</strong><small>Remove stale built-in sessions left behind by crashes or closes. Running sessions and the default slot are kept.</small></span><span class="session-controls"><button class="session-button" id="cleanupSessionsButton" title="Remove stale built-in sessions">Clean up</button></span></div></div></div>';
    m.setAttribute("role", "dialog");
    m.setAttribute("aria-modal", "true");
    m.setAttribute("aria-label", "Session manager");
    document.querySelector(".main").prepend(m);
    // Backdrop click closes: only clicks on the manager itself (outside the
    // card) dismiss it.
    m.addEventListener("click", (e) => {
      if (e.target === m) hideSessionManager();
    });
    el("sessionManagerClose").onclick = hideSessionManager;
    el("newBuiltinSessionTarget").onclick = () => newSessionTarget("builtin");
    el("newHerdrSessionTarget").onclick = () => newSessionTarget("external-herdr");
    el("cleanupSessionsButton").onclick = cleanupClosedSessions;
  }
  syncShortcutTooltips();
}
function sessionBackendLabel(backend) {
  return backend === "external-herdr" ? "Herdr" : "built-in";
}
function sessionBackendClass(backend) {
  return backend === "external-herdr" ? "backend-herdr" : "backend-builtin";
}
function footerSessionButtonLabel() {
  const backend = currentSessionBackend();
  const running =
    typeof state.runningSessions === "number"
      ? ` (${state.runningSessions} running)`
      : "";
  return `${state.session || "default"} · ${sessionBackendLabel(backend)}${running}`;
}
function updateFooterSessionButton() {
  const button = el("footerSessionButton");
  if (!button) return;
  button.textContent = footerSessionButtonLabel();
  button.classList.remove("backend-builtin", "backend-herdr");
  button.classList.add(sessionBackendClass(currentSessionBackend()));
}
function currentSessionBackend() {
  return state.sessionBackend || state.backendMode || "builtin";
}
  // Session backend enablement + retargeting live in shared/backend_state.js
  // (HerdrBackendState); the desktop copies delegate and keep only their
  // layout-specific side effects (footer button, events socket).
  const sharedBackendState = window.HerdrBackendState
    ? window.HerdrBackendState.create({
        state,
        writeSessionBackend,
        onRetarget: () => {
          updateFooterSessionButton();
          if (eventWs && typeof cycleEventsSocket === "function") cycleEventsSocket();
        },
      })
    : null;
// True when the server settings allow the given backend. Unknown (null, from
// an older server that omits enabled_backends) never disables anything.
function backendEnabled(backend) {
  if (sharedBackendState) return sharedBackendState.backendEnabled(backend);
  const enabled = state.backendsEnabled && state.backendsEnabled[backend];
  return enabled !== false;
}
// Re-validate the browser's pinned backend against the server's enabled
// backends. A tab that pinned external-herdr before the setting was disabled
// must retarget to the server's default instead of silently rerouting every
// request (labels and offers would keep claiming Herdr while the server
// actually serves built-in).
function syncSessionBackendFromServer() {
  if (sharedBackendState) return sharedBackendState.syncSessionBackendFromServer();
  if (!state.sessionBackend) return;
  if (backendEnabled(state.sessionBackend)) return;
  // Prefer the server's configured default when it is still enabled, then
  // built-in, then whichever remains enabled (the server enforces at least
  // one enabled backend, so a fallback always exists).
  const fallback =
    state.serverDefaultBackend && backendEnabled(state.serverDefaultBackend)
      ? state.serverDefaultBackend
      : backendEnabled("builtin")
        ? "builtin"
        : "external-herdr";
  state.sessionBackend = fallback;
  writeSessionBackend(state.session || "default", fallback);
  updateFooterSessionButton();
  // The events socket is bound to the disabled backend through its URL
  // query (?backend=...). Cycle it so the reconnect targets the fallback
  // backend; otherwise the tab keeps polling the dead backend's events
  // (attach/subscribe failures on every reconnect) until a manual reload.
  if (eventWs && typeof cycleEventsSocket === "function") cycleEventsSocket();
}
async function newSessionTarget(backend) {
  if (backend === "external-herdr" && !backendEnabled("external-herdr")) {
    alert("External Herdr sessions are disabled in server settings.");
    return;
  }
  // External Herdr sessions are only offered when a compatible herdr
  // install was detected; the server gate rejects the launch otherwise.
  if (backend === "external-herdr" && !state.herdrCompatible) {
    alert(
      state.herdrAvailable
        ? `Detected herdr ${state.herdrVersion || ""} is not compatible with this WebUI build. Upgrade herdr or use a built-in session.`
        : "No compatible herdr install detected. Install herdr to use external Herdr sessions.",
    );
    return;
  }
  const name = prompt(`${sessionBackendLabel(backend)} session name`);
  if (!name) return;
  const launched = await launchBackend(name, backend);
  if (launched === false) return;
  goSession(name, backend);
  // The new session is live and the browser switched to it: close the
  // manager so the user lands in the fresh session instead of a modal that
  // still lists the previous target.
  hideSessionManager();
}
async function loadSessions() {
  try {
    const r = await api("/api/sessions");
    state.sessions = r.sessions || [];
    // Running session count for the footer indicator next to the session
    // name; keep the last known value when an older server omits it.
    if (typeof r.running_count === "number") state.runningSessions = r.running_count;
    // Server-side detection of the installed herdr binary; external Herdr
    // sessions are only offered when it is present AND compatible. Keep the
    // last known state when the response omits the fields (older servers).
    if ("herdr_compatible" in r) {
      state.herdrAvailable = !!r.herdr_available;
      state.herdrCompatible = !!r.herdr_compatible;
      state.herdrVersion = r.herdr_version || null;
    }
    // The server's enabled_backends is authoritative: a tab open since
    // before the setting changed must stop targeting/offering a backend
    // that was disabled mid-session.
    if (r.enabled_backends) {
      state.backendsEnabled = {
        builtin: r.enabled_backends.builtin !== false,
        "external-herdr": r.enabled_backends["external-herdr"] !== false,
      };
      if (r.default_backend) state.serverDefaultBackend = r.default_backend;
      syncSessionBackendFromServer();
    }
    // Do not clobber an explicit user backend choice: the server echoes the
    // backend used for THIS request, so re-assigning it here can flip the
    // browser to a different backend mid-session (e.g. when the session
    // manager reopens after a failed refresh). Only adopt it when unset.
    if (!state.sessionBackend) state.sessionBackend = r.current_backend || currentSessionBackend();
    updateFooterSessionButton();
  } catch (e) {
    state.sessions = [{ name: state.session || "default", backend: currentSessionBackend(), running: false }];
  }
}
function renderSessionRows() {
  const list = state.sessions.length
    ? state.sessions
    : [{ name: state.session || "default", backend: currentSessionBackend(), running: state.backendOnline }];
  return list
    .map((s) => {
      const backend = s.backend || (backendEnabled("external-herdr") ? "external-herdr" : "builtin");
      const active = s.name === state.session && backend === currentSessionBackend();
      const status = `<span class="status-pill ${s.running ? "running" : "offline"}">${s.running ? "running" : "offline"}</span>`;
      const backendPill = `<span class="status-pill ${sessionBackendClass(backend)}">${escapeHtml(s.backend_label || sessionBackendLabel(backend))}</span>`;
      const controls = active
        ? `<span class="session-controls">${backendPill}<button class="session-button primary" onclick="event.stopPropagation();launchBackend('${escapeAttr(s.name)}','${escapeAttr(backend)}')">Launch</button><button class="session-button" onclick="event.stopPropagation();refresh()">Retry</button><button class="session-button" onclick="event.stopPropagation();resetSession()">Reset workspaces</button><button class="session-button danger" onclick="event.stopPropagation();closeCurrentSession()">Close</button></span>`
        : `<span class="session-controls">${backendPill}${status}<button class="session-button danger" onclick="event.stopPropagation();closeSessionRow('${escapeAttr(s.name)}','${escapeAttr(backend)}')">Close</button></span>`;
      const hint = active
        ? "current browser target"
        : s.running
          ? `click to switch to this ${sessionBackendLabel(backend)} session`
          : `click to target this offline ${sessionBackendLabel(backend)} session`;
      return `<div class="session-line ${sessionBackendClass(backend)} ${active ? "active" : ""}" role="button" tabindex="0" onclick="goSession('${escapeAttr(s.name)}','${escapeAttr(backend)}')"><span><strong>${escapeHtml(s.name)}</strong><small>${escapeHtml(hint)}</small></span>${controls}</div>`;
    })
    .join("");
}
// Tracks whether the session manager was auto-opened by a failed refresh
// (as opposed to opened by the user). Background refreshes only auto-hide
// an auto-opened manager; a user-opened one stays visible.
let sessionManagerAutoOpened = false;
// True when the session manager is showing a user-triggered message (the
// user opened it, or a flow like close/launch just set its text). Auto-opened
// offline managers must not overwrite those.
function managerShownForUser() {
  const manager = el("sessionManager");
  // Inline "block" means the app showed it (CSS keeps it hidden otherwise);
  // the initial inline value is "" while the manager is closed.
  if (!manager) return false;
  if (manager.style.display !== "block") return false;
  return !sessionManagerAutoOpened;
}
async function showSessionManager(title, text, { auto = false } = {}) {
  // An auto-opened manager must never overwrite a message the user is
  // reading (e.g. the "Session closed" confirmation right after closing a
  // session while the closed backend's refresh is still failing).
  if (auto && managerShownForUser()) return;
  const managerEl = el("sessionManager"),
    listEl = el("sessionList");
  // Make the manager visible BEFORE loadSessions paints its skeleton, so
  // the session list shows a placeholder (same row shape) during the fetch.
  // The auto-opened flag is set up front too: while the fetch is in flight
  // the manager is already visible, so a concurrent auto-open must still be
  // recognized as auto-opened (and a user-opened one must not be clobbered).
  sessionManagerAutoOpened = !!auto;
  if (managerEl) managerEl.style.display = "block";
  if (listEl && window.HerdrSkeleton) listEl.innerHTML = window.HerdrSkeleton.sessions(2);
  await loadSessions();
  const titleEl = el("sessionManagerTitle"),
    textEl = el("sessionManagerText"),
    manager = managerEl,
    list = listEl,
    current = el("sessionCurrentLabel"),
    currentDot = manager && manager.querySelector(".session-current .dot");
  if (titleEl) titleEl.textContent = title || "Session manager";
  if (textEl)
    textEl.textContent =
      text || `Current target: ${state.session || "default"} · ${sessionBackendLabel(currentSessionBackend())}`;
  if (current)
    current.textContent = `${state.session || "default"} · ${sessionBackendLabel(currentSessionBackend())}`;
  if (currentDot) {
    currentDot.className = `dot ${sessionBackendClass(currentSessionBackend())}`;
  }
  if (list) list.innerHTML = renderSessionRows();
  // Hide (not disable) the external-Herdr offer when no compatible herdr
  // install exists or the backend is disabled in settings so the manager
  // stays clean; built-in remains the default.
  const herdrButton = el("newHerdrSessionTarget");
  if (herdrButton) {
    const herdrUsable = state.herdrCompatible && backendEnabled("external-herdr");
    herdrButton.hidden = !herdrUsable;
    if (herdrUsable) {
      herdrButton.disabled = false;
      herdrButton.title = state.herdrVersion
        ? `Detected herdr ${state.herdrVersion}`
        : "Detected compatible herdr install";
    } else if (!backendEnabled("external-herdr")) {
      herdrButton.disabled = true;
      herdrButton.title = "External Herdr sessions are disabled in server settings";
    } else if (state.herdrAvailable) {
      herdrButton.disabled = true;
      herdrButton.title = `Detected herdr ${state.herdrVersion || ""} is not compatible with this WebUI build; upgrade herdr or use a built-in session`;
    } else {
      herdrButton.disabled = true;
      herdrButton.title = "No compatible herdr install detected; install herdr to use external Herdr sessions";
    }
  }
  if (manager) manager.style.display = "block";
}
function hideSessionManager() {
  const manager = el("sessionManager");
  sessionManagerAutoOpened = false;
  if (manager) {
    manager.style.display = "none";
    if (window.HerdrModalDrag) window.HerdrModalDrag.resetByBackdrop(manager);
  }
}
async function launchBackend(session = state.session, backend = currentSessionBackend()) {
  if (backend === "external-herdr" && !backendEnabled("external-herdr")) {
    const textEl = el("sessionManagerText");
    if (textEl) textEl.textContent = "External Herdr sessions are disabled in server settings";
    return false;
  }
  const textEl = el("sessionManagerText");
  if (textEl) textEl.textContent = `Launching ${sessionBackendLabel(backend)} session...`;
  showBlocking("Launching session...");
  try {
    const r = await api("/api/session/launch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session: session || "default", backend }),
    });
    if (textEl)
      textEl.textContent = r.ok
        ? r.pid
          ? `Launched pid ${r.pid}. Waiting for backend...`
          : `Launched ${sessionBackendLabel(backend)} session.`
        : r.error || "Launch failed";
    setTimeout(refresh, 1200);
    return !!r.ok;
  } catch (e) {
    if (textEl) textEl.textContent = e.message || String(e);
    return false;
  } finally {
    hideBlocking();
  }
}
// Graceful degradation: the backend handshake failed (protocol mismatch,
// unreachable backend...). Disconnect, close the broken herdr session, and
// offer a built-in session instead of leaving the terminal blocked.
let herdrErrorOfferPending = false;
async function handleHerdrErrorFrame(raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch (_) {
    return false;
  }
  if (!msg || msg.type !== "herdr_error") return false;
  if (herdrErrorOfferPending) return true;
  herdrErrorOfferPending = true;
  try {
    // Only the backend's own unusability verdict (suggests_builtin, set for
    // protocol/handshake rejections) may tear the external session down.
    // Infra-level failures (daemon stopped mid-drag, connect_failed,
    // socket_path_too_long) keep the session AND the daemon alive: killing
    // them here turned a transient outage into a dead session (the server
    // proxies session/close to server.stop).
    const unusableBackend = msg.suggest_builtin === true;
    if (currentSessionBackend() === "external-herdr" && unusableBackend) {
      // Detach from the unusable herdr session so stale sockets do not linger.
      try {
        await api("/api/session/close", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session: state.session || "default", backend: "external-herdr" }),
        });
      } catch (_) {}
    }
    const detail = msg.message ? ` (${msg.message})` : "";
    // The server reroutes disabled backends to the remaining enabled one, so
    // the frame may be about the backend actually serving this browser, not
    // the stale external pin. Say which backend failed (server-verified).
    const failedBackend = msg.backend || currentSessionBackend();
    const failedLabel = sessionBackendLabel(failedBackend);
    const builtinUsable = backendEnabled("builtin");
    const wantsBuiltin = builtinUsable
      ? await askQuestion({
          title: `${failedLabel} backend not reachable`,
          message:
            `The ${failedLabel} backend could not be attached${detail}. ` +
            "It has been disconnected. Start a built-in session instead?",
          confirmText: "Use built-in session",
        })
      : false;
    if (wantsBuiltin) {
      goSession(state.session || "default", "builtin");
      const launched = await launchBackend(state.session || "default", "builtin");
      // The user accepted the built-in fallback: land them in the session
      // instead of leaving the degraded-state manager open.
      if (launched !== false) hideSessionManager();
    } else {
      // When built-in is disabled (or the user declined), reopen the manager
      // so the user picks an enabled target instead of silently rerouting.
      showSessionManager(`${failedLabel} backend not reachable`, detail ? detail.trim() : undefined);
    }
  } finally {
    herdrErrorOfferPending = false;
  }
  return true;
}
async function closeCurrentSession() {
  if (!confirm(`Close current ${sessionBackendLabel(currentSessionBackend())} session?`)) return;
  // Capture before any retargeting: the POST body and the post-close cleanup
  // must refer to the session+backend being closed, not to whatever the
  // browser retargets to afterwards.
  const closedSession = state.session || "default";
  const closedBackend = currentSessionBackend();
  showBlocking("Closing session...");
  try {
    const result = await api("/api/session/close", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session: closedSession, backend: closedBackend }),
    });
    // A stale row (backend died without a live socket) closes cleanly too:
    // the server reports already_stopped so the UI can dismiss it.
    if (result && result.already_stopped) {
      showSessionManager(
        "Session closed",
        "That session was not running; its stale entry was cleared. You can launch it again.",
      );
    } else {
      showSessionManager(
        "Session closed",
        "Session stopped. You can launch it again.",
      );
    }
    // The browser no longer has a live backend to talk to: the just-closed
    // session is gone (a stale socket would only return ENOENT errors on the
    // next refresh). Retarget to the server's configured default backend on
    // the default session so the delayed refresh() below lands on a working
    // target (the server auto-starts the built-in backend on demand) instead
    // of re-opening the offline manager on the closed session and
    // overwriting the clean close message above.
    // Closed means closed: forget this session's stored backend pin and its
    // saved selections so no reopen path resurrects the closed surface.
    forgetSessionState(closedSession);
    const retargetSession = closedSession !== "default" ? "default" : closedSession;
    const retargetBackend =
      readSessionBackend(retargetSession) || state.serverDefaultBackend || "builtin";
    // Stay on the default session when it is the one being closed; pushing a
    // /session/default entry would only re-target the just-closed surface.
    if (closedSession !== "default") {
      state.session = "default";
      state.ws = null;
      state.tab = null;
      state.pane = null;
      state.workspaceShell = {};
      lastShellWorkspace = null;
      syncShellModeButtons();
      if (window.HerdrRightSidebar) window.HerdrRightSidebar.apply();
      history.pushState(null, "", "/session/default");
    }
    // The retarget lands on the default session's own stored pin when the
    // user had one (the explicit per-session choice wins); only a browser
    // with no pin for it adopts the server's configured default backend.
    state.sessionBackend = retargetBackend;
    writeSessionBackend(state.session || "default", state.sessionBackend);
    // wterm aux surfaces are per-session; retargeting after a close reuses
    // the tab id key space, so drop the closed session's instances.
    if (window.HerdrPaneTerminals) window.HerdrPaneTerminals.releaseAll();
    // The live events socket still subscribes to the closed session's
    // backend (bound in its URL query params). Cycle it so the reconnect
    // follows the retargeted pin instead of polling a dead subscription.
    if (typeof cycleEventsSocket === "function") cycleEventsSocket();
    setTimeout(refresh, 800);
  } catch (e) {
    // Stale row: the backend was already gone (dead listener on a crash
    // without unlink, missing socket, or an already_stopped marker from an
    // older/proxied server), so the goal (no live session) held before the
    // request and the close succeeds. Forget and retarget exactly like the
    // success path.
    const msg = String((e && e.message) || e);
    if (!/already_stopped|No such file|not running|ENOENT|Connection refused/.test(msg)) {
      showSessionManager("Close failed", msg);
      return;
    }
    forgetSessionState(closedSession);
    const retargetSession = closedSession !== "default" ? "default" : closedSession;
    const retargetBackend =
      readSessionBackend(retargetSession) || state.serverDefaultBackend || "builtin";
    if (closedSession !== "default") {
      state.session = "default";
      state.ws = null;
      state.tab = null;
      state.pane = null;
      state.workspaceShell = {};
      lastShellWorkspace = null;
      syncShellModeButtons();
      if (window.HerdrRightSidebar) window.HerdrRightSidebar.apply();
      history.pushState(null, "", "/session/default");
    }
    state.sessionBackend = retargetBackend;
    writeSessionBackend(state.session || "default", state.sessionBackend);
    if (typeof cycleEventsSocket === "function") cycleEventsSocket();
    showSessionManager(
      "Session closed",
      "That session was not running; its stale entry was cleared. You can launch it again.",
    );
    setTimeout(refresh, 800);
  } finally {
    hideBlocking();
  }
}
// Close a non-active session row straight from the manager. The current
// session goes through closeCurrentSession (which also retargets the
// browser to the server default); other sessions just stop on the server.
// Integrity: already_stopped and the usual stale-row errors (backend died
// without a live socket) count as success, and the stored pin + saved
// selections for the session are always forgotten so no reopen path
// resurrects the closed surface.
async function closeSessionRow(name, backend) {
  if (!confirm(`Close ${sessionBackendLabel(backend)} session ${name}?`)) return;
  showBlocking("Closing session...");
  try {
    let alreadyStopped = false;
    try {
      const result = await api("/api/session/close", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session: name || "default", backend }),
      });
      alreadyStopped = !!(result && result.already_stopped);
    } catch (e) {
      const msg = String((e && e.message) || e);
      // Stale row: the backend was already gone, so the goal (no live
      // session) held before the request. Dead-listener sockets (backend
      // crashed without unlinking its socket file) refuse connections on a
      // still-present path, and servers that surface the close as an error
      // use the already_stopped marker; both count as closed too.
      if (!/already_stopped|No such file|not running|ENOENT|Connection refused/.test(msg)) {
        showSessionManager("Close failed", msg);
        return;
      }
      alreadyStopped = true;
    }
    forgetSessionState(name || "default");
    await showSessionManager(
      "Session closed",
      alreadyStopped
        ? "That session was not running; its stale entry was cleared. You can launch it again."
        : "Session stopped. You can launch it again.",
    );
  } finally {
    hideBlocking();
  }
}
// Remove stale built-in sessions (crash leftovers: dead sockets and empty
// dirs that keep showing as offline rows). The server only deletes sessions
// whose socket probe fails, so anything running or pinned to a live handle is
// untouched; the default slot is never removed.
async function cleanupClosedSessions() {
  if (!confirm("Remove stale closed built-in sessions? Running sessions and the default slot are kept."))
    return;
  const button = el("cleanupSessionsButton");
  if (button) button.disabled = true;
  showBlocking("Cleaning up closed sessions...");
  try {
    const r = await api("/api/session/cleanup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ backend: "builtin" }),
    });
    const removed = (r && r.removed_count) || 0;
    const names = (r && r.removed) || [];
    showSessionManager(
      removed > 0 ? `Removed ${removed} closed session${removed === 1 ? "" : "s"}` : "Nothing to clean up",
      removed > 0
        ? `Removed: ${names.join(", ")}.`
        : "No stale built-in sessions found.",
    );
    // Forget browser state for everything the server just deleted so no
    // reopen path resurrects a removed session.
    for (const name of names) forgetSessionState(name);
  } catch (e) {
    showSessionManager("Cleanup failed", e.message || String(e));
  } finally {
    if (button) button.disabled = false;
    hideBlocking();
  }
}
async function resetSession() {
  if (!confirm("Close all workspaces in this session?")) return;
  showBlocking("Closing workspaces...");
  try {
    for (const w of [...state.workspaces]) {
      try {
        await api(`/api/workspaces/${encodeURIComponent(w.workspace_id)}/close`, {
          method: "POST",
        });
      } catch (e) {}
    }
    state.ws = null;
    state.tab = null;
    state.pane = null;
    refresh();
  } finally {
    hideBlocking();
  }
}
const statusClass = (s) => (s === "done" ? "done" : s || "unknown");
function statusMark(status, withText = false) {
  const s = statusClass(status);
  if (s === "working")
    return '<span class="herdr-spinner" aria-label="working"><i></i><i></i><i></i><i></i></span>';
  if (s === "blocked")
    return withText ? '<span class="blocked-text">blocked</span>' : "";
  return "";
}
function statusDot(status) {
  const s = statusClass(status);
  if (s === "working") return '<span class="dot working"></span>';
  if (s === "blocked") return '<span class="dot blocked"></span>';
  if (s === "idle" || s === "done")
    return `<span class="dot ${s === "done" ? "done" : "idle"}"></span>`;
  return '<span class="dot unknown"></span>';
}
// All HTTP from desktop goes through the shared HerdrHttp client so every
// surface (core, lazy Git/Files/picker/LSP modules) sends the same
// session/backend headers and handles 401 identically.
if (globalThis.HerdrHttp) {
  globalThis.HerdrHttp.configure(() => ({
    session: state.session,
    backend: currentSessionBackend(),
  }));
}
function apiOptions(opt) {
  return globalThis.HerdrHttp
    ? globalThis.HerdrHttp.options(opt)
    : Object.assign({ credentials: "same-origin" }, opt || {});
}
function apiErrorMessage(body, statusText) {
  return globalThis.HerdrHttp
    ? globalThis.HerdrHttp.errorMessage(body, statusText)
    : (() => {
      const err = body && body.error;
      if (!err) return statusText;
      // Backend errors arrive as objects (code + message); the bare
      // String() call collapsed them to [object Object], which broke
      // every caller matching on the message text.
      if (typeof err === "string") return err;
      return err.message || err.code || statusText;
    })();
}
async function api(url, opt) {
  if (globalThis.HerdrHttp) return globalThis.HerdrHttp.request(url, opt);
  const r = await fetch(url, apiOptions(opt));
  if (r.status === 401) {
    location.href = "/";
    throw Error("unauthorized");
  }
  const body = await r.json();
  if (!r.ok || body.error) throw Error(apiErrorMessage(body, r.statusText));
  return body;
}
async function loadServerSettings() {
  const err = el("serverSettingsError");
  if (err) {
    err.textContent = "";
    err.classList.remove("saved");
  }
  const loadButton = el("serverSettingsLoad");
  // Pending feedback next to the button while the settings fetch is in
  // flight; swaps to the green "Loaded" badge when it lands.
  const loadHandle = settingsFeedback && loadButton
    ? settingsFeedback.flashSaving(loadButton, "Loading...")
    : null;
  try {
    const settings = await api("/api/server-settings");
    el("optServerBind").value = settings.bind || "127.0.0.1:8787";
    if (el("optTlsMode")) {
      el("optTlsMode").value = settings.tls_mode || "auto";
    }
    el("optServerUser").value = settings.username || "";
    el("optServerPassword").value = "";
    el("optServerPassword").placeholder = settings.has_password
      ? "current password saved"
      : "required for public bind";
    el("optServerPassword").dataset.hasPassword = settings.has_password
      ? "true"
      : "false";
    el("optServerLocalBypass").checked = !!settings.localhost_no_auth;
    el("optServerSessionExpiration").value = String(settings.session_expiration_minutes ?? 0);
    el("optBackendMode").value = settings.backend_mode || "builtin";
    el("optBuiltinBackendEnabled").checked = settings.builtin_backend_enabled !== false;
    el("optExternalHerdrBackendEnabled").checked = settings.external_herdr_backend_enabled !== false;
    el("optBuiltinShell").value = settings.builtin_shell || "";
    state.defaultFolder = settings.default_folder || state.defaultFolder || "";
    // Settings responses carry enabled_backends; keep the browser pin in
    // sync so the modal reflects what the server will actually serve.
    if (settings.enabled_backends) {
      state.backendsEnabled = {
        builtin: settings.enabled_backends.builtin !== false,
        "external-herdr": settings.enabled_backends["external-herdr"] !== false,
      };
      syncSessionBackendFromServer();
    }
    el("optDefaultFolder").value = state.defaultFolder || "";
    syncGitWorkspaceToggle();
    syncFileWorkspaceToggle();
    el("optNoSleepAutoCooldown").value = String(
      settings.no_sleep_auto_cooldown_seconds ?? 60,
    );
    flashSettingsApplied(loadButton, "Loaded");
  } catch (ex) {
    if (loadHandle) loadHandle.fail(ex.message || String(ex));
    if (err) err.textContent = ex.message || String(ex);
  }
}
async function applyServerSettings() {
  const err = el("serverSettingsError"),
    submit = el("serverSettingsApply"),
    bind = el("optServerBind").value.trim(),
    username = el("optServerUser").value.trim(),
    password = el("optServerPassword").value,
    hasSavedPassword = el("optServerPassword").dataset.hasPassword === "true",
    localhostNoAuth = el("optServerLocalBypass").checked,
    sessionExpirationMinutes = Number(el("optServerSessionExpiration").value || 0),
    backendMode = el("optBackendMode").value,
    builtinBackendEnabled = el("optBuiltinBackendEnabled").checked,
    externalHerdrBackendEnabled = el("optExternalHerdrBackendEnabled").checked,
    builtinShell = el("optBuiltinShell").value.trim(),
    defaultFolder = el("optDefaultFolder").value.trim(),
    noSleepAutoCooldown = Number(el("optNoSleepAutoCooldown").value || 60),
    tlsMode = el("optTlsMode") ? el("optTlsMode").value : null;
  const previousScheme = location.protocol === "https:" ? "https" : "http";
  if (err) {
    err.textContent = "";
    err.classList.remove("saved");
  }
  const validationError = serverSettingsValidationError(
    bind,
    username,
    password,
    hasSavedPassword,
  );
  if (validationError) {
    if (err) err.textContent = validationError;
    return;
  }
  if (
    !Number.isInteger(sessionExpirationMinutes) ||
    sessionExpirationMinutes < 0 ||
    sessionExpirationMinutes > 525600
  ) {
    if (err)
      err.textContent =
        "Session expiration must be 0 (never expire) or a whole number up to 525600 minutes.";
    return;
  }
  submit.disabled = true;
  // Pending badge right next to the Apply button while the POST is in
  // flight; the blocking overlay already freezes the UI, this makes the
  // save itself visible at the button.
  const saveHandle = settingsFeedback && submit
    ? settingsFeedback.flashSaving(submit, "Saving...")
    : null;
  showBlocking("Saving settings...");
  const buildBody = (currentPassword) => ({
    bind,
    tls_mode: tlsMode,
    username: username || null,
    password: password ? password : null,
    current_password: currentPassword || null,
    localhost_no_auth: localhostNoAuth,
    session_expiration_minutes: sessionExpirationMinutes,
    backend_mode: backendMode,
    builtin_backend_enabled: builtinBackendEnabled,
    external_herdr_backend_enabled: externalHerdrBackendEnabled,
    builtin_shell: builtinShell || null,
    default_folder: defaultFolder || null,
    no_sleep_auto_cooldown_seconds: noSleepAutoCooldown,
  });
  const postSettings = (currentPassword) =>
    api("/api/server-settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(buildBody(currentPassword)),
    });
  try {
    let updatedSettings;
    try {
      updatedSettings = await postSettings(null);
    } catch (ex) {
      const needsPassword =
        (ex.message || "").includes("current password required");
      if (!needsPassword) throw ex;
      // Identity change (username, password, or the localhost bypass):
      // the server wants the current password before it applies the save.
      // Prompt, retry once with the proof, and surface a wrong password as
      // a normal save error instead of bouncing to the login page.
      hideBlocking();
      const currentPassword = prompt(
        "Enter the current password to apply credential or auth changes",
      );
      if (currentPassword === null) {
        if (err) err.textContent = "Credential or auth changes need the current password.";
        if (saveHandle) saveHandle.fail("Password required");
        return;
      }
      showBlocking("Saving settings...");
      updatedSettings = await postSettings(currentPassword);
    }
    state.defaultFolder = updatedSettings.default_folder || state.defaultFolder || "";
    if (updatedSettings.enabled_backends) {
      state.backendsEnabled = {
        builtin: updatedSettings.enabled_backends.builtin !== false,
        "external-herdr": updatedSettings.enabled_backends["external-herdr"] !== false,
      };
    }
    syncSessionBackendFromServer();
    el("optDefaultFolder").value = state.defaultFolder || "";
    // Scheme switch: the listener rebuilds on the server; the browser must
    // follow it (http <-> https) or every later request fails. Only act on an
    // explicit scheme from the response so a legacy/mock reply cannot trigger
    // a bogus redirect. `both` keeps HTTP on the configured port, so a
    // browser already on http stays put; one on https must move back to the
    // configured port because https now lives on port+1.
    if (
      updatedSettings &&
      typeof updatedSettings.scheme === "string" &&
      typeof location !== "undefined" &&
      updatedSettings.scheme !== previousScheme
    ) {
      location.href = `${updatedSettings.scheme}://${location.host}${location.pathname}${location.search}`;
      return;
    }
    if (
      updatedSettings &&
      updatedSettings.tls_mode === "both" &&
      typeof location !== "undefined" &&
      location.protocol === "https:"
    ) {
      // Both mode: HTTPS moved to port+1; land the browser on the HTTP port.
      const hostWithoutPort = location.hostname;
      const bindPort = (updatedSettings.bind || "").split(":")[1];
      location.href = `http://${hostWithoutPort}:${bindPort || location.port}${location.pathname}${location.search}`;
      return;
    }
    if (err) {
      err.textContent =
        "Saved. If Bind changed, listener is restarting. If Backend mode changed, restart WebUI, then reload this page.";
      err.classList.add("saved");
    }
    if (saveHandle) saveHandle.done("Saved");
    el("optServerPassword").value = "";
  } catch (ex) {
    if (saveHandle) saveHandle.fail(ex.message || String(ex));
    if (err) err.textContent = ex.message || String(ex);
  } finally {
    submit.disabled = false;
    hideBlocking();
  }
}
async function logoutFromServer() {
  // Explicit sign-out. The server rotates the token (killing every session)
  // and clears the cookie; the reload lands on the login page. Confirm first
  // because this logs out every browser holding a session, not just this one.
  const okToLogout = await askQuestion({
    title: "Log out",
    message:
      "Log out from this server? Every logged-in browser (this machine included) will need to log in again.",
    confirmText: "Log out",
    danger: true,
  });
  if (!okToLogout) return;
  try {
    // Raw fetch, not api(): api() would also be fine, but the 401-redirect
    // logic must not race the intentional navigation below.
    const r = await fetch("/api/logout", {
      method: "POST",
      credentials: "same-origin",
      headers: globalThis.HerdrHttp ? globalThis.HerdrHttp.options({}).headers : {},
    });
    if (!r.ok && r.status !== 401) {
      const body = await r.json().catch(() => null);
      const err = el("serverSettingsError");
      if (err) err.textContent = (body && body.error) || `logout failed (${r.status})`;
      return;
    }
  } catch (ex) {
    const err = el("serverSettingsError");
    if (err) err.textContent = ex.message || String(ex);
    return;
  }
  location.href = "/";
}
async function loadVersions() {
  const versionsEl = el("versions");
  try {
    const v = await api("/api/versions");
    state.backendMode = v.backend_mode || "builtin";
    // fzf detection from the server boot probe. Drives the settings hint:
    // absent fzf falls back to the built-in ranking, so the search section
    // tells the user what they get ("better with fzf").
    state.fzfAvailable = !!v.fzf_available;
    // Installed external herdr detection; used to gate the external offer.
    // Older/mock responses may lack herdr_install; keep the last known state
    // instead of clobbering it with false.
    if (v.herdr_install) {
      const install = v.herdr_install;
      state.herdrAvailable = !!install.available;
      state.herdrCompatible = !!install.compatible;
      state.herdrVersion = install.version || null;
    }
    // The server is authoritative for the default backend. On first load
    // (serverBackendConfirmed false) adopt the server's configured default
    // backend so a stale localStorage value cannot lock the browser into a
    // disabled or incompatible backend; afterwards keep the user's explicit
    // choice. `default_backend` is the server's true configured default
    // (backend_mode + enabled flags), independent of what THIS request
    // echoed in `current_backend` (the browser's own x-herdr-backend header).
    // Additionally, never target external herdr when no compatible install
    // was detected — the attach would be guaranteed to fail.
    if (!state.serverBackendConfirmed) {
      const serverDefault = v.default_backend || v.current_backend;
      if (serverDefault) {
        state.sessionBackend = serverDefault;
        writeSessionBackend(state.session || "default", state.sessionBackend);
      }
    }
    // Remember the server's configured default backend so a closed session
    // can retarget to it (see closeCurrentSession).
    state.serverDefaultBackend = v.default_backend || v.current_backend || null;
    // The server's enabled_backends is authoritative: a tab pinned before a
    // backend was disabled mid-session must retarget instead of silently
    // rerouting. Older servers omit the field; unknown never gates.
    if (v.enabled_backends) {
      state.backendsEnabled = {
        builtin: v.enabled_backends.builtin !== false,
        "external-herdr": v.enabled_backends["external-herdr"] !== false,
      };
    }
    syncSessionBackendFromServer();
    if (currentSessionBackend() === "external-herdr" && !state.herdrCompatible) {
      state.sessionBackend = "builtin";
      writeSessionBackend(state.session || "default", "builtin");
    }
    state.serverBackendConfirmed = true;
    if (!state.sessionBackend) state.sessionBackend = currentSessionBackend();
    const session = v.session || state.session || "default";
    const compat = v.compatibility || {},
      status =
        compat.status && compat.status !== "compatible"
          ? " · " + compat.status
          : "";
    const backendIsBuiltin =
      state.sessionBackend === "builtin" ||
      String(v.backend || "") === "builtin" ||
      String(v.backend || "").startsWith("builtin-");
    const backendLabel = backendIsBuiltin ? "built-in" : v.backend || "offline";
    if (versionsEl) {
      versionsEl.textContent = `webui ${v.webui || "-"} · backend ${backendLabel}${status}`;
      versionsEl.title = `session ${session}${compat.message ? ` · ${compat.message}` : ""}`;
      if (state.herdrAvailable && !state.herdrCompatible)
        versionsEl.title += ` · herdr ${state.herdrVersion || "?"} is not compatible with this WebUI build`;
    }
    updateFooterSessionButton();
  } catch (e) {
    if (versionsEl) versionsEl.textContent = "webui - · backend offline";
    updateFooterSessionButton();
  }
}
function sessionPrefix() {
  return "/session/" + encodeURIComponent(state.session || "default");
}
// Desktop backend (builtin_backend.rs `next_id` -> `tab_N`) returns UNSCOPED
// tab/pane ids. The URL stores them raw (`/workspace/ws1/tab/tab_2`), and every
// comparison in refreshOnline / closeTab / etc. is against the raw backend id.
// Earlier code scoped ids as `${ws}:${id}` in parseRoute, which made
// `state.tab` (scoped) never match `state.tabs[].tab_id` (unscoped), so the
// panel switcher always snapped back to the focused/first tab after a refresh.
// Ids stay raw end-to-end on desktop — no scoping helpers needed.
// (Mobile keeps a real scoped implementation in src/assets/mobile/core.js.)
function selectionPath(ws, tab, pane) {
  let p = sessionPrefix() + "/workspace/" + encodeURIComponent(ws);
  if (tab) p += "/tab/" + encodeURIComponent(tab);
  if (pane) p += "/pane/" + encodeURIComponent(pane);
  return p;
}
function parseRoute() {
  const p = location.pathname
    .split("/")
    .filter(Boolean)
    .map(decodeURIComponent);
  let i = 0;
  state.session = "default";
  if (p[0] === "session") {
    state.session = p[1] || "default";
    i = 2;
  }
  state.ws = p[i] === "workspace" ? p[i + 1] : null;
  state.tab = p[i + 2] === "tab" ? (p[i + 3] || null) : null;
  state.pane = p[i + 4] === "pane" ? (p[i + 5] || null) : null;
}
function setTerminalLoading(show, status) {
  const loading = el("terminalLoading");
  if (!loading) return;
  loading.classList.toggle("show", !!show);
  if (!show) {
    loading.classList.remove("failed");
    return;
  }
  // Failed attach: offer an explicit reconnect instead of silent backoff.
  if (status === "failed") {
    loading.classList.add("failed");
    loading.innerHTML =
      '<div class="terminal-loading-failed"><strong>Panel connection failed</strong>' +
      '<span>The backend did not accept the terminal attach. Retries continue in the background.</span>' +
      '<button class="btn" type="button" id="terminalReconnectButton">Reconnect now</button></div>';
    const button = el("terminalReconnectButton");
    if (button) {
      button.onclick = () => {
        setTerminalLoading(true);
        connectTerminal();
      };
    }
    return;
  }
  if (loading.classList.contains("failed")) return;
  loading.classList.remove("failed");
  // Spinner + skeleton replace the plain "Loading panel" text so the
  // panel keeps a terminal-like shape while the websocket attach runs.
  const skeleton = window.HerdrSkeleton && window.HerdrSkeleton.terminal ? window.HerdrSkeleton.terminal() : "";
  loading.innerHTML = `<span>Connecting panel</span><div class="terminal-loading-skeleton">${skeleton}</div>`;
}
function resetTerminalConnection(clear = false, destroy = false) {
  if (typeof cancelTerminalAttachWatchdog === "function") cancelTerminalAttachWatchdog();
  if (window.HerdrGraphicsBridge) window.HerdrGraphicsBridge.disconnect();
  // The shared input store owns the queue and paste frame; reset drops
  // both so the next attach starts clean.
  if (typeof terminalInput !== "undefined" && terminalInput) terminalInput.reset();
  if (pasteProgressHideTimer) {
    clearTimeout(pasteProgressHideTimer);
    pasteProgressHideTimer = null;
  }
  if (typeof hideTerminalPasteProgress === "function") hideTerminalPasteProgress();
  if (terminalWriteQueue.length && typeof flushTerminalFrames === "function") flushTerminalFrames();
  terminalWriteQueue = [];
  terminalWriteFlushPending = false;
  terminalAttachPending = false;
  setTerminalFollowPaused(false);
  if (
    terminalViewportScrollElement &&
    typeof terminalViewportScrollElement.removeEventListener === "function" &&
    typeof handleTerminalViewportScroll === "function"
  ) {
    terminalViewportScrollElement.removeEventListener("scroll", handleTerminalViewportScroll);
  }
  terminalViewportScrollElement = null;
  if (termWs) {
    termWs.onclose = null;
    try {
      termWs.close();
    } catch (e) {}
    termWs = null;
  }
  connectedTerminalId = null;
  connectedSize = "";
  if (destroy && term) {
    if (terminalLinkProvider && terminalLinkProvider.dispose) {
      try { terminalLinkProvider.dispose(); } catch (_) {}
    }
    terminalLinkProvider = null;
    try {
      term.dispose();
    } catch (_) {}
    term = null;
  }
  if (destroy) {
    const terminalEl = el("terminal");
    if (terminalEl) terminalEl.innerHTML = "";
  } else if (clear && term) term.clear();
}
function replaceSelectionHistory() {
  // Persist the current selection per session+backend so reopening the
  // session (row click) restores the exact surface the user left. Bare
  // entries never overwrite a saved selection: a fresh boot lands clean
  // (no auto-open) and must not erase what reopen should restore.
  if (state.ws)
    saveSessionSelection(state.session || "default", currentSessionBackend(), {
      ws: state.ws,
      tab: state.tab,
      pane: state.pane,
    });
  history.replaceState(null, "", state.ws ? selectionPath(state.ws, state.tab, state.pane) : sessionPrefix());
}
function navigateSelection(e, ws, tab, pane) {
  if (e && (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1))
    return true;
  e.preventDefault();
  go(ws, tab, pane);
  // Shell mode (terminal/git/files) is now restored inside refreshOnline
  // after render() completes. The previous applyWorkspaceShellForSelection
  // call here raced with the async refresh: it ran before the new workspace
  // data arrived, so surfaces still showed the previous workspace's mode.
  return false;
}
function go(ws, tab, pane) {
  // Explicit navigation (workspace switch, tab/pane click, search result,
  // agent pick): persist the selection per session+backend so reopening the
  // session restores exactly this surface. Without this, only close-fallback
  // flows (replaceSelectionHistory) ever stored a selection and reopen had
  // almost nothing to restore.
  saveSessionSelection(state.session, currentSessionBackend(), {
    ws,
    tab,
    pane,
  });
  history.pushState(null, "", selectionPath(ws, tab, pane));
  parseRoute();
  // The composer rides on top of the lens, which stays mounted during the
  // switch: sync immediately so it disables ("Switching panel\u2026") while
  // state.pane is still null instead of accepting input that would be
  // silently dropped (drafts/submit key on pane id). The lens reset happens
  // later from connectTerminal once the new pane attaches.
  if (globalThis.HerdrComposer && globalThis.HerdrComposer.sync)
    globalThis.HerdrComposer.sync();
  resetTerminalConnection(true);
  setTerminalLoading(true);
  refresh();
}
function goSession(name, backend = currentSessionBackend(), { closeManager = true } = {}) {
  // Do not switch the browser to external herdr when no compatible install
  // was detected or the backend is disabled in settings; keep built-in.
  if (backend === "external-herdr" && (!state.herdrCompatible || !backendEnabled("external-herdr")))
    backend = "builtin";
  // Row clicks and new-session flows finish by switching the browser to the
  // target; close the manager so the switch is visible. Flows that report a
  // result message (close session, herdr_error fallback) pass closeManager
  // false and keep the manager open with their message.
  if (closeManager) hideSessionManager();
  state.session = name || "default";
  state.sessionBackend = backend || "builtin";
  writeSessionBackend(state.session, state.sessionBackend);
  // wterm aux surfaces and their sockets are per-session: tab ids are only
  // unique per backend, so a switch reuses the key space and stale instances
  // would collide with the target session's panes.
  if (window.HerdrPaneTerminals) window.HerdrPaneTerminals.releaseAll();
  // A session switch must re-adopt the new session's panes entry, exactly
  // like the boot path (bindings.js runs bootFromServer after parseRoute
  // pins the session). refresh() alone never re-fetches the shared entry,
  // so the old session's chips kept rendering after a switch.
  if (window.HerdrWorkspacePanes) void window.HerdrWorkspacePanes.bootFromServer();
  // Reopen restores the surface the user left in this session+backend pair:
  // land on the saved workspace/tab/pane instead of the bare session entry.
  // With no saved selection (fresh session, or the boot-clean rule) the
  // bare entry is kept, so nothing auto-opens on a plain switch.
  const saved = readSessionSelection(state.session, state.sessionBackend);
  if (saved && saved.ws) {
    state.ws = saved.ws;
    state.tab = saved.tab || null;
    state.pane = saved.pane || null;
  } else {
    state.ws = null;
    state.tab = null;
    state.pane = null;
  }
  state.workspaceShell = {};
  lastShellWorkspace = null;
  syncShellModeButtons();
  if (window.HerdrRightSidebar) window.HerdrRightSidebar.apply();
  resetTerminalConnection(true);
  setTerminalLoading(true);
  // Cycle the events socket through the shared helper so it re-subscribes
  // with the new session+backend (the previous socket is a zombie after the
  // switch; its stale-session guard would drop every message). Harnesses
  // that do not load terminal.js skip the cycle; the trailing
  // connectEvents() then remains the connection path and is a no-op in
  // production where cycleEventsSocket already reconnected.
  if (typeof cycleEventsSocket === "function") cycleEventsSocket();
  history.pushState(
    null,
    "",
    state.ws ? selectionPath(state.ws, state.tab, state.pane) : sessionPrefix(),
  );
  parseRoute();
  loadVersions();
  refresh();
  connectEvents();
}
// Popstate (Back/Forward) handler. refresh() alone re-parses the URL and
// restores the workspace selection from it, but it cannot fix the
// session-level hazards of history navigation:
// 1. The backend pin is per session now: re-read it for the session the
//    history entry points at (a stale in-memory value must not leak the
//    previous session's backend into the target).
// 2. The events socket is bound to the session+backend captured at connect
//    time; after a cross-session Back it is a zombie. Cycle it.
// 3. Shell state (workspaceShell/lastShellWorkspace) describes the previous
//    session's workspace; reset it on a session change so the shell mode is
//    re-derived for the target workspace.
// Workspace/tab/pane restoration comes from the URL itself via refresh();
// bare session entries stay bare (no auto-open), per the boot-clean rule.
function handleSessionPopState() {
  const fromSession = state.session || "default";
  const fromBackend = currentSessionBackend();
  parseRoute();
  const toSession = state.session || "default";
  state.sessionBackend = readSessionBackend(toSession);
  const sessionChanged = toSession !== fromSession;
  const backendChanged = state.sessionBackend !== fromBackend;
  if (sessionChanged) {
    state.workspaceShell = {};
    lastShellWorkspace = null;
    syncShellModeButtons();
    if (window.HerdrRightSidebar) window.HerdrRightSidebar.apply();
    // A session switch must re-adopt the new session's panes entry, like
    // the boot path in bindings.js; refresh() alone never re-fetches the
    // shared entry, so the old session's chips kept rendering on Back.
    if (window.HerdrWorkspacePanes) void window.HerdrWorkspacePanes.bootFromServer();
  }
  // Re-subscribe the events socket only when what it is bound to actually
  // changed; Back within one session keeps the live subscription, and the
  // re-validation below only matters for a switch.
  if (sessionChanged || backendChanged) {
    if (typeof cycleEventsSocket === "function") cycleEventsSocket();
    // Re-validate the re-pinned backend against the server's enabled
    // backends (syncSessionBackendFromServer inside retargets and cycles
    // again if the pin is now disabled). serverBackendConfirmed stays true
    // after boot, so the user's explicit per-session choice is preserved.
    loadVersions();
  }
  refresh();
}
async function refreshOnline(seq) {
  parseRoute();
  const routeWs = state.ws,
    routeTab = state.tab,
    routePane = state.pane;
  // Single-request bootstrap: /api/session-snapshot returns workspaces,
  // tabs, panes, agents, layouts, the drag order, and per-workspace
  // worktree results in one round trip. On any failure fall through to
  // the legacy multi-call path below; the sticky flag stops retrying the
  // snapshot after the first failure so poll cost never exceeds the old
  // count by more than the one failed request.
  if (state.snapshotBootstrap) {
    let snap = null;
    try {
      // Ask the server to filter tabs/panes to the selected workspace
      // (the local filter applySessionSnapshot used to run). No ws yet
      // means the full snapshot; the server returns per-workspace maps
      // either way.
      snap = await api(
        state.ws
          ? "/api/session-snapshot?workspace_id=" + encodeURIComponent(state.ws)
          : "/api/session-snapshot",
      );
      if (seq !== refreshSeq) return;
    } catch (e) {
      state.snapshotBootstrap = false;
      if (seq !== refreshSeq) return;
    }
    if (snap && applySessionSnapshot(snap)) {
      await finishRefreshOnline(seq, routeWs, routeTab, routePane);
      return;
    }
  }
  // Legacy multi-call path: kept verbatim for servers without the
  // snapshot bootstrap and for the first failed-snapshot refresh. It has
  // no server maps, so clear any stale ones from an earlier snapshot.
  state.workspacesById = null;
  state.workspaceCounts = null;
  state.tabLabelsById = null;
  const w = await api("/api/workspaces");
  if (seq !== refreshSeq) return;
  state.workspaces = w.result.workspaces || [];
  pruneWorkspaceShellStates();
  creatingDefaultWorkspace = false;
  fixVanishedWorkspaceSelection();
  const worktreeSources = worktreeSourceWorkspaceIds();
  const worktreeResults = await Promise.all(
    worktreeSources.map((id) =>
      api("/api/worktrees?workspace_id=" + encodeURIComponent(id)).catch(
        () => null,
      ),
    ),
  );
  if (seq !== refreshSeq) return;
  // Rows arrive pre-stamped server-side (normalize_worktree_response);
  // null entries (failed fetch) drop out. Branch attribution still reads
  // the source envelope, which carries the checkout path even when a row
  // list is empty.
  state.worktrees = worktreeResults.flatMap(
    (r) => ((r || {}).result || {}).worktrees || [],
  );
  state.workspaceBranches = {};
  for (const r of worktreeResults) {
    const result = (r || {}).result || {},
      source = result.source || {},
      sourceId = source.source_workspace_id,
      sourcePath = source.source_checkout_path;
    if (!sourceId || !sourcePath) continue;
    const match = (result.worktrees || []).find((wt) =>
      samePath(wt.path, sourcePath),
    );
    if (match && (match.branch || match.is_detached))
      state.workspaceBranches[sourceId] =
        match.branch || (match.is_detached ? "detached" : "");
  }
  try {
    const order = await api("/api/workspace-order");
    if (seq !== refreshSeq) return;
    state.workspaceOrder = order.order || [];
  } catch (e) {
    state.workspaceOrder = [];
  }
  if (!state.ws) {
    state.allTabs = [];
    state.tabs = [];
    state.panes = [];
    state.agents = [];
    state.terminalId = null;
    setTerminalLoading(false);
  }
  if (state.ws) {
    const [allT, t, p, a] = await Promise.all([
      api("/api/tabs"),
      api("/api/tabs?workspace_id=" + encodeURIComponent(state.ws)),
      api("/api/panes?workspace_id=" + encodeURIComponent(state.ws)),
      api("/api/agents"),
    ]);
    if (seq !== refreshSeq) return;
    state.allTabs = allT.result.tabs || [];
    state.tabs = t.result.tabs || [];
    state.panes = p.result.panes || [];
    state.agents = a.result.agents || [];
    handleAttentionSound();
  }
  await finishRefreshOnline(seq, routeWs, routeTab, routePane);
}

// Drops the current selection when its workspace vanished server-side and
// repoints to the first remaining workspace. Shared by both bootstrap
// paths; runs right after state.workspaces is populated.
function fixVanishedWorkspaceSelection() {
  if (state.ws && !state.workspaces.some((w) => w.workspace_id === state.ws)) {
    resetTerminalConnection(true);
    setTerminalLoading(false);
    state.ws = (state.workspaces[0] || {}).workspace_id || null;
    state.tab = null;
    state.pane = null;
    state.terminalId = null;
    if (state.ws) history.replaceState(null, "", selectionPath(state.ws));
    else history.replaceState(null, "", sessionPrefix());
  }
}

// Applies a /api/session-snapshot bootstrap response to state. Accepts both
// envelopes the wrapper ever produced: flat result.* (older stubs and the
// TUI-normalized shape) and result.snapshot.* (builtin and protocol 16+
// external). Rows are the same builders the list endpoints use, so the
// per-workspace filtering matches what the parallel tabs/panes/agents calls
// returned. Returns true when a usable snapshot applied.
function applySessionSnapshot(response) {
  const result = (response && response.result) || {};
  const snap = result.snapshot || result;
  const workspaces = snap.workspaces;
  if (!Array.isArray(workspaces)) return false;
  const requestedWs = state.ws;
  state.workspaces = workspaces;
  pruneWorkspaceShellStates();
  creatingDefaultWorkspace = false;
  fixVanishedWorkspaceSelection();
  // The request asked the server to filter tabs/panes to the workspace we
  // had THEN. If the selection just moved (vanished workspace), the
  // filtered arrays describe the wrong workspace: bail to the legacy
  // path, which re-fetches per the new selection.
  if (requestedWs && requestedWs !== state.ws) return false;
  // Session-wide fields below apply regardless of the workspace selection;
  // the legacy path set them before its own !state.ws block, and a cold
  // boot at "/" must still restore the drag order and worktree rows.
  // Seed the layout cache so refresh sizing skips the per-pane
  // pane.layout round trip (builtin never fires layout.updated, so the
  // cache is otherwise always cold).
  if (Array.isArray(snap.layouts)) {
    for (const layout of snap.layouts) {
      if (layout && layout.workspace_id && layout.tab_id)
        state.layouts[layout.workspace_id + "/" + layout.tab_id] = layout;
    }
  }
  // Per-workspace worktree results: rows arrive pre-stamped server-side
  // (normalize_worktree_response copies the source envelope onto each row:
  // source_workspace_id, source_repo_*, source_cwd,
  // default_worktree_directory, repo_label), so no local enrichment here;
  // flatten the per-workspace arrays into one list. Null entries (failed
  // per-workspace fetch) drop out.
  const worktreeResults = Array.isArray(result.worktree_results)
    ? result.worktree_results
    : [];
  state.worktrees = worktreeResults.flatMap(
    (r) => ((r || {}).result || {}).worktrees || [],
  );
  state.workspaceBranches = {};
  for (const r of worktreeResults) {
    const result = (r || {}).result || {},
      sourceId = result.source ? result.source.source_workspace_id : null,
      sourcePath = result.source ? result.source.source_checkout_path : null;
    if (!sourceId || !sourcePath) continue;
    const match = (result.worktrees || []).find((wt) => samePath(wt.path, sourcePath));
    if (match && (match.branch || match.is_detached))
      state.workspaceBranches[sourceId] =
        match.branch || (match.is_detached ? "detached" : "");
  }
  state.workspaceOrder = Array.isArray(result.workspace_order)
    ? result.workspace_order
    : [];
  // Server-derived maps (workspacesById + per-workspace tab/pane counts).
  // Present since the same wrapper build that filters tabs/panes; null on
  // an older server, and every consumer falls back to local derivation.
  state.workspacesById = result.workspaces_by_id || null;
  state.workspaceCounts = result.workspace_counts || null;
  // Full tab_id -> label map from the unfiltered snapshot. The agents list
  // reads it when the tab row itself is absent: with a workspace_id filter
  // only the selected workspace's tabs ride the payload, so a panel name
  // for an agent in another workspace would otherwise vanish.
  state.tabLabelsById = result.tab_labels_by_id || null;
  // Full id -> row maps from the unfiltered snapshot. The pane tree stores
  // bare tab ids, and its strips/prune logic resolve ids through these maps
  // so rows the workspace filter dropped (cross-workspace trees) survive.
  // Null on an older server: consumers fall back to the local arrays.
  state.tabsById = result.tabs_by_id || null;
  state.panesById = result.panes_by_id || null;
  if (!state.ws) {
    state.allTabs = [];
    state.tabs = [];
    state.panes = [];
    state.agents = [];
    state.terminalId = null;
    setTerminalLoading(false);
    return true;
  }
  state.allTabs = snap.tabs || [];
  // The server already filtered tabs/panes to state.ws (the request carried
  // ?workspace_id=). workspace_counts present means the server build is new
  // enough to have done it; without it (old server proxying the snapshot)
  // fall back to the local filter the request path can't rely on.
  const serverFiltered = !!state.workspaceCounts;
  state.tabs = serverFiltered
    ? state.allTabs
    : state.allTabs.filter((t) => t.workspace_id === state.ws);
  state.panes = serverFiltered
    ? snap.panes || []
    : (snap.panes || []).filter((p) => p.workspace_id === state.ws);
  state.agents = snap.agents || [];
  handleAttentionSound();
  return true;
}

// Selection fixups, layout sizing, render, and terminal connect for both
// bootstrap paths. Callers (refreshOnline and applySessionSnapshot) have
// already populated state.{workspaces,tabs,panes,agents,worktrees,...} and
// resolved the workspace selection; this tail only repairs tab/pane
// selection, sizes the terminal from the layout cache (falling back to one
// pane-layout request when cold), and finishes the render cycle.
async function finishRefreshOnline(seq, routeWs, routeTab, routePane) {
  if (state.ws) {
    if (!state.tabs.some((t) => t.tab_id === state.tab)) {
      const focused = state.tabs.find((t) => t.focused);
      state.tab = (focused || state.tabs[0] || {}).tab_id || null;
    }
    if (
      state.tab &&
      !state.panes.some((p) => p.tab_id === state.tab) &&
      state.panes.length
    ) {
      const pane =
        state.panes.find((p) => p.focused) ||
        state.panes.find((p) => p.workspace_id === state.ws) ||
        state.panes[0];
      state.tab = pane && pane.tab_id;
      state.pane = pane && pane.pane_id;
    }
    if (!state.panes.some((p) => p.pane_id === state.pane)) {
      const pane =
        state.panes.find((x) => x.tab_id === state.tab && x.focused) ||
        state.panes.find((x) => x.tab_id === state.tab) ||
        state.panes[0];
      state.pane = pane && pane.pane_id;
      if (pane && pane.tab_id) state.tab = pane.tab_id;
    }
    const pane = state.panes.find((x) => x.pane_id === state.pane);
    state.terminalId = pane && pane.terminal_id;
    if (
      routeWs &&
      (routeWs !== state.ws || routeTab !== state.tab || routePane !== state.pane)
    ) {
      resetTerminalConnection(true, true);
      history.replaceState(null, "", selectionPath(state.ws, state.tab, state.pane));
    }
    state.termCols = null;
    state.termRows = null;
    state.layoutCols = null;
    state.layoutRows = null;
    state.layoutPaneCount = 0;
    if (state.pane) {
      // Prefer the cached layout snapshot (populated by layout.updated
      // events) to avoid a per-pane pane.layout round trip on every refresh.
      // Fall back to the request only when no cache exists for the current tab.
      let layout = currentTabLayout();
      if (!layout) {
        try {
          const l = await api(
            "/api/pane-layout?pane_id=" + encodeURIComponent(state.pane),
          );
          if (seq !== refreshSeq) return;
          layout = (l.result || {}).layout || null;
        } catch (e) {
          layout = null;
        }
      }
      if (layout) {
        const lp = layout.panes || [];
        const selected = lp.find((x) => x.pane_id === state.pane);
        if (selected && selected.rect) {
          state.termCols = Math.max(1, selected.rect.width);
          state.termRows = Math.max(1, selected.rect.height);
          state.layoutCols = Math.max(
            1,
            (layout.area || {}).width || state.termCols,
          );
          state.layoutRows = Math.max(
            1,
            (layout.area || {}).height || state.termRows,
          );
          state.layoutPaneCount = lp.length;
        }
      }
    }
    if (
      state.fitDefault ||
      options.fitToBrowser ||
      shouldFitFocusedWebTerminal() ||
      shouldAutoFitDetachedTerminal()
    ) {
      const fit = browserTerminalSize();
      if (fit) {
        state.termCols = fit.cols;
        state.termRows = fit.rows;
        state.fitDefault = false;
      }
    }
    if (
      (location.pathname === "/" ||
        location.pathname === "/session" ||
        location.pathname ===
          "/session/" + encodeURIComponent(state.session)) &&
      state.ws
    )
      history.replaceState(
        null,
        "",
        selectionPath(state.ws, state.tab, state.pane),
      );
  }
  // Snapshot landed: re-evaluate the Chat|Terminal gate for the pane now
  // in view (agent_session arrives with the agents rows).
  if (globalThis.HerdrLens && globalThis.HerdrLens.syncSwitchVisibility)
    globalThis.HerdrLens.syncSwitchVisibility();
  render();
  // Restore the shell mode (terminal/git/files) for the selected workspace
  // after render() has updated the sidebar and before connectTerminal(). This
  // ensures the correct surface is visible for the current workspace. We only
  // call applyWorkspaceShellForSelection when the workspace actually changed
  // since the last refresh to avoid redundant surface toggles on every poll.
  if (state.ws) {
    // Reuse the existing workspace-change guard (lastShellWorkspace, top of
    // file) so polls stay cheap; only surface toggles on actual change.
    if (state.ws !== lastShellWorkspace) {
      applyWorkspaceShellForSelection(state.ws);
      lastShellWorkspace = state.ws;
    }
    // Zero-tab workspace: no terminal to connect, the empty-leaf body
    // owns the screen. Any workspace with panes connects as before.
    if (state.pane) connectTerminal();
    else setTerminalLoading(false);
    // render() at the top of this tail already painted the panes with the
    // current state, so the unconditional repaint here was always a second
    // pass over the same tree. The only pane-visible state the intervening
    // calls can move is the terminal grid (connectTerminal's fit rewrites
    // termCols/termRows, and the active tab's hover title carries them) or
    // the workspace (shell surface swap). Quiet polls now skip the repaint;
    // a moved grid or workspace still gets one.
    const paneGrid = `${state.termCols || 0}x${state.termRows || 0}`;
    // Same ws id in a different session is a different pane tree, so the
    // skip signature must include the session, not just ws + grid.
    const paneSession = state.session || "default";
    if (
      window.HerdrWorkspacePanes &&
      (state.ws !== lastPanePaintWs ||
        paneGrid !== lastPanePaintGrid ||
        paneSession !== lastPanePaintSession)
    ) {
      window.HerdrWorkspacePanes.renderWorkspacePanes();
      lastPanePaintWs = state.ws;
      lastPanePaintGrid = paneGrid;
      lastPanePaintSession = paneSession;
    }
    syncRightSidebarRail();
  }
}
async function refresh() {
  const seq = ++refreshSeq;
  try {
    await refreshOnline(seq);
    if (seq !== refreshSeq) return;
    state.backendOnline = true;
    updateConnectionChip();
    // Only auto-hide the session manager when it was auto-opened by a
    // previous failed refresh; a user-opened manager must stay visible.
    if (sessionManagerAutoOpened) hideSessionManager();
    // Keep the running-sessions count in the footer fresh without a full
    // session-list rebuild (loadSessions probes every candidate socket).
    loadSessions();
    updateFooterSessionButton();
  } catch (e) {
    state.backendOnline = false;
    updateConnectionChip();
    setTerminalLoading(false);
    state.workspaces = [];
    state.tabs = [];
    state.panes = [];
    state.agents = [];
    render();
    await showSessionManager(
      `${sessionBackendLabel(currentSessionBackend())} session offline`,
      `No backend reachable for session ${state.session || "default"}: ${e.message || e}`,
      { auto: true },
    );
    updateFooterSessionButton();
  }
}
function scheduleRefresh(delay = 500) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refresh, delay);
}
// A branch moved outside the shell's own flows (git drawer's
// notifyBranchChanged, fed by the location bar). The rail's parked
// status cache (state.gitStatusCache) still describes the pre-switch
// HEAD, so drop it for that folder only; refreshOnline then rebuilds
// the worktree rows and branch attribution, and the server answers
// fresh because it dropped its worktree cache on the switch.
function shellNoteBranchMoved(cwd) {
  const folder = String(cwd || "");
  if (folder && state.gitStatusCache && samePath(state.gitStatusCache.cwd || "", folder)) {
    state.gitStatusCache = null;
  }
  scheduleRefresh(50);
}
window.HerdrShellNoteBranchMoved = shellNoteBranchMoved;
function scheduleRefreshBurst(delays = [50, 250, 1000]) {
  for (const delay of delays) setTimeout(refresh, delay);
}
function eventNeedsFastRefresh(kind) {
  return FAST_REFRESH_EVENTS.has(kind);
}
function forgetClosedSelection(kind, data) {
  if (kind === "pane.exited" && data && data.pane_id) {
    // A not-found race here is benign (the pane closed server-side
    // already), but the refresh must run either way: the exited pane
    // needs to leave state.panes even when the close call loses the
    // race.
    closePaneById(data.pane_id)
      .then(() => scheduleRefresh(50))
      .catch(() => scheduleRefresh(50));
  }
  if (kind === "pane.closed" || kind === "pane.exited") {
    const closedPane = data && data.pane_id
      ? (state.panes || []).find((pane) => pane.pane_id === data.pane_id)
      : null;
    // Release the composer draft of the dead pane: drafts are keyed by
    // pane id and would otherwise linger for the whole session.
    if (globalThis.HerdrComposer && globalThis.HerdrComposer.forgetPanes && data && data.pane_id)
      globalThis.HerdrComposer.forgetPanes(data.pane_id);
    if (data && data.pane_id) removeClosedPaneFromState(data.pane_id);
    const closedLastPaneInTab =
      closedPane &&
      closedPane.tab_id &&
      !(state.panes || []).some((pane) => pane.tab_id === closedPane.tab_id);
    if (closedLastPaneInTab) removeClosedTabFromState(closedPane.tab_id);
    // Last pane gone means the tab is gone for good: dispose its cached
    // aux surface (D8 cache parks on hide, nothing else frees it).
    if (closedLastPaneInTab && window.HerdrPaneTerminals)
      window.HerdrPaneTerminals.releaseForTab(closedPane.tab_id);
    // Last pane of a tab emptied a split leaf: same close aftermath
    // (prune + v3.2 sweep + paint) through the pane module's facade.
    if (closedLastPaneInTab && window.HerdrWorkspacePanes && window.HerdrWorkspacePanes.onTerminalTabClosed)
      window.HerdrWorkspacePanes.onTerminalTabClosed(closedPane.tab_id);
    if (closedPane && closedPane.workspace_id)
      maybeAutoCloseWorkspace(closedPane.workspace_id);
    if (data && data.pane_id && data.pane_id === state.pane) {
      resetTerminalConnection(true, true);
      if (closedLastPaneInTab) selectFallbackTabAfterClosed(closedPane.tab_id);
      else selectFallbackPaneAfterClosed(data.pane_id);
      render();
      replaceSelectionHistory();
      if (window.HerdrTerminalRenderer) connectTerminal();
    }
  } else if (kind === "tab.closed") {
    // Capture the tab before removal: the payload only carries tab_id, and
    // auto-close needs to know which workspace just lost this panel.
    const closedTab = data && data.tab_id
      ? (state.tabs || []).find((tab) => tab.tab_id === data.tab_id) ||
        (state.allTabs || []).find((tab) => tab.tab_id === data.tab_id)
      : null;
    // A closed tab releases all its panes' composer drafts with it.
    if (globalThis.HerdrComposer && globalThis.HerdrComposer.forgetPanes && data && data.tab_id) {
      const tabPanes = (state.panes || []).filter((pane) => pane.tab_id === data.tab_id);
      globalThis.HerdrComposer.forgetPanes(tabPanes.map((pane) => pane.pane_id));
    }
    if (data && data.tab_id) removeClosedTabFromState(data.tab_id);
    if (closedTab) maybeAutoCloseWorkspace(closedTab.workspace_id);
    // The tab is gone for good: dispose its cached aux surface now. The
    // D8 cache parks surfaces on hide, so nothing else frees the socket
    // and wterm instance this tab owned.
    if (window.HerdrPaneTerminals && data && data.tab_id)
      window.HerdrPaneTerminals.releaseForTab(data.tab_id);
    // A closed terminal tab can leave its split leaf empty: the pane
    // module's close-aftermath facade prunes the id, folds armed+empty
    // leaves, and paints once (v3.2 auto-close).
    if (window.HerdrWorkspacePanes && window.HerdrWorkspacePanes.onTerminalTabClosed)
      window.HerdrWorkspacePanes.onTerminalTabClosed(data.tab_id);
    if (data && data.tab_id && data.tab_id === state.tab) {
      resetTerminalConnection(true);
      selectFallbackTabAfterClosed(data.tab_id);
      render();
      replaceSelectionHistory();
      if (window.HerdrTerminalRenderer) connectTerminal();
    }
  } else if (kind === "workspace.closed" || kind === "worktree.removed") {
    // worktree.removed carries the removed ids when the backend knows
    // them (builtin): ids beat the path match, which is ambiguous when
    // two open workspaces share one folder. The path fallback keeps
    // external backends working.
    const removedIds = kind === "worktree.removed" && data && Array.isArray(data.workspace_ids)
      ? data.workspace_ids.filter((id) => typeof id === "string")
      : [];
    const removedWorkspaces = removedIds.length
      ? removedIds.map((id) => (state.workspaces || []).find((workspace) => workspace.workspace_id === id) || { workspace_id: id })
      : kind === "worktree.removed"
        ? [(state.workspaces || []).find((workspace) => workspacePath(workspace) === (data && data.path)) || data]
        : [data];
    const removedIdsResolved = removedWorkspaces.filter(Boolean).map((workspace) => workspace.workspace_id);
    const wasSelected = removedIdsResolved.includes(state.ws);
    removedWorkspaces.filter(Boolean).forEach((workspace) => {
      // Eager tree prune first (D10): the sweep reads tab.workspace_id from
      // state.allTabs/state.tabs, and removeClosedWorkspaceFromState drops
      // those rows below. After it, only the sync's terminalTabKnown rule
      // would catch the ids, a poll tick later.
      if (window.HerdrWorkspacePanes && window.HerdrWorkspacePanes.pruneWorkspaceTabsFromPanes)
        window.HerdrWorkspacePanes.pruneWorkspaceTabsFromPanes(workspace.workspace_id);
      forgetWorkspaceClientState(workspace);
      if (workspace.workspace_id) removeClosedWorkspaceFromState(workspace.workspace_id);
    });
    if (wasSelected) {
      resetTerminalConnection(true);
      selectFallbackWorkspaceAfterClosed(state.ws);
      render();
      replaceSelectionHistory();
      if (window.HerdrTerminalRenderer) connectTerminal();
    }
    // Zero-workspace runtime twin of the boot conversion: the seed the
    // prune leaves behind would paint a ghost rail over the dashboard.
    if (!(state.workspaces || []).length &&
        window.HerdrWorkspacePanes &&
        window.HerdrWorkspacePanes.resetSessionEntryWhenNoWorkspaces)
      window.HerdrWorkspacePanes.resetSessionEntryWhenNoWorkspaces();
  }
}

// closeWorkspaceOnLastTerminal: once a workspace's last terminal panel is
// gone (client state already updated), ask, then close the workspace
// itself. Fires from the tab.closed / pane.exited / pane.closed event
// paths and from the local closeTab flow, which can overlap for one
// close; the in-flight set keeps them from issuing two modals or two
// close POSTs. Confirm (Enter or the Close button) proceeds with the
// close; Cancel (Escape or the button) keeps the empty workspace open.
// The workspace.closed event still owns final state cleanup; the then()
// only reselects when the POST resolves before the event lands, so the UI
// never points at a closed workspace.
const autoCloseInFlight = new Set();
async function maybeAutoCloseWorkspace(workspaceId) {
  if (!workspaceId) return;
  if (typeof closeWorkspaceById !== "function") return;
  if (!closeWorkspaceOnLastTerminalFlag()) return;
  if (autoCloseInFlight.has(workspaceId)) return;
  const workspace = (state.workspaces || []).find(
    (candidate) => candidate.workspace_id === workspaceId,
  );
  if (!workspace) return;
  // With server-filtered snapshots allTabs only holds the selected
  // workspace, so cross-workspace panel checks read the server-sent
  // per-workspace counts (workspace_counts); the allTabs concat stays as
  // the fallback for older servers and the legacy multi-call path.
  // removeClosedTabFromState/removeClosedPaneFromState keep the counts
  // in sync as panels go away, so this reads the post-close truth.
  const serverCount = (state.workspaceCounts || {})[workspaceId] || {};
  const hasPanels = Number.isFinite(serverCount.tabs)
    ? serverCount.tabs > 0
    : (state.allTabs || [])
        .concat(state.tabs || [])
        .some((tab) => tab.workspace_id === workspaceId);
  if (hasPanels) return;
  autoCloseInFlight.add(workspaceId);
  try {
    const kind =
      typeof isLinkedWorktree === "function" && isLinkedWorktree(workspace)
        ? "worktree"
        : "workspace";
    const name = typeof workspaceCloseName === "function"
      ? workspaceCloseName(workspaceId)
      : workspaceId;
    const confirmed = await askQuestion({
      title: `Close ${kind}?`,
      message: `Close ${kind} "${name}"? Its last terminal panel just closed.`,
      confirmText: "Close",
      danger: true,
    });
    if (!confirmed) return;
    const wasSelected = state.ws === workspaceId;
    await closeWorkspaceById(workspaceId);
    if (!wasSelected) return;
    resetTerminalConnection(true);
    if (typeof selectFallbackWorkspaceAfterClosed === "function")
      selectFallbackWorkspaceAfterClosed(workspaceId);
    render();
    replaceSelectionHistory();
    if (window.HerdrTerminalRenderer) connectTerminal();
  } catch (_) {
  } finally {
    autoCloseInFlight.delete(workspaceId);
  }
}

function forgetWorkspaceClientState(workspace) {
  if (window.HerdrFileBrowser && window.HerdrFileBrowser.forgetWorkspace)
    window.HerdrFileBrowser.forgetWorkspace(workspace);
  if (window.HerdrGitUi && window.HerdrGitUi.forgetWorkspace)
    window.HerdrGitUi.forgetWorkspace(workspace);
  if (window.HerdrWorkspacePanes && window.HerdrWorkspacePanes.forgetWorkspacePanes)
    window.HerdrWorkspacePanes.forgetWorkspacePanes(workspace);
  if (typeof forgetWorkspaceShell === "function") forgetWorkspaceShell(workspace);
}

// The snapshot mirror (workspace_counts) is a poll tick stale whenever a
// close lands locally: maybeAutoCloseWorkspace reads it right after
// removeClosedTabFromState/removeClosedPaneFromState, so it must follow the
// local removals or a workspace whose last panel just closed never
// auto-closes.
function decrementWorkspaceCount(workspaceId, field, by) {
  const counts = state.workspaceCounts;
  if (!counts || !workspaceId) return;
  const entry = counts[workspaceId];
  if (!entry || typeof entry[field] !== "number") return;
  entry[field] = Math.max(0, entry[field] - by);
}

function removeClosedPaneFromState(paneId) {
  const closedPane = (state.panes || []).find((pane) => pane.pane_id === paneId) || null;
  state.panes = (state.panes || []).filter((pane) => pane.pane_id !== paneId);
  state.agents = (state.agents || []).filter((agent) => agent.pane_id !== paneId);
  if (closedPane && closedPane.workspace_id)
    decrementWorkspaceCount(closedPane.workspace_id, "panes", 1);
}

function removeClosedTabFromState(tabId) {
  const closedTab = (state.tabs || []).find((tab) => tab.tab_id === tabId) ||
    (state.allTabs || []).find((tab) => tab.tab_id === tabId) || null;
  const closedPaneCount = (state.panes || []).filter((pane) => pane.tab_id === tabId).length;
  state.tabs = (state.tabs || []).filter((tab) => tab.tab_id !== tabId);
  state.allTabs = (state.allTabs || []).filter((tab) => tab.tab_id !== tabId);
  state.panes = (state.panes || []).filter((pane) => pane.tab_id !== tabId);
  state.agents = (state.agents || []).filter((agent) => agent.tab_id !== tabId);
  // The label map is snapshot-derived like the counts; keep the event-time
  // view consistent so a later rename cannot resurrect a closed panel name.
  // Same for the full-row maps: the D10 prune rule reads them, so a stale
  // entry would keep a dead id "known" until the next snapshot rebuilds
  // the maps.
  if (state.tabLabelsById) delete state.tabLabelsById[tabId];
  if (state.tabsById) delete state.tabsById[tabId];
  if (state.panesById) delete state.panesById[tabId];
  const closedWorkspaceId = closedTab && closedTab.workspace_id;
  decrementWorkspaceCount(closedWorkspaceId, "tabs", 1);
  decrementWorkspaceCount(closedWorkspaceId, "panes", closedPaneCount);
}

function removeClosedWorkspaceFromState(workspaceId) {
  const tabsToRemove = (state.allTabs || [])
    .concat(state.tabs || [])
    .filter((tab) => tab.workspace_id === workspaceId)
    .map((tab) => tab.tab_id);
  for (const tabId of tabsToRemove) removeClosedTabFromState(tabId);
  // The label map carries no workspace id (the server ships tab_id ->
  // label strings), so entries of filtered-out tabs cannot be swept here.
  // They stay inert: the workspace's agents leave in this same call, tab
  // ids never repeat (server counter), and the close event's fast refresh
  // rebuilds the whole map from the next snapshot.
  state.workspaces = (state.workspaces || []).filter(
    (workspace) => workspace.workspace_id !== workspaceId,
  );
  if (state.workspaceCounts && state.workspaceCounts[workspaceId])
    delete state.workspaceCounts[workspaceId];
  state.agents = (state.agents || []).filter(
    (agent) => agent.workspace_id !== workspaceId,
  );
  if (state.ws === workspaceId) {
    state.ws = null;
    state.tab = null;
    state.pane = null;
  }
}

function selectFallbackWorkspaceAfterClosed(closedWorkspaceId) {
  const nextWorkspace =
    (state.workspaces || []).find(
      (workspace) => workspace.workspace_id !== closedWorkspaceId,
    ) || null;
  state.ws = nextWorkspace && nextWorkspace.workspace_id;
  if (!state.ws) {
    state.tab = null;
    state.pane = null;
    state.terminalId = null;
    return;
  }
  const nextTab =
    (state.tabs || []).find((tab) => tab.workspace_id === state.ws) || null;
  state.tab = nextTab && nextTab.tab_id;
  const nextPane =
    (state.panes || []).find(
      (pane) => pane.workspace_id === state.ws && pane.tab_id === state.tab,
    ) || null;
  state.pane = nextPane && nextPane.pane_id;
  state.terminalId = (nextPane && nextPane.terminal_id) || null;
}

function selectFallbackTabAfterClosed(closedTabId) {
  const nextTab =
    (state.tabs || []).find((tab) => tab.tab_id !== closedTabId && tab.focused) ||
    (state.tabs || []).find((tab) => tab.tab_id !== closedTabId) ||
    null;
  state.tab = nextTab && nextTab.tab_id;
  if (!nextTab) {
    // Zero-tab workspace: keep the focused workspace, drop tab and pane.
    // The empty-leaf body renders a New terminal button for this state.
    state.pane = null;
    state.terminalId = null;
    return;
  }
  const nextPane =
    (state.panes || []).find((pane) => pane.tab_id === state.tab && pane.focused) ||
    (state.panes || []).find((pane) => pane.tab_id === state.tab) ||
    null;
  state.pane = nextPane && nextPane.pane_id;
  state.terminalId = (nextPane && nextPane.terminal_id) || null;
}

function selectFallbackPaneAfterClosed(closedPaneId) {
  const remainingPanes = (state.panes || []).filter((pane) => pane.pane_id !== closedPaneId);
  let nextPane = remainingPanes.find((pane) => pane.tab_id === state.tab && pane.focused) ||
    remainingPanes.find((pane) => pane.tab_id === state.tab) ||
    remainingPanes.find((pane) => pane.workspace_id === state.ws) ||
    remainingPanes[0] ||
    null;
  if (!nextPane) {
    const nextTab = (state.tabs || []).find((tab) => tab.tab_id !== state.tab) || state.tabs[0] || null;
    state.tab = nextTab && nextTab.tab_id;
    state.pane = null;
    state.terminalId = null;
    return;
  }
  state.tab = nextPane.tab_id || state.tab;
  state.pane = nextPane.pane_id;
  state.terminalId = nextPane.terminal_id || null;
}
// Applies a layout.updated event payload. Replaces the cached layout for the
// matching workspace/tab so the next render uses fresh pane rects without a
// pane.layout round trip. Only triggers a terminal resize when the layout for
// the currently focused tab changed, avoiding a full refresh storm.
function applyLayoutUpdated(layout) {
  if (!layout || !layout.workspace_id || !layout.tab_id) return;
  const key = layout.workspace_id + "/" + layout.tab_id;
  state.layouts[key] = layout;
  // Only act when the current tab's layout changed. A full refreshOnline
  // re-fetches all tabs/panes/agents and can cause flicker, so we update
  // terminal sizing directly instead.
  if (state.ws === layout.workspace_id && state.tab === layout.tab_id && state.pane) {
    const lp = layout.panes || [];
    const selected = lp.find((x) => x.pane_id === state.pane);
    if (selected && selected.rect) {
      const prevCols = state.termCols;
      const prevRows = state.termRows;
      state.termCols = Math.max(1, selected.rect.width);
      state.termRows = Math.max(1, selected.rect.height);
      state.layoutCols = Math.max(1, (layout.area || {}).width || state.termCols);
      state.layoutRows = Math.max(1, (layout.area || {}).height || state.termRows);
      state.layoutPaneCount = lp.length;
      // Only reconnect the terminal if the size actually changed.
      if (prevCols !== state.termCols || prevRows !== state.termRows) {
        if (typeof connectTerminal === "function") connectTerminal();
      } else {
        // Size unchanged, just update the surface dimensions.
        if (typeof fitTerminalSurface === "function") fitTerminalSurface();
      }
    }
  }
}

// Reads the cached layout snapshot for the current tab, if any. Returns null
// when no layout.updated event has populated it yet.
function currentTabLayout() {
  if (!state.ws || !state.tab) return null;
  return state.layouts[state.ws + "/" + state.tab] || null;
}
function unlockAudio() {
  if (audioUnlocked) return;
  try {
    audioCtx =
      audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const resumed = audioCtx.resume();
    if (resumed && resumed.then) {
      resumed
        .then(() => {
          audioUnlocked = true;
        })
        .catch(() => {});
    } else {
      audioUnlocked = true;
    }
  } catch (e) {}
}
function handleAttentionSound() {
  const attentionAgents = state.agents.filter(needsAttention);
  const current = new Set(attentionAgents.map(agentKey));
  syncBrowserFavicon();
  if (knownAttention === null) {
    knownAttention = current;
    return;
  }
  const newlyAttentioned = attentionAgents.filter(
    (a) => !knownAttention.has(agentKey(a)),
  );
  knownAttention = current;
  if (newlyAttentioned.length && shouldPlayAttentionSound(newlyAttentioned))
    playAttentionSound();
  if (newlyAttentioned.length) notifyAttention(newlyAttentioned);
  if (newlyAttentioned.length) showAlertCard(newlyAttentioned[0]);
}
function showAlertCard(agent) {
  if (!window.HerdrAlertCard || !agent) return;
  const status = statusClass(agent.agent_status);
  window.HerdrAlertCard.show({
    key: agentKey(agent),
    status,
    title: notificationTitle(agent),
    subtitle: notificationBody(agent),
    onOpen: () => {
      if (agent.workspace_id) go(agent.workspace_id, agent.tab_id, agent.pane_id);
    },
  });
}
function notificationTitle(agent) {
  const status = statusClass(agent.agent_status);
  return status === "blocked" ? "Agent blocked" : "Agent done";
}
function notificationBody(agent) {
  const workspace = state.workspaces.find((w) => w.workspace_id === agent.workspace_id);
  const name = agent.name || agent.display_agent || agent.agent || agent.terminal_id || "agent";
  const workspaceName = workspace ? workspaceDisplayTitle(workspace) : agent.workspace_id || "workspace";
  return `${name} in ${workspaceName}`;
}
function notifyAttention(agents) {
  if (!options.browserNotifications || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;
  for (const agent of agents.slice(0, 3)) {
    try {
      const notification = new Notification(notificationTitle(agent), {
        body: notificationBody(agent),
        icon: "/favicon-attention.svg",
        tag: agentKey(agent),
      });
      notification.onclick = () => {
        window.focus();
        if (agent.workspace_id) go(agent.workspace_id, agent.tab_id, agent.pane_id);
        notification.close();
      };
    } catch (_) {}
  }
}
async function setBrowserNotifications(enabled) {
  if (!enabled) {
    options.browserNotifications = false;
    saveOptions();
    applyOptions();
    return;
  }
  if (!("Notification" in window)) {
    options.browserNotifications = false;
    saveOptions();
    applyOptions();
    return;
  }
  let permission = Notification.permission;
  if (permission === "default") {
    try {
      permission = await Notification.requestPermission();
    } catch (_) {
      permission = "denied";
    }
  }
  options.browserNotifications = permission === "granted";
  saveOptions();
  applyOptions();
}
function syncBrowserFavicon() {
  if (browserFaviconError) {
    browserFavicon.set("error");
    return;
  }
  browserFavicon.set(document.hidden && state.agents.some(needsAttention) ? "attention" : "normal");
}
function needsAttention(a) {
  const s = statusClass(a.agent_status);
  return s === "blocked" || s === "done";
}
function agentKey(a) {
  return a.terminal_id || `${a.workspace_id}:${a.tab_id}:${a.pane_id}`;
}
function shouldPlayAttentionSound(agents) {
  if ((options.soundScope || "current") === "all") return true;
  return agents.some(
    (a) =>
      a.workspace_id === state.ws &&
      a.tab_id === state.tab &&
      a.pane_id === state.pane,
  );
}
function playAttentionSound() {
  if (!options.sound || !audioUnlocked) return;
  const now = Date.now();
  if (now - lastAttentionSound < 1500) return;
  lastAttentionSound = now;
  if (!audioCtx || audioCtx.state !== "running") return;
  const o = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  o.type = "sine";
  o.frequency.setValueAtTime(880, audioCtx.currentTime);
  o.frequency.setValueAtTime(660, audioCtx.currentTime + 0.08);
  g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
  g.gain.exponentialRampToValueAtTime(attentionSoundVolume(), audioCtx.currentTime + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.22);
  o.connect(g);
  g.connect(audioCtx.destination);
  o.start();
  o.stop(audioCtx.currentTime + 0.24);
}
function attentionSoundVolume() {
  return Math.max(0.0001, Math.min(1, Number(options.notificationVolume) || 0));
}
function tabTitle(t) {
  return t.label || `tab ${t.number}`;
}
