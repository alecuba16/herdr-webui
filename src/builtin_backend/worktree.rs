//! Git worktree helpers for the worktree.* methods.

use super::*;

pub(super) fn run_git(cwd: &Path, args: &[&str]) -> Result<(), String> {
    let output = crate::git_bin::command()
        .arg("-C")
        .arg(cwd)
        .args(args)
        .output()
        .map_err(|err| err.to_string())?;
    if output.status.success() {
        Ok(())
    } else {
        Err(git_output_error(output))
    }
}

pub(super) fn git_output(cwd: &Path, args: &[&str]) -> Result<String, String> {
    let output = crate::git_bin::command()
        .arg("-C")
        .arg(cwd)
        .args(args)
        .output()
        .map_err(|err| err.to_string())?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    } else {
        Err(git_output_error(output))
    }
}

pub(super) fn git_output_error(output: std::process::Output) -> String {
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !stderr.is_empty() {
        stderr
    } else {
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    }
}

pub(super) fn parse_git_worktrees(raw: &str) -> Vec<Value> {
    let mut rows = Vec::new();
    let mut current_path: Option<String> = None;
    let mut branch: Option<String> = None;
    let mut detached = false;
    let flush = |rows: &mut Vec<Value>,
                 current_path: &mut Option<String>,
                 branch: &mut Option<String>,
                 detached: &mut bool| {
        if let Some(path) = current_path.take() {
            rows.push(json!({
                "path": path,
                "branch": branch.take(),
                "is_bare": false,
                "is_detached": *detached,
                "is_prunable": false,
                "is_linked_worktree": true,
                "open_workspace_id": null,
                "label": Path::new(&path).file_name().and_then(|name| name.to_str()).unwrap_or(&path),
            }));
            *detached = false;
        }
    };
    for line in raw.lines() {
        if let Some(path) = line.strip_prefix("worktree ") {
            flush(&mut rows, &mut current_path, &mut branch, &mut detached);
            current_path = Some(path.to_string());
        } else if let Some(value) = line.strip_prefix("branch ") {
            branch = Some(value.trim_start_matches("refs/heads/").to_string());
        } else if line == "detached" {
            detached = true;
        }
    }
    flush(&mut rows, &mut current_path, &mut branch, &mut detached);
    rows
}

pub(super) fn enrich_worktree_commit_dates(rows: &mut [Value]) {
    for row in rows {
        let Some(path) = row.get("path").and_then(Value::as_str).map(str::to_string) else {
            continue;
        };
        let Ok(text) = git_output(Path::new(&path), &["log", "-1", "--format=%cI%x00%H"]) else {
            continue;
        };
        let mut parts = text.split('\0');
        let date = parts.next().unwrap_or_default().trim();
        let hash = parts.next().unwrap_or_default().trim();
        if let Some(object) = row.as_object_mut() {
            if !date.is_empty() {
                object.insert("last_commit_at".to_string(), json!(date));
            }
            if !hash.is_empty() {
                object.insert("last_commit_hash".to_string(), json!(hash));
            }
        }
    }
}

pub(super) fn worktree_activity_key(row: &Value) -> String {
    row.get("last_commit_at")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

/// Resolve a user-typed create base to a qualified ref the same way
/// Orca does: full refs pass through, slash names prefer the remote
/// (a tag cannot shadow a branch), bare names try the local branch,
/// and anything unresolved (commit SHAs) rides as-is.
pub(super) fn resolve_worktree_base_ref(repo: &Path, base: &str) -> String {
    let base = base.trim();
    if base.is_empty() || base == "HEAD" || base.starts_with("refs/") {
        return base.to_string();
    }
    if base.contains('/') {
        for candidate in [format!("refs/remotes/{base}"), format!("refs/heads/{base}")] {
            if run_git(repo, &["show-ref", "--verify", "--quiet", &candidate]).is_ok() {
                return candidate;
            }
        }
        return base.to_string();
    }
    let candidate = format!("refs/heads/{base}");
    if run_git(repo, &["show-ref", "--verify", "--quiet", &candidate]).is_ok() {
        return candidate;
    }
    base.to_string()
}

/// Orca's post-create lineage: remember which ref the branch started
/// from, and make plain `git push` on a fresh branch work without a
/// `-u` dance. Both writes are best-effort; the worktree exists and the
/// branch checks out even when config refuses them.
pub(super) fn persist_worktree_creation_lineage(worktree: &Path, branch: &str, base_ref: &str) {
    let _ = run_git(
        worktree,
        &[
            "config",
            "--local",
            "--replace-all",
            &format!("branch.{branch}.base"),
            base_ref,
        ],
    );
    let auto_push = git_output(worktree, &["config", "push.autoSetupRemote"]).ok();
    if auto_push.is_none() {
        let _ = run_git(
            worktree,
            &["config", "--local", "push.autoSetupRemote", "true"],
        );
    }
}

/// Orca's branch delete: `-d` first so git itself protects unmerged
/// commits, then a proof-backed `-D` when `-d` refused but the tree is
/// provably merged (squash merges change OIDs, so `-d` alone is not
/// enough). Returns the branch actually kept, if any.
pub(super) fn delete_worktree_branch(repo: &Path, branch: &str) -> Result<Option<String>, String> {
    if branch.is_empty() || branch == "main" || branch == "master" {
        return Ok(None);
    }
    if !run_git(
        repo,
        &[
            "show-ref",
            "--verify",
            "--quiet",
            &format!("refs/heads/{branch}"),
        ],
    )
    .is_ok()
    {
        return Ok(None);
    }
    if run_git(repo, &["branch", "-d", "--", branch]).is_ok() {
        return Ok(None);
    }
    if local_branch_has_no_unmerged_changes(repo, branch) {
        run_git(repo, &["branch", "-D", "--", branch])?;
        return Ok(None);
    }
    Ok(Some(branch.to_string()))
}

/// Content-merge proof: diff the branch tip against every other local
/// branch's tip. No tree changes anywhere means any merge (fast-forward
/// or squash) already carried the content, so the branch is safe to
/// force-delete even though `-d` sees an unmerged tip OID.
pub(super) fn local_branch_has_no_unmerged_changes(repo: &Path, branch: &str) -> bool {
    let Ok(merged) = git_output(
        repo,
        &["rev-parse", "--abbrev-ref", &format!("refs/heads/{branch}")],
    ) else {
        return false;
    };
    if merged.trim() == branch {
        return false;
    }
    let Ok(others) = git_output(
        repo,
        &["for-each-ref", "--format=%(refname:short)", "refs/heads/"],
    ) else {
        return false;
    };
    others
        .lines()
        .filter(|other| other.trim() != branch)
        .all(|other| {
            // Three-dot: diff from the merge base to the branch tip. A
            // tip-to-tip diff would flag a branch already merged under
            // newer commits on the other side; this asks only whether the
            // branch still contributes tree changes. git_output trims
            // stdout, so success is an empty string and failure is the
            // stderr (or stdout) text of the refused diff.
            git_output(
                repo,
                &[
                    "diff",
                    "--quiet",
                    &format!("refs/heads/{other}...refs/heads/{branch}"),
                ],
            )
            .map(|diff| diff.is_empty())
            .unwrap_or(false)
        })
}
