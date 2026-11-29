//! Guard against OS-specific absolute paths in test code.
//!
//! CI runs `cargo test` on macos-latest (WebUI CI) and ubuntu-latest
//! (WebUI Release per tag), so a test hardcoding a path that exists only
//! on macOS passes locally, passes the macOS CI job, and then burns a red
//! Linux release run. That exact class cost v0.7.59's first tag: the
//! settings API test POSTed "/bin/zsh" as builtin_shell,
//! validate_runtime_server_settings ran is_executable on it, ubuntu ships
//! no zsh, the POST returned 400 and the test read bind back as Null
//! (release run 46250818008, fixed by switching to /bin/bash in 4368ee52).
//!
//! How it works: all test code (files under any tests/ directory,
//! basenames tests.rs / *_tests.rs, and #[cfg(test)] modules anywhere)
//! is parsed with syn and every string literal naming an absolute path
//! under a checked prefix (/bin/, /usr/, /opt/, /etc/, /Applications/,
//! plus the exact /home/linuxbrew) must either:
//!
//! - be a PORTABLE_PATHS entry (exists on macos-latest, ubuntu-latest
//!   and the slim dev containers), or
//! - have a PATH_ALLOWLIST entry with written evidence.
//!
//! Anything else is a violation, so the next OS-specific literal fails
//! `cargo test` locally on the developer's macOS instead of a Linux
//! release runner.
//!
//! Known blind spots, accepted as residual risk:
//! - Literals inside macro token streams ARE scanned (json!, assert!,
//!   format! bodies are TokenStreams, walked for Literal trees), but raw
//!   escape sequences beyond \", \\, \n, \t, \r are not fully unescaped;
//!   paths never need them. Fixture text that merely contains a path
//!   mid-string (e.g. "ps" output fixtures like "10 1 /bin/zsh -zsh")
//!   is not a whole-literal path, so it never triggers; that is by
//!   design: only a literal that IS a path can reach a filesystem check.
//! - Attribute payloads (doc comments, #[doc = "..."], derive args) are
//!   skipped: they are prose, not executable test code.
//! - Portability is calibrated to this repo's CI matrix (macos-latest,
//!   ubuntu-latest) and the rust:1-slim dev container, not to every OS.
//! - Windows is not in the matrix; is_executable is `path.is_file()`
//!   there, so a nonexistent-but-listed path still validates. No Windows
//!   CI target exists today.

use std::path::{Path, PathBuf};
use syn::visit::Visit;
use syn::{File, ItemFn, ItemImpl, ItemMod, LitStr};

/// Whole-literal absolute paths considered portable across the CI matrix.
/// /bin/sh is POSIX; /bin/bash ships with macOS and every mainstream
/// Linux distro image; /bin/cat ditto. Keep this list short: entries
/// here are trusted by every future test without further thought.
const PORTABLE_PATHS: &[&str] = &["/bin/sh", "/bin/bash", "/bin/cat"];

/// Path prefixes a test-code string literal must justify to use.
/// /home/ and /Users/ are deliberately absent: synthetic user paths
/// ("/home/alice/...", "/Users/alex/...") do not exist on ANY runner of
/// the matrix, so any test using them is by construction pure string
/// logic with no fs dependency, and it already passes on both OSes;
/// flagging them would force a giant evidence-free allowlist. The risky
/// class is prefixes that EXIST on the dev OS and DIFFER across the
/// matrix: those are where a green local run hides a red CI job.
const CHECKED_PREFIXES: &[&str] = &["/bin/", "/usr/", "/opt/", "/etc/", "/Applications/"];

/// Exact literals treated like the prefixes above (Linux-only Homebrew
/// root; would be fine on ubuntu and broken on the macOS CI job).
const CHECKED_EXACT: &[&str] = &["/home/linuxbrew"];

/// (file, literal, written evidence) for OS-specific or otherwise
/// unverified absolute paths allowed in test code. Keep entries sorted by
/// file. Every entry must still match a real literal in that file or the
/// guard reports it as stale, so the evidence cannot silently rot.
const PATH_ALLOWLIST: &[(&str, &str, &str)] = &[
    (
        "src/builtin_backend/tests.rs",
        "/bin/zsh",
        "argv/ps/env-logic fixtures only: the PTY protocol tests spawn hermetic_test_shell()=/bin/sh, never zsh, and is_shell_program/terminal_environment are pure string/env logic with no fs validation; green on ubuntu release run 46257401791",
    ),
    (
        "src/builtin_backend/tests.rs",
        "/opt/homebrew/bin",
        "PATH assembly fixture asserted for the macOS branch of the env builder; pure string logic, never fs-validated; green on ubuntu release run 46257401791",
    ),
    (
        "src/builtin_backend/tests.rs",
        "/usr/local/bin/jcode",
        "detect_agent_label argv-string fixture: pure string matching on the argv[0] basename, no fs validation or spawn; green on ubuntu release run 46257401791",
    ),
    (
        "src/file_browser.rs",
        "/etc/hostname",
        "resolve_child_path is pure path-join/validation logic and never touches the fs, so the literal's existence on the host is irrelevant; green on ubuntu release run 46257401791",
    ),
];

