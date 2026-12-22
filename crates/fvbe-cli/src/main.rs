//! `fvbe`: benchmark, data generation and batch runs for the FVBE engine.
mod args;
mod bench;
mod generate;
mod run;
mod sysinfo;
#[cfg(test)]
mod testutil;

use std::io::Write;
use std::process::ExitCode;

const HELP: &str = "\
fvbe: fast vectorized backtesting engine

Usage: fvbe <command> [options]

Commands:
  bench                 time the engine on random strategies and synthetic candles
  generate-data         write synthetic candles as CSV
  generate-strategies   write random strategies as JSON
  run                   run strategies from a JSON file on candles from a CSV file

Run `fvbe <command> --help` for the options of a command.
";

type Command = fn(&[String], &mut dyn Write) -> Result<(), String>;

/// Picks the command by name. A failure is the message for the user.
fn dispatch(args: &[String], out: &mut dyn Write) -> Result<(), String> {
    let table: [(&str, &str, Command); 4] = [
        ("bench", bench::HELP, bench::run),
        ("generate-data", generate::DATA_HELP, generate::data),
        (
            "generate-strategies",
            generate::STRATEGIES_HELP,
            generate::strategies,
        ),
        ("run", run::HELP, run::run),
    ];
    let io = |e: std::io::Error| e.to_string();
    let Some(name) = args.first().map(String::as_str) else {
        return Err(format!("no command given\n\n{HELP}"));
    };
    if matches!(name, "--help" | "-h" | "help") {
        return write!(out, "{HELP}").map_err(io);
    }
    let Some((_, help, command)) = table.iter().find(|(n, ..)| *n == name) else {
        return Err(format!("unknown command \"{name}\"\n\n{HELP}"));
    };
    let rest = &args[1..];
    if rest.iter().any(|a| a == "--help" || a == "-h") {
        return write!(out, "{help}").map_err(io);
    }
    command(rest, out)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let stdout = std::io::stdout();
    let mut out = std::io::BufWriter::new(stdout.lock());
    let result = dispatch(&args, &mut out);
    let flushed = out.flush();
    match (result, flushed) {
        (Ok(()), Ok(())) => ExitCode::SUCCESS,
        (Err(message), _) => {
            eprintln!("error: {message}");
            ExitCode::FAILURE
        }
        // A closed pipe (`fvbe run | head`) is not worth an error message.
        (Ok(()), Err(e)) if e.kind() == std::io::ErrorKind::BrokenPipe => ExitCode::SUCCESS,
        (Ok(()), Err(e)) => {
            eprintln!("error: cannot write the output: {e}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(list: &[&str]) -> (Result<(), String>, String) {
        let args: Vec<String> = list.iter().map(|s| s.to_string()).collect();
        let mut out = Vec::new();
        let result = dispatch(&args, &mut out);
        (result, String::from_utf8(out).unwrap())
    }

    #[test]
    fn help_for_all_commands() {
        for (args, expected) in [
            (&["--help"][..], "Commands:"),
            (&["help"], "Commands:"),
            (&["bench", "--help"], "fvbe bench"),
            (&["generate-data", "-h"], "fvbe generate-data"),
            (
                &["generate-strategies", "--help"],
                "fvbe generate-strategies",
            ),
            (&["run", "--help"], "fvbe run"),
        ] {
            let (result, out) = call(args);
            assert!(result.is_ok(), "{args:?}");
            assert!(out.contains(expected), "{args:?}: {out}");
        }
    }

    #[test]
    fn unknown_or_missing_command_fails() {
        let (result, out) = call(&[]);
        assert!(result.unwrap_err().contains("no command given"));
        assert!(out.is_empty());
        let (result, _) = call(&["frobnicate"]);
        assert!(result
            .unwrap_err()
            .contains("unknown command \"frobnicate\""));
        let (result, _) = call(&["run"]);
        assert_eq!(result.unwrap_err(), "--data is required");
        let (result, _) = call(&[
            "run",
            "--data",
            "/nonexistent.csv",
            "--strategies",
            "x.json",
        ]);
        assert!(result.unwrap_err().contains("cannot open /nonexistent.csv"));
    }
}
