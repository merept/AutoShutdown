use auto_shutdown::scheduler::PowerAction;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
#[serde(untagged)]
pub enum HistoryEntry {
    Time(i64),
    Task(SavedSchedule),
}

impl HistoryEntry {
    fn seconds(self) -> i64 {
        match self {
            Self::Time(seconds) => seconds,
            Self::Task(task) => task.seconds,
        }
    }
}

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedSchedule {
    pub seconds: i64,
    pub action: PowerAction,
    pub force: bool,
    pub skip_when_busy: bool,
}

impl SavedSchedule {
    pub const fn shutdown(seconds: i64) -> Self {
        Self { seconds, action: PowerAction::Shutdown, force: false, skip_when_busy: false }
    }
}

pub fn remember(entries: &mut [HistoryEntry; 5], task: SavedSchedule, empty: i64) {
    remove(entries, task.seconds, empty);
    entries.rotate_right(1);
    entries[0] = HistoryEntry::Task(task);
}

pub fn remove(entries: &mut [HistoryEntry; 5], seconds: i64, empty: i64) {
    if let Some(index) = entries
        .iter()
        .position(|entry| entry.seconds() == seconds && seconds != empty)
    {
        entries[index..].rotate_left(1);
        entries[4] = HistoryEntry::Time(empty);
    }
}
