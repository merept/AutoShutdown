use std::{cell::Cell, ptr::null_mut, sync::OnceLock};
use tauri::{Emitter, WebviewWindow};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM},
    Graphics::Gdi::ValidateRect,
    UI::{
        HiDpi::GetDpiForWindow,
        Input::KeyboardAndMouse::{TrackMouseEvent, TME_LEAVE, TME_NONCLIENT, TRACKMOUSEEVENT},
        Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::{
            CreateWindowExW, DestroyWindow, GetClientRect, GetDlgItem, GetParent, IsWindow,
            IsZoomed, LoadCursorW, PostMessageW, SetCursor, SetWindowPos, HTMAXBUTTON, HWND_TOP,
            IDC_ARROW, SC_MAXIMIZE, SC_RESTORE, SWP_NOACTIVATE, WM_ERASEBKGND, WM_NCDESTROY, WM_NCHITTEST,
            WM_NCLBUTTONDOWN, WM_NCLBUTTONUP, WM_NCMOUSELEAVE, WM_NCMOUSEMOVE, WM_PAINT,
            WM_SETCURSOR, WM_SYSCOMMAND, WS_CHILD, WS_VISIBLE,
        },
    },
};

const OVERLAY_ID: i32 = 0x7100;
const HOVER_EVENT: &str = "app:snap-button-hover";

struct Overlay {
    window: WebviewWindow,
    hovering: Cell<bool>,
}

pub fn update(window: &WebviewWindow) -> tauri::Result<()> {
    static WINDOWS_11: OnceLock<bool> = OnceLock::new();
    if !*WINDOWS_11.get_or_init(|| {
        winreg::RegKey::predef(winreg::enums::HKEY_LOCAL_MACHINE)
            .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
            .and_then(|key| key.get_value::<String, _>("CurrentBuildNumber"))
            .ok()
            .and_then(|build| build.parse::<u32>().ok())
            .is_some_and(|build| build >= 22_000)
    }) {
        return Ok(());
    }

    let parent = window.hwnd()?.0 as usize;
    let window = window.clone();
    window.clone().run_on_main_thread(move || unsafe {
        let parent = parent as HWND;
        let mut bounds = RECT::default();
        if IsWindow(parent) == 0 || GetClientRect(parent, &mut bounds) == 0 {
            return;
        }

        // Anchor the native flyout lower while keeping the center of the 46-DIP button in its hit area.
        let dpi = GetDpiForWindow(parent) as i32;
        let button = (46 * dpi + 48) / 96;
        let top = (19 * dpi + 48) / 96;
        let left = bounds.right - 2 * button;
        let mut child = GetDlgItem(parent, OVERLAY_ID);
        if child.is_null() {
            child = CreateWindowExW(
                0,
                windows_sys::w!("STATIC"),
                std::ptr::null(),
                WS_CHILD | WS_VISIBLE,
                left, top, button, button - top,
                parent, OVERLAY_ID as _, null_mut(), std::ptr::null(),
            );
            if child.is_null() {
                return;
            }

            let state = Box::into_raw(Box::new(Overlay {
                window,
                hovering: Cell::new(false),
            }));
            if SetWindowSubclass(child, Some(hit_test), 1, state as usize) == 0 {
                drop(Box::from_raw(state));
                DestroyWindow(child);
                return;
            }
        }
        SetWindowPos(child, HWND_TOP, left, top, button, button - top, SWP_NOACTIVATE);
    })
}

unsafe extern "system" fn hit_test(
    hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM, id: usize, state: usize,
) -> LRESULT {
    let overlay = state as *mut Overlay;
    unsafe {
        match message {
            WM_NCHITTEST => return HTMAXBUTTON as LRESULT,
            WM_NCMOUSEMOVE => {
                if !(*overlay).hovering.replace(true) {
                    let _ = (*overlay).window.emit(HOVER_EVENT, true);
                    let mut track = TRACKMOUSEEVENT {
                        cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
                        dwFlags: TME_LEAVE | TME_NONCLIENT,
                        hwndTrack: hwnd,
                        dwHoverTime: 0,
                    };
                    TrackMouseEvent(&mut track);
                }
            }
            WM_NCMOUSELEAVE => {
                (*overlay).hovering.set(false);
                let _ = (*overlay).window.emit(HOVER_EVENT, false);
            }
            WM_NCLBUTTONDOWN => return 0,
            WM_NCLBUTTONUP if wparam == HTMAXBUTTON as usize => {
                let parent = GetParent(hwnd);
                let command = if IsZoomed(parent) == 0 { SC_MAXIMIZE } else { SC_RESTORE };
                PostMessageW(parent, WM_SYSCOMMAND, command as WPARAM, 0);
                return 0;
            }
            WM_SETCURSOR => {
                SetCursor(LoadCursorW(null_mut(), IDC_ARROW));
                return 1;
            }
            WM_PAINT => {
                ValidateRect(hwnd, std::ptr::null());
                return 0;
            }
            WM_ERASEBKGND => return 1,
            WM_NCDESTROY => {
                RemoveWindowSubclass(hwnd, Some(hit_test), id);
                drop(Box::from_raw(overlay));
            }
            _ => {
            }
        }
        DefSubclassProc(hwnd, message, wparam, lparam)
    }
}
