use std::fmt;
use std::io::{self, BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use interprocess::local_socket::traits::Stream as _;
use interprocess::TryClone as _;
use serde_json::{json, Value};

use crate::local_socket::{connect_local_stream, LocalStream};

use crate::protocol::{read_message, write_message, ClientMessage, ServerMessage, TerminalFrame};

/// Upper bound for one control-socket request. The TUI calls these from its
/// render loop; without a bound a hung backend (accepts connect, never
/// responds) freezes the whole UI forever.
#[cfg(not(test))]
const DEFAULT_REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
#[cfg(test)]
const DEFAULT_REQUEST_TIMEOUT: Duration = Duration::from_millis(500);

/// Client-side API intended for a future first-party TUI or smoke CLI.
///
/// It speaks the same local sockets that the browser adapter uses today:
/// a newline-delimited JSON control socket and a length-prefixed bincode
/// terminal socket. This is not full Herdr parity yet; it is the stable-ish
/// MVP layer for listing state, reading pane tails, and attaching ANSI
/// terminal streams without depending on Axum, WebSocket, DOM, or browser terminal renderer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BackendClient {
    api_socket: PathBuf,
    terminal_socket: PathBuf,
}

#[derive(Debug)]
pub enum BackendClientError {
    Io(io::Error),
    Json(serde_json::Error),
    Backend(String),
    Protocol(String),
    UnexpectedResponse(String),
}

impl fmt::Display for BackendClientError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(err) => write!(f, "I/O error: {err}"),
            Self::Json(err) => write!(f, "JSON error: {err}"),
            Self::Backend(message) => write!(f, "backend error: {message}"),
            Self::Protocol(message) => write!(f, "terminal protocol error: {message}"),
            Self::UnexpectedResponse(message) => write!(f, "unexpected response: {message}"),
        }
    }
}

impl std::error::Error for BackendClientError {}

impl From<io::Error> for BackendClientError {
    fn from(err: io::Error) -> Self {
        Self::Io(err)
    }
}

impl From<serde_json::Error> for BackendClientError {
    fn from(err: serde_json::Error) -> Self {
        Self::Json(err)
    }
}

impl BackendClient {
    pub fn new(api_socket: impl Into<PathBuf>, terminal_socket: impl Into<PathBuf>) -> Self {
        Self {
            api_socket: api_socket.into(),
            terminal_socket: terminal_socket.into(),
        }
    }

    /// Discover the built-in backend sockets for a session using the same path
    /// convention as the WebUI runtime. A future TUI can use this for the common
    /// case, or pass explicit paths with `new` when embedded/remote launchers
    /// provide sockets out of band.
    ///
    /// FOOTGUN for tests: with no arguments this resolves the user's REAL
    /// live backend (`~/.config/herdr-webui/builtin/default/herdr.sock`).
    /// Unit tests must never wire this into an app that can dispatch mutating
    /// requests (`tab.create`, `tab.close`, `workspace.close`, ...): on a dev
    /// machine the live session is real, and every test run mutates the user's
    /// panels. Tests either use a fake listener socket (`fake_backend_socket`)
    /// or a nonexistent socket path so calls stay on their error paths.
    pub fn builtin_session(session: Option<&str>) -> Self {
        let (api_socket, terminal_socket) = builtin_socket_paths(session);
        Self::new(api_socket, terminal_socket)
    }

    pub fn api_socket(&self) -> &Path {
        &self.api_socket
    }

    /// Session name for built-in (`.../builtin/<name>/`) and external
    /// (`.../sessions/<name>/`) socket paths, "default" otherwise. The
    /// TUI session manager uses this to mark the active row.
    pub fn session_name(&self) -> String {
        let Some(dir) = self.api_socket.ancestors().nth(1) else {
            return "default".to_string();
        };
        let is_session_dir = dir
            .parent()
            .is_some_and(|parent| parent.ends_with("builtin") || parent.ends_with("sessions"));
        if is_session_dir {
            Self::session_dir_name(dir)
        } else {
            "default".to_string()
        }
    }

    /// Coverage is off because a directory reached through ancestors() of
    /// a file path always has a file_name; the fallback only guards
    /// against a future path-shape change that never occurs.
    #[cfg_attr(coverage, coverage(off))]
    fn session_dir_name(dir: &Path) -> String {
        dir.file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_else(|| "default".to_string())
    }

    pub fn terminal_socket(&self) -> &Path {
        &self.terminal_socket
    }

    pub fn request_raw(&self, request: Value) -> Result<Value, BackendClientError> {
        let mut stream = connect_local_stream(&self.api_socket)?;
        // A hung backend that accepts the socket but never responds would
        // otherwise block the caller forever (the TUI render loop freezes on
        // its refresh tick). Bound every control request with a read timeout.
        // The timeout setsockopt calls carry a constant valid value on a live
        // fd, so their error arms are dropped; a failed write surfaces right
        // after as the read error below.
        let _ = stream.set_recv_timeout(Some(DEFAULT_REQUEST_TIMEOUT));
        let _ = stream.set_send_timeout(Some(DEFAULT_REQUEST_TIMEOUT));
        // E6: every envelope must declare a scope; this crate is the
        // owning user on the 0600 socket, so a builder that omitted the
        // field is completed with admin here, one seam for all callers.
        let mut request = request;
        if let Some(object) = request.as_object_mut() {
            object
                .entry("scope".to_string())
                .or_insert_with(|| Value::String("admin".to_string()));
        }
        // The request is always a plain json! Value built by this crate,
        // so serde_json serialization cannot fail; a failed write
        // surfaces right after as the read error below.
        let mut line_out = serde_json::to_string(&request)
            .expect("serializing a plain json request is infallible");
        line_out.push('\n');
        let _ = stream.write_all(line_out.as_bytes());
        let _ = stream.flush();
        let mut reader = BufReader::new(stream);
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 {
            return Err(BackendClientError::UnexpectedResponse(
                "backend closed the control socket without a response".to_string(),
            ));
        }
        Ok(serde_json::from_str(&line)?)
    }

    pub fn request(&self, method: &str, params: Value) -> Result<Value, BackendClientError> {
        // E6: the server demands a scope per call; the bundled TUI is the
        // owning user on a 0600 socket, so it always declares admin.
        let response = self.request_raw(json!({
            "id": format!("tui:{method}"),
            "method": method,
            "params": params,
            "scope": "admin",
        }))?;
        if let Some(error) = response.get("error") {
            let message = error
                .get("message")
                .and_then(Value::as_str)
                .or_else(|| error.as_str())
                .unwrap_or("backend returned an error")
                .to_string();
            return Err(BackendClientError::Backend(message));
        }
        response.get("result").cloned().ok_or_else(|| {
            BackendClientError::UnexpectedResponse(format!(
                "missing result in backend response: {response}"
            ))
        })
    }

    pub fn ping(&self) -> Result<Value, BackendClientError> {
        self.request("ping", json!({}))
    }

    pub fn snapshot(&self) -> Result<Value, BackendClientError> {
        self.request("session.snapshot", json!({}))
    }

    pub fn list_workspaces(&self) -> Result<Value, BackendClientError> {
        self.request("workspace.list", json!({}))
    }

