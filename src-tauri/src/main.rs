#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod autostart;
mod frontend;
use auto_shutdown::{cli, scheduler};
mod reminders;
mod remote_window;
mod snap_layout;
mod task_history;
mod updates;
mod window_placement;
mod windows;

use chrono::{Local, TimeZone, Timelike};
use scheduler::{PowerAction, ScheduleRequest, Scheduler, SleepRecovery, Status, TaskSnapshot};
use serde::{Deserialize, Serialize};
use task_history::{HistoryEntry, SavedSchedule};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, TrayIconBuilder, TrayIconEvent},
    webview::NewWindowResponse,
    AppHandle, Emitter, Manager, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_notification::NotificationExt;
#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum AppTheme {
    #[default]
    System,
    Light,
    Dark,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum WindowMaterial {
    #[default]
    Solid,
    Acrylic,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum SidebarMode {
    #[default]
    #[serde(alias = "fixed")]
    Expanded,
    Collapsed,
}

impl WindowMaterial {
    fn current(app: &AppHandle) -> Self {
        app.state::<Desktop>().state.lock().unwrap().preferences.window_material
    }

    fn apply(self, window: &WebviewWindow) -> tauri::Result<()> {
        use tauri::window::{Effect, EffectsBuilder};

        let effects = match self {
            Self::Solid => None,
            Self::Acrylic => Some(EffectsBuilder::new().effect(Effect::Acrylic).build()),
        };
        window.set_effects(effects)?;
        let hwnd = window.hwnd()?.0 as usize;
        let acrylic = matches!(self, Self::Acrylic);
        window.run_on_main_thread(move || {
            windows::set_acrylic_frame(hwnd as _, acrylic);
        })
    }
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum CloseBehavior {
    #[default]
    Ask,
    Tray,
    Exit,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct Preferences {
    skip_warning: bool,
    tray_hint_seen: bool,
    close_behavior: CloseBehavior,
    app_theme: AppTheme,
    window_material: WindowMaterial,
    acrylic_opacity: Option<u8>,
    sidebar_mode: SidebarMode,
    sleep_recovery: SleepRecovery,
    check_for_updates_on_startup: bool,
    auto_start: bool,
    auto_start_silent: bool,
    countdown_history: [HistoryEntry; 5],
    datetime_history: [HistoryEntry; 5],
    countdown_draft: [i64; 3],
    countdown_presets: [SavedSchedule; 5],
    datetime_presets: [SavedSchedule; 5],
}

const EMPTY_DATETIME_PRESET: i64 = -1;
const DEFAULT_COUNTDOWN_PRESETS: [i64; 5] = [1800, 3600, 7200, 0, 0];
const DEFAULT_DATETIME_PRESETS: [i64; 5] = [43_200, 64_800, 86_400, EMPTY_DATETIME_PRESET, EMPTY_DATETIME_PRESET];

fn read_presets(value: &serde_json::Value, defaults: [i64; 5]) -> ([SavedSchedule; 5], bool) {
    if let Ok(presets) = serde_json::from_value::<[SavedSchedule; 5]>(value.clone()) {
        return (presets, false);
    }
    if let Ok(seconds) = serde_json::from_value::<[i64; 5]>(value.clone()) {
        return (seconds.map(SavedSchedule::shutdown), true);
    }
    (defaults.map(SavedSchedule::shutdown), false)
}

#[test]
fn default_presets_use_normal_shutdown() {
    let preferences = Preferences::default();
    for (presets, expected_times) in [
        (preferences.countdown_presets, [1800, 3600, 7200, 0, 0]),
        (preferences.datetime_presets, [43_200, 64_800, 86_400, -1, -1]),
    ] {
        assert_eq!(presets.map(|preset| preset.seconds), expected_times);
        assert!(presets.iter().all(|preset| {
            preset.action == PowerAction::Shutdown && !preset.force && !preset.skip_when_busy
        }));
    }
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            skip_warning: false,
            tray_hint_seen: false,
            close_behavior: CloseBehavior::default(),
            app_theme: AppTheme::default(),
            window_material: WindowMaterial::default(),
            acrylic_opacity: None,
            sidebar_mode: SidebarMode::default(),
            sleep_recovery: SleepRecovery::default(),
            check_for_updates_on_startup: false,
            auto_start: false,
            auto_start_silent: false,
            countdown_history: [HistoryEntry::Time(0); 5],
            datetime_history: [HistoryEntry::Time(-1); 5],
            countdown_draft: [0, 30, 0],
            countdown_presets: DEFAULT_COUNTDOWN_PRESETS.map(SavedSchedule::shutdown),
            datetime_presets: DEFAULT_DATETIME_PRESETS.map(SavedSchedule::shutdown),
        }
    }
}

impl Preferences {
    fn read(path: &Path, preferences_path: &Path) -> Self {
        let Ok(contents) = fs::read(path) else {
            return Self::default();
        };
        let value: serde_json::Value = serde_json::from_slice(&contents).unwrap_or_default();
        let (countdown_presets, migrate_countdown) = read_presets(&value["countdownPresets"], DEFAULT_COUNTDOWN_PRESETS);
        let (datetime_presets, migrate_datetime) = read_presets(&value["datetimePresets"], DEFAULT_DATETIME_PRESETS);
        let preferences = Self {
            skip_warning: value["skipWarning"].as_bool() == Some(true),
            tray_hint_seen: value["trayHintSeen"].as_bool() == Some(true),
            close_behavior: serde_json::from_value(value["closeBehavior"].clone())
                .unwrap_or_default(),
            app_theme: serde_json::from_value(value["appTheme"].clone())
                .unwrap_or_default(),
            window_material: serde_json::from_value(value["windowMaterial"].clone())
                .unwrap_or_default(),
            acrylic_opacity: value["acrylicOpacity"].as_u64().filter(|value| *value <= 100).map(|value| value as u8),
            sidebar_mode: serde_json::from_value(value["sidebarMode"].clone()).unwrap_or_default(),
            sleep_recovery: serde_json::from_value::<SleepRecovery>(value["sleepRecovery"].clone())
                .ok()
                .filter(|recovery| recovery.is_valid())
                .unwrap_or_default(),
            check_for_updates_on_startup: value["checkForUpdatesOnStartup"].as_bool() == Some(true),
            auto_start: false,
            auto_start_silent: false,
            countdown_history: serde_json::from_value(value["countdownHistory"].clone())
                .unwrap_or([HistoryEntry::Time(0); 5]),
            datetime_history: serde_json::from_value(value["datetimeHistory"].clone())
                .unwrap_or([HistoryEntry::Time(-1); 5]),
            countdown_draft: serde_json::from_value(value["countdownDraft"].clone()).unwrap_or([0, 30, 0]),
            countdown_presets,
            datetime_presets,
        };
        if migrate_countdown || migrate_datetime {
            if let Err(error) = preferences.save(preferences_path) {
                eprintln!("迁移预设失败：{error}");
            }
        }
        preferences
    }

    fn save(self, path: &Path) -> Result<(), String> {
        let temp = path.with_extension("tmp");

        let result = (|| -> std::io::Result<()> {
            fs::create_dir_all(path.parent().expect("preferences directory"))?;
            fs::write(&temp, serde_json::to_vec(&self)?)?;
            fs::rename(&temp, path)
        })();

        result.map_err(|error| {
            let _ = fs::remove_file(temp);
            format!("无法保存设置，请检查用户数据目录权限。{error}")
        })
    }
}

#[derive(Default)]
struct State {
    scheduler: Scheduler,
    remote_connected: bool,
    preferences: Preferences,
    exit_pending: bool,
    pending_window_exit: Option<String>,
    quitting: bool,
}

struct Desktop {
    state: Mutex<State>,
    preferences_path: PathBuf,
    window_placement: window_placement::WindowPlacement,
    tray_status: MenuItem<tauri::Wry>,
    tray_cancel: MenuItem<tauri::Wry>,
    tray_delay_five: MenuItem<tauri::Wry>,
    tray_delay_ten: MenuItem<tauri::Wry>,
    tray_feedback: MenuItem<tauri::Wry>,
    active_tray_icon: Image<'static>,
    connected_tray_icon: Image<'static>,
    active_connected_tray_icon: Image<'static>,
}

#[derive(Clone, Serialize)]
struct WindowState {
    maximized: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AppSnapshot {
    task: TaskSnapshot,
    preferences: Preferences,
    window: WindowState,
    power_capabilities: windows::PowerCapabilities,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum WindowAction {
    Minimize,
    ToggleMaximize,
}

#[derive(Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum WindowCloseAction {
    Request,
    Tray,
    Exit,
    ConfirmExit,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
enum WindowCloseResult {
    Ask,
    ConfirmExit,
    Done,
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_millis() as i64)
        .unwrap_or_else(|error| -(error.duration().as_millis() as i64))
}

fn create_main_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(window) = app.get_webview_window("main") {
        return Ok(window);
    }
    let handle = app;
    let dev_url = app.config().build.dev_url.clone();
    let config = &app.config().app.windows[0];
    let mut window_builder = WebviewWindowBuilder::from_config(app, config)?;
    if let Some(directory) = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER") {
        window_builder = window_builder.data_directory(PathBuf::from(directory));
    }
    let window = window_builder
        .on_navigation(move |url| {
            if tauri::is_dev()
                && dev_url
                    .as_ref()
                    .is_some_and(|dev| dev.origin() == url.origin())
            {
                return true;
            }
            url.scheme() == "http"
                && url.host_str() == Some("tauri.localhost")
                && url.port().is_none()
        })
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .build()?;
    eprintln!("dbg window built");
    let desktop = app.state::<Desktop>();
    WindowMaterial::current(app).apply(&window)?;
    snap_layout::update(&window)?;
    let min_size = [
        config.min_width.unwrap_or(0.0),
        config.min_height.unwrap_or(0.0),
    ];
    if let Err(error) = desktop.window_placement.restore(&window, min_size) {
        eprintln!("无法恢复窗口布局：{error}");
    }

    window.on_window_event({
        let handle = handle.clone();
        let window = window.clone();
        move |event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = handle.emit_to("main", "app:window-close-requested", ());
            }
            WindowEvent::Resized(_) => {
                let _ = snap_layout::update(&window);
                handle.state::<Desktop>().window_placement.record(&window);
                publish(&handle);
            }
            WindowEvent::ScaleFactorChanged { .. } => {
                let _ = snap_layout::update(&window);
                handle.state::<Desktop>().window_placement.record(&window);
            }
            WindowEvent::Moved(_) => {
                handle.state::<Desktop>().window_placement.record(&window);
            }
            _ => {
            }
        }
    });

    reminders::log(app, "main_webview_created");
    Ok(window)
}