/// True for files that are test code as a whole.
fn is_test_path(rel: &str) -> bool {
    rel.starts_with("tests/")
        || rel.contains("/tests/")
        || rel.ends_with("tests.rs")
        || rel.ends_with("_tests.rs")
}

/// True when the attribute list contains a cfg(...) mentioning the
/// `test` cfg (handles #[cfg(test)] and #[cfg(all(test, ...))]) without
/// matching unrelated tokens like feature = "test-utils".
fn has_cfg_test(attrs: &[syn::Attribute]) -> bool {
    attrs.iter().any(|attr| match &attr.meta {
        syn::Meta::List(list) if list.path.is_ident("cfg") => {
            let tokens = list.tokens.to_string();
            tokens == "test" || tokens.contains("(test") || tokens.starts_with("test")
        }
        _ => false,
    })
}

/// Collects string literals that live inside #[cfg(test)] code. The
/// depth counter starts at 1 for whole-file test paths, and every
/// cfg(test) mod/fn/impl/const entered ratchets it up so nested items
/// inherit test-ness. Macro bodies (json!, assert!, ...) are
/// TokenStreams that syn never parses into expressions, so they are
/// walked separately for Literal token trees; without that walk the
/// original bug class ("builtin_shell": "/bin/zsh" inside json!)
/// would be invisible. Attribute payloads are skipped via in_attr.
#[derive(Default)]
struct TestLiteralVisitor {
    test_depth: usize,
    in_attr: bool,
    lits: Vec<String>,
}

impl<'ast> Visit<'ast> for TestLiteralVisitor {
    fn visit_item_mod(&mut self, m: &'ast ItemMod) {
        if has_cfg_test(&m.attrs) {
            self.test_depth += 1;
            syn::visit::visit_item_mod(self, m);
            self.test_depth -= 1;
        } else {
            syn::visit::visit_item_mod(self, m);
        }
    }

    fn visit_item_fn(&mut self, f: &'ast ItemFn) {
        if has_cfg_test(&f.attrs) {
            self.test_depth += 1;
            syn::visit::visit_item_fn(self, f);
            self.test_depth -= 1;
        } else {
            syn::visit::visit_item_fn(self, f);
        }
    }

    fn visit_item_impl(&mut self, i: &'ast ItemImpl) {
        if has_cfg_test(&i.attrs) {
            self.test_depth += 1;
            syn::visit::visit_item_impl(self, i);
            self.test_depth -= 1;
        } else {
            syn::visit::visit_item_impl(self, i);
        }
    }

    fn visit_attribute(&mut self, attr: &'ast syn::Attribute) {
        let prev = self.in_attr;
        self.in_attr = true;
        syn::visit::visit_attribute(self, attr);
        self.in_attr = prev;
    }

    fn visit_macro(&mut self, mac: &'ast syn::Macro) {
        if self.test_depth > 0 {
            collect_macro_string_literals(&mac.tokens.clone(), &mut self.lits);
        }
        syn::visit::visit_macro(self, mac);
    }

    fn visit_lit_str(&mut self, lit: &'ast LitStr) {
        if self.test_depth > 0 && !self.in_attr {
            self.lits.push(lit.value());
        }
        syn::visit::visit_lit_str(self, lit);
    }
}

/// Walks a macro body's tokens for string Literal trees (recursing into
/// groups), the way syn never does. json!/assert!/format! bodies live
/// here, so the motivating /bin/zsh class stays visible to the guard.
fn collect_macro_string_literals(tokens: &proc_macro2::TokenStream, out: &mut Vec<String>) {
    for tt in tokens.clone() {
        match tt {
            proc_macro2::TokenTree::Group(group) => {
                collect_macro_string_literals(&group.stream(), out);
            }
            proc_macro2::TokenTree::Literal(lit) => {
                if let Some(value) = unquote_string_literal(&lit.to_string()) {
                    out.push(value);
                }
            }
            _ => {}
        }
    }
}

/// Converts a literal's token repr ("...", r"...", r#"..."#, b"...",
/// br#"..."#) back to its string value with common escapes undone. Path
/// fixtures never need exotic escapes; anything unknown stays literal.
fn unquote_string_literal(repr: &str) -> Option<String> {
    let body = repr_prefix_body(repr)?;
    let mut value = String::with_capacity(body.len());
    let mut chars = body.chars();
    while let Some(ch) = chars.next() {
        if ch != '\\' {
            value.push(ch);
            continue;
        }
        match chars.next() {
            Some('"') => value.push('"'),
            Some('\\') => value.push('\\'),
            Some('n') => value.push('\n'),
            Some('t') => value.push('\t'),
            Some('r') => value.push('\r'),
            Some(other) => {
                value.push('\\');
                value.push(other);
            }
            None => value.push('\\'),
        }
    }
    Some(value)
}

