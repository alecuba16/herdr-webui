# Installation and local run

## Requirements

- Rust toolchain for local builds.
- Git CLI for worktree features.
- Optional: official Herdr binary available as `herdr` in `PATH`, or set `HERDR_WEB_HERDR_BIN`. Only needed for external Herdr sessions; the built-in backend does not require it.

Compatibility:

| WebUI | Herdr | Protocol | Status | Notes |
| --- | --- | --- | --- | --- |
| `0.7.59` | `0.9.0`-`0.9.5` | `22` exact match | Current | Security hardening (getrandom session tokens, per-prefix login throttling, re-auth guard on credential saves, WS origin check, HSTS on exclusive-TLS, Report-Only CSP, one-year self-signed certs, builtin_shell path validation), the server asks once at startup for read access to the configured default folder before the settings loader resolves it (granting covers the folder and everything inside it), and closed builtin sessions answer workspace routes with a structured 503 session_closed plus an explicit Launch-and-retry in the worktree create modal and discovery form. |
| `0.7.56` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | Reload rehydrate waits for the workspaces snapshot before spending its one-shot, so a persisted editor tab rehydrates with content after a reload instead of staying listed but contentless when panes render before the workspaces row lands. |
| `0.7.55` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | Pane controls collect in the location bar (one view per flat panel, splits group two members with merged headers, groups persist as reopenable rail chips), built-in session close drops the session's panes sidecar and sweeps orphans, parked pane terminals re-attach without duplicated scrollback, editor and Git tab closes push their leaf delta to the server (no more closed-tab resurrection on the next op adoption), and reload rehydrate activates the file browser state so the first file fetch never rides an empty cwd. |
| `0.7.54` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | The terminal hub attach race no longer strands joiners: a fast attach failure is recorded and delivered to every late joiner instead of hanging the WS relay on a dead backend, and Ctrl+P in the chat composer enqueues the message through the same 600ms-hold submit path on desktop and mobile, with the chat-colors e2e asserting live markdown rendering and the real keydown on both layouts. |
| `0.7.53` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | Default-named panels from another workspace carry their worktree branch as a prefix in the pane strip (mixed trees read "feat 1" next to "1"), the strip, hover and window title share one visible-label chain, and the prefix rides a muted ::before keeping the number readable with the origin spelled in the accessible name. |
| `0.7.52` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | The session journal is fsync-durable (payload sync before the rename, best-effort parent-directory sync after it), structural events declare their own journaling via a `.mutated` marker consumed by `handle_request`, and replay spawns recovered shell tabs in parallel across workspaces (bounded 8 workers, per-workspace tab order preserved) so cold start stays flat in the workspace count. |
| `0.7.51` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | Built-in sessions recover their workspaces after a server restart: the backend journals its workspace set to `session-journal.json` in the canonical session directory on every structural mutation and replays it on cold start before listeners bind (vanished checkouts skipped, closed stays closed). |
| `0.7.50` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | TUI settings overlay shows the running version in the bottom border; every service subcommand (install/update/start/stop/restart/uninstall, mac and linux) detects a Homebrew install and delegates to `brew services`, and update uses `restart` so the post-upgrade refresh actually happens (`start` is a no-op on a running service). |
| `0.7.49` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | Split-tile previews of fullscreen TUI agents are composed screens: builtin pane.read takes format=screen and VT-emulates a bounded scrollback tail, so unfocused tiles show composed rows instead of glued draw fragments; src/tui reaches literal 100% changed-line coverage (827 tests, unreachable lines carry why-comments) and the git fetch test fixture is deterministic. |
| `0.7.48` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | TUI UX: display-width-aware wrapping and scroll in modals, fields and overlays (CJK included, tiny terminals never panic); footer hints keep the discovery tail at any budget and the armed prefix lists every dispatchable chord per screen; worktree create defaults align across TUI, desktop and mobile (base tiers, branch seeding, <root>/<repo>/<slug> path); shortcut collisions drop out of the prefix map in favor of in-screen verbs and attach gains a Ctrl+B passthrough toggle. |
| `0.7.47` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | Onboarding tour on WebUI and TUI: 8-step guided walkthrough that spotlights each region, runs the real shortcut while explaining it, owns every key while active, and restores the pre-tour state on close; the WebUI auto-starts once per browser profile and replays from Help, the TUI opens it with T. |
| `0.7.46` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | TUI terminal tiles: split (Ctrl+B s), move, zoom and Shift+Z resize with weight-based layouts that survive inserts/removes; tile headers show workspace identity and OSC terminal titles; dead panes keep their shutdown reason on screen for 2s. |
| `0.7.45` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | Chat lens renders assistant messages as markdown (cached parse, escaped fallback before the lazy bundle loads) and long-pressing Send enqueues with Ctrl+Enter while an agent runs; chooser clicks, mouse-mode leaks and long-scrollback attach lag fixed. |
| `0.7.44` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | Git log comparison chip shows ahead/behind counts against the detected base branch (origin fallback, hidden when neither master nor main exists) and opens the behind-only log on click; test coverage above 90% for JS, Rust and CSS, including a CSS selector coverage test that pruned two dead refresh rules. |
| `0.7.43` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | Git sidepanel Repo button opens the repository home page on the remote and a new Branch button opens the current branch page (only when the remote has the branch); the status payload gains `repo_home_url`, forge URL shapes stay server-owned. |
| `0.7.42` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | Terminal text selection works in panes running mouse-tracking TUIs (jcode, Neovim, Helix): mouse interception is gated on the pane's opt-in SGR mouse reporting, so with reporting off (default) drag selects natively and with it on the TUI keeps its events; wheel scroll honors the same gate. |
| `0.7.41` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | Auth reads the session cookie from any Cookie header field, so Chrome's HTTP/2 cookie crumbing (one field per cookie) no longer bounces logged-in sessions back to the login page when other cookies share the host. |
| `0.7.40` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | Browser terminals forward OSC color query replies to the PTY like native terminals, so jcode/Neovim/Helix/fzf detect the WebUI light/dark theme automatically; the TUI query moves to a single OSC 11 with a 120ms budget and a tested light/dark classification. |
| `0.7.39` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | install-mac/update-mac/uninstall-mac detect a Homebrew install (herdr-webui Cellar or HERDR_WEBUI_BREW_CELLAR) and delegate to brew services instead of a second private LaunchAgent; tarball-only machines keep the private layout unchanged. |
| `0.7.38` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | Dependency refresh: interprocess 2.4.7, tokio 1.54.1, unicode-width 0.2.3, syn 3 with the test_env_guard initializer updated for the new TypePath shape. No behavior changes. |
| `0.7.37` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | Keyboard coverage for every desktop action: git sync, cleanup, stash, conflict resolution, session manager, terminal tail, lens, rail cycle, markdown cycle, and notes carry prefix chords with editor remap and hint toasts naming the configured key; context menus open with Menu/Shift+F10; Enter submits the commit modal; remapped file-browser keys and help-modal chords honor configuration. Docs audit refresh: parity matrix, settings/endpoints/caps tables, module list, release history. |
| `0.7.36` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | Argon2id password hashing with plaintext migration (`password_hash` in `webui-settings.json`), `herdr-webui set-password` subcommand, session-token sidecar replay for the TUI, settings-honoring `install-mac` (a bare service honors `webui-settings.json` on every start; only an explicit `--bind` pins the port), git log workbench with scroll/focus restore, open flows go straight to the folder picker. |
| `0.7.28` | `0.9.0`-`0.9.5` | `22` exact match | Superseded | herdr 0.9.5 protocol sync: tested range widened to every 0.9.x release (protocol 22 is unchanged across them), the wire mirror gains the `HostDefaultColor` input event from upstream #4710, and an `events_lost` subscription error now triggers a resubscribe plus state resync instead of a silent gap (upstream #4225). |
| `0.7.21` | `0.9.0` | `22` exact match | Superseded | Chat lens conversation endpoints (jcode transcripts, prompt cards, composer submit), notes sidecar shared by desktop rail and mobile screen, resizable sidebars, mobile chat composer in lens. |
| `0.4.34` | `0.9.0` | `22` exact match | Superseded | Search palette recent rows open the exact workspace and disabled rows cannot be reopened; workspace shell mode (terminal/Git/Files) persists per workspace and folder across reloads. |
| `0.4.32` | `0.9.0` | `22` exact match | Superseded | Terminal image support end to end on every render path: wterm core at @wterm 0.5.0 (Kitty graphics capable), Kitty graphics escapes pass the image filter, builtin panes advertise ghostty terminal env hints, and text parsers skip DCS/APC/SOS/PM payloads. |
| `0.4.30` | `0.9.0` | `22` exact match | Superseded | Built-in session cold starts are serialized (`builtin_start_lock`) so a freshly loaded browser cannot race on the session socket bind. |
| `0.4.13` | `0.9.0` | `22` exact match | Superseded | herdr 0.9.0 / protocol 22 upgrade (agent status, scroll regions, sixel/OSC 8 awareness). External herdr installs are detected and compat-gated (`herdr --version` at startup), incompatible or missing binaries disable external sessions, and a failed external attach offers the built-in backend. herdr 0.9.0 requires an exact client protocol match at handshake, so this WebUI dropped the older multi-version attach fallback. |
| `0.4.0`-`0.4.12` | `0.8.0` | `20` with `18` and `16` fallback | Superseded | Zed-style language server integration for the browser editor: in-editor diagnostics, LSP settings section, crash recovery, configurable editor settings. |
| `0.3.0` | `0.8.0` | `20` with `18` and `16` fallback | Superseded | Builtin backend becomes the default for fresh settings; `BackendMode` persisted in settings; session manager detects built-in and external sessions. |
| `0.2.99` | `0.8.0` | `20` with `18` and `16` fallback | Superseded | File explorer opens files editable by default with a lock toggle, dirty tabs, and Cmd/Ctrl+S save. Git UI adds folder rows with stage/unstage/discard actions and current-compare mode targeting the working tree. Builtin backend suppresses ghost agent rows after a jcode exit and reports `unknown` status instead of coercing to `idle`. |
| `0.2.98` | `0.8.0` | `20` with `18` and `16` fallback | Superseded | Advertises truecolor support to builtin-backend PTY children via `COLORTERM=truecolor`, so TUIs (k9s, etc.) emit SGR 38/48;2 RGB colors instead of quantized palette indexes that mapped to theme palette slots (k9s black bg rendered gray in dark theme). |
| `0.2.97` | `0.8.0` | `20` with `18` and `16` fallback | Superseded | Forwards alt-screen mouse wheel events as SGR mouse reports from the shared terminal adapter, enabling TUIs like jcode to scroll on the builtin backend. Removes the previous split `{type:"scroll"}` WebSocket protocol and Rust `sgr_scroll_reports` handler. |
| `0.2.96` | `0.8.0` | `20` with `18` and `16` fallback | Superseded | Adds Zed-like CodeMirror editor enhancements (fold gutter, active line highlighting, bracket matching, accent cursor/selection). Adds accent-colored file tabs with right-click context menu (Focus, Split, Find, Edit, Save, History, Reload, Copy path, Close). Adds mobile CSS parity for all editor enhancements. |
| `0.2.91` | `0.8.0` | `20` with `18` and `16` fallback | Superseded | Syncs to Herdr v0.8.0 protocol 20. Adds markdown preview with Mermaid support, Claurst and Qwen agent detection, a configurable log level for login and websocket events, and jcode detection variant support (vanilla + info_fields, `alecuba16` as legacy alias). Terminal attach retries protocols 20, 18, and 16 in descending order for compatible older servers. |
| `0.2.87` | `0.7.5+` | `18` with `17` and `16` fallback | Superseded | Bumps wire protocol 16 to 18 for Herdr 0.7.5+ compatibility. Raises minimum supported protocol from 14 to 16. Adds KittyKeyboardReportAll server message variant. |
| `0.2.84` | `0.7.3` | `16` with `15` and `14` fallback | Superseded | CPU optimization: 500ms throttling on agent status detection, cached pane presentation, event-driven no-sync for agent status changes, removed auto-theme polling. |
| `0.2.80` | `0.7.3` | `16` with `15` and `14` fallback | Superseded | Replaces xterm.js with wterm terminal renderer adapter. Adds Settings-backed renderer selection between wterm and Ghostty. Adds terminal mouse reporting opt-in. Adds in-diff Git hunk editing for both side-by-side and unified layouts. |
| `0.2.13` | `0.7.3` | `16` with `15` and `14` fallback | Superseded | Adds protocol 16 support with descending fallback to 15 and 14, subscribes to `layout.updated` events for live pane layout snapshots, exposes a `session.snapshot` endpoint for single-request bootstrap, and deserializes the new `PrefixInputSource` server message without acting on it. The legacy per-endpoint polling bootstrap is moved to `legacy_polling.js` with a removal TODO. |
| `0.2.12` | `0.7.2` | `15` with `14` fallback | Superseded | Uses the same CodeMirror editor tooling for both sides of Git hunk editing, keeps the previous side read-only with line numbers on the right, and hides backing textareas so editable text is not duplicated below the highlighted editor. |
| `0.2.11` | `0.7.2` | `15` with `14` fallback | Superseded | Uses the bundled JetBrainsMono Nerd Font stack when creating desktop browser terminals, migrates the old desktop monospace default, and refreshes terminal metrics after the font loads. |
| `0.2.9` | `0.7.2` | `15` with `14` fallback | Superseded | Unifies workspace and worktree opening in one modal, adds always-discovered Git branches for worktree creation, shares refresh icon styling across Git/files/modals, and lets users continue worktree creation without pulling when fast-forward update detects diverging branches. |
| `0.2.8` | `0.7.2` | `15` with `14` fallback | Superseded | Restores terminal paste compatibility while keeping the performance fix: paste avoids terminal renderer synchronous parsing and is sent as bounded WebSocket input chunks with backpressure. |
| `0.2.7` | `0.7.2` | `15` with `14` fallback | Superseded | Fixes panel close reconciliation and terminal scroll/follow behavior. Superseded by 0.2.8 for terminal paste compatibility. |
| `0.2.6` | `0.7.2` | `15` with `14` fallback | Tested | Adds configurable agent sorting and sidebar split, shared desktop/mobile terminal scrollback, file/folder browser search with editor readability improvements, and Git pull/push/rebase plus diff layout controls. |
| `0.2.5` | `0.7.2` | `15` with `14` fallback | Tested | Marks Herdr 0.7.2 protocol 15 as tested while preserving protocol 14 fallback for older compatible servers. |
| `0.2.4` | `0.7.1+` | `15` with `14` fallback | Tested | Prefers Herdr direct attach protocol 15 and retries protocol 14 when an older compatible server rejects the initial handshake. |
| `0.2.3` | `0.7.1` | `14` | Tested | Expands Help & Shortcuts with a separated Functionality map section and more detailed area rows. |
| `0.2.2` | `0.7.1` | `14` | Tested | Renames the `?` modal to Help & Shortcuts, with a functionality map and action flows for creating workspaces/panels, opening Files/Git, worktree actions, terminal scroll/follow, search palette, and settings. |
| `0.2.1` | `0.7.1` | `14` | Tested | Restores native terminal wheel scrolling by removing the custom shell wheel handler, enables terminal renderer viewport scrolling, uses dynamic terminal shell sizing without inline height/width, removes the custom terminal context menu, and deduplicates terminal CSS/JS into modular helpers. |
| `0.2.0` | `0.7.1` | `14` | Tested | Unifies file browser go-up and search across desktop, mobile, and directory picker with shared tree helpers. Adds Git status colors to file browser entries (yellow modified, green new, red deleted, blue changed directories) with theme-aware contrast for light and dark. Adds unified Git diff layout (GitHub-style) with staged hunk restore. Fixes tab/panel rename focus loss during terminal updates. Fixes terminal wheel scroll in normal buffer mode. Replaces file browser Refresh text button with animated icon button. Splits Git UI into modules for maintainability. Fixes worktree duplication in cleanup. Adds worktree prune endpoint, ahead/behind upstream status, structured log output, and error warnings collection. Bundles JetBrainsMono Nerd Font Mono. |
| `0.1.9` | `0.7.1` | `14` | Tested | Splits Git UI into modules, fixes worktree duplication in cleanup, unifies file tree go-up and search across desktop/mobile/directory picker, adds directory picker search, adds worktree prune endpoint and ahead/behind upstream status, and bundles JetBrainsMono Nerd Font Mono. |
| `0.1.8` | `0.7.1` | `14` | Tested | Adds mobile read-only Git file diffs with horizontally scrollable hunks so long diff lines stay inside the mobile app shell. Bundles JetBrainsMono Nerd Font Mono for terminal icons and shared monospace UI rendering. |
| `0.1.7` | `0.7.1` | `14` | Tested | Improves Git cleanup results with nested repo lists, aligned visible checkboxes, group/repo selection, hidden primary worktrees, and stable scroll while selecting. |
| `0.1.6` | `0.7.1` | `14` | Tested | Adds Files search focus/typing UX, terminal URL links, current-panel close affordances, Git file filtering, cleanup layout fixes, and bulk cleanup refinements. |
| `0.1.5` | `0.7.1` | `14` | Tested | Adds Git branch/worktree cleanup, separate worktree and exploration default directories, and safer bulk cleanup selection. |
| `0.1.4` | `0.7.1` | `14` | Tested | Adds configurable default directory and local notification tone volume, documents browser notification permission handling, and keeps desktop/mobile Settings parity for these options. |
| `0.1.3` | `0.7.1` | `14` | Tested | Lazy-loads CodeMirror, desktop Git UI, and desktop file browser JavaScript so initial terminal loads avoid unused heavy feature bundles. |
| `0.1.0` | `0.7.1` | `14` | Tested | Unifies workspace/worktree opening, enriches workspace cwd metadata from backend pane data, restores Settings search, and reduces browser CPU/memory load for terminal output, large paste, no-sleep polling, and large Git diffs. |
| `0.0.57` | `0.7.1` | `14` | Tested | Fixes worktree creation source handling, adds optional base-branch pull, improves worktree deletion, Git directory loading, directory picker navigation, and terminal scroll follow controls. |
| `0.0.49` | `0.7.1` | `14` | Tested | Adds file browser/editor, shared file trees, CodeMirror editing, large Git change-set placeholders, browser notifications, themed favicons, and local snapshot versioning. |
| `0.0.46` | `0.7.1` | `14` | Tested | Adds configurable WebUI/Git prefix shortcuts, keeps Git drawer keyboard input isolated, and raises Rust line coverage above 70%. |
| `0.0.45` | `0.7.1` | `14` | Tested | Improves embedded Git UI navigation with Escape handling, all-changes return behavior, split frontend assets, scoped file history controls, keyboard-owned drawer input, and per-file large diff loading. |
| `0.0.45` | `0.7.0` | `14` | Minimum supported | Uses WebUI's legacy existing-branch worktree fallback when needed. |

