//! FTS5 session search sidecar (orca ai-vault search port, minimal cut).
//! An SQLite database next to the lens data indexes user and assistant
//! text from `~/.jcode/sessions` transcripts, tailed incrementally by
//! byte_offset + prefix_hash so a growing session appends instead of
//! re-reading. Tool output and thinking stay out of the index (orca's
//! conversation scope). Queries run as FTS5 AND of single-word phrases
//! (multi-word queries match each term anywhere, a conservative superset
//! of orca's phrase route) with unicode61 tokenchars; snippet evidence
//! comes from the FTS snippet function, and hits carry the session_id the
//! lens pane-jump consumes.

use crate::jcode_transcript::JcodeStoreIndex;
use rusqlite::Connection;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

/// Process-wide sidecar over the real jcode store, the same pattern as
/// chat_lens::store_index. The index refreshes lazily on each search so
/// no background thread spends disk time while nobody searches.
static GLOBAL_INDEX: OnceLock<SessionSearchIndex> = OnceLock::new();

pub fn session_search_index() -> &'static SessionSearchIndex {
    GLOBAL_INDEX.get_or_init(|| {
        let store = crate::chat_lens::store_index();
        SessionSearchIndex::new(store.store_dir())
    })
}

/// Bumped on any incompatible change to the schema or the indexer; a
/// mismatch rebuilds the whole sidecar from scratch.
const SESSION_SEARCH_SCHEMA_VERSION: u32 = 2;

pub struct SessionSearchIndex {
    db_path: PathBuf,
    store_dir: PathBuf,
    conn: Mutex<Option<Connection>>,
}

fn open_connection(db_path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(db_path)?;
    conn.busy_timeout(std::time::Duration::from_secs(5))?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    create_schema(&conn)?;
    Ok(conn)
}

fn create_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS sessions (
             session_row_id INTEGER PRIMARY KEY,
             session_id TEXT NOT NULL UNIQUE,
             file_path TEXT NOT NULL,
             title TEXT,
             message_count INTEGER NOT NULL DEFAULT 0,
             updated_at_ms INTEGER
         );
         CREATE TABLE IF NOT EXISTS files (
             path TEXT PRIMARY KEY,
             session_row_id INTEGER NOT NULL REFERENCES sessions(session_row_id) ON DELETE CASCADE,
             byte_offset INTEGER NOT NULL DEFAULT 0,
             prefix_hash TEXT,
             mtime_ms INTEGER,
             size_bytes INTEGER
         );
         CREATE TABLE IF NOT EXISTS messages (
             message_row_id INTEGER PRIMARY KEY,
             session_row_id INTEGER NOT NULL REFERENCES sessions(session_row_id) ON DELETE CASCADE,
             role TEXT NOT NULL,
             ts TEXT,
             text_truncated TEXT NOT NULL
         );
        CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
            body,
            tokenize=\"unicode61 tokenchars '_.-/+'\"
        );",
    )?;
    let version: Option<String> = conn
        .query_row(
            "SELECT value FROM meta WHERE key = 'schema_version'",
            [],
            |row| row.get(0),
        )
        .ok();
    match version {
        Some(v) if v == SESSION_SEARCH_SCHEMA_VERSION.to_string() => {}
        _ => {
            // Unknown or missing version: rebuild from scratch. The index is
            // derived data, so dropping it costs one reindex, never data.
            conn.execute_batch(
                "DELETE FROM messages_fts;
                 DELETE FROM messages;
                 DELETE FROM files;
                 DELETE FROM sessions;",
            )?;
        }
    }
    conn.execute(
        "INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?1)",
        [SESSION_SEARCH_SCHEMA_VERSION.to_string()],
    )?;
    Ok(())
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Extract conversation text (orca scope) from one parsed message: user
/// and assistant text blocks only, tool output and thinking excluded.
fn message_conversation_text(message: &Value, role: &str) -> Option<String> {
    let content = message.get("content")?;
    let blocks: Vec<&str> = content
        .as_array()?
        .iter()
        .filter_map(|block| {
            let object = block.as_object()?;
            match object.get("type").and_then(|t| t.as_str()) {
                Some("text") => object.get("text").and_then(|t| t.as_str()),
                _ => None,
            }
        })
        .filter(|t| !t.trim().is_empty())
        .collect();
    if blocks.is_empty() {
        return None;
    }
    match role {
        "user" | "assistant" => Some(blocks.join("\n")),
        _ => None,
    }
}

impl SessionSearchIndex {
    pub fn new(store_dir: &Path) -> Self {
        let mut db_path = store_dir.to_path_buf();
        db_path.set_file_name("herdr-session-search.db");
        Self {
            db_path,
            store_dir: store_dir.to_path_buf(),
            conn: Mutex::new(None),
        }
    }

