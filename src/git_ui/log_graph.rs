use serde_json::{json, Value};

pub(super) const LOG_FORMAT: &str = "%H%x00%P%x00%an%x00%ar%x00%cI%x00%D%x00%s";

pub(super) fn parse_log_row_json(line: &str) -> Option<Value> {
    let row = parse_log_row(line)?;
    Some(json!({
        "graph": row.graph,
        "hash": row.hash,
        "parents": row.parents,
        "author": row.author,
        "date": row.date,
        "exact_date": row.exact_date,
        "title": row.title,
        "labels": row.labels,
        "lane": row.lane,
        "current": row.current,
    }))
}

#[derive(Debug, PartialEq, Eq)]
struct LogRow {
    graph: String,
    hash: String,
    parents: Vec<String>,
    author: String,
    date: String,
    exact_date: String,
    title: String,
    labels: Vec<String>,
    lane: usize,
    current: bool,
}

fn parse_log_row(line: &str) -> Option<LogRow> {
    let raw = line.trim_end();
    if raw.trim().is_empty() {
        return None;
    }
    let Some(start) = raw.find(|c: char| c.is_ascii_hexdigit()) else {
        return graph_only_row(raw);
    };
    let end = raw[start..]
        .find(|c: char| !c.is_ascii_hexdigit())
        .map(|offset| start + offset)
        .unwrap_or(raw.len());
    if end - start < 7 {
        return graph_only_row(raw);
    }

    let graph = raw[..start].to_string();
    let hash = raw[start..end].to_string();
    let parts: Vec<&str> = raw[end..].split('\0').collect();
    // raw[end..] starts at the NUL after the hash, so parts[0] is always
    // the empty segment and the %P parents land at index 1.
    let parents = split_parent_hashes(parts.get(1).copied().unwrap_or(""));
    let author = parts.get(2).map(|s| s.trim()).unwrap_or("").to_string();
    let date = parts.get(3).map(|s| s.trim()).unwrap_or("").to_string();
    let exact_date = parts.get(4).map(|s| s.trim()).unwrap_or("").to_string();
    let labels = split_decorations(parts.get(5).copied().unwrap_or(""));
    let title = parts.get(6).map(|s| s.trim()).unwrap_or("").to_string();
    let current = labels
        .iter()
        .any(|label| label == "HEAD" || label.starts_with("HEAD -> "));
    let lane = graph_lane(&graph);
    Some(LogRow {
        graph,
        hash,
        parents,
        author,
        date,
        exact_date,
        title,
        labels,
        lane,
        current,
    })
}

// %P is space separated full hashes; a root commit renders it empty.
fn split_parent_hashes(value: &str) -> Vec<String> {
    value
        .split_whitespace()
        .filter(|hash| hash.chars().all(|c| c.is_ascii_hexdigit()))
        .map(ToOwned::to_owned)
        .collect()
}

fn graph_only_row(raw: &str) -> Option<LogRow> {
    let trimmed = raw.trim();
    if !trimmed.chars().all(is_graph_char) {
        return None;
    }
    Some(LogRow {
        graph: raw.to_string(),
        hash: String::new(),
        parents: Vec::new(),
        author: String::new(),
        date: String::new(),
        exact_date: String::new(),
        title: String::new(),
        labels: Vec::new(),
        lane: graph_lane(raw),
        current: false,
    })
}

fn is_graph_char(c: char) -> bool {
    matches!(c, '|' | '\\' | '/' | '*' | ' ' | '_' | '-' | '.')
}

fn graph_lane(graph: &str) -> usize {
    graph
        .chars()
        .position(|c| c == '*')
        .unwrap_or_else(|| graph.chars().position(|c| c == '|').unwrap_or(0))
}

fn split_decorations(value: &str) -> Vec<String> {
    value
        .trim()
        .trim_start_matches('(')
        .trim_end_matches(')')
        .split(',')
        .map(normalize_label)
        .filter(|label| !label.is_empty())
        .collect()
}

fn normalize_label(value: &str) -> String {
    value
        .trim()
        .trim_start_matches("refs/heads/")
        .trim_start_matches("refs/remotes/")
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_commit_row_with_refs_date_author_and_lane() {
        let record = [
            "| * abcdef123456",
            "0123456789abcdef0123456789abcdef01234567 89abcdef0123456789abcdef0123456789abcdef",
            "Alice",
            "2 hours ago",
            "2026-07-13T12:34:56+02:00",
            "HEAD -> feature, tag: v1",
            "Add graph view",
        ]
        .join("\0");
        let row = parse_log_row(&record).unwrap();
        assert_eq!(row.graph, "| * ");
        assert_eq!(row.hash, "abcdef123456");
        assert_eq!(
            row.parents,
            vec![
                "0123456789abcdef0123456789abcdef01234567",
                "89abcdef0123456789abcdef0123456789abcdef"
            ]
        );
        assert_eq!(row.author, "Alice");
        assert_eq!(row.date, "2 hours ago");
        assert_eq!(row.exact_date, "2026-07-13T12:34:56+02:00");
        assert_eq!(row.title, "Add graph view");
        assert_eq!(row.labels, vec!["HEAD -> feature", "tag: v1"]);
        assert_eq!(row.lane, 2);
        assert!(row.current);
    }

    #[test]
    fn parses_graph_only_rows() {
        let row = parse_log_row("|/  ").unwrap();
        assert_eq!(row.graph, "|/");
        assert!(row.hash.is_empty());
        assert!(row.parents.is_empty());
    }

    #[test]
    fn parses_root_commit_with_no_parents() {
        let record = [
            "* abcdef123456",
            "",
            "Bob",
            "now",
            "2026-07-13T12:34:56+02:00",
            "HEAD -> main",
            "Initial commit",
        ]
        .join("\0");
        let row = parse_log_row(&record).unwrap();
        assert!(row.parents.is_empty());
    }
}
