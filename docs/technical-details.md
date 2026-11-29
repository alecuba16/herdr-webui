# Technical details

This document records implementation decisions, feature behavior, settings, and performance boundaries for Herdr WebUI.

## Architecture

Herdr WebUI is a Rust Axum server with embedded static assets. The browser connects to Herdr through HTTP and WebSocket endpoints exposed by the WebUI process.

```mermaid
flowchart LR
  Browser[Browser UI] --> WebUI[Rust WebUI server]
  WebUI --> Builtin[Built-in backend]
  WebUI --> Herdr[External Herdr backend]
  Builtin --> Pty[portable-pty terminals]
  Builtin --> Git[git CLI]
  WebUI --> FS[workspace filesystem]
  Browser --> Assets[embedded /assets routes]
  TUI[herdr-webui-tui] --> Client[backend_client]
  Client --> BuiltinSockets[Built-in control + terminal sockets]
  BuiltinSockets --> Builtin
```

The built-in backend is the default runtime for new settings. External Herdr stays as a compatibility backend selected through settings or CLI flags. Both backends flow through the WebUI server adapter so browser code can keep one high-level API.

The session manager adds a per-request backend target on top of the global default. Browser HTTP calls include `x-herdr-backend: builtin|external-herdr`; terminal and event WebSockets include `backend=builtin|external-herdr` query data because browsers cannot set custom WebSocket headers. The server still owns routing: external targets resolve to Herdr config sockets, built-in targets resolve to WebUI built-in socket namespaces and lazily start a built-in backend handle when launched.

Disabled backends are never silently rerouted to. A request or WebSocket that targets a backend disabled in server settings is rejected with a clear `400 backend type is disabled in settings` error instead of falling back; routing helpers (`backend_target_for_*`) filter disabled targets and resolve to the server's configured default only when the request carries no explicit target. `/api/versions`, `/api/sessions`, and `/api/server-settings` responses include `enabled_backends` plus the server's configured `default_backend`, and every connected `/ws/events` socket receives a one-shot `server_settings_changed` broadcast (carrying the same two fields) whenever settings are saved, so open tabs retarget and stop offering a backend that was disabled mid-session without a page reload. Browser tabs validate their pinned backend against `enabled_backends` and cycle their events WebSocket after retargeting so the reconnect targets an enabled backend. The events socket itself stays open when its backend subscription fails (for example an external daemon that is down) and retries `events.subscribe` with a 1s-to-30s backoff, resetting after a stream stays healthy for 10s, because it also carries server-level frames such as `server_settings_changed` and LSP diagnostics that must not die with the backend.

### Built-in backend architecture

