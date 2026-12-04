(function () {
  let codeMirrorPromise = null;
  const FIND_OPTIONS_KEY = "herdr-editor-search-options";

  // Numbered read-only previews built client-side are capped: building
  // per-line HTML for huge files stalls the main thread. Larger readonly
  // files must come with backend-prebuilt linesHtml (see previewHtml) or
  // they render with a size hint instead.
  const MAX_CLIENT_NUMBERED_PREVIEW_BYTES = 256 * 1024;

  // Orca cap pattern (monaco-large-text-paste.ts MONACO_PASTE_MAX_BYTES):
  // past this a file never opens as an editable buffer, it falls back to a
  // truncated read-only preview so the tab and any save cannot choke on
  // content the user never fully saw.
  const EDITOR_MAX_BYTES = 16 * 1024 * 1024;
  // Read-only fallback preview keeps at most this many bytes
  // (rich-markdown-size-limit.ts RICH_MARKDOWN_MAX_SIZE_BYTES): rendering more
  // in one DOM pass measurably blocks the main thread.
  const EDITOR_TRUNCATED_PREVIEW_BYTES = 600 * 1024;

  let utf8Encoder = null;
  let utf8Decoder = null;

  function encodeUtf8(text) {
    if (!utf8Encoder) utf8Encoder = new TextEncoder();
    return utf8Encoder.encode(text);
  }

  function getUtf8ByteLength(text) {
    return encodeUtf8(text).length;
  }

  // Slicing a UTF-8 byte stream mid code point corrupts the preview tail, so
  // step back over continuation bytes and land on a character boundary.
  function getUtf8ChunkEndIndex(text, maxBytes) {
    if (!text) return { index: 0, bytes: 0, truncated: false };
    const encoded = encodeUtf8(text);
    if (encoded.length <= maxBytes) return { index: text.length, bytes: encoded.length, truncated: false };
    let end = maxBytes;
    while (end > 0 && (encoded[end] & 0xc0) === 0x80) end -= 1;
    if (!utf8Decoder) utf8Decoder = new TextDecoder();
    const prefix = utf8Decoder.decode(encoded.subarray(0, end));
    return { index: prefix.length, bytes: end, truncated: true };
  }

  const esc = globalThis.HerdrAppHelpers.escapeHtml;

  function languageFor(path) {
    if (window.HerdrGitSyntax && window.HerdrGitSyntax.languageFor) return window.HerdrGitSyntax.languageFor(path);
    const ext = String(path || "").split(".").pop().toLowerCase();
    return ext || "text";
  }

  function highlight(content, path) {
    if (window.HerdrGitSyntax && window.HerdrGitSyntax.highlight) return window.HerdrGitSyntax.highlight(content, path);
    return esc(content);
  }

  function storedFindOptions() {
    try {
      const parsed = JSON.parse(localStorage.getItem(FIND_OPTIONS_KEY) || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function saveFindOptions(options) {
    try { localStorage.setItem(FIND_OPTIONS_KEY, JSON.stringify(options || {})); } catch (_) {}
  }

  function editorFindOptions() {
    if (globalThis.HerdrOptions) {
      try { return globalThis.HerdrOptions.read(); } catch (_) { return null; }
    }
    try { return JSON.parse(localStorage.getItem("herdr-web-options") || "{}"); } catch (_) { return null; }
  }

  function editorFindShortcutEnabled() {
    const options = editorFindOptions();
    return !options || options.editorFindShortcutEnabled !== false;
  }

  function escapeRegex(value) {
    return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function buildSearchRegex(query, opts) {
    const source = opts.regex ? String(query || "") : escapeRegex(query);
    if (!source) return null;
    try { return new RegExp(source, `g${opts.matchCase ? "" : "i"}`); }
    catch (error) { return { error: error.message || String(error) }; }
  }

  function findRanges(text, query, opts) {
    const regex = buildSearchRegex(query, opts);
    if (!regex) return { ranges: [], error: "" };
    if (regex.error) return { ranges: [], error: `Invalid regex: ${regex.error}` };
    const ranges = [];
    let match;
    while ((match = regex.exec(text)) && ranges.length < 10000) {
      const from = match.index;
      const to = from + match[0].length;
      if (to > from) ranges.push({ from, to });
      if (match[0].length === 0) regex.lastIndex += 1;
    }
    return { ranges, error: "" };
  }

  function findToolbarHtml(opts) {
    if (opts.hideFind) return "";
    const readonly = opts.readonly !== false;
    const stored = storedFindOptions();
    const matchCase = stored.matchCase === true;
    const regex = stored.regex === true;
    return `<div class="herdr-editor-find" data-readonly="${readonly ? "true" : "false"}" hidden>
      <input class="herdr-editor-find-query" placeholder="Find"${globalThis.HerdrAppHelpers ? globalThis.HerdrAppHelpers.inputAttrs("search") : " autocomplete=\"off\" spellcheck=\"false\""}>
      <input class="herdr-editor-replace-query" placeholder="Replace"${globalThis.HerdrAppHelpers ? globalThis.HerdrAppHelpers.inputAttrs("done") : " autocomplete=\"off\" spellcheck=\"false\""} ${readonly ? "disabled" : ""}>
      <button type="button" class="herdr-editor-find-prev" title="Previous match">↑</button>
      <button type="button" class="herdr-editor-find-next" title="Next match">↓</button>
      <button type="button" class="herdr-editor-replace-one" ${readonly ? "disabled" : ""}>Replace</button>
      <button type="button" class="herdr-editor-replace-all" ${readonly ? "disabled" : ""}>All</button>
      <label><input type="checkbox" class="herdr-editor-find-case" ${matchCase ? "checked" : ""}>Aa</label>
      <label><input type="checkbox" class="herdr-editor-find-regex" ${regex ? "checked" : ""}>.*</label>
      <span class="herdr-editor-find-status"></span>
    </div>`;
  }

  function openFind(parent) {
    const toolbar = parent && parent.querySelector && parent.querySelector(".herdr-editor-find");
    if (!toolbar) return false;
    toolbar.hidden = false;
    const query = toolbar.querySelector && toolbar.querySelector(".herdr-editor-find-query");
    if (query && query.focus) {
      const focusQuery = () => {
        try { query.focus({ preventScroll: true }); } catch (_) { try { query.focus(); } catch (_) {} }
        if (query.select) try { query.select(); } catch (_) {}
      };
      if (typeof setTimeout === "function") setTimeout(focusQuery, 0);
      else focusQuery();
    }
    syncFindToggleAria(parent, true);
    return true;
  }

  // The header/float find buttons are real toggles now, so mirror toolbar
  // visibility onto aria-pressed. Guarded: static callers hand in bare
  // containers and test mocks may skip querySelectorAll entirely.
  function syncFindToggleAria(parent, visible) {
    if (!parent || !parent.querySelectorAll) return;
    let toggles;
    try { toggles = parent.querySelectorAll(".herdr-editor-find-toggle"); } catch (_) { return; }
    for (let i = 0; i < toggles.length; i++) {
      const button = toggles[i];
      if (!button || !button.setAttribute) continue;
      try { button.setAttribute("aria-pressed", visible ? "true" : "false"); } catch (_) {}
    }
  }

  // Static toggle for the inline header/float buttons. They resolve the
  // .herdr-editor wrapper via closest(), but create() pins the api on the
  // mount container above it, so walk parentNode until the api shows up;
  // the api owns the real toggle (query reset, state, focus). openFind
  // stays show-only because the pane strip and tests call it directly.
  function toggleFind(parent) {
    let node = parent;
    while (node) {
      if (node._herdrEditorApi && typeof node._herdrEditorApi.toggleFind === "function") {
        node._herdrEditorApi.toggleFind();
        return true;
      }
      if (!node.parentNode) break;
      node = node.parentNode;
    }
    const toolbar = parent && parent.querySelector && parent.querySelector(".herdr-editor-find");
    if (!toolbar) return false;
    if (toolbar.hidden) return openFind(parent);
    toolbar.hidden = true;
    syncFindToggleAria(parent, false);
    return true;
  }

  // IDE-review A5: cursor line:col readout. Returns null when the editor
  // does not expose a cursor (CodeMirror absent, fallback preview).
  function cursorPosition(api) {
    const view = api && api._view;
    if (!view || !view.state) return null;
    const head = view.state.selection.main.head;
    const line = view.state.doc.lineAt(head);
    return { line: line.number, col: head - line.from + 1 };
  }

  function positionText(position) {
    if (!position) return "";
    return `Ln ${position.line}, Col ${position.col}`;
  }

  function wirePositionReadout(parent, api) {
    if (!parent || !api) return;
    const readout = parent.querySelector(".herdr-editor-position");
    if (!readout) return;
    let last = null;
    const render = () => {
      const text = positionText(cursorPosition(api));
      if (text === last) return; // write-on-change: no DOM churn while idle
      last = text;
      readout.hidden = !text;
      readout.textContent = text;
    };
    render();
    const view = api._view;
    if (!view) return;
    // The view instance is recreated on re-render; stop tracking when it is
    // replaced so the next mount installs its own tracker.
    const track = () => {
      if (api._view !== view) return;
      render();
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(track);
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(track);
  }

  // IDE-review A5: goto-line. Uses the same shell prompt() the desktop
  // file tree already uses for rename, so no new modal plumbing; programmatic
  // callers pass a line number as `input`. Returns true when a jump happened.
  function gotoLine(parent, api, input) {
    const view = api && api._view;
    if (!view || !view.state) return false;
    const lineCount = view.state.doc.lines;
    let target = Number(input);
    if (input == null) {
      const answer = typeof prompt === "function" ? prompt(`Go to line (1-${lineCount})`, "") : null;
      if (answer == null) return false;
      target = Number(String(answer).trim());
    }
    if (!Number.isFinite(target)) return false;
    const lineNo = Math.max(1, Math.min(lineCount, Math.floor(target)));
    const line = view.state.doc.line(lineNo);
    if (api.selectRange) api.selectRange(line.from, line.from);
    return true;
  }

  function wireGotoShortcut(parent, api) {
    if (!parent || !api || !parent.addEventListener) return;
    if (parent.__herdrEditorGotoBound) return;
    parent.__herdrEditorGotoBound = true;
    const handler = (event) => {
      if (!event || event.defaultPrevented || event.altKey || event.shiftKey) return;
      const key = String(event.key || "").toLowerCase();
      if (key !== "g" || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      event.stopPropagation();
      gotoLine(parent, api);
    };
    parent.__herdrEditorGotoHandler = handler;
    parent.addEventListener("keydown", handler, true);
  }

  function editorHeaderHtml(opts, title) {
    if (opts.hideHeader) return "";
    return `<div class="herdr-editor-head"><strong>${esc(title)}</strong><span>${esc(languageFor(opts.path))}</span><button type="button" class="herdr-editor-find-toggle" title="Find / replace (Ctrl+F)" aria-label="Find / replace" aria-pressed="false" onclick="HerdrEditor.toggleFind(this.closest('.herdr-editor'))">⌕</button></div>`;
  }

  // IDE-review A1: headerless mounts (mobile preview/edit) previously had no
  // visible Find entry — the toolbar existed but only Ctrl/Cmd+F could open
  // it, which mobile keyboards cannot reach. Render a compact floating
  // toggle whenever the header is hidden and find is not disabled.
  // hideFindToggle suppresses just this floating button (the pane strip
  // owns a find control for the editor tab instead); the find toolbar
  // stays so openFind still has something to open.
  function findToggleHtml(opts) {
    if (!opts.hideHeader || opts.hideFind || opts.hideFindToggle) return "";
    return `<button type="button" class="herdr-editor-find-toggle herdr-editor-find-float" title="Find / replace" aria-label="Find / replace" aria-pressed="false" onclick="HerdrEditor.toggleFind(this.closest('.herdr-editor'))">⌕</button>`;
  }

  function wireFindToolbar(parent, api, opts) {
    const toolbar = parent && parent.querySelector && parent.querySelector(".herdr-editor-find");
    if (!toolbar || !api) return;
    const query = toolbar.querySelector(".herdr-editor-find-query");
    const replacement = toolbar.querySelector(".herdr-editor-replace-query");
    const matchCase = toolbar.querySelector(".herdr-editor-find-case");
    const regex = toolbar.querySelector(".herdr-editor-find-regex");
    const status = toolbar.querySelector(".herdr-editor-find-status");
    const readonly = opts.readonly !== false;
    let current = -1;
    let lastQuery = "";
    api.openFind = function () { return openFind(parent); };
    // History: an earlier unconditional Ctrl/Cmd+F binding (32b0a6a) was kept
    // alongside the option-aware handler added in ff3b8ff. Because it ran
    // first and never checked editorFindShortcutEnabled, the option was
    // silently ineffective in real browsers. The single option-aware
    // handler below is authoritative now.

    function options() {
      return { matchCase: !!(matchCase && matchCase.checked), regex: !!(regex && regex.checked) };
    }
    function persist() { saveFindOptions(options()); }
    function setStatus(text) { if (status) status.textContent = text || ""; }
    function showFind(focus) {
      toolbar.hidden = false;
      syncFindToggleAria(parent, true);
      if (focus !== false && query) {
        query.focus();
        if (query.select) query.select();
      }
    }
    function hideFind() {
      toolbar.hidden = true;
      syncFindToggleAria(parent, false);
      if (query) query.value = "";
      current = -1;
      lastQuery = "";
      setStatus("");
    }
    function toggleFind(focus) {
      if (toolbar.hidden) showFind(focus !== false);
      else hideFind();
    }
    api.showFind = showFind;
    api.hideFind = hideFind;
    api.toggleFind = toggleFind;
    function handleFindShortcut(event) {
      const key = String(event.key || "").toLowerCase();
      if (key !== "f" || (!event.metaKey && !event.ctrlKey) || event.altKey) return;
      if (!editorFindShortcutEnabled()) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.stopImmediatePropagation) event.stopImmediatePropagation();
      if (toolbar.hidden) { showFind(true); return; }
      // Toggle guard: Ctrl/Cmd+F while the query itself has focus re-selects
      // it (browser find-bar behavior) instead of hiding the toolbar
      // mid-typing; any other focus closes it.
      const queryFocused = !!(query && typeof document !== "undefined" && document.activeElement === query);
      if (queryFocused) {
        if (query.focus) query.focus();
        if (query.select) query.select();
        return;
      }
      hideFind();
    }
    if (parent.addEventListener) {
      if (parent._herdrEditorFindShortcutHandler && parent.removeEventListener) {
        parent.removeEventListener("keydown", parent._herdrEditorFindShortcutHandler, true);
      }
      parent._herdrEditorFindShortcutHandler = handleFindShortcut;
      parent.addEventListener("keydown", handleFindShortcut, true);
    }
    function select(range) {
      if (!range) return;
      // The find query owns the keyboard while the toolbar is open: every
      // choose() repaints the selection, and a plain selectRange focuses the
      // CodeMirror content, so the second keystroke landed in the document
      // instead of the query. keepFocus paints the selection without the
      // focus move; the input keeps every keystroke.
      if (api.selectRange) api.selectRange(range.from, range.to, { keepFocus: true });
    }
    // IDE-review D3: findRanges scanned the full document text on every
    // keystroke, prev/next click and replace recompute, even when neither the
    // query nor the document had changed. Memoize the last scan keyed by
    // (query, matchCase, regex, text) so repeat navigation costs O(1).
    let lastScan = null;
    function matches() {
      const value = query ? query.value : "";
      const opts = options();
      const text = api.getValue();
      if (lastScan && lastScan.text === text && lastScan.query === value && lastScan.matchCase === opts.matchCase && lastScan.regex === opts.regex) {
        return lastScan.result;
      }
      const result = findRanges(text, value, opts);
      if (result.error) setStatus(result.error);
      const combined = Object.assign({ query: value }, result);
      lastScan = { text, query: value, matchCase: opts.matchCase, regex: opts.regex, result: combined };
      return combined;
    }
    function choose(direction) {
      const result = matches();
      if (result.error) return null;
      if (!result.query) { setStatus(""); return null; }
      if (!result.ranges.length) { current = -1; setStatus("No matches"); return null; }
      if (result.query !== lastQuery) current = direction < 0 ? 0 : -1;
      lastQuery = result.query;
      current = (current + direction + result.ranges.length) % result.ranges.length;
      const range = result.ranges[current];
      select(range);
      setStatus(`${current + 1}/${result.ranges.length}`);
      return range;
    }
    function replaceCurrent() {
      if (readonly) return;
      const range = current >= 0 ? matches().ranges[current] : choose(1);
      if (!range || !api.replaceRange) return;
      // Same keepFocus contract as select(): the replace button belongs to
      // the toolbar, so the edit lands without moving the keyboard out of it.
      api.replaceRange(range.from, range.to, replacement ? replacement.value : "", { keepFocus: true });
      current = Math.max(-1, current - 1);
      choose(1);
    }
    function replaceAll() {
      if (readonly) return;
      const value = query ? query.value : "";
      const optsNow = options();
      const regexValue = buildSearchRegex(value, optsNow);
      if (!regexValue) return;
      if (regexValue.error) { setStatus(`Invalid regex: ${regexValue.error}`); return; }
      const text = api.getValue();
      const repl = replacement ? replacement.value : "";
      const next = optsNow.regex ? text.replace(regexValue, repl) : text.replace(regexValue, () => repl);
      if (next === text) { setStatus("No matches"); return; }
      api.setValue(next);
      current = -1;
      setStatus("Replaced all");
    }
    if (query) {
      query.addEventListener("input", () => { current = -1; choose(1); });
      query.addEventListener("keydown", (event) => {
        if (event.key === "Enter") { event.preventDefault(); choose(event.shiftKey ? -1 : 1); }
        if (event.key === "Escape") {

          event.preventDefault();
          if (query.value) { query.value = ""; current = -1; setStatus(""); }
          else hideFind();

        }
      });
    }
    if (matchCase) matchCase.addEventListener("change", () => { persist(); current = -1; choose(1); });
    if (regex) regex.addEventListener("change", () => { persist(); current = -1; choose(1); });
    const prev = toolbar.querySelector(".herdr-editor-find-prev");
    const next = toolbar.querySelector(".herdr-editor-find-next");
    const one = toolbar.querySelector(".herdr-editor-replace-one");
    const all = toolbar.querySelector(".herdr-editor-replace-all");
    // Clicking a toolbar button moves focus onto the button itself; put it
    // back on the query so typing and Enter keep driving the find.
    function refocusQuery() {
      if (query && typeof query.focus === "function") query.focus();
    }
    if (prev) prev.addEventListener("click", () => { choose(-1); refocusQuery(); });
    if (next) next.addEventListener("click", () => { choose(1); refocusQuery(); });
    if (one) one.addEventListener("click", () => { replaceCurrent(); refocusQuery(); });
    if (all) all.addEventListener("click", () => { replaceAll(); refocusQuery(); });
  }

  function create(options) {
    const opts = options || {};
    let parent = opts.parent;
    if (!parent) return null;
    applyEditorByteCaps(opts);
    if (markdownPreviewEnabled(opts)) {
      parent.innerHTML = markdownPreviewHtml(opts);
      return createMarkdownPreview(opts);
    }
    const readonly = opts.readonly !== false;
    let editor = null;
    let destroyed = false;

    const api = {
      getValue() {
        if (editor && editor.getValue) return editor.getValue();
        const node = parent.querySelector("textarea");
        return node ? node.value : String(opts.content || "");
      },
      setValue(value) {
        if (editor && editor.setValue) {
          editor.setValue(value);
          return;
        }
        opts.content = String(value == null ? "" : value);
        parent.innerHTML = readonly ? previewHtml(opts) : editHtml(opts);
        wireFindToolbar(parent, api, opts);
      },
      selectRange(from, to, opts) {
        if (editor && editor.selectRange) {
          editor.selectRange(from, to, opts);
          return;
        }
        const node = parent.querySelector("textarea") || parent.querySelector(".herdr-editor-code");
        if (node && typeof node.setSelectionRange === "function") {
          if (!opts || !opts.keepFocus) node.focus();
          node.setSelectionRange(from, to);
        }
      },
      replaceRange(from, to, value, opts) {
        if (editor && editor.replaceRange) {
          editor.replaceRange(from, to, value, opts);
          return;
        }
        const current = api.getValue();
        api.setValue(current.slice(0, from) + String(value == null ? "" : value) + current.slice(to));
        if (opts.onChange) opts.onChange(api.getValue());
      },
      // Expose the underlying CodeMirror view (if present) so integrations
      // like the LSP diagnostics list can compute line positions. The API is
      // stable while the lazy CodeMirror mount replaces the implementation.
      get _view() { return editor && editor.view ? editor.view : null; },
      attach(nextParent) {
        if (!nextParent || destroyed) return;
        if (parent && parent !== nextParent && parent._herdrEditorApi === api) delete parent._herdrEditorApi;
        parent = nextParent;
        parent._herdrEditorApi = api;
      },
      destroy() {
        destroyed = true;
        if (editor && editor.destroy) editor.destroy();
        editor = null;
        if (parent._herdrEditorApi === api) delete parent._herdrEditorApi;
        parent.innerHTML = "";
      },
    };

    function notifyReady() {
      if (typeof opts.onReady === "function") {
        try { opts.onReady(api); } catch (_) {}
      }
    }

    function renderFallback() {
      if (destroyed || parent._herdrEditorApi !== api) return;
      parent.innerHTML = readonly ? previewHtml(opts) : editHtml(opts);
      const textarea = parent.querySelector("textarea");
      if (textarea && opts.onChange) textarea.addEventListener("input", () => opts.onChange(textarea.value));
      wireFindToolbar(parent, api, opts);
      notifyReady();
    }

    function mountCodeMirror(value) {
      if (destroyed || !window.HerdrCodeMirror || !window.HerdrCodeMirror.create) return false;
      parent.innerHTML = codeMirrorShellHtml(Object.assign({}, opts, { content: value }));
      const mount = parent.querySelector(".herdr-editor-mount");
      if (mount) mount.innerHTML = "";
      editor = window.HerdrCodeMirror.create(Object.assign({}, opts, { content: value, parent: mount }));
      parent._herdrEditorApi = api;
      wireFindToolbar(parent, api, opts);
      wirePositionReadout(parent, api);
      wireGotoShortcut(parent, api);
      notifyReady();
      return true;
    }

    parent.innerHTML = codeMirrorShellHtml(opts);
    parent._herdrEditorApi = api;
    wireFindToolbar(parent, api, opts);

    if (window.HerdrCodeMirror && window.HerdrCodeMirror.create) {
      mountCodeMirror(api.getValue());
      return api;
    }

    ensureCodeMirror()
      .then(() => {
        if (destroyed || parent._herdrEditorApi !== api) return;
        if (!mountCodeMirror(api.getValue())) renderFallback();
      })
      .catch(() => renderFallback());
    return api;
  }

  function codeMirrorShellHtml(opts) {
    const title = opts.path || (opts.readonly === false ? "Editor" : "Preview");
    const head = editorHeaderHtml(opts, title);
    const readout = gotoReadoutHtml(opts);
    return `<div class="herdr-editor cm">${head}${byteCapNoticeHtml(opts)}${readout}${findToggleHtml(opts)}${findToolbarHtml(opts)}<div class="herdr-editor-mount"><div class="herdr-editor-loading">Loading editor…</div></div></div>`;
  }

  // IDE-review A5: a small floating "Ln x, Col y" readout for mounts
  // without a header (desktop file browser panes hide the header). Only
  // rendered when CodeMirror is available: the fallback textarea/preview
  // shells have no cursor position to report.
  function gotoReadoutHtml(opts) {
    if (!opts.hideHeader) return "";
    if (!(window.HerdrCodeMirror && window.HerdrCodeMirror.create)) return "";
    return `<span class="herdr-editor-position" hidden></span>`;
  }

  function isMarkdownPath(path) {
    const ext = String(path || "").split(".").pop().toLowerCase();
    return ext === "md" || ext === "markdown";
  }

  function markdownPreviewHtml(opts) {
    const head = editorHeaderHtml(opts, opts.path || "Preview");
    return `<div class="herdr-editor readonly herdr-markdown-preview">${head}${byteCapNoticeHtml(opts)}${findToggleHtml(opts)}${findToolbarHtml(opts)}<div class="herdr-markdown-preview-mount"></div></div>`;
  }

  function markdownPreviewEnabled(opts) {
    if (opts.readonly === false) return false;
    if (opts.markdownPreview === false) return false;
    if (opts.markdownPreview === true) return isMarkdownPath(opts.path);
    return isMarkdownPath(opts.path);
  }

  function createMarkdownPreview(opts) {
    let parent = opts.parent;
    const api = {
      getValue() { return String(opts.content || ""); },
      setValue(value) {
        opts.content = String(value == null ? "" : value);
        const mount = parent && parent.querySelector && parent.querySelector(".herdr-markdown-preview-mount");
        if (mount && window.HerdrMarkdownPreview) window.HerdrMarkdownPreview.renderInto(mount, opts.content);
      },
      selectRange() {},
      replaceRange() {},
      attach(nextParent) {
        if (!nextParent) return;
        if (parent && parent !== nextParent && parent._herdrEditorApi === api) delete parent._herdrEditorApi;
        parent = nextParent;
        parent._herdrEditorApi = api;
      },
      destroy() { if (parent._herdrEditorApi === api) delete parent._herdrEditorApi; parent.innerHTML = ""; },
    };
    parent._herdrEditorApi = api;
    wireFindToolbar(parent, api, opts);
    const mount = parent.querySelector(".herdr-markdown-preview-mount");
    if (mount && window.HerdrMarkdownPreview) window.HerdrMarkdownPreview.renderInto(mount, opts.content || "");
    if (typeof opts.onReady === "function") {
      try { opts.onReady(api); } catch (_) {}
    }
    return api;
  }

  // Follows the existing too-large preview surface (previewHtml): one
  // .herdr-editor-too-large block with a file-browser-empty hint line.
  function byteCapNoticeHtml(opts) {
    if (!opts.byteCapNotice) return "";
    return `<div class="herdr-editor-too-large"><div class="file-browser-empty">${esc(opts.byteCapNotice)}</div></div>`;
  }

  // Oversized files flip to a truncated read-only preview before any mount
  // path runs, so CodeMirror, the fallback textarea and markdown preview all
  // see the same capped opts.
  function applyEditorByteCaps(opts) {
    const content = String(opts.content || "");
    const bytes = typeof opts.size === "number" ? opts.size : getUtf8ByteLength(content);
    if (bytes <= EDITOR_MAX_BYTES) return;
    const cut = getUtf8ChunkEndIndex(content, EDITOR_TRUNCATED_PREVIEW_BYTES);
    opts.content = content.slice(0, cut.index);
    opts.readonly = true;
    opts.lineNumbers = false;
    opts.byteCapNotice = `File is ${formatBytes(bytes)}, over the ${formatBytes(EDITOR_MAX_BYTES)} editor cap. Opened read-only, showing the first ${formatBytes(EDITOR_TRUNCATED_PREVIEW_BYTES)}.`;
  }

  function previewHtml(opts) {
    const content = String(opts.content || "");
    const head = editorHeaderHtml(opts, opts.path || "Preview");
    const lineNumbers = opts.lineNumbers !== false;
    const lines = numberedPreviewHtml(content, opts);
    if (lines === null) {
      const sizeHint = typeof opts.size === "number" ? ` (${formatBytes(opts.size)})` : "";
      return `<div class="herdr-editor readonly">${head}${byteCapNoticeHtml(opts)}${findToggleHtml(opts)}${findToolbarHtml(opts)}<div class="herdr-editor-too-large"><div class="file-browser-empty">File too large for the fallback preview${sizeHint}. Use the editor view.</div></div>`;
    }
    const code = lines || `<pre class="herdr-editor-code"><code>${highlight(content, opts.path)}</code></pre>`;
    return `<div class="herdr-editor readonly${lineNumbers ? " with-line-numbers" : ""}">${head}${byteCapNoticeHtml(opts)}${findToggleHtml(opts)}${findToolbarHtml(opts)}${code}</div>`;
  }

  function formatBytes(value) {
    const size = Number(value) || 0;
    if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
    if (size >= 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${size} B`;
  }

  // Returns the numbered-preview markup, or null when the file is too large
  // to build client-side and no backend-prebuilt HTML was provided.
  function numberedPreviewHtml(content, opts) {
    const useLineNumbers = (opts && opts.lineNumbers) !== false;
    const prebuilt = opts && opts.linesHtml;
    if (useLineNumbers) {
      if (prebuilt && prebuilt.gutter != null && prebuilt.code != null) {
        return `<div class="herdr-editor-numbered-code"><pre class="herdr-editor-lines" aria-hidden="true">${prebuilt.gutter}</pre><pre class="herdr-editor-code"><code>${prebuilt.code}</code></pre></div>`;
      }
      const bytes = (opts && opts.size) || content.length;
      if (bytes > MAX_CLIENT_NUMBERED_PREVIEW_BYTES) return null;
      const lines = String(content || "").split("\n");
      const gutter = lines.map((_, index) => `<span>${index + 1}</span>`).join("");
      const code = lines.map((line) => highlight(line, opts.path)).join("\n");
      return `<div class="herdr-editor-numbered-code"><pre class="herdr-editor-lines" aria-hidden="true">${gutter}</pre><pre class="herdr-editor-code"><code>${code}</code></pre></div>`;
    }
    return "";
  }

  function editHtml(opts) {
    const head = editorHeaderHtml(opts, opts.path || "Editor");
    return `<div class="herdr-editor">${head}${findToggleHtml(opts)}${findToolbarHtml(opts)}<textarea${globalThis.HerdrAppHelpers ? globalThis.HerdrAppHelpers.inputAttrs("done") : " spellcheck=\"false\""}>${esc(opts.content || "")}</textarea></div>`;
  }

  function ensureCodeMirror() {
    if (window.HerdrCodeMirror && window.HerdrCodeMirror.create)
      return Promise.resolve(window.HerdrCodeMirror);
    if (codeMirrorPromise) return codeMirrorPromise;
    codeMirrorPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.async = true;
      script.src = "/assets/vendor/codemirror.js";
      script.onload = () => resolve(window.HerdrCodeMirror || null);
      script.onerror = () => reject(Error("Failed to load CodeMirror"));
      document.body.appendChild(script);
    });
    return codeMirrorPromise;
  }

  window.HerdrEditor = { create, highlight, languageFor, ensureCodeMirror, findRanges, editorFindShortcutEnabled, openFind, toggleFind, isMarkdownPath, markdownPreviewEnabled, gotoLine, cursorPosition, getUtf8ByteLength, getUtf8ChunkEndIndex, EDITOR_MAX_BYTES, EDITOR_TRUNCATED_PREVIEW_BYTES };
})();
