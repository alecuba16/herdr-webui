function workspaceCloseName(id) {
  const w = state.workspaces.find((x) => x.workspace_id === id);
  if (!w) return id;
  const branch = workspaceBranch(w);
  return `${w.label}${branch ? " - " + branch : ""}`;
}
function workspaceBranch(w) {
  const wt = worktreeForWorkspace(w);
  return (
    (wt && (wt.branch || (wt.is_detached ? "detached" : ""))) ||
    state.workspaceBranches[w.workspace_id] ||
    ""
  );
}
function panelCloseName(id) {
  const t = state.allTabs.concat(state.tabs).find((x) => x.tab_id === id);
  if (!t) return id;
  return `${workspaceCloseName(t.workspace_id)} - ${tabTitle(t)}`;
}
function workspaceDragStart(e, id) {
  state.dragWorkspace = id;
  e.currentTarget.classList.add("workspace-drag");
  try {
    e.dataTransfer.setData("text/plain", id);
    e.dataTransfer.effectAllowed = "move";
  } catch (_) {}
}

// The drag-attribute chunk every sidebar card carries (render.js
// interpolates it). Cards stay draggable in every sort mode: the D3
// speed path (card onto a pane strip opens a terminal from that
// workspace there) must not require enabling sidebar drag-sort. The
// sidebar-internal reorder handlers gate themselves on the sort mode
// (workspaceDragOver), so non-drag modes only gain the strip drop.
function workspaceDragAttrs(id) {
  const esc = escapeAttr(id);
  return (
    ' draggable="true"' +
    ` ondragstart="workspaceDragStart(event,'${esc}')"` +
    ` ondragover="workspaceDragOver(event,'${esc}')"` +
    ' ondragleave="workspaceDragLeave(event)"' +
    ` ondrop="workspaceDrop(event,'${esc}')"` +
    ' ondragend="workspaceDragEnd(event)"'
  );
}
function workspaceDragOver(e, id) {
  if (
    options.workspaceSort !== "drag" ||
    !state.dragWorkspace ||
    state.dragWorkspace === id
  )
    return;
  e.preventDefault();
  e.currentTarget.classList.add("workspace-drop");
}
function workspaceDragLeave(e) {
  e.currentTarget.classList.remove("workspace-drop");
}
function workspaceDragEnd(e) {
  e.currentTarget.classList.remove("workspace-drag");
  document
    .querySelectorAll(".workspace-drop")
    .forEach((x) => x.classList.remove("workspace-drop"));
  state.dragWorkspace = null;
  // A cancel (Esc, drop outside any target) can end the drag while the
  // card still hovers a pane strip: its hint would outlive the drag.
  // Guarded: standalone worktrees harnesses load this file without
  // workspace_panes.js.
  if (typeof clearPaneWorkspaceDropHint === "function") clearPaneWorkspaceDropHint();
}
async function workspaceDrop(e, targetId) {
  e.preventDefault();
  e.currentTarget.classList.remove("workspace-drop");
  // D3: only drag-sort mode accepts the sidebar-internal reorder. In the
  // other sort modes a real browser never fires drop here (workspaceDragOver
  // skips preventDefault), but the vm realm calls handlers directly, so the
  // gate lives on the mutator too. Non-drag drags still land on pane strips.
  // The drag consumes either way: leaving it armed would let a stray
  // dragover re-trigger drop semantics after the drop already happened.
  const dragWasLive = !!state.dragWorkspace;
  const source = state.dragWorkspace;
  state.dragWorkspace = null;
  if (options.workspaceSort !== "drag" || !dragWasLive) return;
  if (!source || source === targetId) return;
  const ids = orderedWorkspaceIds().filter((id) => id !== source);
  const index = Math.max(0, ids.indexOf(targetId));
  ids.splice(index, 0, source);
  state.workspaceOrder = ids;
  render();
  await api("/api/workspace-order", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ order: ids }),
  });
}
function orderedWorkspaceIds() {
  // Sidebar order must match what the user sees: options.workspaceSort ===
  // "drag" renders by the persisted state.workspaceOrder (see
  // workspaceOrderIndex in render.js), and the selected workspace floats
  // to front, so the DOM is not a stable source. Derive the sequence from
  // the persisted order and append unseen workspaces in state order.
  const seen = new Set(state.workspaceOrder);
  return [
    ...state.workspaceOrder,
    ...state.workspaces
      .map((w) => w.workspace_id)
      .filter((id) => id && !seen.has(id)),
  ];
}
function openWorktreeCreateModal(id) {
  const w = state.workspaces.find((x) => x.workspace_id === id);
  if (!w || isLinkedWorktree(w)) return;
  state.createWorktreeWorkspace = id;
  const sourcePath = workspacePath(w);
  state.createWorktreeOriginalSource = sourcePath;
  state.createWorktreeSource = null;
  state.createWorktreeDefaultPath = "";
  // Fresh modal open: a stale retry memory from an older attempt must
  // not survive into this one.
  state.lastWorktreeCreateInput = null;
  el("worktreeCreateSource").value = sourcePath;
  el("worktreeBranch").value = "";
  el("worktreeBase").value = "";
  el("worktreeLabel").value = "";
  el("worktreePath").value = "";
  el("worktreePullBase").checked = false;
  el("worktreeCreateError").textContent = "";
  setCreateWorktreeLoading(false);
  if (window.HerdrModalFocus) window.HerdrModalFocus.rememberModalOpener("worktreeCreateModal");
  el("worktreeCreateModal").style.display = "grid";
  setTimeout(() => {
    el("worktreeBranch").focus();
  }, 0);
}
function closeWorktreeCreateModal() {
  const m = el("worktreeCreateModal");
  if (m) m.style.display = "none";
  if (window.HerdrModalDrag) window.HerdrModalDrag.resetByBackdrop(m);
  if (window.HerdrModalFocus) window.HerdrModalFocus.restoreModalOpener("worktreeCreateModal");
  clearTimeout(state.createWorktreeAutodiscoverTimer);
  state.createWorktreeWorkspace = null;
  state.createWorktreeOriginalSource = "";
  state.createWorktreeSource = null;
  state.createWorktreeDefaultPath = "";
  setCreateWorktreeLoading(false);
}
function setCreateWorktreeLoading(show, message = "Discovering worktrees...") {
  const loading = el("worktreeCreateLoading");
  if (loading) {
    loading.textContent = message;
    loading.classList.toggle("show", !!show);
  }
}
// Server-pushed checkout progress (worktree_create_checkout_progress
// frames). The create flow keeps "Creating worktree..." in the modal; this
// replaces that line with the live percent instead of a static string.
function applyWorktreeCheckoutProgress(msg) {
  const percent = Number(msg && msg.percent);
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) return;
  const modal = el("worktreeCreateModal");
  if (!modal || modal.style.display !== "grid") return;
  const message = msg.done
    ? "Updating files: done."
    : `Updating files: ${percent}%`;
  setCreateWorktreeLoading(true, message);
}
// Native backend progress events (worktree.create.progress). The builtin
// create cannot stream git's stderr meter without a checkout worker, so
// the stages are coarser: null percent means checkout started, 100 means
// done, and a done frame closes the loading row the response will replace.
function applyWorktreeCreateProgress(data) {
  if (!data || typeof data !== "object") return;
  const modal = el("worktreeCreateModal");
  if (!modal || modal.style.display !== "grid") return;
  const percent = data.percent === null ? null : Number(data.percent);
  if (data.done || percent === 100) {
    setCreateWorktreeLoading(true, "Updating files: done.");
    return;
  }
  if (data.stage === "checkout") {
    const message =
      percent === null || !Number.isFinite(percent)
        ? "Checking out worktree..."
        : `Updating files: ${percent}%`;
    setCreateWorktreeLoading(true, message);
  }
}
function setWorktreeLoading(show, message = "Discovering worktrees...") {
  const loading = el("worktreeLoading");
  if (loading) {
    loading.textContent = message;
    loading.classList.toggle("show", !!show);
  }
}
function setOpenWorktreeOperation(type = "", index = null, message = "Working...") {
  state.openWorktreeOperation = type;
  state.openWorktreeOperationIndex = Number.isInteger(index) ? index : null;
  setWorktreeLoading(!!type, message);
  renderWorktreeOpenList();
}
function closeWorktreeOpenModal() {
  clearTimeout(state.openWorktreeAutodiscoverTimer);
  state.openWorktreeSuggestionLocked = false;
  setWorktreeLoading(false);
  const m = el("worktreeOpenModal");
  if (m) m.style.display = "none";
  if (window.HerdrModalDrag) window.HerdrModalDrag.resetByBackdrop(m);
  if (window.HerdrModalFocus) window.HerdrModalFocus.restoreModalOpener("worktreeOpenModal");
}
function resetWorktreeOpenModal(path = explorationDefaultDirectoryOption()) {
  path = worktreeOpenInitialPath(path);
  state.openWorktreeSelected = null;
  state.openWorktreeSuggestionLocked = false;
  state.openWorktreeSource = null;
  state.openWorktreeDiscoveryError = "";
  state.openWorktreeRows = [];
  state.openWorktreeAllRows = [];
  state.openWorktreeBranches = [];
  state.openWorktreeIncludeRemoteBranches = false;
  state.openWorktreeBranchSourceKey = "";
  state.openWorktreeDefaultPath = "";
  state.openWorktreeBaseBranchName = "";
  state.openWorktreeBaseSuggestion = "";
  el("worktreeDiscoverPath").value = path || "";
  el("worktreeWorkspaceLabel").value = "";
  state.workspaceCreateSuggestedLabel = "";
  el("worktreeNewBranch").value = "";
  el("worktreeNewBase").value = "";
  el("worktreeNewLabel").value = "";
  el("worktreeNewPath").value = "";
  el("worktreeNewPullBase").checked = false;
  syncWorktreeBranchOptions([]);
  renderWorktreeOpenList();
  el("worktreeOpenError").textContent = "";
  syncSmartWorkspaceLabel();
}
function openWorktreeOpenModal(path, discoverNow = false) {
  resetWorktreeOpenModal(path);
  if (window.HerdrModalFocus) window.HerdrModalFocus.rememberModalOpener("worktreeOpenModal");
  el("worktreeOpenModal").style.display = "grid";
  if (discoverNow && el("worktreeDiscoverPath").value.trim()) discoverWorktrees();
  setTimeout(() => {
    el("worktreeDiscoverPath").focus();
  }, 0);
}
function openWorktreesForWorkspace(workspace, keyToken) {
  const fallbackPath = workspacePath(workspace) || explorationDefaultDirectoryOption();
  window.HerdrLocationBar.openDiscoveryForFolder(fallbackPath);
}
function openWorktreesForRepo(keyToken, fallbackPath = "") {
  const key = decodeURIComponent(keyToken),
    allRows = state.worktrees.filter((w) => worktreeRowGroupKey(w) === key),
    rows = allRows.filter((w) => w.is_linked_worktree);
  const source = allRows[0] || rows[0] || {};
  state.openWorktreeSelected = null;
  state.openWorktreeDiscoveryError = "";
  state.openWorktreeSource = {
    workspace_id: source.source_workspace_id || null,
    cwd: source.source_cwd || null,
    repo_name: source.source_repo_name || "",
    repo_root: source.source_repo_root || "",
    default_worktree_directory: source.default_worktree_directory || "",
  };
  state.openWorktreeAllRows = sortWorktreesByRecent(allRows.map((w) =>
    Object.assign({}, w, {
      path: textValue(w.path),
      label: textValue(w.label),
      branch: textValue(w.branch),
      source_cwd: textValue(w.source_cwd),
      source_repo_root: textValue(w.source_repo_root),
    }),
  ));
  state.openWorktreeRows = sortWorktreesByRecent(rows.map((w) =>
    Object.assign({}, w, {
      path: textValue(w.path),
      label: textValue(w.label),
      branch: textValue(w.branch),
      source_cwd: textValue(w.source_cwd),
      source_repo_root: textValue(w.source_repo_root),
    }),
  ));
  el("worktreeNewBranch").value = "";
  el("worktreeNewBase").value = "";
  el("worktreeNewLabel").value = "";
  el("worktreeNewPath").value = "";
  el("worktreeNewPullBase").checked = false;
  state.openWorktreeDefaultPath = "";
  state.openWorktreeBaseBranchName = "";
  state.openWorktreeBaseSuggestion = "";
  state.openWorktreeIncludeRemoteBranches = false;
  state.openWorktreeBranchSourceKey = "";
  syncWorktreeBranchOptions([]);
  el("worktreeOpenError").textContent = "";
  el("worktreeDiscoverPath").value = worktreeOpenInitialPath(
    source.source_cwd || source.source_repo_root || fallbackPath,
  );
  syncSmartWorkspaceLabel();
  renderWorktreeOpenList();
  if (window.HerdrModalFocus) window.HerdrModalFocus.rememberModalOpener("worktreeOpenModal");
  el("worktreeOpenModal").style.display = "grid";
  if (el("worktreeDiscoverPath").value.trim()) discoverWorktrees();
  else loadWorktreeBranchOptions();
}
function validOpenWorktreeRows() {
  return (state.openWorktreeRows || state.worktrees || [])
    .map((w) =>
      Object.assign({}, w, {
        path: textValue(w.path),
        label: textValue(w.label),
        branch: textValue(w.branch),
        source_cwd: textValue(w.source_cwd),
      }),
    )
    .filter(
      (w) => w.is_linked_worktree && (w.source_workspace_id || w.source_cwd),
    );
}
function syncWorktreePathOptions(rows) {
  const seen = new Set(),
    items = [];
  for (const w of rows || []) {
    if (!w.path || seen.has(w.path)) continue;
    seen.add(w.path);
    items.push(
      `<option value="${escapeAttr(w.path)}">${escapeAttr(worktreeOpenRowTitle(w))}</option>`,
    );
  }
  renderPathOptions("worktreePathOptions", items);
}
function renderPathOptions(optionsId, items) {
  const optionsEl = el(optionsId);
  if (!optionsEl) return;
  optionsEl.innerHTML = items.join("");
}
function clearCreateWorktreeSuggestions() {
  renderPathOptions("worktreeCreatePathOptions", []);
}
async function discoverCreateWorktreeSource() {
  clearTimeout(state.createWorktreeAutodiscoverTimer);
  setCreateWorktreeLoading(true);
  const path = el("worktreeCreateSource").value.trim();
  el("worktreeCreateError").textContent = "";
  try {
    let url = "/api/worktrees";
    if (path) url += "?cwd=" + encodeURIComponent(path);
    const r = await api(url);
    const source = (r.result || {}).source || {};
    const sourceCwd = textValue(source.source_checkout_path) || path || null;
    state.createWorktreeSource = {
      workspace_id: source.source_workspace_id || null,
      cwd: sourceCwd,
      repo_name: textValue(source.repo_name),
      repo_root: textValue(source.repo_root),
      default_worktree_directory: textValue(source.default_worktree_directory),
    };
    syncCreateWorktreeCheckoutPath();
  } catch (ex) {
    state.createWorktreeSource = null;
    el("worktreeCreateError").textContent = ex.message || String(ex);
  } finally {
    setCreateWorktreeLoading(false);
  }
}
function scheduleCreateWorktreeAutodiscover() {
  clearTimeout(state.createWorktreeAutodiscoverTimer);
  const seconds = Number(options.worktreeAutoDiscoverSeconds) || 0;
  const value = el("worktreeCreateSource").value.trim();
  setCreateWorktreeLoading(false);
  if (!value) return;
  setCreateWorktreeLoading(true);
  state.createWorktreeAutodiscoverTimer = setTimeout(
    () => {
      if (
        el("worktreeCreateModal").style.display === "grid" &&
        el("worktreeCreateSource").value.trim() === value
      )
        discoverCreateWorktreeSource();
      else setCreateWorktreeLoading(false);
    },
    Math.max(0, seconds) * 1000,
  );
}
function syncCreateWorktreeCheckoutPath() {
  const input = el("worktreePath");
  if (!input) return;
  const source = state.createWorktreeSource || {},
    branch = el("worktreeBranch").value.trim(),
    root = worktreeRootForSource(source),
    repo = source.repo_name;
  if (!root || !repo || !branch) {
    const prev = state.createWorktreeDefaultPath || "";
    if (input.value.trim() === prev) input.value = "";
    state.createWorktreeDefaultPath = "";
    return;
  }
  const next = joinPath(root, repo, branchPathSlug(branch));
  if (!input.value.trim() || input.value.trim() === state.createWorktreeDefaultPath)
    input.value = next;
  state.createWorktreeDefaultPath = next;
}
function syncWorktreeBranchOptions(branches) {
  const optionsEl = el("worktreeBranchOptions");
  if (!optionsEl) return;
  const items = (branches || [])
    .map((branch) => `<option value="${escapeAttr(branch)}"></option>`)
    .join("");
  const fetchOption = state.openWorktreeIncludeRemoteBranches
    ? ""
    : `<option value="Fetch remote branches…"></option>`;
  optionsEl.innerHTML = items + fetchOption;
  syncWorktreeBaseDefault();
}
function worktreeSourceKey(source) {
  return source
    ? source.cwd || source.repo_root || source.workspace_id || ""
    : "";
}
function worktreeSourceHasGitRepo(source) {
  return !!(source && source.cwd && (source.repo_root || source.repo_name));
}
async function loadWorktreeBranchOptions(fetchRemotes = false) {
  const source = state.openWorktreeSource;
  if (!worktreeSourceHasGitRepo(source)) {
    state.openWorktreeBranches = [];
    syncWorktreeBranchOptions([]);
    state.openWorktreeBranchSourceKey = "";
    return;
  }
  const key = `${worktreeSourceKey(source)}|remote:${!!state.openWorktreeIncludeRemoteBranches}`;
  if (!fetchRemotes && state.openWorktreeBranchSourceKey === key) return;
  state.openWorktreeBranchSourceKey = key;
  try {
    let url = "/api/git-branches?cwd=" + encodeURIComponent(source.cwd);
    if (state.openWorktreeIncludeRemoteBranches) url += "&remote=true";
    if (fetchRemotes) url += "&fetch=true";
    const r = await api(url);
    state.openWorktreeBranches = r.branches || [];
    syncWorktreeBranchOptions(state.openWorktreeBranches);
  } catch (_) {
    state.openWorktreeBranches = [];
    state.openWorktreeBranchSourceKey = "";
    syncWorktreeBranchOptions([]);
  }
}

