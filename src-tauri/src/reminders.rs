use std::{fs, io::Write, path::PathBuf, process::Command, sync::Mutex};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_notification::NotificationExt;

use crate::{now, publish, scheduler::{PowerAction, Reminder}, Desktop, WindowMaterial};

pub const LABEL: &str = "shutdown-reminder";
static LOG_LOCK: Mutex<()> = Mutex::new(());

fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    let path = if let Some(desktop) = app.try_state::<Desktop>() {
        desktop.preferences_path.with_file_name("logs")
    } else {
        app.path().app_log_dir().map_err(|error| error.to_string())?
    };
    fs::create_dir_all(&path).map_err(|error| error.to_string())?;
    Ok(path)
}

pub fn log(app: &AppHandle, event: &str) {
    let _guard = LOG_LOCK.lock().unwrap();
    let result = (|| -> Result<(), String> {
        let directory = directory(app)?;
        let path = directory.join("autoshutdown.log");
        if fs::metadata(&path).is_ok_and(|file| file.len() >= 1_048_576) {
            fs::rename(&path, directory.join("autoshutdown.previous.log"))
                .map_err(|error| error.to_string())?;
        }
        let mut file = fs::OpenOptions::new().create(true).append(true).open(path)
            .map_err(|error| error.to_string())?;
        writeln!(file, "{} {event}", chrono::Local::now().to_rfc3339())
            .map_err(|error| error.to_string())
    })();
    if let Err(error) = result {
        eprintln!("日志写入失败：{error}");
    }
}

#[tauri::command]
pub fn open_log_directory(app: AppHandle) -> Result<(), String> {
    Command::new("explorer.exe").arg(directory(&app)?).spawn()
        .map(|_| ())
        .map_err(|error| format!("无法打开日志目录：{error}"))
}

pub fn notify(app: &AppHandle, body: &str) {
    if let Err(error) = app.notification().builder().title("自动关机").body(body).show() {
        log(app, &format!("notification_failed error={error}"));
    }
}

pub fn focus(app: &AppHandle) -> bool {
    app.get_webview_window(LABEL).is_some_and(|window| {
        window.is_visible().unwrap_or(false) && window.set_focus().is_ok()
    })
}

pub fn hide(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.hide();
    }
}

#[tauri::command]
pub fn dismiss_reminder(app: AppHandle) {
    hide(&app);
    log(&app, "reminder_dismissed");
}

fn show(app: &AppHandle, title: &str) -> tauri::Result<()> {
    let window = if let Some(window) = app.get_webview_window(LABEL) {
        window
    } else {
        let dev_url = app.config().build.dev_url.clone();
        let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
            .title(title)
            .inner_size(440.0, 346.0)
            .decorations(false)
            .transparent(true)
            .background_color(tauri::window::Color(0, 0, 0, 0))
            .center()
            .always_on_top(true)
            .resizable(false)
            .minimizable(false)
            .maximizable(false)
            .visible(false)
            .on_navigation(move |url| {
                (tauri::is_dev() && dev_url.as_ref().is_some_and(|dev| dev.origin() == url.origin()))
                    || (url.scheme() == "http" && url.host_str() == Some("tauri.localhost") && url.port().is_none())
            })
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
        if let Some(directory) = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER") {
            builder = builder.data_directory(directory.into());
        }
        let window = builder.build()?;
        WindowMaterial::current(app).apply(&window)?;
        let handle = app.clone();
        window.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                dismiss_reminder(handle.clone());
            }
        });
        window
    };
    window.set_title(title)?;
    window.show()?;
    window.set_focus()
}

pub fn present(app: &AppHandle, reminder: Reminder, (action, force): (PowerAction, bool)) {
    let shutdown = action.label(force);
    log(app, &format!("reminder stage={reminder:?} action={action:?} force={force}"));
    match reminder {
        Reminder::FiveMinutes => notify(app, &format!("距离计划{shutdown}不到 5 分钟，请保存工作。")),
        Reminder::OneMinute => notify(app, &format!("距离计划{shutdown}不到 1 分钟，请保存工作。")),
        Reminder::Final => {
            if app.get_webview_window("main").is_none() {
                notify(app, &format!("电脑即将{shutdown}。可从托盘取消任务或延后。"));
                return;
            }
            if let Err(error) = show(app, &format!("即将{shutdown}")) {
                log(app, &format!("reminder_window_failed error={error}"));
                notify(app, &format!("电脑即将{shutdown}。可从托盘取消{shutdown}任务。"));
            }
        }
    }
}

#[tauri::command]
pub fn reminder_action(app: AppHandle, id: String, target_at: i64, minutes: Option<i64>) -> Result<(), String> {
    let desktop = app.state::<Desktop>();
    {
        let mut state = desktop.state.lock().unwrap();
        let current_time = now();
        let task = state.scheduler.pending_task(&id, current_time)?;
        if task.target_at != target_at {
            return Err(format!("{}时间已变更", task.action.label(task.force)));
        }
        if let Some(minutes) = minutes {
            state.scheduler.delay(&id, minutes, current_time)?;
            log(&app, &format!("task_delayed id={id} minutes={minutes}"));
        } else {
            state.scheduler.cancel()?;
            state.exit_pending = false;
            log(&app, &format!("task_cancelled id={id} source=reminder"));
        }
    }
    hide(&app);
    publish(&app);
    Ok(())
}