fn show_window(app: &AppHandle) {
    match create_main_window(app) {
        Ok(window) => {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
        Err(error) => windows::show_startup_error(&format!("无法打开 AutoShutdown 主界面：{error}")),
    }
}

#[tauri::command]
fn snapshot(app: AppHandle) -> AppSnapshot {
    let desktop = app.state::<Desktop>();
    let (task, preferences) = {
        let state = desktop.state.lock().unwrap();
        (state.scheduler.snapshot(), state.preferences)
    };
    AppSnapshot {
        task,
        preferences,
        power_capabilities: windows::power_capabilities(),
        window: WindowState {
            maximized: app.get_webview_window("main").is_some_and(|window| window.is_maximized().unwrap_or(false)),
        },
    }
}

fn publish(app: &AppHandle) -> AppSnapshot {
    let value = snapshot(app.clone());
    let desktop = app.state::<Desktop>();
    let text = match value.task.task.as_ref() {
        Some(task) => Local
            .timestamp_millis_opt(task.target_at)
            .single()
            .map(|time| format!("{}时间：{}", task.action.label(task.force), time.format("%Y/%m/%d %H:%M:%S")))
            .unwrap_or_else(|| format!("{}任务已安排", task.action.label(task.force))),
        None => "当前没有关机任务".into(),
    };
    let _ = desktop.tray_status.set_text(&text);
    if let Some(message) = &value.task.message {
        let _ = desktop.tray_feedback.set_text(message);
    }
    for item in [&desktop.tray_delay_five, &desktop.tray_delay_ten] {
        let _ = item.set_enabled(value.task.status == Status::Running);
    }
    let label = value.task.task.as_ref().map_or("关机", |task| task.action.label(task.force));
    let _ = desktop.tray_cancel.set_text(format!("取消{label}任务"));
    let _ = desktop
        .tray_cancel
        .set_enabled(value.task.status == Status::Running);
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_tooltip(Some(format!("AutoShutdown · {text}")));
    }
    update_tray_icon(app);
    let _ = app.emit_to("main", "app:snapshot-changed", &value);
    let _ = app.emit_to("shutdown-reminder", "app:snapshot-changed", &value);
    let _ = app.emit_to(remote_window::LABEL, "app:snapshot-changed", &value);
    value
}