async function fetchWorktreeRemoteBranches() {
  state.openWorktreeIncludeRemoteBranches = true;
  state.openWorktreeBranchSourceKey = "";
  await loadWorktreeBranchOptions(true);
}

function isRemoteWorktreeBranch(branch) {
  const text = String(branch || "").trim();
  return text.startsWith("origin/") || text.startsWith("upstream/");
}

function localWorktreeBranchName(branch) {
  const text = String(branch || "").trim();
  if (text.startsWith("origin/")) return text.slice("origin/".length);
  if (text.startsWith("upstream/")) return text.slice("upstream/".length);
  return text;
}
function joinPath(...parts) {
  // Shared helper (HerdrAppHelpers): kept as a local name because the
  // module's pre-existing call sites read like plain path math.
  return HerdrAppHelpers.joinPath(...parts);
}
function worktreeRootForSource(source) {
  // Desktop reads the shell options object for the user's configured
  // default; the resolution order itself is shared.
  return HerdrAppHelpers.worktreeRootForSource(source, worktreeDefaultDirectoryOption());
}
function worktreeDefaultDirectoryOption() {
  return String(options.worktreeDefaultDirectory || "").trim();
}
function usefulDirectoryDefault(value) {
  const path = String(value || "").trim();
  return path && path !== "/" ? path : "";
}
function explorationDefaultDirectoryOption() {
  return usefulDirectoryDefault(defaultFolderPath()) || usefulDirectoryDefault(options.explorationDefaultDirectory) || "~";
}
function worktreeOpenInitialPath(path) {
  return usefulDirectoryDefault(path) || explorationDefaultDirectoryOption();
}
function defaultWorktreeCheckoutPath() {
  const source = state.openWorktreeSource || {},
    branch = el("worktreeNewBranch").value.trim(),
    root = worktreeRootForSource(source),
    repo = source.repo_name;
  if (!root || !repo || !branch) return "";
  return joinPath(root, repo, branchPathSlug(branch));
}
function syncWorktreeCheckoutPath() {
  const input = el("worktreeNewPath");
  if (!input) return;
  const next = defaultWorktreeCheckoutPath();
  const previous = state.openWorktreeDefaultPath || "";
  if (!next) {
    if (input.value.trim() === previous) input.value = "";
    state.openWorktreeDefaultPath = "";
    return;
  }
  if (!input.value.trim() || input.value.trim() === previous)
    input.value = next;
  state.openWorktreeDefaultPath = next;
}
function checkedOutWorktreeForBranch(branch) {
  return checkedOutWorktreeForBranchHelper(branch, [
    state.openWorktreeAllRows || state.openWorktreeRows || [],
    state.worktrees || [],
  ]);
}
function resolveWorktreeSource(input) {
  return resolveWorktreeSourceHelper(input);
}
async function submitWorktreeCreate(input) {
  const errEl = input.errEl,
    submitEl = input.submitEl,
    closeFn = input.closeFn,
    source = input.source,
    branch = String(input.branch || "").trim(),
    base = String(input.base || "").trim(),
    label = String(input.label || "").trim(),
    path = String(input.path || "").trim(),
    pullBase = !!input.pullBase;
  errEl.textContent = "";
  // Retry memory: the plain params of the last attempt, minus the
  // DOM-bound bits (errEl/submitEl/closeFn), so retry can re-run the
  // exact create after a failure without re-reading the modal.
  state.lastWorktreeCreateInput = { source, branch, base, label, path, pullBase };
  const error = validateWorktreeCreateHelper({
    branch,
    generateWorktreeNames: options.generateWorktreeNames,
    worktreeLists: [
      state.openWorktreeAllRows || state.openWorktreeRows || [],
      state.worktrees || [],
    ],
  });
  if (error) {
    errEl.textContent = error;
    return;
  }
  submitEl.disabled = true;
  setCreateWorktreeLoading(true, "Creating worktree...");
  showBlocking("Creating worktree...");
  try {
    const r = await api("/api/worktrees", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        buildWorktreeCreateBody({ source, branch, base, label, path, pullBase }),
      ),
    });
    closeFn();
    navigateWorktreeResult(r);
  } catch (ex) {
    const message = ex.message || String(ex);
    hideBlocking();
    if (HerdrAppHelpers.isSessionClosedError && HerdrAppHelpers.isSessionClosedError(ex)) {
      if (
        (await HerdrAppHelpers.confirmSessionClosedQuestion(ex, askQuestion)) &&
        typeof launchBackend === "function" &&
        (await launchBackend())
      ) {
        showBlocking("Creating worktree...");
        await submitWorktreeCreate(Object.assign({}, input, { pullBase }));
        return;
      }
      errEl.textContent = message;
      return;
    }
    if (pullBase && await confirmContinueWithoutPull(message)) {
      showBlocking("Creating worktree...");
      await submitWorktreeCreate(Object.assign({}, input, { pullBase: false }));
      return;
    }
    errEl.textContent = message;
  } finally {
    submitEl.disabled = false;
    setCreateWorktreeLoading(false);
    hideBlocking();
  }
}
// Cancel from the create modal: dismiss, drop the checkout progress
// row, and keep the last input for retry (COPY-MAP C3 cancel). The
// one-create-per-checkout server guard stays authoritative; this only
// clears the client-side waiting state.
function cancelWorktreeCreate() {
  setCreateWorktreeLoading(false);
  closeWorktreeCreateModal();
}

