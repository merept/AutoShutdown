use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(
    tag = "mode",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum ScheduleRequest {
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
    pub fn target(self, now: i64) -> Result<i64, String> {
        let target = match self {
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
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    mode: &'static str,
    pub target_at: i64,
}

#[derive(Clone, Default, Serialize)]
pub struct TaskSnapshot {
    pub status: Status,
    pub task: Option<Task>,
    message: Option<String>,
}

#[derive(Default)]
pub struct Scheduler {
    snapshot: TaskSnapshot,
    sequence: u64,
    suspended: bool,
}

impl Scheduler {
    pub fn snapshot(&self) -> TaskSnapshot {
        self.snapshot.clone()
    }

    pub fn is_active(&self) -> bool {
        matches!(self.snapshot.status, Status::Running | Status::Executing)
    }

    pub fn start(&mut self, request: ScheduleRequest, now: i64) -> Result<(), String> {
        if self.is_active() {
            return Err("已有任务，请先取消".into());
        }
        let target_at = request.target(now)?;
        self.sequence += 1;
        self.snapshot = TaskSnapshot {
            status: Status::Running,
            task: Some(Task {
                id: self.sequence.to_string(),
                mode: match request {
                    ScheduleRequest::Countdown { .. } => "countdown",
                    ScheduleRequest::Datetime { .. } => "datetime",
                },
                target_at,
            }),
            message: None,
        };
        Ok(())
    }

    pub fn cancel(&mut self) -> Result<(), String> {
        if self.snapshot.status == Status::Executing {
            return Err("已提交关机请求，无法再取消".into());
        }
        self.snapshot = TaskSnapshot::default();
        Ok(())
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

    pub fn resume(&mut self, now: i64) -> bool {
        if !self.suspended {
            return false;
        }
        self.suspended = false;
        if !self.is_due(now) {
            return false;
        }
        self.snapshot = TaskSnapshot {
            status: Status::Missed,
            task: None,
            message: Some("电脑睡眠期间已错过关机时间，任务已取消。".into()),
        };
        true
    }

    pub fn execution_error(&mut self, message: String) {
        self.snapshot = TaskSnapshot {
            status: Status::Error,
            task: None,
            message: Some(message),
        };
    }
}

#[cfg(test)]
mod tests;
