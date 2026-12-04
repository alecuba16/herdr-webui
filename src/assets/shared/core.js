(function (root) {
  function branchPathSlug(branch) {
    let slug = "",
      lastDash = false;
    for (const ch of String(branch || "")) {
      if (/^[A-Za-z0-9]$/.test(ch)) {
        slug += ch.toLowerCase();
        lastDash = false;
      } else if (!lastDash) {
        slug += "-";
        lastDash = true;
      }
    }
    slug = slug.replace(/^-+|-+$/g, "");
    return slug || "worktree";
  }

  function normalizeAbsolutePath(path) {
    path = String(path || "");
    if (!path.startsWith("/")) return path;
    const parts = [];
    for (const part of path.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") parts.pop();
      else parts.push(part);
    }
    return "/" + parts.join("/");
  }

  // Path join shared by every worktree-create surface: first part keeps
  // its trailing-slash trimmed only, later parts lose both edge slashes so
  // joined results never grow double separators.
  function joinPath(...parts) {
    const clean = parts.filter(Boolean).map((part, index) => {
      part = String(part);
      if (index === 0) return part.replace(/\/+$/g, "");
      return part.replace(/^\/+|\/+$/g, "");
    });
    return clean.join("/");
  }

  // Worktree checkout root shared by the desktop modal and the location
  // bar's create form: the user's configured default directory wins, then
  // the source's own default, then the ../worktrees convention. Relative
  // roots resolve against the source repo; ~/... and absolute roots stay
  // verbatim. The caller passes its options default (desktop reads the
  // shell options object, shared code has none).
  function worktreeRootForSource(source, defaultDirectory) {
    source = source || {};
    let root = String(defaultDirectory || "").trim();
    if (!root) root = source.default_worktree_directory || "../worktrees";
    if (root.startsWith("~") || root.startsWith("/")) return root;
    return normalizeAbsolutePath(joinPath(source.repo_root, root));
  }

  function normalizeOrder(value, allowed) {
    const keys = Array.isArray(allowed) ? allowed : [];
    const seen = new Set();
    const order = [];
    const parts = Array.isArray(value) ? value : String(value || "").split(",");
    for (const part of parts) {
      const key = String(part || "").trim().toLowerCase();
      if (keys.includes(key) && !seen.has(key)) {
        seen.add(key);
        order.push(key);
      }
    }
    for (const key of keys) if (!seen.has(key)) order.push(key);
    return order;
  }

  function terminalPasteInput(text, bracketedPasteMode) {
    const normalized = String(text || "").replace(/\r\n|\r/g, "\n");
    if (bracketedPasteMode) return "\x1b[200~" + normalized + "\x1b[201~";
    return normalized;
  }

  function stripTerminalMouseReports(data, enabled = false) {
    if (enabled) return data;
    if (typeof data !== "string" || data.indexOf("\x1b[") === -1) return data;
    // Some terminal emulators emit mouse reports when a terminal app enables
    // mouse tracking. Herdr owns mouse UX at the browser layer, so forwarding
    // mouse bytes to the PTY can leave readline
    // echoing fragments like `35;105;1M` after stale tracking mode. Strip mouse
    // reports from user input by default while preserving normal keyboard/paste
    // bytes. Users can opt in when a TUI really needs terminal mouse input.
    return data
      .replace(/\x1b\[<\d{1,4};\d{1,5};\d{1,5}[Mm]/g, "")
      .replace(/\x1b\[M[\s\S]{3}/g, "");
  }

  function isHexColor(value) {
    return /^#[0-9a-fA-F]{6}$/.test(String(value || ""));
  }

  function normalizeThemeColors(value, defaults) {
    const source = value && typeof value === "object" ? value : {};
    const next = {};
    for (const mode of ["dark", "light"]) {
      next[mode] = {};
      const colors =
        source[mode] && typeof source[mode] === "object" ? source[mode] : {};
      for (const key of Object.keys(defaults[mode] || {})) {
        const candidate = colors[key];
        next[mode][key] = isHexColor(candidate)
          ? candidate.toLowerCase()
          : defaults[mode][key];
      }
    }
    return next;
  }

  const DEFAULT_TERMINAL_FONT_FAMILY =
    "'Herdr JetBrainsMono Nerd Font Mono', ui-monospace, SFMono-Regular, Menlo, 'JetBrainsMono Nerd Font Mono', 'JetBrainsMono Nerd Font', 'FiraCode Nerd Font', 'Hack Nerd Font', 'Cascadia Code NF', 'MesloLGS NF', 'Symbols Nerd Font Mono', monospace";

  function resolveTerminalFontFamily(value) {
    const trimmed = String(value == null ? "" : value).trim();
    return trimmed || DEFAULT_TERMINAL_FONT_FAMILY;
  }

  // Default terminal core: Ghostty VT, the only core that renders Kitty
  // graphics (inline images) in the browser terminal. wterm stays selectable
  // in Settings for lightweight rendering. Shared so every layout normalizes
  // the stored choice against one default; see resolveTerminalCoreChoice for
  // the one-time migration of pre-Ghostty-default stored blobs.
  const DEFAULT_TERMINAL_CORE = "ghostty";

  function resolveTerminalCore(value) {
    return value === "wterm" ? "wterm" : DEFAULT_TERMINAL_CORE;
  }

  // One-time migration to the Ghostty default. Browsers that saved options
  // while wterm was the default carry terminalCore:"wterm" in their stored
  // blob (saveOptions persists the whole object, including defaults), so a
  // default flip alone would never reach them. Migrate such blobs once:
  // anything that is not an explicit post-migration wterm choice becomes
  // ghostty. The in-blob flag (`terminalCoreGhosttyMigrated`) marks migration
  // done and is persisted by the next saveOptions(); after it, explicit user
  // choices ("wterm" or "ghostty") are preserved verbatim. Only values that
  // predate the migration ("wterm" without the flag, missing, or invalid)
  // get rewritten.
  function resolveTerminalCoreChoice(value, migrated) {
    if (migrated) return resolveTerminalCore(value);
    return value === "wterm" ? DEFAULT_TERMINAL_CORE : resolveTerminalCore(value);
  }

  function textValue(v) {
    if (v === null || v === undefined) return "";
    if (typeof v === "string") return v;
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    if (v.path) return textValue(v.path);
    if (v.display) return textValue(v.display);
    if (v.label) return textValue(v.label);
    if (v.name) return textValue(v.name);
    return "";
  }

  function resolveWorktreeSource(input) {
    const workspaceId = input.workspaceId || null,
      sourcePath = String(input.sourcePath || "").trim(),
      originalSource = String(input.originalSource || "").trim(),
      discovered = input.discoveredSource || {},
      fallbackWorkspaceId = input.fallbackWorkspaceId || null;
    if (workspaceId) {
      const edited = sourcePath && sourcePath !== originalSource;
      return edited
        ? { workspace_id: null, cwd: sourcePath }
        : { workspace_id: workspaceId, cwd: null };
    }
    const wsId = discovered.workspace_id || (!sourcePath ? fallbackWorkspaceId : null);
    return {
      workspace_id: wsId || null,
      cwd: wsId ? null : (discovered.cwd || sourcePath || null),
    };
  }

  function checkedOutWorktreeForBranch(branch, worktreeLists) {
    branch = String(branch || "").trim();
    if (!branch) return null;
    const lists = worktreeLists || [];
    for (const list of lists) {
      const found = (list || []).find(
        (w) => textValue(w.branch) === branch && !w.is_prunable,
      );
      if (found) return found;
    }
    return null;
  }

  function worktreeActivityTimestamp(row) {
    const source = row || {};
    const candidates = [
      source.last_commit_at,
      source.latest_commit_at,
      source.last_commit_date,
      source.latest_commit_date,
      source.modified_at,
      source.updated_at,
      source.mtime,
      source.last_modified_at,
    ];
    for (const value of candidates) {
      const time = Date.parse(String(value || ""));
      if (Number.isFinite(time)) return time;
    }
    for (const value of [source.last_commit_timestamp, source.latest_commit_timestamp, source.modified_timestamp, source.updated_timestamp]) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric) || numeric <= 0) continue;
      return numeric < 10_000_000_000 ? numeric * 1000 : numeric;
    }
    return 0;
  }

  function formatWorktreeActivityDate(row) {
    const time = worktreeActivityTimestamp(row);
    if (!time) return "";
    const date = new Date(time);
    if (!Number.isFinite(date.getTime())) return "";
    const pad = (value) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function worktreeActivityLabel(row) {
    const display = textValue((row || {}).last_commit_display || (row || {}).latest_commit_display || (row || {}).activity_display);
    if (display) return `Latest commit ${display}`;
    const date = formatWorktreeActivityDate(row);
    return date ? `Latest commit ${date}` : "Latest commit unknown";
  }

  function sortWorktreesByRecent(rows) {
    return [...(rows || [])].sort((left, right) => {
      const byTime = worktreeActivityTimestamp(right) - worktreeActivityTimestamp(left);
      if (byTime) return byTime;
      return String(textValue(left.label) || textValue(left.path)).localeCompare(
        String(textValue(right.label) || textValue(right.path)),
      );
    });
  }

  function validateWorktreeCreate(input) {
    const branch = String(input.branch || "").trim();
    if (!branch && !input.generateWorktreeNames) {
      return "Branch name is required. Enable Generate worktree branch names in Settings to leave it blank.";
    }
    const checkedOut = checkedOutWorktreeForBranch(
      branch,
      input.worktreeLists || [],
    );
    if (checkedOut) {
      return `Branch "${branch}" is already checked out at ${textValue(checkedOut.path)}`;
    }
    return "";
  }

  function buildWorktreeCreateBody(input) {
    const source = input.source || {};
    return {
      workspace_id: source.workspace_id ?? null,
      cwd: source.cwd ?? null,
      branch: String(input.branch || "").trim() || null,
      base: String(input.base || "").trim() || null,
      label: String(input.label || "").trim() || null,
      path: String(input.path || "").trim() || null,
      pull_base: !!input.pullBase,
    };
  }

  // Diverged-base detection shared by every create surface: the backend
  // surfaces the raw `git pull --ff-only` error when the base cannot
  // fast-forward, and clients turn that message into a create-without-pull
  // continuation question instead of a dead end.
  function pullFastForwardFailed(message) {
    const text = String(message || "").toLowerCase();
    return (
      text.includes("fast-forward") &&
      (text.includes("diverging") || text.includes("not possible") || text.includes("fatal"))
    );
  }

  // The builtin-session 503 (code session_closed) carries no retryable
  // hint in its prose: HerdrHttp attaches the parsed body as err.details,
  // so detection reads the code, not the message text. Closed means
  // closed, so surfaces offer an explicit Launch-and-retry instead of
  // auto-reviving the session.
  function isSessionClosedError(err) {
    return !!(err && err.details && String(err.details.code || "") === "session_closed");
  }

  function sessionClosedSession(err) {
    return (err && err.details && String(err.details.session || "")) || "";
  }

  // The Launch-and-retry question shared by the worktree create modal and
  // the location-bar discovery form: same message contract as the
  // diverged-base question, the caller supplies its own ask surface.
  // Returns false unless the error is the session_closed 503, so callers
  // chain it directly after a failed request.
  function confirmSessionClosedQuestion(err, ask) {
    if (!isSessionClosedError(err)) return false;
    if (typeof ask !== "function") return false;
    const session = sessionClosedSession(err) || "default";
    return ask({
      title: "Session is closed",
      message: `The ${session === "default" ? "default" : `\`${session}\``} session was closed, so this request cannot run.\n\nLaunch the session and retry?`,
      confirmText: "Launch and retry",
    });
  }

  // The diverged-base question shared by every create surface (desktop
  // modal, location bar, mobile sheet): one message contract, the caller
  // supplies its own ask surface. Returns false unless the error is a
  // fast-forward failure, so callers can chain it directly after a failed
  // pull POST.
  function confirmWorktreePullBaseQuestion(message, ask) {
    if (!pullFastForwardFailed(message)) return false;
    if (typeof ask !== "function") return false;
    return ask({
      title: "Base branch diverged",
      message: `Git could not fast-forward the base branch before creating the worktree:\n\n${message}\n\nCreate the worktree without pulling first?`,
      confirmText: "Create without pull",
    });
  }

  // Per-session storage keys, shared by desktop core and mobile core. The
  // backend pin used to be a single global `herdr-session-backend` value,
  // which leaked the last-used backend into every other session: reopening
  // session A after using external Herdr in session B made A's first
  // /api/versions request run against Herdr while its URL said builtin. Each
  // session keeps its own pin, and each session+backend pair keeps its own
  // last selection (workspace/tab/pane) so Back and session rows restore the
  // exact surface the user left, per the no-auto-open-on-startup rule
  // (fresh boot starts clean).
  function sessionBackendKey(session) {
    return "herdr-session-backend:" + (session || "default");
  }
  function sessionStateKey(backend, session) {
    return (
      "herdr-session-state:" + (backend || "builtin") + ":" + (session || "default")
    );
  }
  function readSessionBackend(session) {
    try {
      return localStorage.getItem(sessionBackendKey(session)) || "builtin";
    } catch (e) {
      return "builtin";
    }
  }
  function writeSessionBackend(session, backend) {
    try {
      localStorage.setItem(sessionBackendKey(session), backend || "builtin");
    } catch (e) {}
  }
  // Closed means closed: forget the stored backend pin and the saved
  // selections so no reopen path resurrects the closed surface.
  function forgetSessionState(session) {
    try {
      localStorage.removeItem(sessionBackendKey(session));
      localStorage.removeItem(sessionStateKey("builtin", session));
      localStorage.removeItem(sessionStateKey("external-herdr", session));
    } catch (e) {}
  }
  // Saved per-session selection: {ws, tab, pane} raw backend ids (desktop
  // ids are unscoped; the mobile core parses route paths that keep them
  // scoped, see parseRoutePath there).
  function saveSessionSelection(session, backend, { ws, tab, pane }) {
    try {
      localStorage.setItem(
        sessionStateKey(backend, session),
        JSON.stringify({ ws: ws || null, tab: tab || null, pane: pane || null }),
      );
    } catch (e) {}
  }
  function readSessionSelection(session, backend) {
    try {
      const raw = localStorage.getItem(sessionStateKey(backend, session));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      return { ws: parsed.ws || null, tab: parsed.tab || null, pane: parsed.pane || null };
    } catch (e) {
      return null;
    }
  }

  const faviconUrls = {
    normal: "/favicon.svg",
    attention: "/favicon-attention.svg",
    error: "/favicon-error.svg",
  };

  function createFaviconNotifier(doc) {
    const documentRef = doc || root.document;
    let current = "";
    function ensureLink() {
      if (!documentRef || !documentRef.head) return null;
      let link = documentRef.querySelector('link[rel="icon"]');
      if (!link) {
        link = documentRef.createElement("link");
        link.rel = "icon";
        link.type = "image/svg+xml";
        documentRef.head.appendChild(link);
      }
      return link;
    }
    return {
      set(state) {
        const next = state === "attention" || state === "error" ? state : "normal";
        if (next === current) return;
        const link = ensureLink();
        if (!link) return;
        current = next;
        link.href = faviconUrls[next] || faviconUrls.normal;
      },
      get() { return current || "normal"; },
    };
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // escapeHtml plus the single quote, for attribute values that sit in
  // single-quoted HTML (inline handler payloads).
  function escapeAttr(value) {
    return escapeHtml(value).replace(/'/g, "&#39;");
  }

  // Payload safety for single-quoted JS strings inside double-quoted HTML
  // attributes (onclick="fn('...')"). Two layers, and the ORDER matters:
  // first the JS-string layer so the payload cannot end or bend the
  // '...' literal (backslash first, then the quote: a filename like
  // a');payload;// must not run payload), then escapeHtml on TOP so the
  // same payload cannot terminate the double-quoted attribute early
  // (x" onmouseover="...). The browser HTML-decodes the attribute value
  // before the handler compiles, so &#39; inside the JS string decodes
  // back to the literal ' after both layers have run.
  function escapeJsSingleQuoted(value) {
    return escapeHtml(
      String(value == null ? "" : value)
      .replace(/\\/g, "\\\\")
        .replace(/'/g, "\\'")
    );
  }

  // Keyboard guard set for text-like inputs. Some Android keyboards attach
  // autocorrect, grammar suggestions, autocomplete, or capitalization to any
  // text field, so every input the user can type into carries the full set.
  // `writingsuggestions="false"` is the one Gboard reliably respects;
  // `autocorrect="off"` is the iOS spell-replace switch; `spellcheck="false"`
  // kills desktop squiggles and browser replace; `autocomplete="off"` stops
  // browser dictionary suggestions. enterkeyhint labels the Enter key.
  function inputAttrs(enterkeyhint) {
    const attrs =
      ' autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" writingsuggestions="false" translate="no"';
    return enterkeyhint
      ? attrs + ` enterkeyhint="${escapeHtml(enterkeyhint)}"`
      : attrs;
  }

  function hashId(value) {
    let hash = 0;
    for (const ch of String(value || "")) hash = ((hash << 5) - hash + ch.charCodeAt(0)) | 0;
    return Math.abs(hash).toString(36);
  }

  function pathBasename(path) {
    const parts = String(path || "").split("/").filter(Boolean);
    return parts[parts.length - 1] || String(path || "");
  }

  // Terminal theme tokens live in shared/tokens.css as --term-* custom
  // properties (Catppuccin dark default, body.light overrides). Read them
  // back so the wterm renderer palette follows the CSS palette instead of
  // a duplicated JS table. getComputedStyle returns "rgb(r, g, b)" (or
  // "#rrggbb" in older browsers); normalize to #rrggbb for wterm, which
  // validates that exact format.
  const TERMINAL_TOKEN_KEYS = [
    "black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
    "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite",
  ];

  function normalizeTerminalTokenColor(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    const hexMatch = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hexMatch) return "#" + hexMatch[1].toLowerCase();
    const rgbMatch = raw.match(/^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})/i);
    if (!rgbMatch) return "";
    const toHex = (n) => Math.max(0, Math.min(255, Number(rgbMatch[n]))).toString(16).padStart(2, "0");
    return "#" + (toHex(1) + toHex(2) + toHex(3));
  }

  // Base terminal chrome colors (background/foreground/cursor/selection) for
  // layouts that do not carry the desktop's themeColorDefaults tables. The
  // user-customizable options.themeColors override these when present.
  const TERMINAL_THEME_COLORS = {
    dark: {
      background: "#11111b",
      foreground: "#cdd6f4",
      cursor: "#89b4fa",
      selectionBackground: "#89b4fa",
    },
    light: {
      background: "#eff1f5",
      foreground: "#4c4f69",
      cursor: "#1957d2",
      selectionBackground: "#1957d2",
    },
  };

  function terminalThemeColors() {
    const options =
      root.HerdrOptions && typeof root.HerdrOptions.read === "function"
        ? root.HerdrOptions.read()
        : null;
    const stored = options && options.themeColors;
    const merged = normalizeThemeColors(stored, TERMINAL_THEME_COLORS);
    return merged;
  }

  function readTerminalThemeTokens(element, keys) {
    const root = typeof globalThis !== "undefined" ? globalThis : null;
    if (!root || !root.getComputedStyle || !root.document) return null;
    const target = element || root.document.body;
    let style;
    try {
      style = root.getComputedStyle(target);
    } catch (_) {
      return null;
    }
    const theme = {};
    for (const key of keys || TERMINAL_TOKEN_KEYS) {
      const cssVar = "--term-" + key.replace(/([A-Z])/g, "-$1").toLowerCase();
      const color = normalizeTerminalTokenColor(style.getPropertyValue(cssVar));
      if (color) theme[key] = color;
    }
    return theme;
  }

  // Shortcut-key text shared by the desktop app chord maps and the git_ui
  // drawer (both consume HerdrAppHelpers): strips the Key/Digit code
  // prefixes and maps bracket/punct code names to their glyphs for help
  // text and tooltips.
  function shortcutDisplay(value) {
    return String(value || "")
      .replace(/(^|\+)Key/g, "$1")
      .replace(/(^|\+)Digit/g, "$1")
      .replace("BracketLeft", "[")
      .replace("BracketRight", "]")
      .replace("Slash", "/")
      .replace("Period", ".")
      .replace("Comma", ",")
      .replace("Shift+", "Shift+");
  }

  async function gitApi(url, options) {
    const res = await fetch(
      url,
      Object.assign({ credentials: "same-origin" }, options || {}),
    );
    if (!res.ok) {
      let msg;
      try {
        const data = await res.json();
        msg = data.error || `HTTP ${res.status}`;
      } catch {
        msg = `HTTP ${res.status}`;
      }
      throw new Error(msg);
    }
    const body = await res.json();
    if (body.error) throw new Error(body.error);
    return body;
  }

  // Single source for the git shortcut default keys: the desktop app_js
  // chord map and the git_ui drawer both consume it. Newer actions avoid
  // every key the WebUI and Git chord maps already use; the editor blocks
  // cross-scope duplicates, so defaults must be collision-free out of the
  // box. Factory form so no consumer can mutate the shared table.
  function gitShortcutDefaults() {
    return {
      changes: "Digit1",
      commit: "Digit2",
      log: "Digit3",
      stash: "Digit4",
      commitAlt: "KeyC",
      logAlt: "KeyL",
      refresh: "KeyR",
      stageAll: "KeyG",
      stageFile: "KeyY",
      unstageFile: "KeyU",
      discardFile: "KeyD",
      stashFile: "KeyZ",
      history: "KeyH",
      blame: "KeyM",
      edit: "KeyE",
      compare: "KeyO",
      branch: "KeyV",
      focusFile: "KeyI",
      help: "Digit0",
      cleanup: "Digit5",
      pull: "F2",
      push: "F3",
      fetch: "F4",
      pullRebase: "Shift+KeyT",
      stashPush: "Shift+KeyK",
      stashApply: "F5",
      stashPop: "F6",
      stashDrop: "Shift+KeyQ",
      conflictOurs: "F7",
      conflictBase: "F8",
      conflictTheirs: "Shift+F9",
      conflictMark: "Shift+KeyN",
      diffComment: "Shift+KeyC",
    };
  }

  const helpers = {
    branchPathSlug,
    normalizeAbsolutePath,
    joinPath,
    worktreeRootForSource,
    normalizeOrder,
    normalizeThemeColors,
    resolveTerminalFontFamily,
    resolveTerminalCore,
    resolveTerminalCoreChoice,
    textValue,
    resolveWorktreeSource,
    checkedOutWorktreeForBranch,
    worktreeActivityTimestamp,
    formatWorktreeActivityDate,
    worktreeActivityLabel,
    sortWorktreesByRecent,
    validateWorktreeCreate,
    buildWorktreeCreateBody,
    pullFastForwardFailed,
    confirmWorktreePullBaseQuestion,
    isSessionClosedError,
    sessionClosedSession,
    confirmSessionClosedQuestion,
    createFaviconNotifier,
    terminalPasteInput,
    stripTerminalMouseReports,
    escapeHtml,
    escapeAttr,
    escapeJsSingleQuoted,
    inputAttrs,
    pathBasename,
    hashId,
    sessionBackendKey,
    sessionStateKey,
    readSessionBackend,
    writeSessionBackend,
    forgetSessionState,
    saveSessionSelection,
    readSessionSelection,
    readTerminalThemeTokens,
    TERMINAL_TOKEN_KEYS,
    terminalThemeColors,
    gitApi,
    shortcutDisplay,
    gitShortcutDefaults,
  };
  root.HerdrAppHelpers = helpers;
  if (typeof module !== "undefined" && module.exports) module.exports = helpers;
})(typeof globalThis !== "undefined" ? globalThis : window);