// Retry after a failure: re-run the last create with the same params
// (COPY-MAP C3 retry). The modal must still be open; a closed modal
// means the user moved on and the memory dies with it.
function retryWorktreeCreate() {
  const last = state.lastWorktreeCreateInput;
  const modal = el("worktreeCreateModal");
  if (!last || !modal || modal.style.display !== "grid") return;
  const errEl = el("worktreeCreateError");
  errEl.textContent = "";
  submitWorktreeCreate({
    errEl,
    submitEl: el("worktreeCreateSubmit"),
    closeFn: closeWorktreeCreateModal,
    source: last.source,
    branch: last.branch,
    base: last.base,
    label: last.label,
    path: last.path,
    pullBase: !!last.pullBase,
  });
}

function pullFastForwardFailed(message) {
  return HerdrAppHelpers.pullFastForwardFailed(message);
}
async function confirmContinueWithoutPull(message) {
  // Shared message contract (HerdrAppHelpers.confirmWorktreePullBaseQuestion);
  // the modal asks through the shell's question card.
  return HerdrAppHelpers.confirmWorktreePullBaseQuestion(message, askQuestion) || false;
}
// Navigation answer of a worktree create: the workspace plus the tab and
// root pane the server reports back, so the new view lands focused.
function navigateWorktreeResult(r) {
  const result = r.result || {};
  go(
    result.workspace.workspace_id,
    result.tab && result.tab.tab_id,
    result.root_pane && result.root_pane.pane_id,
  );
}
function defaultBaseBranch() {
  const branches = state.openWorktreeBranches || [];
  if (branches.includes("main")) return "main";
  if (branches.includes("master")) return "master";
  if (branches.includes("origin/main")) return "origin/main";
  return branches[0] || "";
}
// Same never-overwrite rule as the mobile screen (mobile/worktrees.js
// syncWorktreeCheckoutPath): fill the open-modal base field only when it
// is empty or still holds our previous suggestion.
function syncWorktreeBaseDefault() {
  const input = el("worktreeNewBase");
  if (!input) return;
  const next = defaultBaseBranch();
  const current = input.value.trim();
  const previous = String(state.openWorktreeBaseSuggestion || "").trim();
  if (next && (!current || current === previous)) {
    input.value = next;
    state.openWorktreeBaseSuggestion = next;
    return;
  }
  if (!next && current && current === previous) {
    input.value = "";
    state.openWorktreeBaseSuggestion = "";
  }
}
function syncBranchNameFromBase() {
  const base = el("worktreeNewBase").value.trim(),
    branchInput = el("worktreeNewBranch");
  if (base === "Fetch remote branches…") {
    el("worktreeNewBase").value = "";
    fetchWorktreeRemoteBranches();
    return;
  }
  if (!base) return;
  if (base === defaultBaseBranch()) {
    if (branchInput.value.trim() === state.openWorktreeBaseBranchName)
      branchInput.value = "";
    state.openWorktreeBaseBranchName = "";
    syncWorktreeCheckoutPath();
    return;
  }
  if (
    branchInput.value.trim() &&
    branchInput.value.trim() !== state.openWorktreeBaseBranchName
  )
    return;
  const branch = localWorktreeBranchName(base);
  branchInput.value = branch;
  state.openWorktreeBaseBranchName = branch;
  syncWorktreeCheckoutPath();
}
// Create-modal twin of syncBranchNameFromBase: same never-overwrite rule,
// its own suggestion state so the two forms never clear each other's
// drafts. The create modal has no branch list, so the default-base check
// is the main/master convention instead of defaultBaseBranch().
function syncCreateWorktreeBranchFromBase() {
  const base = el("worktreeBase").value.trim(),
    branchInput = el("worktreeBranch");
  if (!base) return;
  const baseBranchName = localWorktreeBranchName(base);
  if (baseBranchName === "main" || baseBranchName === "master") {
    if (branchInput.value.trim() === state.createWorktreeBranchFromBase)
      branchInput.value = "";
    state.createWorktreeBranchFromBase = "";
    syncCreateWorktreeCheckoutPath();
    return;
  }
  if (
    branchInput.value.trim() &&
    branchInput.value.trim() !== state.createWorktreeBranchFromBase
  )
    return;
  branchInput.value = baseBranchName;
  state.createWorktreeBranchFromBase = baseBranchName;
  syncCreateWorktreeCheckoutPath();
}
function scheduleWorktreeAutodiscover() {
  clearTimeout(state.openWorktreeAutodiscoverTimer);
  const seconds = Number(options.worktreeAutoDiscoverSeconds) || 0;
  const value = el("worktreeDiscoverPath").value.trim();
  setWorktreeLoading(false);
  if (!value) return;
  setWorktreeLoading(true);
  state.openWorktreeAutodiscoverTimer = setTimeout(
    () => {
      if (
        el("worktreeOpenModal").style.display === "grid" &&
        el("worktreeDiscoverPath").value.trim() === value
      )
        discoverWorktrees(true);
      else setWorktreeLoading(false);
    },
    Math.max(0, seconds) * 1000,
  );
}
function updateWorktreeNewVisibility() {
  const section = el("worktreeNewSection"),
    workspaceSection = el("worktreeWorkspaceSection"),
    hint = el("worktreeWorkspaceHint"),
    hasPath = !!el("worktreeDiscoverPath").value.trim();
  if (section)
    section.style.display = state.openWorktreeSource ? "block" : "none";
  if (workspaceSection)
    workspaceSection.style.display = hasPath ? "block" : "none";
  if (hint) {
    hint.textContent = state.openWorktreeSource
      ? "Opens this Git repo folder directly and ignores linked worktrees."
      : "Only workspace creation is available for non-Git folders.";
  }
}
function worktreeOpenRowTitle(w) {
  const pathName = (w.path || "").split(/[\\/]/).filter(Boolean).pop();
  return w.branch || pathName || w.label || "worktree";
}
function renderWorktreeOpenList() {
  const list = el("worktreeOpenList");
  if (!list) return;
  const rows = validOpenWorktreeRows();
  state.openWorktreeRows = rows;
  syncWorktreePathOptions(rows);
  updateWorktreeNewVisibility();
  if (!rows.length) {
    const path = el("worktreeDiscoverPath").value.trim();
    let message = "Enter a folder. Git repos are discovered automatically.";
    if (state.openWorktreeDiscoveryError)
      message = `Git discovery failed: ${state.openWorktreeDiscoveryError}`;
    else if (state.openWorktreeSource)
      message = "Git repo found. No linked worktrees found; create a new worktree or open the repo as a workspace.";
    else if (path)
      message = "No Git worktrees available for this folder. Create a workspace instead.";
    list.innerHTML = `<div class="worktree-open-empty">${escapeHtml(message)}</div>`;
    return;
  }
  list.innerHTML = rows
    .map(
      (w, i) => {
        const busy = !!state.openWorktreeOperation;
        const opening = state.openWorktreeOperation === "open" && state.openWorktreeOperationIndex === i;
        const removing = state.openWorktreeOperation === "remove" && state.openWorktreeOperationIndex === i;
        const activity = worktreeActivityLabel(w);
        return `<div class="worktree-open-row ${state.openWorktreeSelected === i ? "selected" : ""}"><span><strong>${escapeHtml(worktreeOpenRowTitle(w))}</strong><small>${escapeHtml(w.branch || "detached")} · ${escapeHtml(activity)} · ${escapeHtml(w.path)}</small></span><span class="session-controls"><button class="mini danger" title="Remove worktree from disk" ${busy ? "disabled" : ""} onclick="event.stopPropagation();removeDiscoveredWorktree(${i})">${removing ? "…" : "🗑"}</button><button class="btn" ${busy ? "disabled" : ""} onclick="openDiscoveredWorktree(${i})">${opening ? "Opening..." : "Open"}</button></span></div>`;
      },
    )
    .join("");
}
async function discoverWorktrees() {
  clearTimeout(state.openWorktreeAutodiscoverTimer);
  setWorktreeLoading(true);
  const err = el("worktreeOpenError"),
    path = el("worktreeDiscoverPath").value.trim();
  err.textContent = "";
  state.openWorktreeSelected = null;
  try {
    let url = "/api/worktrees";
    if (path) url += "?cwd=" + encodeURIComponent(path);
    const r = await api(url);
    const result = r.result || {};
    const source = result.source || {};
    const sourceCwd = textValue(source.source_checkout_path) || path || null;
    state.openWorktreeDiscoveryError = textValue(result.git_error);
    const previousSourceKey = worktreeSourceKey(state.openWorktreeSource);
    state.openWorktreeSource = {
      workspace_id: source.source_workspace_id || null,
      cwd: sourceCwd,
      repo_name: textValue(source.repo_name),
      repo_root: textValue(source.repo_root),
      default_worktree_directory: textValue(source.default_worktree_directory),
    };
    const nextSourceKey = worktreeSourceKey(state.openWorktreeSource);
    if (previousSourceKey !== nextSourceKey) {
      state.openWorktreeBranches = [];
      state.openWorktreeIncludeRemoteBranches = false;
      state.openWorktreeBranchSourceKey = "";
      syncWorktreeBranchOptions([]);
    }
    // Rows arrive pre-stamped server-side (normalize_worktree_response
    // copies source_workspace_id / source_repo_name / source_repo_root /
    // source_cwd onto each row). Only normalize the text fields; the
    // envelope merge fills any rows an older server sent unstamped.
    state.openWorktreeAllRows = ((r.result || {}).worktrees || []).map((w) =>
      Object.assign({}, w, {
        path: textValue(w.path),
        label: textValue(w.label),
        branch: textValue(w.branch),
        source_workspace_id:
          textValue(w.source_workspace_id) || source.source_workspace_id,
        source_repo_name:
          textValue(w.source_repo_name) || textValue(source.repo_name),
        source_repo_root:
          textValue(w.source_repo_root) || textValue(source.repo_root),
        source_cwd: textValue(w.source_cwd) || sourceCwd,
      }),
    );
    state.openWorktreeRows = state.openWorktreeAllRows;
    renderWorktreeOpenList();
    loadWorktreeBranchOptions();
    syncWorktreeCheckoutPath();
  } catch (ex) {
    state.openWorktreeSource = null;
    state.openWorktreeDiscoveryError = ex.message || String(ex);
    state.openWorktreeRows = [];
    state.openWorktreeAllRows = [];
    state.openWorktreeBranchSourceKey = "";
    syncWorktreeBranchOptions([]);
    renderWorktreeOpenList();
    err.textContent = "";
  } finally {
    setWorktreeLoading(false);
  }
}
function syncSmartWorkspaceLabel() {
  const pathInput = el("worktreeDiscoverPath"),
    labelInput = el("worktreeWorkspaceLabel");
  if (!pathInput || !labelInput) return;
  const previous = state.workspaceCreateSuggestedLabel || "",
    next = pathBasename(pathInput.value.trim()) || "workspace";
  if (!labelInput.value.trim() || labelInput.value.trim() === previous)
    labelInput.value = next;
  state.workspaceCreateSuggestedLabel = next;
}
async function createWorkspaceFromSmartModal() {
  const err = el("worktreeOpenError"),
    submit = el("worktreeWorkspaceSubmit"),
    cwd = el("worktreeDiscoverPath").value.trim(),
    label = el("worktreeWorkspaceLabel").value.trim();
  err.textContent = "";
  if (!cwd) {
    err.textContent = "Folder is required.";
    return;
  }
  if (!label) {
    err.textContent = "Workspace name is required.";
    return;
  }
  submit.disabled = true;
  setWorktreeLoading(true, "Opening workspace...");
  showBlocking("Opening workspace...");
  try {
    const r = await api("/api/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label, cwd, open_terminal: workspaceOpenTerminalFlag() }),
    });
    try {
      await api("/api/recent-workspaces", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: cwd, label }),
      });
    } catch (_) {}
    closeWorktreeOpenModal();
    go(r.result.workspace.workspace_id);
  } catch (ex) {
    err.textContent = ex.message || String(ex);
  } finally {
    submit.disabled = false;
    setWorktreeLoading(false);
    hideBlocking();
  }
}
async function openDiscoveredWorktree(index) {
  const row = (state.openWorktreeRows || [])[index];
  if (!row || !row.is_linked_worktree) return;
  const err = el("worktreeOpenError");
  err.textContent = "";
  setOpenWorktreeOperation("open", index, "Opening worktree...");
  showBlocking("Opening worktree...");
  try {
    const r = await api("/api/worktrees/open", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspace_id: row.source_workspace_id || null,
        cwd: row.source_workspace_id ? null : row.source_cwd,
        path: row.path,
        label: null,
        open_terminal: workspaceOpenTerminalFlag(),
      }),
    });
    closeWorktreeOpenModal();
    const result = r.result || {};
    go(
      result.workspace.workspace_id,
      result.tab && result.tab.tab_id,
      result.root_pane && result.root_pane.pane_id,
    );
  } catch (ex) {
    err.textContent = ex.message || String(ex);
  } finally {
    setOpenWorktreeOperation("", null);
    hideBlocking();
  }
}
async function removeDiscoveredWorktree(index) {
  const row = (state.openWorktreeRows || [])[index];
  if (!row || !row.is_linked_worktree) return;
  if (!(await askQuestion({
    title: "Remove worktree from disk?",
    message: `Remove worktree "${row.label || row.branch || row.path}" from disk?`,
    confirmText: "Remove",
    danger: true,
  })))
    return;
  const err = el("worktreeOpenError");
  err.textContent = "";
  setOpenWorktreeOperation("remove", index, "Removing worktree...");
  showBlocking("Removing worktree...");
  const closingWorktree = row.open_workspace_id
    ? state.workspaces.find((workspace) => workspace.workspace_id === row.open_workspace_id) || {
        workspace_id: row.open_workspace_id,
        cwd: row.path,
      }
    : null;
  try {
    if (row.open_workspace_id)
      await api(
        `/api/workspaces/${encodeURIComponent(row.open_workspace_id)}/worktree-remove`,
        { method: "POST" },
      );
    else
      await api("/api/worktrees/remove-path", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          repo_root: row.source_repo_root,
          path: row.path,
          force: false,
        }),
      });
    if (closingWorktree) forgetWorkspaceClientState(closingWorktree);
    await discoverWorktrees();
    refresh();
  } catch (ex) {
    const message = ex.message || String(ex);
    hideBlocking();
    if (await confirmForceWorktreeRemove(message)) {
      showBlocking("Removing worktree...");
      await forceRemoveDiscoveredWorktree(row);
      if (closingWorktree) forgetWorkspaceClientState(closingWorktree);
      await discoverWorktrees();
      refresh();
      return;
    }
    err.textContent = message;
  } finally {
    setOpenWorktreeOperation("", null);
    hideBlocking();
  }
}
async function confirmForceWorktreeRemove(message) {
  return askQuestion({
    title: "Force remove worktree?",
    message: `Git refused to remove this worktree:\n\n${message}\n\nForce delete it anyway?`,
    confirmText: "Force delete",
    danger: true,
  });
}
async function forceRemoveDiscoveredWorktree(row) {
  if (row.open_workspace_id)
    await api(
      `/api/workspaces/${encodeURIComponent(row.open_workspace_id)}/worktree-remove`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ force: true }),
      },
    );
  else
    await api("/api/worktrees/remove-path", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        repo_root: row.source_repo_root,
        path: row.path,
        force: true,
      }),
    });
}
async function createDiscoveredWorktree() {
  const err = el("worktreeOpenError"),
    sourcePath = el("worktreeDiscoverPath").value.trim(),
    branch = el("worktreeNewBranch").value.trim(),
    base = el("worktreeNewBase").value.trim(),
    label = el("worktreeNewLabel").value.trim(),
    path = el("worktreeNewPath").value.trim(),
    pullBase = el("worktreeNewPullBase").checked,
    submit = el("worktreeNewSubmit");
  err.textContent = "";
  if (!branch && !options.generateWorktreeNames) {
    err.textContent =
      "Branch name is required. Enable Generate worktree branch names in Settings to leave it blank.";
    return;
  }
  submit.disabled = true;
  setOpenWorktreeOperation("create", null, "Creating worktree...");
  showBlocking("Creating worktree...");
  try {
    if (sourcePath && !state.openWorktreeSource) await discoverWorktrees();
    const checkedOut = checkedOutWorktreeForBranch(branch);
    if (checkedOut) {
      err.textContent = `Branch "${branch}" is already checked out at ${textValue(checkedOut.path)}`;
      return;
    }
    const source = state.openWorktreeSource || {};
    const workspaceId = source.workspace_id || (!sourcePath ? state.ws : null),
      cwd = source.cwd || sourcePath || null;
    const r = await api("/api/worktrees", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspace_id: cwd ? null : workspaceId,
        cwd,
        branch: branch || null,
        base: base || null,
        label: label || null,
        path: path || null,
        pull_base: pullBase,
      }),
    });
    closeWorktreeOpenModal();
    navigateWorktreeResult(r);
  } catch (ex) {
    const message = ex.message || String(ex);
    hideBlocking();
    if (pullBase && await confirmContinueWithoutPull(message)) {
      el("worktreeNewPullBase").checked = false;
      showBlocking("Creating worktree...");
      await createDiscoveredWorktree();
      return;
    }
    err.textContent = message;
  } finally {
    submit.disabled = false;
    setOpenWorktreeOperation("", null);
    hideBlocking();
  }
}
async function closeWorkspace(id) {
  const w = state.workspaces.find((x) => x.workspace_id === id),
    kind = isLinkedWorktree(w) ? "worktree" : "workspace";
  const hasLinkedWorktrees =
    w &&
    !isLinkedWorktree(w) &&
    state.workspaces.some(
      (x) =>
        isLinkedWorktree(x) && worktreeGroupKey(x) === worktreeGroupKey(w),
    );
  if (hasLinkedWorktrees) {
    const mode = options.parentCloseMode || "panels";
    if (mode === "close") {
      const linkedToReopen = state.workspaces
        .filter(
          (x) =>
            isLinkedWorktree(x) &&
            worktreeGroupKey(x) === worktreeGroupKey(w),
        )
        .map((x) => ({
          path: x.worktree && x.worktree.checkout_path,
          label: x.label,
        }))
        .filter((x) => x.path);
      let msg = `Close workspace "${workspaceCloseName(id)}"?`;
      if (linkedToReopen.length)
        msg += `\n\nThis will close ${linkedToReopen.length} linked worktree(s) and stop their processes. They will be re-opened with fresh shells.`;
      if (!(await askQuestion({ title: "Close workspace?", message: msg, confirmText: "Close", danger: true }))) return;
      showBlocking("Closing workspace...");
      try {
        await api(`/api/workspaces/${encodeURIComponent(id)}/close`, {
          method: "POST",
        });
        if (state.ws === id) {
          state.ws = null;
          state.tab = null;
          state.pane = null;
        }
        await refresh();
        for (const wt of linkedToReopen) {
          try {
            await api("/api/worktrees/open", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ path: wt.path, label: wt.label, open_terminal: true }),
            });
          } catch (e) {}
        }
        refresh();
      } finally {
        hideBlocking();
      }
      return;
    }
    if (!(await askQuestion({
      title: "Close workspace panels?",
      message: `Close panels in "${workspaceCloseName(id)}"? Linked worktrees will keep running.`,
      confirmText: "Close panels",
      danger: true,
    })))
      return;
    showBlocking("Closing workspace...");
    try {
      await closeWorkspaceById(id);
      refresh();
    } finally {
      hideBlocking();
    }
    return;
  }
  if (!(await askQuestion({
    title: `Close ${kind}?`,
    message: `Close ${kind} "${workspaceCloseName(id)}"?`,
    confirmText: "Close",
    danger: true,
  }))) return;
  showBlocking("Closing workspace...");
  try {
    await closeWorkspaceById(id);
    refresh();
  } finally {
    hideBlocking();
  }
}
async function closePaneById(id) {
  await api(`/api/panes/${encodeURIComponent(id)}/close`, { method: "POST" });
}
async function closeWorkspaceById(id) {
  const closingWorkspace = state.workspaces.find((workspace) => workspace.workspace_id === id) || id;
  const wasSelected = state.ws === id;
  await api(`/api/workspaces/${encodeURIComponent(id)}/close`, {
    method: "POST",
  });
  if (wasSelected) {
    state.ws = null;
    state.tab = null;
    state.pane = null;
  }
  forgetWorkspaceClientState(closingWorkspace);
}
async function removeWorktree(id) {
  if (!(await askQuestion({
    title: "Remove worktree from disk?",
    message: `Remove and close worktree "${workspaceCloseName(id)}"? This deletes the linked checkout directory.`,
    confirmText: "Remove",
    danger: true,
  })))
    return;
  const closingWorktree = state.workspaces.find((workspace) => workspace.workspace_id === id) || id;
  const wasSelected = state.ws === id;
  showBlocking("Removing worktree...");
  try {
    try {
      await api(`/api/workspaces/${encodeURIComponent(id)}/worktree-remove`, {
        method: "POST",
      });
    } catch (ex) {
      const message = ex.message || String(ex);
      hideBlocking();
      if (!(await confirmForceWorktreeRemove(message))) return;
      showBlocking("Removing worktree...");
      await api(`/api/workspaces/${encodeURIComponent(id)}/worktree-remove`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ force: true }),
      });
    }
    if (wasSelected) {
      state.ws = null;
      state.tab = null;
      state.pane = null;
    }
    forgetWorkspaceClientState(closingWorktree);
    refresh();
  } finally {
    hideBlocking();
  }
}
let newTabInFlight = false;
async function newTab() {
  if (!state.ws) return;
  // Guard: rapid re-triggers (double-click on +, held prefix-P key repeat)
  // must not POST one tab.create per event. The first request wins; the
  // rest are dropped until it settles.
  if (newTabInFlight) return;
  newTabInFlight = true;
  showBlocking("Creating panel...");
  try {
    const r = await api("/api/tabs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspace_id: state.ws }),
    });
    const tab = r.result.tab.tab_id;
    go(state.ws, tab);
  } finally {
    newTabInFlight = false;
    hideBlocking();
  }
}
function startWorkspaceRename(id, label) {
  state.editingWorkspace = id;
  state.editingWorkspaceValue = label || "";
  render();
  setTimeout(() => {
    if (state.editingWorkspace !== id) return;
    const input = document.querySelector(".workspace-rename-input");
    if (input) input.select();
  }, 0);
}
// Keyboard twin of the card's dblclick rename. The selected card is a
// div role=button: Enter starts rename (it has no navigation to hijack).
// Unselected cards are anchors: Enter keeps native navigation, F2 renames.
function workspaceCardKeydown(e, id, label, selected) {
  if (e.key !== "F2" && !(selected && (e.key === "Enter" || e.key === " " || e.key === "Spacebar"))) return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  const target = e.target;
  if (target && target.closest && target.closest("input, select, textarea, [contenteditable='true']")) return;
  if (target && target.closest && target.closest("[data-workspace-action]")) return;
  e.preventDefault();
  e.stopPropagation();
  startWorkspaceRename(id, label);
}
function workspaceRenameKey(e, id) {
  if (e.key === "Enter") {
    e.preventDefault();
    commitWorkspaceRename(id);
  } else if (e.key === "Escape") {
    state.editingWorkspace = null;
    state.editingWorkspaceValue = "";
    render();
  }
}
async function commitWorkspaceRename(id) {
  if (state.editingWorkspace !== id) return;
  const label = String(state.editingWorkspaceValue || "").trim();
  state.editingWorkspace = null;
  state.editingWorkspaceValue = "";
  if (label)
    await api(`/api/workspaces/${encodeURIComponent(id)}/rename`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label }),
    });
  refresh();
}
function startTabRename(id, label) {
  state.editingTab = id;
  state.editingTabValue = label || "";
  render();
  setTimeout(() => {
    if (state.editingTab !== id) return;
    const input = document.querySelector(".tab-rename-input");
    if (input) input.select();
  }, 0);
}
function tabRenameKey(e, id) {
  if (e.key === "Enter") {
    e.preventDefault();
    commitTabRename(id);
  } else if (e.key === "Escape") {
    state.editingTab = null;
    state.editingTabValue = "";
    render();
  }
}
async function commitTabRename(id) {
  if (state.editingTab !== id) return;
  const label = String(state.editingTabValue || "").trim();
  state.editingTab = null;
  state.editingTabValue = "";
  if (label)
    await api(`/api/tabs/${encodeURIComponent(id)}/rename`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label }),
    });
  refresh();
}
let closeTabInFlight = false;
async function closeTab(id, opts) {
  // Guard: double-click on the ✕ button must not fire two close requests
  // (the second would close the next panel too). Claimed at entry, before
  // the await on the modal: a slow question dialog must not open a window
  // where a second click doubles the close.
  if (closeTabInFlight) return;
  closeTabInFlight = true;
  // Terminals are the one tab kind worth a confirm: a dead shell is a
  // lost session. The question modal (Enter confirms, Esc cancels)
  // replaces the old blocking confirm(); file and git tabs close silent.
  // skipConfirm: the last-panel chip fork already asked its one question
  // (close the workspace?), so its drain must not stack per-terminal
  // modals on top of that answer.
  try {
    const okToClose = opts && opts.skipConfirm || await askQuestion({
      title: "Close panel",
      message: `Close panel "${panelCloseName(id)}"?`,
      confirmText: "Close",
      danger: true,
    });
    if (!okToClose) return;
    // Capture the workspace before the close: with
    // closeWorkspaceOnLastTerminal the workspace follows its last panel down.
    const closingTab = (state.tabs || []).find((tab) => tab.tab_id === id) ||
      (state.allTabs || []).find((tab) => tab.tab_id === id) || null;
    const closingWorkspaceId = closingTab && closingTab.workspace_id;
    showBlocking("Closing panel...");
    try {
      // One close call, any tab count: the workspace survives a last-tab
      // close on builtin backends, and external backends now keep the
      // workspace too (terminal close never kills the workspace).
      // A not-found race (pane.exited already closed it elsewhere) is the
      // outcome we wanted: run the same post-close flow instead of failing.
      try {
        await api(`/api/tabs/${encodeURIComponent(id)}/close`, { method: "POST" });
      } catch (error) {
        if (!String(error.message || error).includes("not found")) throw error;
      }
      if (typeof removeClosedTabFromState === "function") removeClosedTabFromState(id);
      // The tab is gone for good: dispose its cached aux surface now.
      // The D8 cache parks surfaces on hide, so nothing else frees the
      // socket and wterm instance this tab owned.
      if (window.HerdrPaneTerminals) window.HerdrPaneTerminals.releaseForTab(id);
      // The closed terminal may have been a split leaf's last tab: the
      // pane module's close-aftermath facade prunes the id, folds any
      // armed+empty leaf, and paints once (v3.2 auto-close; the sweep's
      // focused-leaf and last-panel guards live inside that module).
      if (window.HerdrWorkspacePanes && window.HerdrWorkspacePanes.onTerminalTabClosed)
        window.HerdrWorkspacePanes.onTerminalTabClosed(id);
      if (closingWorkspaceId && typeof maybeAutoCloseWorkspace === "function")
        maybeAutoCloseWorkspace(closingWorkspaceId);
      if (state.tab === id && typeof selectFallbackTabAfterClosed === "function") {
        resetTerminalConnection(true);
        selectFallbackTabAfterClosed(id);
        replaceSelectionHistory();
        render();
        if (window.HerdrTerminalRenderer) connectTerminal();
      } else if (state.tab === id) {
        state.tab = null;
        state.pane = null;
        render();
      }
      refresh();
    } finally {
      hideBlocking();
    }
  } finally {
    closeTabInFlight = false;
  }
}
// Branch-from-base for the create modal: bindings.js owns the form's
// other listeners, but the base input previously fed nothing, so a
// non-default base never seeded the branch name. Wired here (same
// concatenated scope, worktrees.js loads before bindings.js). The
// typeof guard keeps partial harnesses that load this file without
// core.js booting.
if (typeof el === "function") {
  const worktreeCreateBaseInput = el("worktreeBase");
  if (worktreeCreateBaseInput) {
    worktreeCreateBaseInput.addEventListener("input", syncCreateWorktreeBranchFromBase);
    worktreeCreateBaseInput.addEventListener("change", syncCreateWorktreeBranchFromBase);
  }
}
