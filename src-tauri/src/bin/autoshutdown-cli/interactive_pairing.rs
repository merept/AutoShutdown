use std::{
    io::{self, IsTerminal, Write},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

use auto_shutdown::cli::{execute, Operation, PairingAction, RemoteAction, Reply};
use serde_json::Value;
use windows_sys::Win32::{
    Foundation::HANDLE,
    System::Console::{
        GetConsoleScreenBufferInfo, GetStdHandle, SetConsoleCursorPosition, WriteConsoleOutputCharacterW,
        CONSOLE_SCREEN_BUFFER_INFO, COORD, STD_OUTPUT_HANDLE,
    },
};

struct Countdown {
    output: HANDLE,
    position: COORD,
    size: COORD,
    suffix: &'static str,
    seconds: u64,
}

fn reserve_console_rows(output: HANDLE, text: &str) -> Option<COORD> {
    let mut screen = CONSOLE_SCREEN_BUFFER_INFO::default();
    if unsafe { GetConsoleScreenBufferInfo(output, &mut screen) } == 0 {
        return None;
    }
    let width = usize::try_from(screen.dwSize.X).ok()?.max(1);
    // The localized prompts contain only ASCII and double-width characters.
    let reserved = text.split('\n').map(|line| {
        line.chars().map(|character| if character.is_ascii() { 1 } else { 2 }).sum::<usize>() / width + 1
    }).sum::<usize>();
    let reserved = i16::try_from(reserved).ok()?;
    if reserved >= screen.dwSize.Y {
        return None;
    }
    print!("{}", "\n".repeat(reserved as usize));
    let _ = io::stdout().flush();
    if unsafe { GetConsoleScreenBufferInfo(output, &mut screen) } == 0 {
        return None;
    }
    let start = COORD { X: 0, Y: screen.dwCursorPosition.Y.saturating_sub(reserved) };
    // Do the scrolling before capturing the countdown's position.
    (unsafe { SetConsoleCursorPosition(output, start) } != 0).then_some(screen.dwSize)
}

impl Countdown {
    fn show(prefix: &str, seconds: u64, suffix: &'static str, following: &str) -> Option<Self> {
        let output = unsafe { GetStdHandle(STD_OUTPUT_HANDLE) };
        let size = reserve_console_rows(output, &format!("{prefix}000{suffix}{following}"));
        print!("{prefix}");
        let _ = io::stdout().flush();
        let mut screen = CONSOLE_SCREEN_BUFFER_INFO::default();
        let captured = unsafe { GetConsoleScreenBufferInfo(output, &mut screen) } != 0;
        print!("{seconds}{suffix}{following}");
        let _ = io::stdout().flush();
        size.filter(|size| captured && screen.dwCursorPosition.X + 9 < size.X)
            .map(|size| Self { output, position: screen.dwCursorPosition, size, suffix, seconds })
    }

    fn update(&mut self, remaining: Duration) {
        let seconds = remaining.as_secs() + u64::from(remaining.subsec_nanos() != 0);
        if seconds == self.seconds {
            return;
        }
        let mut screen = CONSOLE_SCREEN_BUFFER_INFO::default();
        if unsafe { GetConsoleScreenBufferInfo(self.output, &mut screen) } == 0
            || screen.dwSize.X != self.size.X || screen.dwSize.Y != self.size.Y
        {
            return;
        }
        let digits = seconds.to_string();
        let padding = " ".repeat(3 - digits.len());
        let text = format!("{digits}{}{padding}", self.suffix).encode_utf16().collect::<Vec<_>>();
        let mut written = 0;
        // Updating the countdown in place leaves any partially typed answer intact.
        unsafe {
            WriteConsoleOutputCharacterW(self.output, text.as_ptr(), text.len() as u32, self.position, &mut written);
        }
        if written == text.len() as u32 {
            self.seconds = seconds;
        }
    }
}

fn call(request: PairingAction) -> Result<Reply, Reply> {
    let reply = execute(Operation::Remote { action: RemoteAction::Pairing { request } }, false);
    if reply.ok {
        Ok(reply)
    } else {
        Err(reply)
    }
}

fn missing_result() -> Reply {
    Reply::error("RESULT_UNKNOWN", "服务端未返回完整的配对会话结果。")
}

pub fn run() -> Reply {
    if !io::stdin().is_terminal() {
        return Reply::error("INVALID_ARGUMENT", "交互式配对需要在终端输入确认。");
    }
    match pair() {
        Ok(reply) | Err(reply) => reply,
    }
}

fn pair() -> Result<Reply, Reply> {
    let opened = call(PairingAction::SessionOpen)?;
    let data = opened.data.as_ref().ok_or_else(missing_result)?;
    let session_id = data["sessionId"].as_str().filter(|id| !id.is_empty()).ok_or_else(missing_result)?;
    let expires_in = data["expiresInSeconds"].as_u64().filter(|seconds| (1..=120).contains(seconds))
        .ok_or_else(missing_result)?;
    let deadline = Instant::now() + Duration::from_secs(expires_in);
    let pin = data["pin"].as_str().ok_or_else(missing_result)?;
    let link = data["link"].as_str().ok_or_else(missing_result)?;
    println!("配对 PIN：{pin}\n配对链接：{link}");
    let mut pin_countdown = Countdown::show(
        "有效期：", expires_in, " 秒", "\n\n请在要授权的浏览器中打开配对链接或输入 PIN，按 Ctrl+C 可退出。\n\n",
    );

    let request = loop {
        if let Some(countdown) = &mut pin_countdown {
            countdown.update(deadline.saturating_duration_since(Instant::now()));
        }
        let pending = call(PairingAction::SessionPending { session_id: session_id.into() })?;
        let requests = pending.data.as_ref().and_then(|data| data["requests"].as_array())
            .ok_or_else(missing_result)?;
        match requests.as_slice() {
            [request] => break request.clone(),
            [] => {}
            _ => return Err(missing_result()),
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(Reply::error("PAIR_SESSION_ENDED", "等待配对请求超时，请重新运行命令生成 PIN。"));
        }
        thread::sleep(remaining.min(Duration::from_secs(1)));
    };

    let id = request["id"].as_str().ok_or_else(missing_result)?;
    let browser = request["browser"].as_str().ok_or_else(missing_result)?;
    let remaining = request["remainingSeconds"].as_u64().filter(|seconds| (1..=60).contains(seconds))
        .ok_or_else(missing_result)?;
    let deadline = Instant::now() + Duration::from_secs(remaining);
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        let seconds = remaining.as_secs() + u64::from(remaining.subsec_nanos() != 0);
        let mut request_countdown = Countdown::show(
            &format!("浏览器 {browser} 请求控制本机，剩余 "), seconds, " 秒。",
            "\n\n输入 y 批准，n 拒绝，直接回车退出 [y/n]：",
        );
        let (send, receive) = mpsc::sync_channel(1);
        thread::spawn(move || {
            let mut answer = String::new();
            let _ = send.send(io::stdin().read_line(&mut answer).map(|_| answer));
        });
        let answer = loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if let Some(countdown) = &mut request_countdown {
                countdown.update(remaining);
            }
            if remaining.is_zero() {
                println!("\n");
                return Err(Reply::error("PAIR_SESSION_ENDED", "配对请求已过期，请重新运行命令生成 PIN。"));
            }
            match receive.recv_timeout(remaining.min(Duration::from_secs(1))) {
                Ok(result) => break result.map_err(|error| Reply::error("PAIR_INPUT_ERROR", error.to_string()))?,
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return Err(Reply::error("PAIR_INPUT_ERROR", "终端输入已关闭。"));
                }
            }
        };
        println!();
        if Instant::now() >= deadline {
            return Err(Reply::error("PAIR_SESSION_ENDED", "配对请求已过期，请重新运行命令生成 PIN。"));
        }
        match answer.trim() {
            "y" | "Y" => return call(PairingAction::SessionApprove { id: id.into(), session_id: session_id.into() }),
            "n" | "N" => return call(PairingAction::SessionReject { id: id.into(), session_id: session_id.into() }),
            "" => return Ok(Reply::success("PAIR_CANCELLED", "已退出配对。", Value::Null)),
            _ => println!("请输入 y、n，或直接回车。"),
        }
    }
}
