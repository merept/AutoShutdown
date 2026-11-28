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

use crate::{now, publish, Desktop};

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
                    publish(app);
                }
            }
            (WM_TIMER, TIMER_ID) => {
                let due = desktop.state.lock().unwrap().scheduler.tick(now());
                if due {
                    publish(app);

                    std::thread::spawn(move || {
                        if let Err(message) = execute_shutdown() {
                            let _ = app.run_on_main_thread(move || {
                                app.state::<Desktop>()
                                    .state
                                    .lock()
                                    .unwrap()
                                    .scheduler
                                    .execution_error(message);
                                publish(app);
                            });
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
fn execute_shutdown() -> Result<(), String> {
    if tauri::is_dev() {
        return Err("模拟关机已触发，电脑仍在运行。".into());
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
        .args(["/s", "/f", "/t", "0"])
        .creation_flags(0x08000000)
        .status()
        .map_err(|error| format!("无法启动 Windows 关机命令：{error}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!(
            "Windows 未接受关机请求（退出码 {}）。",
            status.code().unwrap_or(-1)
        ))
    }
}

#[cfg(not(all(feature = "real-shutdown", not(debug_assertions))))]
fn execute_shutdown() -> Result<(), String> {
    Err("模拟关机已触发，电脑仍在运行。".into())
}
