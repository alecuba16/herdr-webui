# Release notes

## 0.7.60 Release Notes
- Local-first CI gates: a portability guard test parses all test code
  with syn (including macro bodies like json!) and fails `cargo test`
  on any OS-specific absolute path (the class that made the settings
  test POST /bin/zsh, pass on macOS, and burn a red Linux release run:
  ubuntu ships no zsh, the POST 400'd, bind read back as null).
  Portable paths (/bin/sh, /bin/bash, /bin/cat) pass; anything else
  needs a written-evidence allowlist entry that goes stale and fails
  when the literal disappears.
- Git hooks close the two doors that let breakage reach CI:
  pre-merge-commit runs `just lint` (git merge never runs pre-commit,
  which is how fmt drift burned three macOS runs in one morning), and
  pre-push runs the full `just ci` mirror (fmt, clippy -D warnings,
  cargo check, JS tests, cargo test, release build) so pushes pay
  minutes locally instead of GitHub credits.
- Settings API test now POSTs /bin/bash: same settings-save coverage on
  macOS and Linux runners, no environment-dependent behavior.

## 0.7.59 Release Notes
- Security hardening: session tokens come from getrandom instead of a
  hash of wall-clock time and credentials, and login throttles per /24
  (v4) or /64 (v6) prefix instead of per exact IP. Settings saves that
  change username, password, or localhost_no_auth require the current
  password. WebSocket upgrades reject mismatched Origin headers, HSTS
  ships on exclusive-TLS listeners, CSP lands in Report-Only mode,
  self-signed certs regenerate after a year, and builtin_shell is
  validated as an absolute executable path at save. rustls-webpki
  bumped past RUSTSEC-2026-0382.
- Startup asks for default-folder access: when macOS denies read access to
  the configured `default_folder`, the server opens the permission dialog
  once during boot, before the settings loader resolves the folder. Granting
  it covers the folder and everything inside it, so browsing files and
  folders under the default path no longer stops for a permission dialog
  mid-session. Cancelling the prompt keeps the readable home folder, and the
  file browser's `Grant folder access` button still works for any other
  folder that needs it later. Settings and the docs (features,
  technical details) describe the behavior.
- Closed builtin sessions no longer surface a raw 502 socket error on
  the workspace routes. Once the builtin default session is closed, the
  four workspace routes (GET /api/workspaces, GET /api/worktrees, POST
  /api/worktrees, GET /api/session-snapshot) return a structured 503
  with `{error, code: "session_closed", session}` instead of the
  backend's I/O error, so the UI can tell a closed session apart from a
  real failure. "Closed means closed": the server never auto-relaunches.
- The worktree create modal and the location-bar discovery form offer
  an explicit Launch-and-retry: on a session_closed 503 they ask through
  the shell's question card (Launch and retry), launch the session via
  POST /api/session/launch, and rerun the request. Declining keeps the
  raw error. The discovery probe skips its branches probe while the
  session is closed, so it can no longer open a plain workspace off a
  stale not-git error.

## 0.7.56 Release Notes
- Split attach fixed: ensure_live_terminal and the resize path now bind
  the focused tile's terminal (view_terminal_id) at the tile's own
  geometry (attach_viewport) instead of the sidebar cursor's pane at
  full-window size. Attach after a split previously sent typed input to
  the pane the sidebar happened to sit on and resized the PTY to the
  whole window, so the preview and the live pane disagreed after
  attach+detach. A lib regression test pins the sidebar-on-one-pane,
  tile-focus-on-another case.
- With a split live the footer hint names how to add another tile
  (Ctrl+B s) and close one (Ctrl+B x); the sidebar-focused hint names
  the split chord that still fires there plus Ctrl+B . back to the
  main pane. On Terminal/Navigate the s/m/z chord echo now tells the
  truth (split mode, move tile, zoom tile) instead of echoing the git
  screen labels (settings, blame, stash).
- TUI shortcut docs completed: pane scroll keys (PgUp/PgDn, G/g with
  Home/End), the in-screen git P push, the settings overlay p
  passthrough toggle and T tour replay, the help overlay T tour
  replay with its in-tour keys, and the double-Esc reflex after a
  split/move/resize overlay closes all have rows in docs/tui-shortcuts
  and the in-app help overlay.
- Test coverage round: the lib suite closes the big llvm-cov gaps
  (diagonal tile walks, nearest-survivor focus on pane death, zoom
  lift on zoomed-pane death, fresh-shell split commit, git error
  arms, close-tab fallbacks, the external-probe module's pure helpers)
  landing above 98% line coverage; the live-daemon socket harness and
  the attach EPIPE race stay uncovered by design (documented in the
  code next to the arms).
- Reload rehydrate waits for the workspaces snapshot instead of
  burning its one-shot on a workspace-less attempt. The boot renders
  panes before the workspaces row lands, so the 0.7.55 rehydrate
  claim resolved no workspace, skipped the file browser activation,
  fetched with an empty cwd, and its one-shot flag blocked every later
  render, leaving the tab listed but contentless after a reload. The
  claim now resolves the workspace row before spending the shot; no
  row yet means the attempt waits for the next render and rehydrates
  once the snapshot lands. Verified live across three consecutive
  reloads with a clean console.

## 0.7.55 Release Notes
- Flat panels outside a split hold exactly one view and render no
  strip: their identity lives in the label rail chip and the location
  bar, and every second-view path auto-splits the host (old left,
  new right, focus on the fresh member). A visible split renders one
  merged header per member: the panel label plus accent, the view
  tab, and the ✕ ride one element (click focuses, double-click or F2
  renames, the ✕ leaves the split back to the rail, never a close).
  The view span inside the header carries the worktree and the view
  ("wt · view": row label, file basename, or Git view label) for
  every member kind, so the origin stays visible even under a
  custom panel name; the chip keeps pure identity.
- Grouped members drop their rail chip while inside a group (the
  merged header is their identity), and renaming them mounts the
  input in the header. The chip returns on any exit: drag-out to the
  rail, the ✕ ungroup, or the group dissolving below two members. A
  lone group still paints the rail so the drag-out exit stays
  reachable, so the rail lists ungrouped leaves plus one chip per
  group record. Empty fresh-mint panels stay reachable and groups
  survive subject switches as reopenable chips.
- The file endpoints honor absolute paths: an editor tab or external
  entry point carrying a filesystem-absolute path (with an empty cwd)
  resolved against the home directory and 400'd on a real file. Reads,
  writes, outline, content search, rename, and delete now resolve the
  absolute target directly, and a request that carries a real root
  still confines the target under it.
- Persisted editor tabs rehydrate after a reload: the tab survived in
  the stored tree but its content container never existed in the fresh
  document, so the pane rendered an empty slot. The claim pass now
  routes such a tab through the owning module once (a live open is
  never duplicated, a deleted file never loops the fetch).
- Panel close is real close everywhere: the pane menu's close, the
  flat panel ✕, `prefix E`, and `prefix X` drain each view through
  its own confirmation path (terminal ask, dirty editor confirm,
  Git silent), then drop the panel record with its views. No close
  migrates tabs into a sibling anymore, client or server: the
  store's `panel.close` splices the panel and its tabs, the
  under-two dissolve and subject heal stay.
- The pane menu Rename names the panel through the rail chip swap on
  every leaf (the tab rename entry is gone), and the merged header
  carries the same rename on double-click and F2.
- The dormant move-tab command follows the one-view rule now: a busy
  next pane gets a fresh split member that lands the tab (the source
  sheds the id through the shared removal choke point, so it never
  lives in two leaves), and a rejected server split refuses the move
  with nothing stranded. The docs dropped the chord rows for split
  right/down (`D`/`Shift+D`), move tab (`M`), and maximize
  (`Shift+M`): no such chords or buttons exist in the WebUI, splits
  are implicit, and maximize left with the stripless rework.
- The dormant move-tab command is deleted outright (review-round
  hygiene): its chord was gone and nothing called it; the two tests
  that pinned its split rule are gone with it.
- The strip-tab drop honors the one-view rule now: dropping a tab on
  a busy member's strip grows the split through the shared engine
  (fresh member beside the target, dropped view lands there, server
  mode pushes the emptied source's delta before the split ops so no
  response resurrects it), instead of stacking a second view into the
  busy member.
- Destructive file ops (write, rename, delete) refuse any target that
  escapes the request root, whatever the cwd: an empty or whitespace
  cwd roots them at the canonical home directory (macOS alias forms
  like `/tmp` vs `/private/tmp` resolve on both sides), and an in-root
  symlink pointing outside is refused. Only reads keep the
  home-allowed policy that persisted editor-tab rehydration needs.
  Every refusal leaves nothing behind.
- Inline handler payloads (pane ids, file paths in tab strips, rail
  chips, rename inputs) escape for the single-quoted JS-string layer
  AND the double-quoted HTML attribute layer: a filename like
  `a');payload;//` stays a string argument and `x" onmouseover=` stays
  inert text. The escaper lives in shared core with the plain
  attribute escaper beside it.
- The tab-strip drop recomputes its caret index from the release
  coordinates instead of a cached dataset slot, the sync pass pushes
  one `panel.update` per touched leaf (untouched leaves stay quiet),
  the markdown eye button exposes its edit/source/preview state to the
  bar repaint signature, and a server-op failure now resyncs from the
  server entry before demoting to local mode, so a lost response never
  forks the session against a live server.
- A corrupt panes sidecar parks its bytes in a `.bak` beside the file
  before the fresh-seed reset, merged headers carry `aria-selected`
  with the dangling `pane-<id>` references now backed by real mount
  ids, rename inputs take focus explicitly, and the member header
  and sidebar resize handle honor reduced-motion.
- Closing a built-in session is final for its panel tab data: the
  server drops the session's `panes-<session>.json` sidecar and the
  warm store entry along with the journal and dir (the default slot
  keeps its sidecar), so a same-name relaunch starts clean instead
  of resurrecting panels pointing at dead tabs. The cleanup pass
  also sweeps orphaned panes sidecars whose session dir is fully
  gone (never `default`, never a live name, warm entry, or a session
  dir the sweep can still see) and reports them in `swept_orphans`.
- Re-attaching a parked pane terminal no longer duplicates its
  output: the aux surface keeps its wterm instance across park and
  return, but the server replay used to append its whole tail into
  the still-populated buffer on every re-attach, so each park/return
  or socket-death cycle painted one extra copy of the scrollback.
  The attach now clears the surface first, the same contract as the
  primary shell's reset, so the replay repaints the tail exactly
  once.
- Editor and Git tab closes reach the server now: those ids are
  client-owned and the terminal sync pass never carried them, so a
  close stayed local and the next op response adopted the dead id
  back into the tree (seen live: a subject.set response resurrected
  a closed editor tab). Closes push their leaf delta as a
  `panel.update` before any reopen op fires, and a 15-second
  per-id tombstone keeps the adoption merge from healing the
  just-closed id back out of the close's own response; a legitimate
  reopen clears the mark. The reload rehydrate pays the same file
  browser state activation a sidebar visit pays (a narrow
  `activateWorkspace` export), so the first file fetch no longer
  rides an empty cwd and 400s.

## 0.7.54 Release Notes
- The terminal hub join race is closed: `start_attach` spawns the
  connect task before the joiner registers its queue, so a fast attach
  failure used to publish `herdr_error` to zero clients and leave the
  joiner on a queue nobody feeds or closes. `fail()` now records the
  error before flipping closed and `join()` delivers it to every late
  joiner (or closes immediately when the stream died without one),
  with two deterministic tests pinning both windows. A real browser
  tab could hit the same hang on a dead backend, so this was not just
  a CI flake fix.
- `Ctrl+P` inside the chat composer (desktop and mobile with a hardware
  keyboard) enqueues the message, the same submit as the 600ms Send
  hold: `POST /submit {enqueue:true}` writes kitty CSI-u Ctrl+Enter
  after the pasted text, so jcode queues it while working and submits
  it while idle. `Meta+P` rides the same path on macs, modified chords
  (`Ctrl+Shift+P`, `Ctrl+Alt+P`) stay with the browser, and the print
  dialog never opens from the composer. Unit tests pin the chord
  gating on both composers and the chat-colors e2e drives the real
  keydown through the served bundle on both layouts.
- The chat-colors e2e fixtures now carry a markdown assistant turn
  (heading, emphasis, inline code, table, fenced rust block) and the
  acceptance asserts the rendered DOM: the lazy marked+DOMPurify
  bundle upgrades the escaped fallback rows on the next poll, the
  sanitizer strips scripts, and headings/emphasis/code/fences exist
  in the live transcript on desktop and mobile.

## 0.7.53 Release Notes
- Default-named panels from another workspace carry their worktree
  branch as a prefix in the pane strip (a mixed tree with two "1" tabs
  now reads "feat 1" next to "1"), so cross-workspace panels are
  distinguishable at a glance. Editor and git tabs keep their own
  names; the prefix is a muted `::before` on the label span and the
  number stays the span text, so the number never ellipsizes away and
  the accessible name spells the full origin (`aria-label="Panel feat
  1"`).
- One label language across surfaces: the pane strip, the tab hover,
  and the window title all derive from the same visible-label chain
  (worktree branch, then workspace label, then number), so a foreign
  panel reads identically everywhere and the hover adds the workspace
  id for exact lookup.
- Every branch of the changed functions is pinned by tests: ghost
  tab ids, missing workspace records, empty name chains, the number
  fallback ladder, bare-context guards, the maximized-pane rail, the
  rename input, and the CSS clamp rules (2579 JS tests, cargo suites
  green).

## 0.7.52 Release Notes
- The session journal is now fsync-durable: `atomic_write` syncs the
  payload before the rename and best-effort syncs the parent directory
  after it, so power loss can no longer leave an empty or stale
  `session-journal.json` (rename alone was atomic for concurrent
  readers, not for crashes).
- Journaling is declared by the events themselves: `publish_event`
  treats a `.mutated` suffix on the event name as the structural-change
  marker (stripped before the wire publish) and sets a dirty flag that
  `handle_request` consumes after the response, so a future mutator
  journals automatically instead of depending on a parallel method
  whitelist that could drift. The flag decouples the persist from the
  data lock some publishers still hold when the event fires.
- Replay spawns the recovered shell tabs in parallel across workspaces
  (bounded at 8 workers, one workspace per worker so per-workspace tab
  order is preserved) instead of sequentially, so cold start stays flat
  in the number of workspaces. Rows are still created in journal order
  before any terminal spawns, and everything still completes before the
  listeners bind.

## 0.7.51 Release Notes
- Built-in sessions survive a server restart: the backend journals its
  workspace set (labels, cwds, shell tab labels, focused workspace) to
  `session-journal.json` in the canonical `<settings>/builtin/<session>/`
  directory on every structural mutation, and replays it before the
  listeners bind on the next cold start, so every client (browser, TUI)
  sees the recovered workspaces with no extra round-trips. Vanished
  checkouts are skipped, agent tabs stay closed, and a workspace closed
  before the restart stays closed.
- The journal directory is the canonical session directory even when
  the socket pair exceeded the 100-byte sun_path budget and fell back
  to the hashed `/tmp/herdr-webui-builtin-*` directory; session close
  and cleanup remove the journal from both homes, keeping closed-means-
  closed (an explicitly closed session relaunches empty).

## 0.7.50 Release Notes
- The TUI settings overlay shows the running version in the bottom
  border (right-aligned `v<version>`, the same build.rs-stamped string
  `herdr-webui --version` prints), so an installed TUI can be identified
  without leaving the screen.
- Every service subcommand now honors a Homebrew install:
  `install-mac`/`install-linux` start the brew service, `update-mac`/
  `update-linux` and `restart` run `brew services restart`, and `start`/
  `stop`/`uninstall-*` map to their brew verbs. Previously `update-mac`
  called `brew services start`, a no-op on a running service, so the
  refresh after `brew upgrade` never happened, and `start`/`stop`/
  `restart` went straight to launchctl/systemctl and failed on
  brew-installed machines (Homebrew keeps its own service label).
- The desktop and mobile shells now define `--font` and `--font-mono`
  tokens next to `--mono-font`, so the rules that referenced them
  (editor find inputs, git log workbench, lens tool output) stop
  silently falling back to inherited fonts. `font: 12px var(--font)`
  was an invalid shorthand while the variable stayed undefined; the
  find inputs rendered in the body font instead of the intended stack.
- A custom-property sweep fixed the remaining fallback-less
  references to never-defined tokens: pane tabs and notes now read the
  `--text`/`--text-dim` aliases declared in the desktop shell, the git
  toast uses the real `--panel` and `--shadow-card` tokens, the mobile
  search card uses `--shadow-card`, and the diff editor band markers
  carry inline fallbacks. A new guard in the CSS coverage suite fails
  the build on any future `var(--x)` reference that has neither a
  producer nor a fallback, plus a Rust backstop asserting both shipped
  bundles keep the tokens.

## 0.7.49 Release Notes
- Split-tile previews of fullscreen TUI agents are composed screens
  again: the builtin pane.read accepts format=screen and VT-emulates a
  bounded 256KB scrollback tail through the terminal_text_lossy
  emulator, so unfocused tiles of a fullscreen program (like jcode)
  show composed screen rows instead of glued draw fragments. The
  default ANSI-strip path stays byte-identical and external herdr
  sessions keep the plain read.
- src/tui reaches literal 100% changed-line coverage: every reachable
  line is tested (827 tests, up from 797), and the handful of lines
  that cannot be hit deterministically carry why-comments instead —
  mostly macOS EPIPE propagation races where no fixture drop point
  lands inside the client's write window. The pane.read screen-tail
  copy is deduped and the git fetch fixture is deterministic (it no
  longer answers a probe socket that already closed, killing the CI
  flake).

## 0.7.48 Release Notes
- Wrapping and scroll replace truncation across the TUI: budgets are
  display-width aware (unicode_width, CJK included), wrap_plain
  hard-breaks over-wide words and never emits blank rows, the session
  manager got its scroll clamp back, the settings overlay wraps values
  and grows one row per wrapped line, and tiny terminals (zero-height,
  one row, narrow) never panic.
- Hints and legend make the next actions visible: the footer keeps the
  discovery tail (? help) when shrinking, fired chords echo into the
  status line, the armed prefix lists every dispatchable chord per
  screen context (git screens get blame/stash, others move/zoom), and
  hints state the real key forms, prefix chords included. fit_hint
  falls back to its first segment for hints without a discovery tail,
  so the footer never blanks at small budgets.
- Worktree create defaults align across surfaces: the chain runs
  base -> branch -> path, base prefills from the tiers (local main >
  master > origin/main > first), the branch seeds from the picked base
  with origin/ and upstream/ prefixes stripped, and the path prefills
  <root>/<repo>/<slug> under the configured worktree root. Desktop
  open-modal base prefills only when empty, mobile keeps its prefill
  rule, both share the same tier order as the TUI.
- Shortcut collisions drop: digits, b/h/o view jumps, y/d file verbs
  and the 0 help alias left the prefix map in favor of in-screen
  c commit, Shift+B branches, Enter log compare; attach keeps a
  passthrough toggle (in-TUI p, desktop armed-state guard) so Ctrl+B
  never gets eaten by a PTY mid-chord. A stale prefix cancels on
  attach.
- Changed-line coverage is 100% on both sides (648/648 Rust, 810/810
  JS, every file individually), and the pty acceptance tests follow
  the reworked hints and the settings overlay growth.

## 0.7.47 Release Notes
- Onboarding tour on both surfaces: an 8-step guided walkthrough that
  spotlights each region (search palette, workspaces, agents, panels,
  terminal, sidebar, help, footer) and runs the real shortcut while
  the card explains it. The WebUI auto-starts ~600ms after boot when
  no localStorage record exists and replays from the Help modal; the
  TUI opens it with T from the Help overlay.
- The tour owns every key while active: the WebUI captures in the
  capture phase before handleGlobalShortcut, the TUI guards
  handle_key before the Ctrl+B prefix and the lens, so no chord
  leaks under the card. Closing restores the pre-tour state, including
  any modal or palette a demo opened.
- Chord labels follow the configured shortcut map on the WebUI (remap
  in Settings and the tour text follows); the TUI keeps a
  code-constant table synced with keys.rs in the same commit. Both
  surfaces teach the same 8 steps in the same order, documented in
  docs/onboarding-tour.md.

## 0.7.46 Release Notes
- The TUI Terminal screen splits into tiles: Ctrl+B s arms split
  mode (hjkl places the new pane, Tab flips orientation, p picks the
  pane, Enter confirms), Ctrl+B m moves tiles, Ctrl+B z zooms one,
  and closing the last tile promotes its sibling. Auto-split anchors
  the new tile beside the pane the user was looking at, and opening
  or creating a workspace splits it beside the focus.
- Ctrl+B Shift+Z resizes tiles: h/l narrow/widen, j/k
  shorten/lengthen the focused tile, Enter/Esc close. Sizes live as
  weights on the split tree, so resized layouts survive inserts,
  removes, and swaps; tiles clamp at a 4-cell minimum.
- Tile headers carry workspace identity (label, folder, worktree
  chip, branch) and the pane's terminal title (OSC 0/2, stripped of
  activity suffixes and spinner frames). The name slot falls back
  label -> display agent -> agent -> title -> shell.
- A pane that dies (server shutdown, broken pipe) keeps its reason
  on screen for 2 seconds: refreshes used to wipe the error before
  the first draw could render it, and Ctrl-G acknowledges and clears
  it on detach.
- TUI test coverage pushed to 100% line coverage over src/tui/ and
  the herdr-webui-tui binary.

## 0.7.45 Release Notes
- Chat lens conversations render markdown: assistant messages go
  through the shared marked+DOMPurify pipeline with mermaid support,
  the parsed HTML is cached per text so the periodic poll
  re-serialization never flickers, and rows show an escaped plain-text
  fallback until the lazily loaded bundle arrives (user rows stay plain
  text so prompts read exactly as typed).
- Holding the Send button for 600ms submits with Ctrl+Enter instead of
  Enter: the backend writes kitty CSI-u ESC[13;5u after the pasted
  text, which jcode reads as enqueue-while-working (the message queues
  into the running agent) and as a plain submit while idle. The button
  shows a ring animation during the hold, with a reduced-motion
  fallback, and a status note announces the queued outcome. The TUI
  client gains the matching submit_pane_enqueued method with a
  wire-contract test.
- Terminal input fixes: chooser clicks are no longer swallowed by the
  lens keydown gates, SGR mouse-reporting mode is reset when a TUI
  exits so its escape bytes stop leaking into the pane stream, and
  attaching to a pane with very long scrollback sends a bounded
  line-aligned tail instead of replaying the whole ring.

## 0.7.44 Release Notes
- The git log panel gains a comparison chip that shows how HEAD relates
  to the repository's base branch: it reads ahead/behind counts locally,
  falls back to origin/master or origin/main (whichever exists) when the
  local ref is missing, and hides itself on repositories that have
  neither. Selecting the chip opens the log filtered to the commits HEAD
  is behind, so catch-up reading is one click.
- Test coverage now sits above 90% across the three UI languages. The
  desktop shortcuts module grew a dispatch-focused suite (chord actions,
  prefix arming, stash/conflict resolution, help dialog, configured
  overrides), the git cleanup/file/commit endpoints gained error-path
  tests, and a new CSS selector coverage test defines CSS coverage as
  every shipped class selector having a runtime producer. That test
  caught two dead .refreshing rules left behind by the refresh-button
  refactor; they are gone.

## 0.7.43 Release Notes
- The git sidepanel opens the remote forge directly: the Repo button
  now goes to the repository home page (it used to open the current
  branch page, hiding the repo root behind a branch detour), and a new
  Branch button next to it opens the current branch page. The backend
  status payload gains `repo_home_url` (the normalized remote base),
  and the Branch button only renders when the remote actually has the
  branch, so a never-pushed branch shows no button instead of a link
  that 404s. Forge URL shapes (GitHub, Bitbucket, GitLab and lookalike
  host guarding) stay owned by the server; the buttons read the cached
  status fields and open synchronously with no extra fetch.

## 0.7.42 Release Notes
- Terminal text selection works again in panes running mouse-tracking
  TUIs such as jcode, Neovim, or Helix. Those apps enable SGR mouse
  reporting (DECSET 1000 + 1006), and the browser terminal's input
  class answered every mousedown with `preventDefault()`, which kills
  the browser's native selection before it starts, while emitting SGR
  mouse bytes the pane never asked for. Interception is now gated on
  the pane's opt-in mouse reporting: with reporting off (the default)
  mousedown reaches the browser and drag selects text normally, with
  reporting on the TUI keeps receiving its events. Two wiring bugs
  found by a real-Chrome end-to-end driver are part of the fix: the
  gate targeted the WTerm instance while `handleMouse` lives on the
  internal input class (making the gate a silent no-op), and the gate
  ran before `term.init()` created that class, so it is re-applied
  after init. Wheel events also honor the gate, so plain scrollbacks
  through long output stay native. The e2e driver boots an isolated
  server plus headless Chrome and proves drag-selection with reporting
  off, no selection with it on, and SGR forwarding on wheel.

## 0.7.41 Release Notes
- Auth now scans every `Cookie` header field for the session cookie
  instead of only the first. Chrome sends one field per cookie over
  HTTP/2 (cookie crumbing, since M120), so when older cookies share the
  host (for example grafana on 127.0.0.1) the session cookie sat in a
  later field and every request read as logged out. The visible symptom
  was an endless login loop: login succeeds, the reload lands back on
  the login page. Logout reads the token through the same scan, so it
  still revokes exactly the caller's session.

## 0.7.40 Release Notes
- Browser terminals forward OSC 10/11/12 color query replies to the
  PTY instead of filtering them, matching native terminals. Terminal
  apps that query the background color (jcode, Neovim, Helix, fzf, bat)
  now detect the WebUI light/dark theme automatically, because the
  renderer core answers with the live theme colors. Mouse-report
  filtering is unchanged.
- The TUI theme query now asks only OSC 11 (background) with a 120 ms
  budget, instead of OSC 10+11 with 400 ms: fewer bytes, and no second
  reply that can leak into the input stream when a terminal answers
  slowly. The light/dark classification is a tested pure function on
  the background color, using the same perceptual-lightness 0.5
  threshold jcode uses, so both tools agree on any background.

## 0.7.39 Release Notes
- install-mac/update-mac/uninstall-mac now detect a Homebrew install
  (the herdr-webui Cellar, or HERDR_WEBUI_BREW_CELLAR) and delegate to
  brew services instead of maintaining a private LaunchAgent next to
  it: update-mac just restarts the brew service, uninstall-mac stops
  it and leaves the formula to brew uninstall. Machines without the
  formula keep the private layout unchanged.

## 0.7.38 Release Notes
- Dependency refresh: interprocess 2.4.5 to 2.4.7, tokio 1.53 to
  1.54.1, unicode-width 0.2.2 to 0.2.3, and syn 2 to 3 (the
  test_env_guard test-support module follows the new syn::TypePath
  initializer shape). No behavior changes; full CI passes on macOS.

## 0.7.37 Release Notes
- Every desktop shortcut surface now covers its actions, and the hint
  toast always names the configured binding. Git sync (pull/push/fetch,
  pull-rebase), the cleanup tab, stash push/apply/pop/drop, conflict
  resolution (use HEAD/parent/remote, mark resolved), the session
  manager, terminal jump-to-latest, the chat lens toggle, the right
  rail view cycle, markdown view cycle, and notes new/back all carry
  prefix chords, sit in the shortcut editor, and toast the remapped key.
  Context menus (file browser rows, git file rows, log rows) open with
  the Menu key or Shift+F10, Enter submits the commit modal, and arming
  the prefix lets git chords answer first while the drawer is visible.
  Two bugs went with them: a remapped file-browser nextMatch key is
  honored now (it was hardcoded to the arrows), and the help modal
  derives every displayed chord from the configured maps instead of
  hardcoding defaults.
- Documentation caught up with the code: the parity matrix reflects
  the real desktop/mobile/TUI state (content search TUI scope, mobile
  LSP/layout sections, browsable TUI worktree overlays, plus rows for
  Kitty graphics, attention alerts, no-sleep, hint toasts, and the
  other asymmetric features), the git log workbench replaces the stale
  four-column description, settings/endpoints/caps tables list the
  keys and limits the code actually enforces, Argon2id auth and the
  session-token sidecar are documented, and the release notes carry a
  full version history table.
- The installed service no longer bakes a bind into the LaunchAgent
  plist. A bare `make install-mac` (and the brew service) starts
  without `--bind` and honors `webui-settings.json` on every start, so
  a port or TLS change in the settings takes effect on restart without
  reinstalling. Only an explicit `--bind` at install time pins the
  port; preview instances keep their own. Linux units get the same
  treatment for `--https`.
- The plaintext password in `webui-settings.json` is replaced by a
  non-recoverable Argon2id PHC hash (`password_hash`). Loading a file
  with the old plaintext key migrates it in place and rewrites the
  file without the plaintext, saves always write the hash, and the
  settings form verifies a same-password resubmission against the
  stored hash so identical credentials no longer rotate the session.
- New `herdr-webui set-password` subcommand (--user NAME, --password
  VALUE | --stdin, --clear) sets or clears the credential offline,
  with a hidden double prompt on a TTY. Clearing refuses non-loopback
  binds and drops the persisted session sidecar, so old tokens die
  with the old credential.
- The TUI can no longer log in with the stored password (the file
  only holds a hash now), so on a 401 it replays live session tokens
  from the session-token sidecar, LRU-coldest first, and surfaces the
  401 only when no token works.
- The live jcode detection e2e skips its working-flip assertions when
  the isolated home has no usable provider (the turn errors in ~16ms,
  under the 500ms detector sample); boot and idle detection stay
  asserted.
- Every surface that opens a workspace or worktree goes straight to
  the folder picker: location bar handoffs, dashboard cards, search
  modal rows, and the Ctrl+B chords dropped their confirmation
  dialogs. Destructive confirms stay (delete branch, create branch,
  close session, discard, stash, reset, pull-base continuation).
- Test coverage for the web assets now sits above 90% statement
  coverage on every file (39 files were under), measured with merged
  V8 coverage over the full JS suite; the suite grew by 404 tests and
  a covcheck helper reads per-file numbers from a merged report.
- The git log workbench and the open-folder redesign land together. The
  log tab gained a scroll and focus restore that survives every
  re-render (nested table, browser and details scroll, the search
  input's selection, and a clamp that pushes the anchored row below
  the sticky searchbar and table head), live compare and repo links on
  log actions, a resizable keyboard-accessible commit details pane, and
  the PR toast now only fires after pushing a non-default branch. Every
  worktree open/create entry lands in the shared discovery popover
  (workspace strip, search palette, drawer, git-log rows), folder,
  branch and worktree popovers share one implementation anchored to
  the chip that opened them, the create form's Base ref is a dropdown
  on the field itself, a failed TUI worktree create keeps its pull
  prompt open for a same-draft retry, and pull-base passes --no-rebase
  so the fast-forward promise holds for pull.rebase users.
- Switching between the branch and worktree chip popovers no longer drops
  the popover into the viewport's top-left corner. Opening one closed the
  other first, and that close re-rendered the bar and detached the chip
  the user had just clicked; the anchor then read a zero rect and clamped
  to the corner. Both openers now measure the chip before closing
  anything, so the popover always lands under the chip that opened it.
- Every folder, branch, and worktree popover now shares one implementation:
  the same row markup, list ordering, and create-form styling, all
  anchored locally to the chip or field that opened them. Discovery rows
  reuse the chip popover's row builder (current-branch check, hover
  metadata, checked-out badges; the delete action stays on the chip
  popover), the branch list body (filter pinning, remote ordering,
  load-more, empty states) is one helper for all three popovers, and the
  discovery popover no longer renders rows with its own hand-rolled
  markup. Typing in a filter never re-runs git: the popover's own
  opening probe already delivered the full remote list (the payload
  has no server-side cap; the preload count is a render cap), so every
  keystroke is a pure local operation.
- The diverged-base question (pull requested but the base cannot
  fast-forward) is one shared helper now: the desktop worktree modal, the
  location bar create form, and the mobile create sheet all ask the same
  message through their own confirm surface, and the worktree path
  builders (root resolution, path join, branch slug) live in the shared
  helpers instead of being re-implemented per surface.
- The create form has one Base-ref picker, and the Base input is its
  only trigger. The old browser datalist plus Load refs / Fetch remotes
  controls sat next to the controlled dropdown and duplicated its job
  with a second endpoint; they are gone, and so is the separate chevron
  button: a caret drawn inside the field shows the dropdown, the input
  click opens it (and never closes it), the branch create form keeps
  free-text Base with no dropdown, and both create paths use the same
  free-text fallback to the current branch as before.
- Opening a folder that is a plain checkout on a non-default branch now
  offers the default branch first. The discovery list shows an
  "Open on main" style row above the branch list naming the current
  branch; picking it opens the folder and switches to the default
  branch in one confirmed action, while the regular rows keep the
  plain open and explicit switch paths.
- The create view is form-only in both discovery modes, and the Base
  dropdown got the geometry it needed. The dropdown now anchors to
  the Base field instead of pushing the form down: it overlays the
  rows below, caps its own height to the viewport, and flips above
  the field when the screen has no room under it. The dropdown trigger
  stays in the worktree create form only, the branch create form keeps its
  own list, a picker left open never leaks into a re-entered create
  view, a successful retry puts focus back on the dropdown filter,
  and cancel after a branch-chip create entry restores the branch
  list it came from instead of the worktree rows.
- A failed worktree create keeps the TUI pull prompt open. The prompt
  closed on a backend error and left the git error in the footer with
  no retry affordance, so creating again meant re-typing `c` and the
  whole branch/path/base chain; now the pull question stays up with
  the error, Enter retries the same draft, and Esc abandons it.
- The worktree create form and the branch picker share one popover, and
  the branch picker is now a dropdown on the Base ref field itself. The
  create view in the worktrees list rendered the form alone, so the
  base ref had to be typed blind; it now shows just the form, and a
  click on the Base ref field opens a filter plus local and remote branch
  rows in a dropdown anchored to the field. Clicking a row fills the
  Base ref field and closes the dropdown, Escape closes the dropdown
  before the popover, and the same shape applies when creating from
  the branches list. A failed branch read names the failure and offers
  a retry instead of a false empty list.
- Open workspace no longer silently opens the seeded default folder.
  The button (empty location bar, project dashboard, palette, prefix
  shortcut) seeded the configured default folder straight into
  discovery, and when that folder is not a git checkout discovery's
  plain-folder rule opened it immediately: one click created and
  selected a workspace on whatever the default folder is, usually the
  home directory, with no folder ever chosen by the user. These
  entries now open the folder picker first (same selector the path
  chip uses, seeded with the default folder): the pick decides what
  opens. Every folder reaching discovery keeps the immediate open.
- Every entry to open a folder or workspace behaves the same. The
  project dashboard card, the search palette row, and the newWorkspace
  and openWorktrees prefix shortcuts all call the same folder picker
  the location bar's Open workspace button uses, instead of the
  dashboard and palette branching to a seeded discovery popover.
- Opening a folder or workspace asks no questions. Six confirm dialogs
  that gated opens are gone: the branch popover's worktree handoff,
  the worktree popover row, the discovery popover's open-and-switch,
  branch-row worktree handoff, and worktree row (desktop), and the
  mobile worktree sheet's row open. Destructive confirms (delete
  branch, close session, discard, create-branch switch) keep their
  dialogs; the open itself runs straight through.
