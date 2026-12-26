use std::{io, sync::OnceLock};
use tauri::{AppHandle, Manager};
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

use crate::{now, publish, reminders, scheduler::{PowerAction, ResumeOutcome}, Desktop};

static APP: OnceLock<AppHandle> = OnceLock::new();
const TIMER_ID: usize = 0x4155;

fn native_dialog(message: &str, kind: u32) -> i32 {
    use windows_sys::Win32::UI::WindowsAndMessaging::MessageBoxW;

    let title: Vec<_> = "AutoShutdown\0".encode_utf16().collect();
    let message: Vec<_> = message.encode_utf16().chain([0]).collect();
    unsafe { MessageBoxW(std::ptr::null_mut(), message.as_ptr(), title.as_ptr(), kind) }
}

pub fn read_clipboard_text() -> Result<Option<String>, String> {
    use windows_sys::Win32::System::{
        DataExchange::{CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard},
        Memory::{GlobalLock, GlobalSize, GlobalUnlock},
        Ole::CF_UNICODETEXT,
    };

    let format = u32::from(CF_UNICODETEXT);
    if unsafe { OpenClipboard(std::ptr::null_mut()) } == 0 {
        return Err("无法打开系统剪贴板。".into());
    }

    let result = (|| {
        if unsafe { IsClipboardFormatAvailable(format) } == 0 {
            return Ok(None);
        }
        let handle = unsafe { GetClipboardData(format) };
        if handle.is_null() {
            return Err("无法读取剪贴板文本。".into());
        }
        let size = unsafe { GlobalSize(handle) } / std::mem::size_of::<u16>();
        let data = unsafe { GlobalLock(handle) }.cast::<u16>();
        if data.is_null() {
            return Err("无法读取剪贴板文本。".into());
        }

        // The clipboard owns the locked buffer until it is unlocked and closed.
        let buffer = unsafe { std::slice::from_raw_parts(data, size) };
        let length = buffer.iter().position(|&unit| unit == 0).unwrap_or(buffer.len());
        let text = String::from_utf16_lossy(&buffer[..length]);
        unsafe { GlobalUnlock(handle) };
        Ok(Some(text))
    })();

    unsafe { CloseClipboard() };
    result
}

pub fn show_startup_error(message: &str) {
    use windows_sys::Win32::UI::WindowsAndMessaging::MB_ICONERROR;
    native_dialog(message, MB_ICONERROR);
}

pub fn show_native_feedback(message: &str) {
    use windows_sys::Win32::UI::WindowsAndMessaging::MB_ICONINFORMATION;
    native_dialog(message, MB_ICONINFORMATION);
}

pub fn confirm_native(message: &str) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{IDYES, MB_DEFBUTTON2, MB_ICONWARNING, MB_YESNO};
    native_dialog(message, MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2) == IDYES
}

pub fn attach(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    use std::ptr::{null, null_mut};
    use windows_sys::{core::w, Win32::UI::WindowsAndMessaging::{CreateWindowExW, DestroyWindow}};

    let name = format!("AutoShutdown Scheduler {}", std::process::id());
    let name: Vec<_> = name.encode_utf16().chain([0]).collect();
    let hwnd = unsafe {
        CreateWindowExW(0, w!("Static"), name.as_ptr(), 0, 0, 0, 0, 0, null_mut(), null_mut(), null_mut(), null())
    };
    if hwnd.is_null() {
        return Err(io::Error::last_os_error().into());
    }
    let _ = APP.set(app.clone());
    // Keep the top-level window hidden while allowing it to receive power broadcasts.
    if unsafe { SetWindowSubclass(hwnd, Some(window_proc), TIMER_ID, 0) } == 0
        || unsafe { SetTimer(hwnd, TIMER_ID, 250, None) } == 0
    {
        let error = io::Error::last_os_error();
        unsafe { DestroyWindow(hwnd) };
        return Err(error.into());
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
                    ResumeOutcome::Execute { .. } => dispatch_power_action(app),
                    ResumeOutcome::Delayed => {
                        reminders::hide(app);
                        reminders::log(app, "task_delayed reason=sleep");
                        publish(app);
                    }
                }
            }
            (WM_TIMER, TIMER_ID) => {
                let (due, reminder, power) = {
                    let mut state = desktop.state.lock().unwrap();
                    let current_time = now();
                    let due = state.scheduler.tick(current_time);
                    let reminder = state.scheduler.reminder(current_time).filter(|_| {
                        !state.scheduler.should_skip_busy(is_fullscreen_or_presenting)
                    });
                    (due, reminder, state.scheduler.power_action())
                };
                if let Some(reminder) = reminder {
                    reminders::present(app, reminder, power);
                }
                if due {
                    dispatch_power_action(app);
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

fn dispatch_power_action(app: &AppHandle) {
    reminders::hide(app);
    let (skipped, (action, force)) = {
        let desktop = app.state::<Desktop>();
        let mut state = desktop.state.lock().unwrap();
        let power = state.scheduler.power_action();
        (state.scheduler.skip_busy_shutdown(is_fullscreen_or_presenting), power)
    };
    if skipped {
        reminders::log(app, "task_skipped reason=fullscreen_or_presentation");
        if let Some(message) = publish(app).task.message {
            if app.get_webview_window("main").is_none() {
                reminders::notify(app, &message);
            }
        }
        return;
    }

    reminders::log(app, &format!("task_executing action={action:?} force={force}"));
    publish(app);

    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(message) = execute_power_action(action, force) {
            reminders::log(&app, &format!("task_execution_error error={message}"));
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                handle.state::<Desktop>()
                    .state
                    .lock()
                    .unwrap()
                    .scheduler
                    .execution_error(message.clone());
                publish(&handle);
                if handle.get_webview_window("main").is_none() {
                    reminders::notify(&handle, &message);
                }
            });
        } else {
            reminders::log(&app, "task_execution_accepted");
            if action.suspends() {
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || {
                    handle.state::<Desktop>().state.lock().unwrap().scheduler.execution_complete();
                    publish(&handle);
                });
            }
        }
    });
}