- `src/builtin_backend.rs` owns built-in runtime state: workspaces, tabs, panes, terminals, agent metadata, worktree helpers, local socket listeners, request dispatch, agent identity detection, and built-in screen status detection.
- `src/builtin_events.rs` owns the built-in event hub and pane event context. This keeps publish/subscribe fan-out separate from backend request handling and terminal PTY code.
- The user-facing hierarchy is workspace/worktree -> panel. Internally, panels are represented as tabs, and each tab currently owns a root pane and terminal so future split/layout work can reuse the Herdr-shaped protocol. Display numbers are scoped by level: workspace numbers are unique across workspaces, tab/panel numbers restart inside each workspace, and pane numbers restart inside each tab. Entity IDs remain globally unique and opaque.
- Every opened workspace/worktree owns at least one panel with a live shell. This mirrors external Herdr, whose `worktree.open` and `workspace.create` always produce a tab with a root pane and whose close paths remove the workspace when the last pane closes; a panel-less workspace is not representable in either backend. Built-in `worktree.open` implements Herdr's already-open semantics: it matches the canonicalized checkout path against open workspaces, focuses the existing workspace and returns `already_open: true` when found, and creates a fresh workspace with one panel otherwise. A supplied `label` renames the already-open workspace, matching external Herdr.
- Built-in control requests are newline-delimited JSON. Supported methods include `ping`, `session.snapshot`, workspace/tab/pane CRUD basics, `pane.read`, `agent.list/start`, and worktree list/open/create.
- Built-in terminal attach uses `src/protocol.rs` frames over a separate local socket. The protocol supports attach, ANSI output, input, paste, resize, detach, and server shutdown frames. Every attach replays the terminal tail (the ring buffer head within the teardown grace window, full backend history after), so a client must clear its surface before opening the socket or every re-attach appends a duplicate copy: the primary shell does this in `resetTerminalConnection(true)`, aux pane surfaces in `src/assets/desktop/app_js/pane_terminals.js` `attachSocket` (same wterm instance kept across park and return, buffer cleared, replay repaints once).
- The browser adapter in `src/main.rs` chooses sockets from the effective backend target. Without an explicit target it follows `backend_mode`; with `x-herdr-backend` or `backend=` query data it routes that request to the selected built-in or external Herdr session. Built-in mode must not accidentally route `/ws/events` or `/ws/terminal` to external Herdr session sockets, and external Herdr selections must still work from a WebUI process whose default is built-in.
- Built-in sessions are stored in a small handle registry keyed by session name. The registry keeps each in-process built-in backend alive while it is running and allows the browser WebUI and TUI/smoke clients to attach in parallel. Closing a built-in session removes its handle; the handle drop unblocks socket listeners and cleans sockets.
- Built-in sessions journal their workspace set to `session-journal.json` in the canonical `<settings>/builtin/<session>/` directory (never the hashed `/tmp` socket-fallback dir) on every structural mutation: `publish_event` treats a `.mutated` suffix on the event name as the structural marker (stripped from the wire event), sets a dirty flag, and `handle_request` persists after the response once the data lock is released (some publishers fire the event under the lock). `atomic_write` fsyncs the payload before the rename and the parent directory after it. `BuiltinBackendHandle::start` replays the journal before the listeners bind: workspace rows are created in journal order, then shell tabs spawn in parallel across workspaces (bounded 8 workers, one workspace per worker so tab order is preserved), so a server restart recovers the workspaces for every client with zero extra round-trips. Vanished checkouts are skipped during replay, agent tabs stay closed, and explicit closes delete the journal (closed means closed; the default session slot deletes the file too even though its directory survives).
- Session close is final for panel tab data too (`src/workspace_panes_store.rs` `cleanup_session_entry`): the `panes-<session>.json` sidecar (each panel's tab ids) and the warm in-memory store entry drop with the session dir, so a same-name relaunch starts from the seed tree instead of resurrecting panels that point at dead tabs. The default slot keeps its sidecar so a fresh default boot keeps the empty rail shape. `POST /api/session/cleanup` additionally sweeps orphaned sidecars whose backing session dir is fully gone (no builtin dir, no live socket, no warm store entry, not `default`) and reports them in `swept_orphans`; protection is name-mapped rather than pattern-matched because the sidecar sanitizer drops dots, so a running dotted session `a.b` owns `panes-a_b.json` and pins that file across the sanitizer, as do live registry names, warm store entries, and any session dir the sweep can still see (including a `/tmp` socket-fallback dir). Only sanitized-canonical file names are sweep candidates: a name that is not its own sanitized form can belong to a raw session name and always survives.
- Built-in sessions do not seed a default workspace during `BuiltinState::new`. A fresh backend socket returns an empty `session.snapshot`; UI surfaces must handle zero workspaces and use `default_folder` for Files, Git, and workspace/worktree pickers until the user explicitly opens or creates a workspace. Client-side default-folder resolution prefers the browser `explorationDefaultDirectory` option over the server `default_folder` setting; the desktop app bundle exports `defaultFolderPath()` on `window` so the separately served directory picker and Git UI resolve the same value.
- `GET /api/session-snapshot?workspace_id=` narrows the returned tabs/panes to one workspace. The response also carries derived maps computed from the unfiltered arrays before the filter runs: `workspaces_by_id` replaces the clients' `Object.fromEntries(workspaces.map(...))`, `workspace_counts` (`{id: {tabs, panes}}`) replaces their per-workspace tab/pane loops, `tab_labels_by_id` keeps every tab's id-to-label pair (the agents list names panels whose rows the filter dropped), and `tabs_by_id`/`panes_by_id` keep the full rows so the cross-workspace pane tree resolves bare tab ids the filter dropped (tab map is id-to-row; pane map is id-to-rows because panes share tab ids). Clients fall back to local derivation when the maps are absent (older servers, legacy multi-call path). The same enrichment path parses blame, git log rows, side-by-side diff pairing, markdown outlines, and worktree workmeta server-side. Embedded asset responses carry an ETag with `If-None-Match` 304 revalidation, and the conversation endpoint serves a weak ETag (with `Cache-Control: no-store`) so lens polls collapse to 304 when nothing changed.
- Recent-workspace and workspace-order state lives server-side: `GET/POST /api/recent-workspaces` lists and records opened workspaces/worktrees, `POST /api/recent-workspaces/clear` and `POST /api/recent-workspaces/remove` manage entries, and `GET/PUT /api/workspace-order` persists the shared drag-and-drop workspace order in `webui-settings.json`. `GET /api/versions` also reports `fzf_available`, the boot-time `fzf --version` probe result the path-search ranker and the Settings search hint read.
- Notes are server-owned with hard caps (`src/notes.rs`): at most 200 notes, 200-character titles, 32 KiB of content per note, persisted to the `notes.json` sidecar next to `webui-settings.json` with atomic writes, and every mutation fans a `notes_changed` snapshot over the events socket. Routes: `GET/POST /api/notes`, `PUT/DELETE /api/notes/{note_id}`, `POST /api/notes/clear`.
- `GET /api/panes/{pane_id}/prompt` returns the server-side parse of a pane's question dialog (same tail source and parser the server already runs for the web prompt card). HTTP-only; reserved for the prompt-card parity work that will consume it.
- `pane.read` returns terminal text after common TUI rewrites: carriage return, clear-line/display, cursor movement, OSC title skipping, and ANSI/control stripping. This keeps cleared Jcode toolbars/status cards from becoming stale plain text. The optional `format=screen` param (built-in backend) applies the same rewrites as a VT screen emulation over a bounded scrollback tail instead of a plain strip, so fullscreen-TUI panes (jcode, claude) replay into their composed screen rows; the herdr-webui TUI requests it for pane previews and split tiles. The default `format=text` keeps the historical strip shape for API consumers that need verbatim stream text. The response's `read.format` reports which shape was served.
- Agent detection first inspects known argv labels, then scans terminal child process trees with a short process-table cache, then falls back to terminal-screen markers. The screen fallback mirrors Herdr screen-manifest rules for visible `blocked`, `working`, and `idle` states in Amp, Antigravity, Claude, Claurst, Cline, Codex, Cursor, Devin, Droid, Gemini, GitHub Copilot, Grok, Hermes, Jcode, Kilo, Kimi, Kiro, Maki, OpenCode, Pi, Qoder CLI, and Qwen. Jcode status follows the Herdr `jcode-support` manifest bottom-line rules plus active background-task markers so running tasks remain `working` even when an input prompt is visible. Jcode detection supports variants through `src/builtin_detection/jcode.rs`: vanilla jcode (upstream `master`) and the info_fields variant (`fix/info_fields` branch Overview panel), selected by the persisted `JcodeDetectionVariant` setting (`auto` default, `vanilla`, `info_fields`; `alecuba16` remains as a legacy alias for older settings files). TEMPORARY: the selector exists only while the jcode branches diverge, and merges back into a single detector once jcode ships a final output format. The built-in backend also captures jcode OSC 9 payloads (`jcode:working`, `jcode:blocked`, `jcode:idle`, emitted only by the herdr_detectable jcode branch, not jcode master) as a structured side-channel that takes precedence over screen-scrape. Payloads are retained without a TTL for the pane lifetime (agents on this channel emit on state change only); staleness is handled structurally, by resetting the tracker on terminal exit, so a crashed agent does not freeze a status. The payload prefix identifies the agent even through wrapper scripts that hide the binary name. On terminal exit the tracker is reset and a final `done` status is published so stale screen-scrape patterns in the scrollback do not keep the pane stuck in `working` or `idle`. Jcode's own status on master rides on the terminal title (` · work ~<dur>` while a turn runs, ` · last ~<dur>` after it finished; the `last` suffix maps to `idle` in the OSC title rules) plus the screen-scrape fallback.
- Both backends refresh through `events.subscribe`. Built-in sessions publish Herdr-shaped JSON events through an in-process event hub (workspace, tab, pane, worktree, and agent status mutations); external Herdr sessions use their backend subscription stream. The legacy 5s snapshot polling branch is deleted. When the backend subscription itself fails (external daemon down, backend restarting), the `/ws/events` socket stays open and retries the subscription with backoff instead of closing, so server-level frames (`server_settings_changed`, LSP diagnostics) keep flowing to connected tabs.
- Status detection stays backend-core owned, not WebSocket-owned. PTY/process/status detectors publish internal state-change events, then WebSocket, TUI, and smoke clients consume through backend/client APIs. This keeps TUI/headless clients first-class and keeps status tests independent from browser transport.
- browser terminal query replies pass through to the PTY like on a native terminal. Native terminals answer OSC 10/11 color queries internally, and browser terminal renderers expose those responses through `onData`; forwarding them lets terminal apps detect the WebUI theme (light/dark) the standard way. Mouse-report filtering remains frontend input sanitation.
- Destructive operations stay explicit. `worktree.remove` resolves the checkout path, tears down open workspaces rooted there, and emits `worktree.removed` with the dropped `workspace_ids`; the desktop Git cleanup flow keeps its safe-then-force retry behind a confirmation modal.

### TUI/client modularity

The TUI is intentionally separated from backend internals:

- `src/backend_client.rs` is the reusable client boundary. It knows socket paths, JSON request/response wrapping, terminal frame IO, and error types. It does not render UI.
- `src/tui/` owns the TUI: `mod.rs` (app state, refresh flow, screens), `model.rs` (DTOs and backend snapshot parsing), `keys.rs` (key mapping and prefix state machine), `lens.rs`, `search.rs` (palette), `theme.rs`, `web_api.rs` (WebUI HTTP API client), `panels/` (files/git screens), `render/` (Ratatui widgets), `sessions/` (session manager overlay), `terminal/` (attach, input, styled ANSI SGR parsing for color spans, with parser tests), and `workspace/`. It consumes `BackendClient` and backend JSON, but does not know `BuiltinBackendInner` internals.
- `src/bin/herdr-webui-tui.rs` is a thin binary shell for CLI parsing, terminal raw mode, the event loop, and the live terminal reader/writer thread.
- Terminal text parsing is split by responsibility. `src/terminal_text.rs` provides shared plain-text terminal rewrite handling for backend snapshots, consumed by the TUI. TUI regression coverage lives under `src/tui/tests/` and the per-module `tests.rs` files, kept out of the production modules.
- TUI theme selection is isolated in `src/tui/theme.rs`. The CLI accepts `dark`, `light`, or `system`, with `system` querying the terminal background before raw mode and falling back to dark for unsupported terminals or non-interactive smoke runs.
- This separation keeps SOLID boundaries: backend runtime has one reason to change, client transport has one reason to change, TUI state/rendering has one reason to change, and the binary only wires them together.
- New TUI features should add typed wrappers to `BackendClient` before adding UI controls. Avoid calling built-in backend internals from `src/tui/` or the binary.
- Herdr-like feature parity should be implemented as original UI/controller code over this client layer, not by copying Herdr source.

### Backend responsibilities

- Serve embedded HTML, CSS, JavaScript, fonts, and icons from `src/assets.rs` and `src/main.rs` routes.
- Validate file paths before reading or writing.
- List file explorer entries and file search results.
- Calculate Git status for files and directories before sending file tree data.
- Run Git UI operations, diffs, comparisons, cleanup scans, and worktree operations.
- Proxy terminal/session protocol messages to compatible Herdr versions.

### Frontend responsibilities

- Render panes, tabs, sidebars, file trees, editor surfaces, terminal surfaces, and modals.
- Store browser-local UI options in `localStorage`.
- Preserve transient panel state while workspaces/worktrees stay open.
- Keep CodeMirror editable/locked behavior consistent.
- Load shared modules once through `app_boot.js`.

## Static asset model

The Rust binary embeds assets with `include_str!` or `include_bytes!`. Public routes are explicit, for example:

- `/assets/app-boot.js`
- `/assets/shared/core.js`
- `/assets/shared/http.js`
- `/assets/shared/attention.js`
- `/assets/shared/colors.css`
- `/assets/shared/content-search.css`
- `/assets/shared/file-icons.js`
- `/assets/shared/file-icons.css`
- `/assets/shared/file-tree.js`
- `/assets/shared/file-content-search.js`
- `/assets/shared/workspace-search.js`
- `/assets/vendor/codemirror.js`, lazy-loaded by the editor module on first use
- `/assets/shared/editor.js`
- `/assets/vendor/wterm.js`
- `/assets/vendor/wterm.css`
- `/assets/vendor/ghostty-vt.wasm`
- `/assets/shared/terminal-fit.js`
- `/assets/shared/terminal-adapter.js`
- `/assets/shared/terminal-scroll.js`, compatibility shim only for cached older boot scripts
- desktop assets under `/assets/desktop/...`
- mobile assets under `/assets/mobile/...`

`app_boot.js` loads layout CSS, then shared color tokens, shared icon CSS, shared content-search CSS, shared JS, and finally layout-specific JS. File icon data is a shared module loaded before `file-tree.js`, so desktop and mobile use the same mappings. Content-search and workspace-search helpers are also shared, with desktop and mobile owning only controller state and backend calls.

## File explorer

### Search with folder context

When searching files or folders from the header search, the UI does not flatten matching paths into a pathless list. It rebuilds the parent directory chain for each match. This keeps the path visible without requiring the full tree to stay expanded.

### Git status propagation

The backend runs one Git porcelain status scan per refresh, maps changed paths, then propagates status to parent folders.

Priority:

1. Deleted or missing paths -> red.
2. Modified, renamed, copied, type changed, conflicted -> yellow.
3. Added or untracked -> green.

The priority is monotonic while walking parents. A parent folder keeps the highest-priority child status. Refresh retriggers calculation from current Git state.

### Why backend calculation

Git status and path propagation depend on repository state, ignore rules, renames, untracked files, and deleted paths. Doing it in Rust avoids browser-side tree scans, avoids duplicate desktop/mobile logic, and returns ready-to-render entries.

### Workspace/worktree state

File explorer state is cached per open workspace/worktree identity. It preserves:

- selected file,
- search selections and last opened result,
- content-search result tab state,
- split pane sizes,
- editing mode,
- unsaved edit draft,
- dirty flag.

When a workspace or worktree closes, the cached state is forgotten. Async file fetches write back to the captured workspace state, so switching panels does not corrupt another workspace panel.

### Folder picker UX

Desktop file browser and the folder picker both use the shared `file-tree.js` current-directory row for the active folder and its `↑ Up` control. This avoids a separate `dir up` tree row that looked like content and behaved inconsistently. The visible picker actions intentionally expose Home and Select only; absolute paths are still supported when typed/pasted, but the UI does not encourage jumping to `/` over the configured default folder.

### Unified header search

The header search is the single search entry point on desktop and mobile. It can render these collapsible sections in a configurable order:

- workspaces/worktrees/repos/agents/panels from browser state, shown only after a non-empty query,
- file names for the focused workspace/worktree from backend tree search,
- folder names for the focused workspace/worktree from backend tree search,
- file-content matches for the focused workspace/worktree from backend content search.

Workspace/worktree matching uses repo names/keys/roots, tags/labels, branch names, panel names, workspace labels, agent names, and IDs. An empty search does not show workspace/worktree rows, avoiding a noisy unfiltered list.

`src/assets/shared/workspace_search.js` owns shared settings normalization, backend request helpers, parent-aware tree rendering for path results, content-result picker rendering, and match highlighting. Desktop `src/assets/desktop/search.js` and mobile `src/assets/mobile/app.js` own only controller state, keyboard/touch handling, and opening selected results. If a section is disabled in Settings, the controller does not request that data.

Keyboard behavior:

- prefix then `/` or the header magnifier opens search,
- arrows move through visible results,
- Enter opens the selected target, path result, or content match,
- Esc closes search,
- `Alt+F` selects the file-name section,
- `Alt+D` selects the folder-name section,
- `Alt+1`, `Alt+2`, and `Alt+3` toggle the workspaces, files, and content sections,
- `Alt+↑` and `Alt+↓` request more content context above or below the selected content match.

Opening a content match calls the file browser with path, line, and query highlight data. The file opens in the same CodeMirror surface used by normal file views (editable by default, with a lock toggle for read-only) and scrolls to the matched line when supported.

### Content search

Content search uses backend-owned repository traversal and matching. Results render in the unified header search and in the file explorer content-result renderer when a dedicated content panel is needed. Routes:

- `GET /api/file-browser/file?render=lines`: same file response plus
  `lines_gutter_html` / `lines_code_html` - the numbered read-only fallback
  preview markup, escaped and joined once in Rust so the browser injects it
  directly. Client-side fallback building is capped at 256 KB; larger
  readonly files without prebuilt markup show a size hint.
- `GET /api/file-browser/content-search`: bounded breadth-first scan from the current file tree root, grouped by file.
- `GET /api/file-browser/content-search/file`: lazy full match load for one file when the group is expanded.
- `GET /api/file-browser/outline`: heading list for a markdown file, parsed with the shared `herdr_webui::markdown` module (the same parser the TUI `M` outline toggle uses, so the two outlines cannot drift). Same root confinement and size caps as the file read path; returns headings only, never file content.

Both search routes return pre-merged line chunks per file: adjacent or
overlapping match context windows are merged server-side and every row
carries `highlight_html` (escaped text with `<mark class="herdr-content-search-hit">`
around the hit) plus the `match_id` needed for open-on-double-click and
context-expand wiring. Chunk merging and highlighting therefore run once per
backend response in Rust instead of on every browser render; the browser keeps
a client-side merge fallback for older backends that do not send chunks.

Browser-local configurable values:

- `searchWorkspacesEnabled`: enables/disables workspace/worktree/panel results,
- `searchFilesEnabled`: enables/disables file-name results,
- `searchFoldersEnabled`: enables/disables folder-name results,
- `searchContentEnabled`: enables/disables file-content results,
- `searchSectionOrder`: comma-separated section order. Valid values are `workspaces`, `files`, and `content`,
- `fileBrowserSearchPageSize`: file/folder result page size sent as `limit`,
- `fileContentSearchMinChars`: minimum characters before content search runs,
- `fileContentSearchPageSize`: content result file groups per lazy page,
- `fileContentSearchContextLines`: default lines above/below each match,
- `fileContentSearchAutoCollapseFiles`: file-count threshold for collapsed result groups,
- `fileContentSearchDefaultExpanded`: whether content result file groups expand when results load,
- `fileContentSearchMatchesPerFile`: initial matches included per file before lazy full-file expansion,
- `fileContentSearchMatchCase`: whether backend content search treats case as significant,
- `fileContentSearchRegex`: whether backend content search interprets the query as a regular expression.

Performance limits:

- dependency/build folders such as `.git`, `node_modules`, `target`, `dist`, `build`, `.venv`, and `venv` are skipped,
- traversal is capped at 20,000 directory visits (`MAX_CONTENT_SEARCH_VISITS`, `src/file_browser.rs:37`),
- file reads are skipped above 1 MiB (`MAX_CONTENT_SEARCH_FILE_BYTES`, `src/file_browser.rs:36`),
- binary/NUL content is skipped,
- result page size, context lines, and matches per file are clamped server-side,
- invalid regex queries return HTTP 400 before traversal.

Desktop and mobile pass `match_case` and `regex` to the backend routes. Backend matching is implemented once in Rust, so the browser does not scan file content or run repository-wide regexes. Desktop and mobile use `src/assets/shared/file_content_search.js` for grouped rendering; merged line chunks and highlight markup arrive prebuilt from the backend (with a client-side merge fallback for older backends), and the module still renders per-file disclosure arrows and Git-diff-style context arrows. File results are grouped once per file. New file groups honor `fileContentSearchDefaultExpanded`; when enabled they expand unless `fileContentSearchAutoCollapseFiles` collapses a large result set. Expanded files show matching lines by default, surrounding context lines when available, and up/down arrows that request more context. When expanded context overlaps adjacent matches, the renderer merges the rows into one continuous chunk. Shared visual rules live in `src/assets/shared/content_search.css` and shared colors live in `src/assets/shared/colors.css`, so desktop/mobile do not duplicate the match highlight palette. The frontend does not scan repository content. It only sends queries, renders grouped results, and mounts editor instances for highlighted full-file opens.

### Theme tokens

Shared theme extension tokens live in `src/assets/shared/colors.css`. New feature colors should use these or existing base variables instead of local hardcoded palettes. Current shared tokens cover focus rings, search hit foreground/background/border/shadow, content match row background/border, and editor-style panel background.

### File preview and editing

File open uses the same CodeMirror shell from the first render. Text files are editable by default; the toolbar lock toggle switches the focused file between editable and read-only. Tabs show a dirty dot for unsaved changes, and `Cmd/Ctrl+S` saves the focused file. Locking a dirty file asks before discarding the draft. Saving keeps the file editable.

Text files show line numbers by default. The setting can disable them.

### File icons

File icon logic is split into:

- `src/assets/shared/file_icons.js`: file name and extension mapping for file glyphs.
- `src/assets/shared/file_icons.css`: neutral monochrome glyph styling that inherits row color. Normal rows stay grey; Git status rows can color the whole row.
- `src/assets/shared/file_tree.js`: rendering only, with fallback when icon module is unavailable.

No external icon assets are copied. The implementation uses local CSS and short glyph labels for files. Folders keep the plain folder SVG and only change color through backend Git status row classes.

### Git UI structure

The Git sidebar separates exclusive view selection from action commands. Changes, log, stash, and cleanup render as a segmented toggle styled like the workspace shell-mode controls. Worktree actions remain in the toolbar below that toggle, and the file filter is rendered under the action toolbar so filtering applies to the visible file lists without visually competing with view switching. Cleanup uses `src/assets/icons/broom.svg` as a single shared mask icon instead of composing broom/trash glyphs in CSS.

Folder, worktree, and branch switching all moved to the location bar: the bar's path chip switches the workspace folder through `HerdrOpenFolder` (plan phase 2b), its worktree chip opens a popover whose rows run the same folder-change flow against the chosen checkout (plan phase 4), and its branch chip opens a popover that switches, creates, and deletes branches against the workspace cwd (plan phase 3). The drawer keeps no path title, folder picker, return action, worktree chip, subtitle, branch chip, or branch modal, so no surface can push the Git cwd away from the selected workspace anymore. Each cached Git view still stores both `workspaceCwd` and `cwd` from its initial open; with every divergence source gone the two values stay equal for the life of the view.

## Editor

The editor stack is CodeMirror. The editor module lazy-loads `/assets/vendor/codemirror.js` on first file-editor use, so the terminal and workspace shell do not pay the CodeMirror parse and transfer cost during startup. The route remains explicit for compatibility and direct editor loading.

Desktop file views keep a per-workspace editor instance cache (`file_browser.js`): `render()` rewrites the panel HTML, so `mountEditors()` reattaches the cached editor wrapper (and its API handle) when the file's editor signature (content/draft, lock state, preview mode, search highlight, editor options) is unchanged, instead of recreating the CodeMirror instance on every tab switch or tree refresh. Editors are only rebuilt when the signature changes and are released on close, delete, rename remap, or workspace forget; other workspaces' cached editors survive a switch so switching back does not rebuild them.

Supported behavior:

- editable file views with CodeMirror style (lock toggle switches to read-only),
- syntax highlighting by detected language,
- fold gutter and folding keymaps for compatible languages,
- default line numbers for text preview,
- high-contrast syntax palette tokens for light and dark themes,
- match-line highlight/scroll when opening a content-search result,
- find toolbar in editable and read-only (locked) views, with next/previous, match-case, and regex search,
- replace-one and replace-all controls in editable views only,
- fallback numbered `<pre>` rendering if CodeMirror fails to load.

### Markdown preview

Markdown files (`.md`, `.markdown`) open in a rendered preview by default instead of the raw source. The preview is produced by `marked` (12.7 kB gzip), sanitized by `DOMPurify` (10.7 kB gzip) before `innerHTML`, and styled by `src/assets/shared/markdown_preview.css` using the existing theme tokens. The parser, sanitizer, and stylesheet are lazy-loaded when the first markdown preview opens.

Mermaid fenced blocks render as SVG diagrams. The checked-in Mermaid IIFE is approximately 3.45 MB raw and 950 kB gzip. It is lazy-loaded only when a rendered preview contains a `<div class="herdr-mermaid">` element, so most markdown files never pay the Mermaid download cost. Mermaid is initialized with `securityLevel: "strict"` and a theme picked from the current light/dark app mode.

The desktop file browser toolbar shows an eye toggle for markdown files (styled like the editor find button; the accent-colored eye means the rendered preview is on, the muted eye means source view). It flips between the rendered preview and the CodeMirror source view with find support (editable when unlocked). The tree context menu adds a `Preview` entry for markdown files (opens the file read-only in preview mode), and the tab context menu adds `Preview`/`Show markdown source` while the file is not being edited. Content-search matches still open in source view so the line highlight and scroll work. Editing a markdown file keeps the CodeMirror editable view unchanged.

## Settings

Browser-local settings are stored in `localStorage` under `herdr-web-options` and read through the shared `HerdrOptions` module (`src/assets/shared/options.js`, loaded by `app_boot.js` before all consumers): it parses the payload once, hands out shallow copies per `read()` so callers cannot corrupt the cache, invalidates on every `write()`/`update()` and on cross-tab `storage` events, and tolerates a missing or corrupt payload. Modules that boot without the shared bundle (older served bundles, vm harnesses) fall back to a direct parse, so behavior is unchanged. Runtime server settings are stored in `~/.config/herdr-webui/webui-settings.json`. Main browser defaults are defined in `src/assets/desktop/app_js/core.js`; fresh runtime server settings default to `backend_mode: builtin` with both backend types enabled. The Notes scratchpad (desktop rail and mobile Notes screen) keeps its own `notes.json` sidecar next to `webui-settings.json` (same atomic-write persistence, same XDG config home) so note writes never rewrite settings and settings readers never parse notes.

| Setting | Default | Notes |
| --- | --- | --- |
| `overflow` | `false` | Browser terminal overflow opt-in. |
| `terminalOverflowOptIn` | `false` | Explicit overflow opt-in flag; stored `overflow: true` without it migrates back to off. |
| `fitToBrowser` | `false` | Fit terminal grid to the browser viewport instead of scrolling. |
| `sound` | `true` | Local attention tone toggle; `Notification volume` scales the tone gain only. |
| `soundScope` | `current` | Attention tone scope: `current` tab or `all` tabs. |
| `notificationVolume` | `0.24` | Clamped 0 to 1. |
| `workspaceOpenTerminal` | `false` | Start a terminal automatically when a workspace opens. |
| `closeWorkspaceOnLastTerminal` | `true` | Close the workspace with its last terminal (with a confirm step). |
| `terminalFontSize` | `14` | Terminal font size in px, clamped 10 to 22. |
| `paneTabMaxChars` | `20` | Panel tab label character budget, clamped 4 to 60. |
| `browserNotifications` | `false` | Browser notification permission still applies. |
| `shiftEnterNewline` | `true` | Terminal input newline behavior. |
| `closeShortcut` | `off` | Optional close shortcut mode. |
| `globalShortcutsEnabled` | `true` | Enables WebUI global shortcuts. |
| `shortcutHintToasts` | `true` | Shows the shortcut hint toast after each prefix action. Normalizes any stored value except explicit `false` to on. |
| `globalShortcutPrefix` | app default | Prefix for global shortcuts. |
| `webuiShortcuts` | app default | User-overridable shortcut map. |
| `gitShortcuts` | app default | Git UI shortcut map. |
| `searchShortcut` | `off` | Optional search prefix. |
| `terminalFontFamily` | bundled Nerd Font stack | Migrates old monospace default. |
| `terminalCore` | `ghostty` | Browser terminal renderer core. Valid values are `wterm` and `ghostty`; invalid values normalize to `ghostty`. Changing it reconnects the active terminal. Browsers whose stored blob predates the Ghostty default (wterm stored as a default artifact, not an explicit choice) migrate to `ghostty` once via the `terminalCoreGhosttyMigrated` flag; explicit re-choices of `wterm` are preserved. |
| `terminalLinks` | `true` | Terminal link detection. |
| `terminalMouseReporting` | `false` | Allows terminal renderer mouse reports through to the PTY. Disabled by default so text selection and accidental mouse report echoes stay safe. |
| `agentSortMode` | `off` | Optional attention/status sorting. |
| `agentStatusOrder` | blocked, idle, done, other, working | Custom status grouping order. |
| `sidebarWorkspacePercent` | `68` | Clamped 20 to 80. |
| `sidebarWidth` | `330` | Left sidebar width in px, 330 minimum, no maximum. Set by dragging the toggle strip. |
| `rightSidebarWidth` | `320` | Right sidebar column width in px, 320 minimum, no maximum. Set by dragging its toggle strip. |
| `parentCloseMode` | `panels` | Parent close policy. |
| `stuckWorkingEnabled` | `true` | Stuck-working warnings. |
| `workingDismissMinutes` | `30` | Clamped 1 to 1440. |
| `workspaceSort` | `default` | Workspace ordering. |
| `scrollLines` | `3` | Terminal wheel/key scroll step, clamped 1 to 20. |
| `treeIndentPx` | `14` | File tree indent, clamped 0 to 40. |
| `fileBrowserGitStatus` | `true` | Show backend-provided Git colors. |
| `fileBrowserLineNumbers` | `true` | Show line numbers in file previews. |
| `headerSearchEnabled` | `true` | Header magnifier button and direct search shortcut. |
| `editorEnabled` | `true` | CodeMirror editing enhancements; files stay editable when off. |
| `editorWordWrap` | `true` | Editor word wrap. |
| `editorTabSize` | `2` | Editor tab size, clamped 1 to 8. |
| `editorIndentUnit` | `2` | Editor indent unit. |
| `editorBracketMatching` | `true` | Editor bracket matching. |
| `editorFolding` | `true` | Editor code folding. |
| `editorActiveLine` | `true` | Editor active line highlight. |
| `editorWhitespace` | `false` | Editor whitespace markers. |
| `editorLargeFileBytes` | `1048576` | Size above which the editor falls back to a plain preview. |
| `editorFindShortcutEnabled` | `true` | Let editors capture Cmd/Ctrl-F for in-editor search. |
| `promptCardsEnabled` | `true` | Blocked-agent question cards in the chat lens. |
| `searchWorkspacesEnabled` | `true` | Show workspace/worktree/panel results in unified header search. |
| `searchFilesEnabled` | `true` | Show backend file-name results in unified header search. |
| `searchFoldersEnabled` | `true` | Show backend folder-name results in unified header search. |
| `searchContentEnabled` | `true` | Show backend file-content results in unified header search. |
| `searchSectionOrder` | `workspaces,files,content` | Section order for unified header search. Invalid or missing values are normalized. |
| `fileBrowserSearchPageSize` | `100` | File/folder search page size, clamped 10 to 500. |
| `fileContentSearchMinChars` | `3` | Minimum characters before content search runs, clamped 1 to 20. |
| `fileContentSearchPageSize` | `50` | Content-search file groups loaded per page, clamped 10 to 500. |
| `fileContentSearchContextLines` | `2` | Default lines above/below each content-search match, clamped 0 to 20. |
| `fileContentSearchAutoCollapseFiles` | `0` | Collapse result file groups when file count exceeds this value. 0 disables auto-collapse. |
| `fileContentSearchMatchesPerFile` | `5` | Initial matches loaded per file before lazy expansion, clamped 1 to 50. |
| `fileContentSearchMatchCase` | `false` | Backend content search uses case-sensitive matching when enabled. |
| `fileContentSearchRegex` | `false` | Backend content search treats the query as a Rust regex when enabled; invalid regex returns 400. |
| `worktreeAutoDiscoverSeconds` | `3` | Discovery interval, clamped 0 to 30. |
| `generateWorktreeNames` | `false` | Auto-generate worktree names. |
| `worktreeDefaultDirectory` | empty | Default worktree parent dir. |
| `explorationDefaultDirectory` | empty | Default exploration/open dir. |
| `themeColors` | theme defaults | Normalized color token map. |

Runtime server settings include:

| Setting | Default | Notes |
| --- | --- | --- |
| `backend_mode` | `builtin` | Selects built-in, external Herdr, or auto routing when no request explicitly targets a backend. |
| `builtin_backend_enabled` | `true` | Enables built-in session discovery/routing/creation. When false, built-in sessions are hidden and requests fall back to an enabled backend. |
| `external_herdr_backend_enabled` | `true` | Enables passive external Herdr socket discovery plus explicit external launch/close actions. Discovery does not execute `herdr`. |
| `builtin_shell` | empty | Optional shell/command path for new built-in panes. |
| `default_folder` | home folder | Default folder for Files and Git when no workspace/worktree is selected. At startup the server checks read access and, when macOS denies it, asks once for permission on the configured folder (granting covers the folder and everything inside it) before the settings loader resolves it. A cancelled prompt falls back to home, and the file browser keeps its `Grant folder access` button for later. |

Disabling a backend mid-session is safe for tabs that already target it: the settings save broadcasts `server_settings_changed` (with `enabled_backends` and `default_backend`) to every connected events socket, and browser tabs retarget to the server's default backend (then built-in, then whichever remains enabled) instead of silently rerouting. Explicit requests for the disabled backend keep failing with a clear error until it is re-enabled.

Validation rejects configurations where both backend types are disabled.

### Authentication

- Credentials live in `webui-settings.json`. Since 0.7.36 the password is stored as an Argon2id PHC string under `password_hash` (`src/password_hashing.rs`): Argon2 crate defaults, which sit at the OWASP baseline of m=19456 (19 MiB), t=2, p=1, with a random salt per hash. Loading a settings file that still holds a plaintext `password` migrates it to the hash and rewrites the file without the plaintext; saves always write the hash.
- Login sessions are random tokens held in memory as an LRU-ordered set (`src/auth.rs`): each browser cookie maps to one session, a login does not invalidate other browsers' sessions, and eviction drops the least recently used session first. Sessions persist to an owner-only `session-token` sidecar next to `webui-settings.json` (`src/server_settings.rs`) and restore on boot, so sessions survive restarts. Older sidecar formats (multi-session array, single-record JSON, legacy raw token) are also understood.
- `POST /api/login` verifies the attempt against the stored hash (constant-time comparison; an unparsable stored hash never authorizes a login) and issues a session cookie. A per-IP rate limiter blocks an IP after 5 failed attempts inside 300 seconds (`src/auth.rs` `LoginRateLimiter`). `localhost_no_auth` (default on) bypasses auth for loopback requests; non-loopback binds require both username and password, and `POST /api/logout` revokes only the caller's session. Saving server settings rotates the session token.
- `herdr-webui set-password [--user NAME] [--password VALUE | --stdin] [--clear] [--verbose]` writes the hash (or clears the credential) offline and drops the persisted session sidecar, so old tokens die with the old credential. Clearing refuses non-loopback binds.

Other modules can contribute defaults through the settings module registry.

## Functionality detail sections

Main user-facing functionality is documented in [Features](features.md). Technical ownership is split as follows:

| Area | Backend owns | Frontend owns |
| --- | --- | --- |
| Terminal | Built-in PTY backend by default, external Herdr protocol bridge when selected, auth/session routing, WebSocket frame validation. | wterm/Ghostty renderer selection, terminal attach, scroll-follow state, paste chunking, terminal query/mouse filtering, link handling, layout sizing. |
| Workspaces/worktrees | Built-in workspace/worktree basics by default, external Herdr API proxying when selected, compatibility fallback, service-level validation. | List ordering, local labels, action menus, open/create/remove flows. |
| Git UI | Git CLI commands, path/ref validation, diff/log/status parsing, cleanup scans. | Drawer rendering, shortcuts, staged/unstaged file interactions, diff controls. |
| File explorer tree | Safe path cleaning, directory listing, backend file/folder search, pagination, Git status propagation. | Tree rendering, selected file state, scroll preservation, open-at-path behavior. |
| Unified search | Backend file/folder/content results, pagination, content-match caps. | Section ordering, keyboard/touch selection, visible result rendering, matched-line editor opening. |
| File content search | Traversal, text matching, caps, lazy file detail loads. | Grouped result rendering, expand/collapse state, editor mounting. |
| Settings/help | Runtime server settings and safe defaults. | Browser-local options, settings grouping/search, in-app Help content. |

This split keeps expensive or repository-sensitive work in Rust and keeps browser code focused on UI state and rendering.

## Performance decisions

### Backend-owned repository work

- File listing, file/folder search, content search, Git status, Git comparisons, cleanup scans, diffs, and path validation run on the backend.
- The browser never scans repository contents for search or Git state. It receives ready-to-render data with pagination/truncation markers.
- Git status uses one porcelain scan per refresh. Directory status is propagated by walking parent paths for changed files with monotonic priority red > yellow > green.
- Content search skips `.git`, `node_modules`, `target`, `dist`, `build`, `.venv`, and `venv`; caps traversal with `MAX_CONTENT_SEARCH_VISITS`; skips files above `MAX_CONTENT_SEARCH_FILE_BYTES`; skips binary/NUL data; clamps context and match counts.

### Frontend rendering work

- Shared modules avoid duplicate browser computation. `file_tree.js`, `file_icons.js`, `workspace_search.js`, `file_content_search.js`, `editor.js`, and terminal helpers are reused by desktop/mobile.
- File content search groups are collapsed by default when result counts exceed the configured threshold. Full per-file matches are lazy-loaded only when needed.
- CodeMirror is lazy-loaded once and reused for preview, edit, and Git hunk editing. A numbered HTML fallback exists only for load failure.
- Desktop terminal output is coalesced once per animation frame before terminal renderer writes. Attach frames have suppression logic so large initial frames do not reveal partial output.
- Large paste input bypasses terminal renderer synchronous `paste()` and uses bounded WebSocket chunks with backpressure.
- Browser terminals use `src/assets/shared/terminal_adapter.js` as the renderer boundary over the checked-in wterm bundle. The adapter exposes `write`, `resize`, `focus`, `destroy`, `cellSize`, `rowHeight`, `scrollLines`, `scrollToBottom`, `atBottom`, link toggling, theme variables, font variables, and normal/alternate-screen detection to desktop and mobile controllers.
- `src/assets/shared/terminal_fit.js` owns visible-box measurement and grid sizing. Terminal containers keep `overflow-x: hidden` and `overflow-y: auto` so the renderer can use the full modal/tab viewport while still allowing local scrollback.
- Git diff views use lazy file loading, context expansion, placeholders, and omitted-line guards for very large diffs.

### State and refresh model

- File explorer state is scoped by open workspace/worktree identity. Switching panels restores selected files, last search selections, split panes, lock state, and drafts without refetching unrelated UI state.
- Closing a workspace/worktree forgets only UI cache. It does not mutate repository files or Herdr backend state.
- Refresh retriggers backend calculations for Git status and tree/content search, which avoids stale derived state in the browser.

### Agent status detection performance (built-in backend)

The built-in backend detects agent status (blocked/working/idle/done) for 20+ AI coding agents using three paths in priority order:

1. **OSC title rules** (highest): the tracker captures the latest OSC 0/2 terminal title, and per-agent rules map it to a status (mirroring herdr's detection-manifest `osc_title` rules for amp, claude, codex, grok, hermes, qwen; jcode has its own work/last suffix rule). A matching rule wins immediately; a title that matches no rule falls through to the next path.
2. **OSC 9 structured payloads**: some agents emit `ESC]9;<agent>:<state> BEL` sequences (the herdr_detectable jcode branch emits `ESC]9;jcode:working BEL`; jcode master never does). The `Osc9Tracker` state machine parses these in O(1) per byte with zero allocations after initial setup. Captured payloads are retained without a TTL for the pane lifetime (agents on this channel emit on state change only); staleness is handled structurally, the tracker resets on terminal exit, so a crashed agent does not leave a frozen status. The tracker also extracts the agent label from the payload prefix (`jcode:`), so the agent is identified even when argv and process-tree detection fail (wrapper scripts, shells). On terminal exit, the tracker is reset to prevent stale status from persisting after the process is gone. Real jcode (master) status comes from the terminal title rules (` · work ~` / ` · last ~`) and the screen-text fallback below instead.
3. **Screen-text fallback**: When the title rules and OSC 9 do not classify, the backend scans the last 64 KB of terminal scrollback for agent-specific text patterns (spinners, prompts, tool bars). This runs on every terminal output chunk.

To prevent CPU burn during heavy terminal output, the following optimizations are in place:

- **Per-terminal throttling**: `publish_agent_status_if_changed()` runs at most once per 500 ms per terminal (tracked via `last_status_check` timestamp). This caps the expensive screen-text scan to ~2×/second per pane regardless of output rate.
- **Cached pane presentation**: `pane_agent_presentation()` caches the computed agent/status pair in `PaneRecord.cached_agent_presentation`. The cache is invalidated on terminal output so `agent.list` calls (used by auto no-sleep and the events bridge) read cached values instead of recomputing for every pane.
- **Event-driven no-sync**: The WebSocket events bridge no longer calls `agent.list` on every `pane.agent_status_changed` event. It reads the `agent_status` field directly from the event payload and updates auto no-sleep state, eliminating a full recomputation storm.
- **Frontend auto-theme polling removed**: The 2-second `setInterval(pollAutoTheme, 2000)` was replaced with a `matchMedia('(prefers-color-scheme: dark)').addEventListener('change')` listener, eliminating a permanent wake-up on idle tabs.

These changes reduce built-in backend CPU usage during active terminal sessions from continuous polling/spawning to event-driven with bounded periodic checks.

## Styling and theme architecture

### Color tokens

- Desktop base tokens live in `src/assets/desktop/app_css/base.css`.
- Mobile base tokens live in `src/assets/mobile/app.css`.
- Shared cross-layout extension tokens live in `src/assets/shared/colors.css`.
- New shared feature colors should use shared tokens first, existing base tokens second, and local hardcoded colors only when there is a strong reason.

Current shared tokens cover:

- `--herdr-focus-ring`,
- `--herdr-search-hit-bg`,
- `--herdr-search-hit-fg`,
- `--herdr-search-hit-border`,
- `--herdr-search-hit-shadow`,
- `--herdr-search-match-bg`,
- `--herdr-search-match-border`,
- `--herdr-content-panel-bg`,
- `--herdr-content-editor-min-height`.

### Icon and status color rules

- Normal file/folder icons are neutral grey and inherit row color.
- Folders stay plain grey unless backend Git status marks the row changed.
- Git status row color is semantic: deleted red, modified/conflict yellow, new/untracked green.
- File icon type glyphs are generated from local CSS/JS maps, not external icon packs.

### Editor visual rules

- Editable and read-only (locked) views share the same CodeMirror shell.
- The lock toggle changes only editability and save controls.
- Syntax colors use editor-specific theme tokens so code remains readable in both light and dark themes.

## Code structure and maintainability

- Rust backend modules own security-sensitive and expensive work: `file_browser.rs`, `git_ui/`, `protocol.rs`, `service.rs`, and `assets.rs`.
- Desktop shell JS/CSS is split under `src/assets/desktop/app_js/` and `src/assets/desktop/app_css/`, then concatenated by `src/assets.rs`.
- Desktop Git UI is split under `src/assets/desktop/git_ui/` by settings, syntax, actions, shell layout, diff layout, and log layout.
- Shared browser modules and shared CSS live under `src/assets/shared/`. Shared modules should be preferred for behavior or visual rules used by both desktop and mobile.
- Mobile-specific behavior lives under `src/assets/mobile/`, but should call shared renderers/helpers instead of copying maps or algorithms.
- Static asset routes are explicit in `src/main.rs`; new assets need route coverage in Rust tests and load-order coverage in JS tests.
- Visible features must update three places together: user docs, Help modal, and tests.

## Help button coverage

The in-app Help and Shortcuts modal documents user-facing behavior, including:

- terminal shortcuts,
- renderer choice, wterm/Ghostty behavior, terminal links, mouse reporting, paste chunking, and Tail,
- unified header search, file/folder/content search, Git color priority, icons, read-only preview, line numbers, folding, and workspace state preservation,
- Git UI actions and diff modes,
- command palette behavior.

When a visible feature is added, update `shortcutsModalHtml()` and tests in `src/assets/app_load.test.mjs`.

## Safety decisions

- Path inputs are cleaned before filesystem operations.
- File writes use editor state and backend validation.
- Workspace/worktree close forgets only UI state, not repository data.
- Destructive Git actions are routed through backend commands and UI confirmation paths.

## Git log implementation

- `/api/git-ui/log` asks Git for one more commit than the requested limit, returns `has_more` and `limit`, accepts an optional `file` path that is sanitized with `safe_repo_path`, and emits structured graph rows for the desktop log workbench.
- `/api/git-ui/commit-details` returns the selected commit's details payload (author, email, dates, message, labels, stats, changed files) for the commit details pane.
- `/api/git-ui/permalink` builds a live repository permalink URL for a file at the selected commit.
- `src/git_ui/log.rs` prepares structured log rows, ref ordering, branch colors, pagination metadata, and compare/reset/rebase routes. `src/git_ui/commit_details.rs` backs the details endpoint.
- `src/git_ui/log_graph.rs` parses `git log --graph` output into row data while preserving a legacy text line for compatibility.
- `src/assets/desktop/git_ui/log.js` owns the workbench layout: commit search (Enter/Shift+Enter navigation with match count and case toggle), the scope control, the resizable commit details pane with its separator, hover cards, compact ref groups, sticky headers, selection, scroll and focus preservation, and load-more state.
- Selected-commit actions live in the row-level right-click context menu rendered by `src/assets/desktop/git_ui.js` (`renderLogContextMenu`), covering compare, tag, worktree, reset, rebase, and clear-selection.
- `src/assets/desktop/git_ui/log.css` owns log table, lane, chip, hover-card, details-pane, separator, sticky-header, and load-more styling.
- Worktree creation stays in the existing workspace/worktree flow (`openWorktreeCreateFromGitBranch`) so Git log does not duplicate worktree creation logic. Selected-commit file previews reuse the existing compare endpoint with `commit^` versus `commit`, keeping diff rendering and side-list behavior centralized.
