use super::*;

#[test]
fn remote_immediate_has_a_ten_second_cancellation_window() {
    let mut scheduler = Scheduler::default();
    for cancel in [true, false] {
        scheduler.start(
            ScheduleRequest::RemoteImmediate,
            1000,
            (PowerAction::Shutdown, false),
            SleepRecovery::default(),
            false,
        ).unwrap();

        let task = scheduler.snapshot().task.unwrap();
        assert_eq!(task.mode, "immediate");
        assert_eq!(task.target_at, 11_000);
        assert_eq!(scheduler.reminder(1000), Some(Reminder::Final));
        assert!(!scheduler.tick(10_999));
        if cancel {
            scheduler.cancel().unwrap();
        }
        assert_eq!(scheduler.tick(11_000), !cancel);
    }
    assert!(serde_json::from_value::<ScheduleRequest>(serde_json::json!({"mode": "remoteimmediate"})).is_err());
}


#[test]
fn validates_dates_and_countdowns() {
    let mut scheduler = Scheduler::default();
    assert!(scheduler
        .start(ScheduleRequest::Datetime { target_at: 1000 }, 1000, (PowerAction::Shutdown, false), SleepRecovery::default(), false)
        .is_err());
    assert!(scheduler
        .start(
            ScheduleRequest::Countdown {
                hours: 0,
                minutes: 60,
                seconds: 0
            },
            1000,
            (PowerAction::Shutdown, false),
            SleepRecovery::default(),
            false,
        )
        .is_err());
    assert!(scheduler
        .start(
            ScheduleRequest::Countdown {
                hours: i64::MAX,
                minutes: 0,
                seconds: 0
            },
            1000,
            (PowerAction::Shutdown, false),
            SleepRecovery::default(),
            false,
        )
        .is_err());
    scheduler
        .start(
            ScheduleRequest::Countdown {
                hours: 1,
                minutes: 1,
                seconds: 1,
            },
            1000,
            (PowerAction::Shutdown, false),
            SleepRecovery::default(),
            false,
        )
        .unwrap();
    let task = scheduler.snapshot().task.unwrap();
    assert_eq!(task.started_at, 1000);
    assert_eq!(task.target_at, 3_662_000);
}

#[test]
fn only_one_task_can_execute_and_cancelled_tasks_stay_cancelled() {
    let mut scheduler = Scheduler::default();
    let request = ScheduleRequest::Datetime { target_at: 2000 };
    scheduler.start(request, 1000, (PowerAction::Shutdown, false), SleepRecovery::default(), false).unwrap();
    assert!(scheduler.start(request, 1000, (PowerAction::Shutdown, false), SleepRecovery::default(), false).is_err());
    scheduler.cancel().unwrap();
    assert!(!scheduler.tick(2000));
    scheduler.start(request, 1000, (PowerAction::Shutdown, false), SleepRecovery::default(), false).unwrap();
    assert!(!scheduler.tick(1999));
    assert!(scheduler.tick(2000));
    assert!(!scheduler.tick(3000));
    assert!(scheduler.cancel().is_err());
    scheduler.execution_error("权限不足".into());
    assert_eq!(scheduler.snapshot().status, Status::Error);
}

#[test]
fn sleep_misses_are_cancelled_and_future_targets_resume() {
    let mut scheduler = Scheduler::default();
    let request = ScheduleRequest::Datetime { target_at: 2000 };
    scheduler.start(request, 1000, (PowerAction::Shutdown, false), SleepRecovery::default(), false).unwrap();
    scheduler.suspend();
    assert!(!scheduler.tick(2500));
    assert_eq!(scheduler.resume(2500), ResumeOutcome::Cancelled);
    assert_eq!(scheduler.snapshot().status, Status::Missed);
    assert!(!scheduler.tick(3000));
    scheduler.start(request, 1000, (PowerAction::Shutdown, false), SleepRecovery::default(), false).unwrap();
    scheduler.suspend();
    assert_eq!(scheduler.resume(1999), ResumeOutcome::Unchanged);
    assert_eq!(scheduler.resume(2000), ResumeOutcome::Unchanged);
    assert!(scheduler.tick(2000));
}

#[test]
fn recovery_reuses_task_and_counts_delay_from_latest_resume() {
    let mut scheduler = Scheduler::default();
    let recovery = SleepRecovery { mode: SleepRecoveryMode::Delay, delay_minutes: 5 };
    scheduler.start(ScheduleRequest::Datetime { target_at: 2000 }, 1000, (PowerAction::Shutdown, true), recovery, false).unwrap();
    let original = scheduler.snapshot().task.unwrap();
    scheduler.suspend();
    assert_eq!(scheduler.resume(2000), ResumeOutcome::Delayed);
    assert_eq!(scheduler.resume(2001), ResumeOutcome::Unchanged);
    let delayed = scheduler.snapshot().task.unwrap();
    assert_eq!(delayed.id, original.id);
    assert!(delayed.force);
    assert_eq!(delayed.started_at, 2000);
    assert_eq!(delayed.target_at, 302_000);
    assert_eq!(scheduler.reminder(2000), Some(Reminder::FiveMinutes));
    assert!(!scheduler.tick(301_999));
    scheduler.suspend();
    assert_eq!(scheduler.resume(302_001), ResumeOutcome::Delayed);
    assert_eq!(scheduler.snapshot().task.unwrap().target_at, 602_001);
    scheduler.cancel().unwrap();
    assert!(!scheduler.tick(602_001));
}

