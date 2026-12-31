use std::{collections::HashMap, fs, io::ErrorKind, sync::{Mutex, atomic::{AtomicU64, Ordering}}, time::{Duration, Instant}};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::{oneshot, watch};

use auto_shutdown::cli::{PairingAction, RemoteAction, Reply};
use crate::{reminders, Desktop, WindowMaterial};

pub const LABEL: &str = "remote-control";

#[tauri::command]
pub fn open_remote_deployment_guide() -> Result<(), String> {
    open_in_browser("https://github.com/merept/AutoShutdown/blob/master/README.md#自部署远程控制")
}

fn open_in_browser(url: &str) -> Result<(), String> {
    use std::ptr::null;
    use windows_sys::{
        core::w,
        Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
    };

    let url = url.encode_utf16().chain([0]).collect::<Vec<_>>();
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            w!("open"),
            url.as_ptr(),
            null(),
            null(),
            SW_SHOWNORMAL,
        )
    };
    if result as isize <= 32 {
        return Err("无法打开网页。".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn open_remote_window(app: AppHandle) -> Result<(), String> {
    show(&app).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn normalize_remote_server_address(address: String) -> Result<String, String> {
    let address = address.trim();
    if address.is_empty() {
        return Ok(String::new());
    }
    let mut url = if address.contains("://") {
        Url::parse(address)
    } else if address.starts_with(['/', '\\']) {
        return Err("请输入服务端域名或地址，例如 remote.example.com:8443。".into());
    } else {
        Url::parse(&format!("wss://{address}"))
    }.map_err(|_| "请输入服务端域名或地址，例如 remote.example.com:8443。")?;
    let scheme = match url.scheme() {
        "https" | "wss" => "wss",
        "http" | "ws" if tauri::is_dev() && !cfg!(feature = "real-shutdown")
            && url.host_str() == Some("127.0.0.1") => "ws",
        _ => return Err("请使用 HTTPS 或 WSS 地址。".into()),
    };
    if url.host_str().is_none() || !url.username().is_empty() || url.password().is_some()
        || url.query().is_some() || url.fragment().is_some() || !matches!(url.path(), "/" | "/device")
    {
        return Err("请输入服务根地址或 /device 地址，地址不能包含账号、参数或片段。".into());
    }
    url.set_scheme(scheme).map_err(|_| "服务端地址协议无效。")?;
    url.set_path("/device");
    Ok(url.to_string())
}

#[derive(Clone, Deserialize, Serialize)]
pub struct RemoteServerSettings {
    pub address: String,
    pub enabled: bool,
}

impl RemoteServerSettings {
    fn read(preferences_path: &std::path::Path) -> Result<Self, String> {
        let path = preferences_path.with_file_name("remote-server.json");
        let mut settings = match fs::read(&path) {
            Ok(contents) => serde_json::from_slice::<Self>(&contents)
                .map_err(|error| format!("无法读取远控设置。{error}"))?,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                let legacy_path = preferences_path.with_file_name("remote-server-address");
                let address = match fs::read_to_string(legacy_path) {
                    Ok(address) => address,
                    Err(error) if error.kind() == ErrorKind::NotFound => String::new(),
                    Err(error) => return Err(format!("无法读取远控服务端地址。{error}")),
                };
                Self { address, enabled: false }
            }
            Err(error) => return Err(format!("无法读取远控设置。{error}")),
        };
        settings.address = normalize_remote_server_address(settings.address)?;
        settings.enabled &= !settings.address.is_empty();
        Ok(settings)
    }

    fn save(&self, preferences_path: &std::path::Path) -> Result<(), String> {
        let path = preferences_path.with_file_name("remote-server.json");
        let temporary = path.with_extension("tmp");
        fs::create_dir_all(path.parent().expect("preferences directory")).map_err(|error| error.to_string())?;
        fs::write(&temporary, serde_json::to_vec(self).map_err(|error| error.to_string())?)
            .map_err(|error| error.to_string())?;
        fs::rename(temporary, path).map_err(|error| error.to_string())
    }
}

pub fn read_settings(desktop: &Desktop) -> Result<RemoteServerSettings, String> {
    RemoteServerSettings::read(&desktop.preferences_path)
}

#[derive(Default)]
pub struct CliRemoteRequests {
    ready: watch::Sender<bool>,
    next_id: AtomicU64,
    pending: Mutex<HashMap<u64, oneshot::Sender<Reply>>>,
}

#[tauri::command]
pub fn remote_cli_ready(window: WebviewWindow) {
    if window.label() == "main" {
        window.state::<CliRemoteRequests>().ready.send_replace(true);
    }
}

#[tauri::command]
pub fn finish_remote_cli_request(window: WebviewWindow, id: u64, result: Reply) {
    if window.label() != "main" {
        return;
    }
    let requests = window.state::<CliRemoteRequests>();
    let reply = requests.pending.lock().unwrap().remove(&id);
    if let Some(reply) = reply {
        let _ = reply.send(result);
    }
}

async fn ask_remote_service(app: &AppHandle, request: Value, deadline: Instant) -> Reply {
    let requests = app.state::<CliRemoteRequests>();
    let probe_deadline = tokio::time::Instant::from_std(deadline - Duration::from_millis(250));
    let mut ready = requests.ready.subscribe();
    if !matches!(tokio::time::timeout_at(probe_deadline, ready.wait_for(|ready| *ready)).await, Ok(Ok(_))) {
        return Reply::error("APP_UNAVAILABLE", "桌面端的远控服务尚未就绪，请稍后重试。");
    }
    let id = requests.next_id.fetch_add(1, Ordering::Relaxed);
    let (reply, result) = oneshot::channel();
    requests.pending.lock().unwrap().insert(id, reply);
    let timeout_ms = probe_deadline.saturating_duration_since(tokio::time::Instant::now()).as_millis();
    let response = match app.emit_to("main", "remote-cli-request", json!({"id": id, "request": request, "timeoutMs": timeout_ms})) {
        Ok(()) => match tokio::time::timeout_at(probe_deadline, result).await {
            Ok(Ok(reply)) => reply,
            _ => Reply::error("RESULT_UNKNOWN", "未收到远控请求的确认，请先查询当前状态。"),
        },
        Err(error) => Reply::error("APP_UNAVAILABLE", format!("无法向桌面端发送远控请求：{error}")),
    };
    requests.pending.lock().unwrap().remove(&id);
    response
}

pub async fn run_cli(app: &AppHandle, action: RemoteAction, deadline: Instant) -> Reply {
    if let RemoteAction::Pairing { request } = action {
        return run_cli_pairing(app, request, deadline).await;
    }
    let next_address = match &action {
        RemoteAction::SetServer { address } => {
            let address = match normalize_remote_server_address(address.clone()) {
                Ok(value) if !value.is_empty() => value,
                Ok(_) => return Reply::error("INVALID_ARGUMENT", "请指定远控服务端地址。"),
                Err(error) => return Reply::error("INVALID_ARGUMENT", error),
            };
            let reply = ask_remote_service(app, json!({"type": "probe", "address": address}), deadline).await;
            if !reply.ok {
                return reply;
            }
            Some(address)
        }
        RemoteAction::ClearServer => Some(String::new()),
        _ => None,
    };

    let desktop = app.state::<Desktop>();
    let mut state = desktop.state.lock().unwrap();
    if Instant::now() >= deadline {
        return Reply::error("RESULT_UNKNOWN", "远控命令已超时，请用 remote status 核对设置。");
    }
    let mut settings = match read_settings(&desktop) {
        Ok(settings) => settings,
        Err(error) => return Reply::error("REMOTE_SETTINGS_ERROR", error),
    };
    let previous_enabled = settings.enabled;
    let address_changed = next_address.as_ref().is_some_and(|address| *address != settings.address);
    match action {
        RemoteAction::Enable if settings.address.is_empty() => {
            return Reply::error("REMOTE_NOT_CONFIGURED", "请先用 remote server set 配置远控服务端地址。");
        }
        RemoteAction::Enable => settings.enabled = true,
        RemoteAction::Disable => settings.enabled = false,
        RemoteAction::SetServer { .. } | RemoteAction::ClearServer if address_changed => {
            settings.address = next_address.expect("validated server address");
            settings.enabled = false;
        }
        _ => {}
    }
    if address_changed || previous_enabled != settings.enabled {
        if let Err(error) = settings.save(&desktop.preferences_path) {
            return Reply::error("REMOTE_SETTINGS_ERROR", error);
        }
        state.remote_connected = false;
        let _ = app.emit("remote-cli-settings", &settings);
    }
    let configured = !settings.address.is_empty();
    let connected = settings.enabled && state.remote_connected;
    let message = match action {
        RemoteAction::Status => format!("本机远控：{}\n连接：{}\n服务端：{}",
            if settings.enabled { "已启用" } else { "已关闭" },
            if connected { "已连接" } else { "未连接" },
            if configured { &settings.address } else { "未配置" }),
        RemoteAction::Enable => "本机远控已启用，可用 remote status 查看连接状态。".into(),
        RemoteAction::Disable => "本机远控已关闭。".into(),
        RemoteAction::Server if !configured => "未配置远控服务端地址。".into(),
        RemoteAction::Server => settings.address.clone(),
        RemoteAction::SetServer { .. } if address_changed => format!("已保存 {}，本机远控已关闭。", settings.address),
        RemoteAction::SetServer { .. } => format!("远控服务端地址已确认：{}。", settings.address),
        RemoteAction::ClearServer => "已清除远控服务端地址，本机远控已关闭。".into(),
        RemoteAction::Pairing { .. } => unreachable!("pairing was dispatched separately"),
    };
    Reply::success("REMOTE_STATUS", message, json!({
        "configured": configured, "enabled": settings.enabled, "connected": connected,
        "address": settings.address,
    }))
}

async fn run_cli_pairing(app: &AppHandle, action: PairingAction, deadline: Instant) -> Reply {
    let settings = {
        let desktop = app.state::<Desktop>();
        let _state = desktop.state.lock().unwrap();
        match read_settings(&desktop) {
            Ok(settings) if settings.enabled => settings,
            Ok(_) => return Reply::error("REMOTE_DISABLED", "请先使用 remote enable 启用本机远控。"),
            Err(error) => return Reply::error("REMOTE_SETTINGS_ERROR", error),
        }
    };
    let reply = ask_remote_service(app, json!({"type": "pairing", "address": settings.address, "action": &action}), deadline).await;
    if !reply.ok {
        return reply;
    }
    let Some(mut data) = reply.data else {
        return Reply::error("RESULT_UNKNOWN", "服务端未返回完整的配对结果。");
    };
    let message = match action {
        PairingAction::Open | PairingAction::SessionOpen => {
            let Some(pin) = data["pin"].as_str() else {
                return Reply::error("RESULT_UNKNOWN", "服务端未返回配对 PIN。");
            };
            let link = match pairing_link(&settings.address, pin) {
                Ok(link) => link.to_string(),
                Err(error) => return Reply::error("RESULT_UNKNOWN", error),
            };
            let message = format!("配对 PIN：{pin}\n配对链接：{link}\n有效期：{} 秒", data["expiresInSeconds"]);
            data["link"] = json!(link);
            message
        }
        PairingAction::Pending | PairingAction::SessionPending { .. } => {
            let Some(requests) = data["requests"].as_array() else {
                return Reply::error("RESULT_UNKNOWN", "服务端未返回配对请求列表。");
            };
            if requests.is_empty() {
                "没有待确认的配对请求。".into()
            } else {
                requests.iter().map(|request| format!("{}  浏览器 {}  剩余 {} 秒",
                    request["id"].as_str().unwrap_or_default(), request["browser"].as_str().unwrap_or_default(),
                    request["remainingSeconds"])).collect::<Vec<_>>().join("\n")
            }
        }
        PairingAction::List => {
            let Some(controllers) = data["controllers"].as_array() else {
                return Reply::error("RESULT_UNKNOWN", "服务端未返回已授权浏览器列表。");
            };
            if controllers.is_empty() {
                "没有已授权的浏览器。".into()
            } else {
                controllers.iter().map(|controller| format!("{}  浏览器 {}  {}",
                    controller["id"].as_str().unwrap_or_default(), controller["label"].as_str().unwrap_or_default(),
                    controller["alias"].as_str().filter(|alias| !alias.is_empty()).unwrap_or("未设置别名")))
                    .collect::<Vec<_>>().join("\n")
            }
        }
        PairingAction::Approve { .. } | PairingAction::SessionApprove { .. } => "已批准配对请求。".into(),
        PairingAction::Reject { .. } | PairingAction::SessionReject { .. } => "已拒绝配对请求。".into(),
        PairingAction::Rename { .. } => "已更新浏览器别名。".into(),
        PairingAction::Revoke { .. } => "已撤销浏览器的控制权限。".into(),
    };
    Reply::success("REMOTE_PAIRING", message, data)
}

fn pairing_link(address: &str, pin: &str) -> Result<Url, String> {
    if pin.len() != 8 || !pin.bytes().all(|value| value.is_ascii_digit()) {
        return Err("配对 PIN 无效。".into());
    }
    let mut url = Url::parse(address).map_err(|_| "远控服务端地址无效。")?;
    let preview = tauri::is_dev() && !cfg!(feature = "real-shutdown") && url.scheme() == "ws";
    url.set_scheme(if preview { "http" } else { "https" })
        .map_err(|_| "无法生成配对链接。")?;
    if preview {
        if let Ok(address) = std::env::var("AUTOSHUTDOWN_PREVIEW_WEB_URL") {
            url = Url::parse(&address).map_err(|_| "本地预览网页地址无效。")?;
            if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none()
                || !url.username().is_empty() || url.password().is_some()
            {
                return Err("本地预览网页地址无效。".into());
            }
        } else if url.port() == Some(8080) {
            url.set_port(Some(5173)).map_err(|_| "无法生成配对链接。")?;
        }
    }
    url.set_path("/");
    url.set_query(None);
    url.set_fragment(None);
    url.query_pairs_mut().append_pair("pin", pin);
    Ok(url)
}

#[tauri::command]
pub fn remote_pairing_link(app: AppHandle, pin: String, open: Option<bool>) -> Result<String, String> {
    let settings = read_settings(&app.state::<Desktop>())?;
    if !settings.enabled {
        return Err("请先开启远控。".into());
    }
    let url = pairing_link(&settings.address, &pin)?.to_string();
    if open == Some(true) {
        open_in_browser(&url)?;
    }
    Ok(url)
}

#[tauri::command]
pub fn remote_server_settings(app: AppHandle) -> Result<RemoteServerSettings, String> {
    let desktop = app.state::<Desktop>();
    let _state = desktop.state.lock().unwrap();
    let settings = read_settings(&desktop)?;
    reminders::log(&app, &format!("remote_settings_restored configured={} enabled={}",
        !settings.address.is_empty(), settings.enabled));
    Ok(settings)
}

#[tauri::command]
pub fn remote_server_address(app: AppHandle, address: Option<String>) -> Result<String, String> {
    let desktop = app.state::<Desktop>();
    let _state = desktop.state.lock().unwrap();
    let mut settings = read_settings(&desktop)?;
    if let Some(address) = address {
        let address = normalize_remote_server_address(address)?;
        if address != settings.address {
            settings = RemoteServerSettings { address, enabled: false };
            settings.save(&desktop.preferences_path)?;
            reminders::log(&app, &format!("remote_address_changed configured={} enabled=false",
                !settings.address.is_empty()));
        }
    }
    Ok(settings.address)
}

#[tauri::command]
pub fn set_remote_server_enabled(app: AppHandle, address: String, enabled: bool) -> Result<(), String> {
    let desktop = app.state::<Desktop>();
    let _state = desktop.state.lock().unwrap();
    let mut settings = read_settings(&desktop)?;
    if address.is_empty() || settings.address != address {
        return Err("远控服务端地址已更改。".into());
    }
    settings.enabled = enabled;
    settings.save(&desktop.preferences_path)?;
    reminders::log(&app, &format!("remote_switch_changed enabled={enabled}"));
    Ok(())
}

#[tauri::command]
pub fn log_remote_event(app: AppHandle, event: String) {
    let event = match event.as_str() {
        "connected" => "remote_connected",
        "disconnected" => "remote_disconnected retrying=true",
        "identity_failed" => "remote_identity_failed",
        "pair_code_opened" => "remote_pair_code_opened",
        "pair_requested" => "remote_pair_requested",
        "pair_approved" => "remote_pair_decision approved=true",
        "pair_denied" => "remote_pair_decision approved=false",
        "revoke_requested" => "remote_revoke_requested",
        _ => return,
    };
    reminders::log(&app, event);
}

fn show(app: &AppHandle) -> tauri::Result<()> {
    let window = if let Some(window) = app.get_webview_window(LABEL) {
        window
    } else {
        let origin = app.get_webview_window("main").and_then(|window| window.url().ok()).map(|url| url.origin());
        let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
            .title("远程控制")
            .inner_size(484.0, 500.0)
            .min_inner_size(390.0, 430.0)
            .decorations(false)
            .transparent(true)
            .background_color(tauri::window::Color(0, 0, 0, 0))
            .maximizable(false)
            .center()
            .visible(false)
            .on_navigation(move |url| origin.as_ref().is_some_and(|origin| *origin == url.origin()))
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
        if let Some(directory) = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER") {
            builder = builder.data_directory(directory.into());
        }
        let window = builder.build()?;
        WindowMaterial::current(app).apply(&window)?;
        window
    };
    if let Some(main) = app.get_webview_window("main") {
        let origin = main.outer_position()?;
        let main_size = main.outer_size()?;
        let size = window.outer_size()?.to_logical::<f64>(window.scale_factor()?);
        let size = size.to_physical::<i32>(main.scale_factor()?);
        window.set_position(PhysicalPosition::new(
            origin.x + (main_size.width as i32 - size.width) / 2,
            origin.y + (main_size.height as i32 - size.height) / 2,
        ))?;
    }
    if window.is_minimized()? {
        window.unminimize()?;
    }

    window.show()?;
    window.set_focus()
}

#[tauri::command]
pub fn close_remote_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(LABEL) {
        window.close().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{normalize_remote_server_address, pairing_link};

    #[test]
    fn accepts_bare_server_names_and_ports_as_wss() {
        for (input, expected) in [
            (" remote.example.test ", "wss://remote.example.test/device"),
            ("remote.example.test:8443", "wss://remote.example.test:8443/device"),
            ("remote.example.test:8443/device", "wss://remote.example.test:8443/device"),
            ("https://remote.example.test", "wss://remote.example.test/device"),
            ("wss://remote.example.test/device", "wss://remote.example.test/device"),
            ("", ""),
        ] {
            assert_eq!(normalize_remote_server_address(input.into()).unwrap(), expected, "{input}");
        }
    }

    #[test]
    fn still_rejects_unsupported_addresses() {
        for input in [
            "http://remote.example.test", "ws://remote.example.test", "ftp://remote.example.test",
            "//remote.example.test", "remote.example.test:invalid", "remote.example.test:70000",
            "user@remote.example.test", "remote.example.test/other", "remote.example.test?pin=1",
            "remote.example.test/#pairing",
        ] {
            assert!(normalize_remote_server_address(input.into()).is_err(), "{input}");
        }
    }

    #[test]
    fn pairing_link_uses_the_web_origin_and_preserves_pin_digits() {
        let url = pairing_link("wss://remote.example.test:8443/device", "01234567").unwrap();
        assert_eq!(url.as_str(), "https://remote.example.test:8443/?pin=01234567");
        assert!(pairing_link("wss://remote.example.test/device", "123&pin=8").is_err());
    }
}