#[cfg(all(feature = "real-shutdown", not(debug_assertions)))]
fn execute_power_action(action: PowerAction, force: bool) -> Result<(), String> {
    let shutdown = action.label(force);
    if tauri::is_dev() {
        return Err(format!("模拟{shutdown}已触发，电脑仍在运行。"));
    }
    if action.suspends() {
        if !power_capabilities().supports(action) {
            return Err(format!("当前设备无法{shutdown}。"));
        }
        return suspend(action == PowerAction::Hibernate)
            .map_err(|error| format!("Windows 未接受{shutdown}请求：{error}"));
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
        return Err(format!("无法定位 Windows 系统目录，{shutdown}请求未提交。"));
    }
    let executable = PathBuf::from(OsString::from_wide(&directory[..length])).join("shutdown.exe");
    let status = Command::new(executable)
        .args(shutdown_args(action, force))
        .creation_flags(0x08000000)
        .status()
        .map_err(|error| format!("无法启动 Windows {shutdown}命令：{error}"))?;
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
fn execute_power_action(action: PowerAction, force: bool) -> Result<(), String> {
    Err(format!("模拟{}已触发，电脑仍在运行。", action.label(force)))
}

#[cfg(any(test, all(feature = "real-shutdown", not(debug_assertions))))]
fn shutdown_args(action: PowerAction, force: bool) -> &'static [&'static str] {
    match (action, force) {
        (PowerAction::Shutdown, false) => &["/s", "/t", "0"],
        (PowerAction::Shutdown, true) => &["/s", "/t", "0", "/f"],
        (PowerAction::Restart, false) => &["/r", "/t", "0"],
        (PowerAction::Restart, true) => &["/r", "/t", "0", "/f"],
        _ => unreachable!("suspend actions use SetSuspendState"),
    }
}

#[derive(Clone, Copy, serde::Serialize)]
pub struct PowerCapabilities {
    sleep: bool,
    hibernate: bool,
}

impl PowerCapabilities {
    pub fn supports(self, action: PowerAction) -> bool {
        match action {
            PowerAction::Sleep => self.sleep,
            PowerAction::Hibernate => self.hibernate,
            _ => true,
        }
    }
}

pub fn power_capabilities() -> PowerCapabilities {
    use windows_sys::Win32::System::{
        Power::{GetPwrCapabilities, SYSTEM_POWER_CAPABILITIES},
        SystemServices::HIBERFILE_TYPE_REDUCED,
    };

    let mut capabilities = SYSTEM_POWER_CAPABILITIES::default();
    let available = unsafe { GetPwrCapabilities(&mut capabilities) };
    PowerCapabilities {
        sleep: available && (capabilities.SystemS1 || capabilities.SystemS2 || capabilities.SystemS3 || capabilities.AoAc),
        hibernate: available && capabilities.SystemS4 && capabilities.HiberFilePresent
            && u32::from(capabilities.HiberFileType) != HIBERFILE_TYPE_REDUCED,
    }
}

