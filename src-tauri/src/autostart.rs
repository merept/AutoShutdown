use std::{ffi::{OsStr, OsString}, io::ErrorKind, path::Path};
use winreg::{enums::{HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE}, RegKey};

const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const ENTRY: &str = "AutoShutdown";

fn startup_command(exe: &Path, silent: bool) -> OsString {
    let mut command = OsString::from("\"");
    command.push(exe);
    command.push("\"");
    if silent {
        command.push(" --tray");
    }
    command
}

fn startup_mode(exe: &Path, entry: &OsStr) -> Option<(bool, bool)> {
    for silent in [false, true] {
        if entry.eq_ignore_ascii_case(&startup_command(exe, silent)) {
            return Some((silent, false));
        }
        let mut legacy = exe.as_os_str().to_owned();
        if silent {
            legacy.push(" --tray");
        }
        if entry.eq_ignore_ascii_case(&legacy) {
            return Some((silent, true));
        }
    }
    None
}

pub fn read() -> Result<Option<bool>, String> {
    let root = RegKey::predef(HKEY_CURRENT_USER);
    let entry = match root.open_subkey_with_flags(RUN_KEY, KEY_QUERY_VALUE)
        .and_then(|key| key.get_value::<OsString, _>(ENTRY))
    {
        Ok(entry) => entry,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("无法读取开机启动项：{error}")),
    };
    let exe = std::env::current_exe().map_err(|error| format!("无法定位程序路径：{error}"))?;
    let Some((silent, legacy)) = startup_mode(&exe, &entry) else {
        return Ok(None);
    };
    if legacy {
        if let Err(error) = write(Some(silent)) {
            eprintln!("迁移开机启动项失败：{error}");
        }
    }
    Ok(Some(silent))
}

pub fn write(silent: Option<bool>) -> Result<(), String> {
    let root = RegKey::predef(HKEY_CURRENT_USER);
    if let Some(silent) = silent {
        let exe = std::env::current_exe().map_err(|error| format!("无法定位程序路径：{error}"))?;
        let (key, _) = root.create_subkey(RUN_KEY).map_err(|error| format!("无法访问开机启动项：{error}"))?;
        key.set_value(ENTRY, &startup_command(&exe, silent))
            .map_err(|error| format!("无法设置开机启动：{error}"))
    } else {
        match root.open_subkey_with_flags(RUN_KEY, KEY_SET_VALUE).and_then(|key| key.delete_value(ENTRY)) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
            Err(error) => Err(format!("无法移除开机启动：{error}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_executable_before_appending_arguments() {
        let exe = Path::new(r"C:\Program Files\自动关机\AutoShutdown.exe");
        assert_eq!(startup_command(exe, false), r#""C:\Program Files\自动关机\AutoShutdown.exe""#);
        assert_eq!(startup_command(exe, true), r#""C:\Program Files\自动关机\AutoShutdown.exe" --tray"#);
    }

    #[test]
    fn recognizes_current_and_legacy_entries_for_this_installation() {
        let exe = Path::new(r"C:\Program Files\AutoShutdown\AutoShutdown.exe");
        assert_eq!(startup_mode(exe, &startup_command(exe, false)), Some((false, false)));
        assert_eq!(startup_mode(exe, &startup_command(exe, true)), Some((true, false)));
        assert_eq!(
            startup_mode(exe, OsStr::new(r"C:\Program Files\AutoShutdown\AutoShutdown.exe --tray")),
            Some((true, true))
        );
        assert_eq!(startup_mode(exe, OsStr::new(r"C:\old\AutoShutdown.exe --tray")), None);
    }
}