Newer Herdr builds may work when protocol stays compatible, but WebUI reports them as untested. Since WebUI 0.4.13, the terminal handshake requires an exact protocol match (protocol `22`) because herdr 0.9.x rejects mismatched client versions; the older multi-version attach fallback (protocols 20/18/16) was removed. The minimum supported protocol is `22`. The tested backend range is `0.9.0` through `0.9.5`.

## Build

```sh
make build
```

Binary output:

```text
target/release/herdr-webui
target/release/herdr-webui-tui
```

Runtime version:

- Local builds report `snapshot-<shortsha>`.
- GitHub Actions tag builds report the release tag.
- `Cargo.toml` keeps the next static WebUI SemVer for package metadata; product version still comes from `build.rs` and is exposed by `herdr-webui --version` and `/api/versions`.

## Run Locally

Run WebUI without login on loopback:

```sh
make run-web-local
# or explicitly:
herdr-webui --https off --backend-mode builtin
```

Open:

```text
http://127.0.0.1:8787
```

Fresh settings default to `backend_mode: builtin`. The built-in backend starts inside the WebUI process, creates local API/client sockets for the current session, spawns PTY shells with `portable-pty`, and does not require a separate `herdr server`. This is the recommended quick-start path.

Use an external Herdr daemon only when you explicitly want daemon compatibility. This is a two-process setup:

