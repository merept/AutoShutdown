use std::{io, sync::OnceLock};
use tauri::{AppHandle, Manager, WebviewWindow};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WPARAM},
    UI::{
        Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::{
            KillTimer, SetTimer, PBT_APMRESUMEAUTOMATIC, PBT_APMSUSPEND, WM_NCDESTROY,
            WM_POWERBROADCAST, WM_TIMER,
        },
    },
};

use crate::{now, publish, reminders, scheduler::shutdown_label, Desktop};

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
                let missed = desktop.state.lock().unwrap().scheduler.resume(now());
                if missed {
                    reminders::hide(app);
                    reminders::log(app, "task_missed reason=sleep");
                    if let Some(message) = publish(app).task.message {
                        reminders::notify(app, &message);
                    }
                }
            }
            (WM_TIMER, TIMER_ID) => {
                let (due, reminder, force) = {
                    let mut state = desktop.state.lock().unwrap();
                    let current_time = now();
                    (
                        state.scheduler.tick(current_time),
                        state.scheduler.reminder(current_time),
                        state.scheduler.is_forced(),
                    )
                };
                if let Some(reminder) = reminder {
                    reminders::present(app, reminder, force);
                }
                if due {
                    reminders::hide(app);
                    reminders::log(app, &format!("task_executing force={force}"));
                    publish(app);

                    std::thread::spawn(move || {
                        if let Err(message) = execute_shutdown(force) {
                            reminders::log(app, &format!("task_execution_error error={message}"));
                            let _ = app.run_on_main_thread(move || {
                                app.state::<Desktop>()
                                    .state
                                    .lock()
                                    .unwrap()
                                    .scheduler
                                    .execution_error(message);
                                publish(app);
                            });
                        } else {
                            reminders::log(app, "task_execution_accepted");
                        }
                    });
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