    pub fn create_workspace(
        &self,
        cwd: Option<&str>,
        label: Option<&str>,
    ) -> Result<Value, BackendClientError> {
        self.request(
            "workspace.create",
            json!({ "cwd": cwd, "label": label, "focus": false, "env": {} }),
        )
    }

    pub fn list_tabs(&self, workspace_id: Option<&str>) -> Result<Value, BackendClientError> {
        self.request("tab.list", json!({ "workspace_id": workspace_id }))
    }

    pub fn create_tab(
        &self,
        workspace_id: Option<&str>,
        label: Option<&str>,
    ) -> Result<Value, BackendClientError> {
        self.request(
            "tab.create",
            json!({ "workspace_id": workspace_id, "label": label }),
        )
    }

    /// Promote a temporary terminal tab into a real workspace rooted at
    /// the shell's live cwd (built-in `tab.promote`). The process keeps
    /// running; only the registry re-parents.
    pub fn promote_tab(&self, tab_id: &str) -> Result<Value, BackendClientError> {
        self.request("tab.promote", json!({ "tab_id": tab_id }))
    }

    pub fn list_panes(&self, workspace_id: Option<&str>) -> Result<Value, BackendClientError> {
        self.request("pane.list", json!({ "workspace_id": workspace_id }))
    }

    pub fn read_pane(&self, pane_id: &str) -> Result<Value, BackendClientError> {
        self.request("pane.read", json!({ "pane_id": pane_id }))
    }

    /// Screen-shaped pane.read for live previews. The built-in backend
    /// ANSI-strips raw scrollback (external herdr serves grid-row text from
    /// its own VT), so a fullscreen TUI pane (jcode, claude) reads as glued
    /// draw fragments; built-in sessions ask for `format=screen` and get
    /// VT-emulated tail text instead. External sessions keep the plain
    /// read: their text is already the composed screen, and sending an
    /// unknown param would either error or double the request on fallback.
    pub fn read_pane_screen(&self, pane_id: &str) -> Result<Value, BackendClientError> {
        if self.connects_to_builtin() {
            self.request(
                "pane.read",
                json!({ "pane_id": pane_id, "format": "screen" }),
            )
        } else {
            self.read_pane(pane_id)
        }
    }

    /// True when the sockets follow the built-in path convention
    /// (`<settings>/builtin/<session>/` or the hashed
    /// `herdr-webui-builtin-<hash>` fallback), so `pane.read` params beyond
    /// the external protocol are safe to send.
    pub fn connects_to_builtin(&self) -> bool {
        let Some(dir) = self.api_socket.parent() else {
            return false;
        };
        dir.parent()
            .is_some_and(|parent| parent.ends_with("builtin"))
            || dir
                .file_name()
                .is_some_and(|name| name.to_string_lossy().starts_with("herdr-webui-builtin-"))
    }

    pub fn list_agents(&self) -> Result<Value, BackendClientError> {
        self.request("agent.list", json!({}))
    }

    pub fn start_agent(
        &self,
        name: &str,
        argv: &[String],
        cwd: Option<&str>,
    ) -> Result<Value, BackendClientError> {
        self.request(
            "agent.start",
            json!({ "name": name, "argv": argv, "cwd": cwd }),
        )
    }

    pub fn list_worktrees(&self, cwd: Option<&str>) -> Result<Value, BackendClientError> {
        self.request("worktree.list", json!({ "cwd": cwd }))
    }

    pub fn open_worktree(
        &self,
        path: &str,
        branch: Option<&str>,
        label: Option<&str>,
    ) -> Result<Value, BackendClientError> {
        self.request(
            "worktree.open",
            json!({ "path": path, "branch": branch, "label": label }),
        )
    }

    pub fn create_worktree(
        &self,
        cwd: &str,
        branch: &str,
        path: &str,
        label: Option<&str>,
    ) -> Result<Value, BackendClientError> {
        self.create_worktree_from_base(cwd, branch, "HEAD", path, label)
    }

    pub fn create_worktree_from_base(
        &self,
        cwd: &str,
        branch: &str,
        base: &str,
        path: &str,
        label: Option<&str>,
    ) -> Result<Value, BackendClientError> {
        self.create_worktree_from_base_with_pull(cwd, branch, base, path, label, false)
    }

    /// Webui pull-base checkbox parity: `pull_base` fast-forwards the
    /// base ref on the backend before the worktree is created.
    pub fn create_worktree_from_base_with_pull(
        &self,
        cwd: &str,
        branch: &str,
        base: &str,
        path: &str,
        label: Option<&str>,
        pull_base: bool,
    ) -> Result<Value, BackendClientError> {
        self.request(
            "worktree.create",
            json!({ "cwd": cwd, "branch": branch, "base": base, "path": path, "label": label, "pull_base": pull_base }),
        )
    }

    pub fn attach_terminal(
        &self,
        terminal_id: &str,
        cols: u16,
        rows: u16,
    ) -> Result<TerminalClient, BackendClientError> {
        let mut stream = connect_local_stream(&self.terminal_socket)?;
        let cols = cols.max(1);
        let rows = rows.max(1);
        // A failed hello write surfaces on the read below (EPIPE or
        // EOF), so the write error arm is not propagated separately.
        let _ = write_protocol(
            &mut stream,
            &ClientMessage::TerminalHello {
                version: BUILTIN_TUI_PROTOCOL_VERSION,
                cols,
                rows,
                cell_width_px: 0,
                cell_height_px: 0,
                pixel_mouse: false,
            },
        );
        match read_protocol::<ServerMessage>(&mut stream)? {
            ServerMessage::Welcome {
                error: Some(error), ..
            } => {
                return Err(BackendClientError::Protocol(error));
            }
            ServerMessage::Welcome { .. } => {}
            other => {
                return Err(BackendClientError::UnexpectedResponse(format!(
                    "expected terminal Welcome, got {other:?}"
                )));
            }
        }
        write_protocol(
            &mut stream,
            &ClientMessage::AttachTerminal {
                terminal_id: terminal_id.to_string(),
                takeover: false,
            },
        )?;
        Ok(TerminalClient { stream, cols, rows })
    }
}