```sh
herdr server
herdr-webui --https off --backend-mode external-herdr
```

Use auto mode to prefer a compatible external socket when one is already running and fall back to built-in otherwise:

```sh
herdr-webui --https off --backend-mode auto
```

Launch the TUI as a separate client after WebUI/backend is already running:

```sh
herdr-webui-tui --session default
herdr-webui-tui --summary
herdr-webui-tui --once
```

For an external Herdr-compatible backend, point TUI at the socket pair explicitly:

```sh
herdr-webui-tui --api-socket /path/to/herdr.sock --terminal-socket /path/to/herdr-client.sock
```

Use a specific Herdr binary only for external session launch/close compatibility:

```sh
HERDR_WEB_HERDR_BIN=/opt/homebrew/bin/herdr herdr-webui --https off --backend-mode external-herdr
```

## CLI

```text
herdr-webui [--verbose] [--bind HOST:PORT] [--https off|auto|self-signed|files] [--tls-cert PATH --tls-key PATH] [--session NAME] [--api-socket PATH] [--client-socket PATH] [--backend-mode <external-herdr|builtin|auto>]
herdr-webui --version
herdr-webui-tui [--session NAME] [--api-socket PATH --terminal-socket PATH] [--webui-api HOST:PORT] [--refresh-ms MS] [--theme dark|light|system] [--summary|--once]
herdr-webui install-mac [--verbose] [--bind HOST:PORT] [--https off|auto|self-signed|files] [--tls-cert PATH --tls-key PATH] [--session NAME]
herdr-webui update-mac [--verbose]
herdr-webui install-linux [--verbose] [--bind HOST:PORT] [--https off|auto|self-signed|files] [--tls-cert PATH --tls-key PATH] [--session NAME]
herdr-webui update-linux [--verbose]
herdr-webui start-mac | start [--verbose]
herdr-webui stop-mac | stop [--verbose]
herdr-webui restart-mac | restart [--verbose]
herdr-webui start-linux | start [--verbose]
herdr-webui stop-linux | stop [--verbose]
herdr-webui restart-linux | restart [--verbose]
herdr-webui uninstall-mac [--verbose]
herdr-webui uninstall-linux [--verbose]
```