- The discovery popover opens from the empty dashboard too. The empty
  boot state rendered no popover slot, treated two empty working
  directories as different discovery contexts, and the opening click
  closed the popover it had just opened, so "Open workspace or
  worktree" did nothing visible from a fresh app; all three are fixed
  with regressions.
- Pull-base stays a fast-forward when the user has `pull.rebase`
  configured. `git pull --ff-only` alone still rebases and fails on any
  dirty tree, so the checkbox's "fast-forward" promise was wrong on
  desktop, TUI and mobile; the pull now passes `--no-rebase`.
- Every worktree open/create entry now lands in the desktop discovery
  flow. The workspace strip's worktree chip, the search palette, KeyT,
  new-workspace/new-panel fallbacks, the worktrees drawer, and git-log
  branch rows all open the shared discovery popover instead of the old
  modal, and create entries prefill the base from the selected
  checkout's branch.
- Worktree creation can pull the base first, everywhere. The desktop
  inline form's pull-base checkbox now has TUI and mobile parity: the
  TUI create prompt asks for the base ref after the checkout path
  (adding the word `pull` fast-forwards it first), and the mobile
  worktrees screen shows the same checkbox and sends `pull_base` on the
  create POST. A base that cannot fast-forward offers creating without
  the pull on desktop and mobile; the TUI shows the git error.
- Picking a folder from the desktop location bar now shows its worktrees or branches before opening it. Non-git folders open directly. An "Open folder as workspace" action stays available while discovery loads or fails, and branches checked out elsewhere open that worktree instead of attempting a switch.
- New branches and worktrees can start from a local or remote ref, with an explicit Fetch remotes action. Worktree creation stays in the discovery dialog with branch-name and base fields, using a generated checkout path. If opening a folder succeeds but switching its branch fails, the folder stays open and the error explains the partial result.
- Git diff coloring is back in every layout. Unified hunks rendered zero rows since the browser-logic move made the renderer depend on server chunk rows that only side-by-side ever had, so the client now derives unified rows and side-by-side pairs from chunk lines when the server sends none, which also covers large-diff previews that strip server rows. Row backgrounds had been silently invalid since the theme rework wrote color-mix percentages without the percent sign, so 11 tint declarations dropped their backgrounds while borders kept working and hid the bug. The diff color variables also only resolved inside the sidebar panel, while diff rows render in center pane tabs since the split-pane rework, so the variable block now scopes onto the pane mounts too.
- Brew now runs the WebUI as a service. The tap formula ships a
  `service` block, so `brew services start alecuba16/tap/herdr-webui`
  runs it as a background LaunchAgent/systemd unit that starts at login
  and restarts across upgrades; `keep_alive` relaunches it if it dies.
  The service passes no flags, so bind, TLS, and credentials live in
  `webui-settings.json`, and output lands in
  `$(brew --prefix)/var/log/herdr-webui.err.log` (WebUI logs to stderr).
  The README and installation docs lead with `brew services start` and
  keep `install-mac`/`install-linux` as the alternative, with a warning
  that running both leaves two agents fighting over port 8787.
- Release tooling fixes riding along: the tap token preflight checks the
  401/403 itself with a curl bearer call instead of unauthenticated `gh
  api` (which rejected good tokens), and the formula test line uses
  `shell_output("#{bin}/herdr-webui --version")`.
- Branch deletes and worktree removals cascade like switches. The git
  drawer's cleanup tab (bulk and single deletes, worktree removes) now
  runs the same cross-surface cascade a branch switch does, because a
  deleted current branch auto-switches to main/master on the server
  and a removed worktree drops rows everywhere. On the server, every
  transport (HTTP and the TUI/builtin socket path) drops the 2s
  `worktree.list` cache for the touched cwd on switch, current-branch
  delete, worktree remove, and prune; the builtin backend's own
  worktree create/remove do the same. The TUI's cleanup delete and
  prune drop its stamp cache entries so badges never answer with the
  removed rows.
- Branch switches keep every folder-scoped surface honest. A switch or
  create from the location bar, the git drawer, the TUI, or mobile now
  invalidates what it staled: the server drops its 2s `worktree.list`
  cache entry for the switched cwd, the drawer re-searches its status
  and diff parks, the file explorer reloads the tree when it is
  showing the switched folder (git status colors move with HEAD), an
  open search panel re-runs its search, the rail's parked status drops,
  and worktree rows re-sync on the next shell refresh. The TUI's branch
  badge no longer answers from its 2s stamp cache right after a switch.
- Search panel opens anchor where its results came from. The panel
  scopes results to the selected workspace, and its file and match
  opens now pass that workspace through, so they open in the workspace
  the results list searched instead of the default folder. The palette
  keeps its default-folder anchoring because that is the root it
  searches. Mobile search opens follow the same rule.
- The location bar's branch popover gains a `＋ Create worktree` action.
  Plain-checkout repos render path + branch chips with no worktree chip,
  so the branch popover was the one git selector that could not start a
  worktree. The action opens the existing worktree create modal prefilled
  with the current branch, and after creation the workspace switches to
  the new worktree while panels in the old workspace stay open.
- TUI session manager. `Ctrl+B Shift+P` opens the session manager
  overlay the webui already had: rows load from the same
  `/api/sessions` endpoint on every open, `Enter` targets the selected
  running session, `l` launches or revives one, `x` closes its backend,
  `c` cleans up stale built-in slots, and `n` opens a typed-name prompt
  that launches a new built-in session and switches to it. Switching
  rebuilds the backend client on the new session's sockets and resets
  the view the way the webui `switchSession` teardown does (selection,
  tail, lens, per-pane buffers), and a generation counter tells the
  event loop to detach a live terminal still bound to the old socket.
- TUI shortcut parity fixes from the audit: prefix `G` toggles
  stage-all (webui `KeyG`), plain `i` focuses the git file list
  (webui `focusFile`, previously unbound; the cwd picker keeps
  `Shift+I`), and the prefix chord window arms for 5 seconds like the
  desktop prefix overlay.
- Mobile git core ops. The git screen gains a stage-all toggle with
  the webui `KeyG` semantics (unstage-all when something is staged),
  an amend checkbox in the commit sheet, branch delete with the same
  confirm dialog as the desktop trash icon, and pull/push/fetch
  buttons gated by the ahead/behind status so a disabled button
  explains itself. Log, stash, cleanup, tag/reset/rebase stay
  desktop/TUI per the parity plan.
- herdr 0.9.5 protocol sync. The tested external backend range widens from
  `0.9.0` to `0.9.0`-`0.9.5`: herdr kept client protocol `22` across the
  whole 0.9.x series, so every patch release classifies as Compatible
  instead of UntestedNewer and the compat gate no longer scares users off
  a current binary. The wire mirror gains the `HostDefaultColor` input
  event (upstream #4710, host default fg/bg color changes riding the same
  input stream) so an enclosing input frame from a 0.9.5 backend cannot
  fail deserialization, with a bincode roundtrip test pinning the shape.
  An `events_lost` subscription error frame (upstream #4225, herdr 0.9.2+
  reporting a reader that fell behind retained history) now breaks the
  events loop for an immediate resubscribe instead of forwarding the
  error as a bogus event, closing the silent-gap desync between browser
  state and backend state.
