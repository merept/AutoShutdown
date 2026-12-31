use std::{
    io, mem::size_of, os::windows::{ffi::OsStrExt, io::{FromRawHandle, OwnedHandle}}, path::Path,
    ptr::{null, null_mut}, sync::mpsc, thread, time::{Duration, Instant},
};
use serde::{de::DeserializeOwned, Serialize};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::windows::named_pipe::{ClientOptions, NamedPipeServer, ServerOptions},
    runtime::Builder,
    time::{sleep, timeout},
};
use windows_sys::Win32::{
    Foundation::{LocalFree, ERROR_PIPE_BUSY},
    Security::{
        Authorization::{ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW},
        GetTokenInformation, TokenLogonSid, PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES, TOKEN_GROUPS, TOKEN_QUERY,
    },
    Storage::FileSystem::{SECURITY_IDENTIFICATION, SECURITY_SQOS_PRESENT},
    System::Threading::{CREATE_NO_WINDOW, CreateProcessW, GetCurrentProcess, OpenProcessToken, PROCESS_INFORMATION, STARTUPINFOW},
};
use super::{inactive_reply, Reply, Request};

const FRAME_LIMIT: usize = 16_384;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);
const START_TIMEOUT: Duration = Duration::from_secs(8);

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain([0]).collect()
}

fn start_background_desktop(desktop: &Path) -> io::Result<()> {
    let executable = desktop.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
    let mut command = wide("AutoShutdown --tray");
    let startup = STARTUPINFOW { cb: size_of::<STARTUPINFOW>() as u32, ..Default::default() };
    let mut process = PROCESS_INFORMATION::default();
    // The tray process outlives the CLI and must not inherit the caller's pipe handles.
    let started = unsafe {
        CreateProcessW(executable.as_ptr(), command.as_mut_ptr(), null(), null(), 0,
            CREATE_NO_WINDOW, null(), null(), &startup, &mut process)
    };
    if started == 0 {
        return Err(io::Error::last_os_error());
    }
    unsafe {
        let _process = OwnedHandle::from_raw_handle(process.hProcess);
        let _thread = OwnedHandle::from_raw_handle(process.hThread);
    }
    Ok(())
}

