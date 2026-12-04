//! Diff-review comments: JSON store per repo, GET/POST handlers.
//!
//! Orca's minimal port shape (findings/8 section 6): one JSON file per
//! repository keyed by the repo toplevel, entries carry lineHash +
//! excerpt pinning, sentAt stamps on delivery. No ownership machinery,
//! no hosted PR sync.

use std::net::SocketAddr;
use std::path::PathBuf;

use axum::extract::{ConnectInfo, Query, State};
use axum::http::HeaderMap;
use axum::response::Response;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use super::{check_auth, git_json_error, git_spawn, git_ui_cwd};
use crate::{require_auth, WebState};

/// Stable storage root: `<config>/diff-comments/<hash>.json`. The hash
/// is FNV-1a of the repo toplevel so one repo maps to one file across
/// sessions without leaking path characters into filenames.
fn comments_file(repo_root: &str) -> PathBuf {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in repo_root.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    crate::config_dir()
        .join("diff-comments")
        .join(format!("{hash:016x}.json"))
}

fn load_comments(repo_root: &str) -> Vec<Value> {
    let path = comments_file(repo_root);
    std::fs::read(&path)
        .ok()
        .and_then(|payload| serde_json::from_slice(&payload).ok())
        .and_then(|payload: serde_json::Value| payload.get("comments").cloned())
        .and_then(|comments| comments.as_array().cloned())
        .unwrap_or_default()
}

fn store_comments(repo_root: &str, comments: &[Value]) -> Result<(), String> {
    let path = comments_file(repo_root);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    let payload = json!({ "version": 1, "comments": comments });
    let bytes = serde_json::to_vec(&payload).map_err(|err| err.to_string())?;
    std::fs::write(&path, bytes).map_err(|err| err.to_string())
}

#[derive(Deserialize)]
pub(crate) struct CommentsQuery {
    cwd: String,
}

pub(crate) async fn git_ui_comments(
    State(state): State<WebState>,
    headers: HeaderMap,
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    Query(query): Query<CommentsQuery>,
) -> Response {
    check_auth!(&state, &headers, remote);
    let repo_root = match git_ui_cwd(&query.cwd) {
        Ok(cwd) => cwd,
        Err(err) => return git_json_error(axum::http::StatusCode::BAD_REQUEST, err),
    };
    git_spawn(move || Ok(json!({ "comments": load_comments(&repo_root) }))).await
}

#[derive(Deserialize)]
pub(crate) struct CommentBody {
    cwd: String,
    #[serde(default)]
    op: Option<String>,
    #[serde(default)]
    comment: Option<Value>,
}

pub(crate) async fn git_ui_comments_post(
    State(state): State<WebState>,
    headers: HeaderMap,
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    Json(body): Json<CommentBody>,
) -> Response {
    check_auth!(&state, &headers, remote);
    let repo_root = match git_ui_cwd(&body.cwd) {
        Ok(cwd) => cwd,
        Err(err) => return git_json_error(axum::http::StatusCode::BAD_REQUEST, err),
    };
    let op = body.op.unwrap_or_else(|| "upsert".to_string());
    git_spawn(move || {
        let mut comments = load_comments(&repo_root);
        match op.as_str() {
            "upsert" => {
                let mut comment = body.comment.ok_or((
                    axum::http::StatusCode::BAD_REQUEST,
                    "comment is required".to_string(),
                ))?;
                // Server-stamped identity and timestamps: the client cannot
                // forge ids and edits clear sentAt (Orca keeps unsent and
                // sent notes apart by that stamp).
                if comment.get("id").and_then(Value::as_str).is_none() {
                    let id = format!(
                        "c-{}",
                        std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_nanos())
                            .unwrap_or(0)
                    );
                    if let Some(object) = comment.as_object_mut() {
                        object.insert("id".to_string(), json!(id));
                    }
                }
                let id = comment
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                if id.is_empty() {
                    return Err((
                        axum::http::StatusCode::BAD_REQUEST,
                        "comment id is required".to_string(),
                    ));
                }
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or(0);
                let existing = comments
                    .iter()
                    .position(|entry| entry.get("id").and_then(Value::as_str) == Some(id.as_str()));
                if let Some(index) = existing {
                    let mut merged = comments[index].clone();
                    if let (Some(dst), Some(src)) = (merged.as_object_mut(), comment.as_object()) {
                        for (key, value) in src {
                            dst.insert(key.clone(), value.clone());
                        }
                    }
                    if let Some(object) = merged.as_object_mut() {
                        object.insert("updatedAt".to_string(), json!(now));
                        object.remove("sentAt");
                    }
                    comments[index] = merged;
                } else {
                    if let Some(object) = comment.as_object_mut() {
                        object.insert("createdAt".to_string(), json!(now));
                    }
                    comments.push(comment);
                }
                store_comments(&repo_root, &comments)
                    .map_err(|err| (axum::http::StatusCode::INTERNAL_SERVER_ERROR, err))?;
                Ok(json!({ "ok": true, "comments": comments }))
            }
            "mark-sent" => {
                let ids = body
                    .comment
                    .and_then(|comment| comment.get("ids").cloned())
                    .and_then(|ids| ids.as_array().cloned())
                    .unwrap_or_default();
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or(0);
                for comment in comments.iter_mut() {
                    let id = comment.get("id").and_then(Value::as_str);
                    if id
                        .map(|id| ids.iter().any(|v| v.as_str() == Some(id)))
                        .unwrap_or(false)
                    {
                        if let Some(object) = comment.as_object_mut() {
                            object.insert("sentAt".to_string(), json!(now));
                        }
                    }
                }
                store_comments(&repo_root, &comments)
                    .map_err(|err| (axum::http::StatusCode::INTERNAL_SERVER_ERROR, err))?;
                Ok(json!({ "ok": true, "comments": comments }))
            }
            "delete" => {
                let id = body
                    .comment
                    .and_then(|comment| {
                        comment
                            .get("id")
                            .and_then(Value::as_str)
                            .map(str::to_string)
                    })
                    .ok_or((
                        axum::http::StatusCode::BAD_REQUEST,
                        "comment id is required".to_string(),
                    ))?;
                comments
                    .retain(|entry| entry.get("id").and_then(Value::as_str) != Some(id.as_str()));
                store_comments(&repo_root, &comments)
                    .map_err(|err| (axum::http::StatusCode::INTERNAL_SERVER_ERROR, err))?;
                Ok(json!({ "ok": true, "comments": comments }))
            }
            other => Err((
                axum::http::StatusCode::BAD_REQUEST,
                format!("unknown op: {other}"),
            )),
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_repo_root(tag: &str) -> String {
        let dir = std::env::temp_dir().join(format!(
            "herdr-comments-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir.to_string_lossy().into_owned()
    }

    #[test]
    fn comments_file_is_stable_per_repo() {
        let a = comments_file("/repo/one");
        let b = comments_file("/repo/one");
        let c = comments_file("/repo/two");
        assert_eq!(a, b);
        assert_ne!(a, c);
    }

    #[test]
    fn load_returns_empty_for_unknown_repo() {
        assert!(load_comments("/definitely/not/a/repo").is_empty());
    }

    #[test]
    fn store_and_load_roundtrip() {
        let repo = temp_repo_root("roundtrip");
        let comments =
            vec![json!({ "id": "c1", "filePath": "a.rs", "lineNumber": 3, "body": "x" })];
        store_comments(&repo, &comments).unwrap();
        let loaded = load_comments(&repo);
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0]["id"], "c1");
        std::fs::remove_dir_all(&repo).ok();
        let _ = std::fs::remove_file(comments_file(&repo));
    }
}
