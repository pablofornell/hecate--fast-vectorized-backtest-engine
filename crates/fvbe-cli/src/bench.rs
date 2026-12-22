//! `fvbe bench`: time `run_batch` on random strategies and synthetic candles.
use crate::args::{self, Parsed};
use crate::sysinfo;
use fvbe_engine::{data, random, run_batch, Config, Control};
use std::io::Write;
use std::time::Instant;

pub const HELP: &str = "\
fvbe bench [--strategies 10000] [--candles 100000] [--runs 5] [--seed 1] [--threads N] [--json]

Generates the data once, then times run_batch (indicator calculation included) for each
run, after one short warm-up. With the default sizes the result is PASS when the median
is under 5 seconds, else MISS.
";

const DEFAULT_STRATEGIES: usize = 10_000;
const DEFAULT_CANDLES: usize = 100_000;
const TARGET_SECONDS: f64 = 5.0;

pub struct Options {
    pub strategies: usize,
    pub candles: usize,
    pub runs: usize,
    pub seed: u64,
    pub threads: Option<usize>,
    pub json: bool,
}

pub fn parse_options(raw: &[String]) -> Result<Options, String> {
    let p: Parsed = args::parse(
        raw,
        &["strategies", "candles", "runs", "seed", "threads"],
        &["json"],
    )?;
    let o = Options {
        strategies: p.number_or("strategies", DEFAULT_STRATEGIES)?,
        candles: p.number_or("candles", DEFAULT_CANDLES)?,
        runs: p.number_or("runs", 5)?,
        seed: p.number_or("seed", 1)?,
        threads: p.number("threads")?,
        json: p.flag("json"),
    };
    if o.strategies == 0 || o.runs == 0 {
        return Err("--strategies and --runs must be at least 1".into());
    }
    if o.candles < 2 {
        return Err("--candles must be at least 2".into());
    }
    if o.threads == Some(0) {
        return Err("--threads must be at least 1".into());
    }
    Ok(o)
}

pub struct Stats {
    pub median: f64,
    pub min: f64,
    pub max: f64,
}

pub fn stats(times: &[f64]) -> Stats {
    let mut sorted = times.to_vec();
    sorted.sort_by(f64::total_cmp);
    let n = sorted.len();
    let median = if n % 2 == 1 {
        sorted[n / 2]
    } else {
        (sorted[n / 2 - 1] + sorted[n / 2]) / 2.0
    };
    Stats {
        median,
        min: sorted[0],
        max: sorted[n - 1],
    }
}

/// `PASS` or `MISS` for the 5 s target, only for the default sizes.
pub fn verdict(o: &Options, median: f64) -> Option<&'static str> {
    let default_sizes = o.strategies == DEFAULT_STRATEGIES && o.candles == DEFAULT_CANDLES;
    default_sizes.then_some(if median < TARGET_SECONDS {
        "PASS"
    } else {
        "MISS"
    })
}

/// 1234567 -> "1,234,567".
pub fn group(n: u64) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