    fn with_conn<R>(&self, run: impl FnOnce(&mut Connection) -> rusqlite::Result<R>) -> Option<R> {
        let mut guard = self.conn.lock().ok()?;
        if guard.is_none() {
            if let Some(parent) = self.db_path.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            match open_connection(&self.db_path) {
                Ok(conn) => *guard = Some(conn),
                Err(e) => eprintln!("session_search open error: {e}"),
            }
        }
        guard.as_mut().map(run).and_then(|r| r.ok())
    }

    /// Index (or incrementally extend) every session file in the store.
    /// The prefix-hash guard is the same trick orca uses: a restart that
    /// re-reads a file verifies the already-indexed prefix hashes the
    /// same, appends the tail, and on mismatch re-indexes from zero.
    pub fn refresh(&self, index: &JcodeStoreIndex) -> usize {
        let mut session_ids: Vec<(String, i64)> = Vec::new();
        let Ok(entries) = std::fs::read_dir(&self.store_dir) else {
            return 0;
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(name) = name.to_str() else {
                continue;
            };
            if !name.ends_with(".journal.jsonl") && !name.ends_with(".json") {
                continue;
            }
            let Some(session_id) = crate::jcode_transcript::session_id_of(name) else {
                continue;
            };
            if session_ids.iter().any(|(id, _)| id == &session_id) {
                continue;
            }
            let mtime = entry
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            session_ids.push((session_id, mtime));
        }
        session_ids.sort_by_key(|(_, mtime)| std::cmp::Reverse(*mtime));
        let mut refreshed = 0;
        for (session_id, mtime) in session_ids {
            let path = self.store_dir.join(format!("{session_id}.journal.jsonl"));
            let path = if path.exists() {
                path
            } else {
                self.store_dir.join(format!("{session_id}.json"))
            };
            if !path.exists() {
                continue;
            }
            let Ok(bytes) = std::fs::read(&path) else {
                continue;
            };
            let Ok(offset_meta) = std::fs::metadata(&path) else {
                continue;
            };
            let size = offset_meta.len() as i64;
            let title = index.session_title(&session_id);
            let ok = self.with_conn(|conn| {
                // Session row: mint once, refresh title on every pass. The
                // updated_at_ms comes from the file mtime so ordering tracks
                // real recency, not the time of this refresh pass.
                conn.execute(
                    "INSERT INTO sessions (session_id, file_path, title, updated_at_ms)
                     VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT(session_id) DO UPDATE SET
                         title = excluded.title,
                         updated_at_ms = excluded.updated_at_ms",
                    rusqlite::params![session_id, path.to_string_lossy(), title, mtime],
                )?;
                let session_row_id: i64 = conn.query_row(
                    "SELECT session_row_id FROM sessions WHERE session_id = ?1",
                    [&session_id],
                    |row| row.get(0),
                )?;
                // Incremental tail: resume from byte_offset when the
                // prefix still hashes the same, else start over.
                let row: Option<(i64, Option<String>, i64)> = conn
                    .query_row(
                        "SELECT byte_offset, prefix_hash, size_bytes FROM files WHERE path = ?1",
                        [path.to_string_lossy().as_ref()],
                        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                    )
                    .ok();
                let mut start = 0usize;
                if let Some((offset, prefix_hash, prev_size)) = row {
                    let prefix_ok = prefix_hash.map(|expected| {
                        hash_prefix(&bytes[..(offset as usize).min(bytes.len())]) == expected
                    });
                    match prefix_ok {
                        Some(true) => {
                            start = (offset as usize).min(bytes.len());
                            // Nothing new and same size: skip the file work.
                            if prev_size == size {
                                return Ok(());
                            }
                        }
                        _ => {
                            // Mismatch or missing hash: the file changed shape
                            // (parser regression or rotation): drop and redo.
                            // messages row deletes cascade their FTS rows via
                            // the standalone table's own rowid join below.
                            conn.execute(
                                "DELETE FROM messages_fts WHERE rowid IN (
                                     SELECT message_row_id FROM messages WHERE session_row_id = ?1)",
                                [session_row_id],
                            )?;
                            conn.execute(
                                "DELETE FROM messages WHERE session_row_id = ?1",
                                [session_row_id],
                            )?;
                            // The deleted rows carried their share of the
                            // count; reset it to what actually remains so the
                            // reindex below cannot double it.
                            conn.execute(
                                "UPDATE sessions SET message_count = (
                                     SELECT COUNT(*) FROM messages
                                     WHERE session_row_id = ?1)",
                                [session_row_id],
                            )?;
                        }
                    }
                }
                index_tail(conn, session_row_id, &bytes[start..])?;
                conn.execute(
                    "INSERT INTO files (path, session_row_id, byte_offset, prefix_hash, mtime_ms, size_bytes)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                     ON CONFLICT(path) DO UPDATE SET
                         byte_offset = excluded.byte_offset,
                         prefix_hash = excluded.prefix_hash,
                         mtime_ms = excluded.mtime_ms,
                         size_bytes = excluded.size_bytes",
                    rusqlite::params![
                        path.to_string_lossy(),
                        session_row_id,
                        bytes.len() as i64,
                        hash_prefix(&bytes),
                        now_ms(),
                        size
                    ],
                )?;
                Ok(())
            });
            if ok == Some(()) {
                refreshed += 1;
            }
        }
        refreshed
    }

    /// FTS5 query with snippet evidence. The route shape matches the
    /// substring search so the client contract stays additive: hits
    /// carry session_id, title, role, ts and snippet.
    pub fn search(&self, query: &str, limit: usize) -> Vec<Value> {
        let query = query.trim();
        if query.is_empty() {
            return Vec::new();
        }
        // FTS5 query: each term is a quoted single-word phrase, joined by
        // spaces (FTS5 implicit AND). A multi-word query therefore matches
        // each term anywhere in the message, not as an adjacent phrase; the
        // quoting keeps punctuation in the query from becoming FTS5 syntax.
        let terms: Vec<String> = query
            .split_whitespace()
            .map(|term| format!("\"{}\"", term.replace('"', "\"\"")))
            .collect();
        let fts_query = terms.join(" ");
        let limit = limit.clamp(1, 50) as i64;
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT s.session_id, s.title, m.role, m.ts,
                        snippet(messages_fts, 0, '…', '…', '…', 24) AS snip
                 FROM messages_fts
                 JOIN messages m ON m.message_row_id = messages_fts.rowid
                 JOIN sessions s ON s.session_row_id = m.session_row_id
                 WHERE messages_fts MATCH ?1
                 ORDER BY s.updated_at_ms DESC, s.session_id, m.message_row_id
                 LIMIT ?2",
            )?;
            let rows = stmt.query_map(rusqlite::params![fts_query, limit], |row| {
                Ok(json!({
                    "session_id": row.get::<_, String>(0)?,
                    "title": row.get::<_, Option<String>>(1)?,
                    "role": row.get::<_, String>(2)?,
                    "ts": row.get::<_, Option<String>>(3)?,
                    "snippet": row.get::<_, String>(4)?,
                }))
            })?;
            let mut hits = Vec::new();
            for hit in rows.flatten() {
                hits.push(hit);
            }
            Ok(hits)
        })
        .unwrap_or_default()
    }
}

