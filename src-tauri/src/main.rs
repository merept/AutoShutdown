#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod frontend;
mod scheduler;
mod updates;
mod windows;

use chrono::{Local, TimeZone};
use scheduler::{ScheduleRequest, Scheduler, Status, TaskSnapshot};
use serde::{Deserialize, Serialize};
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
enum CloseBehavior {
    #[default]
    Ask,
    Tray,
    Exit,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct Preferences {
    skip_warning: bool,
    tray_hint_seen: bool,
    close_behavior: CloseBehavior,
    app_theme: AppTheme,
    check_for_updates_on_startup: bool,
}

impl Preferences {
    fn read(path: &Path) -> Self {
        let Ok(contents) = fs::read(path) else {
            return Self::default();
        };
        let value: serde_json::Value = serde_json::from_slice(&contents).unwrap_or_default();
        Self {
            skip_warning: value["skipWarning"].as_bool() == Some(true),
            tray_hint_seen: value["trayHintSeen"].as_bool() == Some(true),
            close_behavior: serde_json::from_value(value["closeBehavior"].clone())
                .unwrap_or_default(),
            app_theme: serde_json::from_value(value["appTheme"].clone())
                .unwrap_or_default(),
            check_for_updates_on_startup: value["checkForUpdatesOnStartup"].as_bool() == Some(true),
        }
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
    preferences: Preferences,
    exit_pending: bool,
    pending_window_exit: Option<String>,
    quitting: bool,
}

struct Desktop {
    state: Mutex<State>,
    preferences_path: PathBuf,
    tray_status: MenuItem<tauri::Wry>,
    tray_cancel: MenuItem<tauri::Wry>,
    active_tray_icon: Image<'static>,
}

#[derive(Clone, Serialize)]
struct WindowState {
    maximized: bool,
}

#[derive(Clone, Serialize)]
struct AppSnapshot {
    task: TaskSnapshot,
    preferences: Preferences,
    window: WindowState,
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

fn main_window(app: &AppHandle) -> WebviewWindow {
    app.get_webview_window("main").expect("main window")
}

fn show_window(app: &AppHandle) {
    let window = main_window(app);
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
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
        window: WindowState {
            maximized: main_window(&app).is_maximized().unwrap_or(false),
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
            .map(|time| format!("关机时间：{}", time.format("%Y/%m/%d %H:%M:%S")))
            .unwrap_or_else(|| "关机任务已安排".into()),
        None => "当前没有关机任务".into(),
    };
    let _ = desktop.tray_status.set_text(&text);
    let _ = desktop
        .tray_cancel
        .set_enabled(value.task.status == Status::Running);
    if let Some(tray) = app.tray_by_id("main") {
        let icon = if value.task.task.is_some() {
            Some(&desktop.active_tray_icon)
        } else {
            app.default_window_icon()
        };
        let _ = tray.set_icon(icon.cloned());
        let _ = tray.set_tooltip(Some(format!("AutoShutdown · {text}")));
    }
    let _ = app.emit_to("main", "app:snapshot-changed", &value);
    value
}

fn with_tray_badge(icon: &Image<'_>) -> Image<'static> {
    let (width, height) = (icon.width(), icon.height());
    let mut rgba = icon.rgba().to_vec();
    let radius = f64::from(width.min(height)) * 0.16;
    let center_x = f64::from(width) - radius - 1.0;
    let center_y = radius + 1.0;
    for y in 0..height {
        for x in 0..width {
            let distance = (f64::from(x) + 0.5 - center_x)
                .hypot(f64::from(y) + 0.5 - center_y);
            if distance <= radius {
                let start = ((y * width + x) * 4) as usize;
                let color = if distance <= radius * 0.72 {
                    [255, 59, 48, 255]
                } else {
                    [255, 255, 255, 255]
                };
                rgba[start..start + 4].copy_from_slice(&color);
            }
        }
    }
    Image::new_owned(rgba, width, height)
}

#[tauri::command]
fn start(
    app: AppHandle,
    request: ScheduleRequest,
    skip_warning: bool,
) -> Result<TaskSnapshot, String> {
    let desktop = app.state::<Desktop>();
    {
        let mut state = desktop.state.lock().unwrap();
        if state.quitting {
            return Err("软件正在退出，任务未启动".into());
        }
        if state.scheduler.is_active() {
            return Err("已有任务，请先取消".into());
        }
        request.target(now())?;
        if skip_warning && !state.preferences.skip_warning {
            let preferences = Preferences {
                skip_warning: true,
                ..state.preferences
            };
            preferences.save(&desktop.preferences_path)?;
            state.preferences = preferences;
        }
        state.scheduler.start(request, now())?;
        state.exit_pending = false;
    }
    Ok(publish(&app).task)
}

#[tauri::command]
fn cancel(app: AppHandle) -> Result<TaskSnapshot, String> {
    let desktop = app.state::<Desktop>();
    {
        let mut state = desktop.state.lock().unwrap();
        state.scheduler.cancel()?;
        state.exit_pending = false;
    }
    Ok(publish(&app).task)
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

fn hide_window(app: &AppHandle) -> Result<(), String> {
    if app.tray_by_id("main").is_none() {
        return Err("系统托盘不可用，窗口将保持打开。".into());
    }
    main_window(app).hide().map_err(|error| error.to_string())?;
    let desktop = app.state::<Desktop>();
    let mut state = desktop.state.lock().unwrap();
    if !state.preferences.tray_hint_seen {
        let _ = app
            .notification()
            .builder()
            .title("AutoShutdown 仍在运行")
            .body("关机任务会继续运行，双击托盘图标可打开窗口。")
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
    let window = main_window(&app);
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
                return Err("已提交关机请求，无法再取消。".into());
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
    let frontend = match frontend::FrontendAssets::load() {
        Ok(frontend) => frontend,
        Err(error) => {
            windows::show_startup_error(&format!(
                "无法读取应用界面，请重新安装 AutoShutdown。\n{error}"
            ));
            return;
        }
    };
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_window(app)
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let handle = app.handle();
            let dev_url = app.config().build.dev_url.clone();
            let mut window_builder = WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?;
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
            let preferences = existing
                .iter()
                .find(|path| path.is_file())
                .map(|path| Preferences::read(path))
                .unwrap_or_default();
            let tray_status =
                MenuItem::with_id(app, "status", "当前没有关机任务", false, None::<&str>)?;
            let tray_cancel =
                MenuItem::with_id(app, "cancel", "取消关机任务", false, None::<&str>)?;
            let open = MenuItem::with_id(app, "open", "打开主窗口", true, None::<&str>)?;
            let exit = MenuItem::with_id(app, "exit", "退出软件", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[
                    &tray_status,
                    &PredefinedMenuItem::separator(app)?,
                    &open,
                    &tray_cancel,
                    &PredefinedMenuItem::separator(app)?,
                    &exit,
                ],
            )?;
            app.manage(Desktop {
                state: Mutex::new(State {
                    preferences,
                    ..State::default()
                }),
                preferences_path,
                tray_status,
                tray_cancel,
                active_tray_icon: with_tray_badge(app.default_window_icon().expect("app icon")),
            });
            let tray = TrayIconBuilder::with_id("main")
                .icon(app.default_window_icon().expect("app icon").clone())
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => show_window(app),
                    "cancel" => {
                        let _ = cancel(app.clone());
                    }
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
            windows::attach(handle, &window)?;

            window.on_window_event({
                let handle = handle.clone();
                move |event| match event {
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let _ = handle.emit_to("main", "app:window-close-requested", ());
                    }
                    WindowEvent::Resized(_) => {
                        publish(&handle);
                    }
                    _ => {
                    }
                }
            });

            publish(handle);
            window.show()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            snapshot,
            start,
            cancel,
            restore_warning,
            set_close_behavior,
            set_app_theme,
            set_check_for_updates_on_startup,
            updates::check_for_update,
            updates::install_update,
            window_action,
            close_window,
            confirm_exit
        ])
        .run(tauri::generate_context!(assets = frontend))
        .expect("启动 AutoShutdown 失败");
}