Backend mode details:

- Default for fresh settings: `builtin`.
- `--backend-mode builtin`: force the in-process built-in backend.
- `--backend-mode external-herdr`: use external `herdr.sock` and `herdr-client.sock` paths, preserving named session behavior.
- `--backend-mode auto`: prefer a live compatible external API socket, otherwise start built-in.
- Settings → Backend writes `backend_mode`, optional `builtin_shell`, `builtin_backend_enabled`, and `external_herdr_backend_enabled` to `~/.config/herdr-webui/webui-settings.json`. Existing saved settings keep their saved mode until changed. Disable a backend type to hide it from the session manager and prevent selecting, creating, or closing sessions through that backend; at least one backend type must remain enabled. External Herdr discovery is passive and does not execute `herdr` unless you explicitly launch/create an external session. Disabling a backend while tabs are open is safe: those tabs retarget to the server's default backend immediately (no reload needed), and any explicit request for the disabled backend returns a clear error until it is re-enabled.
- Current built-in backend supports workspace/tab/pane basics, PTY terminal attach/input/resize/reconnect, event-hub updates for built-in sessions, agent/Jcode tail detection, and worktree list/open/create/remove (`worktree.remove` runs the local `git worktree remove` and tears down open workspaces rooted there). It intentionally does not yet provide full Herdr parity for server-side scroll/search/selection or persistence after WebUI restart (the TUI client covers navigation, live attach, Files, and Git screens).