- External-mode events fixed end to end. The events loop subscribed to
  `pane.agent_status_changed` without a `pane_id`, but every herdr 0.9.x
  external daemon requires one (no wildcard exists), so the daemon rejected
  the whole `events.subscribe` request and the webui resubscribed forever
  with zero events delivered; the browser's tab/pane/layout updates fell
  back to polling and the `events_lost` handler could never fire. The
  invalid subscription is gone (agent status still reaches the UI through
  the agents row it refreshes from snapshot data), and `subscribe()` now
  treats an error ack as a failure instead of a healthy stream, so a
  rejected subscription surfaces its message instead of cycling silently.
  The events loop now forwards that detail ("events.subscribe rejected:
  ...", connect errors) to the browser instead of a generic string, so a
  dead or rejecting backend names itself in the events error frame. Both
  found by live-validating the events path against a real herdr 0.9.5
  daemon; builtin mode was unaffected (it ignores subscription params).
  The resubscribe path is live-proven too: after a `kill -9` daemon
  restart, the events loop reconnects, resubscribes, and delivers events
  again.
- Filter results in the file browser render every row as its own tab stop,
  so Tab walked file by file while the arrows only cycled matches from
  the input. The rows now use a roving tabindex with one tab stop on the
  selected row and carry their own keydown handler: Up and Down move the
  selection row by row, Left and Right collapse or expand the focused
  folder group, Enter opens a file or toggles a folder. Results group
  into ancestor folder rows with per-folder collapse state that resets on
  a fresh query, and Tab keeps moving between sections: input, filter
  controls, tree, and out. A new acceptance run (just
  filter-tree-keyboard-e2e) drives the real app with trusted key events
  in a headless browser and checks the whole contract.
- Desktop is now fully keyboard operable. The search palette and the
  sidebar search panel move through results with the arrows and open the
  pick with Enter, every overlay traps Tab inside itself and closes on
  Escape, and closing one hands focus back to the control that opened
  it. Modals drag by their title bar and the offset resets on reopen.
  The git drawer tree rows, workspace cards, and settings sections all
  carry role=button/treeitem with tabindex, so the delegated Enter and
  Space twin reaches every action. Workspace rename, previously a
  double-click shortcut, now also starts from the keyboard: Enter or F2
  on the selected card, F2 on any other. LSP diagnostic rows are
  buttons that jump from Enter or Space. Focus rings cover every
  remaining bare control. docs/ui-parity.md documents the keyboard
  contract across desktop, mobile, and TUI, and live probes
  (scripts/e2e/keyboard-drag-validation.sh, 54 checks, plus the desktop
  and mobile keyboard-guards audits) fail on any keyboard-dead
  control.
- Path search now ranks the whole match set, nearest match first, so a
  deep result such as a repository under ~/Documents lands on the first
  page instead of behind many load-more clicks. fzf ranks the matches when
  the boot probe finds it, otherwise the built-in scorer orders the page,
  and settings say which ranker is active and hint at `brew install fzf`
  when it is missing. Offset-only pagination replaces the visit cursor, so
  every page re-ranks the same set and no match sits behind a stale visit
  cap. Each surface got its own root: the sidebar panel searches only the
  selected workspace and says so when none is selected, the palette and
  mobile search use the settings default folder with ~ as fallback, and
  pickers keep their selected folder.
- TUI: an action's status line now holds for a moment against the
  periodic backend summary. The event loop drains the background
  refresh in the same pass that renders key feedback, so a branch
  switch could be overwritten before the frame appeared, which both
  hid the outcome from users and stalled the branch-picker acceptance
  test on CI. A keypress owns the status line: its outcome holds the
  line for two seconds, then the summary regains it.
- Location-bar popovers are hardened against races and lost focus. Each
  opening now carries a request id with its workspace and folder, so a
  close-and-reopen or a workspace switch can no longer land an older
  fetch into the fresh list, and row actions refuse to run when their
  opening is gone. Escape hands focus back to the chip that opened the
  popover, chips and inputs carry aria labels, the popovers are named
  dialogs, and an anchor near the right viewport edge shifts back so
  the popover never overflows. The drawer shortcut handler yields to an
  open bar popover (Escape closes only the popover, Enter reaches the
  new-branch field), and inline switch arguments percent-encode
  apostrophes, which are Git-valid in branch names and worktree paths.
- The bar strip is always present. It renders from boot with a muted
  hint when no workspace is selected instead of hiding, every chip
  leads with an icon (folder, link, git), and with no folder at all the
  empty state is an Open workspace button that triggers the same
  open-workspace action the palette and dashboard use.
- Branch rows whose branch is checked out in a sibling worktree
  reroute through the shared folder-change flow instead of posting a
  switch git always refuses, and such rows carry a worktree badge
  naming the folder. Bar folder changes (path picker, worktree rows,
  the branch reroute) close the workspace left behind when it holds no
  tabs, reading the same server panel counts the last-terminal
  autoclose uses. A branch switch or create from the bar also tells
  the git drawer to drop its cached status and diffs for that folder,
  so it no longer serves pre-mutation data.
- The worktree list reports the repository root even when queried from
  a lane. The builtin derived its source identity from the queried
  folder's toplevel, which inside a linked worktree names the lane
  itself, so main-vs-linked was misjudged and a lane stamped as not
  linked. The porcelain list always leads with the main checkout, so
  the identity now comes from that first row, and builtin backend
  workspaces carry the worktree metadata the location bar needs.
- Mobile gets a location strip under the header mirroring the desktop
  bar: the path pill opens the folder picker, the worktree pill appears
  for linked worktree stamps only, and the branch pill prefers the
  cwd-scoped git status. The pills open bottom sheets pinned to the
  checkout they were opened for: the branch sheet switches, creates
  and reroutes branches held by sibling worktrees, the worktree sheet
  opens sibling checkouts and routes creation to the worktrees
  screen, and both dismiss themselves when the workspace switches
  underneath. A folder switch also silently closes the workspace left
  behind when it holds no panels, matching the desktop autoclose.
- The TUI tab bar carries the workspace folder, a worktree token for
  linked lanes, and the branch, mirroring the desktop location bar,
  and prefix v opens a branch picker overlay: enter switches, reroutes
  to the worktree already holding the branch, or creates the branch
  from the typed filter. The linked badge no longer marks the main
  checkout: the TUI keeps a per-cwd worktree stamp derived from the
  reply's source envelope, and the parity round trip drives its
  switch through the git screen Branches view.
- Sidebar width drags are preview-driven. The drag no longer resizes the
  grid mid-gesture: a ghost column (the `.sidebar-preview` overlay, an
  accent-tinted slab anchored to the viewport edge) tracks where the
  sidebar would land, and the real grid only moves on release, when the
  ghost fades out over a 120ms `grid-template-columns` transition on
  `#app` (skipped under prefers-reduced-motion). A release that would
  land below the stock 330/320px minimum snaps to whichever edge is
  closer to the pointer: the minimum itself, or fully collapsed. The
  collapsed bar keeps the same contract: an outward drag previews the
  reopen at the dragged width and commits it on release (floored at the
  stock minimum), an inward drag on the open bar previews, and a
  release closer to closed collapses. The ghost carries no text; crossing
  into the collapse zone swaps it for a strip the width of the collapsed
  bar: backing out restores the full ghost at the pointer width, so the
  collapse stays reversible while the button is held. The drag also
  listens on window while armed (some browsers deliver pointermove to
  the element under the cursor instead of the capturing one), and a move
  with no button held commits the pending width instead of dragging on.
  Click suppression is one-shot per gesture, so a plain click after a
  drag still toggles. Click toggles, arrow-key steps,
  and double-click reset stay instant (they never ride the transition
  class). Unit tests pin the contract on both strips (frozen grid
  mid-drag, ghost width, closing strip, reversible collapse,
  snap-to-closest, expand-from-collapsed commit,
  cancel commits the pending width, persistence, click suppression,
  missed-release commit, window-pipe drag).
- The git drawer no longer mutes keyboard input aimed at the terminal.
  Its window-capture keydown handler consumed every key whose target sat
  outside the drawer, including the wterm textarea that carries all
  terminal input, so with the drawer visible the focused terminal behind
  it was completely keyboard-dead: no Ctrl+C, no typing, nothing, and
  neither the rail toggle nor closing the git center tab cleared the
  drawer's visible state, so there was no escape short of hiding the
  whole drawer. Keys targeted at the terminal surface (the wterm textarea
  or anything inside the terminal shell) now pass through; other
  outside-drawer keys stay muted so page shortcuts do not leak. The
  rail-collapse hole got the same treatment: the toggle hides the whole
  sidebar column while the drawer state stays open, so the capture
  handler now reads visible as on screen (state.visible, the sidebar not
  collapsed, and a center git pane tab active counts as visible too since
  the collapse does not hide it), and hiding the column hands a focus
  stuck inside it to the terminal. The acceptance probe drives the
  regression through the real key pipeline (a dispatchKeyEvent Ctrl+C
  reaches the PTY with the drawer open), and a headed Chrome pass covers
  the rest: real rail clicks, drawer state staying open behind the
  collapsed column, a real Ctrl+C stopping the stream, re-expand
  restoring the drawer, typing reaching the PTY with the drawer open,
  and the center git tab keeping its prefix chords alive behind the
  collapse.
- Folder and branch switching move to the desktop location bar. The new bar
  above the workspace panes shows the workspace folder as a path chip
  (plus worktree and branch chips for git checkouts); clicking the path
  chip opens the directory picker and switches the workspace to the
  chosen folder, opening it as a workspace when it is not one yet. The
  branch chip opens a branch popover: local branches with the current
  one pinned at the top, remote branches capped by the preload setting
  until filtered or expanded, a filter input, row trash icons that
  delete non-current local branches, and a new-branch row that creates
  and switches in one step (remote names strip the origin/ prefix, same
  as the old popover). The worktree chip (linked worktrees only) opens
  a popover that lists every checkout of the repository and switches
  the whole workspace through the same folder-change flow, with a
  create shortcut that prefills the current branch. The Git drawer drops
  its own folder, worktree, and branch surfaces with that move: the
  side path title, its folder picker entry, the differs notice, the
  return-to-workspace button, the worktree chip, the subtitle, the
  branch chip, and the branch modal are gone. The Help & Shortcuts
  modal, the Git shortcut popup, and the feature docs describe the new
  semantics.
  The `File browser parent folders` setting leaves with it: folder
  navigation is workspace-scoped, so the Files Up button moves within
  the tree only and never above the workspace cwd, on desktop and
  mobile alike.
- The parallel bin-suite flake is fixed at the source. The PTY tests
  (client socket attach/re-attach, flood, fanout, events) spawned the
  user's login shell, whose rc-file init can stall past every 20s
  deadline when the full suite spawns dozens of panes at once; the seed
  poll then failed with nothing but the kernel's input echo as evidence.
  Those tests exercise the PTY/scrollback/fanout protocol, not any shell
  program, so they now run /bin/sh with no rc file. Three consecutive
  full parallel runs are green (742/742 each, ~47s where the login-shell
  runs took ~61s).
- Parked terminal panels no longer render. The wterm adapter grew a
  setRenderingPaused flag, and every terminal surface carries an
  IntersectionObserver (the primary shell, every split pane, every
  workspace pane surface): a hidden surface (behind the git/files tab,
  parked in #workspacePanes) stops all renderer writes while its PTY
  keeps streaming into the scrollback buffer, and the moment it becomes
  visible again it repaints once. The observers also cover the
  scrolled-away case (a pane technically visible but off-screen), and
  a surface parked before its first paint starts paused. The e2e probe
  measures the effect: a shell streaming in the background used to
  cost 5146 DOM mutations per 3s behind a hidden tab, now 0.
  Scrollback survives un-parking: nothing is dropped, only deferred.
- Mobile shows an honest offline banner. Connected state is now
  notified on the events WebSocket's real onopen; previously the
  connect notification fired optimistically at socket construction and
  nothing ever notified disconnected, so during a server outage the dot
  kept saying connected for as long as the outage lasted. A banner
  strip ("Connection lost · retrying…") shows under the header once
  the stream has been down for 1.5s or more, but only after the first
  successful connect, and never for intentional closes (session
  switches pair their close with a reconnect). The dot itself tracks
  the same states as desktop: connected, connecting (with retry
  language), and disconnected. The probe verifies the whole chain:
  SIGKILL the fixture server and the banner is visible in every sample
  for the full outage window.
- Empty and loading states are split on mobile. Workspaces, agents,
  the git file sections, branches, notes, and search results now show
  a short empty message (a dim glyph plus text: "No workspaces",
  "None", "No notes yet. Create one to get started.") instead of a
  full-height spinner when the server answered with an empty list, so
  an empty workspace no longer looks like a hung request. Search keeps
  its conditional spinner while a path walk is genuinely loading.
- The desktop confirm modal restores focus. Opening a question modal
  captures the opener and puts focus on the confirm button, and every
  close path (confirm, cancel, Escape, overlay click) returns focus to
  the element that opened it. Keyboard flow no longer lands on <body>
  after dismissing a modal.
- The TUI footer says when the backend is slow. The periodic snapshot
  refresh moved off the draw path (worker thread plus channel, polled
  per tick), so a dead or hung backend no longer freezes the frame
  loop: after 500ms in flight the footer status shows a spinner
  ("waiting for backend...") next to the refresh hint, using the same
  width guards as the rest of the footer (safe on a 20x6 terminal).
  The connect timeout for the TUI's HTTP client dropped to 2s (a live
  loopback server accepts in milliseconds), while read/write keep the
  20s window for slow replies. Key-triggered refreshes stay
  synchronous as before.
- Git endpoints batch their subprocess calls. The rail-status probe
  now runs one git status per unique cwd in parallel (std::thread::scope,
  chunks of 8, one thread for a single-cwd request) instead of
  serially per workspace, so several open workspaces overlap their
  scans instead of queueing them, and a failed or non-git cwd degrades
  to state "unknown" per item instead of failing the endpoint. The
  branch popover list replaces one git show per branch with a single
  git for-each-ref batch carrying the same fields (author, committer
  date, subject) in the same order; a parity test proves both paths
  agree. A direct before/after timing against the base binary makes the
  N+1 visible: on a fixture repo with 41 refs the old path answers in
  ~2.4s and the batched path in ~0.9s, and at 201 refs the old path
  grows linearly to ~8.4s while the batched path stays flat at ~0.9s
  with equal branch payloads from both builds. The probe's own numbers
  (rail-status 34ms, branch payload 153ms) come from its single-branch
  fixture repo, so they only show the flat per-request cost; the N+1
  needs the many-branch timing above to show up.
- The audit probe is committed (scripts/e2e/audit-probe.mjs plus
  run-audit-probe.sh): an 18-check acceptance drive of the real release
  binary in headless Chrome covering the parked-shell mutation count,
  the mobile outage banner (including the reconnect after the fixture
  server is killed and restarted in-probe), virtualized scrollback,
  the un-park defer proof (the probe parks a streaming shell, un-parks
  it, stops the loop with a real Ctrl+C through the focused terminal
  textarea, then walks the full scrollback: ticks that streamed only
  while parked must be present, and recent runs see roughly 480 of
  them), the confirm modal's focus handoff through real key events,
  and the batched git endpoints. The runner fails fast if its fixture
  port is occupied (the outage step kills whatever listens on it, so a
  squatter would be an unrelated victim) and ends with a warn-only
  TUI `--once` smoke run against the restarted fixture server (the
  probe's outage step kills the original one, so the smoke verifies
  the real TUI connect path against the server that is still live).
- The extended probe drive found and fixed two modal bugs the unit
  tests missed: the confirm dialog focused its confirm button while
  the dialog was still display:none (focus on a hidden node is a
  silent no-op, so the keyboard stayed behind the dialog), and the git
  panel's keydown handler muted every key while a global dialog was
  open, so Escape could never close the dialog with the git drawer
  up. The dialog now shows before it takes focus, and the git handler
  yields to any open app-level overlay first.
- Mobile chat view had no input box again: the composer dock helper was
  a dangling `mountAfterTerminal` call (renamed to `mountInto` in an
  earlier toolbar rework), so every syncComposer pass that hit the
  prompt-card branch threw a ReferenceError, and the lens-open path
  swallowed it in its try/catch. The composer never docked into the
  lens: the input stayed in the hidden Keys toolbar while the chat
  overlay covered the terminal. The prompt card now mounts through
  mountInto and a test pins that every helper syncComposer calls is
  actually defined.
- Mobile chat transcript was monochrome while desktop colored by part
  kind. The mobile lens now ships the same segment colors (tool names
  cyan, running rows amber, failed tools danger, working chips amber)
  from the same shared palette tokens, so the light theme darkens them
  for contrast. Thinking parts, previously dropped entirely on mobile,
  render as collapsible rows with a magenta label like desktop.
- Mobile chat view now has its input box. The composer docks inside the
  chat lens overlay when Chat is active (transcript above, input below,
  the same node re-parented so a half-typed draft and focus survive the
  Chat/Terminal switch) and returns to the Keys toolbar when the lens
  closes, so a folded toolbar can no longer make the chat input
  unreachable. The `New output` pill anchors above the docked input
  instead of overlapping it.
- Mobile header names the open panel when the workspace has several: the
  title shows the current panel's label (custom name, else `#number`, the
  same rule as the agents list) on the Terminal screen, so switching
  panels is visible in the header. Single-panel workspaces and all other
  screens keep the workspace title.
- Both desktop sidebars are width-resizable. Dragging the 18px toggle
  strip resizes its sidebar (left: 330px minimum, right: 320px minimum,
  no upper limit) while a plain click keeps toggling collapse; the strip
  shows a vertical grip line and a "Drag to resize" hint on hover or
  keyboard focus, the drag threshold is 4px, arrow keys step 8px with the
  strip focused, and a double-click restores the stock width. Widths
  persist in browser options
  (`sidebarWidth`/`rightSidebarWidth`), boot-applied through the same
  CSS vars the grid template reads, the terminal grid re-fits on every
  change, and Reset window layout restores the stock widths. The width
  drag commit no longer flashes the settings "Applied" badge.

## Release history

Dates come from the release tags in this repository (`git log -1 --format=%ai vX.Y.Z`).
Each version links to its GitHub release for the full changelog.

| Version | Date | Release |
| --- | --- | --- |
| 0.7.60 | 2026-11-29 | [v0.7.60](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.60) |
| 0.7.59 | 2026-11-29 | [v0.7.59](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.59) |
| 0.7.58 | 2026-11-28 | [v0.7.58](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.58) |
| 0.7.57 | 2026-11-23 | [v0.7.57](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.57) |
| 0.7.56 | 2026-11-22 | [v0.7.56](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.56) |
| 0.7.55 | 2026-11-21 | [v0.7.55](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.55) |
| 0.7.54 | 2026-11-16 | [v0.7.54](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.54) |
| 0.7.53 | 2026-11-15 | [v0.7.53](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.53) |
| 0.7.52 | 2026-11-15 | [v0.7.52](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.52) |
| 0.7.51 | 2026-11-15 | [v0.7.51](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.51) |
| 0.7.50 | 2026-11-15 | [v0.7.50](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.50) |
| 0.7.49 | 2026-11-15 | [v0.7.49](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.49) |
| 0.7.48 | 2026-11-15 | [v0.7.48](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.48) |
| 0.7.47 | 2026-11-14 | [v0.7.47](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.47) |
| 0.7.46 | 2026-11-14 | [v0.7.46](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.46) |
| 0.7.45 | 2026-11-11 | [v0.7.45](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.45) |
| 0.7.44 | 2026-11-10 | [v0.7.44](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.44) |
| 0.7.43 | 2026-11-10 | [v0.7.43](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.43) |
| 0.7.42 | 2026-11-10 | [v0.7.42](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.42) |
| 0.7.41 | 2026-11-09 | [v0.7.41](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.41) |
| 0.7.40 | 2026-11-08 | [v0.7.40](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.40) |
| 0.7.39 | 2026-11-07 | [v0.7.39](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.39) |
| 0.7.38 | 2026-11-07 | [v0.7.38](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.38) |
| 0.7.37 | 2026-11-07 | [v0.7.37](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.37) |
| 0.7.36 | 2026-11-07 | [v0.7.36](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.36) |
| 0.7.35 | 2026-11-06 | [v0.7.35](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.35) |
| 0.7.34 | 2026-11-05 | [v0.7.34](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.34) |
| 0.7.33 | 2026-11-02 | [v0.7.33](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.33) |
| 0.7.32 | 2026-11-02 | [v0.7.32](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.32) |
| 0.7.31 | 2026-11-02 | [v0.7.31](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.31) |
| 0.7.30 | 2026-11-02 | [v0.7.30](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.30) |
| 0.7.29 | 2026-11-01 | [v0.7.29](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.29) |
| 0.7.28 | 2026-11-01 | [v0.7.28](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.28) |
| 0.7.27 | 2026-10-31 | [v0.7.27](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.27) |
| 0.7.26 | 2026-10-31 | [v0.7.26](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.26) |
| 0.7.25 | 2026-10-31 | [v0.7.25](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.25) |
| 0.7.24 | 2026-10-31 | [v0.7.24](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.24) |
| 0.7.23 | 2026-10-29 | [v0.7.23](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.23) |
| 0.7.22 | 2026-10-29 | [v0.7.22](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.22) |
| 0.7.21 | 2026-10-28 | [v0.7.21](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.21) |
| 0.7.20 | 2026-10-22 | [v0.7.20](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.20) |
| 0.7.19 | 2026-10-21 | [v0.7.19](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.19) |
| 0.7.18 | 2026-10-20 | [v0.7.18](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.18) |
| 0.7.17 | 2026-10-19 | [v0.7.17](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.17) |
| 0.7.16 | 2026-10-19 | [v0.7.16](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.16) |
| 0.7.15 | 2026-10-19 | [v0.7.15](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.15) |
| 0.7.14 | 2026-10-16 | [v0.7.14](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.14) |
| 0.7.13 | 2026-10-16 | [v0.7.13](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.13) |
| 0.7.12 | 2026-10-16 | [v0.7.12](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.12) |
| 0.7.11 | 2026-10-16 | [v0.7.11](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.11) |
| 0.7.10 | 2026-10-15 | [v0.7.10](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.10) |
| 0.7.9 | 2026-10-14 | [v0.7.9](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.9) |
| 0.7.8 | 2026-10-13 | [v0.7.8](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.8) |
| 0.7.7 | 2026-10-13 | [v0.7.7](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.7) |
| 0.7.6 | 2026-10-13 | [v0.7.6](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.6) |
| 0.7.5 | 2026-10-13 | [v0.7.5](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.5) |
| 0.7.4 | 2026-10-12 | [v0.7.4](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.4) |
| 0.7.3 | 2026-10-12 | [v0.7.3](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.3) |
| 0.7.2 | 2026-10-12 | [v0.7.2](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.2) |
| 0.7.1 | 2026-10-11 | [v0.7.1](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.1) |
| 0.7.0 | 2026-10-11 | [v0.7.0](https://github.com/alecuba16/herdr-webui/releases/tag/v0.7.0) |

## 0.7.9 Release Notes
- Chat lens panes no longer bind to the wrong jcode session or
  refuse with ambiguous when two sessions share a cwd. The pane's
  client focus marker picks the session first, so each pane binds to
  its own session even with twins. A marker naming a closed
  cwd-matched session still resolves, an off-cwd marker is ignored.
- Pane resolution also got cheap. The kernel cwd probe replaces the
  lsof walk, the pane tail read is bounded to 64KB (step 3 matches a
  <=400 char chunk, the old full 8MB strip per poll was pure cost),
  and the process tree is one pass. With 500 extra processes the
  agents poll moves +0.15/+0.33ms vs +0.60/+0.95ms before, and the
  baseline drops from ~6.4ms to ~1.1ms.
- Three HIGH findings from the implementation review are fixed, each
  with a regression test or behavioral probe. resolve_child_create
  walked create_dir_all on the joined path before the containment
  check, so a create_parents write through an in-root symlink left
  directories outside the root on disk even though the API answered
  400; each component is now created, canonicalized, and checked
  against root before the next mkdir runs, and the final component is
  resolved but never created. Four async paths still called the
  synchronous ApiClient request_value inline (worktrees handler,
  no-sleep agent probe, 5s auto loop, terminal socket teardown), so
  a hung backend parked tokio workers for the full 10s socket
  timeout; all four run through spawn_blocking now. create_workspace,
  create_tab, and start_agent held the BuiltinData mutex across openpty
  and process spawn, stalling every other builtin request; IDs are
  allocated under the lock, spawn happens outside, inserts land under a
  fresh lock, and create_tab fails if the workspace closed while the
  spawn ran instead of resurrecting the row.
- Mobile terminal scrolling is fixed on Android Chrome. Terminal edge
  overscroll chained to the document scroller, so Chrome read it as a
  page pull and reloaded the app; overscroll is now contained inside
  the terminal. Every touch focus also jumped the view to the bottom
  because the wterm composition-prepare path snapped to bottom on each
  focus; that jump is dropped from the composition-prepare path only,
  so finger-down no longer resets the view and typing still reveals
  newest output.
- The git-ui workspace-switch test now runs the same concatenated
  bundle the server serves at /assets/desktop/git-ui.js, through the
  production lazy-load path in the assets.rs order, so the real module
  can no longer regress silently behind a stub. Pane-tab active
  styling is pinned in the suite, and both bundle-list copies are
  guarded against assets.rs so a reorder or a new file fails the
  suite instead of drifting. The right sidebar also boots collapsed
  and prefix-Q toggles it.
- The desktop right rail gains a fourth view: Notes. A server-synced
  scratchpad behind the rail Notes button, hosting in the sidebar column
  like Files/Git/Search with the same re-click collapse and per-workspace
  shell-mode memory; the mobile layout ships the matching drawer screen
  (under More) in the same release.
- Notes live on the server in a `notes.json` sidecar next to
  `webui-settings.json`, so they survive server restarts, workspace
  resets, and browser sessions, and every connected client sees the same
  list. Writes are debounced per note (600ms) and sent as
  `PUT /api/notes/{id}`; every mutation broadcasts a `notes_changed`
  snapshot over the events socket that the open panel adopts directly,
  with no polling and no global workspace refresh. A closed panel does
  nothing with frames and self-heals on the next open.
- Editing a note hosts the shared CodeMirror editor with syntax
  highlighting derived from the note's language (14-language picker
  served by the API: text, markdown, javascript, typescript, rust, python,
  go, json, yaml, css, html, xml, java, sql). The server owns the list
  contract: every response and broadcast delivers notes newest-first with
  resolved display titles (note title, else first content line, else
  Untitled) and the language table, and create responses name the created
  note, so the client only renders. Per-note
  delete is confirm-free while Clear all goes through the danger
  confirm. Closing the panel flushes a pending save instead of
  dropping it, and a save in flight when another client rewrites the
  same note resolves last-write-wins on the next broadcast. A failed
  save paints the error in the editing view, flips the state button to
  Save failed, and keeps the edit dirty so closing or going back
  retries the flush instead of silently dropping the change.
- Server caps guard the store: 200 notes, 200-character titles, 32KB
  per note, language allowlist enforced. All routes sit behind the
  same session auth as the rest of the API.
- The notes editor is headerless now: the fake note.txt header is
  gone, the find/replace toggle floats over the editor's top-right,
  and the editor fills the full column height (the flex chain had
  collapsed CodeMirror to a sliver headerless). Find/replace became a
  real toggle: the button and Ctrl+F both open and close it,
  aria-pressed mirrors the state, and Ctrl+F while the query holds
  focus re-selects it instead of hiding the bar mid-typing. The
  static openFind stays show-only for pane strips and tests. The
  caret also renders in the theme accent (dimmed while unfocused);
  CodeMirror's injected theme defaulted it to black, invisible on the
  dark editor background.
- The notes list keeps itself fresh. The list head carries a sync
  icon: it spins while a fetch is in flight, goes red when the last
  fetch failed (click retries), and a click when idle forces a
  refresh past the hidden-tab and collapsed-column guards. While
  hosted, the panel resyncs every 15s and catches up immediately when
  the tab becomes visible again. When a sync or broadcast reports
  the note being edited as deleted by another client, a clean editor
  closes back to the list instead of editing a ghost; un-flushed
  local edits keep the local copy pinned until the save lands.
- The mobile layout gains the same Notes: a drawer screen under
  More with the shared server list, + Note create, per-row delete,
  danger-confirmed Clear all, and a Sync button in the head. Editing
  reuses the shared headerless CodeMirror editor with a title input
  and language select above it; saves debounce per note like the
  desktop, the notes_changed broadcast adopts while the screen is
  open, and a 15s resync covers missed frames. Leaving the screen
  flushes a pending save and stops the timer; an externally deleted
  note closes a clean editor while dirty edits stay pinned. The
  desktop zero-idle-cost claim holds: the module rides the mobile
  layout bundle with the rest of the screens, and the desktop boot
  chain still never references a notes asset.
- Git cleanup delete-selected grew up. The confirm modal now offers
  a `Delete branch of N selected worktrees too` checkbox (shown only
  when a selected worktree has a branch), which runs
  `worktree-remove` then `branch-delete` per item through the same
  safe-then-force retry. Deletions run per repository in parallel
  while items inside one repository stay sequential, so shared
  object databases never see racing ref updates. The post-delete
  rescan only fires when at least one deletion succeeded; on total
  failure the scan result and selection survive for a retry, and
  per-item failures surface in the cleanup error list either way.
- The TUI cleanup view keeps pace with the webui flow. `Space`
  marks/unmarks rows (the webui checkbox, `*` prefix like the log
  view), and the `x` confirm accepts `y` (delete pending) or `yb`
  (also delete each marked worktree's branch when one exists,
  offered only in that case). Deletes run per repository in parallel
  with the same safe-then-force retry and the same `deleted > 0`
  rescan gate; per-item failures land on the error line.

## 0.7.8 Release Notes
- Fixed `closeWorkspaceOnLastTerminal`: closing a workspace's last panel
  left it open because the auto-close guard read server-sent per-workspace
  tab counts that never reflected client-side panel removal. Panel close
  now adjusts the counts, and the guard also falls back to local state,
  so the option fires for plain workspaces and linked worktrees alike.
  On mobile the guard re-verifies the live workspace list when local
  counts disagree, so the events-race window cannot drop the close.
- The auto-close is no longer silent. Desktop and mobile ask first (question
  modal / confirm sheet), naming the workspace or worktree; Enter or OK
  proceeds with the close, Escape or Cancel aborts it entirely and keeps
  the emptied workspace open.
