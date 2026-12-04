//! Pane scrollback checkpoints with a framed incremental log
//! (Orca's session durability, raw-log cut). Each journaled shell pane owns
//! `<journal_dir>/panes/<key>/checkpoint.json` plus `output.log`; the key is
//! derived from the journal identity (workspace cwd, tab label, tab index)
//! so a restarted server can find the same pane's history after replay
//! mints fresh pane ids. The browser VT replays the raw bytes; the server
//! keeps no emulator of its own.

use super::*;

/// checkpoint.json shape. `snapshot_ansi` is deliberately absent: without a
/// server-side VT there is no visible-screen state to serialize, so the
/// scrollback tail is the whole checkpoint payload (raw-log option).
#[derive(serde::Serialize, serde::Deserialize)]
pub(super) struct PaneCheckpoint {
    pub(super) version: u32,
    /// Log generation this checkpoint pairs with. On restore a mismatched
    /// output.log header rejects the incremental replay; only the
    /// checkpoint seed replays (Orca's recovery rule).
    pub(super) generation: u32,
    /// Last output frame seq folded into the snapshot; log frames at or
    /// below it are skipped on replay.
    pub(super) pending_output_seq: u64,
    /// Bounded raw scrollback tail, line-aligned at the cut. Raw PTY bytes
    /// do not survive a lossy UTF-8 pass unharmed, so the payload is
    /// stored base16: no new dependency, exact byte round-trip.
    pub(super) scrollback_hex: String,
    pub(super) cwd: Option<String>,
    pub(super) cols: Option<u16>,
    pub(super) rows: Option<u16>,
    pub(super) checkpointed_at: String,
}

pub(super) const CHECKPOINT_FILE: &str = "checkpoint.json";
pub(super) const OUTPUT_LOG_FILE: &str = "output.log";

/// 4-byte magic + format version + u32LE generation, Orca's 9-byte scheme.
const LOG_MAGIC: [u8; 4] = *b"HRCL";
const LOG_VERSION: u8 = 1;
/// A generation's incremental log is capped; overflow forces a fresh
/// checkpoint instead of an append (Orca's needs-checkpoint signal).
const LOG_MAX_BYTES: u64 = 5 * 1024 * 1024;
/// Scrollback tail kept per checkpoint. Smaller than the 32 MB Orca budget:
/// raw bytes at hex encoding already cost 2x, and a restart seed only
/// needs the readable tail, not the whole history.
const CHECKPOINT_TAIL_BYTES: usize = 256 * 1024;

fn to_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &byte in bytes {
        out.push(HEX[(byte >> 4) as usize] as char);
        out.push(HEX[(byte & 0x0f) as usize] as char);
    }
    out
}

fn from_hex(text: &str) -> Option<Vec<u8>> {
    let bytes = text.as_bytes();
    if !bytes.len().is_multiple_of(2) {
        return None;
    }
    let mut out = Vec::with_capacity(bytes.len() / 2);
    for pair in bytes.chunks(2) {
        let hi = (pair[0] as char).to_digit(16)?;
        let lo = (pair[1] as char).to_digit(16)?;
        out.push((hi * 16 + lo) as u8);
    }
    Some(out)
}

/// Stable checkpoint identity for a journaled shell tab: workspace cwd,
/// tab label, and the tab's position in the workspace. All three survive a
/// restart through the session journal, unlike pane ids. Filesystem-safe:
/// separators and path metacharacters are flattened to '-'.
pub(super) fn pane_checkpoint_key(cwd: &str, label: &str, index: usize) -> String {
    let key = format!("{cwd}\u{1f}{label}\u{1f}{index}");
    let flattened: String = key
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == '.' {
                ch
            } else {
                '-'
            }
        })
        .collect();
    // Collapse the '-' runs the flattening produced so distinct keys stay
    // distinct modulo separator spelling.
    let mut compact = String::with_capacity(flattened.len());
    let mut previous_dash = false;
    for ch in flattened.chars() {
        if ch == '-' {
            if !previous_dash {
                compact.push('-');
            }
            previous_dash = true;
        } else {
            compact.push(ch);
            previous_dash = false;
        }
    }
    compact
}

pub(super) fn pane_checkpoint_dir(journal_dir: &Path, key: &str) -> PathBuf {
    journal_dir.join("panes").join(key)
}

/// Write the 9-byte log header for `generation`, replacing any previous log
/// content. Called by every checkpoint commit: a generation owns its log
/// exclusively, and a torn header from a crashed write reads as unusable
/// rather than as an older generation's tail.
fn write_log_header(path: &Path, generation: u32) -> io::Result<()> {
    let mut header = Vec::with_capacity(9);
    header.extend_from_slice(&LOG_MAGIC);
    header.push(LOG_VERSION);
    header.extend_from_slice(&generation.to_le_bytes());
    crate::server_settings::atomic_write(path, &header)
}

fn read_log_header(bytes: &[u8]) -> Option<u32> {
    if bytes.len() < 9 || bytes[..4] != LOG_MAGIC || bytes[4] != LOG_VERSION {
        return None;
    }
    let mut generation = [0u8; 4];
    generation.copy_from_slice(&bytes[5..9]);
    Some(u32::from_le_bytes(generation))
}

