//! Shared CLI/RPC contract for the built-in backend socket (findings/11
//! port). One module owns the envelope shape, the per-method permission
//! table, and the scope gate, so the server handler and herdr-cli cannot
//! drift apart. The 0600 unix socket is the auth boundary: no separate
//! token file, the socket permissions already restrict access to the
//! owning user.

use serde_json::{json, Value};

/// Capability scopes a caller may declare, lowest to highest.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Scope {
    Read,
    Write,
    Admin,
}

impl Scope {
    /// Stable wire names. Unknown names must fail before method lookup.
    pub fn from_wire(value: &str) -> Option<Scope> {
        match value {
            "read" => Some(Scope::Read),
            "write" => Some(Scope::Write),
            "admin" => Some(Scope::Admin),
            _ => None,
        }
    }

    pub fn as_wire(self) -> &'static str {
        match self {
            Scope::Read => "read",
            Scope::Write => "write",
            Scope::Admin => "admin",
        }
    }
}

/// Required scope per method. Read-only queries stay at Read so a
/// --read-only CLI can still inspect state; structural mutations are
/// Write; server lifecycle is Admin.
fn required_scope(method: &str) -> Scope {
    match method {
        "server.stop" => Scope::Admin,
        "workspace.create"
        | "workspace.rename"
        | "workspace.close"
        | "tab.create"
        | "tab.rename"
        | "tab.close"
        | "tab.promote"
        | "pane.close"
        | "agent.start"
        | "agent.prompt"
        | "pane.declare_pgid"
        | "pane.tool_output"
        | "file.write"
        | "file.delete"
        | "file.rename"
        | "git.stage"
        | "git.unstage"
        | "git.commit"
        | "git.push"
        | "git.pull"
        | "git.fetch"
        | "git.switch"
        | "git.reset"
        | "git.rebase"
        | "git.discard"
        | "git.apply_patch"
        | "git.file_write"
        | "git.stash"
        | "git.stash_apply"
        | "git.stash_drop"
        | "git.conflict_resolve"
        | "git.conflict_action"
        | "git.tag"
        | "git.worktree_remove"
        | "git.worktree_prune"
        | "worktree.create"
        | "worktree.open"
        | "worktree.remove" => Scope::Write,
        _ => Scope::Read,
    }
}

/// Stable lowercase error code for scope denial (findings/11: codes are
/// the contract, messages are prose).
pub const SCOPE_DENIED: &str = "scope_denied";
pub const INVALID_SCOPE: &str = "invalid_scope";

/// Scope gate, run before method lookup and dispatch: an unparseable
/// scope is a protocol error, an insufficient scope is denied even for
/// unknown methods (no information leak about the method table).
pub fn check_scope(wire_scope: Option<&str>, method: &str) -> Result<(), &'static str> {
    let Some(raw) = wire_scope else {
        // The scope field is mandatory per method call (findings/11 1.1):
        // absence means the caller skipped the contract, not read access.
        return Err(INVALID_SCOPE);
    };
    let Some(scope) = Scope::from_wire(raw) else {
        return Err(INVALID_SCOPE);
    };
    if scope < required_scope(method) {
        return Err(SCOPE_DENIED);
    }
    Ok(())
}

/// The request envelope on the socket: one NDJSON line per request.
pub fn request_envelope(id: &str, method: &str, params: &Value, scope: Scope) -> Value {
    json!({
        "id": id,
        "method": method,
        "params": params,
        "scope": scope.as_wire(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scope_gate_denies_before_lookup_and_demands_the_field() {
        assert_eq!(check_scope(None, "ping"), Err(INVALID_SCOPE));
        assert_eq!(check_scope(Some("bogus"), "ping"), Err(INVALID_SCOPE));
        // Unknown methods default to the Read requirement, so a read
        // caller passes the scope gate (dispatch rejects them after).
        assert_eq!(check_scope(Some("read"), "no.such.method"), Ok(()));
        assert_eq!(check_scope(Some("read"), "server.stop"), Err(SCOPE_DENIED));
        assert_eq!(check_scope(Some("write"), "server.stop"), Err(SCOPE_DENIED));
        assert_eq!(check_scope(Some("admin"), "server.stop"), Ok(()));
        assert_eq!(check_scope(Some("read"), "workspace.list"), Ok(()));
        assert_eq!(
            check_scope(Some("read"), "workspace.create"),
            Err(SCOPE_DENIED)
        );
    }

    #[test]
    fn envelope_carries_the_mandatory_scope() {
        let env = request_envelope("1", "ping", &json!({}), Scope::Read);
        assert_eq!(env["scope"], "read");
        assert_eq!(env["method"], "ping");
    }

    #[test]
    fn wire_scope_round_trips() {
        for scope in [Scope::Read, Scope::Write, Scope::Admin] {
            assert_eq!(Scope::from_wire(scope.as_wire()), Some(scope));
        }
        assert_eq!(Scope::from_wire(""), None);
    }
}