#[cfg(all(feature = "real-shutdown", not(debug_assertions)))]
fn suspend(hibernate: bool) -> io::Result<()> {
    use std::{mem::size_of, ptr::{null, null_mut}};
    use windows_sys::Win32::{
        Foundation::{CloseHandle, GetLastError, LUID},
        Security::{AdjustTokenPrivileges, LookupPrivilegeValueW, LUID_AND_ATTRIBUTES, SE_PRIVILEGE_ENABLED,
            SE_SHUTDOWN_NAME, TOKEN_ADJUST_PRIVILEGES, TOKEN_PRIVILEGES, TOKEN_QUERY},
        System::{Power::SetSuspendState, Threading::{GetCurrentProcess, OpenProcessToken}},
    };

    let mut luid = LUID::default();
    if unsafe { LookupPrivilegeValueW(null(), SE_SHUTDOWN_NAME, &mut luid) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let mut token = null_mut();
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, &mut token) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let requested = TOKEN_PRIVILEGES {
        PrivilegeCount: 1,
        Privileges: [LUID_AND_ATTRIBUTES { Luid: luid, Attributes: SE_PRIVILEGE_ENABLED }],
    };
    let mut previous = TOKEN_PRIVILEGES::default();
    let mut length = 0;
    let result = unsafe {
        let adjusted = AdjustTokenPrivileges(token, 0, &requested, size_of::<TOKEN_PRIVILEGES>() as u32, &mut previous, &mut length);
        let error = GetLastError();
        let result = if adjusted == 0 || error != 0 {
            Err(io::Error::from_raw_os_error(error as i32))
        } else {
            let result = if SetSuspendState(hibernate, false, false) {
                Ok(())
            } else {
                Err(io::Error::last_os_error())
            };
            AdjustTokenPrivileges(token, 0, &previous, 0, null_mut(), null_mut());
            result
        };
        CloseHandle(token);
        result
    };
    result
}

#[cfg(test)]
mod tests {
    use super::{shutdown_args, PowerAction};

    #[test]
    fn restart_uses_restart_flag_and_only_forced_restart_adds_force() {
        assert_eq!(shutdown_args(PowerAction::Restart, false), ["/r", "/t", "0"]);
        assert_eq!(shutdown_args(PowerAction::Restart, true), ["/r", "/t", "0", "/f"]);
    }

    #[test]
    fn only_forced_shutdown_includes_force_flag() {
        assert_eq!(shutdown_args(PowerAction::Shutdown, false), ["/s", "/t", "0"]);
        assert_eq!(shutdown_args(PowerAction::Shutdown, true), ["/s", "/t", "0", "/f"]);
    }
}

pub fn set_acrylic_frame(hwnd: HWND, acrylic: bool) {
    use windows_sys::Win32::Graphics::Dwm::DwmExtendFrameIntoClientArea;
    use windows_sys::Win32::UI::Controls::MARGINS;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DefWindowProcW, GetForegroundWindow, WM_NCACTIVATE,
    };

    const SUBCLASS_ID: usize = 1;

    // Keep DWM's frame active for acrylic while Win32 still handles actual input focus.
    unsafe {
        if acrylic {
            if SetWindowSubclass(hwnd, Some(acrylic_frame_proc), SUBCLASS_ID, 0) == 0 {
                eprintln!("无法保持亚克力窗口边框状态");
                return;
            }
        } else if RemoveWindowSubclass(hwnd, Some(acrylic_frame_proc), SUBCLASS_ID) == 0 {
            return;
        }

        let margins = MARGINS {
            cxLeftWidth: 0,
            cxRightWidth: 0,
            cyTopHeight: 0,
            // Enable the DWM backdrop without extending its caption over the web title bar.
            cyBottomHeight: i32::from(acrylic),
        };
        if DwmExtendFrameIntoClientArea(hwnd, &margins) < 0 {
            eprintln!("无法更新亚克力窗口边框范围");
        }

        DefWindowProcW(
            hwnd,
            WM_NCACTIVATE,
            usize::from(acrylic || GetForegroundWindow() == hwnd),
            -1,
        );
    }
}

unsafe extern "system" fn acrylic_frame_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    subclass_id: usize,
    _: usize,
) -> LRESULT {
    use windows_sys::Win32::UI::WindowsAndMessaging::{DefWindowProcW, WM_NCACTIVATE, WM_NCDESTROY};

    unsafe {
        if message == WM_NCDESTROY {
            RemoveWindowSubclass(hwnd, Some(acrylic_frame_proc), subclass_id);
        }
        if message == WM_NCACTIVATE {
            let result = DefSubclassProc(hwnd, message, wparam, -1);
            if wparam == 0 {
                DefWindowProcW(hwnd, message, 1, -1);
            }
            return result;
        }
        DefSubclassProc(hwnd, message, wparam, lparam)
    }
}