/// Append one FRAME_OUTPUT record (type 0x02): u32LE payload length, then
/// u32LE seq high word, u32LE seq low word, then the raw bytes. Torn final
/// frames stop the replay at the last complete record.
///
/// Returns Ok(false) when the append would push the generation's log past
/// LOG_MAX_BYTES: the caller must take a fresh checkpoint instead.
pub(super) fn append_output_frame(path: &Path, seq: u64, bytes: &[u8]) -> io::Result<bool> {
    let existing = fs::metadata(path).map(|meta| meta.len()).unwrap_or(0);
    if existing + 9 + bytes.len() as u64 > LOG_MAX_BYTES {
        return Ok(false);
    }
    let mut frame = Vec::with_capacity(9 + bytes.len());
    frame.push(0x02);
    let payload_len = 8 + bytes.len() as u32;
    frame.extend_from_slice(&payload_len.to_le_bytes());
    frame.extend_from_slice(&(seq as u32).to_le_bytes());
    frame.extend_from_slice(&((seq >> 32) as u32).to_le_bytes());
    frame.extend_from_slice(bytes);
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?;
    file.write_all(&frame)?;
    Ok(true)
}

/// Replay every complete FRAME_OUTPUT record with seq strictly greater than
/// `after_seq`. A truncated final frame (crash mid-append) stops the scan:
/// the complete prefix is the replay set. Malformed bytes end the scan the
/// same way; the caller keeps whatever prefix decoded cleanly.
pub(super) fn replay_output_log(path: &Path, generation: u32, after_seq: u64) -> Vec<u8> {
    let Ok(bytes) = fs::read(path) else {
        return Vec::new();
    };
    if read_log_header(&bytes) != Some(generation) {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut cursor = 9usize;
    while bytes.len() >= cursor + 9 {
        let record_type = bytes[cursor];
        if record_type != 0x02 {
            break;
        }
        let mut len_bytes = [0u8; 4];
        len_bytes.copy_from_slice(&bytes[cursor + 1..cursor + 5]);
        let payload_len = u32::from_le_bytes(len_bytes) as usize;
        if payload_len < 8 {
            break;
        }
        let end = cursor + 5 + payload_len;
        if end > bytes.len() {
            break;
        }
        let mut seq_bytes = [0u8; 8];
        seq_bytes.copy_from_slice(&bytes[cursor + 5..cursor + 13]);
        let seq = u64::from_le_bytes(seq_bytes);
        if seq > after_seq {
            out.extend_from_slice(&bytes[cursor + 13..end]);
        }
        cursor = end;
    }
    out
}

/// Commit a checkpoint: bounded line-aligned scrollback tail, the seq it
/// covers, and a fresh log generation. Write order matters: checkpoint
/// first (a crash leaves the old pair valid), then the new log header.
pub(super) fn write_pane_checkpoint(
    dir: &Path,
    scrollback: &[u8],
    seq: u64,
    generation: u32,
    cwd: Option<&str>,
) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    // Line-aligned tail cut (same rationale as attach replay): a raw cut
    // can split an escape sequence, and the client VT would eat visible
    // text as sequence payload. No escape spans a line break.
    let mut tail = scrollback;
    if tail.len() > CHECKPOINT_TAIL_BYTES {
        let cut = tail.len() - CHECKPOINT_TAIL_BYTES;
        tail = &tail[cut..];
        if let Some(at) = tail.iter().position(|&b| b == b'\n' || b == b'\r') {
            tail = &tail[at + 1..];
        }
    }
    let checkpoint = PaneCheckpoint {
        version: 1,
        generation,
        pending_output_seq: seq,
        scrollback_hex: to_hex(tail),
        cwd: cwd.map(str::to_string),
        // The server never learns the client grid: the builtin protocol
        // carries no resize echo, so dims stay None until a wire change
        // would be justified (PROTOCOL_VERSION stays untouched).
        cols: None,
        rows: None,
        checkpointed_at: now_ms().to_string(),
    };
    let payload = serde_json::to_vec(&checkpoint).map_err(io::Error::other)?;
    crate::server_settings::atomic_write(&dir.join(CHECKPOINT_FILE), &payload)?;
    write_log_header(&dir.join(OUTPUT_LOG_FILE), generation)
}

/// Load a checkpoint seed and the bytes its generation's log adds on top.
/// A log whose header generation does not match the checkpoint is ignored
/// (stale or from a crashed commit), so only the checkpoint seed replays.
pub(super) fn load_pane_checkpoint(dir: &Path) -> Option<(Vec<u8>, u32, u64)> {
    let payload = fs::read(dir.join(CHECKPOINT_FILE)).ok()?;
    let checkpoint: PaneCheckpoint = serde_json::from_slice(&payload).ok()?;
    if checkpoint.version != 1 {
        return None;
    }
    let seed = from_hex(&checkpoint.scrollback_hex).unwrap_or_default();
    let increments = replay_output_log(
        &dir.join(OUTPUT_LOG_FILE),
        checkpoint.generation,
        checkpoint.pending_output_seq,
    );
    let mut bytes = seed;
    bytes.extend(increments);
    Some((bytes, checkpoint.generation, checkpoint.pending_output_seq))
}