fn update_tray_icon(app: &AppHandle) {
    let Some(tray) = app.tray_by_id("main") else {
        return;
    };
    let desktop = app.state::<Desktop>();
    let icon = {
        let state = desktop.state.lock().unwrap();
        match (state.scheduler.is_active(), state.remote_connected) {
            (true, true) => Some(&desktop.active_connected_tray_icon),
            (true, false) => Some(&desktop.active_tray_icon),
            (false, true) => Some(&desktop.connected_tray_icon),
            (false, false) => app.default_window_icon(),
        }
    };
    let _ = tray.set_icon(icon.cloned());
}

#[tauri::command]
fn read_clipboard_text(window: WebviewWindow) -> Result<Option<String>, String> {
    if !matches!(window.label(), "main" | remote_window::LABEL) || !window.is_focused().unwrap_or(false) {
        return Err("请在当前桌面窗口中粘贴。".into());
    }
    windows::read_clipboard_text()
}

#[tauri::command]
fn set_remote_tray_connected(window: WebviewWindow, connected: bool) {
    if window.label() != "main" {
        return;
    }
    let app = window.app_handle();
    app.state::<Desktop>().state.lock().unwrap().remote_connected = connected;
    update_tray_icon(app);
}

fn with_tray_badge(icon: &Image<'_>, connected: bool) -> Image<'static> {
    let (width, height) = (icon.width(), icon.height());
    let mut rgba = icon.rgba().to_vec();
    let size = f64::from(width.min(height));
    let (radius, center_x, center_y, fill) = if connected {
        let radius = size * 0.15;
        (radius, radius + 1.0, f64::from(height) - radius - 1.0, [43, 170, 74, 255])
    } else {
        let radius = size * 0.16;
        (radius, f64::from(width) - radius - 1.0, radius + 1.0, [255, 59, 48, 255])
    };
    for y in 0..height {
        for x in 0..width {
            let distance = (f64::from(x) + 0.5 - center_x)
                .hypot(f64::from(y) + 0.5 - center_y);
            if distance <= radius {
                let start = ((y * width + x) * 4) as usize;
                let color = if distance <= radius * 0.72 {
                    fill
                } else {
                    [255, 255, 255, 255]
                };
                rgba[start..start + 4].copy_from_slice(&color);
            }
        }
    }
    Image::new_owned(rgba, width, height)
}

#[test]
fn remote_tray_badge_uses_the_lower_left_and_preserves_the_task_badge() {
    let icon = Image::new_owned(vec![0; 32 * 32 * 4], 32, 32);
    let task_icon = with_tray_badge(&icon, false);
    let connected_icon = with_tray_badge(&icon, true);
    let both = with_tray_badge(&task_icon, true);
    let lower_left = (26 * 32 + 5) * 4;
    let upper_right = (6 * 32 + 25) * 4;
    assert_eq!(&task_icon.rgba()[lower_left..lower_left + 4], &[0, 0, 0, 0]);
    assert_eq!(&connected_icon.rgba()[upper_right..upper_right + 4], &[0, 0, 0, 0]);
    assert_eq!(&both.rgba()[lower_left..lower_left + 4], &[43, 170, 74, 255]);
    assert_eq!(&both.rgba()[upper_right..upper_right + 4], &[255, 59, 48, 255]);
}

#[tauri::command]
fn start(
    app: AppHandle,
    request: ScheduleRequest,
    skip_warning: bool,
    force: Option<bool>,
    skip_when_busy: Option<bool>,
    action: Option<PowerAction>,
) -> Result<TaskSnapshot, String> {
    start_task(&app, request, (action.unwrap_or_default(), force.unwrap_or(false)), skip_warning, skip_when_busy.unwrap_or_default())
        .map_err(|(_, message)| message)
}

fn start_task(
    app: &AppHandle,
    request: ScheduleRequest,
    (action, force): (PowerAction, bool),
    skip_warning: bool,
    skip_when_busy: bool,
) -> Result<TaskSnapshot, (&'static str, String)> {
    let force = force && !action.suspends();
    if !windows::power_capabilities().supports(action) {
        return Err(("ACTION_UNAVAILABLE", format!("当前设备无法{}。", action.label(force))));
    }
    let desktop = app.state::<Desktop>();
    {
        let mut state = desktop.state.lock().unwrap();
        if state.quitting {
            return Err(("APP_UNAVAILABLE", "软件正在退出，任务未启动。".into()));
        }
        if state.scheduler.is_active() {
            let message = state.scheduler.snapshot().task.map_or_else(|| "已有任务，请先取消。".into(), |task| {
                format!("已有{}任务，计划执行时间为 {}。", task.action.label(task.force), cli::format_time(task.target_at))
            });
            return Err(("TASK_ACTIVE", message));
        }
        let started_at = now();
        let target_at = request.target(started_at).map_err(|error| ("INVALID_ARGUMENT", error))?;
        let mut preferences = state.preferences;
        preferences.skip_warning |= skip_warning && !force;
        let recent = |seconds| SavedSchedule { seconds, action, force, skip_when_busy };
        match request {
            ScheduleRequest::Countdown { .. } => {
                task_history::remember(&mut preferences.countdown_history, recent((target_at - started_at) / 1000), 0);
            }
            ScheduleRequest::Datetime { .. } => {
                if let (Some(start), Some(target)) = (
                    Local.timestamp_millis_opt(started_at).single(),
                    Local.timestamp_millis_opt(target_at).single(),
                ) {
                    let days = (target.date_naive() - start.date_naive()).num_days();
                    if let Some(seconds) = task_history::datetime_history_seconds(days, target.num_seconds_from_midnight()) {
                        task_history::remember(&mut preferences.datetime_history, recent(seconds), -1);
                    }
                }
            }
            ScheduleRequest::RemoteImmediate => {
            }
        }
        if preferences.skip_warning != state.preferences.skip_warning
            || preferences.countdown_history != state.preferences.countdown_history
            || preferences.datetime_history != state.preferences.datetime_history
        {
            preferences.save(&desktop.preferences_path).map_err(|error| ("PREFERENCES_ERROR", error))?;
            state.preferences = preferences;
        }
        let sleep_recovery = state.preferences.sleep_recovery;
        state.scheduler.start(
            request, started_at, (action, force), sleep_recovery, skip_when_busy,
        ).map_err(|error| ("INVALID_ARGUMENT", error))?;
        reminders::log(app, &format!("task_started mode={} target_at={target_at} action={action:?} force={force}",
            request.mode()
        ));
        state.exit_pending = false;
    }
    Ok(publish(app).task)
}

#[tauri::command]
fn cancel(app: AppHandle) -> Result<TaskSnapshot, String> {
    cancel_task(&app, None, false).map_err(|(_, message)| message)?;
    Ok(publish(&app).task)
}

#[tauri::command]
fn remote_device_identity(app: AppHandle, address: String, device_id: String, token: String) -> Result<serde_json::Value, String> {
    let desktop = app.state::<Desktop>();
    let _state = desktop.state.lock().unwrap();
    let settings = remote_window::read_settings(&desktop)?;
    if !settings.enabled || settings.address != address {
        return Err("远控已关闭或服务端地址已更改。".into());
    }
    let path = desktop.preferences_path.with_file_name("remote-server-devices.json");
    let mut identities: serde_json::Map<String, serde_json::Value> = match fs::read(&path) {
        Ok(contents) => serde_json::from_slice(&contents).map_err(|error| error.to_string())?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => serde_json::Map::new(),
        Err(error) => return Err(error.to_string()),
    };
    let name = std::env::var("COMPUTERNAME").ok().filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| "AutoShutdown 桌面端".into());
    if let Some(identity) = identities.get(&address) {
        let mut identity = identity.clone();
        identity["name"] = serde_json::Value::String(name);
        return Ok(identity);
    }
    let identity = serde_json::json!({ "deviceId": device_id, "token": token });
    identities.insert(address, identity.clone());
    let temporary = path.with_extension("tmp");
    fs::create_dir_all(path.parent().ok_or("找不到设备凭据目录。")?).map_err(|error| error.to_string())?;
    fs::write(&temporary, serde_json::to_vec(&identities).map_err(|error| error.to_string())?)
        .map_err(|error| error.to_string())?;
    fs::rename(temporary, path).map_err(|error| error.to_string())?;
    let mut identity = identity;
    identity["name"] = serde_json::Value::String(name);
    Ok(identity)
}

