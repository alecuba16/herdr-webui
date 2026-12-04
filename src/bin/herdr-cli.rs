//! herdr-cli: one NDJSON request over the built-in backend api socket
//! (findings/11 section 5 port). The 0600 unix socket is the auth
//! boundary; the scope field is the capability declaration, checked by
//! the server before method lookup.

use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::ExitCode;

use herdr_webui::local_socket::connect_local_stream;
use herdr_webui::rpc::{check_scope, request_envelope, Scope};
use herdr_webui::socket_paths::{builtin_socket_paths_in, settings_dir_fallback};
use serde_json::{json, Value};

// Stable exit codes (findings/11 section 5): transport and contract
// failures must be distinguishable from a normal method error.
const EXIT_OK: u8 = 0;
const EXIT_USAGE: u8 = 2;
const EXIT_TRANSPORT: u8 = 3;
const EXIT_SCOPE: u8 = 4;
const EXIT_METHOD_ERROR: u8 = 5;

struct Options {
    method: String,
    params: Value,
    scope: Scope,
    json: bool,
    session: Option<String>,
    socket: Option<PathBuf>,
}

const HELP: &str = "herdr-cli: call one built-in backend method over the local socket

USAGE:
    herdr-cli [--json] [--read-only] [--session NAME] [--socket PATH] METHOD [PARAMS]

PARAMS is inline JSON (defaults to {}). The response prints as pretty
JSON, or raw JSON with --json. --read-only pins the declared scope to
read; the server denies mutations. Without it the CLI declares admin
(same-user access on the 0600 socket).

EXAMPLES:
    herdr-cli ping
    herdr-cli --json workspace.list
    herdr-cli --read-only pane.list '{\"workspace_id\":\"ws1\"}'
    herdr-cli --session main tab.list
";

fn usage_error(message: &str) -> ExitCode {
    eprintln!("error: {message}\n\n{HELP}");
    ExitCode::from(EXIT_USAGE)
}

fn parse_args(args: &[String]) -> Result<Options, String> {
    let mut scope = Scope::Admin;
    let mut json = false;
    let mut session: Option<String> = None;
    let mut socket: Option<PathBuf> = None;
    let mut positional: Vec<String> = Vec::new();
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "--help" | "-h" => return Err(String::new()),
            "--json" => json = true,
            "--read-only" => scope = Scope::Read,
            "--session" => {
                let Some(value) = iter.next() else {
                    return Err("--session needs a value".into());
                };
                session = Some(value.clone());
            }
            "--socket" => {
                let Some(value) = iter.next() else {
                    return Err("--socket needs a value".into());
                };
                socket = Some(PathBuf::from(value));
            }
            other if other.starts_with('-') && other.len() > 1 => {
                return Err(format!("unknown flag {other}"));
            }
            other => positional.push(other.to_string()),
        }
    }
    let Some(method) = positional.first() else {
        return Err("METHOD is required".into());
    };
    if !method
        .chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '_')
    {
        return Err(format!("invalid method name {method}"));
    }
    let params = match positional.get(1) {
        None => json!({}),
        Some(raw) => serde_json::from_str(raw)
            .map_err(|err| format!("PARAMS must be a JSON object: {err}"))?,
    };
    if !params.is_object() {
        return Err("PARAMS must be a JSON object".into());
    }
    if positional.len() > 2 {
        return Err("only METHOD [PARAMS] are accepted".into());
    }
    Ok(Options {
        method: method.clone(),
        params,
        scope,
        json,
        session,
        socket,
    })
}

/// Client-side settings path derivation mirrors backend_client's: same
/// fallback chain, but the CLI is never a test binary so HOME wins.
fn cli_settings_dir() -> PathBuf {
    let settings = if let Ok(dir) = std::env::var("XDG_CONFIG_HOME") {
        PathBuf::from(dir).join("herdr-webui/webui-settings.json")
    } else {
        std::env::var("HOME")
            .map(|home| PathBuf::from(home).join(".config/herdr-webui/webui-settings.json"))
            .unwrap_or_else(|_| std::env::temp_dir().join("herdr-webui/webui-settings.json"))
    };
    settings_dir_fallback(&settings)
}

fn api_socket(options: &Options) -> PathBuf {
    if let Some(path) = &options.socket {
        return path.clone();
    }
    builtin_socket_paths_in(&cli_settings_dir(), options.session.as_deref()).0
}

fn run(options: &Options) -> Result<Value, (u8, String)> {
    // Client-side scope check too: fail fast with the same codes the
    // server would answer, without touching the socket.
    if let Err(code) = check_scope(Some(options.scope.as_wire()), &options.method) {
        return Err((EXIT_SCOPE, code.to_string()));
    }
    let socket = api_socket(options);
    let mut stream = connect_local_stream(&socket).map_err(|err| {
        (
            EXIT_TRANSPORT,
            format!("cannot connect to {}: {err}", socket.display()),
        )
    })?;
    let request = request_envelope("cli", &options.method, &options.params, options.scope);
    let line = serde_json::to_string(&request)
        .map_err(|err| (EXIT_TRANSPORT, format!("serialize request: {err}")))?;
    writeln!(stream, "{line}").map_err(|err| (EXIT_TRANSPORT, format!("write request: {err}")))?;
    stream
        .flush()
        .map_err(|err| (EXIT_TRANSPORT, format!("flush request: {err}")))?;
    let mut reader = BufReader::new(stream);
    let mut response = String::new();
    reader
        .read_line(&mut response)
        .map_err(|err| (EXIT_TRANSPORT, format!("read response: {err}")))?;
    let value: Value = serde_json::from_str(&response)
        .map_err(|err| (EXIT_TRANSPORT, format!("bad response line: {err}")))?;
    Ok(value)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let options = match parse_args(&args) {
        Ok(options) => options,
        // --help prints the manual and exits 2 per the usage contract.
        Err(message) if message.is_empty() => {
            print!("{HELP}");
            return ExitCode::from(EXIT_USAGE);
        }
        Err(message) => return usage_error(&message),
    };
    match run(&options) {
        Ok(response) => {
            let error = response.get("error");
            let text = if options.json {
                serde_json::to_string(&response).unwrap_or_default()
            } else if let Some(error) = error {
                serde_json::to_string_pretty(error).unwrap_or_default()
            } else {
                serde_json::to_string_pretty(response.get("result").unwrap_or(&Value::Null))
                    .unwrap_or_default()
            };
            println!("{text}");
            if let Some(error) = error {
                let code = error.get("code").and_then(Value::as_str).unwrap_or("");
                if code == "scope_denied" || code == "invalid_scope" {
                    return ExitCode::from(EXIT_SCOPE);
                }
                return ExitCode::from(EXIT_METHOD_ERROR);
            }
            ExitCode::from(EXIT_OK)
        }
        Err((code, message)) => {
            eprintln!("error: {message}");
            ExitCode::from(code)
        }
    }
}
