use std::process::ExitCode;

use auto_shutdown::cli::{execute, parse, Invocation, Reply};

mod path_registration;
mod interactive_pairing;

fn main() -> ExitCode {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|arg| arg == "--installer-path") {
        return match path_registration::apply(&args[1..]) {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("无法更新 CLI 的 PATH 注册：{error}");
                ExitCode::FAILURE
            }
        };
    }
    let (reply, json) = match parse(&args) {
        Ok(Invocation::Help(text)) => {
            println!("{text}");
            return ExitCode::SUCCESS;
        }
        Ok(Invocation::Version) => {
            println!("autoshutdown-cli {}", env!("CARGO_PKG_VERSION"));
            return ExitCode::SUCCESS;
        }
        Ok(Invocation::Run { operation, json, notify }) => (execute(operation, notify), json),
        Ok(Invocation::InteractivePairing) => (interactive_pairing::run(), false),
        Err(error) => (Reply::error("INVALID_ARGUMENT", error), args.iter().any(|arg| arg == "--json")),
    };
    if json {
        println!("{}", serde_json::to_string(&reply).expect("serializable reply"));
    } else if reply.ok {
        println!("{}", reply.message);
    } else {
        eprintln!("{}", reply.message);
    }
    ExitCode::from(reply.exit_code())
}