TUI details:

- `herdr-webui-tui` is a separate client. It connects to the same built-in socket namespace as WebUI when `--session` is used; run it while the WebUI service/backend is running.
- `--summary` and `--once` are non-interactive and safe for smoke tests.
- `--theme dark|light|system` controls TUI colors. `system` is default and follows terminal background detection when available; `HERDR_WEBUI_TUI_THEME` or `JCODE_THEME` can set the same value.
- Interactive mode uses Ctrl-B for the help/menu overlay, Enter to attach the selected pane terminal, and Ctrl-G to detach.
- WebUI and TUI can run in parallel against one built-in session. Output is shared through independent terminal attaches; avoid simultaneous input to the same pane from both clients. For external Herdr-compatible backends, pass `--api-socket` and `--terminal-socket` instead of `--session`.

Use `--verbose`, `-v`, or `HERDR_WEB_VERBOSE=1` with macOS service commands to print LaunchAgent diagnostics, including UID/EUID, launchctl domain, service target, plist path, and launchctl stderr.

### HTTPS

WebUI serves HTTPS by default. On startup it uses configured certificate files when available; otherwise it generates local self-signed certificates so local builds, installed services, and CI smoke runs work without external certificate tooling:

```sh
herdr-webui --https
```

The default mode is `auto`: WebUI checks whether configured certificate files are available; if not, it creates and reuses `~/.config/herdr/tls/self-signed-cert.pem` and `self-signed-key.pem` with `localhost`, `127.0.0.1`, and `::1` subject alternative names. Browsers will still warn because the fallback certificate is not trusted by the OS, but the transport is encrypted and works without network callbacks.

