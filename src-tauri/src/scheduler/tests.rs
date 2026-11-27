use super::*;

#[test]
fn validates_dates_and_countdowns() {
    let mut scheduler = Scheduler::default();
    assert!(scheduler
        .start(ScheduleRequest::Datetime { target_at: 1000 }, 1000)
        .is_err());
    assert!(scheduler
        .start(
            ScheduleRequest::Countdown {
                hours: 0,
                minutes: 60,
                seconds: 0
            },
            1000
        )
        .is_err());
    assert!(scheduler
        .start(
            ScheduleRequest::Countdown {
                hours: i64::MAX,
                minutes: 0,
                seconds: 0
            },
            1000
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
        )
        .unwrap();
    assert_eq!(scheduler.snapshot().task.unwrap().target_at, 3_662_000);
}

#[test]
fn only_one_task_can_execute_and_cancelled_tasks_stay_cancelled() {
    let mut scheduler = Scheduler::default();
    let request = ScheduleRequest::Datetime { target_at: 2000 };
    scheduler.start(request, 1000).unwrap();
    assert!(scheduler.start(request, 1000).is_err());
    scheduler.cancel().unwrap();
    assert!(!scheduler.tick(2000));
    scheduler.start(request, 1000).unwrap();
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
    scheduler.start(request, 1000).unwrap();
    scheduler.suspend();
    assert!(!scheduler.tick(2500));
    assert!(scheduler.resume(2500));
    assert_eq!(scheduler.snapshot().status, Status::Missed);
    assert!(!scheduler.tick(3000));
    scheduler.start(request, 1000).unwrap();
    scheduler.suspend();
    assert!(!scheduler.resume(1999));
    assert!(!scheduler.resume(2000));
    assert!(scheduler.tick(2000));
}
