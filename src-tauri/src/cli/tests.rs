use super::{parse, command_time, Invocation, Operation};
use crate::scheduler::{PowerAction, ScheduleRequest};
use chrono::{Local, TimeZone};

#[test]
fn parses_remote_management_commands_and_rejects_extra_arguments() {
    use super::RemoteAction;

    assert!(matches!(parse(["remote", "--help"]).unwrap(), Invocation::Help(super::help::REMOTE)));
    assert!(matches!(parse(["remote", "status"]).unwrap(), Invocation::Run {
        operation: Operation::Remote { action: RemoteAction::Status }, json: false, notify: false,
    }));
    assert!(matches!(parse(["remote", "enable"]).unwrap(), Invocation::Run {
        operation: Operation::Remote { action: RemoteAction::Enable }, ..
    }));
    assert!(matches!(parse(["remote", "disable"]).unwrap(), Invocation::Run {
        operation: Operation::Remote { action: RemoteAction::Disable }, ..
    }));
    assert!(matches!(parse(["remote", "server"]).unwrap(), Invocation::Run {
        operation: Operation::Remote { action: RemoteAction::Server }, ..
    }));
    assert!(matches!(parse(["remote", "server", "set", "https://example.test", "--json"]).unwrap(), Invocation::Run {
        operation: Operation::Remote { action: RemoteAction::SetServer { address } }, json: true, notify: false,
    } if address == "https://example.test"));
    assert!(matches!(parse(["remote", "server", "clear", "--json"]).unwrap(), Invocation::Run {
        operation: Operation::Remote { action: RemoteAction::ClearServer }, json: true, notify: false,
    }));
    assert!(parse(["remote", "server", "set", "--json"]).is_err());
    assert!(parse(["remote", "server", "clear", "https://example.test"]).is_err());
    assert!(parse(["remote", "disable", "--notify"]).is_err());
}

#[test]
fn returns_contextual_help_without_executing_commands() {
    use super::help;

    for (command, expected) in [
        ("", help::HELP),
        ("schedule", help::SCHEDULE),
        ("schedule shutdown", help::SCHEDULE),
        ("status", help::STATUS),
        ("cancel", help::CANCEL),
        ("remote", help::REMOTE),
        ("remote status", help::REMOTE_STATUS),
        ("remote enable", help::REMOTE_ENABLE),
        ("remote disable", help::REMOTE_DISABLE),
        ("remote server", help::REMOTE_SERVER),
        ("remote server set", help::REMOTE_SERVER_SET),
        ("remote server clear", help::REMOTE_SERVER_CLEAR),
        ("remote pair", help::PAIR),
        ("remote pair interactive", help::PAIR_INTERACTIVE),
        ("remote pair open", help::PAIR_OPEN),
        ("remote pair pending", help::PAIR_PENDING),
        ("remote pair approve", help::PAIR_APPROVE),
        ("remote pair reject", help::PAIR_REJECT),
        ("remote controllers", help::CONTROLLERS),
        ("remote controllers list", help::CONTROLLERS_LIST),
        ("remote controllers rename", help::CONTROLLERS_RENAME),
        ("remote controllers revoke", help::CONTROLLERS_REVOKE),
    ] {
        let args = command.split_ascii_whitespace().chain(["--help"]);
        assert!(matches!(parse(args).unwrap(), Invocation::Help(text) if text == expected), "{command}");
    }
}

#[test]
fn parses_cli_pairing_actions_and_validates_ids() {
    use super::{PairingAction, RemoteAction};

    let id = "81d7089d-ef78-41f5-8f92-6b3631c6652a";
    assert!(matches!(parse(["remote", "pair", "interactive"]).unwrap(), Invocation::InteractivePairing));
    assert!(parse(["remote", "pair", "interactive", "--json"]).is_err());
    assert_eq!(
        serde_json::to_value(PairingAction::SessionApprove { id: id.into(), session_id: "session".into() }).unwrap(),
        serde_json::json!({ "operation": "session_approve", "id": id, "sessionId": "session" })
    );
    assert!(matches!(parse(["remote", "pair", "open", "--json"]).unwrap(), Invocation::Run {
        operation: Operation::Remote { action: RemoteAction::Pairing { request: PairingAction::Open } }, json: true, ..
    }));
    assert!(matches!(parse(["remote", "pair", "approve", id]).unwrap(), Invocation::Run {
        operation: Operation::Remote { action: RemoteAction::Pairing { request: PairingAction::Approve { .. } } }, ..
    }));
    assert!(matches!(parse(["remote", "controllers", "rename", id, "  浏览器别名  "]).unwrap(), Invocation::Run {
        operation: Operation::Remote { action: RemoteAction::Pairing { request: PairingAction::Rename { alias, .. } } }, ..
    } if alias == "浏览器别名"));
    assert!(parse(["remote", "pair", "reject", "浏览器"]).is_err());
    assert!(parse(["remote", "controllers", "revoke"]).is_err());
    assert!(parse(["remote", "controllers", "rename", id, &"a".repeat(41)]).is_err());
}

#[test]
fn starts_the_background_app_for_remote_commands_when_it_is_stopped() {
    use super::{inactive_reply, RemoteAction};

    assert!(inactive_reply(&Operation::Remote { action: RemoteAction::Status }).is_none());
    assert!(inactive_reply(&Operation::Remote {
        action: RemoteAction::SetServer { address: "https://example.test".into() },
    }).is_none());
    assert!(inactive_reply(&Operation::Status).is_some());
}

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
