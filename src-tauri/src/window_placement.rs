use serde::{Deserialize, Serialize};
use std::{
    fs,
    mem::size_of,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};
use windows_sys::Win32::{
    Graphics::Gdi::{EnumDisplayDevicesW, DISPLAY_DEVICEW, DISPLAY_DEVICE_ACTIVE},
    UI::WindowsAndMessaging::{IsZoomed, EDD_GET_DEVICE_INTERFACE_NAME},
};

const SAVE_DELAY: Duration = Duration::from_millis(400);

#[derive(Deserialize, PartialEq, Serialize)]
struct Placement {
    monitor_id: Option<String>,
    size: [f64; 2],
    offset: [f64; 2],
}

#[derive(Default)]
struct PendingSave {
    placement: Option<Placement>,
    last_saved: Option<Placement>,
    changed: Option<Instant>,
    timer: Option<tauri::async_runtime::JoinHandle<()>>,
}

pub struct WindowPlacement {
    path: PathBuf,
    pending: Arc<Mutex<PendingSave>>,
}

impl WindowPlacement {
    pub fn new(preferences_path: &Path) -> Self {
        Self {
            path: preferences_path.with_file_name("window-state.json"),
            pending: Arc::default(),
        }
    }

    pub fn restore(&self, window: &WebviewWindow, min_size: [f64; 2]) -> tauri::Result<()> {
        let Ok(data) = fs::read(&self.path) else {
            return Ok(());
        };
        let Ok(placement) = serde_json::from_slice::<Placement>(&data) else {
            return Ok(());
        };
        if placement
            .size
            .iter()
            .any(|size| !size.is_finite() || *size <= 0.0)
            || placement.offset.iter().any(|offset| !offset.is_finite())
        {
            return Ok(());
        }

        let monitors = window.available_monitors()?;
        let mut matching = monitors.iter().filter(|monitor| {
            placement
                .monitor_id
                .as_ref()
                .is_some_and(|id| monitor_device_id(monitor.name()).as_ref() == Some(id))
        });
        let matched = matching.next().filter(|_| matching.next().is_none());
        let primary = window.primary_monitor()?;
        let Some(monitor) = matched.or(primary.as_ref()) else {
            return Ok(());
        };

        let area = monitor.work_area();
        let scale = monitor.scale_factor();
        if area.size.width == 0 || area.size.height == 0 || !scale.is_finite() || scale <= 0.0 {
            return Ok(());
        }

        let inner = window.inner_size()?;
        let outer = window.outer_size()?;
        let frame_scale = scale / window.scale_factor()?;
        let frame_width =
            (f64::from(outer.width.saturating_sub(inner.width)) * frame_scale).round() as u32;
        let frame_height =
            (f64::from(outer.height.saturating_sub(inner.height)) * frame_scale).round() as u32;
        let offset = matched.map(|_| placement.offset);
        let (x, width) = place_axis(
            area.position.x,
            area.size.width,
            scale,
            placement.size[0],
            offset.map(|value| value[0]),
            min_size[0],
            frame_width,
        );
        let (y, height) = place_axis(
            area.position.y,
            area.size.height,
            scale,
            placement.size[1],
            offset.map(|value| value[1]),
            min_size[1],
            frame_height,
        );

        let position = PhysicalPosition::new(x, y);
        window.set_position(position)?;
        window.set_size(PhysicalSize::new(width, height))?;
        window.set_position(position)?;
        self.pending.lock().unwrap().last_saved = Some(placement);
        Ok(())
    }

    pub fn record(&self, window: &WebviewWindow) {
        let Some(placement) = capture(window) else {
            return;
        };
        let mut pending = self.pending.lock().unwrap();
        if pending.placement.as_ref() == Some(&placement) {
            return;
        }
        if let Some(timer) = pending.timer.take() {
            timer.abort();
        }
        if pending.last_saved.as_ref() == Some(&placement) {
            pending.placement = None;
            pending.changed = None;
            return;
        }

        let changed = Instant::now();
        pending.placement = Some(placement);
        pending.changed = Some(changed);
        let state = Arc::clone(&self.pending);
        let path = self.path.clone();
        pending.timer = Some(tauri::async_runtime::spawn(async move {
            tokio::time::sleep(SAVE_DELAY).await;
            let mut pending = state.lock().unwrap();
            if pending.changed == Some(changed) {
                save_pending(&path, &mut pending);
            }
        }));
    }

    pub fn flush(&self) {
        save_pending(&self.path, &mut self.pending.lock().unwrap());
    }
}

