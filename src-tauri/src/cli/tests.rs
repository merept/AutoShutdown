use super::{parse, command_time, Invocation, Operation};
use crate::scheduler::{PowerAction, ScheduleRequest};
use chrono::{Local, TimeZone};

#[test]
fn parses_compound_duration_and_keeps_fullscreen_policy_per_task() {
    let Invocation::Run { operation, json, .. } = parse([
        "schedule", "restart", "--in", "1h30m", "--skip-when-fullscreen", "--json"
    ]).unwrap() else {
        panic!("expected command");
    };
    assert!(json);
    let Operation::Schedule { request, action, skip_when_busy, force } = operation else {
        panic!("expected schedule");
    };
    assert_eq!(action, PowerAction::Restart);
    assert!(skip_when_busy);
    assert!(!force);
    assert!(matches!(request, ScheduleRequest::Countdown { hours: 1, minutes: 30, seconds: 0 }));
}

#[test]
fn rejects_ambiguous_times_and_unconfirmed_force() {
    for args in [
        vec!["schedule", "shutdown", "--in", "10m", "--at", "2027-01-01 22:00"],
        vec!["schedule", "shutdown", "--in", "0s"],
        vec!["schedule", "shutdown", "--in", "1h2h"],
        vec!["schedule", "restart", "--in", "10m", "--force"],
        vec!["schedule", "sleep", "--in", "10m", "--force", "--yes"],
    ] {
        assert!(parse(args).is_err());
    }
    assert!(parse(["schedule", "restart", "--in", "10m", "--force", "--yes"]).is_ok());
}

#[test]
fn equivalent_time_offsets_resolve_to_the_same_instant() {
    assert_eq!(
        command_time("2027-01-01T22:00:00+08:00").unwrap(),
        command_time("2027-01-01T14:00:00Z").unwrap(),
    );
}

#[test]
fn time_without_a_date_uses_today_in_local_time() {
    for (input, expected_time) in [("23:30", "23:30:00"), ("23:30:15", "23:30:15")] {
        let before = Local::now().date_naive();
        let Invocation::Run {
            operation: Operation::Schedule { request: request @ ScheduleRequest::Datetime { target_at }, .. },
            ..
        } = parse(["schedule", "restart", "--at", input]).unwrap() else {
            panic!("expected a scheduled task");
        };
        let after = Local::now().date_naive();
        let target = Local.timestamp_millis_opt(target_at).single().unwrap();
        assert!(target.date_naive() == before || target.date_naive() == after);
        assert_eq!(target.format("%H:%M:%S").to_string(), expected_time);
        assert!(request.target(target_at + 1).is_err());
    }
}