pub fn run(raw: &[String], out: &mut dyn Write) -> Result<(), String> {
    let o = parse_options(raw)?;
    if let Some(n) = o.threads {
        rayon::ThreadPoolBuilder::new()
            .num_threads(n)
            .build_global()
            .map_err(|e| format!("cannot set the thread count: {e}"))?;
    }
    let io = |e: std::io::Error| format!("cannot write the report: {e}");
    let config = Config::default();
    let candles = data::synthetic(o.candles, o.seed);
    let strategies = random::strategies(o.strategies, o.seed);

    // Warm-up: wakes the thread pool and the allocator. Small, so it is cheap.
    let warm_candles = data::synthetic(o.candles.min(2_000), o.seed);
    let warm = &strategies[..strategies.len().min(200)];
    run_batch(&warm_candles, warm, &config, &Control::default()).map_err(|e| e.to_string())?;

    let mut times = Vec::with_capacity(o.runs);
    let mut total_trades = 0u64;
    for run in 1..=o.runs {
        let control = Control::default();
        let start = Instant::now();
        let metrics = run_batch(&candles, &strategies, &config, &control)
            .map_err(|e| format!("run {run} failed: {e}"))?;
        let seconds = start.elapsed().as_secs_f64();
        if metrics.len() != strategies.len() {
            return Err(format!(
                "run {run}: {} results for {} strategies",
                metrics.len(),
                strategies.len()
            ));
        }
        total_trades = metrics.iter().map(|m| u64::from(m.trades)).sum();
        times.push(seconds);
        if !o.json {
            writeln!(out, "run {run}: {seconds:.3} s").map_err(io)?;
        }
    }

    let s = stats(&times);
    let per_second = o.strategies as f64 / s.median;
    let steps_per_second = o.strategies as f64 * o.candles as f64 / s.median;
    let (cpu, threads, rss) = (
        sysinfo::cpu_model(),
        rayon::current_num_threads(),
        sysinfo::peak_rss_kib(),
    );
    let verdict = verdict(&o, s.median);
    if o.json {
        let report = serde_json::json!({
            "strategies": o.strategies,
            "candles": o.candles,
            "seed": o.seed,
            "runs": o.runs,
            "run_seconds": times,
            "median_seconds": s.median,
            "min_seconds": s.min,
            "max_seconds": s.max,
            "strategies_per_second": per_second,
            "candle_steps_per_second": steps_per_second,
            "cpu": cpu,
            "threads": threads,
            "peak_rss_kib": rss,
            "total_trades": total_trades,
            "target_seconds": TARGET_SECONDS,
            "verdict": verdict,
        });
        writeln!(out, "{report:#}").map_err(io)?;
        return Ok(());
    }
    writeln!(out, "median: {:.3} s", s.median).map_err(io)?;
    writeln!(out, "min:    {:.3} s", s.min).map_err(io)?;
    writeln!(out, "max:    {:.3} s", s.max).map_err(io)?;
    writeln!(
        out,
        "{} strategies x {} candles, seed {}",
        group(o.strategies as u64),
        group(o.candles as u64),
        o.seed
    )
    .map_err(io)?;
    writeln!(out, "strategies/s:    {}", group(per_second as u64)).map_err(io)?;
    writeln!(out, "candle-steps/s:  {}", group(steps_per_second as u64)).map_err(io)?;
    writeln!(out, "total trades:    {}", group(total_trades)).map_err(io)?;
    writeln!(out, "CPU:             {cpu}").map_err(io)?;
    writeln!(out, "threads:         {threads}").map_err(io)?;
    match rss {
        Some(kib) => writeln!(out, "peak RSS:        {} MiB", kib >> 10),
        None => writeln!(out, "peak RSS:        unknown"),
    }
    .map_err(io)?;
    match verdict {
        Some(v) => writeln!(out, "{v} (median {:.3} s, target under {TARGET_SECONDS} s)", s.median),
        None => writeln!(
            out,
            "no verdict: the {TARGET_SECONDS} s target is for {DEFAULT_STRATEGIES} strategies x {DEFAULT_CANDLES} candles"
        ),
    }
    .map_err(io)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn defaults_and_errors() {
        let o = parse_options(&[]).unwrap();
        assert_eq!(
            (o.strategies, o.candles, o.runs, o.seed),
            (10_000, 100_000, 5, 1)
        );
        assert!(o.threads.is_none() && !o.json);
        let o = parse_options(&args(&["--threads", "4", "--json", "--runs=2"])).unwrap();
        assert_eq!((o.threads, o.json, o.runs), (Some(4), true, 2));
        for bad in [
            &["--strategies", "0"][..],
            &["--runs", "0"],
            &["--candles", "1"],
            &["--threads", "0"],
            &["--runs", "many"],
            &["--wat"],
        ] {
            assert!(parse_options(&args(bad)).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn median_min_max() {
        let s = stats(&[3.0, 1.0, 2.0]);
        assert_eq!((s.median, s.min, s.max), (2.0, 1.0, 3.0));
        let s = stats(&[4.0, 1.0, 2.0, 3.0]);
        assert_eq!((s.median, s.min, s.max), (2.5, 1.0, 4.0));
        assert_eq!(stats(&[7.0]).median, 7.0);
    }

    #[test]
    fn verdict_only_for_the_default_sizes() {
        let mut o = parse_options(&[]).unwrap();
        assert_eq!(verdict(&o, 4.99), Some("PASS"));
        assert_eq!(verdict(&o, 5.0), Some("MISS"));
        o.candles = 1_000;
        assert_eq!(verdict(&o, 0.1), None);
    }

    #[test]
    fn groups_digits() {
        assert_eq!(group(0), "0");
        assert_eq!(group(999), "999");
        assert_eq!(group(1_000), "1,000");
        assert_eq!(group(1_234_567), "1,234,567");
    }

    #[test]
    fn small_bench_prints_the_report() {
        let mut out = Vec::new();
        run(
            &args(&["--strategies", "60", "--candles", "600", "--runs", "3"]),
            &mut out,
        )
        .unwrap();
        let text = String::from_utf8(out).unwrap();
        for part in [
            "run 1:",
            "run 3:",
            "median:",
            "min:",
            "max:",
            "strategies/s:",
            "candle-steps/s:",
            "CPU:",
            "threads:",
            "peak RSS:",
            "total trades:",
            "no verdict",
        ] {
            assert!(text.contains(part), "missing {part:?} in\n{text}");
        }
    }

    #[test]
    fn small_bench_json_has_real_work() {
        let mut out = Vec::new();
        run(
            &args(&[
                "--strategies",
                "100",
                "--candles",
                "1000",
                "--runs",
                "2",
                "--json",
            ]),
            &mut out,
        )
        .unwrap();
        let v: serde_json::Value = serde_json::from_slice(&out).unwrap();
        assert_eq!(v["run_seconds"].as_array().unwrap().len(), 2);
        assert!(v["total_trades"].as_u64().unwrap() > 0, "no trades: {v}");
        assert!(v["median_seconds"].as_f64().unwrap() > 0.0);
        assert!(v["verdict"].is_null());
        assert!(v["threads"].as_u64().unwrap() >= 1);
    }
}
