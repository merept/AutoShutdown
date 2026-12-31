use std::{io, path::PathBuf};
use chrono::{DateTime, Local, NaiveDateTime, NaiveTime, TimeZone};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::scheduler::{PowerAction, ScheduleRequest};

mod help;
mod pipe;
pub use help::HELP;
pub use pipe::{endpoint, serve};

#[derive(Debug)]
pub enum Invocation {
    Help(&'static str),
    Version,
    InteractivePairing,
    Run { operation: Operation, json: bool, notify: bool },
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "command", rename_all = "snake_case")]
pub enum Operation {
    Schedule { request: ScheduleRequest, action: PowerAction, force: bool, skip_when_busy: bool },
    Status,
    Cancel { id: Option<String> },
    Remote { action: RemoteAction },
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum RemoteAction {
    Status,
    Enable,
    Disable,
    Server,
    SetServer { address: String },
    ClearServer,
    Pairing { request: PairingAction },
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "operation", rename_all = "snake_case")]
pub enum PairingAction {
    Open,
    Pending,
    Approve { id: String },
    Reject { id: String },
    SessionOpen,
    SessionPending { #[serde(rename = "sessionId")] session_id: String },
    SessionApprove { id: String, #[serde(rename = "sessionId")] session_id: String },
    SessionReject { id: String, #[serde(rename = "sessionId")] session_id: String },
    List,
    Rename { id: String, alias: String },
    Revoke { id: String },
}

#[derive(Deserialize, Serialize)]
pub struct Request {
    pub operation: Operation,
    pub notify: bool,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Reply {
    pub ok: bool,
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
}

impl Reply {
    pub fn success(code: &str, message: impl Into<String>, data: Value) -> Self {
        Self { ok: true, code: code.into(), message: message.into(), data: Some(data) }
    }

    pub fn error(code: &str, message: impl Into<String>) -> Self {
        Self { ok: false, code: code.into(), message: message.into(), data: None }
    }

    pub fn exit_code(&self) -> u8 {
        match self.code.as_str() {
            _ if self.ok => 0,
            "INVALID_ARGUMENT" => 2,
            "TASK_ACTIVE" | "TASK_NOT_FOUND" | "TASK_EXECUTING" => 3,
            "APP_UNAVAILABLE" | "RESULT_UNKNOWN" => 4,
            _ => 1,
        }
    }
}

pub fn parse<I, S>(args: I) -> Result<Invocation, String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut args = args.into_iter();
    let Some(command) = args.next() else { return Ok(Invocation::Help(HELP)) };
    let command = command.as_ref();
    if command == "remote" {
        let args = args.map(|arg| arg.as_ref().to_owned()).collect::<Vec<_>>();
        let (args, json) = match args.last() {
            Some(flag) if flag == "--json" => (&args[..args.len() - 1], true),
            _ => (args.as_slice(), false),
        };
        let args = args.iter().map(String::as_str).collect::<Vec<_>>();
        let action = match args.as_slice() {
            [] | ["--help" | "-h" | "help"] => return Ok(Invocation::Help(help::REMOTE)),
            ["status", "--help" | "-h"] => return Ok(Invocation::Help(help::REMOTE_STATUS)),
            ["enable", "--help" | "-h"] => return Ok(Invocation::Help(help::REMOTE_ENABLE)),
            ["disable", "--help" | "-h"] => return Ok(Invocation::Help(help::REMOTE_DISABLE)),
            ["server", "--help" | "-h"] => return Ok(Invocation::Help(help::REMOTE_SERVER)),
            ["server", "set", "--help" | "-h"] => return Ok(Invocation::Help(help::REMOTE_SERVER_SET)),
            ["server", "clear", "--help" | "-h"] => return Ok(Invocation::Help(help::REMOTE_SERVER_CLEAR)),
            ["pair"] | ["pair", "--help" | "-h"] => return Ok(Invocation::Help(help::PAIR)),
            ["controllers"] | ["controllers", "--help" | "-h"] => return Ok(Invocation::Help(help::CONTROLLERS)),
            ["pair", "open", "--help" | "-h"] => return Ok(Invocation::Help(help::PAIR_OPEN)),
            ["pair", "interactive", "--help" | "-h"] => return Ok(Invocation::Help(help::PAIR_INTERACTIVE)),
            ["pair", "pending", "--help" | "-h"] => return Ok(Invocation::Help(help::PAIR_PENDING)),
            ["pair", "approve", "--help" | "-h"] => return Ok(Invocation::Help(help::PAIR_APPROVE)),
            ["pair", "reject", "--help" | "-h"] => return Ok(Invocation::Help(help::PAIR_REJECT)),
            ["controllers", "list", "--help" | "-h"] => return Ok(Invocation::Help(help::CONTROLLERS_LIST)),
            ["controllers", "rename", "--help" | "-h"] => return Ok(Invocation::Help(help::CONTROLLERS_RENAME)),
            ["controllers", "revoke", "--help" | "-h"] => return Ok(Invocation::Help(help::CONTROLLERS_REVOKE)),
            ["pair", "open"] => RemoteAction::Pairing { request: PairingAction::Open },
            ["pair", "interactive"] => {
                if json {
                    return Err("交互式配对需要在终端确认，不支持 --json。".into());
                }
                return Ok(Invocation::InteractivePairing);
            }
            ["pair", "pending"] => RemoteAction::Pairing { request: PairingAction::Pending },
            ["pair", "approve", id] if valid_pairing_id(id) => {
                RemoteAction::Pairing { request: PairingAction::Approve { id: (*id).into() } }
            }
            ["pair", "reject", id] if valid_pairing_id(id) => {
                RemoteAction::Pairing { request: PairingAction::Reject { id: (*id).into() } }
            }
            ["controllers", "list"] => RemoteAction::Pairing { request: PairingAction::List },
            ["controllers", "rename", id, alias] if valid_pairing_id(id) => {
                let alias = alias.trim();
                if alias.encode_utf16().count() > 40 {
                    return Err("浏览器别名不能超过 40 个字符。".into());
                }
                RemoteAction::Pairing { request: PairingAction::Rename { id: (*id).into(), alias: alias.into() } }
            }
            ["controllers", "revoke", id] if valid_pairing_id(id) => {
                RemoteAction::Pairing { request: PairingAction::Revoke { id: (*id).into() } }
            }
            ["status"] => RemoteAction::Status,
            ["enable"] => RemoteAction::Enable,
            ["disable"] => RemoteAction::Disable,
            ["server"] => RemoteAction::Server,
            ["server", "clear"] => RemoteAction::ClearServer,
            ["server", "set", address] if !address.trim().is_empty() && !address.starts_with('-') => {
                RemoteAction::SetServer { address: (*address).into() }
            }
            _ => return Err("远控命令或参数无效，请查看 remote --help。".into()),
        };
        return Ok(Invocation::Run { operation: Operation::Remote { action }, json, notify: false });
    }
    let (action, command_help) = match command {
        "--help" | "-h" | "help" => return Ok(Invocation::Help(HELP)),
        "--version" | "-V" => return Ok(Invocation::Version),
        "status" => (None, help::STATUS),
        "cancel" => (None, help::CANCEL),
        "schedule" => (Some(match args.next().as_ref().map(AsRef::as_ref) {
            Some("--help" | "-h") => return Ok(Invocation::Help(help::SCHEDULE)),
            Some("shutdown") => PowerAction::Shutdown,
            Some("restart") => PowerAction::Restart,
            Some("sleep") => PowerAction::Sleep,
            Some("hibernate") => PowerAction::Hibernate,
            _ => return Err("请指定 shutdown、restart、sleep 或 hibernate。".into()),
        }), help::SCHEDULE),
        _ => return Err(format!("未知命令：{command}")),
    };
    let mut json = false;
    let mut notify = false;
    let mut force = false;
    let mut yes = false;
    let mut skip_when_busy = false;
    let mut request = None;
    let mut id = None;
    while let Some(flag) = args.next() {
        match flag.as_ref() {
            "--help" | "-h" => return Ok(Invocation::Help(command_help)),
            "--json" if !json => json = true,
            "--notify" if !notify && command != "status" => notify = true,
            "--force" if action.is_some() && !force => force = true,
            "--yes" if action.is_some() && !yes => yes = true,
            "--skip-when-fullscreen" if action.is_some() && !skip_when_busy => skip_when_busy = true,
            "--id" if command == "cancel" && id.is_none() => {
                id = Some(args.next().filter(|v| !v.as_ref().is_empty() && !v.as_ref().starts_with('-'))
                    .ok_or("请指定任务 ID。")?.as_ref().to_owned());
            }
            flag @ ("--in" | "--at") if action.is_some() && request.is_none() => {
                let value = args.next().ok_or("请提供执行时间。")?;
                request = Some(if flag == "--in" {
                    duration(value.as_ref())?
                } else {
                    ScheduleRequest::Datetime { target_at: command_time(value.as_ref())? }
                });
            }
            flag => return Err(format!("未知、重复或冲突的参数：{flag}")),
        }
    }
    let operation = if let Some(action) = action {
        if force && action.suspends() {
            return Err("--force 仅用于关机或重启。".into());
        }
        if force != yes {
            return Err("强制动作必须同时指定 --force 和 --yes。".into());
        }
        Operation::Schedule { request: request.ok_or("请指定 --in 或 --at。")?, action, force, skip_when_busy }
    } else if command == "status" {
        Operation::Status
    } else {
        Operation::Cancel { id }
    };
    Ok(Invocation::Run { operation, json, notify })
}

fn valid_pairing_id(id: &str) -> bool {
    id.len() == 36 && id.bytes().enumerate().all(|(index, value)| match index {
        8 | 13 | 18 | 23 => value == b'-',
        _ => value.is_ascii_digit() || (b'a'..=b'f').contains(&value),
    })
}

fn duration(value: &str) -> Result<ScheduleRequest, String> {
    let invalid = || "时长应为大于零的组合，例如 1h30m 或 45s。".to_owned();
    let mut total = 0i64;
    let mut remaining = value;
    let mut previous = 3601;
    while !remaining.is_empty() {
        let digits = remaining.bytes().take_while(u8::is_ascii_digit).count();
        let number = remaining[..digits].parse::<i64>().map_err(|_| invalid())?;
        let unit = match remaining.as_bytes().get(digits) {
            Some(b'h') => 3600,
            Some(b'm') => 60,
            Some(b's') => 1,
            _ => return Err(invalid()),
        };
        if unit >= previous {
            return Err(invalid());
        }
        total = total.checked_add(number.checked_mul(unit).ok_or_else(invalid)?).ok_or_else(invalid)?;
        previous = unit;
        remaining = &remaining[digits + 1..];
    }
    if total == 0 || total > 8_640_000_000_000 {
        return Err(invalid());
    }
    Ok(ScheduleRequest::Countdown { hours: total / 3600, minutes: total / 60 % 60, seconds: total % 60 })
}

pub fn command_time(value: &str) -> Result<i64, String> {
    if let Ok(time) = DateTime::parse_from_rfc3339(value) {
        return Ok(time.timestamp_millis());
    }
    let local = ["%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M"]
        .iter()
        .find_map(|format| NaiveDateTime::parse_from_str(value, format).ok())
        .or_else(|| {
            ["%H:%M:%S", "%H:%M"]
                .iter()
                .find_map(|format| NaiveTime::parse_from_str(value, format).ok())
                .map(|time| Local::now().date_naive().and_time(time))
        })
        .ok_or("请使用 HH:MM[:SS]、YYYY-MM-DD HH:MM[:SS] 或带偏移量的 ISO 8601 时间。")?;
    Local.from_local_datetime(&local).single().map(|time| time.timestamp_millis())
        .ok_or_else(|| "该本地时间不存在或有歧义，请指定时区偏移量。".into())
}

fn desktop_path() -> io::Result<PathBuf> {
    let executable = std::env::current_exe()?;
    if !executable.file_stem().is_some_and(|name| name.eq_ignore_ascii_case("autoshutdown-cli")) {
        return Ok(executable);
    }
    ["AutoShutdown.exe", "AutoShutdown-preview.exe", "auto-shutdown.exe"].into_iter()
        .map(|name| executable.with_file_name(name))
        .find(|path| path.is_file())
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "同一目录下没有找到 AutoShutdown.exe"))
}

pub fn execute(operation: Operation, notify: bool) -> Reply {
    let result = desktop_path().and_then(|desktop| {
        let pipe = endpoint(&desktop)?;
        pipe::call(&pipe, &desktop, Request { operation, notify })
    });
    result.unwrap_or_else(|error| {
        Reply::error("APP_UNAVAILABLE", format!("无法连接 AutoShutdown：{error}"))
    })
}

pub fn format_time(timestamp: i64) -> String {
    Local.timestamp_millis_opt(timestamp).single()
        .map_or_else(|| timestamp.to_string(), |time| time.format("%Y-%m-%d %H:%M:%S").to_string())
}

pub fn inactive_reply(operation: &Operation) -> Option<Reply> {
    match operation {
        Operation::Status => Some(Reply::success("APP_STOPPED", "AutoShutdown 未运行。", json!({"status":"stopped","task":null}))),
        Operation::Cancel { .. } => Some(Reply::error("TASK_NOT_FOUND", "AutoShutdown 未运行，没有可取消的任务。")),
        Operation::Remote { .. } | Operation::Schedule { .. } => None,
    }
}

#[cfg(test)]
mod tests;
