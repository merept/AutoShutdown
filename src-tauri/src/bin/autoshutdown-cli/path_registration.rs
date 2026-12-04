use std::{io, path::Path};
use windows_sys::{core::w, Win32::UI::WindowsAndMessaging::{
    SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE,
}};
use winreg::{
    enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_SET_VALUE, REG_EXPAND_SZ, REG_SZ},
    types::{FromRegValue, ToRegValue},
    RegKey,
};

const MANAGED_ENTRY: &str = "ManagedCliPath";

pub fn apply(args: &[String]) -> io::Result<()> {
    let [operation, scope] = args else {
        return Err(io::Error::other("无效的 PATH 安装参数"));
    };
    let (root, environment) = match scope.as_str() {
        "user" => (RegKey::predef(HKEY_CURRENT_USER), "Environment"),
        "machine" => (RegKey::predef(HKEY_LOCAL_MACHINE), r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
        _ => return Err(io::Error::other("无效的 PATH 安装范围")),
    };
    let executable = std::env::current_exe()?;
    let install_dir = executable.parent().and_then(Path::to_str).ok_or_else(|| io::Error::other("无法读取安装目录"))?;
    if install_dir.contains([';', '"']) {
        return Err(io::Error::other("安装目录包含 PATH 不支持的字符"));
    }
    let marker_key = if executable.with_file_name("AutoShutdown-preview.exe").is_file() {
        r"Software\MerePT\AutoShutdown\InstallerPreview"
    } else {
        r"Software\MerePT\AutoShutdown\Installer"
    };

    let changed = match operation.as_str() {
        "add" => {
            let (environment, _) = root.create_subkey_with_flags(environment, KEY_READ | KEY_SET_VALUE)?;
            let (marker, _) = root.create_subkey_with_flags(marker_key, KEY_READ | KEY_SET_VALUE)?;
            install(&environment, &marker, install_dir)?
        }
        "remove" => {
            let marker = match root.open_subkey_with_flags(marker_key, KEY_READ | KEY_SET_VALUE) {
                Ok(marker) => marker,
                Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
                Err(error) => return Err(error),
            };
            let environment = root.open_subkey_with_flags(environment, KEY_READ | KEY_SET_VALUE)?;
            uninstall(&environment, &marker, install_dir)?
        }
        _ => return Err(io::Error::other("无效的 PATH 安装操作")),
    };
    if changed {
        unsafe {
            SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, 0, w!("Environment") as isize,
                SMTO_ABORTIFHUNG, 500, std::ptr::null_mut());
        }
    }
    Ok(())
}

fn optional<T>(value: io::Result<T>) -> io::Result<Option<T>> {
    match value {
        Ok(value) => Ok(Some(value)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn comparable(path: &str) -> &str {
    path.trim().trim_matches('"').trim_end_matches(['\\', '/'])
}

fn same_path(left: &str, right: &str) -> bool {
    // Windows path matching is case-insensitive, including non-ASCII characters.
    comparable(left).to_lowercase() == comparable(right).to_lowercase()
}

fn without_entry(path: &str, entry: &str) -> String {
    let mut entries: Vec<_> = path.split(';').collect();
    if let Some(index) = entries.iter().rposition(|candidate| same_path(candidate, entry)) {
        entries.remove(index);
    }
    entries.join(";")
}

fn plan_install(original: &str, previous: Option<&str>, directory: &str) -> (String, Option<String>) {
    let same_scope_entry = previous.is_some_and(|entry| same_path(entry, directory));
    let mut path = previous.filter(|_| !same_scope_entry)
        .map_or_else(|| original.to_owned(), |entry| without_entry(original, entry));
    let existed = path.split(';').any(|entry| same_path(entry, directory));
    if !existed {
        if !path.is_empty() {
            path.push(';');
        }
        path.push_str(directory);
    }
    let managed = (!existed || same_scope_entry).then(|| directory.to_owned());
    (path, managed)
}

fn set_managed_entry(marker: &RegKey, entry: Option<&str>) -> io::Result<()> {
    match entry {
        Some(entry) => marker.set_value(MANAGED_ENTRY, &entry),
        None => optional(marker.delete_value(MANAGED_ENTRY)).map(|_| ()),
    }
}

fn install(environment: &RegKey, marker: &RegKey, directory: &str) -> io::Result<bool> {
    let previous = optional(marker.get_value::<String, _>(MANAGED_ENTRY))?;
    let value = optional(environment.get_raw_value("Path"))?;
    let original = value.as_ref().map(String::from_reg_value).transpose()?.unwrap_or_default();
    let (path, managed) = plan_install(&original, previous.as_deref(), directory);
    if path.encode_utf16().count() >= 32_767 {
        return Err(io::Error::other("PATH 已达到 Windows 环境变量长度上限"));
    }
    let mut next = path.to_reg_value();
    next.vtype = value.map_or(REG_EXPAND_SZ, |value| value.vtype);
    if !matches!(next.vtype, REG_SZ | REG_EXPAND_SZ) {
        return Err(io::Error::other("PATH 注册表值的类型无效"));
    }
    let changed = path != original;
    if managed != previous {
        set_managed_entry(marker, managed.as_deref())?;
    }
    if changed {
        if let Err(error) = environment.set_raw_value("Path", &next) {
            if managed != previous {
                let _ = set_managed_entry(marker, previous.as_deref());
            }
            return Err(error);
        }
    }
    Ok(changed)
}

fn uninstall(environment: &RegKey, marker: &RegKey, directory: &str) -> io::Result<bool> {
    let Some(entry) = optional(marker.get_value::<String, _>(MANAGED_ENTRY))? else {
        return Ok(false);
    };
    if !same_path(&entry, directory) {
        return Ok(false);
    }
    let mut changed = false;
    if let Some(mut value) = optional(environment.get_raw_value("Path"))? {
        let original = String::from_reg_value(&value)?;
        let path = without_entry(&original, &entry);
        if path != original {
            if path.is_empty() {
                environment.delete_value("Path")?;
            } else {
                value.bytes = path.to_reg_value().bytes;
                environment.set_raw_value("Path", &value)?;
            }
            changed = true;
        }
    }
    marker.delete_value(MANAGED_ENTRY)?;
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeated_install_and_uninstall_preserve_other_entries() {
        let original = r"%SystemRoot%;C:\Other;C:\Other\Tools";
        let dir = r"C:\Apps\AutoShutdown";
        let (path, marker) = plan_install(original, None, dir);
        assert_eq!(path, format!("{original};{dir}"));
        assert_eq!(marker.as_deref(), Some(dir));
        assert_eq!(plan_install(&path, marker.as_deref(), dir), (path.clone(), marker));
        assert_eq!(without_entry(&path, dir), original);
    }

    #[test]
    fn a_path_already_supplied_by_the_user_is_not_claimed() {
        let original = r"%SystemRoot%;C:\Apps\AutoShutdown;C:\Other";
        let (path, marker) = plan_install(original, None, r"c:\apps\autoshutdown\");
        assert_eq!(path, original);
        assert_eq!(marker, None);
    }

    #[test]
    fn changing_install_location_replaces_only_the_owned_entry() {
        let original = r"%SystemRoot%;C:\Apps\AutoShutdown;C:\Other";
        let (path, marker) = plan_install(original, Some(r"C:\Apps\AutoShutdown"), r"E:\Apps\AutoShutdown");
        assert_eq!(path, r"%SystemRoot%;C:\Other;E:\Apps\AutoShutdown");
        assert_eq!(marker.as_deref(), Some(r"E:\Apps\AutoShutdown"));
    }
}
