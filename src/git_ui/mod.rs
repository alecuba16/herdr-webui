use std::fs;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};

use axum::extract::{ConnectInfo, Query, State};
use axum::http::{HeaderMap, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;
use serde_json::Value;

use crate::{expand_user_path_string, git_failure, require_auth, WebState};

mod branch;
mod cleanup;
mod comments;
mod commit_details;
mod conflict;
mod diff;
mod file;
mod log;
mod log_graph;
mod stash;

macro_rules! check_auth {
    ($state:expr, $headers:expr, $remote:expr) => {
        if let Err(response) = require_auth($state, $headers, $remote) {
            return response;
        }
    };
}
pub(crate) use check_auth;

/// Whether a git stderr is the "outside any work tree" answer rather than
/// a real failure. git prints this for any non-repo cwd; the UI asks about
/// such folders on purpose (rail probe on the default folder), so callers
/// map it to the nogit payload instead of an error status.
pub(super) fn is_not_git_repository(message: &str) -> bool {
    message.contains("not a git repository") || message.contains("not a git work tree")
}

/// Run a blocking git operation on the thread pool and map its result to
/// a Response with the error vocabulary shared by every git-ui handler.
/// This replaces the per-handler match over spawn_blocking results that
/// was duplicated 32 times across the module.
pub(crate) async fn git_spawn<F>(operation: F) -> Response
where
    F: FnOnce() -> Result<serde_json::Value, (StatusCode, String)> + Send + 'static,
{
    match tokio::task::spawn_blocking(operation).await {
        Ok(Ok(value)) => Json(value).into_response(),
        Ok(Err((status, msg))) => git_json_error(status, msg),
        Err(err) => git_json_error(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

pub(crate) fn routes() -> Router<WebState> {
    Router::new()
        .route("/api/git-ui/status", get(git_ui_status))
        .route("/api/git-ui/rail-status", post(git_ui_rail_status))
        .route("/api/git-ui/diff", get(diff::git_ui_diff))
        .route("/api/git-ui/comments", get(comments::git_ui_comments))
        .route("/api/git-ui/comments", post(comments::git_ui_comments_post))
        .route("/api/git-ui/compare", get(diff::git_ui_compare))
        .route("/api/git-ui/branches", get(branch::git_ui_branches))
        .route(
            "/api/git-ui/cleanup-scan",
            get(cleanup::git_ui_cleanup_scan),
        )
        .route(
            "/api/git-ui/branch-delete",
            post(branch::git_ui_branch_delete),
        )
        .route(
            "/api/git-ui/worktree-remove",
            post(cleanup::git_ui_worktree_remove),
        )
        .route(
            "/api/git-ui/worktree-prune",
            post(cleanup::git_ui_worktree_prune),
        )
        .route("/api/git-ui/log", get(log::git_ui_log))
        .route(
            "/api/git-ui/commit-details",
            get(commit_details::git_ui_commit_details),
        )
        .route("/api/git-ui/path-info", get(git_ui_path_info))
        .route("/api/git-ui/permalink", get(git_ui_permalink))
        .route("/api/git-ui/blame", get(file::git_ui_blame))
        .route(
            "/api/git-ui/file",
            get(file::git_ui_file).post(file::git_ui_write_file),
        )
        .route("/api/git-ui/file-history", get(file::git_ui_file_history))
        .route("/api/git-ui/stashes", get(stash::git_ui_stashes))
        .route("/api/git-ui/stash-show", get(stash::git_ui_stash_show))
        .route("/api/git-ui/conflicts", get(conflict::git_ui_conflicts))
        .route("/api/git-ui/stage", post(git_ui_stage))
        .route("/api/git-ui/unstage", post(git_ui_unstage))
        .route("/api/git-ui/discard", post(git_ui_discard))
        .route("/api/git-ui/stash", post(stash::git_ui_stash))
        .route("/api/git-ui/stash-apply", post(stash::git_ui_stash_apply))
        .route("/api/git-ui/stash-drop", post(stash::git_ui_stash_drop))
        .route("/api/git-ui/switch", post(branch::git_ui_switch))
        .route("/api/git-ui/reset", post(log::git_ui_reset))
        .route("/api/git-ui/rebase", post(log::git_ui_rebase))
        .route("/api/git-ui/fetch", post(log::git_ui_fetch))
        .route("/api/git-ui/pull", post(log::git_ui_pull))
        .route("/api/git-ui/push", post(log::git_ui_push))
        .route("/api/git-ui/commit", post(log::git_ui_commit))
        .route("/api/git-ui/tag", post(log::git_ui_tag))
        .route("/api/git-ui/apply-patch", post(log::git_ui_apply_patch))
        .route(
            "/api/git-ui/conflict-resolve",
            post(conflict::git_ui_conflict_resolve),
        )
        .route(
            "/api/git-ui/conflict-action",
            post(conflict::git_ui_conflict_action),
        )
}

/// Built-in backend socket dispatch: the same git-ui operations the HTTP
/// routes expose, minus auth (the BB unix socket is a trusted local
/// transport) and minus axum. Params mirror the HTTP request bodies and
/// query strings. Each arm reuses the exact validation the HTTP handler
/// performs, then calls the same blocking payload fn the HTTP path uses,
/// so the two transports can never drift apart.
pub(crate) fn socket_dispatch(method: &str, params: Value) -> Result<Value, String> {
    match method {
        "git.status" => {
            let cwd = optional_cwd(&params)?;
            map_status(git_status_blocking(cwd))
        }
        "git.rail_status" => {
            let body: GitUiRailStatusRequest = decode(&params)?;
            Ok(json!({ "items": git_rail_status_blocking(body.workspaces) }))
        }
        "git.diff" => diff::socket_diff(params, false),
        "git.compare" => diff::socket_diff(params, true),
        "git.branches" => {
            let cwd = optional_cwd(&params)?;
            map_status(branch::git_ui_branches_blocking(cwd))
        }
        "git.branch.delete" => {
            let body: branch::GitUiBranchDeleteRequest = decode(&params)?;
            if !body.confirmed.unwrap_or(false) {
                return Err("branch deletion requires confirmation".to_string());
            }
            let branch = safe_git_token(&body.branch, "branch")?.to_string();
            let force = body.force.unwrap_or(false);
            map_status(branch::git_ui_branch_delete_blocking(
                body.cwd, branch, force,
            ))
        }
        "git.switch" => {
            let body: branch::GitUiSwitchRequest = decode(&params)?;
            let branch = safe_git_token(&body.branch, "branch")?;
            if branch.is_empty() {
                return Err("branch is required".to_string());
            }
            let args: Vec<String> = if body.create.unwrap_or(false) {
                let base = safe_git_token(body.base.as_deref().unwrap_or("HEAD"), "base")?;
                vec![
                    "switch".to_string(),
                    "-c".to_string(),
                    branch.to_string(),
                    base.to_string(),
                ]
            } else {
                vec!["switch".to_string(), branch.to_string()]
            };
            map_status(branch::git_ui_switch_blocking(body.cwd, args))
        }
        "git.log" => log::socket_log(params),
        "git.path_info" => {
            let body: GitUiPathInfoQuery = decode(&params)?;
            map_status(git_ui_path_info_blocking(body.cwd, body.path))
        }
        "git.permalink" => {
            let body: GitUiPermalinkQuery = decode(&params)?;
            map_status(git_ui_permalink_blocking(body.cwd, body.path))
        }
        "git.blame" => {
            let body: file::GitUiBlameQuery = decode(&params)?;
            let (Some(cwd), Some(file)) = (body.cwd.as_deref(), body.file.as_deref()) else {
                return Err("cwd and file are required".to_string());
            };
            let file = safe_repo_path(file)?.to_string();
            let ref_name =
                safe_git_token(body.ref_name.as_deref().unwrap_or("working"), "ref")?.to_string();
            map_status(file::git_ui_blame_blocking(cwd.to_string(), file, ref_name))
        }
        "git.file" => {
            let body: file::GitUiFileQuery = decode(&params)?;
            let (Some(cwd), Some(file)) = (body.cwd.as_deref(), body.file.as_deref()) else {
                return Err("cwd and file are required".to_string());
            };
            let file = safe_repo_path(file)?.to_string();
            map_status(file::git_ui_file_blocking(
                cwd.to_string(),
                file,
                body.ref_name,
            ))
        }
        "git.file_write" => {
            let body: file::GitUiWriteFileRequest = decode(&params)?;
            let path = safe_repo_path(&body.path)?.to_string();
            map_status(file::git_ui_write_file_blocking(
                body.cwd,
                path,
                body.content,
                body.expected_hash,
            ))
        }
        "git.file_history" => {
            let body: file::GitUiFileHistoryQuery = decode(&params)?;
            let (Some(cwd), Some(file)) = (body.cwd.as_deref(), body.file.as_deref()) else {
                return Err("cwd and file are required".to_string());
            };
            let file = safe_repo_path(file)?.to_string();
            map_status(file::git_ui_file_history_blocking(cwd.to_string(), file))
        }
        "git.stashes" => {
            let cwd = optional_cwd(&params)?;
            map_status(stash::git_ui_stashes_blocking(cwd))
        }
        "git.stash_show" => {
            let body: stash::GitUiStashShowQuery = decode(&params)?;
            let Some(cwd) = body.cwd.as_deref() else {
                return Err("cwd is required".to_string());
            };
            let stash =
                safe_git_token(body.stash.as_deref().unwrap_or("stash@{0}"), "stash")?.to_string();
            map_status(stash::git_ui_stash_show_blocking(
                cwd.to_string(),
                stash,
                body.context.unwrap_or(3),
                body.layout.clone(),
                body.q.clone(),
            ))
        }
        "git.conflicts" => {
            let cwd = optional_cwd(&params)?;
            map_status(conflict::git_ui_conflicts_blocking(cwd))
        }
        "git.stage" => {
            let body: GitUiPathsRequest = decode(&params)?;
            let paths = git_ui_paths(&body)?
                .into_iter()
                .map(str::to_string)
                .collect::<Vec<_>>();
            map_status(git_ui_stage_blocking(body.cwd, paths))
        }
        "git.unstage" => {
            let body: GitUiPathsRequest = decode(&params)?;
            let paths = git_ui_paths(&body)?
                .into_iter()
                .map(str::to_string)
                .collect::<Vec<_>>();
            map_status(git_ui_unstage_blocking(body.cwd, paths))
        }
        "git.discard" => {
            let body: GitUiPathsRequest = decode(&params)?;
            if !body.confirmed.unwrap_or(false) {
                return Err("discard requires confirmation".to_string());
            }
            let paths = git_ui_paths(&body)?
                .into_iter()
                .map(str::to_string)
                .collect::<Vec<_>>();
            map_status(git_ui_discard_blocking(body.cwd, paths))
        }
        "git.stash" => {
            let body: stash::GitUiStashPushRequest = decode(&params)?;
            let msg = body
                .message
                .as_deref()
                .unwrap_or("herdr-webui stash")
                .to_string();
            let safe_paths = match body.paths.as_ref() {
                Some(paths) if !paths.is_empty() => {
                    let safe = paths
                        .iter()
                        .map(|path| safe_repo_path(path))
                        .collect::<Result<Vec<_>, _>>()?;
                    Some(safe.into_iter().map(str::to_string).collect::<Vec<_>>())
                }
                _ => None,
            };
            map_status(stash::git_ui_stash_blocking(body.cwd, msg, safe_paths))
        }
        "git.stash_apply" => {
            let body: stash::GitUiStashApplyRequest = decode(&params)?;
            let stash =
                safe_git_token(body.stash.as_deref().unwrap_or("stash@{0}"), "stash")?.to_string();
            map_status(stash::git_ui_stash_apply_blocking(
                body.cwd,
                stash,
                body.pop.unwrap_or(false),
            ))
        }
        "git.stash_drop" => {
            let body: stash::GitUiStashDropRequest = decode(&params)?;
            if !body.confirmed.unwrap_or(false) {
                return Err("stash drop requires confirmation".to_string());
            }
            let stash =
                safe_git_token(body.stash.as_deref().unwrap_or("stash@{0}"), "stash")?.to_string();
            map_status(stash::git_ui_stash_drop_blocking(body.cwd, stash))
        }
        "git.reset" => {
            let body: log::GitUiResetRequest = decode(&params)?;
            let mode = match body.mode.as_str() {
                "soft" => "--soft",
                "mixed" => "--mixed",
                "hard" => "--hard",
                _ => return Err("invalid reset mode".to_string()),
            };
            if mode == "--hard" && body.confirmation.as_deref() != Some("reset hard") {
                return Err("hard reset requires typed confirmation".to_string());
            }
            let ref_name = safe_git_token(&body.ref_name, "ref")?.to_string();
            map_status(log::git_ui_reset_blocking(
                body.cwd,
                mode.to_string(),
                ref_name,
            ))
        }
        "git.rebase" => {
            let body: log::GitUiRebaseRequest = decode(&params)?;
            if body.confirmation.as_deref() != Some("rebase selected") {
                return Err("rebase requires typed confirmation".to_string());
            }
            let upstream = safe_git_token(&body.upstream, "upstream")?.to_string();
            let onto = match body
                .onto
                .as_deref()
                .filter(|value| !value.trim().is_empty())
            {
                Some(value) => Some(safe_git_token(value, "onto")?.to_string()),
                None => None,
            };
            map_status(log::git_ui_rebase_blocking(
                body.cwd,
                upstream,
                onto,
                body.pull_first.unwrap_or(false),
            ))
        }
        "git.fetch" => {
            let body: log::GitUiPullPushRequest = decode(&params)?;
            let branch = socket_branch_token(body.branch.as_deref())?;
            map_status(log::git_ui_fetch_blocking(body.cwd, branch))
        }
        "git.pull" => {
            let body: log::GitUiPullPushRequest = decode(&params)?;
            let mode = body.mode.unwrap_or_else(|| "regular".to_string());
            let branch = socket_branch_token(body.branch.as_deref())?;
            map_status(log::git_ui_pull_blocking(body.cwd, mode, branch))
        }
        "git.push" => {
            let body: log::GitUiPullPushRequest = decode(&params)?;
            let mode = body.mode.unwrap_or_else(|| "regular".to_string());
            let branch = socket_branch_token(body.branch.as_deref())?;
            map_status(log::git_ui_push_blocking(
                body.cwd,
                mode,
                branch,
                body.pull_first.unwrap_or(false),
                body.push_tags.unwrap_or(false),
            ))
        }
        "git.commit" => {
            let body: log::GitUiCommitRequest = decode(&params)?;
            let title = body.title.trim().to_string();
            if title.is_empty() {
                return Err("commit title is required".to_string());
            }
            map_status(log::git_ui_commit_blocking(
                body.cwd,
                title,
                body.body,
                body.amend.unwrap_or(false),
            ))
        }
        "git.tag" => {
            let body: log::GitUiTagRequest = decode(&params)?;
            let tag_name = log::safe_tag_name(&body.tag_name)?.to_string();
            let ref_name = safe_git_token(&body.ref_name, "ref")?.to_string();
            map_status(log::git_ui_tag_blocking(body.cwd, tag_name, ref_name))
        }
        "git.apply_patch" => {
            let body: log::GitUiApplyPatchRequest = decode(&params)?;
            let patch = match body.patch.as_deref() {
                Some(patch) if !patch.trim().is_empty() => patch.to_string(),
                _ => match log::chunk_patch(&body) {
                    Ok(Some(patch)) => patch,
                    Ok(None) => {
                        return Err(
                            "patch or chunk selector (file, chunk_index) is required".to_string()
                        )
                    }
                    Err(err) => return Err(err),
                },
            };
            map_status(log::git_ui_apply_patch_blocking(
                body.cwd,
                patch,
                body.reverse.unwrap_or(false),
                body.cached.unwrap_or(false),
            ))
        }
        "git.conflict_resolve" => {
            let body: conflict::GitUiConflictResolveRequest = decode(&params)?;
            let path = safe_repo_path(&body.path)?.to_string();
            map_status(conflict::git_ui_conflict_resolve_blocking(
                body.cwd,
                path,
                body.mode,
                body.content,
            ))
        }
        "git.conflict_action" => {
            let body: conflict::GitUiConflictActionRequest = decode(&params)?;
            let Some(args) = conflict::conflict_action_args(body.action.as_str()) else {
                return Err("invalid conflict action".to_string());
            };
            map_status(conflict::git_ui_conflict_action_blocking(body.cwd, args))
        }
        "git.cleanup_scan" => {
            let body: cleanup::GitUiCleanupQuery = decode(&params)?;
            let Some(root) = body.root.as_deref().or(body.cwd.as_deref()) else {
                return Err("root is required".to_string());
            };
            let (repos, truncated) = cleanup::git_cleanup_scan(root)?;
            Ok(json!({
                "root": expand_user_path_string(root),
                "repos": repos,
                "truncated": truncated,
            }))
        }
        "git.worktree_remove" => {
            let body: cleanup::GitUiWorktreeRemoveRequest = decode(&params)?;
            if !body.confirmed.unwrap_or(false) {
                return Err("worktree removal requires confirmation".to_string());
            }
            map_status(cleanup::git_ui_worktree_remove_blocking(
                body.cwd,
                body.path,
                body.force.unwrap_or(false),
            ))
        }
        "git.worktree_prune" => {
            let body: cleanup::GitUiWorktreePruneRequest = decode(&params)?;
            let mut args = vec![
                "worktree".to_string(),
                "prune".to_string(),
                "--verbose".to_string(),
            ];
            if body.dry_run.unwrap_or(false) {
                args.push("--dry-run".to_string());
            }
            if let Some(expire) = body.expire.as_deref() {
                let validated = safe_git_token(expire, "expire")?;
                args.push("--expire".to_string());
                args.push(validated.to_string());
            }
            map_status(cleanup::git_ui_worktree_prune_blocking(body.cwd, args))
        }
        other => Err(format!("unknown git-ui method: {other}")),
    }
}

/// Shared body of the socket dispatch helpers: strip the HTTP status the
/// payload fns carry and surface only the message on failure. The status
/// code is meaningless on the socket transport.
pub(crate) fn map_status(
    result: Result<Value, (axum::http::StatusCode, String)>,
) -> Result<Value, String> {
    result.map_err(|(_, message)| message)
}

fn decode<T: serde::de::DeserializeOwned>(params: &Value) -> Result<T, String> {
    serde_json::from_value(params.clone()).map_err(|err| format!("invalid parameters: {err}"))
}

fn optional_cwd(params: &Value) -> Result<String, String> {
    let query: GitUiCwdQuery = decode(params)?;
    query.cwd.ok_or_else(|| "cwd is required".to_string())
}

fn socket_branch_token(value: Option<&str>) -> Result<Option<String>, String> {
    match value.map(str::trim).filter(|v| !v.is_empty()) {
        Some(value) => Ok(Some(safe_git_token(value, "branch")?.to_string())),
        None => Ok(None),
    }
}

#[derive(Deserialize)]
pub(super) struct GitUiCwdQuery {
    pub(super) cwd: Option<String>,
}

#[derive(Deserialize)]
struct GitUiPathInfoQuery {
    cwd: String,
    path: String,
}

#[derive(Deserialize)]
struct GitUiPermalinkQuery {
    cwd: String,
    path: String,
}

#[derive(Deserialize)]
struct GitUiPathsRequest {
    cwd: String,
    paths: Vec<String>,
    confirmed: Option<bool>,
}

pub(super) fn git_json_error(status: StatusCode, error: impl Into<String>) -> Response {
    (status, Json(json!({ "error": error.into() }))).into_response()
}

#[allow(clippy::result_large_err)]
pub(super) fn required_cwd(cwd: Option<&str>) -> Result<String, Response> {
    cwd.map(str::to_string)
        .ok_or_else(|| git_json_error(StatusCode::BAD_REQUEST, "cwd is required"))
}

/// Validate + expand a cwd without spawning git. `git_ui_repo` adds a
/// `git rev-parse --show-toplevel` round trip whose only consumer-facing
/// effect here is the error message; the status call itself answers the
/// same errors, so /status answers with one fewer spawn.
pub(super) fn git_ui_cwd(cwd: &str) -> Result<String, String> {
    let validated = safe_git_token(cwd, "repository path")?;
    Ok(expand_user_path_string(validated))
}

pub(super) fn git_ui_repo(cwd: &str) -> Result<String, String> {
    let validated = safe_git_token(cwd, "repository path")?;
    let expanded = expand_user_path_string(validated);
    rev_parse_toplevel(&expanded)?;
    Ok(expanded)
}

/// Runs `git rev-parse --show-toplevel` in the expanded cwd, returning the root.
/// Kept local (not git_bin::rev_parse_toplevel) because its git_failure
/// stderr detail rides 400 responses; the shared helper only yields None.
fn rev_parse_toplevel(expanded: &str) -> Result<String, String> {
    let output = crate::git_bin::command()
        .arg("-C")
        .arg(expanded)
        .args(["rev-parse", "--show-toplevel"])
        .output()
        .map_err(|err| err.to_string())?;
    if !output.status.success() {
        return Err(git_failure(output, "git rev-parse"));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn git_repo_root(cwd: &str) -> Result<String, String> {
    let validated = safe_git_token(cwd, "repository path")?;
    let expanded = expand_user_path_string(validated);
    let root = rev_parse_toplevel(&expanded)?;
    if root.is_empty() {
        return Err("git repository root was empty".to_string());
    }
    Ok(root)
}

fn repo_relative_path(repo_root: &Path, cwd: &Path, file: &str) -> Result<String, String> {
    let full = cwd.join(file);
    let relative = full
        .strip_prefix(repo_root)
        .map_err(|_| "file is outside the git repository".to_string())?;
    let text = relative.to_string_lossy().replace('\\', "/");
    if text.is_empty() {
        Err("file path resolves to the repository root".to_string())
    } else {
        Ok(text)
    }
}

/// Validates a repo path and resolves it to (repo_root, repo-relative path).
fn repo_path_arg(cwd: &str, path: &str) -> Result<(String, String), (StatusCode, String)> {
    let path = safe_repo_path(path).map_err(|err| (StatusCode::BAD_REQUEST, err))?;
    let repo_root = git_repo_root(cwd).map_err(|err| (StatusCode::BAD_REQUEST, err))?;
    let repo_root_path = fs::canonicalize(&repo_root).unwrap_or_else(|_| PathBuf::from(&repo_root));
    let expanded_cwd_text = expand_user_path_string(cwd);
    let expanded_cwd =
        fs::canonicalize(&expanded_cwd_text).unwrap_or_else(|_| PathBuf::from(&expanded_cwd_text));
    let repo_path = repo_relative_path(&repo_root_path, &expanded_cwd, path)
        .map_err(|err| (StatusCode::BAD_REQUEST, err))?;
    Ok((repo_root, repo_path))
}

fn git_ui_path_info_blocking(
    cwd: String,
    path: String,
) -> Result<serde_json::Value, (StatusCode, String)> {
    let (repo_root, repo_path) = repo_path_arg(&cwd, &path)?;
    Ok(json!({ "repo_root": repo_root, "file": repo_path }))
}

async fn git_ui_path_info(
    State(state): State<WebState>,
    headers: HeaderMap,
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    Query(query): Query<GitUiPathInfoQuery>,
) -> Response {
    check_auth!(&state, &headers, remote);
    git_spawn(move || git_ui_path_info_blocking(query.cwd, query.path)).await
}

fn git_origin_or_upstream_remote(cwd: &str) -> Result<String, String> {
    if let Ok(remote_text) = git_ui_text(cwd, &["config", "--get", "remote.origin.url"]) {
        let remote = remote_text.trim().to_string();
        if !remote.is_empty() {
            return Ok(remote);
        }
    }
    let upstream = git_ui_text(
        cwd,
        &[
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
        ],
    )
    .map_err(|_| {
        "git remote origin is not configured and current branch has no upstream".to_string()
    })?;
    git_remote_url(cwd, upstream.trim()).ok_or_else(|| "git remote URL was not found".to_string())
}

fn normalize_git_remote_url(raw: &str) -> Option<String> {
    let mut value = raw.trim().to_string();
    if value.is_empty() {
        return None;
    }
    if !value.contains("://") {
        if let Some((left, path)) = value.split_once(':') {
            if let Some((_, host)) = left.rsplit_once('@') {
                value = format!("https://{host}/{path}");
            }
        }
    }
    if let Some(rest) = value.strip_prefix("ssh://") {
        value = format!("https://{}", rest.strip_prefix("git@").unwrap_or(rest));
    } else if let Some(rest) = value.strip_prefix("git+ssh://") {
        value = format!("https://{}", rest.strip_prefix("git@").unwrap_or(rest));
    }
    if !(value.starts_with("https://") || value.starts_with("http://")) {
        return None;
    }
    if let Some((scheme, rest)) = value.split_once("://") {
        let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
        let host = host.rsplit('@').next().unwrap_or(host);
        if host.trim().is_empty() || path.trim().is_empty() {
            return None;
        }
        value = format!("{scheme}://{host}/{path}");
    }
    while value.ends_with('/') {
        value.pop();
    }
    if value.ends_with(".git") {
        value.truncate(value.len() - 4);
    }
    while value.ends_with('/') {
        value.pop();
    }
    Some(value)
}

fn encode_git_permalink_path(path: &str) -> String {
    path.split('/')
        .map(encode_git_path_segment)
        .collect::<Vec<_>>()
        .join("/")
}

/// Percent-encode one path segment: every byte outside the unreserved
/// set is escaped, / included, so a whole value encoded this way is a
/// single query component (bitbucket's ?source= expects exactly that).
fn encode_git_query_component(value: &str) -> String {
    encode_git_path_segment(value)
}

fn encode_git_path_segment(segment: &str) -> String {
    let mut out = String::new();
    for byte in segment.as_bytes() {
        let ch = *byte as char;
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.' | '~') {
            out.push(ch);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn git_permalink_url(
    remote_url: &str,
    commit: &str,
    repo_path: &str,
) -> Result<(String, String), String> {
    let base = normalize_git_remote_url(remote_url)
        .ok_or_else(|| "remote URL is not a supported HTTP/SSH Git URL".to_string())?;
    let path = encode_git_permalink_path(repo_path);
    // Exact host match, not substring: a repo path like
    // example.com/github.com/team/repo must not pick the GitHub blob shape.
    let (url, service) = match git_remote_host(remote_url).as_deref() {
        Some("bitbucket.org") => (format!("{base}/src/{commit}/{path}"), "bitbucket"),
        Some("github.com") => (format!("{base}/blob/{commit}/{path}"), "github"),
        Some("gitlab.com") => (format!("{base}/-/blob/{commit}/{path}"), "gitlab"),
        _ => {
            return Err(
                "unsupported remote host for permalink; supported hosts are Bitbucket, GitHub, and GitLab"
                    .to_string(),
            )
        }
    };
    Ok((url, service.to_string()))
}

fn git_ui_permalink_blocking(
    cwd: String,
    path: String,
) -> Result<serde_json::Value, (StatusCode, String)> {
    let (repo_root, repo_path) = repo_path_arg(&cwd, &path)?;
    let commit = git_ui_text(&repo_root, &["rev-parse", "HEAD"])
        .map_err(|err| (StatusCode::BAD_GATEWAY, err))?
        .trim()
        .to_string();
    let object = format!("HEAD:{repo_path}");
    git_ui_text(&repo_root, &["cat-file", "-e", &object]).map_err(|_| {
        (
            StatusCode::BAD_REQUEST,
            "file is not present at HEAD; commit it before copying a permalink".to_string(),
        )
    })?;
    let remote =
        git_origin_or_upstream_remote(&repo_root).map_err(|err| (StatusCode::BAD_REQUEST, err))?;
    let (url, service) = git_permalink_url(&remote, &commit, &repo_path)
        .map_err(|err| (StatusCode::BAD_REQUEST, err))?;
    Ok(json!({
        "url": url,
        "service": service,
        "commit": commit,
        "file": repo_path,
        "remote_url": normalize_git_remote_url(&remote).unwrap_or(remote),
    }))
}

async fn git_ui_permalink(
    State(state): State<WebState>,
    headers: HeaderMap,
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    Query(query): Query<GitUiPermalinkQuery>,
) -> Response {
    check_auth!(&state, &headers, remote);
    git_spawn(move || git_ui_permalink_blocking(query.cwd, query.path)).await
}

pub(super) fn git_ui_output(cwd: &str, args: &[&str]) -> Result<std::process::Output, String> {
    let repo = git_ui_repo(cwd)?;
    crate::git_bin::command()
        .arg("-C")
        .arg(repo)
        .args(args)
        .output()
        .map_err(|err| err.to_string())
}

pub(super) fn git_ui_text(cwd: &str, args: &[&str]) -> Result<String, String> {
    let output = git_ui_output(cwd, args)?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    } else {
        Err(git_failure(output, args.first().copied().unwrap_or("git")))
    }
}

pub(super) fn git_ui_text_strings(cwd: &str, args: &[String]) -> Result<String, String> {
    let refs = args.iter().map(String::as_str).collect::<Vec<_>>();
    git_ui_text(cwd, &refs)
}

pub(super) fn safe_repo_path(path: &str) -> Result<&str, String> {
    let trimmed = path.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('/')
        || trimmed.split('/').any(|part| part == "..")
        || trimmed.contains('\0')
    {
        return Err("invalid repository path".to_string());
    }
    Ok(trimmed)
}

pub(super) fn safe_git_token<'a>(value: &'a str, label: &str) -> Result<&'a str, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.starts_with('-') || trimmed.contains('\0') {
        return Err(format!("invalid {label}"));
    }
    Ok(trimmed)
}

pub(super) struct LocalBranch {
    pub(super) name: String,
    pub(super) current: bool,
    pub(super) upstream: Option<String>,
    pub(super) pushed: bool,
}

pub(super) fn list_local_branches(cwd: &str) -> Result<Vec<LocalBranch>, String> {
    let remote_branches = git_ui_text(cwd, &["branch", "-r", "--format=%(refname:short)"])
        .unwrap_or_default()
        .lines()
        .filter_map(|line| {
            let name = line.trim();
            if name.is_empty() || name.ends_with("/HEAD") {
                return None;
            }
            Some(
                name.split_once('/')
                    .map(|(_, branch)| branch)
                    .unwrap_or(name)
                    .to_string(),
            )
        })
        .collect::<std::collections::HashSet<_>>();
    let text = git_ui_text(
        cwd,
        &[
            "branch",
            "--format=%(refname:short)%00%(HEAD)%00%(upstream:short)",
        ],
    )?;
    let branches = text
        .lines()
        .filter_map(|line| {
            let mut parts = line.split('\0');
            let name = parts.next()?.trim();
            if name.is_empty() {
                return None;
            }
            let current = parts.next() == Some("*");
            let upstream = parts
                .next()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_string);
            Some(LocalBranch {
                name: name.to_string(),
                current,
                pushed: upstream.is_some() || remote_branches.contains(name),
                upstream,
            })
        })
        .collect::<Vec<_>>();
    Ok(branches)
}

fn git_remote_url(cwd: &str, upstream: &str) -> Option<String> {
    let remote = upstream
        .split_once('/')
        .map(|(remote, _)| remote)
        .filter(|remote| !remote.trim().is_empty())
        .unwrap_or("origin");
    // Remote URLs are effectively immutable repo config and /status asks
    // on every drawer load. Cache per (cwd, remote) so repeated loads skip
    // the `git config` spawn. Only found URLs are cached: a miss (no remote
    // yet) stays uncached so `git remote add` is picked up on the next load.
    static REMOTE_URLS: std::sync::OnceLock<
        std::sync::Mutex<std::collections::HashMap<(String, String), String>>,
    > = std::sync::OnceLock::new();
    let cache = REMOTE_URLS.get_or_init(std::sync::Mutex::default);
    let key = (cwd.to_string(), remote.to_string());
    if let Ok(guard) = cache.lock() {
        if let Some(url) = guard.get(&key) {
            return Some(url.clone());
        }
    }
    let url = git_ui_text(cwd, &["config", "--get", &format!("remote.{remote}.url")])
        .ok()
        .map(|url| url.trim().to_string())
        .filter(|url| !url.is_empty());
    if let (Some(url), Ok(mut guard)) = (url.as_ref(), cache.lock()) {
        guard.insert(key, url.clone());
    }
    url
}

/// Remote refs for one remote, answered by a single `for-each-ref` spawn.
/// Replaces the per-question spawns (/status used to run symbolic-ref,
/// two rev-parse calls, plus branch-on-remote rev-parse on every load):
/// - default branch: the origin/HEAD symref target, falling back to
///   master/main when those tracking refs exist
/// - branch_on_remote: whether the checked-out branch has a tracking ref
///
/// A repo without the remote answers None; callers treat that as "no
/// default branch known, branch not pushed".
fn git_remote_refs_snapshot(cwd: &str, remote: &str, branch: &str) -> Option<RemoteRefsSnapshot> {
    let pattern = format!("refs/remotes/{remote}/");
    let head_ref = format!("refs/remotes/{remote}/HEAD");
    let output = git_ui_text(
        cwd,
        &[
            "for-each-ref",
            "--format=%(refname)%00%(symref)%00%(objectname)",
            &pattern,
        ],
    )
    .ok()?;
    // for-each-ref exits 0 with no output when the remote has no refs
    // (remote never added or never fetched). The old per-question spawns
    // failed there, so None keeps that observable behavior.
    output.lines().next()?;
    let mut snapshot = RemoteRefsSnapshot {
        default_branch: None,
        branch_on_remote: false,
    };
    let mut saw_master = false;
    let mut saw_main = false;
    for line in output.lines() {
        // Format is refname NUL symref NUL objectname; for-each-ref only
        // emits a non-empty symref for refs/remotes/<remote>/HEAD itself.
        let mut fields = line.splitn(3, '\u{0}');
        let (Some(refname), Some(symref), Some(_oid)) =
            (fields.next(), fields.next(), fields.next())
        else {
            continue;
        };
        if refname == head_ref {
            // Symref target is refs/remotes/<remote>/<branch>; strip the
            // prefix to keep the plain branch name the payload promises.
            if let Some(name) = symref
                .strip_prefix(&pattern)
                .filter(|name| !name.trim().is_empty())
            {
                snapshot.default_branch = Some(name.trim().to_string());
            }
            continue;
        }
        let Some(name) = refname.strip_prefix(&pattern) else {
            continue;
        };
        match name {
            "master" => saw_master = true,
            "main" => saw_main = true,
            _ => {}
        }
        if !branch.is_empty() && name == branch {
            snapshot.branch_on_remote = true;
        }
    }
    // The symref wins because the remote itself declared the default;
    // the master/main scan only answers when origin/HEAD is absent
    // (fetch without set-head never creates it).
    if snapshot.default_branch.is_none() {
        snapshot.default_branch = if saw_master {
            Some("master".to_string())
        } else if saw_main {
            Some("main".to_string())
        } else {
            None
        };
    }
    Some(snapshot)
}

/// Host of a normalized remote URL, lowercased. Exact host matching
/// (not substring sniffing) decides which forge-specific URL shape
/// applies, so a repo path containing "github.com/" cannot select the
/// GitHub PR shape for a different forge.
fn git_remote_host(remote_url: &str) -> Option<String> {
    let base = normalize_git_remote_url(remote_url)?;
    let uri: Uri = base.parse().ok()?;
    let host = uri.authority()?.host().to_ascii_lowercase();
    if host.is_empty() {
        return None;
    }
    Some(host)
}

/// Repo home, repo-branch-page, current-branch and PR-creation web URLs for
/// the git-ui status payload. One host table here replaces the client-side
/// URL shaping the desktop toast used to do (host substring sniffing plus
/// manual reassembly); TUI and mobile can read the same fields. Bitbucket
/// pins branches under /branch, every other forge uses /tree. Whether the PR
/// link is SHOWN (after a push) stays client-side: that is timing state,
/// not URL state.
fn git_web_urls_for_status(
    remote_url: Option<&str>,
    branch: &str,
    default_branch: Option<&str>,
    branch_on_remote: bool,
) -> (String, String, String, String) {
    let empty = (String::new(), String::new(), String::new(), String::new());
    let Some(raw) = remote_url.filter(|url| !url.trim().is_empty()) else {
        return empty;
    };
    let Some(base) = normalize_git_remote_url(raw) else {
        return empty;
    };
    let Some(host) = git_remote_host(raw) else {
        return empty;
    };
    let detached = branch.is_empty() || branch == "(detached)";
    let branch_url = |name: &str| {
        if host == "bitbucket.org" {
            format!("{base}/branch/{}", encode_git_permalink_path(name))
        } else {
            format!("{base}/tree/{}", encode_git_permalink_path(name))
        }
    };
    // The current branch opens its own page only when the remote has it;
    // a never-pushed branch falls back to the default branch so the
    // Repo button lands on the repo, not a 404.
    let repo_web_url = if !detached && branch_on_remote {
        branch_url(branch)
    } else {
        match default_branch.filter(|name| !name.trim().is_empty()) {
            Some(default) => branch_url(default),
            None => base.clone(),
        }
    };
    let branch_web_url = if detached {
        String::new()
    } else {
        branch_url(branch)
    };
    let pr_create_url = if detached
        || !branch_on_remote
        || Some(branch) == default_branch
        || !matches!(host.as_str(), "github.com" | "bitbucket.org")
    {
        String::new()
    } else if host == "github.com" {
        format!("{base}/pull/new/{}", encode_git_permalink_path(branch))
    } else {
        // The whole branch name is one query component here: slashes
        // stay escaped, unlike path segments where / separates.
        format!(
            "{base}/pull-requests/new?source={}",
            encode_git_query_component(branch)
        )
    };
    (repo_web_url, branch_web_url, pr_create_url, base)
}

struct RemoteRefsSnapshot {
    default_branch: Option<String>,
    branch_on_remote: bool,
}

impl PartialEq for RemoteRefsSnapshot {
    fn eq(&self, other: &Self) -> bool {
        self.default_branch == other.default_branch
            && self.branch_on_remote == other.branch_on_remote
    }
}

impl std::fmt::Debug for RemoteRefsSnapshot {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RemoteRefsSnapshot")
            .field("default_branch", &self.default_branch)
            .field("branch_on_remote", &self.branch_on_remote)
            .finish()
    }
}

fn git_status_blocking(cwd: String) -> Result<serde_json::Value, (StatusCode, String)> {
    // /status is the hottest git-ui endpoint (drawer open, refresh, every
    // mutation). git_ui_repo would add a rev-parse spawn just to validate
    // the cwd; the status call itself fails with the same not-a-repo error
    // vocabulary, so run everything against the expanded cwd directly.
    let repo = match git_ui_cwd(&cwd) {
        Ok(repo) => repo,
        Err(err) => return Err((StatusCode::BAD_REQUEST, err)),
    };
    let status = match git_ui_text(&repo, &["status", "--porcelain=v2", "--branch"]) {
        Ok(text) => text,
        // A non-git folder is a normal state the drawer and the rail ask
        // about on every boot (default folder, home). Answer it as a
        // payload, not an error status: browsers log 4xx fetches as console
        // errors, and the client parks the same shape from
        // markNoGitRepository (cleanup-only view, nogit rail tint).
        Err(err) if is_not_git_repository(&err) => {
            return Ok(json!({
                "state": "cleanup only",
                "repo_path": cwd,
                "branch": "No Git repository",
                "not_git_repository": true,
                "ahead": 0,
                "behind": 0,
                "upstream": "",
                "remote_url": null,
                "staged": [],
                "unstaged": [],
                "untracked": [],
                "conflicted": [],
                "stashes": [],
                "summaries": { "staged": [], "unstaged": [] },
                "warnings": [],
            }));
        }
        Err(err) => return Err((StatusCode::BAD_GATEWAY, err)),
    };
    let mut branch = String::new();
    let mut upstream = String::new();
    let mut ahead: usize = 0;
    let mut behind: usize = 0;
    let mut staged = Vec::new();
    let mut unstaged = Vec::new();
    let mut untracked = Vec::new();
    let mut conflicted = Vec::new();
    // Porcelain v2 branch header lines:
    //   # branch.oid <hash>
    //   # branch.head <branch>          (or "(detached)")
    //   # branch.upstream <upstream>    (only when an upstream is set)
    //   # branch.ab +<ahead> -<behind>  (only when an upstream is set)
    //
    // Entry lines are keyed by a leading type char:
    //   1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
    //   2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <R><score> <path>\t<oldpath>
    //   u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>   (unmerged)
    //   ? <path>                                                  (untracked)
    for line in status.lines() {
        if let Some(name) = line.strip_prefix("# branch.head ") {
            branch = name.to_string();
            continue;
        }
        if let Some(name) = line.strip_prefix("# branch.upstream ") {
            upstream = name.to_string();
            continue;
        }
        if let Some(rest) = line.strip_prefix("# branch.ab ") {
            let mut parts = rest.split_whitespace();
            if let Some(value) = parts.next().and_then(|v| v.strip_prefix('+')) {
                ahead = value.parse().unwrap_or(0);
            }
            if let Some(value) = parts.next().and_then(|v| v.strip_prefix('-')) {
                behind = value.parse().unwrap_or(0);
            }
            continue;
        }
        if line.starts_with('#') {
            continue;
        }
        match line.chars().next() {
            Some('?') => {
                if let Some(path) = line.strip_prefix("? ") {
                    untracked.push(path.to_string());
                }
            }
            Some('1') | Some('2') => {
                // 9 fixed fields for type 1, 10 for type 2 (extra <R><score> column);
                // the final field holds the path (type 2 also appends \t<oldpath>).
                let n = if line.starts_with('1') { 9 } else { 10 };
                let fields: Vec<&str> = line.splitn(n, ' ').collect();
                if fields.len() < n {
                    continue;
                }
                let xy = fields[1].as_bytes();
                if xy.len() >= 2 {
                    let path_field = fields[n - 1];
                    let path = path_field.split('\t').next().unwrap_or(path_field);
                    let (x, y) = (xy[0] as char, xy[1] as char);
                    // Porcelain v2 uses '.' for unmodified where v1 used ' '.
                    let is_change = |c: char| !matches!(c, ' ' | '.');
                    if matches!((x, y), ('U', _) | (_, 'U') | ('A', 'A') | ('D', 'D')) {
                        conflicted.push(path.to_string());
                    } else {
                        if is_change(x) {
                            staged.push(path.to_string());
                        }
                        if is_change(y) {
                            unstaged.push(path.to_string());
                        }
                    }
                }
            }
            Some('u') => {
                let fields: Vec<&str> = line.splitn(11, ' ').collect();
                if let Some(path) = fields.get(10) {
                    conflicted.push(path.to_string());
                }
            }
            _ => {}
        }
    }
    let mut warnings: Vec<String> = Vec::new();
    let stashes = match git_ui_text(&repo, &["stash", "list", "--format=%gd"]) {
        Ok(text) => text.lines().count(),
        Err(err) => {
            warnings.push(format!("stash list failed: {err}"));
            0
        }
    };
    let staged_summaries = match git_ui_text(&repo, &["diff", "--numstat", "--cached"]) {
        Ok(text) => diff::parse_numstat(&text),
        Err(err) => {
            warnings.push(format!("staged numstat failed: {err}"));
            serde_json::Map::new()
        }
    };
    let unstaged_summaries = match git_ui_text(&repo, &["diff", "--numstat"]) {
        Ok(text) => diff::parse_numstat(&text),
        Err(err) => {
            warnings.push(format!("unstaged numstat failed: {err}"));
            serde_json::Map::new()
        }
    };
    let remote_url = git_remote_url(&repo, &upstream);
    // The toast PR button and the repo-web button need the remote
    // default branch, whether this branch exists on the remote, and the
    // web/PR URLs. One for-each-ref spawn answers the first two from
    // local tracking refs; no network runs during /status.
    let status_remote = upstream
        .split_once('/')
        .map(|(remote, _)| remote)
        .filter(|remote| !remote.trim().is_empty())
        .unwrap_or("origin")
        .to_string();
    let refs = git_remote_refs_snapshot(&repo, &status_remote, &branch);
    let default_branch = refs
        .as_ref()
        .and_then(|snapshot| snapshot.default_branch.clone());
    let branch_on_remote = refs
        .as_ref()
        .is_some_and(|snapshot| snapshot.branch_on_remote);
    let (repo_web_url, branch_web_url, pr_create_url, repo_home_url) = git_web_urls_for_status(
        remote_url.as_deref(),
        &branch,
        default_branch.as_deref(),
        branch_on_remote,
    );
    let state_name = if !conflicted.is_empty() {
        "conflicts"
    } else if staged.is_empty() && unstaged.is_empty() && untracked.is_empty() {
        "clean"
    } else {
        "dirty"
    };
    Ok(json!({
        "repo_path": repo,
        "branch": branch,
        "upstream": upstream,
        "remote_url": remote_url,
        "default_branch": default_branch,
        "branch_on_remote": branch_on_remote,
        "repo_web_url": repo_web_url,
        "repo_home_url": repo_home_url,
        "branch_web_url": branch_web_url,
        "pr_create_url": pr_create_url,
        "ahead": ahead,
        "behind": behind,
        "state": state_name,
        "staged": staged,
        "unstaged": unstaged,
        "untracked": untracked,
        "conflicted": conflicted,
        "summaries": {
            "staged": staged_summaries,
            "unstaged": unstaged_summaries,
        },
        "stashes": stashes,
        "warnings": warnings,
    }))
}

/// Rail tint per workspace: the same repo state the full status derives,
/// from a single `git status --porcelain=v2 --branch` per unique cwd.
/// The rail only colors a button, so the payload carries just state plus
/// the non-git marker and the branch name; file lists, numstat summaries
/// and stash counts stay in the full /status payload the drawer loads.
/// Duplicated cwds (several workspaces on one checkout) share one spawn.
fn git_rail_status_blocking(cwds: Vec<GitUiRailStatusItem>) -> Vec<serde_json::Value> {
    // One spawn per UNIQUE cwd, capped at 8 threads: 50 worktrees must
    // not fork-bomb, and the single-cwd case stays one spawn, one thread.
    // Results land in per-chunk slots so threads never share mutable state.
    let items: Vec<GitUiRailStatusItem> = cwds
        .into_iter()
        .filter(|item| !item.cwd.trim().is_empty())
        .collect();
    let mut unique: Vec<String> = Vec::new();
    let mut first_seen: std::collections::HashSet<&str> = std::collections::HashSet::new();
    for item in &items {
        if first_seen.insert(item.cwd.as_str()) {
            unique.push(item.cwd.clone());
        }
    }
    let rail_status = |cwd: &str| -> serde_json::Value {
        let status = match git_ui_text(cwd, &["status", "--porcelain=v2", "--branch"]) {
            Ok(text) => text,
            // Same contract as git_status_blocking: a non-git folder is
            // a normal rail state, not an error the client logs as 4xx.
            Err(err) if is_not_git_repository(&err) => {
                return json!({
                    "cwd": cwd,
                    "state": "cleanup only",
                    "not_git_repository": true,
                })
            }
            Err(_) => return json!({ "cwd": cwd, "state": "unknown" }),
        };
        json!({
            "cwd": cwd,
            "branch": rail_branch_from_status(&status),
            "state": rail_state_from_status(&status),
        })
    };
    let mut computed: Vec<Option<serde_json::Value>> = vec![None; unique.len()];
    let chunk = unique.len().div_ceil(8);
    std::thread::scope(|scope| {
        for (cwds, slots) in unique.chunks(chunk).zip(computed.chunks_mut(chunk)) {
            scope.spawn(move || {
                for (cwd, slot) in cwds.iter().zip(slots.iter_mut()) {
                    *slot = Some(rail_status(cwd));
                }
            });
        }
    });
    // Duplicate cwds (several workspaces on one checkout) reuse the
    // computed payload with their own workspace_id echoed back, in the
    // caller's original order: no map iteration order leaks into the
    // response array.
    rail_status_reassemble(items, &unique, &computed)
}

/// Reassemble the per-item response from the per-unique-cwd payloads:
/// caller order preserved, duplicate cwds echo their own workspace_id.
/// A bookkeeping mismatch (an item missing from the unique list, or a
/// computed slot that never filled) degrades that one item to unknown
/// instead of panicking; unique and computed derive from the same items
/// pass in the live handler, so the mismatch arms only guard future
/// edits. Split out so the degrade contract is testable directly.
fn rail_status_reassemble(
    items: Vec<GitUiRailStatusItem>,
    unique: &[String],
    computed: &[Option<serde_json::Value>],
) -> Vec<serde_json::Value> {
    items
        .into_iter()
        .map(|item| {
            // position() over a short unique list is cheap next to the git
            // spawn it feeds.
            let Some(idx) = unique.iter().position(|cwd| cwd == &item.cwd) else {
                return json!({ "workspace_id": item.workspace_id, "cwd": item.cwd, "state": "unknown" });
            };
            let Some(base) = computed.get(idx).and_then(|slot| slot.clone()) else {
                return json!({ "workspace_id": item.workspace_id, "cwd": item.cwd, "state": "unknown" });
            };
            let mut status = base;
            status["workspace_id"] = item.workspace_id.clone().into();
            status
        })
        .collect()
}

/// Dirty/conflicts/clean derivation from porcelain v2 output, shared by
/// the rail endpoint. Conflict rows outrank dirty for the red tint, same
/// order the full status applies. XY is AA/DD (both-added/deleted) or any
/// U combination; `u ` rows are unmerged.
fn rail_state_from_status(status: &str) -> &'static str {
    let mut conflicted = false;
    let mut has_changes = false;
    for line in status.lines() {
        if line.starts_with('#') {
            continue;
        }
        // ? entries are untracked; 1/2/u entries are conflicts or
        // staged/unstaged changes. Any entry at all means not clean.
        match line.chars().next() {
            Some('u') => {
                conflicted = true;
                has_changes = true;
            }
            Some('?') | Some('1') | Some('2') => {
                has_changes = true;
                let fields: Vec<&str> = line.splitn(3, ' ').collect();
                if matches!(fields.get(1), Some(xy)
                    if xy.starts_with('U')
                        || xy.ends_with('U')
                        || *xy == "AA"
                        || *xy == "DD")
                {
                    conflicted = true;
                }
            }
            _ => {}
        }
    }
    if conflicted {
        "conflicts"
    } else if has_changes {
        "dirty"
    } else {
        "clean"
    }
}

fn rail_branch_from_status(status: &str) -> &str {
    status
        .lines()
        .find_map(|line| line.strip_prefix("# branch.head "))
        .unwrap_or("")
}

#[derive(Deserialize)]
struct GitUiRailStatusRequest {
    workspaces: Vec<GitUiRailStatusItem>,
}

#[derive(Deserialize)]
struct GitUiRailStatusItem {
    workspace_id: Option<String>,
    cwd: String,
}

async fn git_ui_rail_status(
    State(state): State<WebState>,
    headers: HeaderMap,
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    Json(body): Json<GitUiRailStatusRequest>,
) -> Response {
    check_auth!(&state, &headers, remote);
    match tokio::task::spawn_blocking(move || git_rail_status_blocking(body.workspaces)).await {
        Ok(items) => Json(json!({ "items": items })).into_response(),
        Err(err) => git_json_error(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

async fn git_ui_status(
    State(state): State<WebState>,
    headers: HeaderMap,
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    Query(query): Query<GitUiCwdQuery>,
) -> Response {
    check_auth!(&state, &headers, remote);
    let cwd = match required_cwd(query.cwd.as_deref()) {
        Ok(cwd) => cwd,
        Err(response) => return response,
    };
    git_spawn(move || git_status_blocking(cwd)).await
}

fn git_ui_paths(body: &GitUiPathsRequest) -> Result<Vec<&str>, String> {
    if body.paths.is_empty() {
        return Err("paths are required".to_string());
    }
    body.paths.iter().map(|path| safe_repo_path(path)).collect()
}

fn git_ui_stage_blocking(
    cwd: String,
    paths: Vec<String>,
) -> Result<serde_json::Value, (StatusCode, String)> {
    let mut args = vec!["add".to_string(), "--".to_string()];
    args.extend(paths);
    match git_ui_text_strings(&cwd, &args) {
        Ok(_) => Ok(json!({ "ok": true })),
        Err(err) => Err((StatusCode::BAD_GATEWAY, err)),
    }
}

/// Parses and validates GitUiPathsRequest paths into owned strings.
// Response-as-Err matches the sibling validators (file.rs, log.rs).
#[allow(clippy::result_large_err)]
fn stage_paths(body: &GitUiPathsRequest) -> Result<Vec<String>, Response> {
    match git_ui_paths(body) {
        Ok(paths) => Ok(paths.into_iter().map(|p| p.to_string()).collect()),
        Err(err) => Err(git_json_error(StatusCode::BAD_REQUEST, err)),
    }
}

async fn git_ui_stage(
    State(state): State<WebState>,
    headers: HeaderMap,
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    Json(body): Json<GitUiPathsRequest>,
) -> Response {
    check_auth!(&state, &headers, remote);
    let paths = match stage_paths(&body) {
        Ok(paths) => paths,
        Err(response) => return response,
    };
    let cwd = body.cwd;
    git_spawn(move || git_ui_stage_blocking(cwd, paths)).await
}

fn git_ui_unstage_blocking(
    cwd: String,
    paths: Vec<String>,
) -> Result<serde_json::Value, (StatusCode, String)> {
    let mut args = vec![
        "restore".to_string(),
        "--staged".to_string(),
        "--".to_string(),
    ];
    args.extend(paths);
    match git_ui_text_strings(&cwd, &args) {
        Ok(_) => Ok(json!({ "ok": true })),
        Err(err) => Err((StatusCode::BAD_GATEWAY, err)),
    }
}

async fn git_ui_unstage(
    State(state): State<WebState>,
    headers: HeaderMap,
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    Json(body): Json<GitUiPathsRequest>,
) -> Response {
    check_auth!(&state, &headers, remote);
    let paths = match stage_paths(&body) {
        Ok(paths) => paths,
        Err(response) => return response,
    };
    let cwd = body.cwd;
    git_spawn(move || git_ui_unstage_blocking(cwd, paths)).await
}

fn git_ui_discard_blocking(
    cwd: String,
    paths: Vec<String>,
) -> Result<serde_json::Value, (StatusCode, String)> {
    let repo = match git_ui_repo(&cwd) {
        Ok(repo) => repo,
        Err(err) => return Err((StatusCode::BAD_REQUEST, err)),
    };
    for path in &paths {
        let tracked = git_ui_output(&repo, &["ls-files", "--error-unmatch", "--", path])
            .is_ok_and(|output| output.status.success());
        if tracked {
            if let Err(err) = git_ui_text(
                &repo,
                &[
                    "restore",
                    "--source=HEAD",
                    "--staged",
                    "--worktree",
                    "--",
                    path,
                ],
            ) {
                return Err((StatusCode::BAD_GATEWAY, err));
            }
            // Folders can also contain untracked leftovers that restore ignores.
            if Path::new(&repo).join(path).is_dir() {
                if let Err(err) = git_ui_text(&repo, &["clean", "-fd", "--", path]) {
                    return Err((StatusCode::BAD_GATEWAY, err));
                }
            }
        } else {
            let full = Path::new(&repo).join(path);
            if full.is_dir() {
                if let Err(err) = fs::remove_dir_all(&full) {
                    return Err((StatusCode::BAD_GATEWAY, err.to_string()));
                }
            } else if full.exists() && fs::remove_file(&full).is_err() {
                return Err((
                    StatusCode::BAD_GATEWAY,
                    "failed to remove untracked file".to_string(),
                ));
            }
        }
    }
    Ok(json!({ "ok": true }))
}

async fn git_ui_discard(
    State(state): State<WebState>,
    headers: HeaderMap,
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    Json(body): Json<GitUiPathsRequest>,
) -> Response {
    check_auth!(&state, &headers, remote);
    if !body.confirmed.unwrap_or(false) {
        return git_json_error(StatusCode::BAD_REQUEST, "discard requires confirmation");
    }
    let paths = match stage_paths(&body) {
        Ok(paths) => paths,
        Err(response) => return response,
    };
    let cwd = body.cwd;
    git_spawn(move || git_ui_discard_blocking(cwd, paths)).await
}

#[cfg(test)]
mod tests {
    use super::branch::*;
    use super::cleanup::*;
    use super::conflict::*;
    use super::diff::*;
    use super::file::*;
    use super::log::*;
    use super::stash::*;
    use super::*;
    use crate::{
        AuthConfig, BackendMode, JcodeDetectionVariant, LogLevel, NoSleepState,
        RuntimeServerSettings,
    };
    use axum::body::to_bytes;
    use serde_json::Value;
    use std::collections::HashMap;
    use std::collections::HashSet;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn query() -> GitUiDiffQuery {
        GitUiDiffQuery {
            cwd: None,
            scope: None,
            file: None,
            base: None,
            target: None,
            merge_base: None,
            context: None,
            layout: None,
            q: None,
        }
    }

    fn test_state() -> WebState {
        let bind = "127.0.0.1:8787".parse::<SocketAddr>().unwrap();
        let (rebind_tx, _) = tokio::sync::watch::channel(crate::ListenEndpoint {
            bind,
            tls_mode: crate::TlsMode::Auto,
        });
        let (settings_tx, _) = tokio::sync::broadcast::channel(16);
        let (notes_tx, _) = tokio::sync::broadcast::channel(16);
        WebState {
            api_socket: None,
            client_socket: None,
            session_name: None,
            backend_mode: BackendMode::ExternalHerdr,
            _builtin_backend: None,
            builtin_sessions: Arc::new(Mutex::new(HashMap::new())),
            closed_builtin_sessions: Arc::new(Mutex::new(HashSet::new())),
            promoted_temporary_tabs: Arc::new(Mutex::new(HashMap::new())),
            builtin_start_lock: Arc::new(Mutex::new(())),
            herdr_install_cache: Arc::new(Mutex::new(None)),
            herdr_bin: "herdr".to_string(),
            auth: Arc::new(Mutex::new(AuthConfig {
                user: None,
                password: None,
                localhost_no_auth: true,
                sessions: vec![crate::auth::SessionRecord {
                    token: "token".to_string(),
                    expires_at: crate::auth::never_expires_at(),
                }],
                sessions_rev: 1,
                session_expiration_minutes: crate::auth::DEFAULT_SESSION_EXPIRATION_MINUTES,
            })),
            worktree_list_cache: Arc::new(crate::WorktreeListCache::default()),
            login_limiter: Arc::new(crate::auth::LoginRateLimiter::new()),
            server_settings: Arc::new(Mutex::new(RuntimeServerSettings {
                bind,
                tls_mode: crate::TlsMode::Auto,
                user: None,
                password: None,
                localhost_no_auth: true,
                session_expiration_minutes: crate::auth::DEFAULT_SESSION_EXPIRATION_MINUTES,
                no_sleep_auto_cooldown_seconds: 60,
                backend_mode: BackendMode::ExternalHerdr,
                builtin_shell: None,
                default_folder: std::env::temp_dir().to_string_lossy().to_string(),
                builtin_backend_enabled: true,
                external_herdr_backend_enabled: true,
                jcode_detection_variant: JcodeDetectionVariant::default(),
                log_level: LogLevel::default(),
                lsp: crate::lsp::LspSettings::default(),
                recent_workspaces: Vec::new(),
            })),
            no_sleep: Arc::new(Mutex::new(NoSleepState::default())),
            rebind_tx,
            settings_tx,
            notes: Arc::new(Mutex::new(crate::notes::NotesState::default())),
            notes_tx,
            panes_store: crate::workspace_panes_store::PanesStore::new(),
            workspace_orders: Arc::new(Mutex::new(HashMap::new())),
            lsp: Arc::new(crate::lsp::LspRegistry::new(Default::default())),
            terminal_hub: Arc::new(crate::terminal_hub::TerminalHub::new()),
        }
    }

    async fn response_json(response: Response) -> Value {
        let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
        serde_json::from_slice(&bytes).unwrap()
    }

    fn canonical_path_string(path: impl AsRef<Path>) -> String {
        fs::canonicalize(path.as_ref())
            .unwrap_or_else(|_| path.as_ref().to_path_buf())
            .to_string_lossy()
            .to_string()
    }

    fn canonical_optional_path_string(path: Option<&str>) -> Option<String> {
        path.map(canonical_path_string)
    }

    fn remote() -> SocketAddr {
        "127.0.0.1:1234".parse().unwrap()
    }

    struct TempRepo {
        path: PathBuf,
    }

    impl TempRepo {
        fn new() -> Self {
            static NEXT_REPO_ID: AtomicU64 = AtomicU64::new(0);
            let path = std::env::temp_dir().join(format!(
                "herdr-webui-git-ui-test-{}-{}-{}",
                std::process::id(),
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos(),
                NEXT_REPO_ID.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(&path).unwrap();
            let repo = Self { path };
            repo.git(&["init"]);
            repo.git(&["checkout", "-b", "main"]);
            repo.git(&["config", "user.email", "test@example.com"]);
            repo.git(&["config", "user.name", "Test User"]);
            repo
        }

        fn write(&self, path: &str, content: &str) {
            let full = self.path.join(path);
            if let Some(parent) = full.parent() {
                fs::create_dir_all(parent).unwrap();
            }
            fs::write(full, content).unwrap();
        }

        fn git(&self, args: &[&str]) -> String {
            let output = crate::git_bin::command()
                .current_dir(&self.path)
                .args(args)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "git {:?} failed: {}",
                args,
                String::from_utf8_lossy(&output.stderr)
            );
            String::from_utf8_lossy(&output.stdout).to_string()
        }

        fn commit_initial(&self) {
            self.write("tracked.txt", "one\n");
            self.git(&["add", "."]);
            self.git(&["commit", "-m", "initial"]);
        }
    }

    impl Drop for TempRepo {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    #[test]
    fn rail_status_derives_states_with_one_spawn_per_cwd() {
        let repo = TempRepo::new();
        repo.commit_initial();
        repo.write("tracked.txt", "two\n"); // working-tree edit makes it dirty
        let cwd = repo.path.to_str().unwrap().to_string();
        let clean = TempRepo::new();
        clean.commit_initial();
        let clean_cwd = clean.path.to_str().unwrap().to_string();

        // Clean repo, dirty repo, non-git folder, duplicated cwd.
        // A real non-git folder: "cannot change to" is a different error
        // than "not a git repository", so the fixture must be a dir that
        // exists but has no .git.
        let plain = std::env::temp_dir().join(format!(
            "herdr-webui-rail-plain-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&plain).unwrap();
        let items = vec![
            GitUiRailStatusItem {
                workspace_id: Some("clean".to_string()),
                cwd: clean_cwd,
            },
            GitUiRailStatusItem {
                workspace_id: Some("dirty".to_string()),
                cwd: cwd.clone(),
            },
            GitUiRailStatusItem {
                workspace_id: Some("nogit".to_string()),
                cwd: plain.to_string_lossy().to_string(),
            },
            GitUiRailStatusItem {
                workspace_id: Some("dup".to_string()),
                cwd: cwd.clone(),
            },
        ];
        let out = git_rail_status_blocking(items);
        fs::remove_dir_all(&plain).unwrap();

        assert_eq!(out.len(), 4);
        assert_eq!(out[0]["state"].as_str().unwrap(), "clean");
        assert_eq!(out[1]["state"].as_str().unwrap(), "dirty");
        assert_eq!(out[1]["branch"].as_str().unwrap(), "main");
        assert_eq!(out[2]["state"].as_str().unwrap(), "cleanup only");
        assert!(out[2]["not_git_repository"].as_bool().unwrap());
        // The duplicate answers the SAME derived state with its own id,
        // not a dedupe marker the rail cannot tint by.
        assert_eq!(out[3]["state"].as_str().unwrap(), "dirty");
        assert_eq!(out[3]["workspace_id"].as_str().unwrap(), "dup");
    }

    #[test]
    fn rail_status_reassemble_degrades_bookkeeping_mismatches_per_item() {
        // The reassembly arms the live handler can never hit (unique and
        // computed derive from the same items pass) still carry a
        // contract: a future edit that breaks the pairing must degrade
        // that one item to unknown, never panic, never reorder, never
        // drop a workspace_id.
        let mk = |id: &str, cwd: &str| GitUiRailStatusItem {
            workspace_id: Some(id.to_string()),
            cwd: cwd.to_string(),
        };
        let unique = vec!["/repo/a".to_string(), "/repo/b".to_string()];
        let computed = vec![
            Some(json!({ "cwd": "/repo/a", "state": "clean" })),
            None, // bookkeeping hole: the second slot never filled
        ];
        let items = vec![
            mk("ok", "/repo/a"),
            mk("hole", "/repo/b"),
            mk("unlisted", "/repo/c"),
        ];
        let out = rail_status_reassemble(items, &unique, &computed);

        assert_eq!(out.len(), 3);
        // healthy pairing echoes the payload with its own id
        assert_eq!(out[0]["workspace_id"].as_str().unwrap(), "ok");
        assert_eq!(out[0]["state"].as_str().unwrap(), "clean");
        // unfilled slot -> unknown, id preserved
        assert_eq!(out[1]["workspace_id"].as_str().unwrap(), "hole");
        assert_eq!(out[1]["state"].as_str().unwrap(), "unknown");
        // cwd missing from the unique list entirely -> unknown too
        assert_eq!(out[2]["workspace_id"].as_str().unwrap(), "unlisted");
        assert_eq!(out[2]["state"].as_str().unwrap(), "unknown");
    }

    #[test]
    fn rail_status_unknown_states_never_reorder_or_lose_ids() {
        // Two degrades the threaded handler must survive without panicking
        // or dropping an id: a cwd git cannot even enter (missing dir, so
        // the spawn fails with something other than "not a git
        // repository"), and an empty cwd, which the filter drops before
        // the spawn so the rail never tints an entry for a phantom dir.
        let missing = std::env::temp_dir().join(format!(
            "herdr-webui-rail-missing-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos(),
        ));
        let items = vec![
            GitUiRailStatusItem {
                workspace_id: Some("gone".to_string()),
                cwd: missing.to_string_lossy().to_string(),
            },
            GitUiRailStatusItem {
                workspace_id: Some("phantom".to_string()),
                cwd: String::new(),
            },
        ];
        let out = git_rail_status_blocking(items);

        // the empty cwd never reaches git; only the missing dir answers,
        // as unknown (not the not-git "cleanup only" state: the error is
        // a spawn failure, not the repository probe).
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["workspace_id"].as_str().unwrap(), "gone");
        assert_eq!(out[0]["state"].as_str().unwrap(), "unknown");
    }

    #[test]
    fn rail_status_multi_cwd_keeps_caller_order_across_chunk_boundary() {
        // 9 unique cwds crosses the 8-slot chunking (div_ceil(8) -> 2
        // chunks), the reassembly must still answer in caller order with
        // each item echoing its own workspace_id. One cwd is a non-git
        // dir: it must degrade per item, never reorder or fail the call.
        let mut repos = Vec::new();
        for i in 0..8 {
            let repo = TempRepo::new();
            repo.commit_initial();
            repos.push((format!("w{i}"), repo));
        }
        let plain = std::env::temp_dir().join(format!(
            "herdr-webui-rail-multi-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&plain).unwrap();
        let items: Vec<GitUiRailStatusItem> = repos
            .iter()
            .map(|(id, repo)| GitUiRailStatusItem {
                workspace_id: Some(id.clone()),
                cwd: repo.path.to_string_lossy().to_string(),
            })
            .chain(std::iter::once(GitUiRailStatusItem {
                workspace_id: Some("plain".to_string()),
                cwd: plain.to_string_lossy().to_string(),
            }))
            .collect();
        let out = git_rail_status_blocking(items);
        fs::remove_dir_all(&plain).unwrap();

        assert_eq!(out.len(), 9);
        for (i, entry) in out.iter().take(8).enumerate() {
            assert_eq!(entry["workspace_id"].as_str().unwrap(), format!("w{i}"));
            assert_eq!(entry["state"].as_str().unwrap(), "clean");
        }
        // the non-git item stays LAST even though thread scheduling is
        // unordered: caller order, not completion order
        assert_eq!(out[8]["workspace_id"].as_str().unwrap(), "plain");
        assert_eq!(out[8]["state"].as_str().unwrap(), "cleanup only");
        assert!(out[8]["not_git_repository"].as_bool().unwrap());
    }

    #[test]
    fn rail_status_flags_conflicts() {
        // Porcelain parse through the real helper: an unmerged `u ` row
        // must outrank dirty, AA/DD both-sides rows count as conflicts too.
        let conflicted =
            "# branch.oid abc\n# branch.head main\n1 .M N... 0 file.txt\nu UU N... 0 both.txt\n";
        assert_eq!(rail_state_from_status(conflicted), "conflicts");
        let both_added = "# branch.head main\n2 AA N... 0 0 0 x y rz both.txt\torig.txt\n";
        assert_eq!(rail_state_from_status(both_added), "conflicts");
        let dirty = "# branch.head main\n1 .M N... 0 file.txt\n";
        assert_eq!(rail_state_from_status(dirty), "dirty");
        let untracked_only = "# branch.head main\n? new.txt\n";
        assert_eq!(rail_state_from_status(untracked_only), "dirty");
        let clean = "# branch.oid abc\n# branch.head main\n# branch.upstream origin/main\n";
        assert_eq!(rail_state_from_status(clean), "clean");
    }

    #[test]
    fn rejects_unsafe_repo_paths() {
        assert!(safe_repo_path("src/main.rs").is_ok());
        assert_eq!(safe_repo_path(" src/main.rs ").unwrap(), "src/main.rs");
        assert!(safe_repo_path("../secret").is_err());
        assert!(safe_repo_path("src/../secret").is_err());
        assert!(safe_repo_path("/tmp/secret").is_err());
        assert!(safe_repo_path("").is_err());
        assert!(safe_repo_path("src\0secret").is_err());
    }

    #[test]
    fn repo_relative_path_preserves_nested_browser_context() {
        let repo = Path::new("/tmp/example-repo");
        let nested_cwd = repo.join("src/ui");
        assert_eq!(
            repo_relative_path(repo, &nested_cwd, "history.rs").unwrap(),
            "src/ui/history.rs"
        );
        assert!(repo_relative_path(repo, Path::new("/tmp/other"), "file.rs").is_err());
    }

    #[test]
    fn normalizes_git_remote_urls_for_permalinks() {
        assert_eq!(
            normalize_git_remote_url("git@bitbucket.org:team/repo.git").as_deref(),
            Some("https://bitbucket.org/team/repo")
        );
        assert_eq!(
            normalize_git_remote_url("ssh://git@bitbucket.org/team/repo.git").as_deref(),
            Some("https://bitbucket.org/team/repo")
        );
        assert_eq!(
            normalize_git_remote_url("https://user@github.com/team/repo.git/").as_deref(),
            Some("https://github.com/team/repo")
        );
        assert!(normalize_git_remote_url("/Users/me/repo").is_none());
    }

    #[test]
    fn git_remote_url_caches_found_urls_per_cwd() {
        // /status asks for the remote URL on every drawer load; the cache
        // must serve the second call without re-reading git config. Removing
        // the remote after the first lookup proves the answer came from the
        // cache, and a fresh repo (different cwd key) must not inherit it.
        let repo = TempRepo::new();
        repo.commit_initial();
        let cwd = repo.path.to_str().unwrap().to_string();
        let url = "https://example.com/team/repo.git";
        repo.git(&["remote", "add", "origin", url]);
        assert_eq!(git_remote_url(&cwd, "origin/main").as_deref(), Some(url));
        repo.git(&["remote", "remove", "origin"]);
        assert_eq!(
            git_remote_url(&cwd, "origin/main").as_deref(),
            Some(url),
            "the second lookup is served from the cache, not git config"
        );
        let other = TempRepo::new();
        other.commit_initial();
        let other_cwd = other.path.to_str().unwrap().to_string();
        assert_eq!(
            git_remote_url(&other_cwd, "origin/main"),
            None,
            "a repo without the remote still answers uncached"
        );
    }

    #[test]
    fn remote_refs_snapshot_prefers_head_symref_then_master_main() {
        // origin/HEAD first (the remote itself tells us the default), then
        // the master/main remote-tracking refs. A bare repo with no remote
        // answers None. Fetch creates the tracking ref; set-head pins
        // origin/HEAD onto it.
        let repo = TempRepo::new();
        repo.commit_initial();
        let cwd = repo.path.to_str().unwrap().to_string();
        repo.git(&["remote", "add", "origin", repo.path.to_str().unwrap()]);
        repo.git(&["fetch", "origin", "--quiet"]);
        repo.git(&["remote", "set-head", "origin", "main"]);
        let snapshot = git_remote_refs_snapshot(&cwd, "origin", "main");
        assert_eq!(
            snapshot
                .as_ref()
                .and_then(|snapshot| snapshot.default_branch.as_deref()),
            Some("main"),
            "origin/HEAD answers the symbolic ref path"
        );
        assert_eq!(
            snapshot.as_ref().map(|snapshot| snapshot.branch_on_remote),
            Some(true),
            "the fetched tracking ref marks main as pushed"
        );

        let fresh = TempRepo::new();
        fresh.commit_initial();
        let fresh_cwd = fresh.path.to_str().unwrap().to_string();
        assert_eq!(
            git_remote_refs_snapshot(&fresh_cwd, "origin", "main"),
            None,
            "a repo with no remote answers None"
        );
    }

    #[test]
    fn remote_refs_snapshot_falls_back_to_tracking_refs() {
        // No origin/HEAD (fetch alone never creates it), so the fallback
        // scans the for-each-ref output for origin/master then origin/main;
        // only origin/main exists.
        let repo = TempRepo::new();
        repo.commit_initial();
        repo.git(&["remote", "add", "origin", repo.path.to_str().unwrap()]);
        repo.git(&["fetch", "origin", "--quiet"]);
        let cwd = repo.path.to_str().unwrap().to_string();
        let snapshot = git_remote_refs_snapshot(&cwd, "origin", "no-such-branch");
        assert_eq!(
            snapshot
                .as_ref()
                .and_then(|snapshot| snapshot.default_branch.as_deref()),
            Some("main"),
            "without origin/HEAD the master/main fallback finds the ref"
        );
        assert_eq!(
            snapshot.as_ref().map(|snapshot| snapshot.branch_on_remote),
            Some(false),
            "a branch the remote never saw is not on it"
        );
    }

    #[test]
    fn web_urls_track_the_forge_host_and_pushed_state() {
        // Host shapes: bitbucket /branch, github /tree, github PR /pull/new,
        // bitbucket PR query, gitlab gets repo+branch but no PR URL, and
        // a repo whose path contains a forge name must not trip host
        // sniffing (exact host match only).
        let (repo, branch, pr, home) = git_web_urls_for_status(
            Some("git@bitbucket.org:team/repo.git"),
            "feature x",
            Some("main"),
            true,
        );
        assert_eq!(repo, "https://bitbucket.org/team/repo/branch/feature%20x");
        assert_eq!(branch, "https://bitbucket.org/team/repo/branch/feature%20x");
        assert_eq!(home, "https://bitbucket.org/team/repo");
        assert_eq!(
            pr,
            "https://bitbucket.org/team/repo/pull-requests/new?source=feature%20x"
        );

        let (repo, branch, pr, home) = git_web_urls_for_status(
            Some("https://github.com/acme/widget.git"),
            "feature/x",
            Some("main"),
            true,
        );
        assert_eq!(repo, "https://github.com/acme/widget/tree/feature/x");
        assert_eq!(branch, "https://github.com/acme/widget/tree/feature/x");
        assert_eq!(pr, "https://github.com/acme/widget/pull/new/feature/x");
        assert_eq!(home, "https://github.com/acme/widget");

        let (repo, _, pr, home) = git_web_urls_for_status(
            Some("https://gitlab.com/acme/widget.git"),
            "feature x",
            Some("main"),
            true,
        );
        assert_eq!(repo, "https://gitlab.com/acme/widget/tree/feature%20x");
        assert_eq!(pr, "", "gitlab has no PR-create URL shape yet");
        assert_eq!(home, "https://gitlab.com/acme/widget");

        let (repo, _, pr, home) = git_web_urls_for_status(
            Some("https://example.com/github.com/lookalike.git"),
            "feature",
            Some("main"),
            true,
        );
        assert_eq!(
            repo,
            "https://example.com/github.com/lookalike/tree/feature"
        );
        assert_eq!(
            pr, "",
            "a lookalike path must not select the github PR shape"
        );
        assert_eq!(home, "https://example.com/github.com/lookalike");

        // Pushed state: unpushed branch falls back to the default branch,
        // and with no default the repo root is the honest answer.
        let (repo, _, pr, home) = git_web_urls_for_status(
            Some("https://github.com/acme/widget.git"),
            "feature",
            Some("main"),
            false,
        );
        assert_eq!(repo, "https://github.com/acme/widget/tree/main");
        assert_eq!(pr, "", "no branch on the remote means no PR URL");
        assert_eq!(home, "https://github.com/acme/widget");

        // Detached and empty states collapse to the repo root / empty.
        let (repo, branch, pr, home) = git_web_urls_for_status(
            Some("https://github.com/acme/widget.git"),
            "(detached)",
            Some("main"),
            false,
        );
        assert_eq!(repo, "https://github.com/acme/widget/tree/main");
        assert_eq!(branch, "");
        assert_eq!(pr, "");
        assert_eq!(home, "https://github.com/acme/widget");
        let (repo, _, _, home) = git_web_urls_for_status(
            Some("https://github.com/acme/widget.git"),
            "main",
            None,
            false,
        );
        assert_eq!(
            repo, "https://github.com/acme/widget",
            "no default branch answers the repo root"
        );
        assert_eq!(home, "https://github.com/acme/widget");
        let all_empty = git_web_urls_for_status(None, "main", Some("main"), true);
        assert_eq!(
            all_empty,
            (
                "".to_string(),
                "".to_string(),
                "".to_string(),
                "".to_string()
            )
        );
    }

    #[test]
    fn builds_bitbucket_github_and_gitlab_permalinks() {
        assert_eq!(
            git_permalink_url(
                "git@bitbucket.org:team/repo.git",
                "abc123",
                "src/file name.rs"
            )
            .unwrap()
            .0,
            "https://bitbucket.org/team/repo/src/abc123/src/file%20name.rs"
        );
        assert_eq!(
            git_permalink_url("https://github.com/team/repo.git", "abc123", "src/main.rs")
                .unwrap()
                .0,
            "https://github.com/team/repo/blob/abc123/src/main.rs"
        );
        assert_eq!(
            git_permalink_url("https://gitlab.com/team/repo.git", "abc123", "src/main.rs")
                .unwrap()
                .0,
            "https://gitlab.com/team/repo/-/blob/abc123/src/main.rs"
        );
        assert!(
            git_permalink_url("https://example.com/team/repo.git", "abc123", "src/main.rs")
                .is_err()
        );
        // Lookalike hosts: the forge name must be the URL host, not a
        // substring anywhere in the remote.
        assert!(
            git_permalink_url(
                "https://example.com/github.com/team/repo.git",
                "abc123",
                "src/main.rs"
            )
            .is_err(),
            "accepted a github.com path on another host"
        );
        assert!(
            git_permalink_url(
                "https://bitbucket.corp/team/repo.git",
                "abc123",
                "src/main.rs"
            )
            .is_err(),
            "accepted a bitbucket-prefixed host"
        );
    }

    #[tokio::test]
    async fn permalink_endpoint_uses_head_and_rejects_untracked_files() {
        let repo = TempRepo::new();
        repo.commit_initial();
        repo.git(&["remote", "add", "origin", "git@bitbucket.org:team/repo.git"]);
        let commit = repo.git(&["rev-parse", "HEAD"]).trim().to_string();

        let body = git_ui_permalink_blocking(
            repo.path.to_string_lossy().to_string(),
            "tracked.txt".to_string(),
        )
        .unwrap();
        assert_eq!(body["service"], "bitbucket");
        assert_eq!(body["commit"], commit);
        assert_eq!(
            body["url"],
            format!("https://bitbucket.org/team/repo/src/{commit}/tracked.txt")
        );

        repo.write("new.txt", "new\n");
        let err = git_ui_permalink_blocking(
            repo.path.to_string_lossy().to_string(),
            "new.txt".to_string(),
        )
        .unwrap_err();
        assert_eq!(err.0, StatusCode::BAD_REQUEST);
        assert!(err.1.contains("not present at HEAD"));
    }

    #[test]
    fn rejects_unsafe_git_tokens() {
        assert_eq!(safe_git_token(" main ", "branch").unwrap(), "main");
        assert!(safe_git_token("", "branch").is_err());
        assert!(safe_git_token("--upload-pack=/tmp/x", "branch").is_err());
        assert!(safe_git_token("main\0next", "branch").is_err());
    }

    #[test]
    fn parses_worktree_branch_paths_for_branch_picker() {
        let paths = branch::parse_worktree_branch_paths(
            "worktree /repo\nbranch refs/heads/main\n\nworktree /repo-feature\nbranch refs/heads/feature/demo\n\nworktree /repo-detached\ndetached\n",
        );

        assert_eq!(paths.get("main").map(String::as_str), Some("/repo"));
        assert_eq!(
            paths.get("feature/demo").map(String::as_str),
            Some("/repo-feature")
        );
        assert!(!paths.contains_key("detached"));
    }

    #[test]
    fn parses_diff_paths() {
        assert_eq!(
            parse_diff_path("a/src/main.rs").as_deref(),
            Some("src/main.rs")
        );
        assert_eq!(
            parse_diff_path("b/src/main.rs").as_deref(),
            Some("src/main.rs")
        );
        assert_eq!(parse_diff_path("/dev/null"), None);
        assert_eq!(
            parse_diff_path("\"a/src/file\\tname.rs\"").as_deref(),
            Some("src/file\tname.rs")
        );
        assert_eq!(
            parse_diff_path("\"b/src/file\\\"name.rs\"").as_deref(),
            Some("src/file\"name.rs")
        );
    }

    #[test]
    fn parses_basic_unified_diff() {
        let diff = "diff --git a/src/a.py b/src/a.py\n--- a/src/a.py\n+++ b/src/a.py\n@@ -1,2 +1,2 @@\n-old\n+new\n same\n";
        let files = parse_unified_diff(diff);

        assert_eq!(files.len(), 1);
        assert_eq!(files[0].path, "src/a.py");
        assert_eq!(files[0].additions, 1);
        assert_eq!(files[0].deletions, 1);
        assert_eq!(files[0].chunks[0].lines.len(), 3);
        assert_eq!(files[0].chunks[0].lines[0].line_type, "delete");
        assert_eq!(files[0].chunks[0].lines[1].line_type, "add");
    }

    #[test]
    fn parses_added_deleted_and_renamed_diffs() {
        let diff = "diff --git a/new.txt b/new.txt\nnew file mode 100644\n--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1 @@\n+new\n\ndiff --git a/old.txt b/old.txt\ndeleted file mode 100644\n--- a/old.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-old\n\ndiff --git a/old-name.txt b/new-name.txt\nsimilarity index 100%\nrename from old-name.txt\nrename to new-name.txt\n--- a/old-name.txt\n+++ b/new-name.txt\n";
        let files = parse_unified_diff(diff);

        assert_eq!(files.len(), 3);
        assert_eq!(files[0].status, "added");
        assert_eq!(files[0].path, "new.txt");
        assert_eq!(files[0].additions, 1);
        assert_eq!(files[1].status, "deleted");
        assert_eq!(files[1].path, "old.txt");
        assert_eq!(files[1].deletions, 1);
        assert_eq!(files[2].status, "renamed");
        assert_eq!(files[2].path, "new-name.txt");
        assert_eq!(files[2].old_path.as_deref(), Some("old-name.txt"));
    }

    #[test]
    fn builds_git_diff_args_for_scopes_and_compare() {
        let mut staged = query();
        staged.scope = Some("staged".to_string());
        staged.file = Some("src/main.rs".to_string());
        staged.context = Some(500);
        assert_eq!(
            git_ui_diff_args(&staged, false).unwrap(),
            vec![
                "diff",
                "--no-ext-diff",
                "--color=never",
                "-U200",
                "--cached",
                "--",
                "src/main.rs"
            ]
        );

        let mut working = query();
        working.scope = Some("working".to_string());
        working.context = Some(0);
        assert_eq!(
            git_ui_diff_args(&working, false).unwrap(),
            vec!["diff", "--no-ext-diff", "--color=never", "-U0"]
        );

        let mut compare = query();
        compare.base = Some("main".to_string());
        compare.target = Some("feature".to_string());
        compare.merge_base = Some(true);
        assert_eq!(
            git_ui_diff_args(&compare, true).unwrap(),
            vec![
                "diff",
                "--no-ext-diff",
                "--color=never",
                "-U3",
                "--merge-base",
                "main",
                "feature"
            ]
        );

        let mut selected_commit = query();
        selected_commit.base = Some("abc1234^".to_string());
        selected_commit.target = Some("abc1234".to_string());
        assert_eq!(
            git_ui_diff_args(&selected_commit, true).unwrap(),
            vec![
                "diff",
                "--no-ext-diff",
                "--color=never",
                "-U3",
                "abc1234^",
                "abc1234"
            ]
        );
    }

    #[test]
    fn rejects_unsafe_diff_args() {
        let mut bad_file = query();
        bad_file.file = Some("../secret".to_string());
        assert!(git_ui_diff_args(&bad_file, false).is_err());

        let mut bad_ref = query();
        bad_ref.base = Some("--help".to_string());
        assert!(git_ui_diff_args(&bad_ref, true).is_err());
    }

    #[test]
    fn validates_git_ui_paths_request() {
        let body = GitUiPathsRequest {
            cwd: "/repo".to_string(),
            paths: vec!["a.txt".to_string(), "dir/b.txt".to_string()],
            confirmed: None,
        };
        assert_eq!(git_ui_paths(&body).unwrap(), vec!["a.txt", "dir/b.txt"]);

        let empty = GitUiPathsRequest {
            cwd: "/repo".to_string(),
            paths: vec![],
            confirmed: None,
        };
        assert!(git_ui_paths(&empty).is_err());

        let unsafe_path = GitUiPathsRequest {
            cwd: "/repo".to_string(),
            paths: vec!["../secret".to_string()],
            confirmed: None,
        };
        assert!(git_ui_paths(&unsafe_path).is_err());
    }

    #[test]
    fn git_ui_status_diff_log_branches_and_file_routes_work() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let repo = TempRepo::new();
            repo.commit_initial();
            repo.write("tracked.txt", "one\ntwo\n");
            repo.write("staged.txt", "staged\n");
            repo.write("untracked.txt", "untracked\n");
            repo.git(&["add", "staged.txt"]);
            let cwd = repo.path.to_str().unwrap().to_string();
            let state = test_state();

            let status = git_ui_status(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiCwdQuery {
                    cwd: Some(cwd.clone()),
                }),
            )
            .await;
            assert_eq!(status.status(), StatusCode::OK);
            let json = response_json(status).await;
            assert!(json["branch"]
                .as_str()
                .is_some_and(|branch| !branch.is_empty()));
            assert_eq!(json["staged"][0], "staged.txt");
            assert_eq!(json["unstaged"][0], "tracked.txt");
            assert_eq!(json["untracked"][0], "untracked.txt");
            assert_eq!(json["ahead"], 0);
            assert_eq!(json["behind"], 0);
            assert_eq!(json["upstream"], "");

            let diff = git_ui_diff(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiDiffQuery {
                    cwd: Some(cwd.clone()),
                    scope: Some("working".to_string()),
                    file: Some("tracked.txt".to_string()),
                    context: Some(1),
                    ..query()
                }),
            )
            .await;
            assert_eq!(diff.status(), StatusCode::OK);
            let json = response_json(diff).await;
            assert_eq!(json["files"][0]["path"], "tracked.txt");
            assert_eq!(json["files"][0]["additions"], 1);

            let branches = git_ui_branches(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiCwdQuery {
                    cwd: Some(cwd.clone()),
                }),
            )
            .await;
            assert_eq!(branches.status(), StatusCode::OK);
            let json = response_json(branches).await;
            assert!(json["local"][0]["current"].as_bool().unwrap());
            assert!(json["local"][0]["name"]
                .as_str()
                .is_some_and(|branch| !branch.is_empty()));
            assert_eq!(
                canonical_optional_path_string(json["local"][0]["worktree_path"].as_str()),
                Some(canonical_path_string(&repo.path))
            );
            assert!(json["branches"]
                .as_array()
                .is_some_and(|branches| !branches.is_empty()));

            repo.write("nested/history.txt", "history\n");
            let nested_cwd = repo.path.join("nested").to_string_lossy().to_string();
            let path_info = git_ui_path_info(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiPathInfoQuery {
                    cwd: nested_cwd,
                    path: "history.txt".to_string(),
                }),
            )
            .await;
            assert_eq!(path_info.status(), StatusCode::OK);
            let json = response_json(path_info).await;
            let expected_root = fs::canonicalize(&repo.path)
                .unwrap_or_else(|_| repo.path.clone())
                .to_string_lossy()
                .to_string();
            assert_eq!(json["repo_root"], expected_root);
            assert_eq!(json["file"], "nested/history.txt");

            let log = git_ui_log(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiLogQuery {
                    cwd: Some(cwd.clone()),
                    max: Some(5),
                    all: None,
                    scope: None,
                    base: None,
                    file: None,
                }),
            )
            .await;
            assert_eq!(log.status(), StatusCode::OK);
            let json = response_json(log).await;
            assert!(json["lines"].is_null(), "the legacy lines payload is gone");
            assert_eq!(json["commits"][0]["message"], "initial");
            assert_eq!(json["rows"][0]["title"], "initial");
            assert!(json["rows"][0]["hash"]
                .as_str()
                .is_some_and(|hash| !hash.is_empty()));
            assert!(json["rows"][0]["lane"].as_u64().is_some());
            assert!(json["rows"][0]["exact_date"]
                .as_str()
                .is_some_and(|date| date.contains("T")));

            let file = git_ui_file(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiFileQuery {
                    cwd: Some(cwd.clone()),
                    file: Some("tracked.txt".to_string()),
                    ref_name: None,
                }),
            )
            .await;
            assert_eq!(file.status(), StatusCode::OK);
            let json = response_json(file).await;
            assert_eq!(json["path"], "tracked.txt");
            assert_eq!(json["content"], "one\ntwo\n");
            assert!(json["hash"].as_str().is_some_and(|hash| !hash.is_empty()));

            let blame = git_ui_blame(
                State(state),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiBlameQuery {
                    cwd: Some(cwd),
                    file: Some("tracked.txt".to_string()),
                    ref_name: None,
                }),
            )
            .await;
            assert_eq!(blame.status(), StatusCode::OK);
            let json = response_json(blame).await;
            assert!(json["text"].as_str().unwrap().contains("\tone"));
        });
    }

    #[test]
    fn git_ui_status_answers_non_git_folder_as_payload() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            // Any plain temp folder is outside a work tree, like the default
            // folder the rail probe asks about at boot.
            let (dir, _temp_guard) = crate::tests::temp_guard("herdr-webui-git-ui-nogit");
            let cwd = dir.to_str().unwrap().to_string();
            let state = test_state();

            let status = git_ui_status(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiCwdQuery {
                    cwd: Some(cwd.clone()),
                }),
            )
            .await;
            // The probe must not see an error status: browsers log 4xx
            // fetches as console errors even when the body is handled.
            assert_eq!(status.status(), StatusCode::OK);
            let json = response_json(status).await;
            assert_eq!(json["not_git_repository"], json!(true));
            assert_eq!(json["state"], "cleanup only");
            assert_eq!(json["branch"], "No Git repository");
            assert_eq!(json["repo_path"], json!(cwd));
            assert_eq!(json["staged"], json!([]));
            assert_eq!(json["unstaged"], json!([]));
            assert_eq!(json["untracked"], json!([]));
            assert_eq!(json["conflicted"], json!([]));
            assert_eq!(json["stashes"], json!([]));
        });
    }

    #[test]
    fn git_ui_status_reports_ahead_behind_and_upstream() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let repo = TempRepo::new();
            repo.commit_initial();

            // Bare upstream + tracking config so ahead/behind are reported.
            let upstream = std::env::temp_dir().join(format!(
                "herdr-webui-git-ui-upstream-{}-{}",
                std::process::id(),
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            let work = std::env::temp_dir().join(format!(
                "herdr-webui-git-ui-work-{}-{}",
                std::process::id(),
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            repo.git(&[
                "clone",
                "--bare",
                "-q",
                repo.path.to_str().unwrap(),
                upstream.to_str().unwrap(),
            ]);
            repo.git(&["remote", "add", "origin", upstream.to_str().unwrap()]);
            repo.git(&["fetch", "-q", "origin"]);
            repo.git(&["branch", "--set-upstream-to=origin/main", "main"]);

            // One local commit ahead of upstream.
            repo.write("ahead.txt", "ahead\n");
            repo.git(&["add", "ahead.txt"]);
            repo.git(&["commit", "-qm", "local ahead"]);
            let cwd = repo.path.to_str().unwrap().to_string();
            let state = test_state();
            let status = git_ui_status(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiCwdQuery {
                    cwd: Some(cwd.clone()),
                }),
            )
            .await;
            assert_eq!(status.status(), StatusCode::OK);
            let json = response_json(status).await;
            assert_eq!(json["branch"], "main");
            assert_eq!(json["upstream"], "origin/main");
            assert_eq!(json["ahead"], 1);
            assert_eq!(json["behind"], 0);
            // A file-path remote is not a web URL: no repo/branch/PR web
            // URLs even though default_branch and branch_on_remote read
            // fine from the fetched origin/main tracking ref.
            assert_eq!(json["default_branch"], "main");
            assert_eq!(json["branch_on_remote"], true);
            assert_eq!(json["repo_web_url"], "");
            assert_eq!(json["repo_home_url"], "");
            assert_eq!(json["branch_web_url"], "");
            assert_eq!(json["pr_create_url"], "");

            // Advance upstream by one commit so local also falls behind.
            crate::git_bin::command()
                .current_dir(repo.path.as_os_str())
                .args([
                    "clone",
                    "-q",
                    upstream.to_str().unwrap(),
                    work.to_str().unwrap(),
                ])
                .output()
                .unwrap();
            crate::git_bin::command()
                .current_dir(&work)
                .args(["checkout", "-q", "main"])
                .output()
                .unwrap();
            crate::git_bin::command()
                .current_dir(&work)
                .args(["config", "user.email", "test@example.com"])
                .output()
                .unwrap();
            crate::git_bin::command()
                .current_dir(&work)
                .args(["config", "user.name", "Test User"])
                .output()
                .unwrap();
            fs::write(work.join("upstream-change.txt"), "x\n").unwrap();
            crate::git_bin::command()
                .current_dir(&work)
                .args(["add", "upstream-change.txt"])
                .output()
                .unwrap();
            crate::git_bin::command()
                .current_dir(&work)
                .args(["commit", "-qm", "upstream ahead"])
                .output()
                .unwrap();
            crate::git_bin::command()
                .current_dir(&work)
                .args(["push", "-q", "origin", "main"])
                .output()
                .unwrap();
            repo.git(&["fetch", "-q", "origin"]);

            let status = git_ui_status(
                State(state),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiCwdQuery { cwd: Some(cwd) }),
            )
            .await;
            assert_eq!(status.status(), StatusCode::OK);
            let json = response_json(status).await;
            assert_eq!(json["ahead"], 1);
            assert_eq!(json["behind"], 1);

            let _ = fs::remove_dir_all(&upstream);
            let _ = fs::remove_dir_all(&work);
        });
    }

    #[test]
    fn git_ui_status_reports_conflicts_state() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let repo = TempRepo::new();
            repo.write("conflict.txt", "base\n");
            repo.git(&["add", "conflict.txt"]);
            repo.git(&["commit", "-m", "base"]);
            repo.git(&["switch", "-c", "other"]);
            repo.write("conflict.txt", "other\n");
            repo.git(&["commit", "-am", "other change"]);
            repo.git(&["switch", "main"]);
            repo.write("conflict.txt", "main\n");
            repo.git(&["commit", "-am", "main change"]);
            let merge = crate::git_bin::command()
                .current_dir(&repo.path)
                .args(["merge", "other"])
                .output()
                .unwrap();
            assert!(!merge.status.success());
            let cwd = repo.path.to_str().unwrap().to_string();
            let state = test_state();
            let status = git_ui_status(
                State(state),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiCwdQuery { cwd: Some(cwd) }),
            )
            .await;
            assert_eq!(status.status(), StatusCode::OK);
            let json = response_json(status).await;
            assert_eq!(json["state"], "conflicts");
            assert_eq!(json["conflicted"][0], "conflict.txt");
        });
    }

    #[test]
    fn git_ui_cleanup_scan_and_delete_routes_work() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let repo = TempRepo::new();
            repo.commit_initial();
            repo.git(&["branch", "cleanup/delete-me"]);
            let remote_path = repo.path.parent().unwrap().join(format!(
                "{}-remote.git",
                repo.path.file_name().unwrap().to_string_lossy()
            ));
            let remote_output = crate::git_bin::command()
                .args(["init", "--bare"])
                .arg(&remote_path)
                .output()
                .unwrap();
            assert!(remote_output.status.success());
            repo.git(&["remote", "add", "origin", remote_path.to_str().unwrap()]);
            repo.git(&["push", "origin", "cleanup/delete-me"]);
            let cwd = repo.path.to_str().unwrap().to_string();
            let state = test_state();

            let scan = git_ui_cleanup_scan(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiCleanupQuery {
                    root: Some(cwd.clone()),
                    cwd: None,
                }),
            )
            .await;
            assert_eq!(scan.status(), StatusCode::OK);
            let json = response_json(scan).await;
            assert_eq!(json["repos"][0]["path"], cwd);
            assert!(json["repos"][0]["branches"]
                .as_array()
                .unwrap()
                .iter()
                .any(|branch| branch["name"] == "cleanup/delete-me"));
            let pushed_branch = json["repos"][0]["branches"]
                .as_array()
                .unwrap()
                .iter()
                .find(|branch| branch["name"] == "cleanup/delete-me")
                .unwrap();
            assert_eq!(pushed_branch["pushed"], true);
            assert!(json["repos"][0]["worktrees"]
                .as_array()
                .unwrap()
                .iter()
                .any(|worktree| worktree["primary"] == true));

            let missing_confirmation = git_ui_branch_delete(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiBranchDeleteRequest {
                    cwd: cwd.clone(),
                    branch: "cleanup/delete-me".to_string(),
                    force: Some(true),
                    confirmed: None,
                }),
            )
            .await;
            assert_eq!(missing_confirmation.status(), StatusCode::BAD_REQUEST);

            let deleted = git_ui_branch_delete(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiBranchDeleteRequest {
                    cwd: cwd.clone(),
                    branch: "cleanup/delete-me".to_string(),
                    force: Some(true),
                    confirmed: Some(true),
                }),
            )
            .await;
            assert_eq!(deleted.status(), StatusCode::OK);
            assert!(!repo
                .git(&["branch", "--list", "cleanup/delete-me"])
                .contains("cleanup/delete-me"));

            repo.git(&["checkout", "-b", "cleanup/current"]);
            let deleted_current = git_ui_branch_delete(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiBranchDeleteRequest {
                    cwd: cwd.clone(),
                    branch: "cleanup/current".to_string(),
                    force: Some(true),
                    confirmed: Some(true),
                }),
            )
            .await;
            assert_eq!(deleted_current.status(), StatusCode::OK);
            assert_eq!(repo.git(&["branch", "--show-current"]).trim(), "main");
            assert!(!repo
                .git(&["branch", "--list", "cleanup/current"])
                .contains("cleanup/current"));

            let worktree_path = repo.path.parent().unwrap().join(format!(
                "{}-worktree",
                repo.path.file_name().unwrap().to_string_lossy()
            ));
            let worktree_path_text = worktree_path.to_string_lossy().to_string();
            repo.git(&[
                "worktree",
                "add",
                "-b",
                "cleanup/wt",
                &worktree_path_text,
                "main",
            ]);

            let removed_worktree = git_ui_worktree_remove(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiWorktreeRemoveRequest {
                    cwd: cwd.clone(),
                    path: worktree_path_text.clone(),
                    force: Some(false),
                    confirmed: Some(true),
                }),
            )
            .await;
            assert_eq!(removed_worktree.status(), StatusCode::OK);
            assert!(!worktree_path.exists());

            let protected = git_ui_worktree_remove(
                State(state),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiWorktreeRemoveRequest {
                    cwd,
                    path: repo.path.to_string_lossy().to_string(),
                    force: Some(true),
                    confirmed: Some(true),
                }),
            )
            .await;
            assert_eq!(protected.status(), StatusCode::BAD_REQUEST);
            let _ = fs::remove_dir_all(remote_path);
        });
    }

    #[cfg(unix)]
    #[test]
    fn git_cleanup_scan_does_not_follow_symlinked_directories() {
        let root = TempRepo::new();
        root.commit_initial();
        let outside = TempRepo::new();
        outside.commit_initial();
        std::os::unix::fs::symlink(&outside.path, root.path.join("linked-outside")).unwrap();

        let (repos, truncated) = git_cleanup_scan(root.path.to_str().unwrap()).unwrap();
        assert!(!truncated);
        assert_eq!(repos.len(), 1);
        assert_eq!(repos[0].path, root.path.to_string_lossy());
    }

    #[test]
    fn git_ui_mutation_routes_stage_unstage_stash_and_commit() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let repo = TempRepo::new();
            repo.commit_initial();
            repo.write("new.txt", "new\n");
            let cwd = repo.path.to_str().unwrap().to_string();
            let state = test_state();

            let stage = git_ui_stage(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiPathsRequest {
                    cwd: cwd.clone(),
                    paths: vec!["new.txt".to_string()],
                    confirmed: None,
                }),
            )
            .await;
            assert_eq!(stage.status(), StatusCode::OK);
            assert!(repo
                .git(&["diff", "--cached", "--name-only"])
                .contains("new.txt"));

            let unstage = git_ui_unstage(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiPathsRequest {
                    cwd: cwd.clone(),
                    paths: vec!["new.txt".to_string()],
                    confirmed: None,
                }),
            )
            .await;
            assert_eq!(unstage.status(), StatusCode::OK);
            assert!(!repo
                .git(&["diff", "--cached", "--name-only"])
                .contains("new.txt"));

            let stash = git_ui_stash(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiStashPushRequest {
                    cwd: cwd.clone(),
                    message: Some("save new".to_string()),
                    paths: Some(vec!["new.txt".to_string()]),
                }),
            )
            .await;
            assert_eq!(stash.status(), StatusCode::OK);
            assert!(!repo.path.join("new.txt").exists());

            let stashes = git_ui_stashes(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiCwdQuery {
                    cwd: Some(cwd.clone()),
                }),
            )
            .await;
            assert_eq!(stashes.status(), StatusCode::OK);
            let json = response_json(stashes).await;
            assert!(json["stashes"][0]["message"]
                .as_str()
                .unwrap()
                .contains("save new"));

            let apply = git_ui_stash_apply(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiStashApplyRequest {
                    cwd: cwd.clone(),
                    stash: Some("stash@{0}".to_string()),
                    pop: None,
                }),
            )
            .await;
            assert_eq!(apply.status(), StatusCode::OK);
            assert!(repo.path.join("new.txt").exists());
            repo.git(&["add", "new.txt"]);

            let commit = git_ui_commit(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiCommitRequest {
                    cwd: cwd.clone(),
                    title: "add new".to_string(),
                    body: None,
                    amend: None,
                }),
            )
            .await;
            assert_eq!(commit.status(), StatusCode::OK);
            assert!(repo.git(&["log", "--oneline", "-1"]).contains("add new"));

            let head = repo.git(&["rev-parse", "HEAD"]).trim().to_string();
            let tag = git_ui_tag(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiTagRequest {
                    cwd: cwd.clone(),
                    tag_name: "ui-test-tag".to_string(),
                    ref_name: head.clone(),
                }),
            )
            .await;
            assert_eq!(tag.status(), StatusCode::OK);
            assert_eq!(repo.git(&["rev-parse", "ui-test-tag"]).trim(), head);

            let unsafe_tag = git_ui_tag(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiTagRequest {
                    cwd: cwd.clone(),
                    tag_name: "bad tag".to_string(),
                    ref_name: "HEAD".to_string(),
                }),
            )
            .await;
            assert_eq!(unsafe_tag.status(), StatusCode::BAD_REQUEST);

            let compare = git_ui_compare(
                State(state),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiDiffQuery {
                    cwd: Some(cwd),
                    base: Some("HEAD~1".to_string()),
                    target: Some("HEAD".to_string()),
                    ..query()
                }),
            )
            .await;
            assert_eq!(compare.status(), StatusCode::OK);
            let json = response_json(compare).await;
            assert_eq!(json["files"][0]["path"], "new.txt");
        });
    }

    #[test]
    fn git_ui_compare_root_commit_against_empty_tree() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let repo = TempRepo::new();
            repo.commit_initial();
            repo.write("nested/second.txt", "two\n");
            repo.git(&["add", "."]);
            repo.git(&["commit", "-m", "second"]);
            let root = repo
                .git(&["rev-list", "--max-parents=0", "HEAD"])
                .trim()
                .to_string();
            let cwd = repo.path.to_str().unwrap().to_string();

            // The root commit has no parent, so `<root>^` does not resolve.
            // The compare must fall back to the empty tree and still work.
            let compare = git_ui_compare(
                State(test_state()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiDiffQuery {
                    cwd: Some(cwd.clone()),
                    base: Some(format!("{root}^")),
                    target: Some(root.clone()),
                    ..query()
                }),
            )
            .await;
            assert_eq!(compare.status(), StatusCode::OK);
            let json = response_json(compare).await;
            let files = json["files"].as_array().unwrap();
            assert_eq!(files.len(), 1);
            assert_eq!(files[0]["path"], "tracked.txt");
            assert_eq!(files[0]["status"], "added");

            // A non-root commit keeps its normal parent diff.
            let head = repo.git(&["rev-parse", "HEAD"]).trim().to_string();
            let compare = git_ui_compare(
                State(test_state()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiDiffQuery {
                    cwd: Some(cwd),
                    base: Some(format!("{head}^")),
                    target: Some(head),
                    ..query()
                }),
            )
            .await;
            assert_eq!(compare.status(), StatusCode::OK);
            let json = response_json(compare).await;
            assert_eq!(json["files"][0]["path"], "nested/second.txt");
        });
    }

    #[test]
    fn git_ui_write_file_and_destructive_guards_work() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let repo = TempRepo::new();
            repo.commit_initial();
            let cwd = repo.path.to_str().unwrap().to_string();
            let state = test_state();

            let file = git_ui_file(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiFileQuery {
                    cwd: Some(cwd.clone()),
                    file: Some("tracked.txt".to_string()),
                    ref_name: None,
                }),
            )
            .await;
            let json = response_json(file).await;
            let hash = json["hash"].as_str().unwrap();

            let write = git_ui_write_file(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiWriteFileRequest {
                    cwd: cwd.clone(),
                    path: "tracked.txt".to_string(),
                    content: "changed\n".to_string(),
                    expected_hash: Some(hash.to_string()),
                }),
            )
            .await;
            assert_eq!(write.status(), StatusCode::OK);
            assert_eq!(
                fs::read_to_string(repo.path.join("tracked.txt")).unwrap(),
                "changed\n"
            );

            let discard_without_confirm = git_ui_discard(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiPathsRequest {
                    cwd: cwd.clone(),
                    paths: vec!["tracked.txt".to_string()],
                    confirmed: None,
                }),
            )
            .await;
            assert_eq!(discard_without_confirm.status(), StatusCode::BAD_REQUEST);

            let discard = git_ui_discard(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiPathsRequest {
                    cwd: cwd.clone(),
                    paths: vec!["tracked.txt".to_string()],
                    confirmed: Some(true),
                }),
            )
            .await;
            assert_eq!(discard.status(), StatusCode::OK);
            assert_eq!(
                fs::read_to_string(repo.path.join("tracked.txt")).unwrap(),
                "one\n"
            );

            // Staged changes must be discarded too, not just worktree edits.
            repo.write("tracked.txt", "staged\n");
            repo.git(&["add", "tracked.txt"]);
            let discard_staged = git_ui_discard(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiPathsRequest {
                    cwd: cwd.clone(),
                    paths: vec!["tracked.txt".to_string()],
                    confirmed: Some(true),
                }),
            )
            .await;
            assert_eq!(discard_staged.status(), StatusCode::OK);
            assert_eq!(repo.git(&["status", "--porcelain"]).trim(), "");
            assert_eq!(
                fs::read_to_string(repo.path.join("tracked.txt")).unwrap(),
                "one\n"
            );

            // A staged new file disappears from disk and index.
            repo.write("staged-only.txt", "fresh\n");
            repo.git(&["add", "staged-only.txt"]);
            let discard_new = git_ui_discard(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiPathsRequest {
                    cwd: cwd.clone(),
                    paths: vec!["staged-only.txt".to_string()],
                    confirmed: Some(true),
                }),
            )
            .await;
            assert_eq!(discard_new.status(), StatusCode::OK);
            assert!(!repo.path.join("staged-only.txt").exists());
            assert_eq!(repo.git(&["status", "--porcelain"]).trim(), "");

            // Mixed folder: tracked file restored plus untracked leftovers removed.
            repo.write("mix/inner.txt", "inner\n");
            repo.git(&["add", "mix/inner.txt"]);
            repo.git(&["commit", "-m", "add mix"]);
            repo.write("mix/inner.txt", "changed\n");
            repo.write("mix/untracked.txt", "left\n");
            let discard_folder = git_ui_discard(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiPathsRequest {
                    cwd: cwd.clone(),
                    paths: vec!["mix".to_string()],
                    confirmed: Some(true),
                }),
            )
            .await;
            assert_eq!(discard_folder.status(), StatusCode::OK);
            assert_eq!(
                fs::read_to_string(repo.path.join("mix/inner.txt")).unwrap(),
                "inner\n"
            );
            assert!(!repo.path.join("mix/untracked.txt").exists());

            let reset_without_confirm = git_ui_reset(
                State(state),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiResetRequest {
                    cwd,
                    mode: "hard".to_string(),
                    ref_name: "HEAD".to_string(),
                    confirmation: None,
                }),
            )
            .await;
            assert_eq!(reset_without_confirm.status(), StatusCode::BAD_REQUEST);
        });
    }

    #[test]
    fn git_ui_destructive_and_validation_edges_work() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let repo = TempRepo::new();
            repo.commit_initial();
            let cwd = repo.path.to_str().unwrap().to_string();
            let state = test_state();
            fs::create_dir_all(repo.path.join("scratch-dir")).unwrap();
            fs::write(repo.path.join("scratch-dir/file.txt"), "scratch\n").unwrap();

            let discard_dir = git_ui_discard(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiPathsRequest {
                    cwd: cwd.clone(),
                    paths: vec!["scratch-dir".to_string()],
                    confirmed: Some(true),
                }),
            )
            .await;
            assert_eq!(discard_dir.status(), StatusCode::OK);
            assert!(!repo.path.join("scratch-dir").exists());

            let invalid_reset = git_ui_reset(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiResetRequest {
                    cwd: cwd.clone(),
                    mode: "sideways".to_string(),
                    ref_name: "HEAD".to_string(),
                    confirmation: None,
                }),
            )
            .await;
            assert_eq!(invalid_reset.status(), StatusCode::BAD_REQUEST);

            let empty_commit = git_ui_commit(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiCommitRequest {
                    cwd: cwd.clone(),
                    title: "  ".to_string(),
                    body: None,
                    amend: None,
                }),
            )
            .await;
            assert_eq!(empty_commit.status(), StatusCode::BAD_REQUEST);

            let empty_patch = git_ui_apply_patch(
                State(state),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiApplyPatchRequest {
                    cwd,
                    patch: Some("  ".to_string()),
                    reverse: None,
                    cached: None,
                    scope: None,
                    context: None,
                    base: None,
                    target: None,
                    file: None,
                    chunk_index: None,
                    merge_base: None,
                }),
            )
            .await;
            assert_eq!(empty_patch.status(), StatusCode::BAD_REQUEST);
        });
    }

    #[test]
    fn git_ui_file_history_switch_reset_and_patch_routes_work() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let repo = TempRepo::new();
            repo.commit_initial();
            repo.write("tracked.txt", "one\ntwo\n");
            repo.git(&["add", "tracked.txt"]);
            repo.git(&["commit", "-m", "update tracked"]);
            let cwd = repo.path.to_str().unwrap().to_string();
            let state = test_state();

            let history = git_ui_file_history(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiFileHistoryQuery {
                    cwd: Some(cwd.clone()),
                    file: Some("tracked.txt".to_string()),
                }),
            )
            .await;
            assert_eq!(history.status(), StatusCode::OK);
            let json = response_json(history).await;
            assert_eq!(json["commits"].as_array().unwrap().len(), 2);

            let switch = git_ui_switch(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiSwitchRequest {
                    cwd: cwd.clone(),
                    branch: "feature".to_string(),
                    create: Some(true),
                    base: Some("HEAD".to_string()),
                }),
            )
            .await;
            assert_eq!(switch.status(), StatusCode::OK);
            assert_eq!(repo.git(&["branch", "--show-current"]).trim(), "feature");

            let reset = git_ui_reset(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiResetRequest {
                    cwd: cwd.clone(),
                    mode: "mixed".to_string(),
                    ref_name: "HEAD".to_string(),
                    confirmation: None,
                }),
            )
            .await;
            assert_eq!(reset.status(), StatusCode::OK);

            let patch = "diff --git a/patched.txt b/patched.txt\nnew file mode 100644\nindex 0000000..3e75765\n--- /dev/null\n+++ b/patched.txt\n@@ -0,0 +1 @@\n+patched\n";
            let apply = git_ui_apply_patch(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiApplyPatchRequest {
                    cwd: cwd.clone(),
                    patch: Some(patch.to_string()),
                    reverse: None,
                    cached: None,
                    scope: None,
                    context: None,
                    base: None,
                    target: None,
                    file: None,
                    chunk_index: None,
                    merge_base: None,
                }),
            )
            .await;
            assert_eq!(apply.status(), StatusCode::OK);
            assert_eq!(fs::read_to_string(repo.path.join("patched.txt")).unwrap(), "patched\n");

            let reverse = git_ui_apply_patch(
                State(state),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiApplyPatchRequest {
                    cwd,
                    patch: Some(patch.to_string()),
                    reverse: Some(true),
                    cached: None,
                    scope: None,
                    context: None,
                    base: None,
                    target: None,
                    file: None,
                    chunk_index: None,
                    merge_base: None,
                }),
            )
            .await;
            assert_eq!(reverse.status(), StatusCode::OK);
            assert!(!repo.path.join("patched.txt").exists());
        });
    }

    #[test]
    fn git_ui_stash_pop_drop_and_commit_amend_work() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let repo = TempRepo::new();
            repo.commit_initial();
            repo.write("tracked.txt", "one\ntwo\n");
            let cwd = repo.path.to_str().unwrap().to_string();
            let state = test_state();

            let stash = git_ui_stash(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiStashPushRequest {
                    cwd: cwd.clone(),
                    message: None,
                    paths: None,
                }),
            )
            .await;
            assert_eq!(stash.status(), StatusCode::OK);

            let pop = git_ui_stash_apply(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiStashApplyRequest {
                    cwd: cwd.clone(),
                    stash: Some("stash@{0}".to_string()),
                    pop: Some(true),
                }),
            )
            .await;
            assert_eq!(pop.status(), StatusCode::OK);
            assert_eq!(
                fs::read_to_string(repo.path.join("tracked.txt")).unwrap(),
                "one\ntwo\n"
            );

            repo.git(&["add", "tracked.txt"]);
            let amend = git_ui_commit(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiCommitRequest {
                    cwd: cwd.clone(),
                    title: "amended title".to_string(),
                    body: Some("amended body".to_string()),
                    amend: Some(true),
                }),
            )
            .await;
            assert_eq!(amend.status(), StatusCode::OK);
            assert!(repo
                .git(&["log", "-1", "--format=%B"])
                .contains("amended body"));

            repo.write("drop.txt", "drop\n");
            let stash = git_ui_stash(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiStashPushRequest {
                    cwd: cwd.clone(),
                    message: Some("drop me".to_string()),
                    paths: Some(vec!["drop.txt".to_string()]),
                }),
            )
            .await;
            assert_eq!(stash.status(), StatusCode::OK);

            let drop_without_confirm = git_ui_stash_drop(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiStashDropRequest {
                    cwd: cwd.clone(),
                    stash: Some("stash@{0}".to_string()),
                    confirmed: None,
                }),
            )
            .await;
            assert_eq!(drop_without_confirm.status(), StatusCode::BAD_REQUEST);

            let drop = git_ui_stash_drop(
                State(state),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiStashDropRequest {
                    cwd,
                    stash: Some("stash@{0}".to_string()),
                    confirmed: Some(true),
                }),
            )
            .await;
            assert_eq!(drop.status(), StatusCode::OK);
        });
    }

    #[test]
    fn git_ui_stash_show_returns_parsed_diff() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let repo = TempRepo::new();
            repo.commit_initial();
            repo.write("tracked.txt", "one\ntwo\n");
            repo.write("new.txt", "new file\n");
            let cwd = repo.path.to_str().unwrap().to_string();
            let state = test_state();

            let stash = git_ui_stash(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiStashPushRequest {
                    cwd: cwd.clone(),
                    message: Some("show me".to_string()),
                    paths: None,
                }),
            )
            .await;
            assert_eq!(stash.status(), StatusCode::OK);

            let show = git_ui_stash_show(
                State(state),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiStashShowQuery {
                    cwd: Some(cwd),
                    stash: Some("stash@{0}".to_string()),
                    context: Some(3),
                    layout: None,
                    q: None,
                }),
            )
            .await;
            assert_eq!(show.status(), StatusCode::OK);
            let json = response_json(show).await;
            let files = json["files"].as_array().unwrap();
            assert!(!files.is_empty(), "stash-show should return diff files");
            let paths: Vec<&str> = files.iter().map(|f| f["path"].as_str().unwrap()).collect();
            assert!(paths.contains(&"tracked.txt"));
            assert!(paths.contains(&"new.txt"));
        });
    }

    #[test]
    fn git_ui_stash_show_rejects_missing_cwd() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let state = test_state();
            let res = git_ui_stash_show(
                State(state),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiStashShowQuery {
                    cwd: None,
                    stash: Some("stash@{0}".to_string()),
                    context: Some(3),
                    layout: None,
                    q: None,
                }),
            )
            .await;
            assert_eq!(res.status(), StatusCode::BAD_REQUEST);
        });
    }

    #[test]
    fn git_ui_stash_show_rejects_unsafe_stash_token() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let repo = TempRepo::new();
            repo.commit_initial();
            let cwd = repo.path.to_str().unwrap().to_string();
            let state = test_state();
            let res = git_ui_stash_show(
                State(state),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiStashShowQuery {
                    cwd: Some(cwd),
                    stash: Some("--evil".to_string()),
                    context: Some(3),
                    layout: None,
                    q: None,
                }),
            )
            .await;
            assert_eq!(res.status(), StatusCode::BAD_REQUEST);
        });
    }

    #[test]
    fn git_ui_stash_show_defaults_to_stash_at_0() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let repo = TempRepo::new();
            repo.commit_initial();
            repo.write("default.txt", "content\n");
            let cwd = repo.path.to_str().unwrap().to_string();
            let state = test_state();

            let stash = git_ui_stash(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiStashPushRequest {
                    cwd: cwd.clone(),
                    message: Some("default test".to_string()),
                    paths: None,
                }),
            )
            .await;
            assert_eq!(stash.status(), StatusCode::OK);

            let show = git_ui_stash_show(
                State(state),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiStashShowQuery {
                    cwd: Some(cwd),
                    stash: None,
                    context: None,
                    layout: None,
                    q: None,
                }),
            )
            .await;
            assert_eq!(show.status(), StatusCode::OK);
            let json = response_json(show).await;
            let files = json["files"].as_array().unwrap();
            assert!(
                !files.is_empty(),
                "stash-show should default to stash@{{0}}"
            );
            let paths: Vec<&str> = files.iter().map(|f| f["path"].as_str().unwrap()).collect();
            assert!(paths.contains(&"default.txt"));
        });
    }

    #[test]
    fn git_ui_stash_show_returns_empty_files_for_nonexistent_stash() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let repo = TempRepo::new();
            repo.commit_initial();
            let cwd = repo.path.to_str().unwrap().to_string();
            let state = test_state();
            let show = git_ui_stash_show(
                State(state),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiStashShowQuery {
                    cwd: Some(cwd),
                    stash: Some("stash@{999}".to_string()),
                    context: Some(3),
                    layout: None,
                    q: None,
                }),
            )
            .await;
            assert_eq!(show.status(), StatusCode::BAD_GATEWAY);
        });
    }

    #[test]
    fn git_ui_conflict_routes_detect_resolve_and_abort_merge() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let repo = TempRepo::new();
            repo.write("conflict.txt", "base\n");
            repo.git(&["add", "conflict.txt"]);
            repo.git(&["commit", "-m", "base"]);
            repo.git(&["switch", "-c", "other"]);
            repo.write("conflict.txt", "other\n");
            repo.git(&["commit", "-am", "other change"]);
            repo.git(&["switch", "main"]);
            repo.write("conflict.txt", "main\n");
            repo.git(&["commit", "-am", "main change"]);
            let merge = crate::git_bin::command()
                .current_dir(&repo.path)
                .args(["merge", "other"])
                .output()
                .unwrap();
            assert!(!merge.status.success());
            let cwd = repo.path.to_str().unwrap().to_string();
            let state = test_state();

            let conflicts = git_ui_conflicts(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Query(GitUiCwdQuery {
                    cwd: Some(cwd.clone()),
                }),
            )
            .await;
            assert_eq!(conflicts.status(), StatusCode::OK);
            let json = response_json(conflicts).await;
            assert_eq!(json["files"][0], "conflict.txt");
            assert_eq!(json["merge"], true);

            let resolve = git_ui_conflict_resolve(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiConflictResolveRequest {
                    cwd: cwd.clone(),
                    path: "conflict.txt".to_string(),
                    mode: "manual".to_string(),
                    content: Some("resolved\n".to_string()),
                }),
            )
            .await;
            assert_eq!(resolve.status(), StatusCode::OK);
            assert_eq!(
                fs::read_to_string(repo.path.join("conflict.txt")).unwrap(),
                "resolved\n"
            );
            assert!(repo
                .git(&["diff", "--cached", "--name-only"])
                .contains("conflict.txt"));

            repo.git(&["merge", "--abort"]);
            let merge = crate::git_bin::command()
                .current_dir(&repo.path)
                .args(["merge", "other"])
                .output()
                .unwrap();
            assert!(!merge.status.success());
            let abort = git_ui_conflict_action(
                State(state),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiConflictActionRequest {
                    cwd,
                    action: "merge-abort".to_string(),
                }),
            )
            .await;
            assert_eq!(abort.status(), StatusCode::OK);
        });
    }

    #[test]
    fn discover_git_repos_dedupes_worktrees_to_base_repo() {
        let scan_root = std::env::temp_dir().join(format!(
            "herdr-test-dedup-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&scan_root).unwrap();
        let base_path = scan_root.join("base");
        fs::create_dir_all(&base_path).unwrap();
        crate::git_bin::command()
            .current_dir(&base_path)
            .args(["init"])
            .output()
            .unwrap();
        crate::git_bin::command()
            .current_dir(&base_path)
            .args(["checkout", "-b", "main"])
            .output()
            .unwrap();
        crate::git_bin::command()
            .current_dir(&base_path)
            .args(["config", "user.email", "test@example.com"])
            .output()
            .unwrap();
        crate::git_bin::command()
            .current_dir(&base_path)
            .args(["config", "user.name", "Test"])
            .output()
            .unwrap();
        fs::write(base_path.join("file.txt"), "content\n").unwrap();
        crate::git_bin::command()
            .current_dir(&base_path)
            .args(["add", "."])
            .output()
            .unwrap();
        crate::git_bin::command()
            .current_dir(&base_path)
            .args(["commit", "-m", "init"])
            .output()
            .unwrap();
        let worktree_dir = scan_root.join("worktrees").join("feature");
        fs::create_dir_all(scan_root.join("worktrees")).unwrap();
        crate::git_bin::command()
            .current_dir(&base_path)
            .args([
                "worktree",
                "add",
                "-b",
                "feature",
                worktree_dir.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        let (repos, truncated) = discover_git_repos(&scan_root).unwrap();
        assert!(!truncated);
        let repo_paths: Vec<String> = repos
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect();
        let base_canonical = fs::canonicalize(&base_path).unwrap();
        let count = repo_paths
            .iter()
            .filter(|p| {
                let canon = fs::canonicalize(p).unwrap_or_else(|_| PathBuf::from(p));
                canon == base_canonical
            })
            .count();
        assert_eq!(
            count, 1,
            "base repo should appear exactly once, got: {repo_paths:?}"
        );
        let wt_canonical = fs::canonicalize(&worktree_dir).unwrap();
        let wt_str = wt_canonical.to_string_lossy().to_string();
        assert!(
            !repo_paths.iter().any(|p| **p == wt_str),
            "worktree should not appear as separate repo, got: {repo_paths:?}"
        );
        let _ = fs::remove_dir_all(&scan_root);
    }

    #[test]
    fn resolve_worktree_base_finds_base_repo_from_git_file() {
        let base = TempRepo::new();
        base.commit_initial();
        let worktree_dir = base.path.parent().unwrap().join(format!(
            "wt-r-{}",
            base.path.file_name().unwrap().to_string_lossy()
        ));
        crate::git_bin::command()
            .current_dir(&base.path)
            .args([
                "worktree",
                "add",
                "-b",
                "dev",
                worktree_dir.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        let git_file = worktree_dir.join(".git");
        assert!(git_file.is_file());
        let resolved = resolve_worktree_base(&git_file).unwrap();
        let expected = fs::canonicalize(&base.path).unwrap();
        let got = fs::canonicalize(&resolved).unwrap();
        assert_eq!(got, expected);
    }

    #[tokio::test]
    async fn cleanup_scan_shows_checked_out_branch_only_as_worktree() {
        let repo = TempRepo::new();
        repo.commit_initial();
        let worktree_dir = repo.path.parent().unwrap().join(format!(
            "wt-cleanup-{}",
            repo.path.file_name().unwrap().to_string_lossy()
        ));
        let worktree_dir_text = worktree_dir.to_string_lossy().to_string();
        repo.git(&[
            "worktree",
            "add",
            "-b",
            "cleanup/linked",
            &worktree_dir_text,
            "main",
        ]);

        let response = git_ui_cleanup_scan(
            State(test_state()),
            HeaderMap::new(),
            ConnectInfo(remote()),
            Query(GitUiCleanupQuery {
                root: Some(repo.path.to_string_lossy().to_string()),
                cwd: None,
            }),
        )
        .await;
        assert_eq!(response.status(), StatusCode::OK);
        let body = response_json(response).await;
        let repos = body["repos"].as_array().unwrap();
        let cleanup_repo = repos
            .iter()
            .find(|item| item["path"].as_str() == Some(repo.path.to_str().unwrap()))
            .unwrap();
        let branch_names = cleanup_repo["branches"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|branch| branch["name"].as_str())
            .collect::<Vec<_>>();
        assert!(branch_names.contains(&"main"));
        assert!(
            !branch_names.contains(&"cleanup/linked"),
            "linked worktree branch should not render as branch cleanup candidate: {branch_names:?}"
        );
        let linked_worktree = cleanup_repo["worktrees"]
            .as_array()
            .unwrap()
            .iter()
            .find(|worktree| worktree["branch"].as_str() == Some("cleanup/linked"))
            .unwrap();
        assert_eq!(
            canonical_optional_path_string(linked_worktree["path"].as_str()),
            Some(canonical_path_string(&worktree_dir))
        );

        repo.git(&["worktree", "remove", "--force", &worktree_dir_text]);
    }

    #[test]
    fn discover_git_repos_skips_node_modules() {
        let base = TempRepo::new();
        base.commit_initial();
        let nm = base.path.join("node_modules");
        fs::create_dir_all(&nm).unwrap();
        let nested = nm.join("some-package");
        fs::create_dir_all(&nested).unwrap();
        fs::create_dir_all(nested.join(".git")).unwrap();
        let (repos, _) = discover_git_repos(&base.path).unwrap();
        let paths: Vec<String> = repos
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect();
        assert!(
            !paths.iter().any(|p| p.contains("node_modules")),
            "should skip node_modules, got: {paths:?}"
        );
    }

    #[test]
    fn git_ui_worktree_prune_dry_run_actual_and_invalid_expire() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let repo = TempRepo::new();
            repo.commit_initial();
            let worktree_dir = repo.path.parent().unwrap().join(format!(
                "{}-prunable-wt",
                repo.path.file_name().unwrap().to_string_lossy()
            ));
            let worktree_dir_text = worktree_dir.to_string_lossy().to_string();
            repo.git(&[
                "worktree",
                "add",
                "-b",
                "cleanup/prunable",
                &worktree_dir_text,
                "main",
            ]);
            fs::remove_dir_all(&worktree_dir).unwrap();

            let cwd = repo.path.to_str().unwrap().to_string();
            let state = test_state();

            let dry_run = git_ui_worktree_prune(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiWorktreePruneRequest {
                    cwd: cwd.clone(),
                    dry_run: Some(true),
                    expire: None,
                }),
            )
            .await;
            assert_eq!(dry_run.status(), StatusCode::OK);

            let prune = git_ui_worktree_prune(
                State(state.clone()),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiWorktreePruneRequest {
                    cwd: cwd.clone(),
                    dry_run: None,
                    expire: None,
                }),
            )
            .await;
            assert_eq!(prune.status(), StatusCode::OK);

            let invalid = git_ui_worktree_prune(
                State(state),
                HeaderMap::new(),
                ConnectInfo(remote()),
                Json(GitUiWorktreePruneRequest {
                    cwd,
                    dry_run: None,
                    expire: Some("-1hour".to_string()),
                }),
            )
            .await;
            assert_eq!(invalid.status(), StatusCode::BAD_REQUEST);
        });
    }

    #[test]
    fn socket_dispatch_rejects_unknown_methods_and_bad_params() {
        assert_eq!(
            socket_dispatch("git.nope", json!({})).unwrap_err(),
            "unknown git-ui method: git.nope"
        );
        // Every decode arm shares this error shape: a params object missing
        // the required fields must fail with the invalid-parameters prefix.
        let err = socket_dispatch("git.switch", json!({})).unwrap_err();
        assert!(
            err.starts_with("invalid parameters:"),
            "decode failures must carry the invalid-parameters prefix, got {err}"
        );
        // The no-cwd arms answer with their own fixed messages.
        assert_eq!(
            socket_dispatch("git.status", json!({})).unwrap_err(),
            "cwd is required"
        );
        assert_eq!(
            socket_dispatch("git.stashes", json!({ "cwd": null })).unwrap_err(),
            "cwd is required"
        );
    }

    #[test]
    fn socket_dispatch_answers_read_only_git_methods() {
        let repo = TempRepo::new();
        repo.commit_initial();
        repo.write("tracked.txt", "one\ntwo\n");
        repo.git(&["add", "tracked.txt"]);
        let cwd = repo.path.to_str().unwrap().to_string();

        let status = socket_dispatch("git.status", json!({ "cwd": cwd })).unwrap();
        assert_eq!(status["state"], "dirty");
        assert_eq!(status["staged"][0], "tracked.txt");

        let branches = socket_dispatch("git.branches", json!({ "cwd": &cwd })).unwrap();
        assert_eq!(branches["local"][0]["name"], "main");
        assert!(branches["local"][0]["current"].as_bool().unwrap());

        let log = socket_dispatch("git.log", json!({ "cwd": &cwd, "max": 5 })).unwrap();
        assert_eq!(log["commits"][0]["message"], "initial");

        let diff = socket_dispatch("git.diff", json!({ "cwd": &cwd, "scope": "staged" })).unwrap();
        assert_eq!(diff["files"][0]["path"], "tracked.txt");

        // Same rev on both sides of the compare yields an empty file list.
        let compare = socket_dispatch(
            "git.compare",
            json!({ "cwd": &cwd, "base": "HEAD", "target": "HEAD" }),
        )
        .unwrap();
        assert!(compare["files"].as_array().unwrap().is_empty());

        let path_info = socket_dispatch(
            "git.path_info",
            json!({ "cwd": &cwd, "path": "tracked.txt" }),
        )
        .unwrap();
        assert_eq!(path_info["file"], "tracked.txt");

        repo.git(&["remote", "add", "origin", "git@bitbucket.org:team/repo.git"]);
        let permalink = socket_dispatch(
            "git.permalink",
            json!({ "cwd": &cwd, "path": "tracked.txt" }),
        )
        .unwrap();
        assert_eq!(permalink["service"], "bitbucket");
        assert!(permalink["url"].as_str().unwrap().contains("/src/"));

        let blame =
            socket_dispatch("git.blame", json!({ "cwd": &cwd, "file": "tracked.txt" })).unwrap();
        assert!(blame["text"].as_str().unwrap().contains("\tone"));

        let file =
            socket_dispatch("git.file", json!({ "cwd": &cwd, "file": "tracked.txt" })).unwrap();
        assert_eq!(file["content"], "one\ntwo\n");

        let history = socket_dispatch(
            "git.file_history",
            json!({ "cwd": &cwd, "file": "tracked.txt" }),
        )
        .unwrap();
        assert_eq!(history["commits"].as_array().unwrap().len(), 1);

        let stashes = socket_dispatch("git.stashes", json!({ "cwd": &cwd })).unwrap();
        assert_eq!(stashes["stashes"], json!([]));

        let conflicts = socket_dispatch("git.conflicts", json!({ "cwd": &cwd })).unwrap();
        assert_eq!(conflicts["files"], json!([]));
        assert_eq!(conflicts["merge"], false);
        assert_eq!(conflicts["rebase"], false);

        let cleanup = socket_dispatch(
            "git.cleanup_scan",
            json!({ "root": repo.path.to_str().unwrap() }),
        )
        .unwrap();
        assert!(cleanup["repos"].as_array().unwrap().iter().any(|repo| {
            repo["path"]
                .as_str()
                .is_some_and(|path| path.ends_with("tracked.txt") || path.contains(".git"))
                || repo["branches"].as_array().is_some_and(|b| !b.is_empty())
        }));
        assert_eq!(cleanup["truncated"], false);
    }

    #[test]
    fn socket_dispatch_validates_required_cwd_and_file_pairs() {
        let repo = TempRepo::new();
        repo.commit_initial();
        let cwd = repo.path.to_str().unwrap().to_string();

        // Blame, file and file_history all require the cwd+file pair.
        for method in ["git.blame", "git.file", "git.file_history"] {
            let err = socket_dispatch(method, json!({ "cwd": &cwd })).unwrap_err();
            assert_eq!(err, "cwd and file are required", "method {method}");
        }
        // stash_show requires cwd on its own.
        assert_eq!(
            socket_dispatch("git.stash_show", json!({ "stash": "stash@{0}" })).unwrap_err(),
            "cwd is required"
        );
        // cleanup_scan needs root or cwd.
        assert_eq!(
            socket_dispatch("git.cleanup_scan", json!({})).unwrap_err(),
            "root is required"
        );
        // Path safety is enforced before any git spawn.
        assert_eq!(
            socket_dispatch("git.blame", json!({ "cwd": &cwd, "file": "../esc.txt" })).unwrap_err(),
            "invalid repository path"
        );
    }

    // The TUI switches branches through socket_dispatch; the webui's
    // worktree.list cache lives in the same process (builtin backend), so
    // every socket switch/delete/remove/prune must drop the cached rows
    // for the touched cwd. These tests ride the real registry the server
    // installs at startup.
    struct RegisteredCache {
        cache: std::sync::Arc<crate::WorktreeListCache>,
    }

    impl RegisteredCache {
        fn install() -> Self {
            let cache = std::sync::Arc::new(crate::WorktreeListCache::default());
            crate::register_worktree_list_cache(cache.clone());
            Self { cache }
        }

        fn seed(&self, cwd: &str, branch: &str) {
            self.cache
                .put(cwd, json!([{ "path": cwd, "branch": branch }]));
        }

        fn alive(&self, cwd: &str) -> bool {
            self.cache.get(&Some(cwd.to_string())).is_some()
        }
    }

    #[test]
    fn socket_switch_drops_cached_worktree_rows() {
        let repo = TempRepo::new();
        repo.commit_initial();
        repo.git(&["switch", "-c", "feature"]);
        repo.git(&["switch", "main"]);
        let cwd = repo.path.to_str().unwrap().to_string();
        let other = TempRepo::new();
        other.commit_initial();
        let other_cwd = other.path.to_str().unwrap().to_string();

        let registered = RegisteredCache::install();
        registered.seed(&cwd, "main");
        registered.seed(&other_cwd, "main");

        socket_dispatch("git.switch", json!({ "cwd": &cwd, "branch": "feature" })).unwrap();

        assert!(
            !registered.alive(&cwd),
            "the switched cwd must lose its cached worktree.list rows"
        );
        assert!(
            registered.alive(&other_cwd),
            "an untouched cwd keeps its cached rows"
        );
    }

    #[test]
    fn socket_branch_delete_auto_switch_drops_cached_worktree_rows() {
        let repo = TempRepo::new();
        repo.commit_initial();
        repo.git(&["switch", "-c", "feature"]);
        let cwd = repo.path.to_str().unwrap().to_string();

        let registered = RegisteredCache::install();
        registered.seed(&cwd, "feature");

        // Deleting the current branch auto-switches to main first; both
        // operations move HEAD, so the cached rows for this cwd are gone.
        socket_dispatch(
            "git.branch.delete",
            json!({ "cwd": &cwd, "branch": "feature", "confirmed": true }),
        )
        .unwrap();

        assert!(
            !registered.alive(&cwd),
            "deleting the current branch auto-switches, so the cached rows must drop"
        );
    }

    #[test]
    fn socket_worktree_remove_drops_rows_for_repo_and_removed_path() {
        let repo = TempRepo::new();
        repo.commit_initial();
        repo.git(&[
            "worktree",
            "add",
            "--detach",
            repo.path.join("side-checkout").to_str().unwrap(),
        ]);
        let cwd = repo.path.to_str().unwrap().to_string();
        let side = repo.path.join("side-checkout");
        let side_cwd = side.to_str().unwrap().to_string();

        let registered = RegisteredCache::install();
        registered.seed(&cwd, "main");
        registered.seed(&side_cwd, "detached");

        socket_dispatch(
            "git.worktree_remove",
            json!({ "cwd": &cwd, "path": &side_cwd, "confirmed": true }),
        )
        .unwrap();

        assert!(
            !registered.alive(&cwd),
            "the repo root loses its cached rows after a worktree removal"
        );
        assert!(
            !registered.alive(&side_cwd),
            "the removed checkout loses its cached rows too"
        );
    }

    #[test]
    fn socket_worktree_prune_drops_rows_only_when_something_was_pruned() {
        let repo = TempRepo::new();
        repo.commit_initial();
        let cwd = repo.path.to_str().unwrap().to_string();

        let registered = RegisteredCache::install();
        registered.seed(&cwd, "main");

        // A prune with nothing to remove keeps the cache: no rows changed.
        socket_dispatch("git.worktree_prune", json!({ "cwd": &cwd })).unwrap();
        assert!(
            registered.alive(&cwd),
            "a no-op prune must not drop fresh cached rows"
        );

        // A stale administrative entry (directory deleted behind git's
        // back) is a real prune: the cache must drop.
        let side = repo.path.join("pruned-checkout");
        repo.git(&["worktree", "add", "--detach", side.to_str().unwrap()]);
        std::fs::remove_dir_all(&side).unwrap();
        registered.seed(&cwd, "main");
        socket_dispatch("git.worktree_prune", json!({ "cwd": &cwd })).unwrap();
        assert!(
            !registered.alive(&cwd),
            "a prune that removed worktrees drops the cached rows"
        );
    }

    #[test]
    fn socket_dispatch_guards_destructive_confirmation_gates() {
        let repo = TempRepo::new();
        repo.commit_initial();
        let cwd = repo.path.to_str().unwrap().to_string();

        // Every destructive arm must refuse without its typed confirmation.
        assert_eq!(
            socket_dispatch("git.branch.delete", json!({ "cwd": &cwd, "branch": "x" }))
                .unwrap_err(),
            "branch deletion requires confirmation"
        );
        assert_eq!(
            socket_dispatch(
                "git.discard",
                json!({ "cwd": &cwd, "paths": ["tracked.txt"] })
            )
            .unwrap_err(),
            "discard requires confirmation"
        );
        assert_eq!(
            socket_dispatch("git.stash_drop", json!({ "cwd": &cwd })).unwrap_err(),
            "stash drop requires confirmation"
        );
        assert_eq!(
            socket_dispatch(
                "git.reset",
                json!({ "cwd": &cwd, "mode": "hard", "ref_name": "HEAD" })
            )
            .unwrap_err(),
            "hard reset requires typed confirmation"
        );
        assert_eq!(
            socket_dispatch("git.rebase", json!({ "cwd": &cwd, "upstream": "main" })).unwrap_err(),
            "rebase requires typed confirmation"
        );
        assert_eq!(
            socket_dispatch(
                "git.worktree_remove",
                json!({ "cwd": &cwd, "path": "/tmp" })
            )
            .unwrap_err(),
            "worktree removal requires confirmation"
        );
    }

    #[test]
    fn socket_dispatch_rejects_invalid_tokens_and_modes() {
        let repo = TempRepo::new();
        repo.commit_initial();
        let cwd = repo.path.to_str().unwrap().to_string();

        assert_eq!(
            socket_dispatch("git.switch", json!({ "cwd": &cwd, "branch": "-badbranch" }))
                .unwrap_err(),
            "invalid branch"
        );
        // Whitespace-only branch trims to empty inside the token guard.
        assert_eq!(
            socket_dispatch("git.switch", json!({ "cwd": &cwd, "branch": "   " })).unwrap_err(),
            "invalid branch"
        );
        assert_eq!(
            socket_dispatch(
                "git.reset",
                json!({ "cwd": &cwd, "mode": "sideways", "ref_name": "HEAD" })
            )
            .unwrap_err(),
            "invalid reset mode"
        );
        assert_eq!(
            socket_dispatch(
                "git.tag",
                json!({ "cwd": &cwd, "tag_name": "v 1.0", "ref_name": "HEAD" })
            )
            .unwrap_err(),
            "invalid tag"
        );
        assert_eq!(
            socket_dispatch("git.fetch", json!({ "cwd": &cwd, "branch": "--evil" })).unwrap_err(),
            "invalid branch"
        );
        assert_eq!(
            socket_dispatch("git.commit", json!({ "cwd": &cwd, "title": "   " })).unwrap_err(),
            "commit title is required"
        );
        assert_eq!(
            socket_dispatch(
                "git.conflict_action",
                json!({ "cwd": &cwd, "action": "explode" })
            )
            .unwrap_err(),
            "invalid conflict action"
        );
        assert_eq!(
            socket_dispatch("git.apply_patch", json!({ "cwd": &cwd, "patch": "   " })).unwrap_err(),
            "patch or chunk selector (file, chunk_index) is required"
        );
    }

    #[test]
    fn socket_dispatch_performs_write_operations() {
        let repo = TempRepo::new();
        repo.commit_initial();
        let cwd = repo.path.to_str().unwrap().to_string();

        repo.write("feature.txt", "feature\n");
        let staged = socket_dispatch(
            "git.stage",
            json!({ "cwd": &cwd, "paths": ["feature.txt"] }),
        )
        .unwrap();
        assert_eq!(staged["ok"], true);
        assert_eq!(
            repo.git(&["diff", "--cached", "--name-only"]).trim(),
            "feature.txt"
        );

        let unstaged = socket_dispatch(
            "git.unstage",
            json!({ "cwd": &cwd, "paths": ["feature.txt"] }),
        )
        .unwrap();
        assert_eq!(unstaged["ok"], true);
        assert_eq!(repo.git(&["diff", "--cached", "--name-only"]).trim(), "");

        // Stash the edit with an explicit message, then bring it back.
        let stashed = socket_dispatch(
            "git.stash",
            json!({ "cwd": &cwd, "paths": ["feature.txt"], "message": "socket stash" }),
        )
        .unwrap();
        assert_eq!(stashed["ok"], true);
        let stash_list = socket_dispatch("git.stashes", json!({ "cwd": &cwd })).unwrap();
        assert_eq!(stash_list["stashes"][0]["message"], "On main: socket stash");
        assert!(!repo.path.join("feature.txt").exists());

        let applied =
            socket_dispatch("git.stash_apply", json!({ "cwd": &cwd, "pop": true })).unwrap();
        assert_eq!(applied["ok"], true);
        assert!(repo.path.join("feature.txt").exists());

        // Discard the now-dirty file via the confirmed socket arm.
        let discarded = socket_dispatch(
            "git.discard",
            json!({ "cwd": &cwd, "paths": ["feature.txt"], "confirmed": true }),
        )
        .unwrap();
        assert_eq!(discarded["ok"], true);
        assert!(!repo.path.join("feature.txt").exists());

        // Switch arm: create=false takes the plain switch form.
        repo.git(&["switch", "-c", "side"]);
        let switched = socket_dispatch(
            "git.switch",
            json!({ "cwd": &cwd, "branch": "main", "create": false }),
        )
        .unwrap();
        assert_eq!(switched["ok"], true);
        assert_eq!(repo.git(&["branch", "--show-current"]).trim(), "main");

        // Stash the file so the working tree has no staged content yet.
        // The tag arm runs against whatever HEAD is at this point.
        let tagged = socket_dispatch(
            "git.tag",
            json!({ "cwd": &cwd, "tag_name": "v1.0.0", "ref_name": "HEAD" }),
        )
        .unwrap();
        assert_eq!(tagged["tag"], "v1.0.0");
        assert!(repo
            .git(&["tag", "-l"])
            .lines()
            .any(|tag| tag.trim() == "v1.0.0"));

        // conflict_resolve mark mode stages a dirty file, giving the
        // commit arm something to commit.
        repo.write("tracked.txt", "one\nmodified\n");
        let resolved = socket_dispatch(
            "git.conflict_resolve",
            json!({ "cwd": &cwd, "path": "tracked.txt", "mode": "mark" }),
        )
        .unwrap();
        assert_eq!(resolved["ok"], true);
        assert_eq!(
            repo.git(&["diff", "--cached", "--name-only"]).trim(),
            "tracked.txt"
        );
        let committed = socket_dispatch(
            "git.commit",
            json!({ "cwd": &cwd, "title": "socket commit", "body": "extra line" }),
        )
        .unwrap();
        assert_eq!(committed["ok"], true);
        assert_eq!(
            repo.git(&["log", "-1", "--format=%B"]).trim(),
            "socket commit\n\nextra line"
        );

        // write_file + conflict guard via the socket transport.
        let written = socket_dispatch(
            "git.file_write",
            json!({ "cwd": &cwd, "path": "tracked.txt", "content": "one\noverwritten\n" }),
        )
        .unwrap();
        assert_eq!(written["ok"], true);
        assert!(written["hash"].as_str().unwrap().len() >= 40);
        assert_eq!(
            fs::read_to_string(repo.path.join("tracked.txt")).unwrap(),
            "one\noverwritten\n"
        );
        let conflicted = socket_dispatch(
            "git.file_write",
            json!({
                "cwd": &cwd,
                "path": "tracked.txt",
                "content": "clobbered\n",
                "expected_hash": "not-the-current-hash"
            }),
        )
        .unwrap_err();
        assert!(conflicted.contains("file changed on disk"));

        // worktree prune with dry_run answers ok without touching refs.
        let pruned = socket_dispatch(
            "git.worktree_prune",
            json!({ "cwd": &cwd, "dry_run": true }),
        )
        .unwrap();
        assert_eq!(pruned["ok"], true);

        // Empty paths list is rejected before any git spawn.
        assert_eq!(
            socket_dispatch("git.stage", json!({ "cwd": &cwd, "paths": [] })).unwrap_err(),
            "paths are required"
        );
    }

    #[test]
    fn socket_branch_token_treats_blank_as_absent() {
        // The pull/push/fetch arms trim the branch: whitespace-only values
        // must behave like None, not like an empty git argument.
        assert_eq!(socket_branch_token(None), Ok(None));
        assert_eq!(socket_branch_token(Some("   ")), Ok(None));
        let trimmed = socket_branch_token(Some("  main ")).unwrap();
        assert_eq!(trimmed.as_deref(), Some("main"));
        assert!(socket_branch_token(Some("--push")).is_err());
    }

    #[test]
    fn git_spawn_maps_payload_errors_and_join_failures() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let ok = git_spawn(|| Ok(json!({ "ok": true }))).await;
            assert_eq!(ok.status(), StatusCode::OK);
            let bytes = to_bytes(ok.into_body(), 1024).await.unwrap();
            assert_eq!(serde_json::from_slice::<Value>(&bytes).unwrap()["ok"], true);

            // Payload errors keep their status and message body.
            let err =
                git_spawn(|| Err((StatusCode::BAD_REQUEST, "bad repo path".to_string()))).await;
            assert_eq!(err.status(), StatusCode::BAD_REQUEST);
            let bytes = to_bytes(err.into_body(), 1024).await.unwrap();
            let body = serde_json::from_slice::<Value>(&bytes).unwrap();
            assert_eq!(body["error"], "bad repo path");

            // A payload that panics surfaces the join failure as a 500 body.
            let panicked = git_spawn(|| -> Result<Value, (StatusCode, String)> {
                panic!("worker exploded");
            })
            .await;
            assert_eq!(panicked.status(), StatusCode::INTERNAL_SERVER_ERROR);
            let bytes = to_bytes(panicked.into_body(), 1024).await.unwrap();
            let body = serde_json::from_slice::<Value>(&bytes).unwrap();
            assert!(body["error"].as_str().unwrap().contains("worker exploded"));
        });
    }

    #[test]
    fn git_status_parses_rename_untracked_and_detached_rows() {
        let repo = TempRepo::new();
        repo.commit_initial();
        // Rename produces a type-2 row whose path field is "new\told".
        repo.git(&["mv", "tracked.txt", "renamed.txt"]);
        repo.write("untracked.txt", "fresh\n");
        let cwd = repo.path.to_str().unwrap().to_string();

        let status = git_status_blocking(cwd.clone()).unwrap();
        assert_eq!(status["state"], "dirty");
        // A staged rename shows R. (rename staged, worktree unmodified), so
        // only the staged list carries the new path.
        assert_eq!(status["staged"], json!(["renamed.txt"]));
        assert_eq!(status["unstaged"], json!([]));
        assert_eq!(status["untracked"], json!(["untracked.txt"]));

        // Detached HEAD keeps the parenthesized branch.head marker.
        repo.git(&["checkout", "--detach", "HEAD"]);
        let detached = git_status_blocking(cwd).unwrap();
        assert_eq!(detached["branch"], "(detached)");
        assert_eq!(detached["state"], "dirty");
    }

    #[test]
    fn git_status_counts_stashes_and_answers_nogit_or_invalid_cwds() {
        let repo = TempRepo::new();
        repo.commit_initial();
        repo.write("tracked.txt", "two\n");
        repo.git(&["stash", "push", "-m", "first"]);
        repo.write("tracked.txt", "three\n");
        repo.git(&["stash", "push", "-m", "second"]);
        let cwd = repo.path.to_str().unwrap().to_string();

        // Both stashes landed and the working tree is clean again.
        let status = git_status_blocking(cwd).unwrap();
        assert_eq!(status["stashes"], 2);
        assert_eq!(status["warnings"], json!([]));
        assert_eq!(status["state"], "clean");

        // A cwd that exists but is not a git work tree answers the nogit
        // payload through the blocking body too.
        let (plain, _guard) = crate::tests::temp_guard("herdr-webui-git-ui-block-nogit");
        let nogit = git_status_blocking(plain.to_string_lossy().to_string()).unwrap();
        assert_eq!(nogit["state"], "cleanup only");
        assert_eq!(nogit["branch"], "No Git repository");
        assert!(nogit["not_git_repository"].as_bool().unwrap());

        // A cwd string that is not a valid token fails validation before
        // any spawn; a missing folder surfaces git's spawn failure as 502.
        let invalid = git_status_blocking("-flag".to_string()).unwrap_err();
        assert_eq!(invalid.0, StatusCode::BAD_REQUEST);
        assert_eq!(invalid.1, "invalid repository path");
        let missing = git_status_blocking("definitely-missing-folder-xyz".to_string()).unwrap_err();
        assert_eq!(missing.0, StatusCode::BAD_GATEWAY);
        assert!(missing.1.contains("cannot change to"));
    }

    #[test]
    fn rail_status_helpers_derive_state_and_branch_from_porcelain() {
        let clean = "# branch.oid abc\n# branch.head main\n";
        assert_eq!(rail_state_from_status(clean), "clean");
        assert_eq!(rail_branch_from_status(clean), "main");

        let dirty = "# branch.head main\n1 .M N... 100644 100644 100644 h h h a.txt\n";
        assert_eq!(rail_state_from_status(dirty), "dirty");

        let untracked = "# branch.head main\n? new.txt\n";
        assert_eq!(rail_state_from_status(untracked), "dirty");

        // AA/DD and any U combination outrank dirty for the conflict tint.
        let both_added = "# branch.head main\n1 AA N... 0 0 0 0 0 0 both.txt\n";
        assert_eq!(rail_state_from_status(both_added), "conflicts");
        let staged_unmerged = "# branch.head main\n1 U. N... 0 0 0 0 0 0 u.txt\n";
        assert_eq!(rail_state_from_status(staged_unmerged), "conflicts");
        let unmerged_row = "# branch.head main\nu UU N... 0 0 0 0 0 0 0 u.txt\n";
        assert_eq!(rail_state_from_status(unmerged_row), "conflicts");

        // A branch header without branch.head answers an empty branch name.
        assert_eq!(rail_branch_from_status("# branch.oid only\n"), "");
    }

    #[test]
    fn repo_relative_and_path_info_helpers_cover_the_edge_cases() {
        let repo = TempRepo::new();
        repo.commit_initial();
        repo.write("nested/deep/file.txt", "x\n");
        let root = fs::canonicalize(&repo.path).unwrap();

        // Same-dir relative path stays as-is.
        assert_eq!(
            repo_relative_path(&root, &root, "tracked.txt").unwrap(),
            "tracked.txt"
        );
        // The file component of a cwd below the root is preserved.
        let nested = root.join("nested");
        assert_eq!(
            repo_relative_path(&root, &nested, "deep/file.txt").unwrap(),
            "nested/deep/file.txt"
        );
        // A path resolving to the repo root itself is rejected.
        assert_eq!(
            repo_relative_path(&root, &root, "").unwrap_err(),
            "file path resolves to the repository root"
        );
        // A cwd outside the repo cannot produce a repo-relative path.
        let outside = std::env::temp_dir();
        assert_eq!(
            repo_relative_path(&root, &outside, "tracked.txt").unwrap_err(),
            "file is outside the git repository"
        );

        // path_info rejects a cwd that is not a repository.
        let (plain, _guard) = crate::tests::temp_guard("herdr-webui-git-ui-pathinfo-nogit");
        let err =
            git_ui_path_info_blocking(plain.to_string_lossy().to_string(), "some.txt".to_string())
                .unwrap_err();
        assert_eq!(err.0, StatusCode::BAD_REQUEST);
        assert!(err.1.contains("not a git repository"));
    }

    #[test]
    fn permalink_helpers_reject_unsupported_and_unreadable_remotes() {
        // No scheme and no user@host:port shape stays unsupported.
        assert_eq!(normalize_git_remote_url(""), None);
        assert_eq!(normalize_git_remote_url("   "), None);
        assert_eq!(normalize_git_remote_url("local-path/repo"), None);
        // git+ssh:// is normalized like ssh://.
        assert_eq!(
            normalize_git_remote_url("git+ssh://git@gitlab.com/team/repo.git").as_deref(),
            Some("https://gitlab.com/team/repo")
        );
        // The user info is stripped from the host half.
        assert_eq!(
            normalize_git_remote_url("https://user:pass@example.com/team/repo").as_deref(),
            Some("https://example.com/team/repo")
        );
        // A host with an empty path is rejected.
        assert_eq!(normalize_git_remote_url("https://example.com/"), None);
        assert_eq!(normalize_git_remote_url("https:///only-path"), None);

        // The encode helper percent-encodes every non-URL-safe byte per
        // segment, keeping the separators; + is treated as unsafe and
        // percent-encoded like any other reserved byte.
        assert_eq!(
            encode_git_permalink_path("src/file name.rs"),
            "src/file%20name.rs"
        );
        assert_eq!(
            encode_git_permalink_path("a+b#c/d\u{00e9}.rs"),
            "a%2Bb%23c/d%C3%A9.rs"
        );

        let repo = TempRepo::new();
        repo.commit_initial();
        let cwd = repo.path.to_str().unwrap().to_string();
        // A repo with no origin and no upstream cannot build a permalink.
        let err = git_ui_permalink_blocking(cwd, "tracked.txt".to_string()).unwrap_err();
        assert_eq!(err.0, StatusCode::BAD_REQUEST);
        assert!(err.1.contains("no upstream"));
    }

    #[test]
    fn socket_dispatch_covers_remaining_write_arms() {
        let repo = TempRepo::new();
        repo.commit_initial();
        let cwd = repo.path.to_str().unwrap().to_string();

        // rail_status echoes one derived payload per workspace id.
        let rail = socket_dispatch(
            "git.rail_status",
            json!({ "workspaces": [
                { "workspace_id": "a", "cwd": &cwd },
                { "workspace_id": "b", "cwd": &cwd }
            ]}),
        )
        .unwrap();
        assert_eq!(rail["items"].as_array().unwrap().len(), 2);
        assert_eq!(rail["items"][0]["workspace_id"], "a");
        assert_eq!(rail["items"][0]["state"], "clean");
        assert_eq!(rail["items"][1]["workspace_id"], "b");

        // switch with create=true takes the switch -c form.
        let created = socket_dispatch(
            "git.switch",
            json!({ "cwd": &cwd, "branch": "fresh", "create": true }),
        )
        .unwrap();
        assert_eq!(created["ok"], true);
        assert_eq!(repo.git(&["branch", "--show-current"]).trim(), "fresh");

        // branch.delete with confirmation removes a non-current branch.
        repo.git(&["switch", "main"]);
        let deleted = socket_dispatch(
            "git.branch.delete",
            json!({ "cwd": &cwd, "branch": "fresh", "confirmed": true }),
        )
        .unwrap();
        assert_eq!(deleted["ok"], true);
        assert!(!repo
            .git(&["branch", "--list"])
            .lines()
            .any(|line| line.contains("fresh")));

        // stash_show answers a parsed diff for an existing stash.
        repo.write("tracked.txt", "two\n");
        repo.git(&["stash", "push", "-m", "wip"]);
        let shown = socket_dispatch("git.stash_show", json!({ "cwd": &cwd })).unwrap();
        assert!(shown["files"]
            .as_array()
            .unwrap()
            .iter()
            .any(|file| { file["path"].as_str() == Some("tracked.txt") }));

        // stash_drop with confirmation removes the stash entry.
        let dropped =
            socket_dispatch("git.stash_drop", json!({ "cwd": &cwd, "confirmed": true })).unwrap();
        assert_eq!(dropped["ok"], true);
        assert_eq!(repo.git(&["stash", "list"]).trim(), "");

        // reset via the socket takes the same mode strings as the HTTP arm.
        repo.write("tracked.txt", "three\n");
        repo.git(&["add", "tracked.txt"]);
        let reset = socket_dispatch(
            "git.reset",
            json!({ "cwd": &cwd, "mode": "mixed", "ref_name": "HEAD" }),
        )
        .unwrap();
        assert_eq!(reset["ok"], true);
        assert_eq!(repo.git(&["diff", "--cached", "--name-only"]).trim(), "");
        let hard = socket_dispatch(
            "git.reset",
            json!({
                "cwd": &cwd,
                "mode": "hard",
                "ref_name": "HEAD",
                "confirmation": "reset hard"
            }),
        )
        .unwrap();
        assert_eq!(hard["ok"], true);
        assert_eq!(
            fs::read_to_string(repo.path.join("tracked.txt")).unwrap(),
            "one\n"
        );

        // apply_patch with a chunk selector regenerates the patch from the
        // working diff and applies it back to the index.
        repo.write("tracked.txt", "one\npatched\n");
        let applied = socket_dispatch(
            "git.apply_patch",
            json!({
                "cwd": &cwd,
                "scope": "working",
                "file": "tracked.txt",
                "chunk_index": 0,
                "cached": true
            }),
        )
        .unwrap();
        assert_eq!(applied["ok"], true);
        assert_eq!(
            repo.git(&["diff", "--cached", "--name-only"]).trim(),
            "tracked.txt"
        );
        repo.git(&["restore", "--staged", "tracked.txt"]);

        // conflict_action with a valid action reaches the blocking body; a
        // repo with no merge in progress fails the git call itself.
        let aborted = socket_dispatch(
            "git.conflict_action",
            json!({ "cwd": &cwd, "action": "merge-abort" }),
        );
        assert!(aborted.is_err());
        assert!(aborted.unwrap_err().contains("no merge to abort"));

        // worktree_remove with confirmation protects the primary worktree.
        let remove = socket_dispatch(
            "git.worktree_remove",
            json!({ "cwd": &cwd, "path": &cwd, "confirmed": true }),
        )
        .unwrap_err();
        assert!(remove.contains("primary worktree cannot be removed"));

        // fetch/pull/push without a remote surface the git failure.
        let fetched = socket_dispatch("git.fetch", json!({ "cwd": &cwd })).unwrap_err();
        assert!(fetched.contains("does not appear to be a git repository"));
    }

    #[test]
    fn map_status_and_decode_shape_the_socket_error_vocabulary() {
        // map_status keeps only the message half of the HTTP pair.
        assert_eq!(
            map_status(Err((StatusCode::BAD_GATEWAY, "boom".to_string()))),
            Err("boom".to_string())
        );
        assert_eq!(
            map_status(Ok(json!({ "ok": true }))),
            Ok(json!({ "ok": true }))
        );
        // optional_cwd answers the fixed missing-cwd message.
        assert_eq!(optional_cwd(&json!({ "cwd": "/tmp" })).unwrap(), "/tmp");
        assert_eq!(optional_cwd(&json!({})).unwrap_err(), "cwd is required");
    }

    #[test]
    fn socket_dispatch_covers_pull_push_rebase_and_stash_path_arms() {
        let repo = TempRepo::new();
        let cwd = repo.path.to_string_lossy().to_string();

        // pull and push without a remote surface the git failure text.
        // A fresh repo has no tracking branch, so pull reports the missing
        // upstream; push reports the missing push destination.
        let pulled = socket_dispatch("git.pull", json!({ "cwd": &cwd })).unwrap_err();
        assert!(pulled.contains("no tracking information"));
        let pushed =
            socket_dispatch("git.push", json!({ "cwd": &cwd, "mode": "regular" })).unwrap_err();
        assert!(pushed.contains("No configured push destination"));

        // rebase without the typed confirmation is rejected first.
        assert_eq!(
            socket_dispatch("git.rebase", json!({ "cwd": &cwd, "upstream": "main" })).unwrap_err(),
            "rebase requires typed confirmation"
        );

        // stash with explicit paths forwards the validated list; a path
        // escape is rejected before any git call runs.
        assert_eq!(
            socket_dispatch("git.stash", json!({ "cwd": &cwd, "paths": ["../escape"] }))
                .unwrap_err(),
            "invalid repository path"
        );
        let stashed = socket_dispatch(
            "git.stash",
            json!({ "cwd": &cwd, "paths": ["a.txt"], "message": "keep" }),
        );
        // A repo without an initial commit cannot stash, which still
        // exercises the paths plumbing end to end.
        let err = stashed.unwrap_err();
        assert!(err.contains("You do not have the initial commit"));
    }

    #[test]
    fn socket_dispatch_switch_and_checkout_validate_branch_tokens() {
        let repo = TempRepo::new();
        let cwd = repo.path.to_string_lossy().to_string();

        // switch with an empty branch hits the token guard first, which
        // reports the invalid-branch message before the required check.
        assert_eq!(
            socket_dispatch("git.switch", json!({ "cwd": &cwd, "branch": "  " })).unwrap_err(),
            "invalid branch"
        );
        // create with a bad base token is rejected by the token guard.
        assert_eq!(
            socket_dispatch(
                "git.switch",
                json!({ "cwd": &cwd, "branch": "topic", "create": true, "base": "-bad" })
            )
            .unwrap_err(),
            "invalid base"
        );
        // A missing branch key fails the shared decode before the guard.
        assert!(socket_dispatch("git.switch", json!({ "cwd": &cwd }))
            .unwrap_err()
            .starts_with("invalid parameters:"));
    }

    #[test]
    fn repo_relative_path_and_git_remote_lookup_cover_their_fallbacks() {
        let repo = TempRepo::new();
        repo.write("README.md", "hi\n");
        repo.git(&["add", "."]);
        repo.git(&["commit", "-m", "init"]);
        let cwd = repo.path.to_string_lossy().to_string();

        // repo_relative_path answers repo-relative text for nested cwd.
        assert_eq!(
            repo_relative_path(&repo.path, &repo.path, "README.md").unwrap(),
            "README.md"
        );
        // A file outside the repository is rejected.
        assert_eq!(
            repo_relative_path(&repo.path, &std::env::temp_dir(), "x.txt").unwrap_err(),
            "file is outside the git repository"
        );

        // git_repo_root errors when the directory is not a git repository.
        let plain =
            std::env::temp_dir().join(format!("herdr-webui-git-ui-plain-{}", std::process::id()));
        let _ = fs::remove_dir_all(&plain);
        fs::create_dir_all(&plain).unwrap();
        assert!(git_repo_root(plain.to_str().unwrap()).is_err());
        let _ = fs::remove_dir_all(plain);

        // git_origin_or_upstream_remote without remotes and without an
        // upstream answers the fixed not-configured message.
        assert_eq!(
            git_origin_or_upstream_remote(&cwd).unwrap_err(),
            "git remote origin is not configured and current branch has no upstream"
        );
    }
}
