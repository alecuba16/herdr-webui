function shortcutW(e) {
  return String(e.key || "").toLowerCase() === "w" || e.code === "KeyW";
}
function shortcutSpace(e) {
  return e.code === "Space" || e.key === " " || e.key === "Spacebar";
}
function handleCloseShortcut(e) {
  const mode = options.closeShortcut || "off";
  if (
    mode === "altw" &&
    e.altKey &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.shiftKey &&
    shortcutW(e)
  )
    return closeCurrentPanelShortcut();
  if (mode === "shiftspacew") {
    const now = Date.now();
    if (
      e.shiftKey &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      shortcutSpace(e)
    ) {
      closeChordUntil = now + 1500;
      return true;
    }
    if (
      closeChordUntil > now &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      shortcutW(e)
    ) {
      closeChordUntil = 0;
      return closeCurrentPanelShortcut();
    }
    if (!e.shiftKey && !shortcutW(e)) closeChordUntil = 0;
  }
  return false;
}
function closeCurrentPanelShortcut(force = false) {
  if ((!force && (options.closeShortcut || "off") === "off") || !state.tab)
    return false;
  closeTab(state.tab);
  return true;
}
function closeShortcutKeydown(e) {
  if (!handleCloseShortcut(e)) return false;
  e.preventDefault();
  e.stopPropagation();
  if (e.stopImmediatePropagation) e.stopImmediatePropagation();
  return true;
}
function showShortcutsModal() {
  // The shortcuts reference lives in the merged Settings modal now; open
  // it straight at the Help & Shortcuts section when the module is
  // installed, else the plain Settings modal.
  const sections = window.HerdrSettingsSections;
  if (sections) sections.openSettingsModalAt(sections.HELP_SECTION_SELECTOR);
  else openSettingsModal();
}
function showSettingsModal() {
  openSettingsModal();
}
function currentWorkspace() {
  return state.workspaces.find((w) => w.workspace_id === state.ws) || null;
}
// orderedWorkspaceIds lives in worktrees.js (loaded before this file) and
// now reflects the persisted sidebar order (state.workspaceOrder), so the
// workspace cycling shortcuts follow the same sequence the user sees.
function selectRelativeWorkspace(delta) {
  const ids = orderedWorkspaceIds();
  if (!ids.length) return false;
  const current = Math.max(0, ids.indexOf(state.ws));
  const next = ids[(current + delta + ids.length) % ids.length];
  go(next);
  return true;
}
function selectRelativePanel(delta) {
  const tabs = state.tabs.map((t) => t.tab_id).filter(Boolean);
  if (!tabs.length) return false;
  const current = Math.max(0, tabs.indexOf(state.tab));
  const next = tabs[(current + delta + tabs.length) % tabs.length];
  // The mixed tree hosts cross-workspace ids: route with the row's own
  // workspace so the snapshot filter keeps the panel visible.
  const row = state.tabs.find((t) => t.tab_id === next);
  go(row && row.workspace_id ? row.workspace_id : state.ws, next);
  return true;
}
function agentCycleRank(agent) {
  const status = isWorkingDismissed(agent)
    ? "idle"
    : statusClass(agent.agent_status);
  return { blocked: 0, done: 1, idle: 2, working: 3 }[status] ?? 4;
}
function agentCycleList() {
  return state.agents
    .filter((agent) => agentCycleRank(agent) < 4)
    .slice()
    .sort((a, b) => agentCycleRank(a) - agentCycleRank(b));
}
function selectRelativeAgent(delta) {
  const list = agentCycleList();
  if (!list.length) return false;
  const current = list.findIndex(
    (a) =>
      a.workspace_id === state.ws &&
      a.tab_id === state.tab &&
      a.pane_id === state.pane,
  );
  const agent = list[(current + delta + list.length) % list.length];
  go(agent.workspace_id, agent.tab_id, agent.pane_id);
  return true;
}
function removeCurrentWorktreeShortcut() {
  const workspace = currentWorkspace();
  if (!isLinkedWorktree(workspace)) return false;
  removeWorktree(workspace.workspace_id);
  return true;
}
function focusRelativeControl(delta) {
  const controls = [...document.querySelectorAll('a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])')]
    .filter((node) => {
      if (node.disabled || node.getAttribute("aria-hidden") === "true")
        return false;
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
  if (!controls.length) return false;
  const current = controls.indexOf(document.activeElement);
  controls[(current + delta + controls.length) % controls.length].focus();
  return true;
}
function editableShortcutTarget(target) {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const node = target.closest && target.closest("input, textarea, select, [contenteditable='true']");
  if (!node) return false;
  if (node.isContentEditable) return true;
  const tagName = String(node.tagName || node.nodeName || "").toLowerCase();
  if (["input", "textarea", "select"].includes(tagName)) return true;
  return !!(node.getAttribute && node.getAttribute("contenteditable") === "true");
}
function closestClassTarget(target, selector, className) {
  if (!target || !target.closest) return false;
  const node = target.closest(selector);
  return !!(node && node.classList && node.classList.contains(className));
}
function terminalShortcutTarget(target) {
  return closestClassTarget(target, ".wterm", "wterm") ||
    closestClassTarget(target, ".terminal", "terminal") ||
    closestClassTarget(target, ".xterm", "xterm");
}
function editorShortcutTarget(target) {
  return closestClassTarget(target, ".herdr-editor", "herdr-editor");
}
function shortcutKey(e) {
  const shift = e.shiftKey ? "Shift+" : "";
  return `${shift}${e.code || e.key}`;
}
function keyNameFromEvent(e) {
  const key = String(e.key || "");
  if (key === " ") return "Space";
  if (key.length === 1) return key.toUpperCase();
  return key || String(e.code || "").replace(/^Key/, "");
}
function shortcutPrefixFromEvent(e) {
  const mods = [];
  if (e.ctrlKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  if (e.metaKey) mods.push("Meta");
  const key = keyNameFromEvent(e);
  if (!key || ["Control", "Alt", "Shift", "Meta"].includes(key)) return "";
  return mods.concat(key).join("+");
}
function globalShortcutPrefixLabel() {
  try {
    return normalizeShortcutPrefix(
      options && options.globalShortcutPrefix,
      DEFAULT_GLOBAL_SHORTCUT_PREFIX,
    );
  } catch (_) {
    return DEFAULT_GLOBAL_SHORTCUT_PREFIX;
  }
}
function searchShortcutLabel() {
  return options.searchShortcut === "off" ? "Disabled" : options.searchShortcut;
}
function isShortcutPrefix(e) {
  return shortcutPrefixFromEvent(e) === globalShortcutPrefixLabel();
}
function isSearchShortcut(e) {
  return options.searchShortcut !== "off" && shortcutPrefixFromEvent(e) === options.searchShortcut;
}
function isAppFindShortcut(e) {
  if (!e || e.altKey || e.shiftKey) return false;
  const key = String(e.key || "").toLowerCase();
  return key === "f" && (e.ctrlKey || e.metaKey);
}
function searchPaletteOpen() {
  const modal = el("searchPalette");
  return !!(modal && modal.style.display && modal.style.display !== "none");
}
function focusSearchPaletteInput() {
  const input = el("searchPaletteInput");
  if (!input || !input.focus) return false;
  try { input.focus({ preventScroll: true }); }
  catch (_) { try { input.focus(); } catch (_) { return false; } }
  if (input.select) try { input.select(); } catch (_) {}
  return true;
}
function openFocusedFileBrowserFind(target) {
  const fileBrowser = window.HerdrFileBrowser;
  if (!fileBrowser || !fileBrowser.openFocusedFind) return false;
  try { return !!fileBrowser.openFocusedFind(target); }
  catch (_) { return false; }
}
// Ctrl+F with no focused editor lands on the right rail search panel:
// expand the column first (forceOpen skips the expand branches), then host
// the panel, whose open() focuses #searchPanelInput and places the caret.
function openAppFindFallback() {
  if (window.HerdrSearchPanel && window.HerdrOpenWorkspaceSearchPanel) {
    if (window.HerdrRightSidebar && window.HerdrRightSidebar.collapsed && window.HerdrRightSidebar.collapsed())
      window.HerdrRightSidebar.setCollapsed(false);
    void window.HerdrOpenWorkspaceSearchPanel(state.ws, { forceOpen: true });
    return true;
  }
  openSearchPalette();
  return true;
}
function showShortcutPrefixOverlay() {
  shortcutPrefixUntil = Date.now() + 5000;
  const overlay = el("shortcutPrefixOverlay");
  if (overlay) overlay.hidden = false;
  clearTimeout(shortcutPrefixTimer);
  shortcutPrefixTimer = setTimeout(hideShortcutPrefixOverlay, 5000);
}
function hideShortcutPrefixOverlay() {
  shortcutPrefixUntil = 0;
  clearTimeout(shortcutPrefixTimer);
  shortcutPrefixTimer = null;
  const overlay = el("shortcutPrefixOverlay");
  if (overlay) overlay.hidden = true;
}
// Shortcut-hint toast: names the action just triggered and the prefix
// chord that reaches it, so the prefix language is learned by use.
// One element for the app lifetime: showShortcutHintToast() only swaps
// text and re-arms one timer. Nothing is created or removed per action.
let shortcutHintToastNode = null;
let shortcutHintToastTimer = null;
// Child node references kept at creation so showing the toast only swaps
// textContent on three known nodes; no DOM queries at action time.
let shortcutHintToastLabelNode = null;
let shortcutHintToastKeysNode = null;
let shortcutHintToastPrefixNode = null;
let shortcutHintToastKeyNode = null;
function shortcutHintToastsEnabled() {
  try {
    return !options || options.shortcutHintToasts !== false;
  } catch (_) {
    return true;
  }
}
function ensureShortcutHintToastNode() {
  if (shortcutHintToastNode && shortcutHintToastNode.isConnected !== false)
    return shortcutHintToastNode;
  const host = document.body;
  if (!host) return null;
  const toast = document.createElement("div");
  toast.className = "shortcut-hint-toast";
  toast.setAttribute("role", "status");
  // aria-live off: the toast is a transient echo of an action the user just
  // performed, not new information a screen reader must announce.
  toast.setAttribute("aria-live", "off");
  const label = document.createElement("span");
  label.className = "shortcut-hint-toast-label";
  const keys = document.createElement("span");
  keys.className = "shortcut-hint-toast-keys";
  const prefix = document.createElement("kbd");
  prefix.className = "shortcut-hint-toast-prefix";
  const arrow = document.createElement("span");
  arrow.className = "shortcut-hint-toast-arrow";
  arrow.textContent = "then";
  const key = document.createElement("kbd");
  key.className = "shortcut-hint-toast-key";
  keys.appendChild(prefix);
  keys.appendChild(arrow);
  keys.appendChild(key);
  toast.appendChild(label);
  toast.appendChild(keys);
  host.appendChild(toast);
  shortcutHintToastNode = toast;
  shortcutHintToastLabelNode = label;
  shortcutHintToastKeysNode = keys;
  shortcutHintToastPrefixNode = prefix;
  shortcutHintToastKeyNode = key;
  return toast;
}
function showShortcutHintToast(scope, action) {
  if (!shortcutHintToastsEnabled()) return;
  let label;
  let key;
  let prefix;
  try {
    label = action;
    key = shortcutMapFor(scope)[action];
    // The git UI shares the one global prefix option; normalize it the
    // same way its own helper does, without reaching into its closure.
    prefix = normalizeShortcutPrefix(
      options && options.globalShortcutPrefix,
      DEFAULT_GLOBAL_SHORTCUT_PREFIX,
    );
  } catch (_) {
    return;
  }
  if (!key || !prefix) return;
  const group = shortcutEditorGroups.find((entry) => entry.scope === scope);
  const item = group && group.items.find(([id]) => id === action);
  if (item) label = item[1];
  const toast = ensureShortcutHintToastNode();
  if (!toast) return;
  shortcutHintToastLabelNode.textContent = label;
  shortcutHintToastPrefixNode.textContent = prefix;
  shortcutHintToastKeyNode.textContent = shortcutDisplay(key);
  // Restart the CSS entrance transition only when the toast was hidden;
  // repeated triggers just extend the dwell, no class churn.
  const wasHidden = toast.classList.contains("shortcut-hint-toast-hidden");
  if (wasHidden) toast.classList.remove("shortcut-hint-toast-hidden");
  clearTimeout(shortcutHintToastTimer);
  shortcutHintToastTimer = setTimeout(() => {
    shortcutHintToastTimer = null;
    if (shortcutHintToastNode)
      shortcutHintToastNode.classList.add("shortcut-hint-toast-hidden");
  }, 2600);
}
function hideShortcutHintToast() {
  if (shortcutHintToastTimer) {
    clearTimeout(shortcutHintToastTimer);
    shortcutHintToastTimer = null;
  }
  if (shortcutHintToastNode)
    shortcutHintToastNode.classList.add("shortcut-hint-toast-hidden");
}
function runPrefixedShortcut(e) {
  const actions = {
    search: () => {
      openSearchPalette();
      return true;
    },
    help: () => {
      showShortcutsModal();
      return true;
    },
    settings: () => {
      showSettingsModal();
      return true;
    },
    sidebar: () => {
      sidebarToggle && sidebarToggle.click();
      return true;
    },
    rightSidebar: () => {
      rightSidebarToggle && rightSidebarToggle.click();
      return true;
    },
    newWorkspace: () => {
      // Same contract as the location bar's Open workspace button and
      // the dashboard card: the folder picker decides what opens.
      window.HerdrLocationBar.openPathPicker();
      return true;
    },
    newPanel: () => {
      // ALWAYS the workspace picker (locked change 5): the same popover
      // the bar's + opens, anchored to the + button itself. With no
      // workspace the panel cannot exist yet: the open flow takes the
      // press. Harnesses that load no picker module (and an open that
      // finds no rows) fall back to the direct mint.
      if (!state.ws) {
        window.HerdrLocationBar.openPathPicker();
        return true;
      }
      const picker = window.HerdrPaneWorkspacePicker;
      if (picker && typeof picker.openPicker === "function") {
        const panes = window.HerdrWorkspacePanes;
        const leaf = panes && typeof panes.focusedLeaf === "function" ? panes.focusedLeaf() : null;
        const bar = typeof document !== "undefined" && document.getElementById ? document.getElementById("locationBar") : null;
        const anchor = bar && bar.querySelector ? bar.querySelector(".pane-new-picker") : null;
        const paneId = leaf && leaf.paneId ? encodeURIComponent(leaf.paneId) : "";
        if (picker.openPicker(anchor, paneId, "new-tab")) return true;
      }
      newTab();
      return true;
    },
    openWorktrees: () => {
      // Same picker contract as open-workspace: every entry hands the
      // user the folder selector.
      window.HerdrLocationBar.openPathPicker();
      return true;
    },
    createWorktree: () => {
      const w = selectedWorkspace();
      window.HerdrLocationBar.openDiscoveryCreateForRepo(selectedWorkspaceRepoPath(), w ? workspaceBranch(w) : "");
      return true;
    },
    closePanel: () => {
      return closeCurrentPanelShortcut(true);
    },
    closeWorkspace: () => {
      if (state.ws) closeWorkspace(state.ws);
      return true;
    },
    removeWorktree: () => {
      return removeCurrentWorktreeShortcut();
    },
    removeWorktreeAlt: () => {
      return removeCurrentWorktreeShortcut();
    },
    nextAgent: () => {
      return selectRelativeAgent(1);
    },
    prevAgent: () => {
      return selectRelativeAgent(-1);
    },
    nextWorkspace: () => {
      return selectRelativeWorkspace(1);
    },
    prevWorkspace: () => {
      return selectRelativeWorkspace(-1);
    },
    nextPanel: () => {
      return selectRelativePanel(1);
    },
    prevPanel: () => {
      return selectRelativePanel(-1);
    },
    focusTerminal: () => {
      focusTerminal(true);
      return true;
    },
    focusNext: () => {
      return focusRelativeControl(1);
    },
    focusPrev: () => {
      return focusRelativeControl(-1);
    },
    closePane: () => {
      closeActivePane();
      return true;
    },
    sessions: () => {
      showSessionManager();
      return true;
    },
    terminalTail: () => {
      // Tail = jump to latest output and resume follow, the same as the
      // strip's Follow button; focus lands on the terminal afterwards.
      scrollTerminalToBottom(true);
      return true;
    },
    lensToggle: () => {
      if (!window.HerdrLens || !window.HerdrLens.toggle) return false;
      window.HerdrLens.toggle();
      return true;
    },
    // Cycle the four rail views; a collapsed or foreign column reopens on
    // files first. Openers live in render.js (loads before this file) and
    // as globals for the search.js host, which loads first.
    rightRail: () => {
      const modes = ["files", "git", "search", "notes"];
      const openers = {
        files: () => openWorkspaceFileBrowser(state.ws, { forceOpen: true }),
        git: () => openWorkspaceGitUi(state.ws, { forceOpen: true }),
        search: () => window.HerdrOpenWorkspaceSearchPanel(state.ws, { forceOpen: true }),
        notes: () => window.HerdrOpenWorkspaceNotesPanel(state.ws, { forceOpen: true }),
      };
      const collapsed = !!(window.HerdrRightSidebar && window.HerdrRightSidebar.collapsed
        && window.HerdrRightSidebar.collapsed());
      const current = collapsed ? "" : currentWorkspaceShellMode();
      const index = modes.indexOf(current);
      const next = modes[index >= 0 ? (index + 1) % modes.length : 0];
      void openers[next]();
      return true;
    },
    markdownView: () => {
      // Cycle the active editor tab's markdown view the same way the
      // bar eye does: preview -> source -> edit -> preview.
      const button = document.querySelector(".location-bar .pane-bar-controls .pane-md-button");
      if (button) { button.click(); return true; }
      return false;
    },
    notesNew: () => {
      // The panel lazy-loads on first use; the open path mounts it when
      // the column is collapsed, so createNote has a panel to render into.
      if (!window.HerdrNotesPanel || !window.HerdrNotesPanel.createNote) return false;
      if (!window.HerdrNotesPanel.isOpen()) {
        void window.HerdrOpenWorkspaceNotesPanel(state.ws, { forceOpen: true })
          .then(() => window.HerdrNotesPanel.createNote());
        return true;
      }
      void window.HerdrNotesPanel.createNote();
      return true;
    },
    notesBack: () => {
      if (!window.HerdrNotesPanel || !window.HerdrNotesPanel.isOpen()) return false;
      const back = document.getElementById("notesBack");
      if (back) { back.click(); return true; }
      return false;
    },
  };
  const key = shortcutKey(e);
  const entry = Object.entries(options.webuiShortcuts || {}).find(([, value]) => value === key);
  if (entry && actions[entry[0]]) {
    const ran = actions[entry[0]]();
    if (ran) showShortcutHintToast("webuiShortcuts", entry[0]);
    return ran;
  }
  if (entry) return false;
  // Registry fallback: bindings with Ctrl/Cmd/Alt modifiers parse and
  // match through the unified engine; bare keys stay on the legacy
  // code-name compare above.
  const registry = window.HerdrKeybindRegistry;
  if (registry) {
    for (const pair of Object.entries(options.webuiShortcuts || {})) {
      const parsed = registry.parseKeybinding(pair[1]);
      if (!parsed || (!parsed.control && !parsed.meta && !parsed.mod && !parsed.alt)) continue;
      if (registry.matchBinding(parsed, e) && actions[pair[0]]) {
        const ran = actions[pair[0]]();
        if (ran) showShortcutHintToast("webuiShortcuts", pair[0]);
        return ran;
      }
    }
  }
  return false;
}
function consumeShortcutEvent(e) {
  e.preventDefault();
  e.stopPropagation();
  if (e.stopImmediatePropagation) e.stopImmediatePropagation();
  return true;
}
function handleGlobalShortcut(e) {
  if (e.defaultPrevented || options.globalShortcutsEnabled === false) return false;
  // The onboarding tour owns the keyboard while active: its own keys move
  // steps and everything else waits until it closes.
  if (window.HerdrOnboardingTour && window.HerdrOnboardingTour.isActive()) return false;
  const appFindShortcut = isAppFindShortcut(e);
  if (appFindShortcut) {
    if (editorShortcutTarget(e.target)) return false;
    if (terminalShortcutTarget(e.target) && e.ctrlKey && !e.metaKey) return false;
    if (searchPaletteOpen()) {
      focusSearchPaletteInput();
      return consumeShortcutEvent(e);
    }
  }
  if (modalOpen()) {
    hideShortcutPrefixOverlay();
    return false;
  }
  const prefixActive = shortcutPrefixUntil > Date.now();
  if (appFindShortcut) {
    if (openFocusedFileBrowserFind(e.target)) return consumeShortcutEvent(e);
    openAppFindFallback();
    return consumeShortcutEvent(e);
  }
  if (isSearchShortcut(e)) {
    if (editableShortcutTarget(e.target) && !terminalShortcutTarget(e.target))
      return false;
    openSearchPalette();
    return consumeShortcutEvent(e);
  }
  if (prefixActive) {
    // Passthrough wins over a stale armed overlay: focus moved to the
    // terminal after arming, so this Ctrl+B belongs to the shell. Drop
    // the overlay silently and let the key reach the PTY instead of
    // consuming it as a toggle-off.
    if (
      options.terminalPrefixPassthrough &&
      terminalShortcutTarget(e.target) &&
      isShortcutPrefix(e)
    ) {
      hideShortcutPrefixOverlay();
      return false;
    }
    hideShortcutPrefixOverlay();
    if (e.key === "Escape") return consumeShortcutEvent(e);
    // The MRU switcher owns Tab while open: each press advances, keyup
    // commits, Escape here cancels before the chord dispatcher runs.
    if (window.HerdrTabSwitcher && window.HerdrTabSwitcher.handleKey(e)) {
      return consumeShortcutEvent(e);
    }
    // Git chord keys answer first while its drawer is on screen. The git
    // bundle's own window listener registered after this one never sees
    // the prefix (consumeShortcutEvent above stopped it), so its chord
    // keys arrive here by delegation; the entry point gates on its own
    // visibility and returns true only when a git action matched.
    if (window.HerdrGitUi && window.HerdrGitUi.handleChordActionKey
      && window.HerdrGitUi.handleChordActionKey(e))
      return consumeShortcutEvent(e);
    runPrefixedShortcut(e);
    return consumeShortcutEvent(e);
  }
  if (!isShortcutPrefix(e)) return false;
  // Terminal prefix passthrough: with the setting on and the terminal
  // surface focused, the prefix chord belongs to the shell (readline
  // Ctrl+B, tmux prefix): no interception, no overlay. Chords still
  // arm when focus sits elsewhere.
  if (options.terminalPrefixPassthrough && terminalShortcutTarget(e.target))
    return false;
  if (editableShortcutTarget(e.target) && !terminalShortcutTarget(e.target))
    return false;
  showShortcutPrefixOverlay();
  return consumeShortcutEvent(e);
}
