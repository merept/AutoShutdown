use std::{fs, io::ErrorKind};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, PhysicalPosition, Url, WebviewUrl, WebviewWindowBuilder};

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
    let mut url = Url::parse(address).map_err(|_| "请输入完整的服务端地址。")?;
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

#[derive(Deserialize, Serialize)]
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
    use super::pairing_link;

    #[test]
    fn pairing_link_uses_the_web_origin_and_preserves_pin_digits() {
        let url = pairing_link("wss://remote.example.test:8443/device", "01234567").unwrap();
        assert_eq!(url.as_str(), "https://remote.example.test:8443/?pin=01234567");
        assert!(pairing_link("wss://remote.example.test/device", "123&pin=8").is_err());
    }
}