/// Strips the literal prefix and closing quote, returning the raw body.
fn repr_prefix_body(repr: &str) -> Option<&str> {
    if let Some(rest) = repr.strip_prefix('"') {
        let end = rest.rfind('"')?;
        return Some(&rest[..end]);
    }
    if let Some(stripped) = repr
        .strip_prefix("r\"")
        .or_else(|| repr.strip_prefix("br\""))
    {
        let end = stripped.rfind('"')?;
        return Some(&stripped[..end]);
    }
    if let Some(rest) = repr.strip_prefix("r#\"") {
        let end = rest.rfind("\"#")?;
        return Some(&rest[..end]);
    }
    if let Some(rest) = repr.strip_prefix("br#\"") {
        let end = rest.rfind("\"#")?;
        return Some(&rest[..end]);
    }
    None
}

fn collect_rs_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let entries =
        std::fs::read_dir(dir).unwrap_or_else(|err| panic!("read_dir {}: {err}", dir.display()));
    for entry in entries {
        let entry = entry.expect("read_dir entry");
        let path = entry.path();
        if path.is_dir() {
            collect_rs_files(&path, out);
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            out.push(path);
        }
    }
}

/// Path relative to the package root, matching PATH_ALLOWLIST keys.
fn rel_path(file: &Path) -> String {
    file.strip_prefix(env!("CARGO_MANIFEST_DIR"))
        .unwrap_or(file)
        .to_string_lossy()
        .replace('\\', "/")
}

/// True when the literal is a checked absolute path: a CHECKED_EXACT hit
/// or a whole literal starting with a CHECKED_PREFIX. Fixture strings
/// that merely embed a path mid-text never match. PATH-list values
/// ("/usr/bin:/bin:...") are colon-separated multi-paths, never a single
/// path a spawn/validation could target, so they are exempt.
fn is_checked_path(value: &str) -> bool {
    if value.contains(':') {
        return false;
    }
    if CHECKED_EXACT
        .iter()
        .any(|exact| value == *exact || value.starts_with(exact))
    {
        return true;
    }
    CHECKED_PREFIXES
        .iter()
        .any(|prefix| value.starts_with(prefix))
}

#[test]
fn test_code_avoids_os_specific_absolute_paths() {
    let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut files = Vec::new();
    for dir in ["src", "tests"] {
        let mut scoped = Vec::new();
        collect_rs_files(&manifest.join(dir), &mut scoped);
        assert!(
            !scoped.is_empty(),
            "no rust sources under {}",
            manifest.join(dir).display()
        );
        files.extend(scoped);
    }
    let build_rs = manifest.join("build.rs");
    if build_rs.is_file() {
        files.push(build_rs);
    }
    files.sort();

    let mut allowlist_used = vec![false; PATH_ALLOWLIST.len()];
    let mut violations = Vec::new();

    for file in &files {
        let source = std::fs::read_to_string(file)
            .unwrap_or_else(|err| panic!("read {}: {err}", file.display()));
        let parsed: File = syn::parse_file(&source).unwrap_or_else(|err| {
            panic!(
                "{} does not parse; the portability guard is blind to it: {err}",
                file.display()
            )
        });
        let rel = rel_path(file);
        let mut visitor = TestLiteralVisitor::default();
        if is_test_path(&rel) {
            visitor.test_depth = 1;
        }
        visitor.visit_file(&parsed);

        for value in &visitor.lits {
            if !is_checked_path(value) {
                continue;
            }
            // A literal may be a path plus arguments ("/bin/sh -c ...");
            // the first whitespace-delimited token is the path a spawn or
            // validation would use.
            let path_token = value.split_whitespace().next().unwrap_or(value);
            if PORTABLE_PATHS.contains(&path_token) {
                continue;
            }
            if let Some(slot) = PATH_ALLOWLIST
                .iter()
                .position(|(f, lit, _)| *f == rel && lit == value)
            {
                allowlist_used[slot] = true;
                continue;
            }
            violations.push(format!(
                "  [R4] {rel}: test code uses absolute path `{value}` which is not in PORTABLE_PATHS; it exists on the dev OS but may not on the CI matrix (the v0.7.59 /bin/zsh class). Use a PORTABLE_PATHS entry, create the executable in a temp dir, or add a PATH_ALLOWLIST entry with evidence",
            ));
        }
    }

    // Stale allowlist entries: the evidence must keep matching reality.
    for (slot, (file, literal, _)) in PATH_ALLOWLIST.iter().enumerate() {
        if !allowlist_used[slot] {
            violations.push(format!(
                "  [stale] PATH_ALLOWLIST entry ({file}, `{literal}`) matches no checked literal in that file; remove it, or update it if the literal changed",
            ));
        }
    }

    assert!(
        violations.is_empty(),
        "test path-portability violations:\n{}",
        violations.join("")
    );
}