#[tauri::command]
fn remote_control_command(
    app: AppHandle,
    address: String,
    expires_at: i64,
    request: serde_json::Value,
) -> Result<TaskSnapshot, String> {
    let mode = match request["kind"].as_str() {
        Some("immediate") => "immediate",
        Some("countdown") => "countdown",
        Some("datetime") => "datetime",
        Some("cancel") => "cancel",
        _ => "unknown",
    };
    let result = run_remote_control_command(&app, address, expires_at, request);
    reminders::log(&app, &format!("remote_command mode={mode} accepted={}", result.is_ok()));
    result
}

fn run_remote_control_command(
    app: &AppHandle,
    address: String,
    expires_at: i64,
    request: serde_json::Value,
) -> Result<TaskSnapshot, String> {
    let settings = remote_window::read_settings(&app.state::<Desktop>())?;
    if !settings.enabled || settings.address != address {
        return Err("远控已关闭或服务端地址已更改。".into());
    }
    if expires_at <= now() {
        return Err("命令已过期。".into());
    }
    let kind = request["kind"].as_str().unwrap_or_default();
    if kind == "cancel" {
        let id = request["taskId"].as_str().filter(|value| !value.is_empty())
            .ok_or("缺少任务 ID。")?;
        cancel_task(app, Some(id), true).map_err(|(_, message)| message)?;
        return Ok(publish(app).task);
    }
    let schedule = match kind {
        "immediate" => ScheduleRequest::RemoteImmediate,
        "countdown" => {
            let seconds = request["seconds"].as_i64().filter(|value| (1..=604_800).contains(value))
                .ok_or("请输入 1 到 604800 秒。")?;
            ScheduleRequest::Countdown { hours: seconds / 3600, minutes: seconds / 60 % 60, seconds: seconds % 60 }
        }
        "datetime" => {
            let local = request["localTime"].as_str().ok_or("缺少设备本地时间。")?;
            let local = chrono::NaiveDateTime::parse_from_str(local, "%Y-%m-%dT%H:%M:%S")
                .or_else(|_| chrono::NaiveDateTime::parse_from_str(local, "%Y-%m-%dT%H:%M"))
                .map_err(|_| "设备本地时间格式无效。")?;
            let target = Local.from_local_datetime(&local).single()
                .ok_or("该设备本地时间不存在或存在歧义。")?;
            ScheduleRequest::Datetime { target_at: target.timestamp_millis() }
        }
        _ => return Err("未知的远控命令。".into()),
    };
    #[derive(Default, Deserialize)]
    #[serde(default, rename_all = "camelCase")]
    struct RemotePowerOptions {
        action: PowerAction,
        force: bool,
        skip_when_busy: bool,
    }
    let options: RemotePowerOptions = serde_json::from_value(request)
        .map_err(|_| "无效的电源选项。")?;
    if options.force && options.action.suspends() {
        return Err("睡眠和休眠不支持强制执行。".into());
    }
    start_task(app, schedule, (options.action, options.force), false, options.skip_when_busy)
        .map_err(|(_, message)| message)
}

