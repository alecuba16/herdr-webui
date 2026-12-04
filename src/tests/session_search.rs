// D5: FTS5 session search sidecar integration tests. Build/update/query
// cycle plus incremental-tail idempotence against a temp jcode store.
use crate::jcode_transcript::JcodeStoreIndex;
use crate::session_search::{with_conn_for_tests, SessionSearchIndex};
use serde_json::json;

fn temp_dir_tagged(tag: &str) -> std::path::PathBuf {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    // The FTS sidecar lands in the store's parent dir, so the store must
    // nest one level down or sibling tests would share one db file.
    std::env::temp_dir()
        .join(format!(
            "herdr-webui-fts5-{tag}-{now}-{}",
            std::process::id()
        ))
        .join("store")
}

fn temp_store(tag: &str) -> (std::path::PathBuf, JcodeStoreIndex) {
    let dir = temp_dir_tagged(tag);
    std::fs::create_dir_all(&dir).unwrap();
    let index = JcodeStoreIndex::with_store_dir(dir.clone());
    (dir, index)
}

fn journal_line(role: &str, text: &str) -> String {
    json!({
        "id": format!("m_{role}_{}", text.len()),
        "role": role,
        "ts": "2026-12-04T00:00:00Z",
        "content": [{ "type": "text", "text": text }],
    })
    .to_string()
}

#[test]
fn fts_sidecar_builds_queries_and_updates_incrementally() {
    let (dir, index) = temp_store("cycle");
    let session_id = "session_fts_cycle";
    let journal = dir.join(format!("{session_id}.journal.jsonl"));
    // Generation one: two conversation messages.
    std::fs::write(
        &journal,
        journal_line("user", "fix the login timeout bug")
            + "\n"
            + &journal_line("assistant", "adjusted the retry window")
            + "\n",
    )
    .unwrap();
    let fts = SessionSearchIndex::new(&dir);
    fts.refresh(&index);
    let hits = fts.search("login timeout", 10);
    assert!(!hits.is_empty(), "phrase query finds the user message");
    assert_eq!(hits[0]["session_id"], session_id);
    assert_eq!(hits[0]["role"], "user");
    assert!(hits[0]["snippet"].as_str().unwrap().contains("login"));
    // The assistant message lands in its own FTS column but matches too.
    let hits = fts.search("retry window", 10);
    assert!(!hits.is_empty());
    assert_eq!(hits[0]["role"], "assistant");
    // Tool output stays out of the index (conversation scope).
    let tool_line = json!({
        "id": "m_tool",
        "role": "assistant",
        "content": [{ "type": "tool_use", "name": "bash", "input": {"command": "grep secret"} }]
    })
    .to_string();
    std::fs::write(
        &journal,
        std::fs::read_to_string(&journal).unwrap() + &tool_line + "\n",
    )
    .unwrap();
    fts.refresh(&index);
    assert!(
        fts.search("grep secret", 10).is_empty(),
        "tool payloads unindexed"
    );
    // Incremental append: the new tail indexes without redoing the head.
    std::fs::write(
        &journal,
        std::fs::read_to_string(&journal).unwrap()
            + &journal_line("user", "second question about logs")
            + "\n",
    )
    .unwrap();
    fts.refresh(&index);
    let hits = fts.search("second question", 10);
    assert!(!hits.is_empty(), "appended tail indexed");
    let hits = fts.search("login timeout", 10);
    assert!(!hits.is_empty(), "head still searchable after append");
    // Idempotence: a refresh with no file change rewrites nothing. The
    // message count in the sidecar stays put across passes.
    // The sidecar db sits in the store's parent dir (set_file_name on
    // the store path), not inside the store itself.
    let db_path = dir.parent().unwrap().join("herdr-session-search.db");
    let count_before = with_conn_for_tests(&db_path, "SELECT COUNT(*) FROM messages").unwrap();
    fts.refresh(&index);
    fts.refresh(&index);
    let count_after = with_conn_for_tests(&db_path, "SELECT COUNT(*) FROM messages").unwrap();
    assert_eq!(count_before, count_after, "unchanged files never re-index");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn fts_sidecar_reindexes_on_prefix_mismatch() {
    let (dir, index) = temp_store("mismatch");
    let session_id = "session_fts_mismatch";
    let journal = dir.join(format!("{session_id}.journal.jsonl"));
    std::fs::write(&journal, journal_line("user", "original wording") + "\n").unwrap();
    let fts = SessionSearchIndex::new(&dir);
    fts.refresh(&index);
    assert!(!fts.search("original wording", 10).is_empty());
    let db_path = dir.parent().unwrap().join("herdr-session-search.db");
    let stored_count = with_conn_for_tests(&db_path, "SELECT message_count FROM sessions").unwrap();
    assert_eq!(stored_count, 1);
    // Rewrite the prefix (rotation): the prefix hash no longer matches,
    // so the whole session re-indexes from zero instead of appending.
    std::fs::write(&journal, journal_line("user", "rewritten wording") + "\n").unwrap();
    fts.refresh(&index);
    assert!(
        fts.search("original wording", 10).is_empty(),
        "stale rows dropped"
    );
    let hits = fts.search("rewritten wording", 10);
    assert!(!hits.is_empty(), "fresh content indexed after mismatch");
    // Reindex must not double the count: the mismatch path drops the old
    // rows, so the stored count equals the real indexed message count.
    let stored_count = with_conn_for_tests(&db_path, "SELECT message_count FROM sessions").unwrap();
    assert_eq!(stored_count, 1, "count follows reindex, not append");
    // A second mismatch cycle keeps it stable too.
    std::fs::write(&journal, journal_line("user", "rewritten again") + "\n").unwrap();
    fts.refresh(&index);
    let stored_count = with_conn_for_tests(&db_path, "SELECT message_count FROM sessions").unwrap();
    assert_eq!(stored_count, 1);
    assert!(!fts.search("rewritten again", 10).is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn fts_sidecar_orders_by_file_mtime() {
    let (dir, index) = temp_store("ordering");
    let older = dir.join("session_fts_older.journal.jsonl");
    let newer = dir.join("session_fts_newer.journal.jsonl");
    std::fs::write(&older, journal_line("user", "shared needle older") + "\n").unwrap();
    // Distinct mtimes: the file mtimes must differ enough that the ms
    // resolution of updated_at_ms separates the two sessions.
    std::thread::sleep(std::time::Duration::from_millis(30));
    std::fs::write(&newer, journal_line("user", "shared needle newer") + "\n").unwrap();
    let fts = SessionSearchIndex::new(&dir);
    fts.refresh(&index);
    let hits = fts.search("shared needle", 10);
    assert_eq!(hits.len(), 2);
    assert_eq!(hits[0]["session_id"], "session_fts_newer", "newest first");
    assert_eq!(hits[1]["session_id"], "session_fts_older");
    // Ordering must survive refresh passes: updated_at_ms tracks the file
    // mtime, so re-stamping cannot flatten the order to session_id.
    fts.refresh(&index);
    fts.refresh(&index);
    let hits = fts.search("shared needle", 10);
    assert_eq!(
        hits[0]["session_id"], "session_fts_newer",
        "still newest first"
    );
    assert_eq!(hits[1]["session_id"], "session_fts_older");
    let _ = std::fs::remove_dir_all(&dir);
}
