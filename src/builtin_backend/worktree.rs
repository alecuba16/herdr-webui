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

/// Content-merge proof, a minimal port of orca's
/// local-branch-merge-proof.ts: the branch is deletable when every one of
/// its commits is patch-equivalent to a commit already on some cleanup
/// target (branch.<b>.base, origin/HEAD, or HEAD). `git cherry` answers
/// exactly that, squash and rebase merges included; an ancestor check
/// covers fast-forwards.
pub(super) fn local_branch_has_no_unmerged_changes(repo: &Path, branch: &str) -> bool {
    let branch_ref = format!("refs/heads/{branch}");
    let mut targets: Vec<String> = Vec::new();
    if let Ok(base) = git_output(repo, &["config", "--get", &format!("branch.{branch}.base")]) {
        if !base.trim().is_empty() {
            targets.push(base.trim().to_string());
        }
    }
    if let Ok(origin_head) = git_output(
        repo,
        &["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"],
    ) {
        if !origin_head.trim().is_empty() {
            targets.push(origin_head.trim().to_string());
        }
    }
    targets.push("HEAD".to_string());
    targets
        .iter()
        .any(|target| branch_targeted_by_patch_equivalence(repo, &branch_ref, target))
}

/// One target check: the branch tip is an ancestor (fast-forward case),
/// or every branch commit shows as already-applied (`-` line in `git
/// cherry` output, patch-id equivalence across squash/rebase merges).
fn branch_targeted_by_patch_equivalence(repo: &Path, branch_ref: &str, target: &str) -> bool {
    let Ok(target_oid) = git_output(
        repo,
        &[
            "rev-parse",
            "--verify",
            "--quiet",
            &format!("{target}^{{commit}}"),
        ],
    ) else {
        return false;
    };
    let target_oid = target_oid.trim();
    // A merge base is required: unrelated histories prove nothing and
    // would make cherry fall back to comparing every commit.
    let Ok(_base) = git_output(repo, &["merge-base", target_oid, branch_ref]) else {
        return false;
    };
    if run_git(
        repo,
        &["merge-base", "--is-ancestor", branch_ref, target_oid],
    )
    .is_ok()
    {
        return true;
    }
    let Ok(cherry) = git_output(repo, &["cherry", "-v", target_oid, branch_ref]) else {
        return false;
    };
    cherry
        .lines()
        .filter(|line| !line.trim().is_empty())
        .all(|line| line.trim_start().starts_with('-'))
}