fn capture(window: &WebviewWindow) -> Option<Placement> {
    let hwnd = window.hwnd().ok()?;
    // Windows sends the move for a native maximize before Tauri updates
    // its maximized flag on WM_SIZE.
    let maximized = unsafe { IsZoomed(hwnd.0) } != 0;
    if !window.is_visible().ok()?
        || window.is_minimized().ok()?
        || maximized
        || window.is_fullscreen().ok()?
    {
        return None;
    }

    let monitor = window.current_monitor().ok()??;
    let scale = monitor.scale_factor();
    let size = window.inner_size().ok()?;
    if size.width == 0 || size.height == 0 || !scale.is_finite() || scale <= 0.0 {
        return None;
    }

    let origin = monitor.work_area().position;
    let position = window.outer_position().ok()?;
    Some(Placement {
        monitor_id: monitor_device_id(monitor.name()),
        size: [
            f64::from(size.width) / scale,
            f64::from(size.height) / scale,
        ],
        offset: [
            (f64::from(position.x) - f64::from(origin.x)) / scale,
            (f64::from(position.y) - f64::from(origin.y)) / scale,
        ],
    })
}

fn monitor_device_id(name: Option<&String>) -> Option<String> {
    // The Tauri monitor name is a Windows display source such as DISPLAY1.
    // Query the attached monitor's device interface so a reassigned source
    // number cannot make a different screen look like the saved one.
    let source: Vec<u16> = name?.encode_utf16().chain([0]).collect();
    let mut id = None;
    for index in 0.. {
        let mut device = DISPLAY_DEVICEW {
            cb: size_of::<DISPLAY_DEVICEW>() as u32,
            ..Default::default()
        };
        // The source is null-terminated and device is a writable DISPLAY_DEVICEW.
        if unsafe {
            EnumDisplayDevicesW(
                source.as_ptr(),
                index,
                &mut device,
                EDD_GET_DEVICE_INTERFACE_NAME,
            )
        } == 0
        {
            break;
        }
        if device.StateFlags & DISPLAY_DEVICE_ACTIVE == 0 {
            continue;
        }
        let length = device
            .DeviceID
            .iter()
            .position(|&unit| unit == 0)
            .unwrap_or(device.DeviceID.len());
        if length == 0 || id.is_some() {
            return None;
        }
        id = Some(String::from_utf16_lossy(&device.DeviceID[..length]).to_ascii_lowercase());
    }
    id
}

fn place_axis(
    origin: i32,
    extent: u32,
    scale: f64,
    logical_size: f64,
    logical_offset: Option<f64>,
    logical_min: f64,
    frame: u32,
) -> (i32, u32) {
    let min = (logical_min * scale).round() as u32;
    let max = extent.saturating_sub(frame).max(min).max(1);
    let size = ((logical_size * scale).round() as u32)
        .max(min)
        .clamp(1, max);
    let room = extent.saturating_sub(size.saturating_add(frame));
    let offset = logical_offset
        .map(|value| (value * scale).round() as u32)
        .unwrap_or(room / 2)
        .min(room);
    (origin.saturating_add(offset as i32), size)
}

fn save_pending(path: &Path, pending: &mut PendingSave) {
    let Some(placement) = pending.placement.as_ref() else {
        return;
    };
    let temp = path.with_extension("tmp");
    let result = (|| -> std::io::Result<()> {
        fs::create_dir_all(path.parent().expect("window state directory"))?;
        fs::write(&temp, serde_json::to_vec(placement)?)?;
        fs::rename(&temp, path)
    })();
    if let Err(error) = result {
        let _ = fs::remove_file(temp);
        eprintln!("无法保存窗口布局：{error}");
        return;
    }
    pending.last_saved = pending.placement.take();
    pending.changed = None;
}

#[cfg(test)]
mod tests {
    use super::place_axis;

    #[test]
    fn restores_logical_size_and_offset_on_a_left_monitor_at_150_percent() {
        assert_eq!(
            place_axis(-1920, 1920, 1.5, 800.0, Some(100.0), 640.0, 0),
            (-1770, 1200)
        );
    }

    #[test]
    fn clamps_restored_window_to_the_work_area() {
        assert_eq!(
            place_axis(48, 1200, 1.25, 1200.0, Some(500.0), 640.0, 10),
            (48, 1190)
        );
        assert_eq!(
            place_axis(-1080, 1040, 1.0, 720.0, Some(800.0), 640.0, 8),
            (-768, 720)
        );
    }

    #[test]
    fn centers_when_the_saved_monitor_is_missing() {
        assert_eq!(place_axis(0, 1440, 1.0, 800.0, None, 640.0, 0), (320, 800));
    }
}