Use existing certificates, including Let's Encrypt certificates managed outside WebUI, with:

```sh
herdr-webui --https files --tls-cert /path/fullchain.pem --tls-key /path/privkey.pem
```

Passing `--tls-cert` and `--tls-key` also enables `--https files` automatically. WebUI does not run ACME challenges itself, so GitHub Actions and local builds stay deterministic and do not need public DNS or port 80/443 access.

If either configured cert file is missing when HTTPS starts, WebUI falls back to the generated self-signed certificate instead of failing startup. Use `--https off` to opt out and serve plain HTTP when you explicitly need it.

## Install

Install via Homebrew (macOS aarch64/x86_64, Linux x86_64):

```sh
brew install alecuba16/tap/herdr-webui
```

The formula pours both `herdr-webui` and `herdr-webui-tui` into the brew prefix. The tap tracks the latest GitHub release automatically: a scheduled workflow polls releases daily and regenerates the formula, so `brew upgrade` moves you forward.

The formula ships a service block, so brew can run WebUI as a background service that starts at login. Note `brew upgrade` replaces the keg but does not restart a running service by itself: the plist keeps the old process alive and Homebrew prints `brew services restart` as the follow-up step, so run it after every upgrade to move the service onto the new binary.

```sh
brew services start alecuba16/tap/herdr-webui
```

