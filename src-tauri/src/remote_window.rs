use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

pub const LABEL: &str = "remote-control";

#[tauri::command]
pub async fn open_remote_window(app: AppHandle) -> Result<(), String> {
    if !tauri::is_dev() || cfg!(feature = "real-shutdown") {
        return Err("远程控制窗口仅在模拟预览中可用。".into());
    }
    show(&app).map_err(|error| error.to_string())
}

fn show(app: &AppHandle) -> tauri::Result<()> {
    let window = if let Some(window) = app.get_webview_window(LABEL) {
        window
    } else {
        let dev_url = app.config().build.dev_url.clone();
        let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
            .title("远程控制")
            .inner_size(484.0, 500.0)
            .min_inner_size(390.0, 430.0)
            .decorations(false)
            .maximizable(false)
            .center()
            .visible(false)
            .on_navigation(move |url| dev_url.as_ref().is_some_and(|dev| dev.origin() == url.origin()))
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
        if let Some(directory) = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER") {
            builder = builder.data_directory(directory.into());
        }
        let window = builder.build()?;
        let handle = window.clone();
        window.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = handle.hide();
            }
        });
        window
    };
    window.show()?;
    window.unminimize()?;
    window.set_focus()
}

#[tauri::command]
pub fn hide_remote_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(LABEL) {
        window.hide().map_err(|error| error.to_string())?;
    }
    Ok(())
}
