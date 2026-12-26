use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(
    tag = "mode",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum ScheduleRequest {
    #[serde(skip)]
    RemoteImmediate,
    Countdown {
        hours: i64,
        minutes: i64,
        seconds: i64,
    },
    Datetime {
        target_at: i64,
    },
}

impl ScheduleRequest {
    pub fn mode(self) -> &'static str {
        match self {
            Self::RemoteImmediate => "immediate",
            Self::Countdown { .. } => "countdown",
            Self::Datetime { .. } => "datetime",
        }
    }

    pub fn target(self, now: i64) -> Result<i64, String> {
        let target = match self {
            Self::RemoteImmediate => now.checked_add(10_000),
            Self::Countdown {
                hours,
                minutes,
                seconds,
            } => {
                if hours < 0 || !(0..=59).contains(&minutes) || !(0..=59).contains(&seconds) {
                    return Err("请输入有效的时、分、秒".into());
                }
                hours
                    .checked_mul(3600)
                    .and_then(|value| value.checked_add(minutes * 60 + seconds))
                    .and_then(|value| value.checked_mul(1000))
                    .and_then(|value| now.checked_add(value))
            }
            Self::Datetime { target_at } => Some(target_at),
        };
        target
            .filter(|&value| value > now && value <= 8_640_000_000_000_000)
            .ok_or_else(|| "关机时间必须晚于当前时间且在可用范围内".into())
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    #[default]
    Idle,
    Running,
    Executing,
    Error,
    Missed,
    Skipped,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SleepRecoveryMode {
    #[default]
    Cancel,
    Immediate,
    Delay,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SleepRecovery {
    pub mode: SleepRecoveryMode,
    pub delay_minutes: i64,
}

impl Default for SleepRecovery {
    fn default() -> Self {
        Self {
            mode: SleepRecoveryMode::Cancel,
            delay_minutes: 5,
        }
    }
}

impl SleepRecovery {
    pub fn is_valid(self) -> bool {
        (1..=120).contains(&self.delay_minutes)
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum ResumeOutcome {
    Unchanged,
    Cancelled,
    Execute { force: bool },
    Delayed,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    mode: &'static str,
    pub started_at: i64,
    pub target_at: i64,
    pub action: PowerAction,
    pub force: bool,
    pub sleep_recovery: SleepRecovery,
    pub skip_when_busy: bool,
}

#[derive(Clone, Default, Serialize)]
pub struct TaskSnapshot {
    pub status: Status,
    pub task: Option<Task>,
    pub message: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Reminder {
    FiveMinutes,
    OneMinute,
    Final,
}

#[derive(Default)]
pub struct Scheduler {
    snapshot: TaskSnapshot,
    sequence: u64,
    suspended: bool,
    last_reminder: Option<Reminder>,
}

impl Scheduler {
    pub fn snapshot(&self) -> TaskSnapshot {
        self.snapshot.clone()
    }

    pub fn is_active(&self) -> bool {
        matches!(self.snapshot.status, Status::Running | Status::Executing)
    }

    pub fn power_action(&self) -> (PowerAction, bool) {
        self.snapshot.task.as_ref().map(|task| (task.action, task.force)).unwrap_or_default()
    }

    pub fn start(
        &mut self,
        request: ScheduleRequest,
        now: i64,
        (action, force): (PowerAction, bool),
        sleep_recovery: SleepRecovery,
        skip_when_busy: bool,
    ) -> Result<(), String> {
        if self.is_active() {
            return Err("已有任务，请先取消".into());
        }
        let target_at = request.target(now)?;
        self.sequence += 1;
        self.last_reminder = None;
        self.snapshot = TaskSnapshot {
            status: Status::Running,
            task: Some(Task {
                id: format!("{}-{now}-{}", std::process::id(), self.sequence),
                mode: request.mode(),
                started_at: now,
                target_at,
                action,
                force,
                sleep_recovery,
                skip_when_busy,
            }),
            message: None,
        };
        Ok(())
    }

    pub fn cancel(&mut self) -> Result<(), String> {
        if self.snapshot.status == Status::Executing {
            let (action, force) = self.power_action();
            return Err(format!("已提交{}请求，无法再取消", action.label(force)));
        }
        self.snapshot = TaskSnapshot::default();
        Ok(())
    }

    pub fn reminder(&mut self, now: i64) -> Option<Reminder> {
        if self.suspended || self.snapshot.status != Status::Running {
            return None;
        }
        let task = self.snapshot.task.as_ref()?;
        let reminder = match task.target_at.saturating_sub(now) {
            1..=30_000 => Reminder::Final,
            30_001..=60_000 => Reminder::OneMinute,
            60_001..=300_000 => Reminder::FiveMinutes,
            _ => return None,
        };
        if self.last_reminder >= Some(reminder) {
            return None;
        }
        self.last_reminder = Some(reminder);
        Some(reminder)
    }

    pub fn delay(&mut self, id: &str, minutes: i64, now: i64) -> Result<(), String> {
        if !matches!(minutes, 5 | 10 | 30) {
            return Err("请选择有效的延后时长".into());
        }
        let task = self.pending_task(id, now)?;
        let target_at = task.target_at + minutes * 60_000;
        task.target_at = ScheduleRequest::Datetime { target_at }.target(now)?;
        task.started_at = now;
        self.last_reminder = None;
        Ok(())
    }

    pub fn pending_task(&mut self, id: &str, now: i64) -> Result<&mut Task, String> {
        self.snapshot.task.as_mut()
            .filter(|task| self.snapshot.status == Status::Running && task.id == id && task.target_at > now)
            .ok_or_else(|| "该关机任务已变更或到期".into())
    }

    fn is_due(&self, now: i64) -> bool {
        self.snapshot.status == Status::Running
            && self
                .snapshot
                .task
                .as_ref()
                .is_some_and(|task| now >= task.target_at)
    }

    pub fn tick(&mut self, now: i64) -> bool {
        if self.suspended || !self.is_due(now) {
            return false;
        }
        self.snapshot.status = Status::Executing;
        true
    }

    pub fn suspend(&mut self) {
        self.suspended = true;
    }

    pub fn resume(&mut self, now: i64) -> ResumeOutcome {
        if !std::mem::take(&mut self.suspended) || !self.is_due(now) {
            return ResumeOutcome::Unchanged;
        }
        let task = self.snapshot.task.as_mut().expect("due task");
        match task.sleep_recovery.mode {
            SleepRecoveryMode::Cancel => {
                let shutdown = task.action.label(task.force);
                self.snapshot = TaskSnapshot {
                    status: Status::Missed,
                    task: None,
                    message: Some(format!("电脑睡眠期间已错过{shutdown}时间，任务已取消。")),
                };
                ResumeOutcome::Cancelled
            }
            SleepRecoveryMode::Immediate => {
                self.snapshot.status = Status::Executing;
                ResumeOutcome::Execute { force: task.force }
            }
            SleepRecoveryMode::Delay => {
                task.target_at = now + task.sleep_recovery.delay_minutes * 60_000;
                task.started_at = now;
                self.last_reminder = None;
                ResumeOutcome::Delayed
            }
        }
    }

    pub fn should_skip_busy(&self, is_busy: impl FnOnce() -> bool) -> bool {
        self.snapshot.task.as_ref().is_some_and(|task| task.skip_when_busy) && is_busy()
    }

    pub fn skip_busy_shutdown(&mut self, is_busy: impl FnOnce() -> bool) -> bool {
        if self.snapshot.status != Status::Executing || !self.should_skip_busy(is_busy) {
            return false;
        }
        let (action, force) = self.power_action();
        let shutdown = action.label(force);
        self.snapshot = TaskSnapshot {
            status: Status::Skipped,
            task: None,
            message: Some(format!("已跳过本次{shutdown}任务。")),
        };
        true
    }

    pub fn execution_complete(&mut self) {
        self.snapshot = TaskSnapshot::default();
    }

    pub fn execution_error(&mut self, message: String) {
        self.snapshot = TaskSnapshot {
            status: Status::Error,
            task: None,
            message: Some(message),
        };
    }
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PowerAction {
    #[default]
    Shutdown,
    Restart,
    Sleep,
    Hibernate,
}

impl PowerAction {
    pub fn label(self, force: bool) -> &'static str {
        match (self, force) {
            (Self::Shutdown, false) => "关机",
            (Self::Shutdown, true) => "强制关机",
            (Self::Restart, false) => "重启",
            (Self::Restart, true) => "强制重启",
            (Self::Sleep, _) => "睡眠",
            (Self::Hibernate, _) => "休眠",
        }
    }

    pub fn suspends(self) -> bool {
        matches!(self, Self::Sleep | Self::Hibernate)
    }
}

#[cfg(test)]
mod tests;