- Prompt cards now cover the jcode Permissions viewer. The viewer
  answers with letters (`a approve · d deny · A approve all · D deny
  all`), a shape none of the old parser branches matched, so a blocked
  jcode pane flipped the badge but never showed a card. All three
  parser copies (TUI, desktop prompt_cards.js, mobile composer.js)
  recognize the viewer through the same two markers the backend block
  detector scrapes (help row + `⏳ Agent is waiting for this decision`),
  render Approve/Deny/Approve all/Deny all, and answer by sending the
  letter + Enter into the pane. The TUI card also takes `a`/`d`/`A`/`D`
  as direct answer keys. A transcript or docs quote of either marker
  alone never floats a card.
- The numbered-dialog false positive is tightened. A numbered list
  containing a permission word (allow/deny/yes/cancel) used to parse
  as a dialog even when newer output followed it, so during the
  sub-second stale-blocked window after an episode a transcript list
  could flash a card. The no-nav-hint branch now requires the option
  block to sit at the tail end or carry a confirm hint line below
  (press enter to confirm, enter to select, and friends).
- Settings gains a `promptCardsEnabled` toggle (desktop: Agents and
  alerts section; mobile: Agents group). Default on. Turned off,
  blocked agents still flip the badge and play alerts, but the card
  never renders; answers are typed inside the terminal. The TUI card
  is unaffected.
- The mobile prompt sheet reads the server-side `/api/panes/{id}/prompt`
  payload like the desktop card does. The jcode Permissions viewer
  paints the alt screen, where the local terminal grid reads blank, so
  the mobile local-only parse could never see it; the server parse
  covers that case now, with the same sticky-off fallback behavior for
  older servers.
- The prompt parsers normalize exotic unicode whitespace. Terminal
  output sometimes carries NBSP, NEL, U+3000, BOM, or LS/PS where a
  plain space belongs (CJK terminals, pasted docs, byte-level NEL
  escapes). JS and Rust whitespace classes disagree on BOM and NEL,
  which made the three parser copies read the same dialog differently;
  a fuzz corpus of 400 unicode tails found 112 divergences. All three
  copies now map those six codepoints to a plain space before matching:
  the same corpus re-runs with zero divergences, and dialogs written
  with exotic spaces parse (and render titles) exactly like plain
  ones.
- Fixed two bugs in that `/prompt` endpoint found while testing it
  end to end. It read the pane text from the wrong JSON pointer (the
  raw wire shape nests it under `result`, so every real backend hit
  returned an empty parse: the mobile fallback could never have
  worked), and its ANSI strip used the CR-to-newline mode, so grid
  text with CRLF row ends came back double-spaced and stopped
  parsing. It now unwraps the pointer and strips CR like every other
  production tail path.

## 0.7.7 Release Notes
- Wheel and PageUp/PageDown reach mouse-tracking programs on the normal
  buffer now. The old gates keyed on alternate-screen mode, but jcode and
  tmux with mouse on render inline while tracking SGR mouse, so their
  wheel and page keys were eaten by local browser scrollback. SGR
  tracking now owns the wheel and PageUp/PageDown on either buffer,
  forwarded to the pty as mouse reports; local scrollback only runs when
  no program tracks the mouse. Mobile terminal follows the same routing.
- The chat lens autoscroll disconnect survives the refresh poll.
  connectTerminal runs on every 2s refresh tick and reset the lens
  reading state, snapping a scrolled-up reader back to the tail over and
  over. onPaneChanged now takes the connect target and only resets when
  the pane actually moved, so scrolling up keeps the position while new
  turns stream in; a New output pill arms on new turns and clicking it
  jumps to the tail and re-arms follow.
- The lens scroller never overlaps the docked chat composer: its bottom
  padding tracks the composer's live height through a ResizeObserver, so
  a resized textarea (up to 40vh) or a toggled note/session row keeps
  the clearance locked.
- Closing the lens force-redraws the covered terminal grid. Rendering is
  paused while the lens covers the pane, so same-length rewrites
  (spinner frames, clock redraws) left the last pre-lens paint on
  screen; the surface now matches the PTY state on return.
- Closing a workspace's last panel closes the workspace again. The
  snapshot's per-workspace counts are a poll tick stale after a local
  close, and the auto-close check read that stale mirror, so the
  workspace stayed open forever; local closes now decrement the
  mirror too.
- Enter on the zero-tab workspace body creates the first terminal
  tab, same as the card's New terminal button. The card now says so
  (Press Enter hint) and claims focus once per show, and the handler
  scope is the whole pane column, so the key lands after the
  open-workspace modal closes, after the last tab closes, or on a
  plain background click. Sidebar rows and pane tab close buttons
  keep their own Enter semantics.
- Browser logic moved into the Rust backend: blame parsing, markdown
  and outline rendering, git log parsing, side-by-side diff rows,
  worktree workmeta, ETag/Cache-Control responses, content matching,
  PTY Arc sharing, and detection cache gating are server-owned now.
  Frontend dedup removed repeated adapter and state code across desktop
  and mobile. No visible behavior change apart from the items above.

## 0.7.6 Release Notes
- Documentation and comments only; no runtime changes. The 0.7.4
  release-notes section had swallowed two items that shipped in
  0.7.4's own notes (chat colors, git drawer picker); the stray
  heading that duplicated the 0.7.4 section is gone. The mobile
  settings comment above commitSettingFromChange claimed a change
  landing after the debounce fired never writes a second time; the
  code commits unconditionally and stays correct because the setters
  are idempotent, and the comment (plus the matching test comment)
  now says exactly that.

## 0.7.5 Release Notes
- Help and Settings share one modal now. The footer's shortcuts button
  merged into the settings button, and the shortcuts reference (functionality
  map, keyboard shortcuts, shortcut editor) renders as the first section of
  the Settings modal. A left rail lists every section and highlights the one
  currently in view with the accent color; clicking an entry scrolls to that
  section, and in phone-width desktop windows the rail becomes a horizontal
  chip strip with 44px targets. The header `?` and prefix then `?` open the
  modal straight at the Help & Shortcuts section. Settings search filters
  settings sections only so the reference stays intact while searching. Esc
  closes the modal. The feature ships as its own module
  (`src/assets/desktop/app_js/settings_sections.js`, `window.HerdrSettingsSections`
  with install/uninstall) and a 9-check headless acceptance drive covers it:
  `scripts/e2e/run-footer-modal-e2e.sh` (isolated server + chrome-headless,
  same runner lib as the other e2e scripts).
- Prefix actions echo a shortcut hint toast now. Running any WebUI or Git
  UI prefix action (prefix chords, settings/shortcuts toggles, header and
  footer buttons, sidebar toggle, palette-routed actions, git prefix
  actions) pops a small bottom-right toast naming the action and its
  chord, `Settings` `Ctrl+B S`, so the prefix language is learned by
  use. One toast element lives for the session: shows only swap text on
  the three cached child nodes, nothing is created or removed per
  action, and repeated triggers re-arm the single 2.6 s auto-hide
  timer. The toast is role=status with aria-live off (an echo of what
  the user just did, not new information), respects
  prefers-reduced-motion, and hides immediately when
  `Shortcut hint toasts` is turned off in Settings. Turning the option
  off also hides a visible toast through applyOptions.
- Workspaces close with their last terminal now. A new
  closeWorkspaceOnLastTerminal option (on by default; Settings →
  Workspace behavior on desktop, Workspaces section on mobile) closes
  the workspace or worktree once its last terminal panel closes,
  instead of leaving an empty shell behind. Desktop routes the
  pane-exit/pane-close/tab-close paths and mobile routes the
  panel-close and tab-sheet-close paths through one
  maybeAutoCloseWorkspace guard (option on, workspace known, no tabs
  left, not already closing); mobile skips its workspace-close confirm
  sheet since the user just deliberately closed the panel. The
  selection falls back to another open workspace instead of pointing at
  a dead id. Terminal-decouple e2e proves both sides on both bundles:
  desktop td4/td5 still assert survival with the option off, td8/td9
  assert the close and the selection fallback with it on; mobile tm5
  keeps the workspace with the option off, tm7 flips the checkbox on
  and closes the workspace through the real sheet.
- Settings save themselves. Text-like settings inputs auto-commit
  ~800 ms after the last keystroke on both desktop and mobile, so
  changes stick without pressing Enter or tapping the pencil. Desktop
  keeps Enter, the pencil, and rollback as explicit commit paths;
  mobile keeps its Enter-key (enterkeyhint done blurs the input and
  commits through change) and the rollback arrow, with onchange
  flushing any pending debounce immediately so Android change-only
  IMEs still save without double-writes. Range sliders still save on
  release. The green tick flashes on the row that saved, even when
  the debounce lands after focus moved elsewhere; on mobile the
  flash and rollback chrome mutate in place so focus and the virtual
  keyboard survive the debounced commit. The desktop settings modal
  also reorders its sections by task: Appearance, Terminal input,
  Shortcuts, Workspace behavior, Worktrees, File browser, Editor,
  Agents and alerts, Server.