fn logon_sid() -> io::Result<String> {
    let mut token = null_mut();
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let _token = unsafe { std::os::windows::io::OwnedHandle::from_raw_handle(token) };
    let mut length = 0u32;
    unsafe { GetTokenInformation(token, TokenLogonSid, null_mut(), 0, &mut length) };
    if length == 0 {
        return Err(io::Error::last_os_error());
    }
    let mut buffer = vec![0usize; (length as usize).div_ceil(size_of::<usize>())];
    if unsafe { GetTokenInformation(token, TokenLogonSid, buffer.as_mut_ptr().cast(), length, &mut length) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let groups = unsafe { &*buffer.as_ptr().cast::<TOKEN_GROUPS>() };
    if groups.GroupCount != 1 {
        return Err(io::Error::other("当前进程没有唯一的登录会话 SID"));
    }
    let mut sid = null_mut();
    if unsafe { ConvertSidToStringSidW(groups.Groups[0].Sid, &mut sid) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let result = unsafe {
        let length = (0..).take_while(|index| *sid.add(*index) != 0).count();
        let value = String::from_utf16_lossy(std::slice::from_raw_parts(sid, length));
        LocalFree(sid.cast());
        value
    };
    Ok(result)
}

pub fn endpoint(executable: &Path) -> io::Result<String> {
    let stem = executable.file_stem().unwrap_or_default().to_string_lossy();
    let channel = if stem.eq_ignore_ascii_case("AutoShutdown-preview") {
        "preview"
    } else if stem.eq_ignore_ascii_case("auto-shutdown") {
        "dev"
    } else {
        "stable"
    };
    Ok(format!(r"\\.\pipe\AutoShutdown-{channel}-v1-{}", logon_sid()?))
}

fn server(endpoint: &str, first: bool) -> io::Result<NamedPipeServer> {
    let sid = endpoint.split_once("-v1-").ok_or_else(|| io::Error::other("无效的管道地址"))?.1;
    let descriptor = wide(&format!("D:P(A;;GA;;;{sid})"));
    let mut security: PSECURITY_DESCRIPTOR = null_mut();
    if unsafe { ConvertStringSecurityDescriptorToSecurityDescriptorW(descriptor.as_ptr(), 1, &mut security, null_mut()) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let mut attributes = SECURITY_ATTRIBUTES {
        nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: security,
        bInheritHandle: 0,
    };
    let result = unsafe {
        ServerOptions::new().first_pipe_instance(first).reject_remote_clients(true)
            .create_with_security_attributes_raw(endpoint, (&mut attributes as *mut SECURITY_ATTRIBUTES).cast())
    };
    unsafe { LocalFree(security.cast()) };
    result
}

async fn read_frame<R: AsyncReadExt + Unpin, T: DeserializeOwned>(stream: &mut R) -> io::Result<T> {
    let size = stream.read_u32_le().await? as usize;
    if size == 0 || size > FRAME_LIMIT {
        return Err(io::Error::other("无效的 CLI 消息长度"));
    }
    let mut buffer = vec![0; size];
    stream.read_exact(&mut buffer).await?;
    Ok(serde_json::from_slice(&buffer)?)
}

async fn write_frame<W: AsyncWriteExt + Unpin, T: Serialize>(stream: &mut W, message: &T) -> io::Result<()> {
    let bytes = serde_json::to_vec(message)?;
    if bytes.len() > FRAME_LIMIT {
        return Err(io::Error::other("CLI 消息过长"));
    }
    stream.write_u32_le(bytes.len() as u32).await?;
    stream.write_all(&bytes).await
}

pub fn serve(
    endpoint: String,
    handle: impl Fn(Request, Instant) -> tokio::sync::oneshot::Receiver<Reply> + Send + Sync + 'static,
) -> io::Result<()> {
    let (ready, result) = mpsc::sync_channel(1);
    thread::spawn(move || {
        let runtime = match Builder::new_current_thread().enable_all().build() {
            Ok(runtime) => runtime,
            Err(error) => {
                let _ = ready.send(Err(error));
                return;
            }
        };
        runtime.block_on(async move {
            let mut listener = match server(&endpoint, true) {
                Ok(listener) => listener,
                Err(error) => {
                    let _ = ready.send(Err(error));
                    return;
                }
            };
            let _ = ready.send(Ok(()));
            let handle = std::sync::Arc::new(handle);
            loop {
                if listener.connect().await.is_err() {
                    sleep(Duration::from_millis(50)).await;
                    continue;
                }
                let Ok(next) = server(&endpoint, false) else {
                    let _ = listener.disconnect();
                    continue;
                };
                let mut connected = std::mem::replace(&mut listener, next);
                let handle = handle.clone();
                tokio::spawn(async move {
                    let deadline = Instant::now() + REQUEST_TIMEOUT;
                    let _ = timeout(REQUEST_TIMEOUT, async {
                        let request = read_frame(&mut connected).await?;
                        let reply = handle(request, deadline).await.map_err(io::Error::other)?;
                        write_frame(&mut connected, &reply).await?;
                        connected.read_u8().await.map(|_| ())
                    }).await;
                });
            }
        });
    });
    result.recv().map_err(io::Error::other)?
}

pub fn call(endpoint: &str, desktop: &Path, request: Request) -> io::Result<Reply> {
    let runtime = Builder::new_current_thread().enable_all().build()?;
    runtime.block_on(async {
        let deadline = Instant::now() + START_TIMEOUT;
        let mut launched = false;
        let mut stream = loop {
            match ClientOptions::new().security_qos_flags(SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION).open(endpoint) {
                Ok(stream) => break stream,
                Err(error) if error.kind() == io::ErrorKind::NotFound => {
                    if !launched {
                        if let Some(reply) = inactive_reply(&request.operation) {
                            return Ok(reply);
                        }
                        start_background_desktop(desktop)?;
                        launched = true;
                    }
                    if Instant::now() >= deadline {
                        return Err(error);
                    }
                }
                Err(error) if error.raw_os_error() == Some(ERROR_PIPE_BUSY as i32) && Instant::now() < deadline => {
                }
                Err(error) => return Err(error),
            }
            sleep(Duration::from_millis(60)).await;
        };

        let remote = matches!(request.operation, super::Operation::Remote { .. });
        let response = timeout(REQUEST_TIMEOUT + Duration::from_secs(1), async {
            write_frame(&mut stream, &request).await?;
            let reply = read_frame(&mut stream).await?;
            let _ = stream.write_u8(1).await;
            Ok::<Reply, io::Error>(reply)
        }).await;
        Ok(match response {
            Ok(Ok(reply)) => reply,
            _ if remote => Reply::error("RESULT_UNKNOWN", "未收到桌面端的确认，请先用 remote status 核对远控设置。"),
            _ => Reply::error("RESULT_UNKNOWN", "未收到调度器的确认，请先用 status 核对任务状态。"),
        })
    })
}