fn cancel_task(app: &AppHandle, id: Option<&str>, require_task: bool) -> Result<Option<scheduler::Task>, (&'static str, String)> {
    let previous = {
        let desktop = app.state::<Desktop>();
        let mut state = desktop.state.lock().unwrap();
        let previous = state.scheduler.snapshot().task;
        if (require_task && previous.is_none()) || id.is_some_and(|id| previous.as_ref().is_none_or(|task| task.id != id)) {
            return Err(("TASK_NOT_FOUND", "没有匹配的待取消任务。".into()));
        }
        state.scheduler.cancel().map_err(|error| ("TASK_EXECUTING", error))?;
        state.exit_pending = false;
        previous
    };
    reminders::hide(app);
    reminders::log(app, "task_cancelled");
    Ok(previous)
}

fn run_cli(app: &AppHandle, request: cli::Request) -> cli::Reply {
    use cli::{Operation, Reply};
    use serde_json::json;

    let reply = match request.operation {
        Operation::Status => {
            let value = snapshot(app.clone()).task;
            let message = value.task.as_ref().map_or_else(
                || value.message.clone().unwrap_or_else(|| "当前没有待执行任务。".into()),
                |task| format!("{}任务，计划执行时间 {}，任务 ID {}。", task.action.label(task.force), cli::format_time(task.target_at), task.id),
            );
            return Reply::success("STATUS", message, json!(value));
        }
        Operation::Schedule { request, action, force, skip_when_busy } => {
            match start_task(app, request, (action, force), false, skip_when_busy) {
                Ok(snapshot) => {
                    let task = snapshot.task.expect("scheduled task");
                    let message = format!("已安排{}，计划执行时间 {}。", task.action.label(task.force), cli::format_time(task.target_at));
                    Reply::success("TASK_SCHEDULED", message, json!({"task": task}))
                }
                Err((code, message)) => Reply::error(code, message),
            }
        }
        Operation::Cancel { id } => {
            match cancel_task(app, id.as_deref(), true) {
                Ok(Some(task)) => {
                    publish(app);
                    Reply::success("TASK_CANCELLED", format!("已取消{}任务。", task.action.label(task.force)), json!({"id": task.id}))
                }
                Ok(None) => unreachable!("cancellation requires a task"),
                Err((code, message)) => Reply::error(code, message),
            }
        }
        Operation::Remote { .. } => unreachable!("remote commands are dispatched asynchronously"),
    };
    let _ = app.state::<Desktop>().tray_feedback.set_text(&reply.message);
    reminders::log(app, &format!("cli_result code={}", reply.code));
    if reply.ok && request.notify {
        reminders::notify(app, &reply.message);
    }
    reply
}

fn tray_delay(app: &AppHandle, minutes: i64) {
    let value = snapshot(app.clone()).task;
    if let Some(task) = value.task {
        match reminders::reminder_action(app.clone(), task.id, task.target_at, Some(minutes)) {
            Ok(()) => {
                if let Some(delayed) = snapshot(app.clone()).task.task {
                    reminders::notify(app, &format!("已延后{minutes}分钟，计划执行时间 {}。", cli::format_time(delayed.target_at)));
                }
            }
            Err(error) => reminders::notify(app, &error),
        }
    }
}