Logs land in `$(brew --prefix)/var/log/herdr-webui.log` and `herdr-webui.err.log` (WebUI logs to stderr, so the err file carries most output). The service runs the binary without flags; set bind, TLS, and credentials in `~/.config/herdr-webui/webui-settings.json` instead of command-line arguments.

If you brew-installed the formula, every service subcommand detects it and
delegates to `brew services` instead of the private LaunchAgent/systemd
unit: `install-mac`/`install-linux` start the brew service, `update-mac`/
`update-linux` run `brew services restart` (the refresh `brew upgrade`
leaves pending), and `start`/`stop`/`restart`/`uninstall-*` map to the
matching brew verbs. The keg binary is managed by brew, so there is nothing
to copy. On a tarball-only machine (no brew formula present) they keep the
private layout unchanged.

If you prefer the built-in per-user installers on a machine without the
formula (they copy binaries into `~/.local/bin` and manage the
LaunchAgent/systemd unit themselves), they still work:

```sh
herdr-webui install-mac    # after brew upgrade: herdr-webui update-mac
herdr-webui install-linux  # after brew upgrade: herdr-webui update-linux
```

Pick one mechanism and stick to it; running both leaves two agents on the same port.

Install as a per-user macOS LaunchAgent:

```sh
make install-mac
```

Run macOS LaunchAgent commands as your normal user, not with `sudo`. LaunchAgents load into the current user's `gui/$UID` launchctl domain; running with `sudo` targets root's domain and is rejected.

Install as a per-user Linux systemd service:

```sh
make install-linux
```

Release binaries can install themselves too:

```sh
./herdr-webui install-mac
./herdr-webui install-linux
```

Both the Makefile targets and the release-binary commands install the two
binaries into `~/.local/bin`: `herdr-webui` and `herdr-webui-tui` (when the
TUI sits next to `herdr-webui`, as in the release tarball). Nothing is
embedded in the main binary.

For macOS service troubleshooting:

```sh
./herdr-webui install-mac --verbose
./herdr-webui uninstall-mac --verbose
```

Update installed binary and restart service:

```sh
make update-mac
make update-linux
```

The release-binary equivalents refresh both binaries:

```sh
./herdr-webui update-mac
./herdr-webui update-linux
```

Run these with the `./` prefix from the extracted tarball directory. A plain
`herdr-webui update-mac` resolves through `PATH`, so when `~/.local/bin` comes
first it executes the already-installed binary and silently reinstalls the old
version over itself. Newer update commands print the running version
(`Updating herdr-web to v0.4.40`), warn when the running binary is already
the installed one, and report `Binary at ... is already <version>` / `TUI
binary at ... is already <version>` instead of a false update line, so a
no-op refresh is visible instead of silent.

The install and update targets build with `cargo build --release --bins` and install both `herdr-webui` and `herdr-webui-tui` into `~/.local/bin` unless `LOCAL_BIN_DIR` is overridden.

### macOS permission preservation

On macOS, `install-mac`/`update-mac` (both the release-binary commands and the Makefile targets) refresh the installed binaries in place: they overwrite the existing file bytes instead of replacing the file. macOS ties Gatekeeper assessment and privacy (TCC) permission grants to the installed file identity, so replacing the binary with a brand new file on every update makes the system treat it as an unknown binary and re-prompts for folder access and other permissions. Overwriting in place keeps the same file identity, so granted permissions survive updates.

The refresh also writes raw bytes through a file handle, so `com.apple.quarantine` from a downloaded release tarball is never copied onto the installed binaries and Gatekeeper first-launch assessment is not re-triggered. The service is stopped before the binary is overwritten (a running executable must not be truncated) and started again afterwards.

Uninstall service:

```sh
make uninstall-mac
make uninstall-linux
```

## Authentication

Server access settings are stored in `~/.config/herdr-webui/webui-settings.json` and can be edited from WebUI Settings:

- Bind address, for example `127.0.0.1:8787` or `0.0.0.0:8787`.
- Username.
- Password. Stored as a non-recoverable Argon2id hash (`password_hash` in the file): the plaintext is hashed before it reaches disk and a leaked settings file reveals nothing. Files from older versions that still hold a plaintext `password` key are hashed and rewritten on the next server start.
- Localhost auth bypass.
- Session expiration in minutes. `0` (the default) means sessions never expire; only Settings -> Logout or saving server settings invalidates them. A positive value expires sessions after that many minutes.
- No-sleep Auto cooldown.

