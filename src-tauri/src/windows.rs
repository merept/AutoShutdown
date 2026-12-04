use std::{io, sync::OnceLock};
use tauri::{AppHandle, Manager, WebviewWindow};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WPARAM},
    UI::{
        Shell::{
            DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass, SHQueryUserNotificationState,
            QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
        },
        WindowsAndMessaging::{
            KillTimer, SetTimer, PBT_APMRESUMEAUTOMATIC, PBT_APMSUSPEND, WM_NCDESTROY,
            WM_POWERBROADCAST, WM_TIMER,
        },
    },
};

use crate::{now, publish, reminders, scheduler::{shutdown_label, ResumeOutcome}, Desktop};

static APP: OnceLock<AppHandle> = OnceLock::new();
const TIMER_ID: usize = 0x4155;

pub fn show_startup_error(message: &str) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR};

    let title: Vec<_> = "AutoShutdown\0".encode_utf16().collect();
    let message: Vec<_> = message.encode_utf16().chain([0]).collect();
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            message.as_ptr(),
            title.as_ptr(),
            MB_ICONERROR,
        )
    };
}

pub fn attach(app: &AppHandle, window: &WebviewWindow) -> Result<(), Box<dyn std::error::Error>> {
    let hwnd = window.hwnd()?.0 as HWND;
    let _ = APP.set(app.clone());
    // WM_TIMER has lower priority than window power messages, so resume is processed first.
    let subclass = unsafe {
        SetWindowSubclass(hwnd, Some(window_proc), TIMER_ID, 0)
    };
    eprintln!("dbg subclass={subclass} err={}", io::Error::last_os_error());
    let timer = unsafe {
        SetTimer(hwnd, TIMER_ID, 250, None)
    };
    eprintln!("dbg timer={timer} err={}", io::Error::last_os_error());
    if subclass == 0 || timer == 0 {
        return Err(io::Error::last_os_error().into());
    }
    Ok(())
}

unsafe extern "system" fn window_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _: usize,
    _: usize,
) -> LRESULT {
    if message == WM_NCDESTROY {
        unsafe {
            KillTimer(hwnd, TIMER_ID);
            RemoveWindowSubclass(hwnd, Some(window_proc), TIMER_ID);
        }
    } else if let Some((app, desktop)) = APP
        .get()
        .and_then(|app| app.try_state::<Desktop>().map(|state| (app, state)))
    {
        match (message, wparam) {
            (WM_POWERBROADCAST, reason) if reason == PBT_APMSUSPEND as usize => {
                desktop.state.lock().unwrap().scheduler.suspend();
            }
            (WM_POWERBROADCAST, reason) if reason == PBT_APMRESUMEAUTOMATIC as usize => {
                let outcome = desktop.state.lock().unwrap().scheduler.resume(now());
                match outcome {
                    ResumeOutcome::Unchanged => {
                    }
                    ResumeOutcome::Cancelled => {
                        reminders::hide(app);
                        reminders::log(app, "task_missed reason=sleep");
                        if let Some(message) = publish(app).task.message {
                            reminders::notify(app, &message);
                        }
                    }
                    ResumeOutcome::Execute { force } => dispatch_shutdown(app, force),
                    ResumeOutcome::Delayed => {
                        reminders::hide(app);
                        reminders::log(app, "task_delayed reason=sleep");
                        publish(app);
                    }
                }
            }
            (WM_TIMER, TIMER_ID) => {
                let (due, reminder, force) = {
                    let mut state = desktop.state.lock().unwrap();
                    let current_time = now();
                    let due = state.scheduler.tick(current_time);
                    let reminder = state.scheduler.reminder(current_time).filter(|_| {
                        !state.scheduler.should_skip_busy(is_fullscreen_or_presenting)
                    });
                    (due, reminder, state.scheduler.is_forced())
                };
                if let Some(reminder) = reminder {
                    reminders::present(app, reminder, force);
                }
                if due {
                    dispatch_shutdown(app, force);
                }
                return 0;
            }
            _ => {
            }
        }
    }
    unsafe {
        DefSubclassProc(hwnd, message, wparam, lparam)
    }
}

fn is_fullscreen_or_presenting() -> bool {
    let mut state = 0;
    let result = unsafe {
        SHQueryUserNotificationState(&mut state)
    };
    result >= 0 && matches!(state, QUNS_BUSY | QUNS_PRESENTATION_MODE | QUNS_RUNNING_D3D_FULL_SCREEN)
}

fn dispatch_shutdown(app: &AppHandle, force: bool) {
    reminders::hide(app);
    let skipped = {
        let desktop = app.state::<Desktop>();
        let mut state = desktop.state.lock().unwrap();
        state.scheduler.skip_busy_shutdown(is_fullscreen_or_presenting)
    };
    if skipped {
        reminders::log(app, "task_skipped reason=fullscreen_or_presentation");
        publish(app);
        return;
    }

    reminders::log(app, &format!("task_executing force={force}"));
    publish(app);

    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(message) = execute_shutdown(force) {
            reminders::log(&app, &format!("task_execution_error error={message}"));
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                handle.state::<Desktop>()
                    .state
                    .lock()
                    .unwrap()
                    .scheduler
                    .execution_error(message);
                publish(&handle);
            });
        } else {
            reminders::log(&app, "task_execution_accepted");
        }
    });
}

#[cfg(all(feature = "real-shutdown", not(debug_assertions)))]
fn execute_shutdown(force: bool) -> Result<(), String> {
    let shutdown = shutdown_label(force);
    if tauri::is_dev() {
        return Err(format!("模拟{shutdown}已触发，电脑仍在运行。"));
    }
    use std::{
        ffi::OsString,
        os::windows::{ffi::OsStringExt, process::CommandExt},
        path::PathBuf,
        process::Command,
    };
    use windows_sys::Win32::System::SystemInformation::GetSystemDirectoryW;

    let mut directory = [0u16; 32768];
    let length = unsafe {
        GetSystemDirectoryW(directory.as_mut_ptr(), directory.len() as u32)
    } as usize;
    if length == 0 || length >= directory.len() {
        return Err("无法定位 Windows 系统目录，关机请求未提交。".into());
    }
    let executable = PathBuf::from(OsString::from_wide(&directory[..length])).join("shutdown.exe");
    let status = Command::new(executable)
        .args(shutdown_args(force))
        .creation_flags(0x08000000)
        .status()
        .map_err(|error| format!("无法启动 Windows 关机命令：{error}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!(
            "Windows 未接受{shutdown}请求（退出码 {}）。",
            status.code().unwrap_or(-1)
        ))
    }
}

#[cfg(not(all(feature = "real-shutdown", not(debug_assertions))))]
fn execute_shutdown(force: bool) -> Result<(), String> {
    Err(format!("模拟{}已触发，电脑仍在运行。", shutdown_label(force)))
}

#[cfg(any(test, all(feature = "real-shutdown", not(debug_assertions))))]
fn shutdown_args(force: bool) -> &'static [&'static str] {
    if force {
        &["/s", "/t", "0", "/f"]
    } else {
        &["/s", "/t", "0"]
    }
}

#[cfg(test)]
mod tests {
    use super::shutdown_args;

    #[test]
    fn only_forced_shutdown_includes_force_flag() {
        assert_eq!(shutdown_args(false), ["/s", "/t", "0"]);
        assert_eq!(shutdown_args(true), ["/s", "/t", "0", "/f"]);
    }
}