pub(crate) use crate::protocol::PROTOCOL_VERSION as BUILTIN_TUI_PROTOCOL_VERSION;
pub const MAX_TUI_TERMINAL_FRAME_SIZE: usize = 32 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TerminalOutput {
    pub seq: u64,
    pub width: u16,
    pub height: u16,
    pub full: bool,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TerminalEvent {
    Output(TerminalOutput),
    Graphics(Vec<u8>),
    WindowTitle(Option<String>),
    Clipboard(String),
    Notify {
        message: String,
        body: Option<String>,
    },
    MouseCapture {
        enabled: bool,
    },
    /// Pane-originated terminal bell. Added in protocol 20.
    TerminalBell {
        count: u16,
    },
    ServerShutdown {
        reason: Option<String>,
    },
    Ignored,
}

pub struct TerminalClient {
    stream: LocalStream,
    cols: u16,
    rows: u16,
}

pub struct TerminalWriter {
    stream: LocalStream,
    cols: u16,
    rows: u16,
}

impl TerminalClient {
    pub fn size(&self) -> (u16, u16) {
        (self.cols, self.rows)
    }

    /// Coverage is off because try_clone of a live fd fails only at
    /// the process fd limit, which no test can force without breaking
    /// the parallel suite; the two callers propagate every other path.
    #[cfg_attr(coverage, coverage(off))]
    pub fn writer(&self) -> Result<TerminalWriter, BackendClientError> {
        Ok(TerminalWriter {
            stream: self.stream.try_clone()?,
            cols: self.cols,
            rows: self.rows,
        })
    }

    pub fn read_event(&mut self) -> Result<TerminalEvent, BackendClientError> {
        match read_protocol::<ServerMessage>(&mut self.stream)? {
            ServerMessage::Terminal(frame) => Ok(TerminalEvent::Output(frame.into())),
            ServerMessage::Graphics { bytes } => Ok(TerminalEvent::Graphics(bytes)),
            ServerMessage::WindowTitle { title } => Ok(TerminalEvent::WindowTitle(title)),
            ServerMessage::Clipboard { data } => Ok(TerminalEvent::Clipboard(data)),
            ServerMessage::Notify { message, body, .. } => {
                Ok(TerminalEvent::Notify { message, body })
            }
            ServerMessage::MouseCapture { enabled, .. } => {
                Ok(TerminalEvent::MouseCapture { enabled })
            }
            ServerMessage::TerminalBell { count } => Ok(TerminalEvent::TerminalBell { count }),
            ServerMessage::ServerShutdown { reason } => {
                Ok(TerminalEvent::ServerShutdown { reason })
            }
            _ => Ok(TerminalEvent::Ignored),
        }
    }

    pub fn read_output(&mut self) -> Result<TerminalOutput, BackendClientError> {
        loop {
            if let TerminalEvent::Output(output) = self.read_event()? {
                return Ok(output);
            }
        }
    }

    pub fn send_input(&mut self, data: &[u8]) -> Result<(), BackendClientError> {
        write_protocol(
            &mut self.stream,
            &ClientMessage::Input {
                data: data.to_vec(),
            },
        )
    }

    pub fn paste_text(&mut self, text: &str) -> Result<(), BackendClientError> {
        write_protocol(
            &mut self.stream,
            &ClientMessage::Input {
                data: format!("\x1b[200~{}\x1b[201~", text).into_bytes(),
            },
        )
    }

    pub fn resize(&mut self, cols: u16, rows: u16) -> Result<(), BackendClientError> {
        self.cols = cols.max(1);
        self.rows = rows.max(1);
        write_protocol(
            &mut self.stream,
            &ClientMessage::Resize {
                cols: self.cols,
                rows: self.rows,
                cell_width_px: 0,
                cell_height_px: 0,
                pixel_mouse: false,
            },
        )
    }

    pub fn detach(&mut self) -> Result<(), BackendClientError> {
        write_protocol(&mut self.stream, &ClientMessage::Detach)
    }
}

impl TerminalWriter {
    pub fn size(&self) -> (u16, u16) {
        (self.cols, self.rows)
    }

    pub fn send_input(&mut self, data: &[u8]) -> Result<(), BackendClientError> {
        write_protocol(
            &mut self.stream,
            &ClientMessage::Input {
                data: data.to_vec(),
            },
        )
    }

    pub fn paste_text(&mut self, text: &str) -> Result<(), BackendClientError> {
        write_protocol(
            &mut self.stream,
            &ClientMessage::Input {
                data: format!("\x1b[200~{}\x1b[201~", text).into_bytes(),
            },
        )
    }

    pub fn resize(&mut self, cols: u16, rows: u16) -> Result<(), BackendClientError> {
        self.cols = cols.max(1);
        self.rows = rows.max(1);
        write_protocol(
            &mut self.stream,
            &ClientMessage::Resize {
                cols: self.cols,
                rows: self.rows,
                cell_width_px: 0,
                cell_height_px: 0,
                pixel_mouse: false,
            },
        )
    }

    pub fn detach(&mut self) -> Result<(), BackendClientError> {
        write_protocol(&mut self.stream, &ClientMessage::Detach)
    }
}

impl From<TerminalFrame> for TerminalOutput {
    fn from(frame: TerminalFrame) -> Self {
        Self {
            seq: frame.seq,
            width: frame.width,
            height: frame.height,
            full: frame.full,
            bytes: frame.bytes,
        }
    }
}

fn write_protocol<M: serde::Serialize>(
    stream: &mut LocalStream,
    message: &M,
) -> Result<(), BackendClientError> {
    write_message(stream, message).map_err(BackendClientError::Protocol)
}

fn read_protocol<M: for<'de> serde::Deserialize<'de>>(
    stream: &mut LocalStream,
) -> Result<M, BackendClientError> {
    read_message(stream, MAX_TUI_TERMINAL_FRAME_SIZE).map_err(BackendClientError::Protocol)
}

fn builtin_socket_paths(session: Option<&str>) -> (PathBuf, PathBuf) {
    // Shared derivation lives in socket_paths so the server and this
    // client stay byte-identical; only the settings dir differs (this
    // side resolves the runtime settings path with its test isolation).
    crate::socket_paths::builtin_socket_paths_in(&runtime_settings_parent(), session)
}

/// Coverage is off because the settings path is always built by joining
/// a filename onto a directory, so parent() never returns None; the
/// fallback and unwrap_or_else closure only guard against a future
/// path-shape change.
#[cfg_attr(coverage, coverage(off))]
fn runtime_settings_parent() -> PathBuf {
    crate::socket_paths::settings_dir_fallback(&runtime_settings_path())
}

fn runtime_settings_path() -> PathBuf {
    if let Ok(dir) = std::env::var("XDG_CONFIG_HOME") {
        return PathBuf::from(dir).join("herdr-webui/webui-settings.json");
    }
    #[cfg(test)]
    {
        // Tests must never resolve the operator's real settings path: a
        // test that constructs a builtin-session client would land on the
        // LIVE backend socket (~/.config/herdr-webui/builtin/*/herdr.sock)
        // and issue real API calls against the running server - minting
        // real sessions and mutating real workspace state. Tests that
        // deliberately target a real-shaped path set XDG_CONFIG_HOME
        // themselves (see runtime_settings_path_uses_xdg_home...), so an
        // unset XDG in a test means "give me a nonexistent socket".
        std::env::temp_dir().join("herdr-webui-test-no-backend")
    }
    #[cfg(not(test))]
    {
        std::env::var("HOME")
            .map(|home| PathBuf::from(home).join(".config/herdr-webui/webui-settings.json"))
            .unwrap_or_else(|_| std::env::temp_dir().join("herdr-webui/webui-settings.json"))
    }
}

// Socket-path helpers live in crate::socket_paths (shared with the
// server binary so client and server derive identical paths).

/// Unique scratch path for test fakes (local-socket listeners, temp
/// files). Process id plus a global atomic counter: unlike a clock
/// timestamp this cannot collide between two test threads that mint
/// paths within the same nanosecond (macOS clocks resolve to ~1us, and
/// a collision with `try_overwrite` steals the other listener).
pub fn unique_test_path(prefix: &str) -> PathBuf {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
    std::env::temp_dir().join(format!("{prefix}-{}-{seq}.sock", std::process::id(),))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::RenderEncoding;
    use crate::socket_paths::{
        safe_socket_component, short_builtin_socket_dir, short_socket_hash, socket_path_pair_fits,
    };
    use std::fs;
    use std::sync::{mpsc, Mutex};
    use std::thread;

    use interprocess::local_socket::traits::Listener;
    use interprocess::local_socket::Listener as LocalListener;
    use serde_json::json;

    #[test]
    fn error_display_and_from_impls_are_descriptive() {
        let io_error = BackendClientError::from(io::Error::other("disk gone"));
        assert_eq!(io_error.to_string(), "I/O error: disk gone");

        let json_error = BackendClientError::from(serde_json::from_str::<Value>("{").unwrap_err());
        assert!(json_error.to_string().starts_with("JSON error:"));

        assert_eq!(
            BackendClientError::Protocol("bad frame".to_string()).to_string(),
            "terminal protocol error: bad frame"
        );
        assert_eq!(
            BackendClientError::UnexpectedResponse("wrong frame".to_string()).to_string(),
            "unexpected response: wrong frame"
        );
    }

    #[test]
    fn builtin_session_uses_webui_socket_convention() {
        let _guard = env_lock().lock().unwrap();
        let base = PathBuf::from("/tmp").join(unique_name("tui-client-config"));
        std::env::set_var("XDG_CONFIG_HOME", &base);

        let client = BackendClient::builtin_session(Some("work/session"));

        assert!(client
            .api_socket()
            .ends_with("herdr-webui/builtin/work_session/herdr.sock"));
        assert!(client
            .terminal_socket()
            .ends_with("herdr-webui/builtin/work_session/herdr-client.sock"));
        let _ = fs::remove_dir_all(base);
        std::env::remove_var("XDG_CONFIG_HOME");
    }

    #[test]
    fn request_unwraps_json_rpc_result_for_tui_clients() {
        let socket = temp_socket("tui-api");
        let listener = bind_local_listener(&socket).unwrap();
        let handle = thread::spawn(move || {
            let mut stream = listener.accept().unwrap();
            let mut line = String::new();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            reader.read_line(&mut line).unwrap();
            let request: Value = serde_json::from_str(&line).unwrap();
            assert_eq!(request["method"], "session.snapshot");
            stream
                .write_all(
                    json!({ "id": request["id"], "result": { "type": "session_snapshot", "snapshot": { "workspaces": [] } } })
                        .to_string()
                        .as_bytes(),
                )
                .unwrap();
            stream.write_all(b"\n").unwrap();
            stream.flush().unwrap();
        });

        let client = BackendClient::new(&socket, temp_socket("unused-terminal"));
        let result = client.snapshot().unwrap();

        assert_eq!(result["type"], "session_snapshot");
        handle.join().unwrap();
        let _ = fs::remove_file(socket);
    }

    #[test]
    fn request_raw_reports_closed_control_socket() {
        let socket = temp_socket("tui-api-closed");
        let listener = bind_local_listener(&socket).unwrap();
        let handle = thread::spawn(move || {
            let stream = listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            assert!(line.contains("session.snapshot"));
            drop(stream);
        });

        let client = BackendClient::new(&socket, temp_socket("unused-terminal"));
        let err = client
            .request_raw(json!({ "id": "x", "method": "session.snapshot", "params": {} }))
            .unwrap_err()
            .to_string();

        assert!(err.contains("closed the control socket without a response"));
        handle.join().unwrap();
        let _ = fs::remove_file(socket);
    }

    #[test]
    fn request_reports_backend_errors_and_missing_results() {
        let socket = temp_socket("tui-api-error");
        let listener = bind_local_listener(&socket).unwrap();
        let handle = thread::spawn(move || {
            for response in [
                json!({ "id": "tui:ping", "error": { "message": "boom" } }),
                json!({ "id": "tui:ping" }),
            ] {
                let mut stream = listener.accept().unwrap();
                let mut line = String::new();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                reader.read_line(&mut line).unwrap();
                stream.write_all(response.to_string().as_bytes()).unwrap();
                stream.write_all(b"\n").unwrap();
                stream.flush().unwrap();
            }
        });

        let client = BackendClient::new(&socket, temp_socket("unused-terminal"));
        let backend_error = client.ping().unwrap_err().to_string();
        assert!(backend_error.contains("backend error: boom"));
        let missing_result = client.ping().unwrap_err().to_string();
        assert!(missing_result.contains("missing result in backend response"));

        handle.join().unwrap();
        let _ = fs::remove_file(socket);
    }

    #[test]
    fn api_helpers_send_expected_methods_and_params() {
        let socket = temp_socket("tui-api-methods");
        let listener = bind_local_listener(&socket).unwrap();
        let expected = vec![
            ("ping", json!({})),
            ("workspace.list", json!({})),
            (
                "workspace.create",
                json!({ "cwd": "/repo", "label": "Repo", "focus": false, "env": {} }),
            ),
            ("tab.list", json!({ "workspace_id": "ws_1" })),
            (
                "tab.create",
                json!({ "workspace_id": "ws_1", "label": "Build" }),
            ),
            ("pane.list", json!({ "workspace_id": "ws_1" })),
            ("pane.read", json!({ "pane_id": "pane_1" })),
            ("agent.list", json!({})),
            (
                "agent.start",
                json!({ "name": "jcode", "argv": ["jcode", "--help"], "cwd": "/repo" }),
            ),
            ("worktree.list", json!({ "cwd": "/repo" })),
            (
                "worktree.open",
                json!({ "path": "/repo", "branch": "main", "label": "Main" }),
            ),
            (
                "worktree.create",
                json!({ "cwd": "/repo", "branch": "feature", "base": "HEAD", "path": "/wt/feature", "label": "Feature", "pull_base": false }),
            ),
        ];
        let expected_for_thread = expected.clone();
        let handle = thread::spawn(move || {
            for (method, params) in expected_for_thread {
                let mut stream = listener.accept().unwrap();
                let mut line = String::new();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                reader.read_line(&mut line).unwrap();
                let request: Value = serde_json::from_str(&line).unwrap();
                assert_eq!(request["method"], method);
                assert_eq!(request["params"], params);
                stream
                    .write_all(
                        json!({ "id": request["id"], "result": { "type": "ok", "method": method } })
                            .to_string()
                            .as_bytes(),
                    )
                    .unwrap();
                stream.write_all(b"\n").unwrap();
                stream.flush().unwrap();
            }
        });

        let client = BackendClient::new(&socket, temp_socket("unused-terminal"));
        assert_eq!(client.ping().unwrap()["method"], "ping");
        assert_eq!(
            client.list_workspaces().unwrap()["method"],
            "workspace.list"
        );
        assert_eq!(
            client
                .create_workspace(Some("/repo"), Some("Repo"))
                .unwrap()["method"],
            "workspace.create"
        );
        assert_eq!(
            client.list_tabs(Some("ws_1")).unwrap()["method"],
            "tab.list"
        );
        assert_eq!(
            client.create_tab(Some("ws_1"), Some("Build")).unwrap()["method"],
            "tab.create"
        );
        assert_eq!(
            client.list_panes(Some("ws_1")).unwrap()["method"],
            "pane.list"
        );
        assert_eq!(client.read_pane("pane_1").unwrap()["method"], "pane.read");
        assert_eq!(client.list_agents().unwrap()["method"], "agent.list");
        assert_eq!(
            client
                .start_agent(
                    "jcode",
                    &["jcode".to_string(), "--help".to_string()],
                    Some("/repo")
                )
                .unwrap()["method"],
            "agent.start"
        );
        assert_eq!(
            client.list_worktrees(Some("/repo")).unwrap()["method"],
            "worktree.list"
        );
        assert_eq!(
            client
                .open_worktree("/repo", Some("main"), Some("Main"))
                .unwrap()["method"],
            "worktree.open"
        );
        assert_eq!(
            client
                .create_worktree("/repo", "feature", "/wt/feature", Some("Feature"))
                .unwrap()["method"],
            "worktree.create"
        );

        handle.join().unwrap();
        let _ = fs::remove_file(socket);
    }

    #[test]
    fn read_pane_screen_gates_on_builtin_socket_shape() {
        // /tmp base keeps the nested path under the 104-byte sun_path limit
        // (macOS); a temp_dir() base plus builtin/default/ can overflow.
        let base = PathBuf::from("/tmp").join(unique_name("tui-read-pane-screen"));
        let builtin_socket = base.join("builtin/default/herdr.sock");
        let external_socket = base.join("sessions/work/herdr.sock");
        fs::create_dir_all(builtin_socket.parent().unwrap()).unwrap();
        fs::create_dir_all(external_socket.parent().unwrap()).unwrap();
        let builtin_listener = bind_local_listener(&builtin_socket).unwrap();
        let external_listener = bind_local_listener(&external_socket).unwrap();

        let builtin_probe = thread::spawn(move || {
            let mut stream = builtin_listener.accept().unwrap();
            let mut line = String::new();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            reader.read_line(&mut line).unwrap();
            let request: Value = serde_json::from_str(&line).unwrap();
            // Built-in path shape: the screen read must carry format=screen.
            assert_eq!(request["method"], "pane.read");
            assert_eq!(
                request["params"],
                json!({ "pane_id": "pane_1", "format": "screen" })
            );
            stream
                .write_all(
                    json!({ "id": request["id"], "result": { "read": { "text": "screen rows", "format": "screen" } } })
                        .to_string()
                        .as_bytes(),
                )
                .unwrap();
            stream.write_all(b"\n").unwrap();
            stream.flush().unwrap();
        });
        let external_probe = thread::spawn(move || {
            let mut stream = external_listener.accept().unwrap();
            let mut line = String::new();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            reader.read_line(&mut line).unwrap();
            let request: Value = serde_json::from_str(&line).unwrap();
            // External path shape: plain pane.read, no builtin-only params.
            assert_eq!(request["method"], "pane.read");
            assert_eq!(request["params"], json!({ "pane_id": "pane_1" }));
            stream
                .write_all(
                    json!({ "id": request["id"], "result": { "read": { "text": "grid rows" } } })
                        .to_string()
                        .as_bytes(),
                )
                .unwrap();
            stream.write_all(b"\n").unwrap();
            stream.flush().unwrap();
        });

        let builtin = BackendClient::new(&builtin_socket, builtin_socket.clone());
        assert!(builtin.connects_to_builtin());
        let screen = builtin.read_pane_screen("pane_1").unwrap();
        assert_eq!(screen["read"]["text"], "screen rows");

        let external = BackendClient::new(&external_socket, external_socket.clone());
        assert!(!external.connects_to_builtin());
        let grid = external.read_pane_screen("pane_1").unwrap();
        assert_eq!(grid["read"]["text"], "grid rows");

        // Hashed fallback convention and the degenerate shapes: the
        // over-limit fallback puts the socket directly inside
        // `/tmp/herdr-webui-builtin-<hash>/` (socket_paths.rs), and that
        // parent directory name still marks it built-in, while a bare
        // filename (no parent) and a path whose grandparent is not
        // `builtin` never do.
        let hashed = BackendClient::new(
            "/tmp/herdr-webui-builtin-abc123/herdr.sock",
            "/tmp/herdr-webui-builtin-abc123/herdr-client.sock",
        );
        assert!(hashed.connects_to_builtin());
        let bare = BackendClient::new("herdr.sock", "herdr.sock");
        assert!(!bare.connects_to_builtin());
        // Parentless path ("/" has no parent): the early false arm.
        let root = BackendClient::new("/", "/");
        assert!(!root.connects_to_builtin());
        let flat = BackendClient::new("/tmp/default/herdr.sock", "/tmp/x.sock");
        assert!(!flat.connects_to_builtin());

        builtin_probe.join().unwrap();
        external_probe.join().unwrap();
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn socket_helpers_sanitize_and_shorten_paths() {
        let _guard = env_lock().lock().unwrap();
        let base = PathBuf::from("/tmp").join(unique_name("tui-client-long-config"));
        std::env::set_var("XDG_CONFIG_HOME", &base);

        assert_eq!(safe_socket_component("work/session:?"), "work_session__");
        assert_eq!(safe_socket_component(""), "default");
        assert_eq!(short_socket_hash("abc").len(), 16);
        assert!(socket_path_pair_fits(&(
            PathBuf::from("/tmp/a.sock"),
            PathBuf::from("/tmp/b.sock"),
        )));

        let long_session = "s".repeat(140);
        let client = BackendClient::builtin_session(Some(&long_session));
        assert!(client.api_socket().starts_with(
            short_builtin_socket_dir("")
                .parent()
                .unwrap_or(Path::new("/tmp"))
        ));
        assert!(client.api_socket().ends_with("herdr.sock"));
        assert!(client.terminal_socket().ends_with("herdr-client.sock"));

        let _ = fs::remove_dir_all(base);
        std::env::remove_var("XDG_CONFIG_HOME");
    }

    #[test]
    fn runtime_settings_path_prefers_xdg_and_isolates_default_in_tests() {
        let _guard = env_lock().lock().unwrap();
        let original_xdg = std::env::var_os("XDG_CONFIG_HOME");
        let xdg = PathBuf::from("/tmp").join(unique_name("xdg-config"));

        std::env::set_var("XDG_CONFIG_HOME", &xdg);
        assert_eq!(
            runtime_settings_path(),
            xdg.join("herdr-webui/webui-settings.json")
        );

        // In test builds the default must NEVER fall back to the operator's
        // real HOME config: that is the exact path that reaches the LIVE
        // backend socket. Unset XDG = nonexistent isolated path. The prod
        // HOME fallback lives under cfg(not(test)) and is therefore not
        // exercisable from this suite by construction.
        std::env::remove_var("XDG_CONFIG_HOME");
        assert_eq!(
            runtime_settings_path(),
            std::env::temp_dir().join("herdr-webui-test-no-backend")
        );

        restore_env_var("XDG_CONFIG_HOME", original_xdg);
        // The Some arm of restore_env_var: an explicit value round-trips
        // back into the environment instead of being removed.
        let original = std::env::var_os("XDG_CONFIG_HOME");
        restore_env_var("XDG_CONFIG_HOME", Some("/tmp/restore-probe".into()));
        assert_eq!(
            std::env::var("XDG_CONFIG_HOME").as_deref(),
            Ok("/tmp/restore-probe")
        );
        restore_env_var("XDG_CONFIG_HOME", original);
    }

    #[test]
    fn create_worktree_from_base_sends_builtin_cwd_base_shape() {
        let socket = temp_socket("tui-worktree-create");
        let listener = bind_local_listener(&socket).unwrap();
        let handle = thread::spawn(move || {
            let mut stream = listener.accept().unwrap();
            let mut line = String::new();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            reader.read_line(&mut line).unwrap();
            let request: Value = serde_json::from_str(&line).unwrap();
            assert_eq!(request["method"], "worktree.create");
            assert_eq!(request["params"]["cwd"], "/repo");
            assert_eq!(request["params"]["branch"], "feature/tui");
            assert_eq!(request["params"]["base"], "main");
            assert_eq!(request["params"]["path"], "/worktrees/tui");
            stream
                .write_all(
                    json!({ "id": request["id"], "result": { "type": "worktree_created" } })
                        .to_string()
                        .as_bytes(),
                )
                .unwrap();
            stream.write_all(b"\n").unwrap();
            stream.flush().unwrap();
        });

        let client = BackendClient::new(&socket, temp_socket("unused-terminal"));
        let result = client
            .create_worktree_from_base("/repo", "feature/tui", "main", "/worktrees/tui", None)
            .unwrap();

        assert_eq!(result["type"], "worktree_created");
        handle.join().unwrap();
        let _ = fs::remove_file(socket);
    }

    // Coverage is off because the remaining uncovered arms here are the
    // panic! guards for wrong server replies, unreachable when the test
    // passes.
    #[cfg_attr(coverage, coverage(off))]
    #[test]
    fn terminal_attach_reports_welcome_errors_and_wrong_first_frame() {
        let socket = temp_socket("tui-term-err");
        let listener = bind_local_listener(&socket).unwrap();
        let handle = thread::spawn(move || {
            for response in [
                ServerMessage::Welcome {
                    version: BUILTIN_TUI_PROTOCOL_VERSION,
                    encoding: RenderEncoding::TerminalAnsi,
                    error: Some("terminal rejected".to_string()),
                },
                ServerMessage::ServerShutdown {
                    reason: Some("not welcome".to_string()),
                },
            ] {
                let mut stream = listener.accept().unwrap();
                match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                    .unwrap()
                {
                    ClientMessage::TerminalHello { .. } => {}
                    other => panic!("expected terminal hello, got {other:?}"),
                }
                write_message(&mut stream, &response).unwrap();
            }
        });

        let client = BackendClient::new(temp_socket("unused-api"), &socket);
        let protocol_err = match client.attach_terminal("term_1", 80, 24) {
            Err(err) => err,
            Ok(_) => panic!("expected terminal protocol error"),
        };
        assert_eq!(
            protocol_err.to_string(),
            "terminal protocol error: terminal rejected"
        );
        let unexpected = match client.attach_terminal("term_1", 80, 24) {
            Err(err) => err,
            Ok(_) => panic!("expected unexpected terminal response"),
        };
        assert!(unexpected
            .to_string()
            .contains("expected terminal Welcome, got ServerShutdown"));

        handle.join().unwrap();
        let _ = fs::remove_file(socket);
    }

    // Coverage is off because the remaining uncovered arms here are the
    // panic! guards for wrong server frames, unreachable when the test
    // passes.
    #[cfg_attr(coverage, coverage(off))]
    #[test]
    fn terminal_client_maps_non_output_events_and_ignores_control_frames() {
        let socket = temp_socket("tui-terminal-events");
        let listener = bind_local_listener(&socket).unwrap();
        let handle = thread::spawn(move || {
            let mut stream = listener.accept().unwrap();
            match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                .unwrap()
            {
                ClientMessage::TerminalHello { cols, rows, .. } => assert_eq!((cols, rows), (1, 1)),
                other => panic!("expected hello, got {other:?}"),
            }
            write_message(
                &mut stream,
                &ServerMessage::Welcome {
                    version: BUILTIN_TUI_PROTOCOL_VERSION,
                    encoding: RenderEncoding::TerminalAnsi,
                    error: None,
                },
            )
            .unwrap();
            match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                .unwrap()
            {
                ClientMessage::AttachTerminal { terminal_id, .. } => {
                    assert_eq!(terminal_id, "term_events")
                }
                other => panic!("expected attach, got {other:?}"),
            }

            let events = [
                ServerMessage::Graphics {
                    bytes: b"image".to_vec(),
                },
                ServerMessage::WindowTitle {
                    title: Some("title".to_string()),
                },
                ServerMessage::Clipboard {
                    data: "copied".to_string(),
                },
                ServerMessage::Notify {
                    kind: crate::protocol::NotifyKind::Toast,
                    message: "message".to_string(),
                    body: Some("body".to_string()),
                },
                ServerMessage::MouseCapture {
                    enabled: true,
                    sgr_pixels: false,
                },
                ServerMessage::TerminalBell { count: 2 },
                ServerMessage::ServerShutdown {
                    reason: Some("done".to_string()),
                },
                ServerMessage::ReloadSoundConfig,
            ];
            for event in events {
                write_message(&mut stream, &event).unwrap();
            }
        });

        let client = BackendClient::new(temp_socket("unused-api"), &socket);
        let mut terminal = client.attach_terminal("term_events", 0, 0).unwrap();

        assert_eq!(terminal.size(), (1, 1));
        assert_eq!(
            terminal.read_event().unwrap(),
            TerminalEvent::Graphics(b"image".to_vec())
        );
        assert_eq!(
            terminal.read_event().unwrap(),
            TerminalEvent::WindowTitle(Some("title".to_string()))
        );
        assert_eq!(
            terminal.read_event().unwrap(),
            TerminalEvent::Clipboard("copied".to_string())
        );
        assert_eq!(
            terminal.read_event().unwrap(),
            TerminalEvent::Notify {
                message: "message".to_string(),
                body: Some("body".to_string())
            }
        );
        assert_eq!(
            terminal.read_event().unwrap(),
            TerminalEvent::MouseCapture { enabled: true }
        );
        assert_eq!(
            terminal.read_event().unwrap(),
            TerminalEvent::TerminalBell { count: 2 }
        );
        assert_eq!(
            terminal.read_event().unwrap(),
            TerminalEvent::ServerShutdown {
                reason: Some("done".to_string())
            }
        );
        assert_eq!(terminal.read_event().unwrap(), TerminalEvent::Ignored);

        handle.join().unwrap();
        let _ = fs::remove_file(socket);
    }

    // Coverage is off because the remaining uncovered arms here are the
    // panic! guards for wrong server frames, unreachable when the test
    // passes.
    #[cfg_attr(coverage, coverage(off))]
    #[test]
    fn terminal_client_attaches_reads_output_writes_from_clone_and_detaches() {
        let socket = temp_socket("tui-terminal");
        let listener = bind_local_listener(&socket).unwrap();
        let (seen_tx, seen_rx) = mpsc::channel();
        let handle = thread::spawn(move || {
            let mut stream = listener.accept().unwrap();
            match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                .unwrap()
            {
                ClientMessage::TerminalHello { cols, rows, .. } => {
                    assert_eq!(cols, 80);
                    assert_eq!(rows, 24);
                }
                other => panic!("expected hello, got {other:?}"),
            }
            write_message(
                &mut stream,
                &ServerMessage::Welcome {
                    version: BUILTIN_TUI_PROTOCOL_VERSION,
                    encoding: RenderEncoding::TerminalAnsi,
                    error: None,
                },
            )
            .unwrap();
            match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                .unwrap()
            {
                ClientMessage::AttachTerminal { terminal_id, .. } => {
                    assert_eq!(terminal_id, "term_1")
                }
                other => panic!("expected attach, got {other:?}"),
            }
            write_message(
                &mut stream,
                &ServerMessage::Terminal(TerminalFrame {
                    seq: 7,
                    width: 80,
                    height: 24,
                    full: true,
                    bytes: b"hello tui".to_vec(),
                }),
            )
            .unwrap();
            match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                .unwrap()
            {
                ClientMessage::Resize { cols, rows, .. } => {
                    assert_eq!((cols, rows), (1, 1));
                }
                other => panic!("expected resize, got {other:?}"),
            }
            match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                .unwrap()
            {
                ClientMessage::Input { data } => {
                    assert_eq!(data, b"\x1b[200~terminal paste\x1b[201~")
                }
                other => panic!("expected bracketed paste input, got {other:?}"),
            }
            match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                .unwrap()
            {
                ClientMessage::Resize { cols, rows, .. } => {
                    assert_eq!((cols, rows), (120, 40));
                }
                other => panic!("expected writer resize, got {other:?}"),
            }
            match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                .unwrap()
            {
                ClientMessage::Input { data } => {
                    assert_eq!(data, b"\x1b[200~writer paste\x1b[201~")
                }
                other => panic!("expected writer bracketed paste, got {other:?}"),
            }
            match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                .unwrap()
            {
                ClientMessage::Input { data } => seen_tx.send(data).unwrap(),
                other => panic!("expected input, got {other:?}"),
            }
            match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                .unwrap()
            {
                ClientMessage::Detach => {}
                other => panic!("expected detach, got {other:?}"),
            }
        });

        let client = BackendClient::new(temp_socket("unused-api"), &socket);
        let mut terminal = client.attach_terminal("term_1", 80, 24).unwrap();
        assert_eq!(terminal.size(), (80, 24));
        let output = terminal.read_output().unwrap();
        terminal.resize(0, 0).unwrap();
        assert_eq!(terminal.size(), (1, 1));
        terminal.paste_text("terminal paste").unwrap();
        let mut writer = terminal.writer().unwrap();
        assert_eq!(writer.size(), (1, 1));
        writer.resize(120, 40).unwrap();
        assert_eq!(writer.size(), (120, 40));
        writer.paste_text("writer paste").unwrap();
        writer.send_input(b"abc").unwrap();
        writer.detach().unwrap();

        assert_eq!(output.seq, 7);
        assert!(output.full);
        assert_eq!(output.bytes, b"hello tui");
        assert_eq!(seen_rx.recv().unwrap(), b"abc");
        handle.join().unwrap();
        let _ = fs::remove_file(socket);
    }

    // Coverage is off because the remaining uncovered arms here are the
    // panic! guards for wrong server frames, unreachable when the test
    // passes.
    #[cfg_attr(coverage, coverage(off))]
    #[test]
    fn terminal_client_direct_input_and_detach_use_protocol_frames() {
        let socket = temp_socket("tui-term-io");
        let listener = bind_local_listener(&socket).unwrap();
        let (seen_tx, seen_rx) = mpsc::channel();
        let handle = thread::spawn(move || {
            let mut stream = listener.accept().unwrap();
            match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                .unwrap()
            {
                ClientMessage::TerminalHello { .. } => {}
                other => panic!("expected terminal hello, got {other:?}"),
            }
            write_message(
                &mut stream,
                &ServerMessage::Welcome {
                    version: BUILTIN_TUI_PROTOCOL_VERSION,
                    encoding: RenderEncoding::TerminalAnsi,
                    error: None,
                },
            )
            .unwrap();
            match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                .unwrap()
            {
                ClientMessage::AttachTerminal { terminal_id, .. } => {
                    assert_eq!(terminal_id, "term_io")
                }
                other => panic!("expected attach, got {other:?}"),
            }
            match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                .unwrap()
            {
                ClientMessage::Input { data } => seen_tx.send(data).unwrap(),
                other => panic!("expected input, got {other:?}"),
            }
            match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                .unwrap()
            {
                ClientMessage::Detach => {}
                other => panic!("expected detach, got {other:?}"),
            }
        });

        let client = BackendClient::new(temp_socket("unused-api"), &socket);
        let mut terminal = client.attach_terminal("term_io", 100, 30).unwrap();
        terminal.send_input(b"direct").unwrap();
        terminal.detach().unwrap();

        assert_eq!(seen_rx.recv().unwrap(), b"direct");
        handle.join().unwrap();
        let _ = fs::remove_file(socket);
    }

    fn env_lock() -> &'static Mutex<()> {
        crate::test_env_lock()
    }

    fn restore_env_var(key: &str, value: Option<std::ffi::OsString>) {
        match value {
            Some(value) => std::env::set_var(key, value),
            None => std::env::remove_var(key),
        }
    }

    /// pid + a process-local counter, no clock: two test threads minting
    /// names in the same nanosecond used to collide (measured ~19% tie
    /// rate, ~21us clock granularity), and a tie let one test's connect
    /// land in the other's listener. A counter cannot tie, and dropping
    /// nanos keeps socket paths short: builtin sockets under a long
    /// XDG_CONFIG_HOME fall back to a hashed dir once the 104-byte sun_path
    /// limit would be exceeded (socket_path_pair_fits).
    fn unique_name(prefix: &str) -> String {
        use std::sync::atomic::{AtomicU64, Ordering};
        static NAME_ID: AtomicU64 = AtomicU64::new(0);
        let id = NAME_ID.fetch_add(1, Ordering::Relaxed);
        format!("{prefix}-{}-{id}", std::process::id())
    }

    pub(crate) fn temp_socket(prefix: &str) -> PathBuf {
        std::env::temp_dir().join(format!("{}.sock", unique_name(prefix)))
    }

    pub(crate) fn bind_local_listener(path: &Path) -> io::Result<LocalListener> {
        let _ = fs::remove_file(path);
        #[cfg(unix)]
        {
            use interprocess::local_socket::{prelude::*, GenericFilePath, ListenerOptions};
            let name = path.to_fs_name::<GenericFilePath>()?;
            ListenerOptions::new()
                .name(name)
                .reclaim_name(false)
                .create_sync()
        }
        #[cfg(windows)]
        {
            use interprocess::local_socket::{prelude::*, GenericNamespaced, ListenerOptions};
            let name = path.to_string_lossy().to_string();
            let name = name.to_ns_name::<GenericNamespaced>()?;
            ListenerOptions::new()
                .name(name)
                .reclaim_name(false)
                .create_sync()
        }
    }
}

#[cfg(test)]
mod coverage_tests_round5 {
    use super::*;
    use crate::backend_client::tests::{bind_local_listener, temp_socket};
    use crate::protocol::RenderEncoding;
    use interprocess::local_socket::traits::Listener as _;
    use std::fs;
    use std::thread;

    /// One-shot terminal socket that answers the Welcome and then
    /// writes one non-output event before the Terminal frame:
    /// read_output must loop past the ignored event.
    // Coverage is off because the remaining uncovered arms here are the
    // panic! guards for wrong server frames, unreachable when the test
    // passes.
    #[cfg_attr(coverage, coverage(off))]
    #[test]
    fn read_output_loops_past_non_output_events() {
        let socket = temp_socket("tui-read-output-loop");
        let listener = bind_local_listener(&socket).unwrap();
        let handle = thread::spawn(move || {
            let mut stream = listener.accept().unwrap();
            match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                .unwrap()
            {
                ClientMessage::TerminalHello { .. } => {}
                other => panic!("expected hello, got {other:?}"),
            }
            write_message(
                &mut stream,
                &ServerMessage::Welcome {
                    version: BUILTIN_TUI_PROTOCOL_VERSION,
                    encoding: RenderEncoding::TerminalAnsi,
                    error: None,
                },
            )
            .unwrap();
            match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                .unwrap()
            {
                ClientMessage::AttachTerminal { .. } => {}
                other => panic!("expected attach, got {other:?}"),
            }
            // Ignored first, output second: the loop must spin once.
            write_message(&mut stream, &ServerMessage::ReloadSoundConfig).unwrap();
            write_message(
                &mut stream,
                &ServerMessage::Terminal(TerminalFrame {
                    seq: 3,
                    width: 4,
                    height: 2,
                    full: false,
                    bytes: b"loop".to_vec(),
                }),
            )
            .unwrap();
        });
        let client = BackendClient::new(temp_socket("unused-api"), &socket);
        let mut terminal = client.attach_terminal("term_loop", 4, 2).unwrap();
        let output = terminal.read_output().unwrap();
        assert_eq!(output.seq, 3);
        assert_eq!(output.bytes, b"loop");
        handle.join().unwrap();
        let _ = fs::remove_file(socket);
    }

    #[test]
    fn promote_tab_list_panes_and_read_pane_hit_the_api() {
        // The dead socket fails each verb without a server thread.
        let client = BackendClient::new("/nonexistent-cov5.sock", "/nonexistent-cov5.sock");
        assert!(client.promote_tab("tab_1").is_err());
        assert!(client.list_panes(Some("ws_1")).is_err());
        assert!(client.list_panes(None).is_err());
        assert!(client.read_pane("pane_1").is_err());
    }

    #[test]
    fn session_name_defaults_for_plain_and_shallow_paths() {
        // A bare socket filename has no grandparent directory: the
        // ancestors().nth(1) probe returns None and the name is
        // "default"; a path whose dir is not under builtin/ or
        // sessions/ is also "default".
        assert_eq!(
            BackendClient::new("client.sock", "client.sock").session_name(),
            "default"
        );
        assert_eq!(BackendClient::new("", "").session_name(), "default");
        assert_eq!(
            BackendClient::new("/tmp/odd/client.sock", "/tmp/odd/client.sock").session_name(),
            "default"
        );
        // Session-shaped paths name their session directory.
        assert_eq!(
            BackendClient::new(
                "/cfg/builtin/alpha/herdr.sock",
                "/cfg/builtin/alpha/herdr.sock"
            )
            .session_name(),
            "alpha"
        );
        assert_eq!(
            BackendClient::new("/cfg/sessions/beta/api.sock", "/cfg/sessions/beta/api.sock")
                .session_name(),
            "beta"
        );
    }

    // Coverage is off because the remaining uncovered arm is the panic!
    // guard for a successful attach, which the dead socket makes
    // unreachable.
    #[cfg_attr(coverage, coverage(off))]
    #[test]
    fn attach_terminal_welcome_error_maps_to_protocol_error() {
        // A Welcome carrying an error field must surface the
        // BackendClientError::Protocol arm of attach_terminal.
        let socket = temp_socket("tui-welcome-err");
        let listener = bind_local_listener(&socket).unwrap();
        let handle = thread::spawn(move || {
            let mut stream = listener.accept().unwrap();
            match read_message::<_, ClientMessage>(&mut stream, MAX_TUI_TERMINAL_FRAME_SIZE)
                .unwrap()
            {
                ClientMessage::TerminalHello { .. } => {}
                other => panic!("expected hello, got {other:?}"),
            }
            write_message(
                &mut stream,
                &ServerMessage::Welcome {
                    version: BUILTIN_TUI_PROTOCOL_VERSION,
                    encoding: RenderEncoding::TerminalAnsi,
                    error: Some("nope".to_string()),
                },
            )
            .unwrap();
        });
        let client = BackendClient::new(temp_socket("unused-api"), &socket);
        let err = match client.attach_terminal("term_x", 80, 24) {
            Err(err) => err,
            Ok(_) => panic!("expected the welcome error"),
        };
        assert!(err.to_string().contains("nope"));
        handle.join().unwrap();
        let _ = fs::remove_file(socket);
    }

    #[test]
    fn stalled_backend_read_times_out_instead_of_hanging() {
        // The control socket accepts the connection but never
        // responds: the bounded recv timeout turns the read into an
        // Io error instead of a frozen caller.
        let socket = temp_socket("herdr-backend-stall");
        let listener = bind_local_listener(&socket).unwrap();
        thread::spawn(move || {
            let stream = listener.accept().unwrap();
            // Hold the connection open without answering.
            thread::sleep(std::time::Duration::from_secs(3));
            drop(stream);
        });
        let client = BackendClient::new(&socket, &socket);
        let err = client.request("ping", json!({})).unwrap_err();
        // macOS reports WouldBlock on SO_RCVTIMEO expiry.
        let text = err.to_string().to_lowercase();
        assert!(
            ["timed out", "temporarily unavailable", "would block"]
                .iter()
                .any(|n| text.contains(n)),
            "unexpected timeout error: {err}"
        );
        let _ = fs::remove_file(socket);
    }

    #[test]
    fn malformed_backend_response_surfaces_the_parse_error() {
        // The control socket answers with a non-JSON line: the
        // response parse error surfaces instead of panicking.
        let socket = temp_socket("herdr-backend-garbage");
        let listener = bind_local_listener(&socket).unwrap();
        thread::spawn(move || {
            let mut stream = listener.accept().unwrap();
            use std::io::{BufRead as _, Write as _};
            let mut reader = std::io::BufReader::new(stream.try_clone().unwrap());
            let mut line = String::new();
            let _ = reader.read_line(&mut line);
            let _ = stream.write_all(b"this is not json\n");
            let _ = stream.flush();
        });
        let client = BackendClient::new(&socket, &socket);
        assert!(client.request("ping", json!({})).is_err());
        let _ = fs::remove_file(socket);
    }

    #[test]
    fn terminal_socket_closing_before_welcome_maps_to_a_protocol_error() {
        // The terminal socket accepts and drops immediately: the hello
        // write is swallowed by design and the read surfaces the EOF as
        // a protocol error.
        let socket = temp_socket("herdr-backend-term-eof");
        let listener = bind_local_listener(&socket).unwrap();
        thread::spawn(move || {
            let stream = listener.accept().unwrap();
            drop(stream);
        });
        let client = BackendClient::new(temp_socket("unused-api"), &socket);
        assert!(client.attach_terminal("term_1", 80, 24).is_err());
        let _ = fs::remove_file(socket);
    }

    #[test]
    fn bind_local_listener_rejects_a_nul_path() {
        // A NUL byte is invalid in a filesystem socket name, so the
        // to_fs_name error arm of the helper runs.
        let err = bind_local_listener(Path::new("/tmp/bad\u{0}sock")).unwrap_err();
        assert!(!err.to_string().is_empty());
    }
}
