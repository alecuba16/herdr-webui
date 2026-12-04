// Pure-parser tests for the `Updating files:` checkout meter in
// routes/worktree.rs (create_worktree_checkout_with_progress reads git
// stderr line by line; parse_updating_files_line is the unit under test).

use crate::routes::worktree::{parse_updating_files_line, CheckoutMeterUpdate};

fn tick(percent: u8) -> CheckoutMeterUpdate {
    CheckoutMeterUpdate {
        percent,
        done: false,
    }
}

#[test]
fn meter_parses_percent_ticks() {
    assert_eq!(
        parse_updating_files_line("Updating files: 42% (210/500)", None),
        vec![tick(42)]
    );
}

#[test]
fn meter_suppresses_same_percent_reprints() {
    assert_eq!(
        parse_updating_files_line("Updating files: 42% (210/500)", Some(42)),
        Vec::new()
    );
    // A lower percent arriving after a higher one still reports: git
    // restarts the meter for a second checkout phase.
    assert_eq!(
        parse_updating_files_line("Updating files: 10% (1/10)", Some(42)),
        vec![tick(10)]
    );
}

#[test]
fn meter_done_line_closes_the_meter() {
    assert_eq!(
        parse_updating_files_line("Updating files: 100% (500/500), done.", Some(80)),
        vec![
            tick(100),
            CheckoutMeterUpdate {
                percent: 100,
                done: true
            }
        ]
    );
    // A repeated done line (git reprints on exit) reports done again but
    // not a second 100 tick.
    assert_eq!(
        parse_updating_files_line("Updating files: 100% (500/500), done.", Some(100)),
        vec![CheckoutMeterUpdate {
            percent: 100,
            done: true
        }]
    );
}

#[test]
fn meter_ignores_unrelated_and_malformed_lines() {
    for line in [
        "Preparing worktree (new branch 'feat')",
        "Updating files: not-a-number%",
        "Updating files: 120%",
        "Cloning into 'x'...",
        "",
        "Counting objects: 100% (5/5), done.",
    ] {
        assert_eq!(parse_updating_files_line(line, None), Vec::new());
    }
}