fn hash_prefix(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(out, "{byte:02x}");
    }
    out
}

/// Test surface: run one scalar SQL query against the sidecar. Used by
/// the idempotence test to assert row counts without exposing the
/// connection publicly.
#[cfg(test)]
pub fn with_conn_for_tests(db_path: &Path, sql: &str) -> Option<i64> {
    let conn = open_connection(db_path).ok()?;
    conn.query_row(sql, [], |row| row.get(0)).ok()
}

/// Parse the tail bytes as JSONL lines and index conversation messages.
/// Journal lines are self-contained JSON values; the FTS triggers keep
/// the virtual table in sync per insert.
fn index_tail(conn: &mut Connection, session_row_id: i64, tail: &[u8]) -> rusqlite::Result<()> {
    let text = String::from_utf8_lossy(tail);
    let mut count = 0usize;
    let tx = conn.transaction()?;
    {
        let mut insert = tx.prepare_cached(
            "INSERT INTO messages (session_row_id, role, ts, text_truncated)
             VALUES (?1, ?2, ?3, ?4)
             RETURNING message_row_id",
        )?;
        let mut fts_insert =
            tx.prepare_cached("INSERT INTO messages_fts (rowid, body) VALUES (?1, ?2)")?;
        for line in text.lines() {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            let Ok(value) = serde_json::from_str::<Value>(line) else {
                continue;
            };
            // Journal meta lines and bookkeeping entries carry no
            // conversation content; the shape check below filters them.
            let Some(role) = value.get("role").and_then(|r| r.as_str()) else {
                continue;
            };
            if role != "user" && role != "assistant" {
                continue;
            }
            let Some(content) = message_conversation_text(&value, role) else {
                continue;
            };
            let ts = value.get("ts").and_then(|t| t.as_str());
            // Truncation keeps the FTS index bounded: the full text stays
            // in the transcript; search evidence only needs the head.
            const TEXT_CAP: usize = 4096;
            let truncated: String = content.chars().take(TEXT_CAP).collect();
            let row_id: i64 = insert.query_row(
                rusqlite::params![session_row_id, role, ts, truncated],
                |row| row.get(0),
            )?;
            fts_insert.execute(rusqlite::params![row_id, truncated])?;
            count += 1;
        }
    }
    if count > 0 {
        tx.execute(
            "UPDATE sessions SET message_count = message_count + ?1 WHERE session_row_id = ?2",
            rusqlite::params![count, session_row_id],
        )?;
    }
    tx.commit()
}