#[test]
fn immediate_recovery_claims_execution_once() {
    let mut scheduler = Scheduler::default();
    let recovery = SleepRecovery { mode: SleepRecoveryMode::Immediate, ..SleepRecovery::default() };
    scheduler.start(ScheduleRequest::Datetime { target_at: 2000 }, 1000, (PowerAction::Shutdown, true), recovery, false).unwrap();
    scheduler.suspend();
    assert_eq!(scheduler.resume(2000), ResumeOutcome::Execute { force: true });
    assert_eq!(scheduler.resume(2001), ResumeOutcome::Unchanged);
    assert!(!scheduler.tick(2001));
    assert!(scheduler.cancel().is_err());
}

#[test]
fn reminders_follow_current_band_and_reset_after_delay() {
    let mut scheduler = Scheduler::default();
    scheduler.start(ScheduleRequest::Datetime { target_at: 600_000 }, 0, (PowerAction::Shutdown, true), SleepRecovery::default(), false).unwrap();
    assert_eq!(scheduler.reminder(299_999), None);
    assert_eq!(scheduler.reminder(300_000), Some(Reminder::FiveMinutes));
    assert_eq!(scheduler.reminder(300_250), None);
    assert_eq!(scheduler.reminder(540_000), Some(Reminder::OneMinute));
    assert_eq!(scheduler.reminder(570_000), Some(Reminder::Final));
    let id = scheduler.snapshot().task.unwrap().id;
    assert!(scheduler.delay("older-task", 5, 580_000).is_err());
    scheduler.delay(&id, 5, 580_000).unwrap();
    assert!(!scheduler.tick(600_000));
    assert_eq!(scheduler.reminder(600_000), Some(Reminder::FiveMinutes));
    let delayed = scheduler.snapshot().task.unwrap();
    assert_eq!(delayed.started_at, 580_000);
    assert_eq!(delayed.target_at, 900_000);
    assert_eq!(scheduler.power_action(), (PowerAction::Shutdown, true));

    let mut short = Scheduler::default();
    short.start(ScheduleRequest::Datetime { target_at: 45_000 }, 0, (PowerAction::Shutdown, false), SleepRecovery::default(), false).unwrap();
    assert_eq!(short.reminder(0), Some(Reminder::OneMinute));
    assert_eq!(short.reminder(15_000), Some(Reminder::Final));
}

#[test]
fn busy_protection_can_skip_only_an_opted_in_due_task() {
    let mut scheduler = Scheduler::default();
    let request = ScheduleRequest::Datetime { target_at: 2000 };
    for enabled in [false, true] {
        scheduler.start(request, 1000, (PowerAction::Shutdown, false), SleepRecovery::default(), enabled).unwrap();
        assert_eq!(scheduler.should_skip_busy(|| true), enabled);
        assert!(!scheduler.should_skip_busy(|| false));
        assert!(scheduler.tick(2000));
        assert!(!scheduler.skip_busy_shutdown(|| false));
        assert_eq!(scheduler.skip_busy_shutdown(|| true), enabled);
        if enabled {
            assert_eq!(scheduler.snapshot().status, Status::Skipped);
            assert!(!scheduler.tick(3000));
        } else {
            assert_eq!(scheduler.snapshot().status, Status::Executing);
            scheduler.execution_error("模拟执行".into());
        }
    }
}

#[test]
fn immediate_resume_can_skip_for_busy_protection() {
    let mut scheduler = Scheduler::default();
    let recovery = SleepRecovery {
        mode: SleepRecoveryMode::Immediate,
        ..SleepRecovery::default()
    };
    scheduler
        .start(ScheduleRequest::Datetime { target_at: 2000 }, 1000, (PowerAction::Shutdown, true), recovery, true)
        .unwrap();
    scheduler.suspend();
    assert_eq!(scheduler.resume(2000), ResumeOutcome::Execute { force: true });
    assert!(scheduler.skip_busy_shutdown(|| true));
    assert_eq!(scheduler.snapshot().status, Status::Skipped);
    assert_eq!(scheduler.resume(2001), ResumeOutcome::Unchanged);
    assert!(!scheduler.tick(3000));
}

#[test]
fn completed_sleep_allows_scheduling_a_new_action() {
    let mut scheduler = Scheduler::default();
    scheduler.start(
        ScheduleRequest::Datetime { target_at: 2000 },
        1000,
        (PowerAction::Sleep, false),
        SleepRecovery::default(),
        false,
    ).unwrap();

    assert!(scheduler.tick(2000));
    assert_eq!(scheduler.power_action(), (PowerAction::Sleep, false));
    scheduler.execution_complete();
    assert_eq!(scheduler.snapshot().status, Status::Idle);
    assert!(scheduler.snapshot().task.is_none());
    assert!(!scheduler.tick(3000));
    assert!(scheduler.start(
        ScheduleRequest::Datetime { target_at: 4000 },
        3000,
        (PowerAction::Restart, false),
        SleepRecovery::default(),
        false,
    ).is_ok());
}
