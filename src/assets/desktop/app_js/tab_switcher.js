// Tab MRU switcher overlay (orca port, recent-tab-switching.ts +
// RecentTabSwitcher.tsx + RecentTabSwitcherOverlay.tsx reduced to
// vanilla DOM). Model from the focused leaf's recentTabIds, active-first
// guard, prefix+Tab opens and advances, commit on Tab keyup, cancel on
// Escape or window blur. Vanilla JS, no dependencies.

(function () {
  let open = false;
  let items = [];
  let index = 0;

  const OVERLAY_ID = "tabSwitcherOverlay";

  // Editor and git tabs derive their label the same way the strip does;
  // terminal rows carry one. Dirty comes from the tab record the strip
  // render already mirrors (setEditorTabRecord).
  function itemLabel(panes, tabId) {
    if (panes.isEditorTab(tabId)) return panes.editorTabLabel(tabId.slice("editor:".length));
    if (panes.isGitTab(tabId)) return panes.gitTabLabel(panes.gitTabViewKey(tabId));
    return terminalLabel(panes, tabId);
  }

  // Terminal labels resolve through the pane module's row lookup; a
  // missing row (offline boot, stub harness) falls back to the id.
  function terminalLabel(panes, tabId) {
    if (typeof panes.paneTerminalRowLabel === "function") return panes.paneTerminalRowLabel(tabId) || tabId;
    return tabId;
  }

  // Port of orca's orderByMru: MRU newest-first from recentTabIds (the
  // list stores newest last), then any tabs MRU never saw, then the
  // active tab forced to the top so the first press quick-toggles to
  // the previous tab even with stale MRU data.
  function orderItems(leaf, panes) {
    const active = leaf.active || null;
    const tabs = leaf.tabs || [];
    const recent = panes.sanitizeRecentTabIds(leaf.recentTabIds || [], tabs);
    const byId = new Map(tabs.map((id) => [id, id]));
    const ordered = [];
    const seen = new Set();
    for (let i = recent.length - 1; i >= 0; i--) {
      const id = byId.get(recent[i]);
      if (!id || seen.has(id)) continue;
      ordered.push(id);
      seen.add(id);
    }
    for (const id of tabs) {
      if (seen.has(id)) continue;
      ordered.push(id);
      seen.add(id);
    }
    if (active && seen.has(active)) {
      const at = ordered.indexOf(active);
      if (at > 0) ordered.splice(at, 1), ordered.unshift(active);
    }
    return ordered.map((tabId) => {
      const label = itemLabel(panes, tabId);
      const record = (leaf.tabRecords || {})[tabId] || {};
      const kind = panes.isEditorTab(tabId) ? "editor" : panes.isGitTab(tabId) ? "git" : "terminal";
      return { tabId, label, kind, dirty: !!record.dirty };
    });
  }

  function overlayElement() {
    return typeof document !== "undefined" && document.getElementById
      ? document.getElementById(OVERLAY_ID)
      : null;
  }

  function render() {
    const overlay = overlayElement();
    if (!overlay) return;
    overlay.innerHTML = items.map((item, at) => `<div class="tab-switcher-row${at === index ? " selected" : ""}" role="option" aria-selected="${at === index ? "true" : "false"}" data-tab-id="${escapeAttr(item.tabId)}"><span class="tab-switcher-kind tab-switcher-kind-${escapeAttr(item.kind)}" aria-hidden="true"></span><span class="tab-switcher-label">${escapeHtml(item.label)}</span>${item.dirty ? '<span class="tab-switcher-dirty" title="Modified" aria-hidden="true">●</span>' : ""}</div>`).join("");
    const selected = overlay.querySelector(".selected");
    if (selected && typeof selected.scrollIntoView === "function") selected.scrollIntoView({ block: "nearest" });
  }

  function ensureOverlay() {
    if (overlayElement() || typeof document === "undefined" || !document.body) return;
    const overlay = document.createElement("div");
    overlay.id = OVERLAY_ID;
    overlay.className = "tab-switcher-overlay";
    overlay.setAttribute("role", "listbox");
    overlay.setAttribute("aria-label", "Recent tabs");
    overlay.addEventListener("mousedown", (event) => {
      const row = event.target && event.target.closest ? event.target.closest(".tab-switcher-row") : null;
      // Mouse pick commits like the keyboard path: one activation,
      // overlay gone.
      if (row && row.dataset && row.dataset.tabId) {
        commit(row.dataset.tabId);
      }
    });
    document.body.appendChild(overlay);
  }

  // Build the model from the focused leaf; null means nothing to show
  // (one visible tab or no pane module yet), mirroring orca's null when
  // the group holds one or fewer visible tabs.
  function buildModel(panes) {
    if (!panes || typeof panes.focusedLeaf !== "function") return null;
    const leaf = panes.focusedLeaf();
    if (!leaf || !leaf.tabs || leaf.tabs.length <= 1) return null;
    return orderItems(leaf, panes);
  }

  // prefix+Tab entry: open or advance. Direction stays forward-only
  // (orca's sequential mode and reverse chord are cut).
  function openOrAdvance(panes) {
    if (!open) {
      const model = buildModel(panes);
      if (!model) return false;
      items = model;
      index = Math.min(1, items.length - 1);
      open = true;
      ensureOverlay();
      render();
      window.addEventListener("keyup", keyupCommit);
      window.addEventListener("blur", cancel);
      return true;
    }
    index = (index + 1) % items.length;
    render();
    return true;
  }

  function keyupCommit(event) {
    if (event.key !== "Tab") return;
    commit();
  }

  function commit(forcedTabId) {
    const tabId = forcedTabId || (items[index] && items[index].tabId);
    teardown();
    if (tabId && typeof window.HerdrWorkspacePanes !== "undefined" && window.HerdrWorkspacePanes.activatePaneTab) {
      window.HerdrWorkspacePanes.activatePaneTab(tabId);
    }
  }

  function cancel() {
    teardown();
  }

  function teardown() {
    open = false;
    items = [];
    index = 0;
    window.removeEventListener("keyup", keyupCommit);
    window.removeEventListener("blur", cancel);
    const overlay = overlayElement();
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
  }

  // Escape cancels; the shortcuts dispatcher calls this from the prefix
  // branch before running the chord so an armed overlay never strands.
  function handleKey(event) {
    if (event.key === "Tab") {
      // First press opens (the pane module answers null when there is
      // nothing to switch), later presses advance.
      return openOrAdvance(window.HerdrWorkspacePanes);
    }
    if (!open) return false;
    if (event.key === "Escape") {
      cancel();
      return true;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      index = event.key === "ArrowDown" ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
      render();
      return true;
    }
    return false;
  }

  window.HerdrTabSwitcher = {
    openOrAdvance: (panes) => openOrAdvance(panes || window.HerdrWorkspacePanes),
    handleKey,
    isOpen: () => open,
    buildModel,
    teardownForTests: teardown,
  };
})();