Non-localhost binds require both username and password. WebUI rejects `0.0.0.0` or any other non-loopback bind until both credentials are configured.

To set or reset the password from the terminal (locked-out case, scripting), use:

```sh
make set-password                    # interactive, prompts twice with echo off
herdr-webui set-password --user NAME  # set the username in the same call
printf 'secret\n' | herdr-webui set-password --stdin
herdr-webui set-password --clear     # remove the credential
```

The command writes the Argon2id hash into `webui-settings.json` and drops the persisted session sidecar, so old tokens die with the old credential. `--stdin` (or any non-terminal stdin) reads one line without a prompt; on a terminal the input is hidden and confirmed twice.

Successful login cookies and their server-side tokens expire after the configured session duration when it is positive. With `0` (never expire, the default) a session lives until an explicit logout (`POST /api/logout`, exposed as the Logout button in Settings) or until server settings are saved (which rotates the token and invalidates existing sessions); it also survives WebUI restarts, because the never-expiring token is persisted to `~/.config/herdr-webui/session-token` (owner-only) and restored on boot. The allowed range is 0 through 525,600 minutes (365 days). Existing installs that saved the old 24-hour default are migrated to 0 on load.

An explicit `--bind HOST:PORT` on the command line wins over the bind saved in `webui-settings.json`; without the flag, the saved bind stays authoritative. This keeps preview instances on their own port from being silently redirected to the saved port.

## Sessions

By default, fresh WebUI settings target the built-in backend default session. External Herdr sessions remain available from the session manager or by starting WebUI with `--backend-mode external-herdr`.

Use a named session:

```sh
target/release/herdr-webui --session work --bind 127.0.0.1:8787
```

The footer session button opens the session manager. It detects:

- built-in sessions under the WebUI config directory, for example `~/.config/herdr-webui/builtin/default`,
- external Herdr sessions under the Herdr config directory, for example `~/.config/herdr/sessions/work`.

Use **New built-in** to create or start a built-in session inside the WebUI process. Use **New Herdr** to target an external Herdr session and launch it using `HERDR_WEB_HERDR_BIN` or `herdr` from `PATH`. Selecting a row switches both the session name and backend target, so one browser WebUI process can work with built-in and external Herdr sessions in parallel.

The session manager can also retry connection, reset workspaces, or close the current selected session. Closing a built-in session drops the in-process backend handle; closing an external Herdr session sends `server.stop` to that Herdr backend.

Built-in sessions persist their workspace set: labels, cwd paths, shell tab labels, and the focused workspace are journaled to `session-journal.json` inside the session's config directory (for example `~/.config/herdr-webui/builtin/default/`) and replayed on the next cold start before the listeners bind. A restart therefore recovers the workspaces with fresh shells; agent tabs stay closed, vanished checkouts are skipped, and pane layouts and split states are transient. **Reset workspaces** closes every workspace, so the journal is rewritten empty and the next start comes up clean. Closing a session (or the cleanup action) deletes the journal, so a closed session relaunches empty.

If `--session NAME` is supplied, launched Herdr processes receive `HERDR_SESSION=NAME`.

## FAQ

### `herdr rejected terminal connection: client version 22 is newer than server version X; ...`

This means WebUI is using a different terminal attach protocol than the Herdr server process handling the session. Since herdr 0.9.x the handshake requires an exact protocol match (WebUI speaks protocol `22`), so a running Herdr server older than WebUI's protocol cannot accept the attach.

Check two things:

- Verify the `herdr` binary version in `PATH`, or the binary set through `HERDR_WEB_HERDR_BIN`. WebUI requires herdr `0.9.0` or newer for external sessions.
- Make sure old Herdr server sessions are not still running. Updating the `herdr` binary does not upgrade already-running session processes; close all running Herdr sessions, then start them again with the updated binary.

### macOS blocks the downloaded binary

If macOS blocks the release binary because it was downloaded from the internet, remove the quarantine attribute and make it executable:

```sh
sudo xattr -d com.apple.quarantine herdr-webui
chmod +x herdr-webui
```

Run those commands from the directory containing the downloaded `herdr-webui` binary, or pass the full path to the file.

### The port is already in use

If another process already listens on the bind address, the server does not exit: it prints `failed to bind <scheme>://<address>: Address already in use` and retries every second until the port becomes free. This is intentional, so a rebind (for example after a settings change) never drops the process. While the server is retrying it ignores Ctrl+C and `SIGTERM`; stop the other instance, pick another port with `--bind`, or kill the process with `kill -9` (or `kill -TERM` after it has bound once).
