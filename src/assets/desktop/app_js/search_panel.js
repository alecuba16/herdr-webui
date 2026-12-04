// Embedded search sidebar view (Phase 4). Hosts the workspace search in
// the right sidebar column as the third rail view (Files/Git/Search),
// next to the modal palette. The modal palette (search.js) keeps the
// keyboard-first flow; this panel is the always-visible column view.
// Markup reuses the palette section renderers (renderActionSection,
// renderTargetSection, renderWorkspacePathSection,
// renderWorkspaceContentSection) so both surfaces stay identical.
(function () {
  // Own state: the panel keeps its query while the column is collapsed
  // and re-runs its search on reopen, mirroring the palette contract.
  let panelState = null;

  function freshState() {
    const helper = window.HerdrWorkspaceSearch;
    const opts = helper ? helper.settings() : {};
    return {
      query: "",
      timer: null,
      requestSeq: 0,
      pathKind: "file",
      // Per-query search mode toggles (aA / .*) shared by path and content
      // search. They start from the saved settings and flip live without
      // rewriting them.
      matchCase: opts.matchCase === true,
      regex: opts.regex === true,
      pathEntries: [],
      pathGitStatus: null,
      pathOffset: 0,
      pathDone: true,
      pathLoading: false,
      pathError: "",
      // True while no workspace is selected: the panel is workspace-scoped
      // with no search root, so renderPanel shows the notice.
      noWorkspace: false,
      // Marks this state as the sidebar panel's while it borrows the palette
      // section renderers: activeWorkspaceLabel reads it to show the
      // workspace scope instead of the palette's default-folder root.
      panelScope: true,
      recent: [],
      recentLoaded: false,
      // The palette row renderer ranks rows through results/selectedIndex;
      // the panel keeps them local so palette selection is never touched.
      selectedIndex: 0,
      results: [],
      content: helper ? helper.createContentState() : { query: "", files: [], expanded: {}, loading: false, error: "", done: true, offset: 0, total_files: 0, total_matches: 0 },
      // jcode transcript hits (sessions search): newest-session-first
      // literal matches over user/assistant text. Kept separate from
      // the workspace sections because it searches the session store,
      // not the selected workspace, so it runs even with no cwd.
      sessions: { hits: [], loading: false, error: "", done: true, query: "" },
      sectionsExpanded: { actions: true, recent: true, workspaces: true, files: true, content: true, sessions: true },
    };
  }

  function ensureState() {
    if (!panelState) panelState = freshState();
    return panelState;
  }

  function panelNode() {
    let panel = document.getElementById("searchPanel");
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "searchPanel";
      panel.className = "search-panel";
    }
    return panel;
  }

  function isOpen() {
    const panel = document.getElementById("searchPanel");
    return !!(panel && panel.parentNode);
  }

  // The search root: only the selected workspace folder. Unlike the
  // action-triggered palette (which searches the default folder, see
  // search.js), this panel is scoped to the current workspace, so no
  // workspace selected means no file or content search at all.
  function panelSearchWorkspace() {
    if (typeof currentSearchWorkspace === "function") return currentSearchWorkspace();
    return null;
  }

  function renderPanel() {
    const panel = document.getElementById("searchPanel");
    if (!panel) return;
    const helper = window.HerdrWorkspaceSearch;
    const state = ensureState();
    const query = state.query || "";
    const opts = helper ? helper.settings() : { searchWorkspacesEnabled: true, searchFilesEnabled: true, searchFoldersEnabled: true, searchContentEnabled: true, searchSectionOrder: ["workspaces", "files", "content"] };
    const order = opts.searchSectionOrder || ["workspaces", "files", "content"];
    const renderOrder = order.slice();
    if (renderOrder.indexOf("sessions") === -1) renderOrder.push("sessions");
    // The palette section renderers read the search.js `let searchPaletteState`
    // binding. That binding shadows any window property, so swapping
    // window.searchPaletteState does nothing for them. Swap the binding value
    // itself instead: search.js owns resolveSearchPaletteState(), which the
    // panel points at its own state for the duration of the render.
    const paletteBackup = window.resolveSearchPaletteState ? window.resolveSearchPaletteState(state) : null;
    try {
      const cb = { panel: "HerdrSearchPanel.panel", choose: "HerdrSearchPanel.chooseSearchResult", tree: "HerdrSearchPanel.tree", content: "HerdrSearchPanel.content", idPrefix: "searchPanelContent" };
      const actionsOnly = typeof actionsOnlyQuery === "function" && actionsOnlyQuery(query);
      const actions = typeof searchActionCandidates === "function" ? searchActionCandidates(query) : [];
      const targets = actionsOnly ? [] : (typeof searchCandidates === "function" ? searchCandidates(query) : []);
      state.results = typeof buildSearchSelectionRows === "function"
        ? buildSearchSelectionRows(actions, targets, actionsOnly ? [] : order, opts)
        : [];
      if (state.selectedIndex >= state.results.length)
        state.selectedIndex = Math.max(0, state.results.length - 1);
      const sections = {
        actions: typeof renderActionSection === "function" ? renderActionSection(actions, { actionsOnly }, cb) : "",
        sessions: actionsOnly ? "" : renderSessionsSection(),
        workspaces: actionsOnly || opts.searchWorkspacesEnabled === false || !query.trim() ? "" : (typeof renderTargetSection === "function" ? renderTargetSection(targets, cb) : ""),
        files: actionsOnly || !(typeof pathSearchAvailable === "function" && pathSearchAvailable(opts)) ? "" : (typeof renderWorkspacePathSection === "function" ? renderWorkspacePathSection(opts, cb) : ""),
        content: actionsOnly || opts.searchContentEnabled === false ? "" : (typeof renderWorkspaceContentSection === "function" ? renderWorkspaceContentSection(cb) : ""),
      };
      const recent = actionsOnly || typeof recentWorkspaceCandidates !== "function" ? [] : recentWorkspaceCandidates(state.recent);
      // Workspace-scoped panel with no workspace selected: files and
      // content sections show why nothing is searched instead of an
      // empty list that reads as zero matches.
      const noRoot = !actionsOnly && state.noWorkspace && query.trim() ? `<div class="search-empty search-panel-no-root">No workspace selected. Open a workspace to search its files, folders, and contents here.</div>` : "";
      // innerHTML replaces the head with the input node; capture focus and
      // caret before the swap and restore after so typing keeps the caret.
      const active = document.activeElement && document.activeElement.id === "searchPanelInput" ? document.activeElement : null;
      const caret = active && typeof active.selectionStart === "number" ? active.selectionStart : 0;
      const caretEnd = active && typeof active.selectionEnd === "number" ? active.selectionEnd : caret;
      const caseToggle = `<button type="button" class="mini search-mode-toggle${state.matchCase ? " active" : ""}" id="searchPanelCaseToggle" title="Match case (Alt+C)" aria-label="Match case" aria-pressed="${state.matchCase ? "true" : "false"}" onclick="HerdrSearchPanel.panel.setSearchMode('matchCase')">Aa</button>`;
      const regexToggle = `<button type="button" class="mini search-mode-toggle${state.regex ? " active" : ""}" id="searchPanelRegexToggle" title="Regular expression (Alt+R)" aria-label="Regular expression" aria-pressed="${state.regex ? "true" : "false"}" onclick="HerdrSearchPanel.panel.setSearchMode('regex')">.*</button>`;
      panel.innerHTML = `<div class="search-panel-head"><span class="search-icon" aria-hidden="true">⌕</span><input id="searchPanelInput" class="search-panel-input" placeholder="Search workspaces, files, folders, or file contents..."${inputAttrs("search")} aria-label="Search workspaces, files, folders, or file contents" />${caseToggle}${regexToggle}<button class="mini settings-close" id="searchPanelClear" title="Clear" aria-label="Clear search"><span aria-hidden="true">✕</span></button></div><div class="search-panel-results" id="searchPanelResults" role="listbox" aria-label="Search results">${sections.actions}${actionsOnly ? "" : (typeof renderRecentSection === "function" ? renderRecentSection(recent, cb) : "")}${noRoot}${renderOrder.map((key) => sections[key] || "").join("")}</div><div class="search-help" aria-hidden="true">Enter opens selection · ↑/↓ moves · Alt+↑/↓ more context · Alt+F files · Alt+D folders · Alt+C match case · Alt+R regex · Esc clears, then closes</div>`;
      const input = panel.querySelector("#searchPanelInput");
      const clear = panel.querySelector("#searchPanelClear");
      if (input) {
        input.value = state.query;
        if (!input.__herdrWired) {
          input.__herdrWired = true;
          input.addEventListener("input", () => {
            const s = ensureState();
            s.query = input.value;
            if (s.timer) clearTimeout(s.timer);
            s.timer = setTimeout(() => runSearch(false), 180);
            renderPanel();
          });
          input.addEventListener("keydown", (e) => {
            panelKeydown(e);
          });
        }
        if (active) {
          input.focus();
          if (typeof input.setSelectionRange === "function") input.setSelectionRange(caret, caretEnd);
        }
      }
      if (clear) {
        clear.onclick = () => {
          const s = ensureState();
          const keepOpen = !!s.query;
          s.query = "";
          s.pathEntries = [];
          s.pathDone = true;
          s.pathLoading = false;
          s.pathError = "";
          s.pathGitStatus = null;
          s.pathOffset = 0;
          if (window.HerdrWorkspaceSearch) window.HerdrWorkspaceSearch.resetContentState(s.content, "");
          renderPanel();
          if (keepOpen) {
            const next = document.getElementById("searchPanelInput");
            if (next) next.focus();
          }
        };
      }
    } finally {
      if (window.resolveSearchPaletteState) window.resolveSearchPaletteState(paletteBackup);
    }
    if (window.HerdrRightSidebar) window.HerdrRightSidebar.afterDrawerRender();
  }

  // Selection movement mirrors moveSearchSelection in search.js but stays
  // local: this state is the panel's, never the palette's.
  function movePanelSelection(delta) {
    const state = ensureState();
    const selectable = state.results.filter((row) => !(row && row.type === "recent" && row.isOpen));
    if (!selectable.length) return;
    const current = state.results[state.selectedIndex];
    let position = current && !(current.type === "recent" && current.isOpen) ? selectable.indexOf(current) : -1;
    if (position === -1) position = delta > 0 ? -1 : 0;
    const next = selectable[(position + delta + selectable.length) % selectable.length];
    state.selectedIndex = state.results.indexOf(next);
    renderPanel();
    scrollSelectedIntoView();
  }

  // The highlighted row after a render; scrollSelectedIntoView uses it.
  function selectedRowNode() {
    const results = document.getElementById("searchPanelResults");
    if (!results) return null;
    return results.querySelector(".search-result.active");
  }

  function scrollSelectedIntoView() {
    const node = selectedRowNode();
    if (node && typeof node.scrollIntoView === "function")
      node.scrollIntoView({ block: "nearest" });
  }

  function expandSelectedContent(direction) {
    const state = ensureState();
    const result = state.results[state.selectedIndex];
    if (!result || result.type !== "content" || !result.file || !result.match) return false;
    PanelContent.expandSnippet(result.file.path, result.match.id, direction);
    return true;
  }

  // Same key contract as the palette (search.js searchPaletteKeydown):
  // arrows move, Enter opens, Alt+Arrow expands snippet context, Alt+C/R
  // flip match modes, Alt+F/D switch path kind, Esc clears then closes.
  function panelKeydown(e) {
    const s = ensureState();
    if (e.key === "Escape") {
      e.preventDefault();
      if (s.query) {
        const input = document.getElementById("searchPanelInput");
        if (input) input.value = "";
        s.query = "";
        runSearch(false).then(renderPanel);
      } else if (window.HerdrRightSidebar) {
        window.HerdrRightSidebar.setCollapsed(true);
      }
    } else if (e.altKey && e.key === "ArrowUp") {
      if (expandSelectedContent("up")) e.preventDefault();
    } else if (e.altKey && e.key === "ArrowDown") {
      if (expandSelectedContent("down")) e.preventDefault();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      movePanelSelection(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      movePanelSelection(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      Panel.chooseSearchResult();
    } else if (e.altKey && e.key && e.key.toLowerCase() === "c") {
      e.preventDefault();
      Panel.setSearchMode("matchCase");
    } else if (e.altKey && e.key && e.key.toLowerCase() === "r") {
      e.preventDefault();
      Panel.setSearchMode("regex");
    } else if (e.altKey && e.key && e.key.toLowerCase() === "f") {
      e.preventDefault();
      Panel.setPathKind("file");
    } else if (e.altKey && e.key && e.key.toLowerCase() === "d") {
      e.preventDefault();
      Panel.setPathKind("dir");
    }
  }

  async function runSearch(append = false) {
    const helper = window.HerdrWorkspaceSearch;
    if (!helper || !isOpen()) return;
    const state = ensureState();
    const seq = ++state.requestSeq;
    const query = String(state.query || "").trim();
    const workspace = panelSearchWorkspace();
    const cwd = helper.workspaceCwd(workspace);
    const opts = helper.settings();
    if (!query || !cwd || (typeof actionsOnlyQuery === "function" && actionsOnlyQuery(query))) {
      state.pathEntries = [];
      state.pathGitStatus = null;
      state.pathDone = true;
      state.pathLoading = false;
      state.pathError = "";
      // No selected workspace means the panel has no search root: say so
      // instead of leaving an empty list that looks like zero matches.
      state.noWorkspace = !cwd;
      helper.resetContentState(state.content, "");
      renderPanel();
      return;
    }
    state.noWorkspace = false;
    const tasks = [];
    if (typeof pathSearchAvailable === "function" && pathSearchAvailable(opts)) tasks.push(runPathSearch(seq, query, cwd, append && state.pathLoading === false));
    if (opts.searchContentEnabled !== false) tasks.push(runContentSearch(seq, query, cwd, append && state.content.loading === false));
    // Session transcript search is global: it runs even with no cwd,
    // unlike the workspace sections above.
    tasks.push(runSessionsSearch(seq, query));
    // The tasks set their loading flags synchronously before the first await,
    // so painting here shows the inline searching row while results stream.
    renderPanel();
    await Promise.allSettled(tasks);
    if (seq === state.requestSeq) renderPanel();
  }

  async function runPathSearch(seq, query, cwd, append) {
    const helper = window.HerdrWorkspaceSearch;
    const state = ensureState();
    const offset = append ? state.pathOffset : 0;
    state.pathLoading = true;
    state.pathError = "";
    try {
      const data = await helper.searchPaths({ cwd, query, kind: state.pathKind, offset, matchCase: state.matchCase, regex: state.regex });
      if (seq !== state.requestSeq) return;
      const entries = data.entries || [];
      state.pathEntries = append ? state.pathEntries.concat(entries) : entries;
      state.pathGitStatus = data.git_status || null;
      state.pathOffset = offset + entries.length;
      // Offset-only pagination: every page re-walks and re-ranks the
      // same match set, so truncated=false is the natural end. A page with
      // zero entries cannot advance the offset, so it disarms instead of
      // replaying the same empty page forever.
      state.pathDone = !data.truncated || entries.length === 0;
    } catch (error) {
      if (seq !== state.requestSeq) return;
      state.pathError = error.message || String(error);
      state.pathDone = true;
    } finally {
      if (seq === state.requestSeq) state.pathLoading = false;
    }
  }

  async function runContentSearch(seq, query, cwd, append) {
    const helper = window.HerdrWorkspaceSearch;
    const state = ensureState();
    const opts = helper.settings();
    state.content.query = query;
    if (query.length < opts.contentMinChars) {
      helper.resetContentState(state.content, query);
      state.content.error = query ? `Type at least ${opts.contentMinChars} characters to search contents.` : "";
      return;
    }
    const offset = append ? state.content.offset : 0;
    state.content.loading = true;
    state.content.error = "";
    try {
      const data = await helper.searchContent({ cwd, query, offset, contextLines: state.content.contextLines, matchCase: state.matchCase, regex: state.regex });
      if (seq !== state.requestSeq) return;
      helper.applyContentResults(state.content, data, append);
    } catch (error) {
      if (seq !== state.requestSeq) return;
      state.content.error = error.message || String(error);
      state.content.done = true;
    } finally {
      if (seq === state.requestSeq) state.content.loading = false;
    }
  }

  // jcode transcript search (orca ai-vault search port): literal
  // substring over ~/.jcode/sessions user/assistant text, backend GET
  // /api/jcode/search. Runs regardless of workspace selection: the
  // session store is global, not cwd-scoped. Same seq discipline as
  // the path/content tasks so a fast query never paints stale hits.
  async function runSessionsSearch(seq, query) {
    const state = ensureState();
    if (state.sectionsExpanded.sessions === false || query.length < 3) {
      state.sessions.hits = [];
      state.sessions.loading = false;
      state.sessions.error = "";
      state.sessions.done = true;
      state.sessions.query = query;
      return;
    }
    state.sessions.loading = true;
    state.sessions.error = "";
    state.sessions.query = query;
    try {
      const data = await api(`/api/jcode/search?q=${encodeURIComponent(query)}&limit=20`);
      if (seq !== state.requestSeq) return;
      state.sessions.hits = (data && data.hits) || [];
      state.sessions.done = true;
    } catch (error) {
      if (seq !== state.requestSeq) return;
      state.sessions.error = (error && error.message) || String(error);
      state.sessions.done = true;
    } finally {
      if (seq === state.requestSeq) state.sessions.loading = false;
    }
  }

  // The panel's sessions section markup. Reuses the palette section
  // classes (search-section/-head/-result) so styling stays shared;
  // the row itself is session-specific: title, role chip, snippet.
  function renderSessionsSection() {
    const state = ensureState();
    const s = state.sessions;
    const query = String(state.query || "").trim();
    if (query.length < 3) return "";
    if (s.loading && !s.hits.length)
      return `<div class="search-section search-sessions-section"><div class="search-section-head"><strong>Agent sessions</strong></div><div class="search-empty">Searching session transcripts…</div></div>`;
    if (s.error)
      return `<div class="search-section search-sessions-section"><div class="search-section-head"><strong>Agent sessions</strong></div><div class="search-empty search-error">${escapeHtml(s.error)}</div></div>`;
    const rows = s.hits
      .map(
        (hit, i) =>
          `<div class="search-result" role="option" data-session-hit="${i}" data-session-id="${escapeAttr(hit.session_id)}" onclick="HerdrSearchPanel.panel.chooseSessionHit(${i})"><span class="search-result-label">${escapeHtml(hit.title || hit.session_id)} <span class="search-session-role">${escapeHtml(hit.role || "")}</span></span><span class="search-session-snippet">${escapeHtml(hit.snippet || "")}</span></div>`
      )
      .join("");
    const empty = !s.hits.length ? `<div class="search-empty">No session transcript matches.</div>` : "";
    return `<div class="search-section search-sessions-section"><div class="search-section-head"><strong>Agent sessions</strong></div>${rows}${empty}</div>`;
  }

  // Activating a session hit: find the pane whose agents row carries
  // the same agent_session (the lens gate shape: resolvable object
  // with session_id), focus it, and open the chat lens on it. No pane
  // matches (session closed, rotated, or from another machine) and
  // nothing happens beyond a toast, mirroring how the lens refuses
  // unresolvable sessions instead of guessing.
  // The bundle-scope app `state` binding carries the agents rows (the
  // same one lens.js reads); the panel-state parameter would shadow it,
  // so read the binding before the local declaration.
  function chooseSessionHit(index, agentsRows) {
    const state = ensureState();
    const hit = state.sessions.hits[index];
    if (!hit) return;
    const agents = agentsRows || [];
    const row = agents.find(
      (a) => a && a.agent_session && a.agent_session.session_id === hit.session_id
    );
    if (row && window.HerdrPaneFocus && typeof window.HerdrPaneFocus.activatePane === "function") {
      window.HerdrPaneFocus.activatePane(row.pane_id);
    }
    close();
  }

  async function loadRecent() {
    const state = ensureState();
    if (!window.HerdrActionRegistry || !window.HerdrActionRegistry.loadRecent) return;
    const recent = await window.HerdrActionRegistry.loadRecent();
    state.recent = recent;
    state.recentLoaded = true;
  }

  async function open(workspaceId, options) {
    const openOptions = options || {};
    if (typeof rememberWorkspaceShellMode === "function") rememberWorkspaceShellMode("search", workspaceId);
    if (window.HerdrGitUi) window.HerdrGitUi.hide();
    if (window.HerdrFileBrowser) window.HerdrFileBrowser.hide();
    if (!openOptions.forceOpen && window.HerdrRightSidebar && window.HerdrRightSidebar.collapsed()) {
      window.HerdrRightSidebar.setCollapsed(false);
    }
    const panel = panelNode();
    if (window.HerdrRightSidebar) {
      const ensurePanel = () => panel;
      await window.HerdrRightSidebar.openView("search", workspaceId, ensurePanel);
    }
    const state = ensureState();
    renderPanel();
    await loadRecent();
    renderPanel();
    await runSearch(false);
    const input = document.getElementById("searchPanelInput");
    if (input) {
      input.focus();
      if (typeof input.select === "function") input.select();
    }
    if (typeof render === "function") render();
  }

  function close() {
    const panel = document.getElementById("searchPanel");
    if (panel) panel.remove();
    if (window.HerdrRightSidebar) window.HerdrRightSidebar.afterDrawerRender();
  }

  // The palette section callbacks (HerdrSearchPaletteTree.select,
  // HerdrSearchPaletteContent.*) are palette-scoped: they read
  // searchPaletteState. The panel re-exports its own callbacks with the
  // same behavior against panelState.
  const PanelTree = {
    select(encodedPath) {
      const path = decodeURIComponent(encodedPath);
      const state = ensureState();
      const entry = (state.pathEntries || []).find((item) => item.path === path);
      openWorkspaceSearchPath(path, entry && entry.kind === "dir" ? "dir" : state.pathKind, panelSearchWorkspace());
    },
  };

  const PanelContent = {
    toggleFile(encodedPath) {
      const path = decodeURIComponent(encodedPath);
      const state = ensureState();
      state.content.expanded[path] = !state.content.expanded[path];
      renderPanel();
    },
    openFile(encodedPath) {
      openWorkspaceSearchPath(decodeURIComponent(encodedPath), "file", panelSearchWorkspace());
    },
    openMatch(encodedPath, encodedMatchId) {
      const path = decodeURIComponent(encodedPath);
      const state = ensureState();
      const file = (state.content.files || []).find((item) => item.path === path);
      const match = window.HerdrContentSearch && window.HerdrContentSearch.findMatch(file, decodeURIComponent(encodedMatchId));
      openWorkspaceSearchContent(file, match, panelSearchWorkspace());
    },
    loadMore() {
      runSearch(true);
    },
    async loadFile(encodedPath) {
      const helper = window.HerdrWorkspaceSearch;
      const state = ensureState();
      const workspace = panelSearchWorkspace();
      const path = decodeURIComponent(encodedPath || "");
      const query = String(state.query || "").trim();
      const cwd = helper && helper.workspaceCwd(workspace);
      if (!helper || !path || !query || !cwd || !helper.searchContentFile) return;
      const seq = ++state.requestSeq;
      try {
        const data = await helper.searchContentFile({ cwd, file: path, query, contextLines: state.content.contextLines, matchesPerFile: 500, matchCase: state.matchCase, regex: state.regex });
        if (seq !== state.requestSeq || !data.file) return;
        const index = state.content.files.findIndex((file) => file.path === path);
        if (index >= 0) state.content.files[index] = data.file;
        state.content.expanded[path] = true;
        renderPanel();
      } catch (error) {
        if (seq !== state.requestSeq) return;
        state.content.error = error.message || String(error);
        renderPanel();
      }
    },
    expandSnippet(_path, _match, _direction) {
      // Same contract as HerdrSearchPaletteContent.expandSnippet, applied to
      // panel state: grow the context window, keep the file expanded, and
      // rerun the content page for the current query.
      const helper = window.HerdrWorkspaceSearch;
      const state = ensureState();
      const opts = helper ? helper.settings() : { contextLines: 2 };
      const current = Number(state.content.contextLines ?? opts.contextLines ?? 2);
      state.content.contextLines = window.HerdrLineContext && window.HerdrLineContext.nextContextSize
        ? window.HerdrLineContext.nextContextSize(current, { min: 3, max: 20 })
        : Math.min(20, current < 3 ? 3 : current * 2);
      const path = decodeURIComponent(_path || "");
      if (path) state.content.expanded[path] = true;
      const workspace = panelSearchWorkspace();
      const cwd = helper ? helper.workspaceCwd(workspace) : null;
      if (!helper || !cwd) return;
      const seq = ++state.requestSeq;
      runContentSearch(seq, state.query, cwd, false).then(() => {
        if (seq === state.requestSeq && state.content.files) {
          // Keep the expanded file open across the fresh page so the
          // snippet growth is visible, mirroring the palette's
          // preserveExpanded contract.
          if (path) state.content.expanded[path] = true;
          renderPanel();
        }
      });
    },
  };

  const Panel = {
    chooseSessionHit: (index) => chooseSessionHit(index, (typeof state !== "undefined" && state && state.agents) || []),
    chooseSearchResult(index) {
      const state = ensureState();
      const result = state.results[index == null ? state.selectedIndex : index];
      if (!result || (result.type === "recent" && result.isOpen)) return;
      close();
      if (result.type === "path") {
        openWorkspaceSearchPath(result.path, result.kind, panelSearchWorkspace());
      } else if (result.type === "content") {
        openWorkspaceSearchContent(result.file, result.match, panelSearchWorkspace());
      } else if (result.type === "action") {
        runSearchAction(result.action);
      } else if (result.type === "recent") {
        openRecentWorkspace(result.path, result.label);
      } else {
        go(result.ws, result.tab, result.pane);
      }
    },
    async clearRecent(event) {
      if (event) event.stopPropagation();
      try {
        await api("/api/recent-workspaces/clear", { method: "POST" });
      } catch (_) {}
      const state = ensureState();
      state.recent = [];
      if (window.HerdrActionRegistry && window.HerdrActionRegistry.invalidateRecent) window.HerdrActionRegistry.invalidateRecent();
      renderPanel();
    },
    async removeRecent(event, path) {
      if (event) {
        event.preventDefault();
        event.stopPropagation();
      }
      if (!path) return;
      try {
        await api("/api/recent-workspaces/remove", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ path }),
        });
      } catch (error) {
        alert(error.message || String(error));
        return;
      }
      const state = ensureState();
      state.recent = (state.recent || []).filter((item) => (item && item.path) !== path);
      if (window.HerdrActionRegistry && window.HerdrActionRegistry.invalidateRecent) window.HerdrActionRegistry.invalidateRecent();
      renderPanel();
    },
    toggleSection(section) {
      const state = ensureState();
      if (!["actions", "recent", "workspaces", "files", "content"].includes(section)) return;
      state.sectionsExpanded[section] = state.sectionsExpanded[section] === false;
      renderPanel();
    },
    setPathKind(kind) {
      const opts = window.HerdrWorkspaceSearch ? window.HerdrWorkspaceSearch.settings() : {};
      if (kind === "dir" && opts.searchFoldersEnabled === false) return;
      if (kind !== "dir" && opts.searchFilesEnabled === false) return;
      const state = ensureState();
      state.pathKind = kind === "dir" ? "dir" : "file";
      state.pathEntries = [];
      state.pathOffset = 0;
      state.pathDone = true;
      renderPanel();
      runSearch(false);
    },
    // Flip the per-query match mode (aA) or regex (.*). The saved settings
    // stay untouched; both search kinds rerun with the new mode.
    setSearchMode(mode) {
      if (mode !== "matchCase" && mode !== "regex") return;
      const state = ensureState();
      state[mode] = !state[mode];
      state.pathEntries = [];
      state.pathOffset = 0;
      state.pathDone = true;
      renderPanel();
      runSearch(false);
    },
    loadMorePaths() {
      const state = ensureState();
      // Ignore repeat clicks while a page is in flight or the ranked
      // list is exhausted, or two appends can duplicate rows.
      if (state.pathLoading || state.pathDone) return;
      const helper = window.HerdrWorkspaceSearch;
      const cwd = helper.workspaceCwd(panelSearchWorkspace());
      // Append in the same request epoch: bumping requestSeq here would
      // invalidate the page the main runSearch() is still waiting on.
      runPathSearch(state.requestSeq, state.query, cwd, true).then(renderPanel);
    },
  };

  window.HerdrSearchPanel = {
    open,
    close,
    isOpen,
    // The git drawer's HEAD-moved cascade asks which folder the open
    // panel would search right now; runSearch re-derives the scope
    // itself, so this only steers the refresh decision. Empty when the
    // panel is closed or the scope resolves to nothing.
    scopeCwd() {
      if (!isOpen()) return "";
      const helper = window.HerdrWorkspaceSearch;
      const workspace = panelSearchWorkspace();
      return helper ? helper.workspaceCwd(workspace) : (workspace && workspace.cwd) || "";
    },
    render: renderPanel,
    search: runSearch,
    tree: PanelTree,
    content: PanelContent,
    panel: Panel,
  };
})();