fn run_shortcut(mut args: Vec<String>) -> u8 {
    let mut dialog = false;
    if let Some(index) = args.iter().position(|arg| arg == "--feedback") {
        if args.get(index + 1).is_none_or(|arg| arg != "dialog") {
            let error = cli::Reply::error("INVALID_ARGUMENT", "--feedback 仅支持 dialog。");
            windows::show_startup_error(&error.message);
            return error.exit_code();
        }
        args.drain(index..=index + 1);
        dialog = true;
    }
    let reply = match cli::parse(&args) {
        Ok(cli::Invocation::Run { operation, .. }) => {
            let status = matches!(&operation, cli::Operation::Status);
            dialog |= status;
            cli::execute(operation, !dialog)
        }
        Ok(cli::Invocation::Help(text)) => cli::Reply::error("INVALID_ARGUMENT", text),
        Ok(cli::Invocation::InteractivePairing) => {
            cli::Reply::error("INVALID_ARGUMENT", "请在终端使用 autoshutdown-cli remote pair interactive。")
        }
        Ok(cli::Invocation::Version) => {
            dialog = true;
            cli::Reply::success("VERSION", env!("CARGO_PKG_VERSION"), serde_json::Value::Null)
        }
        Err(error) => cli::Reply::error("INVALID_ARGUMENT", error),
    };
    if !reply.ok {
        windows::show_startup_error(&reply.message);
    } else if dialog {
        windows::show_native_feedback(&reply.message);
    }
    reply.exit_code()
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum PresetMode {
    Countdown,
    Datetime,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
enum CountdownEdit {
    AddPreset { mode: PresetMode, preset: SavedSchedule },
    RemovePreset { mode: PresetMode, seconds: i64 },
    RemoveHistory { mode: PresetMode, seconds: i64 },
    ClearHistory { mode: PresetMode },
}

fn preset_entries(preferences: &mut Preferences, mode: PresetMode) -> (&mut [SavedSchedule; 5], i64) {
    match mode {
        PresetMode::Countdown => (&mut preferences.countdown_presets, 0),
        PresetMode::Datetime => (&mut preferences.datetime_presets, EMPTY_DATETIME_PRESET),
    }
}

fn history_entries(preferences: &mut Preferences, mode: PresetMode) -> (&mut [HistoryEntry; 5], i64) {
    match mode {
        PresetMode::Countdown => (&mut preferences.countdown_history, 0),
        PresetMode::Datetime => (&mut preferences.datetime_history, -1),
    }
}

#[tauri::command]
fn save_countdown_draft(app: AppHandle, draft: [i64; 3]) -> Result<(), String> {
    let [hours, minutes, seconds] = draft;
    if hours < 0 || hours > 9_007_199_254_740_991 || !(0..=59).contains(&minutes) || !(0..=59).contains(&seconds) {
        return Err("倒计时输入超出范围".into());
    }
    let desktop = app.state::<Desktop>();
    let mut state = desktop.state.lock().unwrap();
    let preferences = Preferences { countdown_draft: draft, ..state.preferences };
    preferences.save(&desktop.preferences_path)?;
    state.preferences = preferences;
    Ok(())
}

fn remove_preset(entries: &mut [SavedSchedule; 5], seconds: i64, empty: i64) {
    if let Some(index) = entries.iter().position(|entry| entry.seconds == seconds && seconds != empty) {
        entries[index..].rotate_left(1);
        entries[4] = SavedSchedule::shutdown(empty);
    }
}

#[tauri::command]
fn edit_countdown(app: AppHandle, edit: CountdownEdit) -> Result<Preferences, String> {
    let desktop = app.state::<Desktop>();
    {
        let mut state = desktop.state.lock().unwrap();
        let mut preferences = state.preferences;
        match edit {
            CountdownEdit::AddPreset { mode, mut preset } => {
                let seconds = preset.seconds;
                match mode {
                    PresetMode::Countdown => {
                        let target_at = seconds.checked_mul(1000)
                            .ok_or("请输入有效的预设时长")?;
                        ScheduleRequest::Datetime { target_at }.target(0)?;
                    }
                    PresetMode::Datetime => {
                        if !(0..172_800).contains(&seconds) {
                            return Err("预设时间必须在今日或明日内".into());
                        }
                    }
                }
                let (entries, empty) = preset_entries(&mut preferences, mode);
                if entries.iter().any(|entry| entry.seconds == seconds) {
                    return Err("该预设已存在".into());
                }
                let slot = entries.iter_mut().find(|entry| entry.seconds == empty)
                    .ok_or("最多可保存 5 个预设")?;
                preset.force = preset.force && !preset.action.suspends();
                *slot = preset;
            }
            CountdownEdit::RemovePreset { mode, seconds } => {
                let (entries, empty) = preset_entries(&mut preferences, mode);
                remove_preset(entries, seconds, empty);
            }
            CountdownEdit::RemoveHistory { mode, seconds } => {
                let (entries, empty) = history_entries(&mut preferences, mode);
                task_history::remove(entries, seconds, empty);
            }
            CountdownEdit::ClearHistory { mode } => {
                let (entries, empty) = history_entries(&mut preferences, mode);
                *entries = [HistoryEntry::Time(empty); 5];
            }
        }
        preferences.save(&desktop.preferences_path)?;
        state.preferences = preferences;
    }
    Ok(publish(&app).preferences)
}

#[tauri::command]
fn restore_warning(app: AppHandle) -> Result<Preferences, String> {
    let desktop = app.state::<Desktop>();
    {
        let mut state = desktop.state.lock().unwrap();
        let preferences = Preferences {
            skip_warning: false,
            ..state.preferences
        };
        preferences.save(&desktop.preferences_path)?;
        state.preferences = preferences;
    }
    Ok(publish(&app).preferences)
}

#[tauri::command]
fn set_close_behavior(app: AppHandle, behavior: CloseBehavior) -> Result<Preferences, String> {
    let desktop = app.state::<Desktop>();
    {
        let mut state = desktop.state.lock().unwrap();
        let preferences = Preferences {
            close_behavior: behavior,
            ..state.preferences
        };
        preferences.save(&desktop.preferences_path)?;
        state.preferences = preferences;
    }
    Ok(publish(&app).preferences)
}

#[tauri::command]
fn set_app_theme(
    app: AppHandle,
    theme: AppTheme,
) -> Result<Preferences, String> {
    let desktop = app.state::<Desktop>();
    {
        let mut state = desktop.state.lock().unwrap();
        let preferences = Preferences {
            app_theme: theme,
            ..state.preferences
        };
        preferences.save(&desktop.preferences_path)?;
        state.preferences = preferences;
    }
    Ok(publish(&app).preferences)
}

#[tauri::command]
fn set_sidebar_mode(app: AppHandle, mode: SidebarMode) -> Result<Preferences, String> {
    let desktop = app.state::<Desktop>();
    {
        let mut state = desktop.state.lock().unwrap();
        let preferences = Preferences {
            sidebar_mode: mode,
            ..state.preferences
        };
        preferences.save(&desktop.preferences_path)?;
        state.preferences = preferences;
    }
    Ok(publish(&app).preferences)
}

#[tauri::command]
fn set_acrylic_opacity(app: AppHandle, opacity: u8) -> Result<Preferences, String> {
    if opacity > 100 {
        return Err("不透明度须在 0–100% 之间".into());
    }
    let desktop = app.state::<Desktop>();
    {
        let mut state = desktop.state.lock().unwrap();
        let preferences = Preferences {
            acrylic_opacity: Some(opacity),
            ..state.preferences
        };
        preferences.save(&desktop.preferences_path)?;
        state.preferences = preferences;
    }
    Ok(publish(&app).preferences)
}

#[tauri::command]
fn set_window_material(app: AppHandle, material: WindowMaterial) -> Result<Preferences, String> {
    let window = app.get_webview_window("main").ok_or("主窗口尚未创建")?;
    let desktop = app.state::<Desktop>();
    {
        let mut state = desktop.state.lock().unwrap();
        let preferences = Preferences {
            window_material: material,
            ..state.preferences
        };
        preferences.save(&desktop.preferences_path)?;
        state.preferences = preferences;
    }
    material.apply(&window).map_err(|error| error.to_string())?;
    for label in [remote_window::LABEL, reminders::LABEL] {
        if let Some(window) = app.get_webview_window(label) {
            if let Err(error) = material.apply(&window) {
                eprintln!("无法更新窗口 {label} 的材质：{error}");
            }
        }
    }
    Ok(publish(&app).preferences)
}

#[tauri::command]
fn set_sleep_recovery(app: AppHandle, recovery: SleepRecovery) -> Result<Preferences, String> {
    if !recovery.is_valid() {
        return Err("请输入 1–120 的整数分钟数".into());
    }
    let desktop = app.state::<Desktop>();
    {
        let mut state = desktop.state.lock().unwrap();
        let preferences = Preferences {
            sleep_recovery: recovery,
            ..state.preferences
        };
        preferences.save(&desktop.preferences_path)?;
        state.preferences = preferences;
    }
    Ok(publish(&app).preferences)
}

#[tauri::command]
fn set_check_for_updates_on_startup(app: AppHandle, enabled: bool) -> Result<Preferences, String> {
    let desktop = app.state::<Desktop>();
    let preferences = {
        let mut state = desktop.state.lock().unwrap();
        let preferences = Preferences {
            check_for_updates_on_startup: enabled,
            ..state.preferences
        };
        preferences.save(&desktop.preferences_path)?;
        state.preferences = preferences;
        preferences
    };
    Ok(preferences)
}

#[tauri::command]
fn set_auto_start(app: AppHandle, enabled: bool) -> Result<Preferences, String> {
    let desktop = app.state::<Desktop>();
    {
        let mut state = desktop.state.lock().unwrap();
        autostart::write(enabled.then_some(state.preferences.auto_start_silent))?;
        state.preferences.auto_start = enabled;
        if !enabled {
            state.preferences.auto_start_silent = false;
        }
    }
    Ok(publish(&app).preferences)
}

#[tauri::command]
fn set_auto_start_silent(app: AppHandle, silent: bool) -> Result<Preferences, String> {
    let desktop = app.state::<Desktop>();
    {
        let mut state = desktop.state.lock().unwrap();
        if !state.preferences.auto_start {
            return Err("请先开启登录 Windows 后自动启动。".into());
        }
        autostart::write(Some(silent))?;
        state.preferences.auto_start_silent = silent;
    }
    Ok(publish(&app).preferences)
}

fn hide_window(app: &AppHandle) -> Result<(), String> {
    if app.tray_by_id("main").is_none() {
        return Err("系统托盘不可用，窗口将保持打开。".into());
    }
    let desktop = app.state::<Desktop>();
    desktop.window_placement.flush();
    app.get_webview_window("main")
        .ok_or("主窗口未打开")?
        .hide()
        .map_err(|error| error.to_string())?;
    let mut state = desktop.state.lock().unwrap();
    if !state.preferences.tray_hint_seen {
        let _ = app
            .notification()
            .builder()
            .title("AutoShutdown 仍在运行")
            .body("计划任务会继续运行，双击托盘图标可打开窗口。")
            .show();
        state.preferences.tray_hint_seen = true;
        if let Err(error) = state.preferences.save(&desktop.preferences_path) {
            eprintln!("{error}");
        }
    }
    Ok(())
}

#[tauri::command]
fn window_action(app: AppHandle, action: WindowAction) -> Result<WindowState, String> {
    let window = app.get_webview_window("main").ok_or("主窗口未打开")?;
    match action {
        WindowAction::Minimize => window.minimize().map_err(|error| error.to_string())?,
        WindowAction::ToggleMaximize => {
            if window.is_maximized().map_err(|error| error.to_string())? {
                window.unmaximize()
            } else {
                window.maximize()
            }
            .map_err(|error| error.to_string())?;
        }
    }
    Ok(publish(&app).window)
}

#[tauri::command]
fn close_window(app: AppHandle, action: WindowCloseAction) -> Result<WindowCloseResult, String> {
    let desktop = app.state::<Desktop>();
    {
        let mut state = desktop.state.lock().unwrap();
        let choice = match action {
            WindowCloseAction::Request => match state.preferences.close_behavior {
                CloseBehavior::Ask => return Ok(WindowCloseResult::Ask),
                CloseBehavior::Tray => WindowCloseAction::Tray,
                CloseBehavior::Exit => WindowCloseAction::Exit,
            },
            choice => choice,
        };
        if choice == WindowCloseAction::Tray {
            state.pending_window_exit = None;
            drop(state);
            hide_window(&app)?;
            return Ok(WindowCloseResult::Done);
        }
        let snapshot = state.scheduler.snapshot();
        if let Some(task) = snapshot.task {
            if choice != WindowCloseAction::ConfirmExit
                || state.pending_window_exit.as_ref() != Some(&task.id)
            {
                state.pending_window_exit = Some(task.id);
                return Ok(WindowCloseResult::ConfirmExit);
            }
            if snapshot.status == Status::Executing {
                let (action, force) = state.scheduler.power_action();
                return Err(format!("已提交{}请求，无法再取消。", action.label(force)));
            }
            state.scheduler.cancel()?;
        }
        if choice == WindowCloseAction::ConfirmExit && state.pending_window_exit.is_none() {
            return Err("没有待确认的关闭请求".into());
        }
        state.pending_window_exit = None;
        state.quitting = true;
    }
    app.exit(0);
    Ok(WindowCloseResult::Done)
}

fn request_exit(app: &AppHandle) {
    let desktop = app.state::<Desktop>();
    let confirm = {
        let mut state = desktop.state.lock().unwrap();
        let active = state.scheduler.is_active();
        state.exit_pending = active;
        state.quitting = !active;
        active
    };
    if confirm {
        if app.get_webview_window("main").is_none() {
            if windows::confirm_native("退出将取消当前任务，确定退出软件吗？") {
                if let Err(error) = confirm_exit(app.clone()) {
                    windows::show_startup_error(&error);
                }
            }
            return;
        }
        show_window(app);
        let _ = app.emit_to("main", "app:exit-requested", ());
    } else {
        app.exit(0);
    }
}

#[tauri::command]
fn confirm_exit(app: AppHandle) -> Result<(), String> {
    let desktop = app.state::<Desktop>();
    {
        let mut state = desktop.state.lock().unwrap();
        if !state.exit_pending {
            return Err("没有待确认的退出请求".into());
        }
        state.scheduler.cancel()?;
        state.quitting = true;
    }
    app.exit(0);
    Ok(())
}

fn main() {
    let mut args = std::env::args().skip(1).collect::<Vec<_>>();
    if args.first().is_some_and(|arg| arg == "--shortcut") {
        args.remove(0);
        std::process::exit(i32::from(run_shortcut(args)));
    }
    let silent = args.iter().any(|arg| arg == "--tray");
    let frontend = match frontend::FrontendAssets::load() {
        Ok(frontend) => frontend,
        Err(error) => {
            if !silent {
                windows::show_startup_error(&format!("无法读取应用界面，请重新安装 AutoShutdown。\n{error}"));
            }
            return;
        }
    };
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if !args.iter().any(|arg| arg == "--tray") && !reminders::focus(app) {
                show_window(app);
            }
            reminders::log(app, "second_instance_forwarded");
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(move |app| {
            let handle = app.handle();
            let prefs_dir = app.path().app_data_dir()?;
            eprintln!("dbg app_data_dir={}", prefs_dir.display());
            let app_preferences_path = prefs_dir.join("preferences.json");
            let preferences_path = if cfg!(feature = "real-shutdown") {
                app_preferences_path.clone()
            } else {
                std::env::var_os("AUTOSHUTDOWN_PREVIEW_PREFS_DIR")
                    .map(std::path::PathBuf::from)
                    .filter(|dir| dir.is_absolute())
                    .map(|dir| dir.join("preferences.json"))
                    .unwrap_or_else(|| app_preferences_path.clone())
            };
            let existing = [
                preferences_path.clone(),
                app_preferences_path,
                prefs_dir
                    .with_file_name("AutoShutdown")
                    .join("preferences.json"),
                prefs_dir
                    .with_file_name("auto-shutdown")
                    .join("preferences.json"),
            ];
            let mut preferences = existing
                .iter()
                .find(|path| path.is_file())
                .map(|path| Preferences::read(path, &preferences_path))
                .unwrap_or_default();
            match autostart::read() {
                Ok(Some(silent)) => {
                    preferences.auto_start = true;
                    preferences.auto_start_silent = silent;
                }
                Ok(None) => {}
                Err(error) => eprintln!("{error}"),
            }
            let tray_status =
                MenuItem::with_id(app, "status", "当前没有关机任务", false, None::<&str>)?;
            let tray_cancel =
                MenuItem::with_id(app, "cancel", "取消关机任务", false, None::<&str>)?;
            let tray_delay_five = MenuItem::with_id(app, "delay-five", "延后 5 分钟", false, None::<&str>)?;
            let tray_delay_ten = MenuItem::with_id(app, "delay-ten", "延后 10 分钟", false, None::<&str>)?;
            let tray_feedback = MenuItem::with_id(app, "feedback", "暂无 CLI 操作", false, None::<&str>)?;
            let open = MenuItem::with_id(app, "open", "打开主窗口", true, None::<&str>)?;
            let exit = MenuItem::with_id(app, "exit", "退出软件", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[
                    &tray_status,
                    &tray_feedback,
                    &PredefinedMenuItem::separator(app)?,
                    &open,
                    &tray_cancel,
                    &tray_delay_five,
                    &tray_delay_ten,
                    &PredefinedMenuItem::separator(app)?,
                    &exit,
                ],
            )?;
            let icon = app.default_window_icon().expect("app icon");
            let active_tray_icon = with_tray_badge(icon, false);
            let connected_tray_icon = with_tray_badge(icon, true);
            let active_connected_tray_icon = with_tray_badge(&active_tray_icon, true);
            app.manage(remote_window::CliRemoteRequests::default());
            app.manage(Desktop {
                state: Mutex::new(State {
                    preferences,
                    ..State::default()
                }),
                window_placement: window_placement::WindowPlacement::new(&preferences_path),
                preferences_path,
                tray_status,
                tray_cancel,
                tray_delay_five,
                tray_delay_ten,
                tray_feedback,
                active_tray_icon,
                connected_tray_icon,
                active_connected_tray_icon,
            });
            let tray = TrayIconBuilder::with_id("main")
                .icon(app.default_window_icon().expect("app icon").clone())
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => show_window(app),
                    "cancel" => {
                        let result = run_cli(app, cli::Request {
                            operation: cli::Operation::Cancel { id: None },
                            notify: true,
                        });
                        if !result.ok {
                            reminders::notify(app, &result.message);
                        }
                    }
                    "delay-five" => tray_delay(app, 5),
                    "delay-ten" => tray_delay(app, 10),
                    "exit" => request_exit(app),
                    _ => {
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        TrayIconEvent::DoubleClick {
                            button: MouseButton::Left,
                            ..
                        }
                    ) {
                        show_window(tray.app_handle());
                    }
                })
                .build(app);
            if let Err(error) = tray {
                eprintln!("托盘创建失败：{error}");
            }
            windows::attach(handle)?;
            let endpoint = cli::endpoint(&std::env::current_exe()?)?;
            let cli_handle = handle.clone();
            cli::serve(endpoint, move |request, deadline| {
                let (reply, result) = tokio::sync::oneshot::channel();
                let app = cli_handle.clone();
                if let cli::Operation::Remote { action } = request.operation {
                    tauri::async_runtime::spawn(async move {
                        let _ = reply.send(remote_window::run_cli(&app, action, deadline).await);
                    });
                } else {
                    let _ = cli_handle.run_on_main_thread(move || {
                        if std::time::Instant::now() < deadline && !reply.is_closed() {
                            let _ = reply.send(run_cli(&app, request));
                        }
                    });
                }
                result
            })?;

            reminders::log(handle, &format!("app_started pid={} silent={silent}", std::process::id()));
            publish(handle);
            if silent && handle.tray_by_id("main").is_none() {
                return Err("无法创建静默启动所需的系统托盘".into());
            }
            // 静默启动也创建主窗口（保持隐藏），让远控等后台服务随渲染进程挂载运行。
            let window = create_main_window(handle)?;
            if !silent {
                window.show()?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            snapshot,
            start,
            cancel,
            remote_device_identity,
            remote_control_command,
            remote_window::normalize_remote_server_address,
            remote_window::remote_server_address,
            remote_window::remote_server_settings,
            remote_window::set_remote_server_enabled,
            remote_window::finish_remote_cli_request,
            remote_window::remote_cli_ready,
            set_remote_tray_connected,
            read_clipboard_text,
            remote_window::log_remote_event,
            remote_window::open_remote_deployment_guide,
            remote_window::remote_pairing_link,
            remote_window::open_remote_window,
            remote_window::close_remote_window,
            restore_warning,
            edit_countdown,
            save_countdown_draft,
            reminders::dismiss_reminder,
            set_close_behavior,
            set_app_theme,
            set_sidebar_mode,
            set_window_material,
            set_acrylic_opacity,
            set_sleep_recovery,
            set_check_for_updates_on_startup,
            set_auto_start,
            set_auto_start_silent,
            updates::check_for_update,
            updates::install_update,
            window_action,
            close_window,
            confirm_exit,
            reminders::reminder_action,
            reminders::open_log_directory
        ])
        .build(tauri::generate_context!(assets = frontend))
        .expect("启动 AutoShutdown 失败")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<Desktop>().window_placement.flush();
            }
        });
}