## 0.7.4 Release Notes
- Chat mode text segments carry meaning by color now. The thinking
  toggle reads magenta (reasoning), tool names cyan (machine action),
  running tool rows and the working chip amber (in flight), failed parts
  red (error). Colors live in CSS only; lens.js wraps the pending tool
  name in a span and nothing else. The failed red overrides the amber
  by cascade specificity, not force: zero !important in the shipped
  rules. Every painted surface passes AA contrast in both themes,
  checked by a real-browser e2e that resolves colors and computes
  WCAG ratios in Node, plus unit and contract pins. The colors e2e
  also exposed a pre-existing bug: --fg-dim was never defined, so all
  20 var(--fg-dim, #a6adc8) call sites painted the dark-theme gray in
  light theme at 1.97:1. It is now defined per theme: dark keeps
  #a6adc8, light gets #525769 (6.35:1).
- The git drawer picker keeps its state under status probes. A
  picker-diverged cwd used to read as stale and snap the view back to
  the workspace folder, killing the return button and blocking the
  cleanup-only view. Divergence is now deliberate state the probe
  never touches: while diverged the probe parks a rail-only status
  for the workspace folder, and any git folder move or workspace
  change drops the park so the next probe refetches. Collapsing a
  folder row mid-search no longer clears the search term: dir rows
  toggle a per-search collapsed map while a term is active, the caret
  flips, descendants hide, and the term survives Load more paging.

## 0.7.3 Release Notes
- Jcode screen-scrape detection rewritten to mirror the real TUI output
  of both supported branches, upstream `master` (vanilla variant) and
  `fix/info_fields` (info_fields variant). The previous pattern set
  (`session ready`, `ready for input`, bare `❯`, `··● bash ●··` toolbar,
  permission/confirm prompt shapes) matched nothing jcode actually
  renders, so panes sat in `unknown`. The detectors now read the real
  chrome: numbered prompts (`1> ` idle, `1… ` processing, `1$ ` shell
  mode), the spinner status line with phase labels (` sending…`,
  ` thinking…`, ` running bash · detail`, rate-limit and
  network-retry lines), queued rows (`N ⏳/↻/⚡ text`), hint rows,
  the overscroll status line, and the Permissions viewer
  (`a approve · d deny · A approve all · D deny all`). The info_fields
  variant adds the Overview Runtime `🏠 model · effort` identity row
  as an idle marker. Selection is a persisted temporary setting
  (`auto` default, `vanilla`, `info_fields`, legacy `alecuba16`
  alias); it merges back into a single detector once jcode ships a
  final output format. Dead legacy helpers and the tests pinning the
  fabricated patterns were removed; docs updated.
- Post-turn idle comes from the terminal title. jcode emits no OSC 9
  progress side-channel, so status rides on a screen scrape of the
  emulator-extracted tail plus the title. The scrape markers fall out
  of the tail window once a turn ends, but jcode's title carries
  ` · last ~<dur>` after a turn finishes, and that suffix now maps to
  idle in the OSC title rules. The `work` suffix deliberately maps
  to nothing so a live Permissions viewer (blocked) on screen still
  outranks the title. One transient remains: a ~4s unknown blip can
  appear right at turn start while the title is still bare and only
  the scrape runs; it self-corrects as soon as the title picks up the
  work segment.
- Live e2e against the real binary. The suite now spawns the real
  jcode TUI in a real PTY through the builtin backend and requires
  pane.agent_status_changed events over real HTTP. That run exposed
  and fixed a real detector bug (the 2% context bar renders only
  empty spinner segments, so fresh sessions never showed the full
  marker), a throttle double-gate that starved working flips, and
  pane-child/zombie and scratch-dir leaks: detection commits reserve
  a monotonic sequence before reading the tail so a stale pass
  cannot regress a newer status, Drop reaps the pane child, and the
  scratch sweeper respects a 60s grace window. The suite no longer
  leaks scratch dirs or socket files (was ~45 artifacts per full
  run).
- The chat lens gained a server-side reader for jcode transcripts so
  it renders a pane's own jcode session. Cursor paging over turns,
  image parts with byte serving, ETag/304 polling, and title +
  context_used metadata. Pane resolve walks PID evidence,
  status-filtered cwd, then tail match, and excludes swarm worker
  sessions by reading the registry jcode itself owns, so orphaned
  subagents cannot claim the human's pane. Everything cross-checked
  against the jcode source (the writers, not just observed files)
  and the live store.

## 0.7.1 Release Notes
- Dead code cleanup across the desktop and mobile bundles. A full
  corpus scan plus an empirical pass (each candidate removed against
  the suite, the final patch re-applied to a fresh tree) took out 30
  never-called functions, methods and clusters: the searchKind
  label/noun helpers, four expandAll/collapseAll dispatch pairs (the
  shared content picker only ever emits toggleFile), the clipboard
  context-menu island (element, CSS, handlers, bindings), git_ui
  dispatch entries with no emitters (commit, commitAndPush,
  restoreFile, toggleDiffLayout, activeWorkspaceId, setLogAll,
  selectedPaths), render/worktree helpers, a dead settings flashError
  pair, terminal adapter scrollToLine and mouseMode, and the camel
  helper. fileTabTooltipPath was renamed to fileTabTooltip (the
  function is live, its old name was not).
- Tests that pinned removed names were rewritten to behavior
  assertions instead of introspection, the flashError null-guard
  coverage was restored through flashSaving(null).fail/.done, stale
  mock keys mirrored out with their helpers, and the Rust doc comment
  naming a removed helper was fixed. 1055 JS tests, cargo fmt,
  clippy, all Rust tests and a headless Chrome runtime smoke (panels
  open, zero console errors, removed names absent from the runtime
  surface) green before release.

## 0.7.0 Release Notes
- The `promote_join_failure` cancelled-task test no longer flakes in
  CI. The test parked the runtime's only blocking thread by dropping a
  oneshot receiver, which returns immediately, so the queued probe
  task grabbed the freed slot and ran its unreachable!() before
  abort() landed. The park now holds in `blocking_recv`, the probe is
  aborted while provably queued behind it, and the park is released
  only after the abort so the pool thread pops the cancelled probe.
  Stress verified with 150 cargo-driven runs, 0 failures.

## 0.6.0 Release Notes
- The editor find bar keeps keyboard focus while you type. Every
  keystroke used to trigger a match selection that focused the editor
  content, so the second key landed in the document instead of the find
  query and the match highlight never stayed painted. The find toolbar
  owns the keyboard while it is open: the selection repaints per
  keystroke without stealing focus, the match highlight persists, and the
  prev/next and replace buttons hand focus back to the query after each
  click so typing and Enter keep driving the find.
- The same keepFocus contract covers replace flows and the fallback
  editor: replace-one lands the edit without moving focus into the
  editor, and the textarea fallback honors keepFocus too.

## 0.5.0 Release Notes
- Workspace panes gain split layouts: a pane can split horizontally
  or vertically into auxiliary terminal surfaces, and terminals are
  decoupled from the workspace lifecycle, so a pane's terminal keeps
  its surface while tabs and panes close around it. Tab and pane close
  fail loudly on unknown ids, and a not-found race (target closed
  elsewhere while the confirm sheet or dialog was open) is tolerated on
  desktop and mobile against builtin and external herdr backends.
- The legacy events-socket polling snapshot is removed. The 5s
  `agent.list`/`workspace.list` poll that external Herdr sessions fell
  back to is gone together with `legacy_polling.js`, the browser
  `snapshot` frame handler, and the dead `supportsSessionSnapshot` state
  flag; both backends now refresh purely from their `events.subscribe`
  stream (the builtin hub for built-in sessions, the backend subscription
  with reconnect backoff for external ones). No pre-protocol-16 backend
  can connect to this build (minimum supported protocol is 22), so the
  fallback's original audience no longer exists. The no-sleep auto loop
  keeps its own agent polling, so power behavior is unchanged.
- Every refresh is a single request now. `/api/session-snapshot`
  returns the backend snapshot plus the WebUI-only bootstrap fields
  (`workspace_order`, per-workspace `worktree_results` stamped with
  `source_workspace_id`, and workspace cwd enrichment from the
  snapshot's own panes) as siblings of the backend envelope, and both
  desktop and mobile prefer it: one call replaces the legacy
  workspaces, tabs, panes, agents, worktrees, and workspace-order round
  trips, and the snapshot's layouts seed the pane-layout cache so the
  cold-cache per-pane sizing call also disappears. A failed snapshot
  request falls through to the legacy path and disables the bootstrap
  for the session (sticky fallback); a snapshot with an unexpected
  shape falls back once without disabling it. Failed per-workspace
  worktree requests become null entries, the same tolerance the
  legacy per-workspace catch had.
- With no workspace open the project dashboard lives in the sidebar
  Workspaces pane: the card sits in the pane's scroll area (the state it
  describes, the list is empty then) instead of taking over the center,
  while every layout node (panes, rows, strips, dividers) is dropped so
  no dead chrome paints, the terminal shell parks home hidden, and
  render passes cannot rebuild it.
- On a zero-tab workspace the empty-leaf card keeps the pane slot with
  the Files, Git, or Search drawer open: the drawers host in the right
  column, the shell stays hidden, and closing a drawer no longer
  strands a dead Connecting shell in the center.
- New panel, prefix-P, and the mobile buttons route to the
  open-workspace flow instead of dying, and the + button never
  disables.
- Adds focused editor find routing: `Cmd/Ctrl+F` opens the active file editor find/replace when focus is inside a file editor, opens the right rail search panel with the cursor in its input elsewhere, and leaves terminal `Ctrl+F` as terminal input.
- Fixes a mobile Files race where opening a file from search results could land back on the folder tree: superseded tree/file responses are dropped and the lazy tree load no longer fires under an open preview.
- Shows an inline searching row (spinner included, reduced-motion safe) in content search results on every surface hosting the shared renderer, mid-search and above stale results while a refined query runs.
- The desktop file browser folder context menu gains `Open workspace
  here`. Right-clicking a folder resolves it to an absolute path, asks
  `/api/worktrees?cwd=` whether that exact folder is a git checkout, and
  opens it the right way: a matching checkout goes through `worktree.open`
  (which focuses an already-open workspace instead of duplicating it),
  while plain folders and subfolders inside a repo become a workspace via
  `/api/workspaces` and land in recents. The opened or focused workspace
  is selected with its first tab and root pane.
- Theme propagation keeps the open terminal themed after the rebase
  (desktop and mobile).

## 0.4.60 Release Notes
- Temporary Files and temporary Git overlays join the temporary
  terminal: quick access to any folder or repository without opening a
  workspace or session, on desktop, mobile, and TUI, with state
  discarded on close. Desktop uses `Ctrl+B` then `Shift+F`/`Shift+G`
  (command palette and mobile More grid expose the same tools); the
  TUI asks for a folder path and retargets the Files explorer or Git
  panel in place.
- The shared overlay controller (`shared/temp_overlay.js`) owns the
  chrome (title, folder, picker, minimize/restore, close) and both
  hosts plug their surfaces into it: desktop re-parents the singleton
  file-browser/Git drawers behind pseudo workspaces with
  `forgetWorkspace` cleanup, mobile creates a fresh drawer instance per
  open with the workspace cwd pinned to the chosen folder and
  overlay-scoped callback namespaces.
- Escape closes a visible overlay, matching the temporary terminal's
  key contract: the visually topmost surface owns the key regardless
  of handler registration order, a stacked folder picker wins, a
  minimized overlay releases the keyboard, and in-panel Escape paths
  (context menus, commit modal, filters) consume it first. Overlays
  discard disposable state, so no close confirmation is needed.
- TUI behavior change: git stage-all moved from the prefix `Ctrl+B`
  `Shift+G` to the in-screen plain `G` in the Git Changes view (webui
  git-panel `stageAll: KeyG` parity), freeing the prefix for the
  temporary Git overlay. `Ctrl+B` `Shift+F` stays temporary Files.
- The chat lens gets a structured conversation mode for jcode panes:
  instead of only the terminal scrollback, a jcode pane can flip to a
  rendered conversation (user cards, thinking rows, tool calls with
  expandable output, compaction summaries) read directly from the
  jcode session store (snapshot + journal replay, id-deduped). The
  Chat|Terminal switch only appears on panes whose agent session is
  resolvable; unresolvable panes show the refusal copy instead of an
  empty view. Panes resolve deterministically: process-tree evidence
  first, then live-pid + Active status, with a pane-tail text
  tiebreak for twin sessions on one daemon.
- Thinking blocks render in the transcript: reasoning traces and
  Anthropic signed thinking (`anthropic_thinking`, prose in its own
  `thinking` field) both display as thinking rows. The parser covers
  all 11 writer ContentBlock variants; hidden provider state
  (compaction internals, provider-native blocks, images) never leaks
  into chat.
- Tool calls carry a brief (intent-derived), the raw input JSON, and a
  trimmed output with an `output_ref`: clicking fetches the whole
  pre-trim output from the same message stream (bounded at 2 MB).
- The connection chip in the header is now dot-only: the visible
  label is gone, state is the dot color/pulse plus a hover tooltip,
  and an sr-only label keeps the state change announced to screen
  readers.
- The chat lens feature is extracted into its own module
  (`src/chat_lens.rs`) with the store reader in
  `src/jcode_transcript.rs`: resolution, payload shaping and parsing
  are fully unit-tested over synthetic stores (chat_lens 99.7% line
  coverage, 100% regions/functions; jcode_transcript 98.2%).

## 0.4.59 Release Notes
- The panel selector menu is reachable again on short viewports: the
  pane-grow mechanism could overflow the fixed-height sidebar section
  and clip the menu or push it below the viewport. The pane min-height
  is now capped to the visible section, the menu scrolls internally
  within a matching max-height, and the workspaces pane keeps a 90px
  floor so the selector row stays clear of the split handle.
- Another panel menu clip fixed: `content-visibility:auto` on sidebar
  rows forced paint containment, so the absolutely-positioned menu inside
  the selected workspace row painted as an unclickable sliver. The
  selected row opts out with `content-visibility:visible`; every other
  row keeps the skip-paint win.
- The agents panel hides the redundant panel token when the workspace
  has a single panel (the backend labels every new panel "Shell", so
  the token was noise in the common case). Multi-panel workspaces keep
  the custom name or panel number. Same logic on mobile via workmeta.
- The chat lens now updates live during streaming: small frames
  (<=8KB, and all server WS chunks are <=1KB) took the immediate-write
  fast path that never notified the lens, so it sat on a stale
  transcript until the next RAF flush. Notify is RAF-coalesced from
  both write paths, the lens reading state resets on pane switch, and
  alt-screen apps no longer break the lens view. wterm paints pause
  while the opaque lens covers the grid (p90 event-loop lag under
  streaming dropped ~100ms to ~65ms with the lens open).
- Sessions keep getting stickier after the 0.4.58 logout work:
  - The session token was regenerated on every boot, so even with
    never-expiring sessions a WebUI restart logged out every open
    window. The token now persists to a sidecar file
    (`session-token` next to the settings, owner-only 0600) and is
    restored on boot. Timed sessions keep the fresh-boot semantics and
    switching back to a timed value drops the sidecar.
  - The localhost-bypass login path now also persists the rotated
    token, so a restart cannot restore the pre-bypass token and log
    out non-localhost browsers.
  - Sidecar token writes re-check the live token at write time, so
    concurrent logins can no longer leave a superseded (dead) token
    in the sidecar after a restart. Verified with 10 and 20 concurrent
    logins.
  - The token read for the sidecar happens under a single auth-lock
    hold, closing a rotation race between the two reads.
- Mobile: the header cogwheel and T button are gone. Settings was
  already reachable from the More grid and drawer, and the temporary
  terminal moves to a More grid card that restores a minimized
  session instead of stacking a new one (the old paths always spawned
  a fresh temp terminal, piling minimized sessions in the restore bar).
- Worktrees group by repo path, not folder name: two repos sharing a
  folder name in different parents no longer collide in the sidebar
  group logic. Repo identity comes from repo_key/repo_root only, with
  a synthetic per-workspace key when no path metadata exists. Same fix
  on the mobile workmeta copy.
- The file explorer highlights files committed on the current branch
  but not on the default branch (origin/HEAD, else local main/master)
  in blue, visible at a glance what this branch touches. Merged into
  the tree payload's git_status map as "changed", the lowest priority,
  so real git states still win.

## 0.4.58 Release Notes
- Sessions no longer expire on a timer by default: the server-side session
  token now lives until an explicit logout or a server-settings save.
  Previously the default 24-hour expiration bounced long-lived tabs to
  the login page mid-work.
- `session_expiration_minutes` now accepts `0` (the new default) meaning
  never expire. Positive values keep the old timed behavior. Installs that
  persisted the old 24-hour default migrate to `0` once on load (a marker
  in the settings file prevents repeat migrations), so deliberately setting
  24 hours back afterwards sticks.
- New `POST /api/logout` rotates the session token and clears the cookie.
  The desktop server settings modal and the mobile Settings screen expose
  it as a Logout button with a confirmation, so signing out is finally an
  explicit action instead of something that happens to you.
- Never-expiring sessions now survive WebUI restarts too: the session
  token is persisted to `~/.config/herdr-webui/session-token`
  (owner-only permissions) and restored on boot, so a server restart no
  longer logs out every open window. Timed sessions and explicit logouts
  keep their old semantics, and the sidecar is dropped whenever sessions
  become timed again.
- Login cookies pin at one year for never-expiring sessions so browser
  restarts keep the session instead of silently dropping it.

## 0.4.57 Release Notes
- The TUI gains the webui chat surfaces, all reading the existing pane
  tail refresh chain (protocol 22 stayed frozen, no new wire frames):
  - Chat lens (`Ctrl+B Shift+L`): transcript reading view over the
    selected pane's tail, with prompt-marker user turns rendered as
    accent-bold chat bubbles and gap folding. `j`/`k`/arrows/PgUp/PgDn
    scroll, `G`/`End` jump back to the tail and re-arm follow, and
    `Esc`/`q`/`i` close. Terminal-screen surface only.
  - Chat composer (`Ctrl+B Shift+C`): per-pane draft kept across opens,
    submitted through `POST /api/panes/{id}/submit` so the server owns
    shaping, the 20000-character cap, and the blocked-pane refusal copy.
  - Prompt cards for blocked panes: a card floats at the bottom-right of
    the terminal pane when the tail parses as a question dialog.
    `j`/`k` move the cursor, `Enter` answers, `1`-`9` jump and answer in
    one key, `Esc` dismisses until the question or blocked episode
    changes, plain `q` still quits. Numbered answers go through raw
    terminal input; free-text answers pick the transport by the live
    pane status (composer route when unblocked, raw input when blocked).
- A card no longer blanks the footer: the prompt card's shadow painted
  one row below its rect and erased the `Ctrl+B ? help` hint tail while
  a card was visible; the card now lifts clear of the footer.
- New `docs/tui-shortcuts.md` consolidates the full TUI key reference
  (navigation, prefix shortcuts, attach mode, lens, composer, prompt
  cards). `docs/features.md` and `docs/tui-backend-api.md` link to it,
  and the in-app `Ctrl+B ?` help overlay carries the same list with a
  type-to-filter search.
- The composer's blocked-pane refusal gate now re-runs agent status
  detection at submit time instead of trusting the cached status alone.
  On a heavily loaded machine the cached status (updated by the throttled
  sweeper) could lag a freshly opened permission dialog long enough for
  a submit to slip past the refusal and paste into the dialog.

## 0.4.56 Release Notes
- Boot-time skeleton placeholders (shared `skeleton.js`/`skeleton.css`) now
  fill the sections that wait on connectivity: the versions line, the
  workspace and agents lists, session manager rows, and the mobile screens.
  Each placeholder copies the shape of the real rows, so sections keep their
  size and do not jump when the first refresh lands.
- Login page gets a password show/hide toggle with correct ARIA state
  (`aria-pressed`, `aria-label`) and a busy spinner on the submit button
  while the login request is in flight.
- All settings rows that save through the backend now show pending feedback:
  an amber "Saving..." badge while the request is in flight, then a green
  "Saved"/"Loaded" or red error badge when it settles. Wired on server
  settings reload + apply, theme color buttons, LSP server toggles, the
  desktop no-sleep menu, and the mobile no-sleep row.

## 0.4.55 Release Notes
- The session manager (desktop) and the sessions panel (mobile) both get a
  "Clean up closed sessions" button. It removes stale built-in session
  entries: directories left behind by crashed or closed backends whose
  socket no longer answers. Running sessions, sessions with live handles,
  and the `default` slot are never touched, and both UIs ask for
  confirmation first.
- New `POST /api/session/cleanup` backs the button. It follows the same
  auth and backend gating as `/api/session/close`, clears the server's
  closed-session markers for what it removes, and reports the removed
  names so the browser can forget their stored state.
- Mobile shows the stale count on the disclosure (`Clean up closed
  sessions (2)`) and disables the button when there is nothing to clean,
  so the user sees what the action will do before tapping.

## 0.4.47 Release Notes
- The statusbar hint is now fully contextual: it describes the keys that
  are live in the focused window instead of a generic per-screen string.
  Each of the 7 git views names its own actions (`J/K hunk · H apply` on
  Changes, `Space mark · c compare` on Log, `c create · D delete` on
  Branches/Stash, `o ours · e parent · t remote` on Conflicts), and the
  Files screen names its browse/edit actions.
- Input-capture modes take over the hint line: while the commit message
  modal, a typed prompt, the diff search, the editor find/replace bar,
  file edit mode, the filter bar, or content-search results own the
  keyboard, the statusbar shows that context's typing keys (`Ctrl-S
  save · Esc stop` while editing, `type to filter` while the bar is
  open) instead of the navigation hints.
- The context priority mirrors the actual key dispatch order, so the
  hint never names keys that do nothing in the current context. Every
  hint keeps the `Ctrl+B ? help` discovery tail, including on narrow
  terminals.
- The audit and benchmark against lazygit, k9s, and helix that
  motivated this is recorded in `docs/ux/statusbar-contextuality-review.md`.

## 0.4.46 Release Notes
- The statusbar hint never loses the help discovery tail on narrow
  terminals anymore. On an 80-column terminal the long per-mode hints
  were clipping the `Ctrl+B ? help` ending off-screen; the footer now
  swaps to compact hints when the full one does not fit, and if even the
  compact hint is too wide it drops leading action segments so the
  help shortcut always stays visible.
- The status message next to the hint keeps a minimum of 8 columns
  (it used to truncate to nothing when the hint overran the line), and
  an armed `Ctrl+B>` prefix now counts against the hint budget too.
- Quit discoverability is preserved in the compact Navigate hint, which
  still lists `q quit` at 80 columns.

## 0.4.45 Release Notes
- Quitting the TUI now asks first: every exit path (`Ctrl+B q`, plain `q`,
  Esc on the terminal screen) opens a small y/n confirmation overlay
  instead of exiting instantly. `y`/Enter confirms, `n`/Esc cancels and
  restores the exact mode (Navigate or Attach) the user was in, and
  Ctrl+C also confirms. The statusbar shows a `QUIT?` mode while the
  overlay is open.
- The TUI statusbar now teaches instead of staying silent: every mode and
  screen combination lists the actions available there (for example the
  Git screen shows `Tab view · s stage · d discard · c commit · P push`),
  and every hint ends with the `Ctrl+B ?` help shortcut so the full
  shortcut overlay is discoverable without reading docs.
- Plain `?` opens the shortcut help from the Files screen and every Git
  view too, not only the terminal workspace list.

## 0.4.44 Release Notes
- The TUI now matches the desktop WebUI shortcut map and Git/file feature
  set. All 22 gaps from the TUI parity plan are closed: panel/workspace
  management shortcuts (`[`/`]`, rename, close-workspace guard), search
  palette, settings overlay, conflicts and cleanup views, stash diffs,
  log actions (tag/reset/rebase/worktree, load more, scope cycle), diff
  search, git cwd picker, hunk stage/unstage (`J`/`K`/`H`), content search
  with jump-to-line, git status colors in the tree, reveal-in-tree,
  editor find/replace, preview tab cycling, and the two deferred
  sub-features: two-commit log compare (`Space` marks, `c` compares) and
  the markdown header outline toggle (`M` on a `.md` preview).
- TUI unit test coverage grew from 78.6% to 91.7% of lines (llvm-cov):
  ~120 new tests against the existing fake backend-socket and fake
  HTTP-server patterns, with no production-code changes in the test
  commits.

## 0.4.42 Release Notes
- Temporary terminals can be promoted into real workspaces without losing
  the shell. The `⤴` button in the temporary-terminal overlay head (or
  `Ctrl+B` then `Shift+P` on desktop) re-parents the live tab into a
  workspace rooted at the shell's current directory, following `cd`s in the
  live session. The promote is registry-only: the process keeps running, the
  tab stays open, and the overlay simply hands off and closes. The promoted
  folder is recorded in recent workspaces.
- Promotion reuses an existing workspace when one already sits at the live
  path (paths are canonicalized, so `/var` and `/private/var` aliases on
  macOS meet) and drops the emptied temporary workspace when the promoted
  tab was its only tab. Promoting into the workspace the tab already runs
  in is rejected with the backend's error surfaced in the overlay head, and
  the tab is left exactly as it was.
- The terminal WebSocket learned a release toggle
  (`{"type":"release","enabled":true}`): a connection that promoted its
  tab skips the `temporary_tab_id` auto-close on teardown, so the promoted
  shell survives the overlay closing. The skip is double-guarded: the
  promote route records the tab in a server-side promoted registry, so the
  teardown can never close a promoted tab even if the WebSocket died before
  the toggle frame was delivered. The registry also pre-arms before the
  backend call, so a teardown racing an in-flight promote (navigation or
  network blip during the round-trip) can no longer kill the shell and fail
  the promote with "tab not found"; a failed promote clears the marker and
  the tab stays closable like any temporary tab. The HTTP route is
  `POST /api/tabs/{id}/promote`, backed by the new `tab.promote` API, and
  returns the full workspace/tab/pane payload the browser navigates from.
- Terminal resizing now coalesces window and shell geometry changes through a
  single throttled scheduler. Desktop keeps live PTY resize on the existing
  socket, mobile now does the same instead of reconnecting for every grid
  change, and temporary terminals skip duplicate grid updates. CodeMirror is
  also deferred until an editor is opened, removing its eager startup cost.

## 0.4.41 Release Notes
- Self-refresh cannot reinstall the old version silently anymore. Running
  `herdr-webui update-mac`/`update-linux` without `./` resolves through
  `PATH` and executes the already-installed binary, which used to copy
  itself over the install path and silently keep the old version. The
  update/install commands now print the running version up front
  (`Updating herdr-web to v0.4.41`) and warn when the running binary is
  already the installed one, telling you to run `./herdr-webui update-mac`
  from the extracted tarball directory instead.
- Binary refreshes are atomic and code-signature safe. The copy now goes to
  a temporary sibling followed by `rename`, so a refresh no longer truncates
  the live process image in place (which corrupted macOS code signatures and
  left the binary SIGKILLed with `CODESIGNING: Invalid Page`) and no longer
  fails with `ETXTBSY` on Linux while the old service binary is running.
- Install-path symlinks are preserved. The refresh resolves the install
  path like the kernel would for an `open(O_CREAT)`, so a symlinked install
  location keeps its link, a dangling link gets its missing target recreated
  instead of being silently replaced by a regular file, and relative link
  chains resolve to the real file. The plist keeps the logical install path
  so launchd behavior with symlinked installs is unchanged.
- Refresh output now matches reality for both binaries: "Updated/Installed
  binary at ..." prints only after a real copy, and a no-op refresh reports
  "Binary at ... is already <version>" / "TUI binary at ... is already
  <version>" instead of a false update line. A missing TUI sibling still
  skips silently, as before.
- The release workflow verifies the built binary's `--version` on every
  matrix target, including the cross-built x86_64 macOS build (previously
  skipped because the host check did not match, shipping it unverified).
- `--verbose` works on every service subcommand and is now documented for
  the Linux variants in the help text and docs, matching the actual
  behavior of the global flag parsing.

## 0.4.40 Release Notes
- Terminal resize no longer freezes the UI when an external-herdr backend dies
  mid-drag. Four gaps fixed behind the storm: a kill-chain gate (only the
  backend's own unusability verdict, `suggest_builtin`, may tear the external
  session down; infra failures keep the session and the daemon alive instead of
  proxying close to `server.stop` and killing a live daemon), a terminal
  reconnect backoff (failed attaches arm an exponential 500ms-to-8s window
  gated per target, so resize frames cannot reattach at frame cadence), a
  graphics-bridge backoff (same-key open with a dead socket goes through the
  reconnect timer instead of disconnect+open per frame), and a socket-length
  guard (oversized session socket paths fail fast with a structured
  `socket_path_too_long` herdr_error instead of a confusing connect() error
  that looks like a dead daemon).
- The reconnect backoff survives two subtle holes: the server now sends the
  structured herdr_error BEFORE the raw binary failure preamble (any binary
  frame counted as attach success and reset the backoff every cycle), and an
  in-flight recovery socket blocks resize-frame teardowns until it settles,
  so no fresh WebSocket churns per frame inside the backoff window.
- Dynamic validation on an isolated scratch stack (daemon SIGTERM mid-drag):
  attach WebSocket opens dropped from 377 to 4, graphics sockets to 5, zero
  session/close POSTs, the webui server survives, the session stays
  external-herdr, and the backoff staircase doubles per attempt
  (500/1000/2000/4000ms). The e2e midrag-death probe now kills only an
  env-provided `DAEMON_PID` (never a ps-grep scan that could match a real
  instance) and the post-fix validation runner boots its own scratch stack.

## 0.4.39 Release Notes
- Session manager: closing another session no longer fails with "Close failed
  Connection refused (os error 61)" when the target backend died without
  cleaning its socket (crash, `kill -9`). That refusal is the same stale-row
  case as the already-handled missing-socket error, so the server now reports
  `ok + already_stopped` and the row clears cleanly on desktop and mobile.
  This is not a permission issue: a real permission problem surfaces as
  "Permission denied (os error 13)" and still reports an error.
- Session manager: desktop now also treats a close error carrying the
  `already_stopped` marker as success, matching mobile and the
  success-response path, on both close surfaces: the manager row Close and
  closing the current session. Older or proxied servers that surface the
  idempotent close as an error no longer leave the row stuck behind a
  "Close failed" banner, and closing the current session still forgets the
  stale entry and retargets the default session instead of reporting
  failure.
- The session-UX e2e suite now covers the dead-listener close flows on both
  surfaces: closing a stale row through the server's `ok + already_stopped`
  path, closing the current session against a dead listener, and the
  client-side tolerance for legacy 400 "Connection refused" close errors
  (stubbed fetch) including forgetting the closed session's stored pin and
  saved selection. The mobile check samples continuously instead of reading
  the error banner once, because a scheduled refresh clears it within
  400ms and a one-shot read false-greens (63 checks).
- The dead-listener classification now requires the socket path to be an
  actual socket file. Linux also returns "Connection refused" when the path
  is not a socket at all (a regular file or directory at the socket path is
  a real misconfiguration), and those close errors must keep surfacing as
  502 instead of being swallowed as already-stopped.

## 0.4.38 Release Notes
- The Git drawer has a redesigned navigation: one always-visible location
  bar with state-derived breadcrumbs (`Changes › file › History`,
  `History › file › Committed <hash>`, `Log › file`, scoped-log states)
  replaces the old mode-conditional toolbars, so it always answers where
  you are. Crumbs cap and ellipsize so long file names never push the bar
  out of the panel, at full width and in narrow windows.
- One Back story: the `← Back` button and `Esc` both pop the internal view
  stack one level at a time and never leave the drawer; `Esc` only hides
  the drawer at the changes root, and open menus/modals close first
  without popping. `View change` (read-only commit-vs-parent diff from
  file history), `Find in log` (the log scoped to that file, cleared with
  the `×` in the location bar), and `openFileHistory` now reuse the
  existing workspace Git view instead of switching tools or losing
  selection state.
- The no-browser git e2e runner and the new real-browser drawer
  acceptance runner both fail fast when their ports are already in use:
  a leftover `--keep` instance previously answered the health check and
  runs silently tested the stale build. The real-browser suite covers 42
  checks (real clicks on tabs/rows/buttons, real Esc keypresses, layout
  geometry, narrow-window crumb clipping), and the drawer navigation
  behavior is mutation-verified end to end.

## 0.4.37 Release Notes
- Terminal resize no longer flickers at the tail. Every desktop resize path
  (window resize, sidebar toggle, Git drawer/Files round-trip) now sends a
  live `{"type":"resize"}` message on the open terminal socket instead of
  tearing down and re-attaching the WebSocket; the old path replayed up to
  8MB of scrollback and flashed the loading overlay on every resize, which
  was the visible tail flicker.
- The pty resizes in place for both backends: the builtin runtime resizes
  directly and the external herdr daemon applies `ClientResize` to the pty;
  the Kitty graphics bridge resizes with the same message. Session, tab and
  pane switches keep their intentional reconnect semantics.
- New e2e regression suite (`scripts/e2e/run-live-resize-e2e.sh`) drives the
  real UI in headless Chrome over CDP: zero reconnects across window resizes,
  sidebar toggle/restore and a drawer round-trip with the window resized
  while hidden, with the pty `stty size` matching the browser grid at every
  step (29/29 checks).

## 0.4.36 Release Notes
- The browser terminal renderer now defaults to the Ghostty VT core, so
  jcode read-tool PNG output and other Kitty graphics render inline
  everywhere (desktop, mobile, temporary terminals) without touching
  Settings. The wterm core stays selectable for lightweight rendering and
  keeps its image placeholder.
- Existing browsers are handled by a one-time migration: older stored
  settings blobs carry `terminalCore: "wterm"` even when the user never
  chose it (the blob persists merged defaults), so a default flip alone
  would never reach them. `terminalCoreGhosttyMigrated` is stamped in the
  blob the first time the new code runs, flipping such default-artifact
  wterm values to Ghostty exactly once; explicit re-choices of wterm made
  after the migration are preserved verbatim. Shared resolvers
  (`resolveTerminalCore`, `resolveTerminalCoreChoice`) live in
  `src/assets/shared/core.js` and are used by desktop, mobile, and
  temporary-terminal reads and writes.
- Pairs with the jcode-side fix: under `HERDR_WEBUI`, jcode's mermaid
  picker now clamps Kitty/iTerm2/Sixel hints to Halfblocks so the pane
  never claims raster-protocol support the web terminal cannot honor;
  inline read-tool images still flow through the Kitty path.

## 0.4.35 Release Notes
- Session manager: reopening a session now restores the workspace, tab and
  terminal panel the user left. Explicit navigation saves the selection per
  session and backend (`herdr-session-state:<backend>:<session>`), and
  switching back to a session (manager row or mobile switch) pushes the
  saved `/session/<s>/workspace/...` path. Sessions with no saved selection
  reopen bare; nothing auto-opens on fresh boots or fresh sessions.
- Session close is now integrity-safe end to end. Inactive session rows have
  Close buttons (desktop manager and mobile sessions screen). `already_stopped`
  and the usual stale-target errors (`No such file`, `not running`, `ENOENT`)
  count as success. The closed session's stored backend pin and saved
  selections are always forgotten, the bound events websocket is torn down,
  and the browser retargets the default session keeping its own pinned
  backend. Server side, a closed-session marker blocks every auto-start path
  from resurrecting a user-closed built-in session until an explicit launch,
  and close deletes the socket files and the empty session directory.
- Back/Forward after switching sessions works again. Backend pins are stored
  per session (`herdr-session-backend:<session>`), so sessions no longer leak
  the last-used backend into each other. The popstate handler re-reads the
  target session's pin, resets the target state on a session change, and
  cycles the stale events websocket only when the session or backend actually
  changed. Deep-URL boots (`/session/work/...`) parse the route and pin the
  routed session's backend before any request runs.
- Documentation quick start fix: `cargo run -- --https off --backend-mode
  builtin` failed with `could not determine which binary to run` because the
  package builds two binaries (`herdr-webui` and `herdr-webui-tui`) without a
  `default-run` manifest key. `Cargo.toml` now sets `default-run = "herdr-webui"`
  so plain `cargo run` starts the WebUI server. README documents the `--bin`
  flag position (before the `--` separator) and the TUI run form.
- README quick start now leads with the prebuilt release tarballs (Linux
  x86_64, macOS aarch64, macOS x86_64, each with a `.sha256` checksum): the
  same documented quick start runs from the extracted binary without a Rust
  toolchain, and the tarball's self-install commands (`install-mac`/
  `install-linux`) are linked to the installation docs.
- Installation FAQ now documents the bind-retry behavior: when the port is
  already in use the server prints `failed to bind ... Address already in use`
  and retries every second by design (rebinds must not drop the process). While
  retrying it ignores Ctrl+C and SIGTERM; the exit options are stopping the
  other instance, `--bind` another port, or `kill -9`.
- Documentation accuracy pass: installation requirements now mark the `herdr`
  binary as optional (only external sessions need it, herdr `0.9.0`+), the
  WebUI/Herdr compatibility table now reflects protocol `22` exact-match
  handshakes (fallback 20/18/16 removed in 0.4.13) and the current release
  line (`0.4.34`), the FAQ error text matches what the server actually prints,
  and `herdr-webui-tui --webui-api` is documented in the CLI section.
- TUI docs: the Files/Git screens' WebUI HTTP API routes are corrected to the
  actual endpoints (`/api/file-browser/*`, `/api/git-ui/*`), not the stale
  `/api/files/*`/`/api/git/*` names.

## 0.4.34 Release Notes
- Opening a recent workspace from the desktop search palette now lands
  directly on the workspace's first tab and terminal panel: the open
  handler navigates with the focused tab and root pane that
  `worktree.open` returns, instead of leaving the selection for the next
  refresh cycle to resolve. Mobile already navigated this way through
  `navigateToResult`.
- Desktop workspace shell modes (terminal/Git/Files) now persist to
  `localStorage` under `herdr-web-workspace-shell`, keyed per workspace id
  and per folder path (newest 20 paths). The mode survives page reloads,
  and reopening a workspace from the recents list restores the Git or
  Files panel it had before it was closed. Reopens always start
  un-minimized, and corrupted storage falls back to terminal mode.
- Recent workspace rows in the desktop search palette now open the exact
  workspace you click instead of the keyboard-selected row: each recent row
  carries its own index, so mouse clicks and Enter never dispatch the wrong
  entry.
- Already-open workspaces stay visible in the recents list on both desktop
  and mobile, but they are grayed out and disabled (no click, no Enter) so
  you cannot accidentally reopen a folder that is already running. Mobile
  matches the desktop `openPaths` semantics, including plain `cwd`
  workspaces.
- Recent rows get a stable `recent:<path>` result key so selection and
  rendering never collide with action or workspace targets.
- New real-browser acceptance run: `scripts/e2e/run-recent-workspace-e2e.sh`
  boots an isolated server plus headless Chrome and drives the full user flow
  (smart-modal open, Git mode toggle, close, reopen from the Recent section),
  asserting the direct workspace+tab+pane landing, restored Git mode, live
  terminal, and localStorage path: survival across close (10 checks).

## 0.4.32 Release Notes
- Terminal image support works end to end on every render path. The wterm
  core is upgraded to @wterm 0.5.0 (Kitty graphics capable) and Kitty
  graphics escape sequences now pass through the image filter instead of
  being stripped; builtin panes advertise ghostty terminal env hints so
  tools like jcode detect image-capable terminals and emit real Kitty
  transmissions, and text parsers skip DCS/APC/SOS/PM payloads (with ANSI
  stripped in builtin pane.read) so escape bodies never leak into the
  grid. The ghostty-core path renders real jcode PNG output through a live
  pane (covered by E2E).
- The external herdr backend shows images too: a new graphics bridge (p5)
  translates the wterm overlay into ClientShell SurfaceState/ImageFrame
  messages against a herdr 0.9.0 daemon, and a live browser E2E (p6)
  drives headless Chrome against an isolated daemon on desktop AND mobile
  viewports, asserting the red RGBA asset is drawn pixel-exactly
  (`[255,0,0,255]`) while the text grid stays clean.
- A validation pass against herdr 0.9.0 source fixed four real bugs, each
  with regression tests: handshake/resize now clamp to herdr's own protocol
  limits (cols/rows <= 4096, cells <= 1M, cell px <= 4096) instead of
  integer maxima that made the daemon disconnect clients; `setTerminal` no
  longer leaks the old host's scroll listener on rebinding; ImageBitmaps
  are `close()`d on eviction and disconnect with in-flight decodes tracked
  so orphan bitmaps do not linger; and the WS reader no longer leaves a
  zombie daemon client holding the pinned tab's geometry on browser close —
  it now sends `ClientMessage::Detach` after the select loop (protocol
  level, portable to Windows named pipes).
- The external-graphics E2E live-validates that teardown: it closes the
  browser page for real (CDP `Target.closeTarget`) and asserts the
  daemon's own log shows a detached/disconnected line for every client id
  that ever connected — the same code path that restores tab geometry
  (18/18 checks).
- Full battery green: fmt + clippy clean (0 warnings), 557 Rust tests,
  568 Node tests, and all E2E suites pass (external-graphics 18/18,
  theme 15/15, terminal-fit 26/26, session-ux 26/26, mobile-edit 52/52,
  LSP 20/20, ghostty-core 7/7, jcode-image-flow 8/8, git, git-drawer,
  content-search).

## 0.4.30 Release Notes
- The desktop Git UI bundle is decomposed into factory modules with zero
  behavior change: `git_ui.js` goes from 4,092 lines to a 2,338-line
  composition root plus 17 modules under `git_ui/` (primitives, toasts,
  diff_search, workspace_nav, diff_view, log_render, branch_list, modals,
  side_tree, conflicts, diff_render, cleanup, stash, shortcuts, log,
  syntax, settings), each registered before the composition root consumes
  it and guarded by concat-order checks in `src/assets.rs`. The mobile
  bundle gets the same treatment (screens, panels, workmeta, theme,
  actions, backend, sessions, events, search, git) and `main.rs` extracts
  auth and server-settings modules. Findings and the deliberate
  composition-root decision were recorded in the audit doc at the time.
- Tests were retargeted, never weakened: frontend suite grows from 547 to
  558 with behavioral vm tests added for every module that previously had
  only source-regex coverage, and app_load assertions now read the module
  sources (196 references).
- New real-browser acceptance runs on the served app: `just
  terminal-fit-e2e` (26 checks; wires the previously orphaned
  terminal-fit script into a runner and fixes its three latent bugs:
  wrong workspace-id shape, a vertical-fill check predating the whole-row
  alignment contract, and a missing CDP close that hung the runner) and
  `just git-drawer-e2e` (21 checks; drives the Git drawer content in the
  live DOM: branch chip, changes tree with real +N/-N counts, diff view
  after a file click, log graph, branch list popover, return to terminal).
- One shared HTTP client now serves all bundles, and session headers are
  attached consistently (covered by `http_client.test.mjs`).
- The recent workspaces list only offers reopenable entries now.
  `GET /api/recent-workspaces` filters out entries whose folder no longer
  exists on disk, persists that pruning to `webui-settings.json` so stale
  paths stay gone, and returns 500 with an error payload if the persist
  fails (matching the clear endpoint). Entries already open in the
  current session are hidden from the palette list (matched by workspace
  path, worktree checkout path, or an open worktree row at the same
  path).
- Opening a recent entry now reopens the workspace or worktree at its
  recorded path: `POST /api/recent-workspaces` proxies `worktree.open` with
  `focus: true`, which focuses an existing workspace at that folder or
  creates one when it is closed. A path whose folder no longer exists is
  rejected with 400 `workspace folder must exist` before the backend is
  called, mirroring the create-workspace validation.

## 0.4.29 Release Notes
- Opening a recent workspace with an empty or whitespace-only path
  (`POST /api/recent-workspaces`) now returns 400 `path is required`
  instead of expanding the empty path to the home directory, opening the
  home directory as a workspace, and recording it in the recent list. This
  closes the same exposure fixed for the remove endpoint in 0.4.28: the raw
  path is validated before any user-path expansion runs, and the unit suite
  covers empty and whitespace-only bodies while asserting no recents entry
  leaks from rejected requests.

## 0.4.28 Release Notes
- `POST /api/recent-workspaces/remove` now rejects an empty or whitespace-only
  path with a 400 `path is required` response instead of expanding the empty
  path to the home directory, where it could match and silently remove the
  home workspace entry. The raw path is validated before any user-path
  expansion runs, and the unit suite covers both empty and whitespace-only
  request bodies.

## 0.4.27 Release Notes
- Recent workspaces are now individually removable: each entry in the recent
  list shows a hover-revealed trash button at the row's right edge (matching
  the git branch-row pattern), backed by a new
  `POST /api/recent-workspaces/remove` endpoint that drops one entry and
  invalidates the recents cache.
- The browser terminal now fills the shell horizontally and vertically:
  `fitTerminalSurface()` stretches the terminal to the full shell inner height
  instead of clamping to the content height, so short sessions no longer leave
  empty space at the bottom. The dead `scrollbar-gutter: stable both-edges`
  was removed from `.terminal-shell` (the shell is `overflow: hidden`; the
  gutter only wasted horizontal space).
- The terminal refits when panels switch: a `ResizeObserver` on
  `#terminalShell` renegotiates the grid whenever the shell resizes without a
  window resize (sidebar toggle, Git drawer open/close, file browser,
  dashboard, zoom), keeping cols/rows in sync with the visible shell.

## 0.4.24 Release Notes
- Markdown files (`.md`, `.markdown`) open in the file browser as a rendered
  preview again. The rendered preview became unreachable when files started
  opening editable by default (the preview mount requires a read-only file),
  and only the raw source view remained. Non-markdown files keep the
  edit-by-default behavior with the lock toggle.
- The desktop file browser toolbar shows a new eye toggle for markdown files
  (styled like the editor find button) that flips between the rendered preview
  and the CodeMirror source view; the eye is highlighted while the preview is
  on.
- The file tree context menu adds a `Preview` entry for markdown files, and
  the tab context menu adds `Preview`/`Show markdown source` so the view can
  be switched from the right-click menu as well. Editing a markdown file
  still keeps the plain CodeMirror editable view, and content-search matches
  still open in source view so line highlighting works.

## 0.4.21 Release Notes
- The browser now respects the server's enabled-backends settings end to end.
  `/api/versions`, `/api/sessions`, and `/api/server-settings` report
  `enabled_backends` and the server's configured `default_backend`; launching
  or explicitly targeting a disabled backend returns a clear
  `400 backend type is disabled in settings` instead of silently rerouting.
- Disabling a backend mid-session is now safe for tabs already targeting it:
  every settings save broadcasts `server_settings_changed` over the events
  socket, open tabs retarget live (footer, localStorage, session manager
  offers) without a page reload, and both desktop and mobile UIs stop offering
  the disabled backend.
- The events WebSocket no longer closes when its backend subscription fails
  (e.g. external `herdr` daemon down): it stays open for server-level frames
  (settings broadcasts, LSP diagnostics) and retries `events.subscribe` with a
  1s-to-30s backoff, reconnecting fast after a stable stream. Tabs also cycle
  their events socket after retargeting so the reconnect targets an enabled
  backend.
- Terminal attach failures now always deliver the structured `herdr_error`
  JSON frame (with the server-resolved backend) before the socket closes,
  through one ordered event channel, fixing a race where the raw error text
  arrived but the offer frame did not.
- The session UX e2e suite covers the full mid-session disable scenario in a
  real browser: pin external-herdr, disable it via the settings API, verify
  live retargeting, hidden offers, rejected launch, and settings restore.

## 0.4.20 Release Notes
- Tests can no longer overwrite the operator's real
  `~/.config/herdr-webui/webui-settings.json`. A build-time guard
  (`assert_test_settings_isolation`) panics in `cfg(test)` builds whenever a
  save would reach the real settings path without `XDG_CONFIG_HOME` pointed at
  a temp dir, turning a silent config clobber into a loud test failure. The
  guard runs after settings validation, so rejection-path tests keep asserting
  their validation errors.
- The five tests that POST to persisting routes (recent workspaces, open
  worktree handlers, server settings saves) now run with per-test temp
  `XDG_CONFIG_HOME` dirs, serialized via the existing `lock_env()` pattern.

## 0.4.19 Release Notes
- Closing a stale external session (backend gone, socket missing) now
  succeeds instead of returning a 502: the close handler treats a missing
  backend as already-stopped, clears the stale entry, and the UI shows the
  clean already-stopped message. Covered by the session UX e2e suite.

## 0.4.18 Release Notes
- Session backends now have distinct colors in the footer session button, the
  session picker rows/status pills/current dot, and the mobile header badge:
  built-in keeps the accent family and external Herdr uses mauve, in both dark
  and light themes. The footer button label also shows the active backend
  (e.g. `default · built-in`) and no longer gets clobbered by background
  refreshes.
- The session manager gained a ✕ close button and closes on backdrop click.
  It only auto-hides itself when it was auto-opened; a manager opened
  deliberately stays open across background refreshes.
- The New Herdr session offer is now hidden (not disabled) when no compatible
  herdr install is detected, with silent built-in fallback. A CSS rule now
  enforces the hidden attribute so the offer cannot render while hidden.
- Hardcoded `Herdr session offline` titles are gone: offline notices name the
  backend actually in use.
- The session UX e2e acceptance suite is wired into `run-e2e.sh`. It drives
  the real served app in headless Chrome over CDP: backend-default checks,
  color rendering in dark and light themes, picker close/backdrop behavior,
  offer-hidden state for incompatible installs (fake herdr 0.8.0 probe), and
  the mobile badge. It also catches CSS/hidden regressions the synthetic tests
  cannot see.

## 0.4.17 Release Notes
- Built-in `worktree.open` now implements Herdr's already-open semantics:
  opening a checkout that is already open as a workspace focuses that
  workspace and returns `already_open: true` instead of creating a duplicate
  workspace with a second shell. Checkouts are matched by canonicalized
  filesystem path, so symlinks and relative paths resolve to the same
  workspace. External Herdr backends already behaved this way. A supplied
  `label` renames the already-open workspace, matching external Herdr.
- Docs note: opening a worktree always provisions a workspace with one panel
  and a live shell. This is a contract shared with external Herdr, which
  cannot represent a panel-less workspace either (its worktree.open handler
  expects the new workspace to own an active tab and root pane).

## 0.4.16 Release Notes
- Search palette section headers (e.g. Recent workspaces) now use the
  panel2 background color so the collapsible header buttons read as a
  distinct button row instead of plain text over the palette.

## 0.4.15 Release Notes
- Directory picker search now loads results incrementally: scrolling near the
  bottom of the list fetches the next page of matches and appends it (a Load
  more button offers the same fallback, and paging stops when no further
  matches are reported). Previously the search showed a single fixed page of
  100 results with no way to continue.
- Directory picker actions gained a Default dir button next to Home and
  Select this folder; it jumps straight to the configured default folder.

## 0.4.14 Release Notes
- Bug fix: Git UI "No Git repository" on fresh browsers. A browser that pinned
  the built-in backend (localStorage) but never called /api/session/launch got
  a 502 on every workspace list because the built-in session was never
  started; the Git UI then fell back to the default folder. Authenticated
  requests that target the built-in backend now auto-start it.
- Auto-start covers the workspace/worktree/agent/tab/pane proxy handlers and
  the events/terminal WebSocket upgrades. Session lifecycle routes
  (launch/close), /api/versions, and the no-sleep probe are unchanged.
- /api/versions now reports default_backend: the server's true configured
  default backend, independent of the request's x-herdr-backend header
  (current_backend still echoes the request target).
- First-load backend adoption is fixed: a fresh browser now adopts the
  server's default_backend instead of its own echoed header value, so a
  stale localStorage pin can no longer lock the browser into a backend the
  server does not default to. Explicit user choices still win afterwards.
- Built-in session cold starts are serialized (builtin_start_lock), so the
  burst of requests from a freshly loaded browser cannot race on the session
  socket bind (previously the losing request could fail with AddrInUse).

## 0.4.13 Release Notes
- herdr 0.9.0 / protocol 22 upgrade: the built-in terminal backend now speaks
  herdr protocol 22 (agent status, scroll regions, sixel/OSC 8 awareness),
  keeping the WebUI current with `herdr` 0.9.0.
- External herdr installs are now detected and compat-gated: the server runs
  `herdr --version` at startup, classifies the install against the minimum
  supported version (0.9.0), and `/api/versions` exposes
  `herdr_install {available, compatible, version, path}`.
- External herdr sessions are only offered when the detected install exists
  and is compatible. With an incompatible or missing binary the New Herdr
  button is disabled with a version hint, the session list hides external
  sessions, and launches are rejected server-side with actionable errors
  (binary not found vs incompatible version).
- Graceful degradation on herdr handshake failure: a failed external attach
  disconnects the client, closes the herdr session, and offers the built-in
  backend instead of blocking or hanging the UI.
- Bug fix: `/api/versions` no longer clobbers the last known herdr install
  state when the response omits install fields (previously reset
  `herdrCompatible` to false and silently flipped the backend to built-in).
- Mobile app: falls back to the built-in backend automatically when the
  detected external herdr install is unavailable or incompatible.
- Desktop UI: session manager shows the detected herdr version
  (e.g. "Detected herdr 0.9.0") on the New Herdr button.

## 0.4.12 Release Notes
- Git log context menu: selected-commit actions moved from the action strip
  into a right-click menu on log rows (`Compare`, `Tag`, `Worktree`,
  `Reset`, `Rebase`, `Clear selection`). The old action strip module and
  its stylesheet were removed.
- Hover-card copy: the log hover card now survives clicks and offers
  one-click copy for the commit hash, the commit message, and each ref
  label, confirmed by a cursor-anchored toast.
- History scope control relocated to the log filter row with labels
  `Scope: Master + Branch / All / Branch`.
- Worktree/branch two-level selector in the Git header, plus a
  `Git remote branches to preload` setting (default 10) that caps the
  initial remote branch list until the user filters or loads more.
- Recent workspaces: the search palette gained a server-persisted
  `Recent workspaces` section (max 20 entries, deduped, timestamped,
  10s client cache) with a `Clear` button. Opening a workspace or
  worktree records it automatically.
- CLI bind precedence fix: an explicit `--bind HOST:PORT` now wins over
  the bind saved in `webui-settings.json`; without the flag the saved
  bind stays authoritative. This prevents preview instances from
  silently squatting the saved port.
- Test/quality: 100% line coverage of all branch-added Rust code
  (llvm-cov verified), clippy at zero warnings, dead code removed.

## 0.4.11 Release Notes
- Fixed jcode agent status detection in the built-in backend: jcode emits
  `ESC]9;jcode:<state> BEL` only when its state actually changes, but the
  backend treated OSC 9 payloads older than 30s as stale and fell back to
  screen scraping. Every turn or idle period longer than 30s therefore
  degraded to scrape-based statuses (`unknown` or wrong working/idle). The
  built-in backend now retains the latest OSC 9 payload until the terminal
  exits or the agent process disappears, matching upstream herdr's
  `AgentOscStateTracker`. An A/B regression against the previous build
  confirmed the fix: the old binary flipped `idle` to `unknown` after 30s
  while the fixed binary held `idle` throughout.

## 0.4.10 Release Notes
- Zed-style Git branch selector: the desktop Git header now puts the branch
  chip left (next to Commit, showing just the branch name) and a status
  split button right. The status label reflects the sync state — Pull ↓N
  when behind, Push ↑N when ahead, plain Fetch otherwise — and its ▾
  dropdown holds exactly seven git-flow actions: Fetch, Fetch From, Pull,
  Pull (rebase), Push, Push to, Force push. The old Update/split/Rebase/
  Reset toolbar buttons are gone. The branch list popover gains two-line
  rows (branch name, then author · relative time), the current branch
  pinned with a ✓ at the top of the local section, a filter input at the
  bottom, a scroll area sized for seven rows, and a trash icon on row
  hover that deletes a local branch through the existing branch-delete
  endpoint (remote branches and the checked-out branch are refused).

## 0.4.8 Release Notes
- `herdr-webui install-mac`, `update-mac`, `install-linux`, and
  `update-linux` now also install the `herdr-webui-tui` binary into
  `~/.local/bin` when it sits next to the running `herdr-webui` binary
  (the release tarball layout), so the built-in install/update commands
  keep both binaries in sync. The TUI remains a separate binary: nothing
  is embedded in the main executable, and installs from a bare main
  binary (no sibling TUI) behave exactly as before.

## 0.4.7 Release Notes
- Open desktop files now detect external changes: on window refocus the
  browser cheaply re-hashes clean tabs via a new hash_only endpoint and
  offers a reload prompt when the disk content changed. Dirty tabs are
  never clobbered.
- Editors now support Ctrl/Cmd+G goto-line with a clamping prompt, and
  CodeMirror mounts show a live "Ln x, Col y" cursor readout. The
  editorFindShortcutEnabled option actually works now: a legacy
  unconditional Ctrl/Cmd+F binding that ignored it was removed.
- Oversized text files (>1 MB) now offer a "Load first 256 KB" preview on
  desktop and mobile instead of a dead-end placeholder. The read is
  performed and clamped in Rust (16 KB..1 MB budgets accepted); partial
  previews are strictly read-only, carry an empty hash so saving is
  impossible, and clearly state they are partial.
- Mobile file preview and edit: a compact floating Find (⌕) button now
  appears on headerless editors, so the find toolbar is reachable without a
  keyboard shortcut. Verified in a real browser (toggle opens the toolbar,
  search counts matches).
- Content search: the summary line now reports how many files were
  searched ("X matches in Y files, searched N files") and flags when the
  walk stopped at the 20 000-file visit cap, so truncated searches are no
  longer indistinguishable from complete ones. The backend already computed
  both fields; every consumer now surfaces them (desktop file browser,
  desktop search palette, mobile file browser, mobile unified search).
- Find-in-editor: repeated match navigation (prev/next, Enter) no longer
  rescans the full document on every click; the last scan is memoized and
  invalidated on any text, query or option change (~500x cheaper repeat
  navigation on 1 MB files, measured).
- Options reads now go through a shared cached module (`HerdrOptions`) instead
  of every consumer doing its own `JSON.parse(localStorage.getItem(...))` on
  each access. The payload is parsed once, callers get shallow copies, and the
  cache invalidates on writes and cross-tab `storage` events. Measured on a
  representative desktop file-browser session (10 tree refreshes + 5 file
  opens): 65 parses to 1; mobile file-browser session (10 loads + 5
  previews): 22 to 1. Modules served without the shared bundle keep the
  direct-parse fallback, so older bundles behave exactly as before.
- Content search: the backend now builds the merged line chunks and per-row
  highlight markup (HTML-escaped, with `<mark>` around the hit) for both the
  workspace route and the single-file route, so the browser renders results
  without re-merging or re-highlighting on every render. Measured on a
  10-file results page (30 matches each): ~7.4 ms → ~1.0 ms per render
  (~7x). Non-ASCII lines now highlight the exact hit (the legacy JS slicing
  mixed byte offsets with UTF-16 indices and could misplace the mark on
  multibyte lines). Older backends without chunks still work: the renderer
  keeps its client-side merge fallback.
- Read-only fallback previews (shown when the CodeMirror bundle fails to
  load) now get their numbered gutter and escaped code prebuilt by the
  backend: `GET /api/file-browser/file?render=lines` returns
  `lines_gutter_html` and `lines_code_html`, and both desktop and mobile
  file browsers request it when opening files. The browser-side builder is
  now capped at 256 KB; larger files without prebuilt markup render a size
  hint instead of stalling the main thread. Measured on a 512 KB / 20k-line
  file: ~5.5 ms of per-render string building down to ~0.01 ms.
- Removed the content-search "edit snippet" dead path (unreachable since the
  search results were redesigned around merged chunks): both layouts kept
  edit/cancel/save handlers and the backend kept a hash-guarded
  line-range-save endpoint that no UI could ever trigger. Content matches
  open in the full editor (editable, hash-guarded save) instead. Also fixed
  the last clippy warnings (derived `Default`, `io::Error::other`).
- Desktop file editor: CodeMirror instances are now cached per open file and
  reattached on re-renders instead of being rebuilt every time the panel HTML
  is rewritten (tab switches, tree refreshes, and any toolbar re-render used
  to recreate every open editor). Editors are only recreated when something
  that must change them changes (content on disk, lock/unlock, preview mode,
  search highlight, editor options) and are released on close, delete, or
  workspace switch. Measured in a representative session (two files open,
  10 tab focus switches): 44 editor creations down to 2, and the live editor
  DOM node now survives re-renders (verified in the browser via node
  identity).
- LSP diagnostics now arrive as pushed events over the /ws/events websocket
  instead of a 2-second HTTP poll. The HTTP endpoint remains for
  compatibility and as an automatic fallback when the socket is
  unavailable; while push is live the UI only drains a 30-second safety
  pass, cutting per-2s JSON parsing of the full server registry.
- Mobile search: path results now offer a "Load more" button matching the desktop
  palette, appending the next backend page in place with scroll preserved.
- Mobile: the editor now applies the same options as desktop (word wrap, tab
  size, bracket matching, folding, active line, whitespace) with a new Editor
  section in Settings, and LSP diagnostics render under the preview when the
  existing LSP option is enabled.
- Mobile: the Git screen now covers the core desktop flow — stage, unstage,
  discard (with confirmation), branch list and checkout. Heavy actions
  (rebase, stash, conflicts) remain desktop-only and are labeled as such.
- GitHub-style Git flow: the desktop Git header now puts branch info and
  actions in one place. A right-justified branch chip shows the current
  branch with live sync state (↓N/↑N counts when diverged from upstream,
  ✓ when in sync); clicking the branch name opens a filterable branch list
  (local then remote) where every entry shows the tip author and relative
  time, with the exact time and commit subject on hover. The action row
  keeps Commit, ↓ Update (fetch + fast-forward, never merge), Rebase and
  Reset, and the Pull button became a split button whose dropdown offers
  Fetch, Fetch from…, Pull, Pull (Rebase), Push, Push to… and Force Push.
  Rebase with fetch now also refreshes the default base branch, and a new
  /api/git-ui/fetch endpoint backs the standalone fetch actions. Branch
  payloads from the backend now include tip author/date/subject.

### Mobile file editing (IDE review)

- Mobile file previews are now editable. The preview screen offers an Edit
  action (hidden for binary/truncated files); edit mode shows Cancel and Save
  with an unsaved-changes marker (`Save ●`) and the file path annotated with
  "unsaved changes".
- Saves are hash-checked (`expected_hash`) exactly like desktop, so concurrent
  edits on the workspace surface a conflict error instead of silently
  overwriting, and the preview stays in edit mode when a save fails so the
  draft is never lost.
- Navigating away with a dirty draft (tree toggle, file select, search jump,
  back, refresh) now asks for confirmation before discarding, matching the
  desktop dirty-tab guard.
- Fixed a latent race where tapping a file in the mobile tree did not await
  the file fetch, letting renders interleave with the load.

### Mobile file management (rename, delete, new file)

- Every mobile tree row now carries a ⋯ action trigger (the shared file tree
  gained a generic `rowActionMethod` render option); tapping it opens a
  bottom sheet with Rename and Delete, plus "New file here" for folders, and
  the preview header gets the same ⋯ for the open file.
- Rename opens an inline sheet modal (mobile keyboards + native `prompt()` do
  not mix) with Enter to submit, Esc to cancel, and backend errors shown
  inline; a "+ File" header action creates empty files in the current listing.
- Delete asks for confirmation, closes an open preview of the deleted file,
  and clears stale selection state; all mutations refresh the listing and
  respect unsaved edit drafts.

## 0.4.6 Release Notes

### Theme system accessibility and UX rework

- Reworked the light theme for WCAG AA: body text (`#363a4f` on `#eff1f5`), muted text, accent (`#1957d2`, 4.7:1 on light surfaces), and borders all clear 4.5:1 / 3:1 on the worst-case surface. The previous palette had light syntax colors at 1.98-2.97:1, light git status colors at 2.78-3.19:1, and a light accent at 4.34:1.
- All 14 CodeMirror syntax colors were re-tuned for light mode (keyword, string, number, comment, etc., all >= 4.5:1 on the `#ccd0da` editor surface) and the dark set validated too; caret colors follow the 0.4.5 scheme with bright and dim variants per theme.
- Agent status chips and the mobile nav status were hardcoded to dark-only values (light idle 2.75:1, working 2.15:1, nav chips 1.12-2.05:1); they are now theme-aware with a dedicated light set (idle `#13661b`, working `#6f4a04`, blocked `#a81c1c`, done `#2150ae`).
- Git UI colors moved off hardcoded literals onto theme variables: ahead/behind pills, the git panel close/danger colors, diff add/delete markers (`--git-diff-add` / `--git-diff-del`), git log lane refs (`--git-log-main/origin/current` with light overrides), search hits, and agent sort chips. Light values for each were chosen to clear AA on the panel background.
- The theme toggle now cycles auto -> dark -> light -> auto with `aria-pressed`, `aria-label`, and a descriptive `title` kept in sync with the actual effective theme; `document.documentElement.dataset.herdrTheme` records the resolved theme for tests and embeds.
- Auto mode now re-resolves live when the OS theme changes on desktop and mobile (a real `prefers-color-scheme` change listener each, previously desktop polled nothing after startup and mobile had none). A regression caught by the new browser suite where the effective theme lagged one click behind the toggle (`effectiveTheme` read stale localStorage instead of the in-memory mode) was fixed before release.
- The embedded terminal now follows theme switches live (new `applyTheme()` on the temp terminal, dark cursor moved to a contrasted `#89b4fa`), and the markdown preview re-renders mermaid diagrams on theme change; mermaid previously read a nonexistent `herdr-web-options.theme` key and now reads `herdr-web-theme`.
- Added three reference color profiles to the theme customizer, each validated at WCAG AA in both dark and light: Dracula, Monokai, and Apple. Catppuccin light values were corrected to accessible ones.
- New `theme_contrast` frontend test suite (9 tests) pins AA ratios for both themes, desktop/mobile palette parity, status colors, syntax colors, and all profiles; a new real-browser acceptance run (`just theme-e2e`, 15 checks) drives the toggle, auto-switch, settings select, persistence, and measured contrast in headless Chrome. 370 frontend tests and 367 Rust tests pass.

## 0.4.5 Release Notes

### Editor caret visibility in dark theme

- Fixed the code/file editor caret (cursor) being practically invisible in dark theme. CodeMirror injects its theme with a generated class prefix (`.ͼN .cm-cursor`, specificity 0,2,0) and defaults the caret to 1.2px solid black; our previous override (`.cm-cursor`, specificity 0,1,0) lost the CSS cascade, so the caret stayed black on the `#1e1e2e` editor background (contrast 1.3:1).
- Caret rules are now scoped with `.cm-editor` in both desktop and mobile CSS so they win the cascade, and the caret is 2px wide with `margin-left: -1px` so it stays centered on the character cell.
- New theme variables drive caret colors: `--editor-caret` (bright, used while the editor is focused and for the content `caret-color`) and `--editor-caret-dim` (dimmed but still contrasted while unfocused). Dark uses `#f2f5ff` / `#a6adc8` (15.06:1 / 7.37:1 against the editor background), light uses `#1e2a50` / `#6c6f85` (10.56:1 / 3.73:1).
- Verified end to end in headless Chrome over CDP: caret visible through the blink cycle, 2px, theme-colored, focused and dim variants, both themes; 360 frontend tests and 325 Rust tests pass.

## 0.4.4 Release Notes

### Settings modal fixes

- Fixed the Language servers section never appearing in the settings modal: `lsp_settings.js` is concatenated after `core.js` in the desktop bundle, so it registered its module after the settings modal was already built. Late-registered settings modules now get the same treatment as startup modules (defaults merge, HTML injection, section grouping, control binding), and modules that ship a complete settings section in their HTML are unwrapped instead of duplicated or orphaned from their rows (the scan button and server list render inside the Language servers section again).
- Removed a duplicate "Editor" section definition.
- Every settings section is now collapsible: click the section head (or press Enter/Space when focused) to hide or show its rows, with a rotating chevron and `aria-expanded` kept in sync. The choice persists per section across sessions, and an active search expands collapsed sections so matching rows stay visible; clearing the search restores your collapse choices.
- The acceptance suite now enables LSP through the real footer Settings button and the real checkbox (the previous localStorage fallback masked the missing section), and a new check verifies collapse/expand with persistence.

## 0.4.3 Release Notes

### Crash-recovery regression coverage

- The v0.4.2 language-server crash-recovery fix now ships with permanent regression coverage: `/api/lsp/status` exposes the language server child `pid` (additive field), and the LSP acceptance suite gained an opt-in check (`HERDR_CRASH_RECOVERY=1`) that SIGKILLs exactly the backend's own child mid-session and verifies the page stays responsive, the backend drops the dead entry, and reopening the file respawns the server with diagnostics on the same open (21/21 checks with the flag, 17/17 without).
- The suite now dumps live UI state (open tabs, editor mount, editor API attachment, tree rows, dashboard) when any check times out, so the rare cold-start editor-mount flake is diagnosable on its next occurrence instead of showing an empty trace.

### Deterministic PTY agent-status test

- `terminal_output_publishes_agent_status_changes` failed once in CI with `Err(Timeout)`, which means the status event was never published: a real zsh prompt write can land after the throttle reset and consume the 500ms detection window, so the synthetic output is throttled out. The test now spawns `/bin/cat` (silent, blocks on stdin) like its sibling test, removing the race instead of widening a timeout, plus a 5s receive window for CI load (6/6 isolated runs, 367/367 full suite at 4 threads).

## 0.4.2 Release Notes

### Language server crash recovery

- Found by a SIGKILL failure-mode probe against the real UI: killing the json language server mid-session left the frontend stuck forever. The backend detected the death and dropped the entry, but the frontend kept its cached capabilities, so `ensureServer` short-circuited and every later `didOpen` skipped `/api/lsp/start`; diagnostics never came back until a full page reload.
- The backend answers 404 (not running) or 410 (exited) once a server is gone. Those responses now invalidate the cached server state, and a failed `didOpen` notification respawns the server and retries once, so diagnostics return on the same open.
- Verified end to end in the real browser: page main thread stays responsive after the crash, the backend drops the dead entry, a fresh server spawns on reopen, and diagnostics reappear (10/10 probe checks).

### Acceptance suite hardening

- The CDP driver auto-accepts native `confirm()`/`prompt()` dialogs; an unanswered dialog in headless Chrome blocks the page main thread forever, which wedged the suite on dirty-tab close flows. The suite grew to 17 checks including a close-tab/reopen/version-reset check, and `HERDR_BIN` lets it run against any prebuilt binary (verified against the downloaded v0.4.1 tarball).
- Widened the editor-mount wait to 30s: the first suite run after `cargo build --release` competes with the compiler and the language server for CPU/disk and can exceed the old 10s window (reproduced once in five runs, verified fixed with a clean rebuild + immediate run).
- Failure-mode probes added to the validation record: missing language server binary (clean 502 with an install hint, editor still usable, 9/9), malformed settings config (400/422 rejection, page responsive, 6/6), and double-open/external-delete edge cases (single tab, sane state, 9/9).

## 0.4.1 Release Notes

### LSP diagnostics fixes found by real-UI acceptance testing

- A new 15-check CDP acceptance suite (`scripts/e2e/lsp-acceptance.mjs`, `scripts/e2e/run-lsp-e2e.sh`) drives the real release binary in headless Chrome through the full language-server user path: settings toggle, dashboard workspace modal, file tree click, real `vscode-json-language-server`, didChange round trip, and an orphan process check.
- Fixed diagnostics never rendering in the editor: `lspRenderDiagnostics` gated on `api._view`, which the editor wrapper never exposed. The wrapper now exposes the underlying CodeMirror view, with a `getValue()`-based line-offset fallback for mounts without a live view.
- Fixed the diagnostics badge never appearing: `refreshLspDiagnostics` re-renders the toolbar in place, so the error count no longer waits for an unrelated re-render.
- Fixed diagnostics never clearing on edit: `didOpen` sends `version: 1` and the first `didChange` also sent `version: 1` (a workspace-wide counter starting at 0). Language servers drop `didChange` whose version is not strictly greater than the document's current version, so the first edit after opening a file was silently discarded and the server kept analyzing the opened text forever. Versions are now tracked per document and strictly increase.
- Backend shutdown (SIGTERM/SIGINT) now sweeps all language servers, bounded by 3s, so no child process outlives the backend.
- The E2E wrapper tears down the stack before its orphan check and fixes a `set -e pipefail` abort in cleanup that leaked workdirs on every run.

## 0.4.0 Release Notes

### Zed-style language server integration for the browser editor

- New LSP bridge in the Rust backend (`src/lsp.rs`): per-language server registry keyed by language and workspace root, stdio JSON-RPC framing with request timeout, notification buffering for the frontend, and HTTP endpoints under `/api/lsp/` (config, detect, start, stop, request, notify, status, notifications).
- New frontend client (`window.HerdrLsp`): workspace-per-cwd state, didOpen/didChange (debounced)/didClose document sync, diagnostics polling with per-file storage, and hooks for UI re-render.
- Diagnostics surface in the file browser as a toolbar badge (errors/warnings/hints) and an inline clickable list that selects the offending line.
- Language servers are disabled by default (conservative security posture), enabled per language in settings with auto-detection of installed servers and install hints; JavaScript maps to the typescript server.
- Method whitelists on both request and notify endpoints block dangerous or custom LSP methods.

## 0.2.99 Release Notes

### File explorer editing

- Files open editable by default with a lock toggle in the toolbar; locking a dirty file asks before discarding the draft.
- Unsaved edits mark the tab with a dirty dot, Save only appears in the tab menu for dirty editable files, and Cmd/Ctrl+S saves the focused file.
- The dirty dot syncs live while editing without remounting editors; stale change flags clear after a lock.
- Tab menu collapses Edit/Cancel into one state-driven Lock/Unlock entry; help modal documents the new behavior.
- File-tab and tree-row context menus now use self-contained themed panels with grouped actions, icons, viewport clamping, and keyboard navigation.

### Git UI improvements

- Changes tree renders folder rows (including untracked directories) with stage/unstage/discard context actions; folder mutations are scoped to the changes view.
- Comparing a commit with current changes uses the current-compare mode so Edit and blame target the working tree; `.` renders as "working tree" in compare labels and diff file headers.
- Shift-clicked log pairs order by log position so the newer commit is always the compare target; commit-vs-commit compares stay read-only.
- Comparing the root commit falls back to the empty tree when the parent is missing.
- Help modal replaces stale edit-mode replace wording with lock semantics.

### Builtin backend agent detection

- Records a `RecentAgentProcessExit` when a live agent process disappears from the pane's process tree, mirroring upstream herdr semantics: set once on live→absent, cleared on live re-detection, no TTL in production.
- While a recent agent exit is active, agent.list suppresses the pane's agent so stale screen text or OSC 9 payloads cannot keep a ghost agent row alive after jcode exits.
- `pane_agent_presentation` becomes a pure read: the probe no longer updates the exit record, so an `agent.list` request can never fabricate an exit from a stale `ps` cache. Only the output-driven publish path records exits.
- "Unknown" agent status is reported as `unknown` instead of being coerced to `idle`.

## 0.2.98 Release Notes

### Truecolor support for builtin PTY sessions

- Sets `COLORTERM=truecolor` on builtin-backend PTY children alongside the existing `TERM=xterm-256color`.
- TUIs that resolve skin colors to exact RGB (k9s via tcell `TrueColor()`) previously quantized them back to 256-color palette indexes because tcell only adds truecolor escape capabilities when `COLORTERM` advertises them. Palette index 0 then mapped to the theme's `--term-color-0` (dark theme: `#6c7086`), rendering k9s's black background as a grayish overlay.
- With truecolor advertised, tcell emits SGR `38;2;r;g;b` / `48;2;r;g;b`. Both terminal cores render it exactly: the wterm core maps 24-bit values to the 6x6x6 cube (black becomes literal `rgb(0,0,0)`) and the Ghostty core keeps per-cell `fgRgb`/`bgRgb`.
- Verified end to end against a live server: pre-fix k9s frames emitted `ESC[38;5;73;40m` (cadetblue quantized to index 73, palette-black background) and parsed to 4671 cells on the gray `--term-color-0` path; post-fix frames emit `ESC[48;2;0;0;0m` and parse to the same 4671 cells as literal black with zero gray-path cells. The 256-color `38;5;n` / `48;5;n` path is unchanged.

## 0.2.97 Release Notes

### Alt-screen mouse wheel scrolling

- Forwards mouse wheel events as SGR mouse reports when the terminal is on the alt screen with mouse tracking enabled, so TUIs like jcode that use mouse mode (DECSET 1000;1006) scroll correctly inside the builtin backend.
- The shared `HerdrWtermAdapter` sniffs output for private-mode mouse tracking sequences (both string and binary frames, with a carry buffer for split writes) and emits one SGR wheel report per wheel event, matching xterm.js semantics.
- Wheel reports are sent via a dedicated input path that bypasses `stripTerminalMouseReports`, so the default keyboard/paste path still strips mouse reports for safety.
- Desktop, mobile, and temporary terminal clients pass an `onWheelMouseReport` callback to the adapter. External backends keep their existing server-side scroll path unchanged.
- Removes the parallel `{type:"scroll"}` WebSocket protocol and the Rust `sgr_scroll_reports` handler from the previous split approach.
- Pointer cell tracking clamps to grid bounds; adapter cleans up listeners on `destroy()`.

### Dependency updates

- Bumps `interprocess`, `rcgen`, `tokio-tungstenite`, and `futures-util` to their latest patch versions.

## 0.2.96 Release Notes

### Zed-like editor enhancements

- CodeMirror editor gains fold gutter (code collapsing with accent-colored hover), active line + active line gutter highlighting, and bracket matching (matching brackets get accent background, non-matching get red).
- Cursor is accent-colored (2px), selection background uses accent at 62-72% transparency, and content has 8px padding with accent caret-color.
- The `highlightActiveLineGutter` extension was added to the CodeMirror bundle — the `.cm-activeLineGutter` CSS class was defined in the theme but never applied to DOM.
- CodeMirror tooltip, autocomplete, and search match styling use accent color via `color-mix`.

### Accent-colored file tabs

- Open file tabs use `--accent-2` background, `--accent-1` text, and `--accent-2-border` border when active.
- Border radius changed from 999px (pill) to 9px (rounded rectangle). Smooth 120ms transitions on border-color, box-shadow, and background.
- Dirty file indicator changed from "modified" text to accent-colored dot (●).

### Tab context menu

- Right-clicking any file tab (single or multi-file) opens a context menu with: Focus, Open in split, Find in file, Edit, Save, Cancel edit, Show history, Reload, Copy path, and Close.
- Close action has danger styling (red text) and confirms unsaved changes. Separator before Close to visually separate the destructive action.
- Single file now renders as a proper tab with context menu support (previously a plain `<strong>` title).
- Old Edit/Save/History/Reload/Close buttons removed from toolbar (moved to context menu). Toolbar keeps Preview/Source, Split, and Find.

### Mobile parity

- Mobile CSS gains the same CodeMirror enhancement rules as desktop: fold gutter, active line gutter, bracket matching, cursor, selection, tooltip, autocomplete, and search match styling.
- Accent variables (`--accent-1`, `--accent-2`, `--accent-2-border`, `--accent-soft`, `--accent-border`) added to both dark and light mobile themes for parity with desktop `controls.css`.

### Help text

- Shortcuts modal updated to mention right-click context menu actions on file tabs.

## 0.2.91 Release Notes

### Herdr v0.8.0 protocol sync

- Syncs herdr-webui to Herdr v0.8.0 (protocol 20). Bumps `PROTOCOL_VERSION` from 18 to 20 in `src/main.rs` and `src/builtin_backend.rs`.
- Terminal attach now retries protocols 20, 18, and 16 in descending order for compatible older servers.
- `/api/versions` reports protocol 20, min protocol 16, and max tested backend 0.8.0.
- Fixes file browser recursive search and tree traversal to skip unreadable subdirectories instead of failing the entire operation.

## 0.2.90 Release Notes

### Markdown preview with Mermaid support

- Markdown files (`.md`, `.markdown`) open as rendered preview by default, with prose styling, tables, code blocks, and Mermaid diagrams rendered as SVG.
- The file browser toolbar exposes `Preview`/`Source` toggles for markdown files. `Source` returns to the read-only CodeMirror source view with find.
- Mermaid is lazy-loaded only when a markdown file contains diagrams, using `securityLevel: "strict"` and theme-aware rendering.
- Markdown preview uses `marked` (sanitized by `DOMPurify`) with styling from `src/assets/shared/markdown_preview.css`.

### Claurst agent detection

- Adds Claurst agent detection to the built-in backend, covering idle, working, and blocked screen-text patterns in `src/builtin_detection/claurst.rs`.
- Claurst detection includes spinner character sets, build status lines, permission/file-write/bash-prefix dialog detection, and working-takes-priority-over-idle ordering.

### Panel close button visibility setting

- Adds a Settings option for panel close button visibility (`always` or `smart`) to control when close buttons appear on panel tabs.

## 0.2.89 Release Notes

- Fixes missing `@font-face` declaration for the bundled JetBrainsMono Nerd Font so terminal icons render correctly in fresh installs.
- Adds Claurst agent detection to the built-in backend (initial implementation, expanded in v0.2.90).

## 0.2.88 Release Notes

### Agent detection regression fix

- Fixes a regression where agents (jcode, opencode, etc.) were not shown in the agent list after v0.2.87. A stale `PaneAgentPresentation` cache (introduced in v0.2.84) was never properly invalidated, so once a shell pane was seen as "no agent" it would never be re-checked.
- Removes the `cached_agent_presentation` field and cache logic from `PaneRecord`.
- Adds regression test `agent_list_reflects_agent_detected_after_output`.

## 0.2.87 Release Notes

### External Herdr protocol bump

- Bumps wire protocol 16 to 18 for Herdr 0.7.5+ compatibility. Previous protocol 16 caused handshake failures against Herdr 0.7.5+ daemons.
- Raises minimum supported protocol from 14 to 16 (keeps 3 protocols: 16, 17, 18).
- Adds `KittyKeyboardReportAll` server message variant (protocol 18).
- Updates min backend version to 0.7.3, max tested backend to 0.7.5.

### Jcode detection variant support

- Adds jcode detection variant support in `src/builtin_detection/jcode.rs` covering vanilla jcode (upstream `master`) and the info_fields variant (`fix/info_fields` branch).
- Each variant has its own idle, working, and blocked screen-text patterns, dispatched via `detect_jcode_status_with_variant`.

### Markdown preview with Mermaid support

- Initial markdown preview implementation (expanded in v0.2.90).

## 0.2.86 Release Notes

### Git in-diff editing in both layouts

- Renames the `Edit side-by-side` toolbar button to `Edit` so it is no longer tied to a single diff layout.
- Makes the Git hunk editor layout-aware: side-by-side keeps the previous (read-only) and current (editable) panes, while unified shows a single editable hunk column.
- Edits persist when switching layouts because the renderer syncs DOM edits into the hunk model before re-rendering.
- Shares conflict-block `Use HEAD`, `Use parent`, and `Use remote` controls across both editor layouts.

## 0.2.85 Release Notes

### Terminal emoji/CJK fix

- Fixes emoji rendering in TUI using the `unicode-width` crate.
- Fixes cursor column advance for wide characters (emoji, CJK) in both `TextScreen` and `StyledScreen`.
- The `truncate` function now uses proper Unicode width calculation instead of character count.

## 0.2.84 Release Notes

### CPU optimization

- Adds 500ms throttling on agent status detection, capping the expensive screen-text scan to approximately 2 per second per pane regardless of output rate.
- Caches computed agent/status pair in `PaneRecord.cached_agent_presentation`, invalidated on terminal output so `agent.list` calls read cached values instead of recomputing.
- Fixes event bridge storm: reads `agent_status` directly from the event payload instead of calling `agent.list` on every `pane.agent_status_changed` event.
- Removes auto-theme polling: replaces the 2-second `setInterval(pollAutoTheme, 2000)` with a `matchMedia('(prefers-color-scheme: dark)').addEventListener('change')` listener.

## 0.2.83 Release Notes

### OSC 9 progress detection for jcode

- Adds OSC 9 structured payload detection for jcode agent status, parsing `ESC]9;jcode:working BEL` sequences in O(1) per byte with zero allocations after setup.
- The `Osc9Tracker` state machine handles split sequences, oversized payloads, and non-OSC9 commands gracefully.
- Fixes diff view not fully scrolling to the right end.
- Auto-closes workspace when last panel/tab closes; shows close button on all workspace cards.

## 0.2.82 Release Notes

- Fixes terminal scroll and aria-hidden accessibility.

## 0.2.81 Release Notes

- Minor fixes and dependency updates.
## 0.2.80 Release Notes

### Browser terminal renderer migration

- Replaces xterm.js with the shared wterm terminal renderer adapter across desktop, mobile, and temporary terminals.
- Adds Settings-backed renderer selection between wterm and Ghostty, with embedded wterm JS/CSS and Ghostty WASM assets.
- Preserves terminal theme/font behavior, URL link detection, bounded paste chunking, Tail/follow behavior, and terminal query-reply filtering on the new renderer stack.
- Detects unsupported iTerm2, Kitty, and SIXEL inline image graphics sequences in wterm output and replaces them with a short chafa fallback hint instead of leaking raw control/base64 data into terminal scrollback.
- Makes terminal mouse reporting opt-in, strips accidental mouse reports by default, and keeps normal text selection safe.
- Improves terminal wheel, trackpad, PageUp/PageDown, scrollback, and viewport fitting behavior for main and temporary terminals.
- Removes stale xterm/static scroll loading from the current boot path while keeping a compatibility shim for cached older boot scripts.
- Documents the browser terminal feature set in docs and Help, including renderer selection, Tail behavior, scroll semantics, copy/paste, mouse reporting, and temporary terminal shortcuts.

### Workspace shell and file explorer UX

- Restores the valuable PR #90 workspace shell improvements on top of the wterm code path: Terminal, Git, and Files shell modes are remembered per workspace/worktree, with minimize/restore state scoped to that workspace.
- Adds focused editor find routing: `Cmd/Ctrl+F` opens the active file editor find/replace when focus is inside a file editor, opens the right rail search panel with the cursor in its input elsewhere, and leaves terminal `Ctrl+F` as terminal input.
- Fixes a mobile Files race where opening a file from search results could land back on the folder tree: superseded tree/file responses are dropped and the lazy tree load no longer fires under an open preview.
- Shows an inline searching row (spinner included, reduced-motion safe) in content search results on every surface hosting the shared renderer, mid-search and above stale results while a refined query runs.
- Shares file tree styling across desktop file browser and directory picker, keeps search result opens additive as file tabs, and avoids Git branch lookup for non-Git browse folders.

### Git in-diff editing in both layouts

- Renames the `Edit side-by-side` toolbar button to `Edit` so it is no longer tied to a single diff layout.
- Makes the Git hunk editor layout-aware: side-by-side keeps the previous (read-only) and current (editable) panes, while unified shows a single editable hunk column (GitHub-style). Edits persist when switching layouts because the renderer syncs DOM edits into the hunk model before re-rendering.
- Shares conflict-block `Use HEAD`, `Use parent`, and `Use remote` controls across both editor layouts.

## 0.2.78 Release Notes

### Browser hot-path and terminal reply filtering

- Reduces desktop browser work on frequent refreshes by memoizing the workspace sidebar render signature and reusing the previous sidebar HTML when workspace, worktree, panel, shortcut, and selection inputs have not changed.
- Moves terminal renderer OSC color-query reply filtering into the shared terminal helper and applies it to desktop, mobile, and temporary terminal input paths. This strips `OSC 10/11/12` and palette color replies, including split and bare `10;rgb...`/`11;rgb...` fragments, before they can echo into shell input.
- Keeps ordinary terminal input safe while filtering query replies, with regressions for numeric keys and Escape so normal shell/TUI input is not delayed.

### Temporary terminal and Git cleanup

- Keeps temporary terminals focused while visible by trapping Escape, Tab, and Backspace before browser focus shortcuts, global shortcuts, or the Git drawer can consume them.
- Starts temporary terminals in the current, single, or visible workspace/worktree when possible. WebUI creates a temporary workspace from the configured default folder only when no workspace is available.
- Makes the temporary terminal body and xterm layers fill the modal height without the previous padding gap.
- Allows Git Cleanup to select the primary repository's current non-`main`/`master` branch. The backend checks out `main` or `master` first, then deletes the selected branch, while keeping the current `main`/`master` branch protected.
- Shows whether each cleanup branch or worktree branch appears to have been pushed before (`pushed before`, `not pushed`, or `push status unknown`).
- Shows conflict resolution actions (`Use HEAD`, `Use parent`, `Use remote`, and `Mark resolved`) in conflicted file headers for both unified and side-by-side Changes diffs.
- Keeps unified and side-by-side diff mutation behavior aligned by hiding block-restore controls in large diff previews until the full diff is rendered.
- Keeps the Git file toolbar visible while scrolling diff/editor content and adds per-conflict-block `Use HEAD`, `Use parent`, and `Use remote` controls inside the side-by-side hunk editor.

## 0.2.77 Release Notes

### File explorer tabs, worktrees, and Git cleanup polish

- Restores File Explorer multi-file tabs and keeps opening files from search additive, preserving the current folder and existing open files while supporting matched-line jumps.
- Compacts File Explorer open-file tabs, removes the duplicated pane header, adds horizontal scrolling for many tabs, and shows hover paths relative to `~` when inside the home directory or absolute from `/` otherwise.
- Sorts discovered worktrees by recent activity, shows latest commit dates, and switches Git branch selection to an existing worktree directory when that branch is already checked out there.
- Reduces browser work by moving worktree activity sorting/enrichment to the backend and caching repeated frontend search/render helpers.
- Improves Git log labels and commit handling with full hover labels and a copy-commit-id action.
- Updates Git Cleanup so branches checked out in linked worktrees appear only as worktree removal entries, avoiding duplicate branch-delete choices.

## 0.2.76 Release Notes

### File explorer, Git actions, and terminal selection fixes

- Adds right-click Copy permalink actions to the File Explorer and Git file views for immutable remote links.
- Fixes File Explorer context menu clicks so Rename, Copy permalink, and other actions execute reliably.
- Shows loading states while Git and worktree operations run.
- Makes terminal mouse reporting opt-in and keeps normal terminal text selection available by default, including after TUIs such as Jcode enable terminal renderer mouse mode.
- Moves the file find magnifier to the file editor pane and keeps editor search shortcuts focused on file contents.

## 0.2.75 Release Notes

### Git side-by-side editor polish

- Fixes the Git side-by-side hunk editor to keep horizontal scrolling synchronized between previous and current panes inside each hunk.
- Uses CodeMirror line decorations for original red/green diff indicators instead of post-render DOM line class mutation.
- Keeps yellow highlighting limited to lines changed during the current edit session, while preserving the original red/green change markers.
- Removes the pane-wide yellow left border from the editable current side so the left border continues to represent the original diff state.

## 0.2.61 Release Notes

### Frontend parity and hot path efficiency

- Adds shared frontend search-order normalization so desktop and mobile settings use one implementation and the behavior stays aligned.
- Fixes mobile multi-backend routing parity by sending the selected backend for HTTP requests and WebSocket connections.
- Reduces hot-path overhead in built-in backend process-tree traversal by using set-based visited tracking.
- Documents the code-quality audit baseline, remediated issues, and deferred risks for follow-up refactors.

## 0.2.60 Release Notes

### Built-in backend detection docs

- Documents the expanded built-in backend agent identity and screen-status detection coverage in the README, feature docs, and technical docs.
- Clarifies that the built-in backend mirrors Herdr screen-manifest visible `blocked`, `working`, and `idle` signals where terminal text exposes them, while OSC-only or metadata-only Herdr signals remain outside the screen-text fallback.

## 0.2.59 Release Notes

### Built-in backend agent detection parity

- Expands built-in backend screen detection beyond Jcode and OpenCode to cover the same visible blocker, working, and idle patterns used by Herdr's screen-manifest agents where those signals are available from terminal text.
- Aligns Jcode and OpenCode edge cases with Herdr: Jcode background task cards no longer stay `working` after the prompt returns, Jcode braille spinners require spinner-plus-space text, and OpenCode interrupt hints now match the stricter `opencode ... esc interrupt` shape.
- Adds focused detection coverage for Amp, Antigravity, Claude, Cline, Codex, Cursor, Devin, Droid, Gemini, GitHub Copilot, Grok, Hermes, Kilo, Kimi, Kiro, Maki, OpenCode, Pi, Qoder CLI, and Jcode.

### Default folder startup hotfix

- Prevents WebUI startup from blocking before the listener binds when macOS stalls while checking the configured default folder, for example protected folders like `~/Documents`. Startup now uses a bounded readability check and falls back to `~`; explicit settings changes can still trigger the normal permission prompt.

### Zed-style Git log

- Rebuilds the desktop Git log into a Zed-inspired four-column table with graph lanes, description/ref chips, date, and author. The configured default branch is shown first and colored blue; the current branch is highlighted in red.
- Adds hover details with full hash, exact commit date/time, author, branches/tags, and title, plus local filters for description, date, and author. The graph column is intentionally not filterable so lane context stays stable.
- Keeps the log scope row, table header, and filter row sticky while scrolling so selected refs and column meaning remain visible.
- Moves selected-commit actions into one compact action strip: `Compare`, `Tag`, `Worktree…`, `Reset`, `Rebase…`, and `Clear`. `Worktree…` creates a linked worktree from the selected branch after confirming branch, base, and directory details.
- Adds a bottom `Load more changes` button. The backend returns `has_more` and `limit` by fetching one extra commit, and the UI increases history in 80-commit pages up to a safe cap. File browser `Show history` opens the Git log scoped to the file, and selecting a commit shows a `Committed files` side preview that opens commit-vs-parent diffs.

## 0.2.50 Release Notes

### Startup and default folder behavior

- Built-in backend sessions now start empty. Opening WebUI no longer creates a default workspace, shell, tab, or pane until the user explicitly opens a workspace/worktree, starts an agent, or opens a temporary terminal.
- Empty built-in snapshots render cleanly in the browser: terminal loading stops and stale tabs, panes, agents, and terminal selection are cleared.
- Workspace/worktree opening, worktree discovery, Git directory picking, file browser, and temporary terminals consistently use the configured default folder when no workspace/worktree is selected, instead of falling back to `/`.

### Git directory picker and help

- Simplifies the Git directory selector to one folder action. Choosing a folder moves the Git drawer to that folder and refreshes; branch checkout is now a separate `Switch branch` action inside that selected Git directory.
- Adds a `↩` action next to the Git Refresh button when the Git drawer is looking at a folder different from the current workspace/worktree. It returns Git to the active workspace/worktree folder, clears stale diff/file selection state, and refreshes.
- Updates the global `?` Help & Shortcuts modal and the Git shortcut help popup with the new Git folder semantics, return-to-workspace action, and default-folder startup behavior.

## 0.2.39 Release Notes

### Built-in backend and TUI foundation

- Makes the built-in backend the default for fresh WebUI settings while keeping external Herdr as an explicit compatibility mode.
- Adds the first-party `herdr-webui-tui` binary over the reusable `backend_client` layer and built-in sockets. It supports workspace/agent navigation, live terminal attach, input, paste, resize, detach, summary smoke output, and one-shot text snapshots.
- Installs both `herdr-webui` and `herdr-webui-tui` from the macOS and Linux install/update targets.
- Improves Jcode detection with Herdr `jcode-support` manifest-style screen detection, process-tree fallback, and active background-task markers so status remains `working` while tasks are still running.
- Adds TUI terminal rewrite handling for Jcode progress/status lines plus ANSI SGR rendering for foreground/background colors, bold, dim, italic, and underline.
- Adds TUI theme modes matching Jcode's `system`, `light`, and `dark` shape. `system` follows terminal background detection and falls back to dark when unsupported.
- Documents current Herdr TUI parity gaps: layout mutation, scrollback copy/search, mouse/touch, worktree dialogs, configurable keymaps, notification integrations, typed TUI event wrappers, and durable built-in session persistence.

## 0.2.28 Release Notes

### Unified search and file explorer polish

- Unifies the header search across workspaces, worktrees, files, folders, and file-content search. Search sections are enabled, ordered, and persisted through browser settings so desktop and mobile share the same behavior.
- Moves file and folder filtering out of the file explorer input and into the shared header search. Backend file/folder/content APIs do the traversal and matching work, while the frontend renders filtered trees, grouped content results, and editor jumps.
- Content search results group matches by file, lazy-load expanded matches when needed, open the complete file at the matching line, and support snippet editing with explicit save controls.
- Match previews now use Git-diff-style arrow controls for expanding context above or below and stronger highlighted match text with shared theme tokens.
- Content search styling is centralized in `src/assets/shared/content_search.css` and `src/assets/shared/colors.css`, keeping desktop and mobile CSS focused on layout instead of duplicated palette rules.
- Adds Settings-backed match-case and regex modes for backend file-content search, plus a shared editor find bar with match-case/regex search and edit-mode replace controls.

## 0.2.13 Release Notes

### Protocol 16 support

- Bumps the direct terminal attach protocol to 16 to match Herdr 0.7.3 and adds the `ServerMessage::PrefixInputSource` variant to `src/protocol.rs` so the new macOS prefix-mode ASCII input-source switch deserializes without breaking the stream. The web client ignores it because it has no host keyboard to switch.
- The terminal attach fallback now tries protocols 16, 15, and 14 in descending order. A protocol-15 Herdr server rejects a protocol-16 client with "newer than server version", and WebUI retries protocol 15, then 14, so a single WebUI build attaches to 0.7.3, 0.7.2, and 0.7.0+ servers.
- `/api/versions` reports protocol 16, min protocol 14, and max tested backend 0.7.3.

### Live layout snapshots

- Subscribes to the new `layout.updated` socket event so the desktop frontend keeps a per-tab `PaneLayoutSnapshot` cache current after pane split, resize, swap, move, zoom, and focus changes. Terminal sizing reads the cached layout first and only falls back to the per-pane `pane.layout` request when no cache exists, which avoids an extra round trip on every refresh.
- Exposes `/api/session-snapshot` proxying the backend `session.snapshot` method so the frontend can bootstrap workspaces, tabs, panes, layouts, and agents in one request.

### Legacy polling bootstrap moved to `legacy_polling.js`

- The pre-protocol-16 multi-request polling bootstrap (separate `workspace.list`, `tab.list`, `pane.list`, `agent.list`, and `pane.layout` requests plus the 5s events-socket polling snapshot) is moved to `src/assets/desktop/app_js/legacy_polling.js` with a deprecation annotation and a TODO to remove it once the official Herdr release with protocol 16 ships and `session.snapshot` + `layout.updated` are confirmed stable. The new snapshot-based bootstrap path lives in `core.js`.

### Git hunk editor compare alignment

- Uses the shared CodeMirror editor for both previous and current hunk panes so text metrics, wrapping, and syntax highlighting align.
- Keeps the previous pane read-only and moves its line numbers to the right side to match side-by-side compare expectations.
- Hides the backing textareas that store hunk values so the current pane does not show duplicated plain text below the highlighted editor.

## 0.2.11 Release Notes

### Terminal Nerd Font icons

- Uses the bundled JetBrainsMono Nerd Font stack when creating desktop browser terminals so powerline and language icons render by default.
- Migrates the old desktop monospace terminal default to the bundled Nerd Font stack while preserving custom user font-family settings.
- Refreshes the desktop terminal after the web font loads so glyph metrics and icon rendering settle without reconnecting.

## 0.2.10 Release Notes

### HTTPS by default

- Serves WebUI over HTTPS by default.
- Generates and reuses a per-user app self-signed certificate at `~/.config/herdr/tls/self-signed-cert.pem` and `self-signed-key.pem` when no certificate files are available.
- Keeps generated certificates independent from repos and worktrees, so restarts and reinstalls reuse the same local certificate until those files are deleted.
- Adds `--https off|auto|self-signed|files` plus `--tls-cert` and `--tls-key` for opting out or using external certificates such as Let’s Encrypt files.
- Persists TLS options in macOS LaunchAgent and Linux systemd install/update flows.

## 0.2.9 Release Notes

### Workspace and worktree opening

- Replaces separate workspace/worktree entry points with one `open-worktrees` action that opens the unified workspace/worktree modal.
- Prefills the modal from the current workspace or linked worktree path and immediately discovers Git worktrees and branch options when the folder is a Git repo.
- Keeps branch suggestions populated for Git repos so creating a linked worktree has base-branch options without needing a separate create modal.
- Moves the workspace creation form below worktree creation and places the workspace name field inside the workspace section for clearer flow.

### Worktree creation safety

- Renames and compacts the pull-before-create checkbox to clarify that it only attempts a fast-forward base update.
- When Git reports diverging branches or another fast-forward-only failure, WebUI now shows a confirmation modal to continue creating the worktree without pulling instead of suggesting merge or rebase commands.

### Shared refresh controls

- Extracts the refresh icon styling into an app-wide `app-refresh-icon` component and uses it in the Git drawer, file browser, and worktree modal refresh control.

## 0.2.8 Release Notes

### Terminal paste

- Restores browser paste in desktop and mobile terminals when the connected Herdr backend does not process semantic paste input events.
- Keeps the large-paste performance fix by continuing to capture browser `paste` events before native terminal paste handling, avoiding terminal renderer's synchronous `terminal.paste(text)` path.
- Sends pasted text through the existing bounded raw input queue with 16 KiB chunks and WebSocket backpressure, so large clipboards do not become one huge browser frame.
- Preserves pasted newlines while normalizing CRLF/CR to LF before forwarding to the terminal.
- Leaves server-side semantic paste message parsing in place for compatible clients, but WebUI's browser terminal path now uses the backend-compatible raw input transport.

## 0.2.7 Release Notes

### Panel and workspace close

- Closing the last panel in a workspace now closes the workspace through Herdr's `workspace.close` API instead of calling `tab.close`, which Herdr rejects for the last tab.
- WebUI reconciles the active panel after panel or workspace close events so it switches to a valid remaining pane instead of keeping stale selected panel state.
- When Herdr reports `pane.exited`, WebUI closes the pane through the backend and refreshes the active route so terminal exits do not leave dead panels selected.

### Terminal scroll and follow

- Desktop terminal scrolling now preserves browser/terminal renderer layout ownership while explicitly handling wheel input where needed.
- Scrolling up pauses follow mode, new output preserves the current viewport, and the `Tail` button jumps back to latest output and resumes follow.
- Wheel scroll speed is configurable in Settings → Terminal input. Small trackpad deltas are accumulated before sending scroll commands.
- Alternate-screen terminal apps receive wheel and PageUp/PageDown scroll events through the backend instead of local browser scrollback.
- Mobile terminal mirrors the same scrollback follow behavior and `Tail` button as desktop.

### Terminal paste

- Large terminal paste avoids terminal renderer `paste()` and sends bounded WebSocket input chunks so very large clipboards do not freeze the browser.
- Desktop and mobile paste paths share this behavior. Normal typed input, Shift+Enter, scroll, and resize keep their existing paths.

## 0.2.6 Release Notes

### Sidebar and agents

- Agents sidebar sorting is configurable in Settings → Agents and alerts. Status groups can be reordered with up/down controls and are saved in browser-local settings.
- Agent status groups use explicit colors in settings: idle green, working yellow, blocked red, done blue, and others gray.
- The Workspaces/Agents sidebar split is resizable by dragging the separator, snaps to whole percent values, and can also be set directly in Settings → Agents and alerts.

### File browser and editor

- File browser search now supports file or folder mode with `Alt+F` / `Alt+D` switching. Folder search uses breadth-first backend traversal so shallow matching folders are found before deep unrelated trees exhaust the search cap.
- File/folder searches keep parent breadcrumbs, match highlighting, scroll/focus preservation, and paginated loading. Filtered file results render the folder chain above matching files, not a flat list, so users can see each result path in context.
- File browser rename/delete updates the visible tree in place where possible instead of forcing a full list reload.
- Text file previews open immediately in the same CodeMirror-backed editor shell as edit mode, including syntax colors, line numbers, fold gutter, keyboard folding, selection, and active-line styling. The preview instance is read-only, so editing text and saving remain available only after pressing Edit. Users can toggle line numbers with Settings → File browser → File browser line numbers, and the lightweight HTML preview is only used if CodeMirror fails to load.
- CodeMirror-backed file editors expose a fold gutter and folding shortcuts for languages that provide fold ranges, including common brace/block-based modes like JavaScript, TypeScript, Rust, Go, JSON, CSS, HTML, XML, YAML, Java, SQL, Markdown, and Python.
- The editor uses dedicated `--editor-bg` and `--editor-syntax-*` theme colors so syntax highlighting stays readable independently from panel surfaces. Dark mode uses a high-contrast Catppuccin-style palette: keywords mauve, functions blue, strings green, numbers peach, types yellow, comments light slate, properties cyan, and invalid tokens red. Light mode uses matching Latte-style colors.

### File browser Git status propagation

- `src/file_browser.rs` computes Git file and directory status before sending tree/search data. It runs one `git status --porcelain=v1 --untracked-files=all` refresh per API request when status colors are enabled, normalizes paths from repo-relative to workspace-relative, and sends a status map consumed by desktop and mobile file trees.
- Directory status is propagated on the backend by walking each changed path's parent folders. The priority is `deleted` red > `modified` yellow > `added`/`untracked` green, so one deleted file keeps every parent red even if sibling folders contain modified or new files.
- Refreshing the file browser triggers a new backend tree request and recalculates the Git status map. The frontend only applies returned statuses, avoiding duplicate client-side propagation logic.

### Git UI

- Git drawer actions now include pull and push modals. Pull supports regular, rebase, fast-forward-only, no-fast-forward, and force pull options. Push supports regular, force-with-lease, and force push options.
- Commit view adds `Commit & Push`; if the push is rejected, WebUI opens the force-push modal so the user can choose a safer force-with-lease retry or explicit force push.
- Rebase now opens a branch selector and includes a `First pull selected branch before rebasing` checkbox before running the rebase.
- Conflict resolution buttons use clearer `Use HEAD`, `Use branch`, and `Mark resolved` labels. Conflict view also exposes rebase continue, skip, and abort controls.
- Git diffs can be toggled between side-by-side and unified layouts globally. Unified diffs preserve add/delete highlighting and compare mode stays selected across refreshes.
- The Git drawer refresh control moved beside the Git title as a rounded icon and spins for two seconds after pressing. Styling uses theme variables so light/dark/custom themes inherit the right colors.

### Terminal

- Desktop terminal scrolling now prefers Herdr backend scroll messages over local terminal scrollback. Wheel, touch, PageUp, and PageDown send `{type:"scroll"}` over the terminal WebSocket first, then fall back to local `term.scrollLines()` only when the backend path is unavailable.
- The desktop terminal shell keeps browser scrolling disabled with `.terminal-shell { overflow: hidden; }` and leaves terminal renderer internals to the vendor stylesheet. `fitTerminalSurface()` resets stale shell scroll offsets during reconnect/resize so tab switches attach at the live bottom instead of a browser-scrolled offset.
- The Tail button appears after the user scrolls up. Pressing it sends a backend tail burst, hides the button, focuses the terminal, and resumes the latest output view without any write-time viewport preservation.
- Settings → Terminal → Scroll speed controls desktop wheel sensitivity. Trackpad pixel deltas are accumulated to row height before scroll messages are sent, which avoids one backend scroll for every tiny trackpad event.
- Terminal scroll handling now lives with the active terminal renderer adapter and fit helpers. New boot scripts no longer load the old standalone scroll helper, while the route remains as a compatibility shim for cached older boot scripts.

## 0.2.5 Release Notes

### Compatibility

- Marks Herdr 0.7.2 as the maximum tested backend so current protocol 15 installs report as compatible.

## 0.2.4 Release Notes

### Compatibility

- WebUI now prefers Herdr direct attach protocol 15 and automatically retries protocol 14 when a compatible older Herdr server rejects the initial protocol 15 handshake.
- `/api/versions` reports the current WebUI protocol and the minimum fallback protocol so clients can display the supported range.

## 0.2.3 Release Notes

### Help & Shortcuts

- Functionality map is separated from Keyboard shortcuts.
- More detailed rows for Sidebar, Header, Panels, Terminal, Files, Git, Worktrees, Search, and Settings.
- Added CSS layout for the expanded help section.

## 0.2.2 Release Notes

### Help & Shortcuts

- Renamed the `?` modal to Help & Shortcuts.
- Sidebar/Header/Panels/Terminal/Files/Git/Worktrees/Search/Settings rows now give concise function map entries.
- Lists button/action flows for creating workspaces and panels, opening Files/Git, worktree actions, terminal scroll/follow, search palette, and settings.

## 0.2.1 Release Notes

### Terminal

- Restored native terminal wheel scrolling by removing the custom terminal shell wheel handler.
- Enabled terminal renderer viewport scrolling so terminal scrollback uses terminal renderer's own viewport behavior.
- Switched terminal shells to dynamic sizing with no inline shell height or width.
- Removed the custom terminal context menu so browser/terminal renderer defaults handle context actions.
- Deduplicated terminal CSS and JavaScript into shared modular helpers for desktop and mobile.

## 0.2.0 Release Notes

### File browser

- Unified file tree navigation helpers (`parentPath`, `parentDirectory`, `upEntry`, `searchTreeEntries`) shared across desktop file browser, mobile file browser, and directory picker via `window.HerdrFileTree`.
- The `...` go-up entry is always visible when a parent directory exists, on desktop, mobile, and the directory picker. No longer gated behind a setting.
- The directory picker includes debounced search and the same go-up behavior as the file browser, with home-to-root transition from `~` to `/`.
- File browser Refresh button replaced with a rounded icon button that spins while loading.
- File browser Close button removed; file browser is toggled via the tabbed selector.
- File browser title row right-justifies actions; path subtitle wraps below on its own line.

### Git status colors in file browser

- File browser entries are colored by Git status when the current directory is inside a Git repository.
- Yellow for modified files, green for new and untracked files, red for deleted files, orange for conflicts.
- Directories containing any changed files are marked blue, with propagation up to all parent directories.
- Colors are theme-aware: dark themes use pastel colors, light themes use saturated colors with appropriate contrast.
- Toggle in Settings under `File browser` → `File browser git status colors` (enabled by default).
- Git status paths are adjusted server-side so they match the browsed subdirectory, not the repo root.

### Git UI improvements

- `src/git_ui.rs` (2981 lines) split into `src/git_ui/` module: `mod.rs`, `cleanup.rs`, `diff.rs`, `branch.rs`, `stash.rs`, `conflict.rs`, `file.rs`, `log.rs`.
- Worktree dedup in cleanup: linked worktrees resolve to their base repository and no longer appear as separate entries.
- Worktree prune endpoint (`POST /api/git-ui/worktree-prune`) with dry-run and expiry options, capturing pruned paths from Git verbose output.
- Git status reports `ahead` and `behind` counts relative to upstream using porcelain v2 branch tracking.
- Status and conflict endpoints collect non-fatal Git warnings instead of silently dropping errors.
- Git log returns structured commit data (`hash`, `author`, `date`, `message`) alongside graph lines, with null-byte separators handled server-side.
- All 28 Git UI handlers wrapped in `spawn_blocking`.
- Auth checks unified via `check_auth!` macro.
- Unified (GitHub-style) Git diff layout option in Settings → Git UI → Git diff layout. Side-by-side remains default. Unified view shows compact old/new line numbers, `+`/`-` signs, and inline content in a single column. Staged hunk restore now supported (`reverse + cached`).

### Terminal

- Bundles `JetBrainsMonoNerdFontMono-Regular.ttf` for terminal icons and shared monospace UI rendering.
- Font loaded via `@font-face` and served from `/assets/fonts/`.
- Desktop and mobile terminal refresh font family after Nerd Font loads.
- Fixed wheel scroll in normal buffer mode: wheel events now call `term.scrollLines()` with the same scroll batching as alternate screen mode.
- Fixed terminal viewport overflow from `visible` to `hidden` to prevent unwanted vertical scrollbar.

### Focus preservation

- Tab and panel rename inputs no longer lose focus when terminal output triggers a re-render. The workspace sidebar `innerHTML` update is now guarded when any rename input is active (`editingTab` or `editingWorkspace`).

### Settings

- New `File browser` settings section with tree indentation, parent folders toggle, and Git status colors toggle.
- `fileBrowserGitStatus` stored in browser `localStorage`, defaults to enabled.
- `fileBrowserLineNumbers` stored in browser `localStorage`, defaults to enabled, and applies to desktop and mobile file previews.

## Release Policy

WebUI releases use SemVer `v*.*.*` tags and GitHub Release notes. Root Herdr releases are not produced by this repository.
