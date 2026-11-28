use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::{ipc::Channel, AppHandle, Manager};
use tauri_plugin_updater::{Config, Error, Update, UpdaterExt};

use crate::Desktop;

#[derive(Serialize)]
pub(crate) struct AvailableUpdate {
    version: String,
    notes: Option<String>,
}

#[derive(Serialize)]
#[serde(tag = "stage", rename_all = "camelCase")]
pub(crate) enum UpdateProgress {
    Downloading { percent: u64 },
    Installing,
}

async fn available_update(app: &AppHandle) -> Result<Option<Update>, String> {
    let Some(config) = app.config().plugins.0.get("updater") else {
        return Err("此构建未配置签名更新。".into());
    };
    let config = Config::deserialize(config).map_err(|error| format!("无法初始化更新：{error}"))?;
    let mut last_error = Error::EmptyEndpoints;
    // The plugin can exit its own endpoint loop early if reading a response body fails.
    for endpoint in config.endpoints {
        let updater = app
            .updater_builder()
            .endpoints(vec![endpoint])
            .and_then(|builder| builder.timeout(Duration::from_secs(5)).build())
            .map_err(|error| format!("无法初始化更新：{error}"))?;
        match updater.check().await {
            Ok(update) => return Ok(update),
            Err(error) => last_error = error,
        }
    }
    match last_error {
        Error::EmptyEndpoints => Err("此构建未配置签名更新。".into()),
        Error::ReleaseNotFound => Err("暂未发布可用的更新清单。".into()),
        error => Err(format!("检查更新失败：{error}")),
    }
}

#[tauri::command]
pub(crate) async fn check_for_update(app: AppHandle) -> Result<Option<AvailableUpdate>, String> {
    Ok(available_update(&app).await?.map(|update| AvailableUpdate {
        version: update.version,
        notes: update.body,
    }))
}

#[tauri::command]
pub(crate) async fn install_update(
    app: AppHandle,
    version: String,
    on_progress: Channel<UpdateProgress>,
) -> Result<(), String> {
    let update = available_update(&app)
        .await?
        .filter(|update| update.version == version)
        .ok_or("可用版本已变化，请重新检查更新。")?;
    let desktop = app.state::<Desktop>();
    {
        let state = desktop.state.lock().unwrap();
        if state.scheduler.is_active() || state.quitting {
            return Err("请在关机任务结束后再安装更新。".into());
        }
    }
    let mut update = update;
    update.timeout = Some(Duration::from_secs(300));
    let mut downloaded = 0u64;
    let mut last_percent = None;
    let bytes = update
        .download(
            |chunk, total| {
                downloaded += chunk as u64;
                let Some(total) = total.filter(|total| *total > 0) else {
                    return;
                };
                let percent = (downloaded.saturating_mul(100) / total).min(100);
                if last_percent != Some(percent) {
                    last_percent = Some(percent);
                    let _ = on_progress.send(UpdateProgress::Downloading { percent });
                }
            },
            || {
            },
        )
        .await
        .map_err(|error| format!("下载或验证更新失败：{error}"))?;

    {
        // Installation exits the process on Windows. Reserve the idle state to
        // prevent a task from starting between this check and launching the installer.
        let mut state = desktop.state.lock().unwrap();
        if state.scheduler.is_active() || state.quitting {
            return Err("请在关机任务结束后再安装更新。".into());
        }
        state.quitting = true;
    }
    let _ = on_progress.send(UpdateProgress::Installing);
    let result = update.install(bytes);
    desktop.state.lock().unwrap().quitting = false;
    result.map_err(|error| format!("安装更新失败：{error}"))
}
