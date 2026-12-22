//! `fvbe run`: run strategies from a JSON file on candles from a CSV file, print the best.
use crate::args;
use fvbe_engine::{data, run_batch, Config, Control, Metrics, Strategy};
use std::cmp::Ordering;
use std::fs::File;
use std::io::{BufReader, Write};
use std::time::Instant;

pub const HELP: &str = "\
fvbe run --data file.csv --strategies file.json [--top 20] [--sort net_profit] [--config file.json]

Runs all strategies and prints the best ones. --sort is one of: net_profit, max_drawdown,
max_drawdown_pct, sharpe, profit_factor, win_rate, trades. Best first (the drawdowns:
smallest first). A strategy without a value (None) comes last, except for profit_factor:
trades without a loss are infinite and come first.
--config is JSON with any of: initial_capital, trade_value, fee_bps, slippage_bps, spread,
commission_per_unit. The library also has swap_long and swap_short, but a swap needs the
nights of the candles and a CSV file has none: here a swap that is not 0 is an error.
";

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum SortKey {
    NetProfit,
    MaxDrawdown,
    MaxDrawdownPct,
    Sharpe,
    ProfitFactor,
    WinRate,
    Trades,
}

impl SortKey {
    pub fn parse(name: &str) -> Result<Self, String> {
        Ok(match name {
            "net_profit" => Self::NetProfit,
            "max_drawdown" => Self::MaxDrawdown,
            "max_drawdown_pct" => Self::MaxDrawdownPct,
            "sharpe" => Self::Sharpe,
            "profit_factor" => Self::ProfitFactor,
            "win_rate" => Self::WinRate,
            "trades" => Self::Trades,
            _ => {
                return Err(format!(
                "--sort: unknown key \"{name}\" (use net_profit, max_drawdown, max_drawdown_pct, \
                     sharpe, profit_factor, win_rate or trades)"
            ))
            }
        })
    }

    /// `None` when the metric has no value; NaN counts as none.
    fn value(self, m: &Metrics) -> Option<f64> {
        let v = match self {
            Self::NetProfit => Some(m.net_profit),
            Self::MaxDrawdown => Some(m.max_drawdown),
            Self::MaxDrawdownPct => Some(m.max_drawdown_pct),
            Self::Sharpe => m.sharpe,
            // No losing trade: the profit factor is infinite. No trade at all: no value.
            Self::ProfitFactor => m.profit_factor.or((m.trades > 0).then_some(f64::INFINITY)),
            Self::WinRate => m.win_rate,
            Self::Trades => Some(f64::from(m.trades)),
        };
        v.filter(|x| !x.is_nan())
    }

    /// A smaller drawdown is better.
    fn smaller_is_better(self) -> bool {
        matches!(self, Self::MaxDrawdown | Self::MaxDrawdownPct)
    }
}

/// Indexes of the best `top` results, best first. Ties keep the input order.
pub fn rank(metrics: &[Metrics], key: SortKey, top: usize) -> Vec<usize> {
    let mut order: Vec<usize> = (0..metrics.len()).collect();
    order.sort_by(
        |&a, &b| match (key.value(&metrics[a]), key.value(&metrics[b])) {
            (Some(x), Some(y)) if key.smaller_is_better() => x.total_cmp(&y),
            (Some(x), Some(y)) => y.total_cmp(&x),
            (Some(_), None) => Ordering::Less,
            (None, Some(_)) => Ordering::Greater,
            (None, None) => Ordering::Equal,
        },
    );
    order.truncate(top);
    order
}

fn fixed(v: Option<f64>, decimals: usize, scale: f64, unit: &str) -> String {
    v.map_or("-".into(), |x| format!("{:.decimals$}{unit}", x * scale))
}

pub fn table(strategies: &[Strategy], metrics: &[Metrics], order: &[usize]) -> String {
    const NAME_WIDTH: usize = 44;
    let short = |name: &str| {
        if name.chars().count() > NAME_WIDTH {
            let cut: String = name.chars().take(NAME_WIDTH - 1).collect();
            format!("{cut}~")
        } else {
            name.to_string()
        }
    };
    let name_width = order
        .iter()
        .map(|&i| short(&strategies[i].name).chars().count())
        .max()
        .unwrap_or(0)
        .max("strategy".len());
    let mut out = format!(
        "{:>3}  {:<name_width$}  {:>12}  {:>7}  {:>11}  {:>7}  {:>7}  {:>6}  {:>6}\n",
        "#", "strategy", "net profit", "sharpe", "max dd", "dd %", "PF", "win %", "trades"
    );
    for (rank, &i) in order.iter().enumerate() {
        let m = &metrics[i];
        out.push_str(&format!(
            "{:>3}  {:<name_width$}  {:>12}  {:>7}  {:>11}  {:>7}  {:>7}  {:>6}  {:>6}\n",
            rank + 1,
            short(&strategies[i].name),
            fixed(Some(m.net_profit), 2, 1.0, ""),
            fixed(m.sharpe, 2, 1.0, ""),
            fixed(Some(m.max_drawdown), 2, 1.0, ""),
            fixed(Some(m.max_drawdown_pct), 1, 100.0, "%"),
            // The same rule as for the ranking: trades without a loss are infinite.
            match (m.profit_factor, m.trades) {
                (None, 1..) => "inf".into(),
                (pf, _) => fixed(pf, 2, 1.0, ""),
            },
            fixed(m.win_rate, 1, 100.0, "%"),
            m.trades
        ));
    }
    out
}

fn open(path: &str) -> Result<BufReader<File>, String> {
    File::open(path)
        .map(BufReader::new)
        .map_err(|e| format!("cannot open {path}: {e}"))
}

pub fn run(raw: &[String], out: &mut dyn Write) -> Result<(), String> {
    let p = args::parse(raw, &["data", "strategies", "top", "sort", "config"], &[])?;
    let data_path = p.required("data")?;
    let strategies_path = p.required("strategies")?;
    let top: usize = p.number_or("top", 20)?;
    if top == 0 {
        return Err("--top must be at least 1".into());
    }
    let key = SortKey::parse(p.text("sort").unwrap_or("net_profit"))?;

    let config = match p.text("config") {
        Some(path) => {
            let text =
                std::fs::read_to_string(path).map_err(|e| format!("cannot read {path}: {e}"))?;
            serde_json::from_str::<Config>(&text).map_err(|e| format!("{path}: {e}"))?
        }
        None => Config::default(),
    };
    config.validate().map_err(|e| e.to_string())?;
    let (candles, info) =
        data::read_csv_info(open(data_path)?).map_err(|e| format!("{data_path}: {e}"))?;
    let strategies: Vec<Strategy> = serde_json::from_reader(open(strategies_path)?)
        .map_err(|e| format!("{strategies_path}: {e}"))?;
    if strategies.is_empty() {
        return Err(format!(
            "{strategies_path}: the list of strategies is empty"
        ));
    }

    let start = Instant::now();
    let metrics = run_batch(&candles, &strategies, &config, &Control::default())
        .map_err(|e| e.to_string())?;
    let seconds = start.elapsed().as_secs_f64();

    let order = rank(&metrics, key, top);
    let io = |e: std::io::Error| format!("cannot write the report: {e}");
    writeln!(out, "Data: {info}.").map_err(io)?;
    let on_volume = strategies.iter().filter(|s| s.uses_volume()).count();
    if info.volume_column.is_none() && on_volume > 0 {
        writeln!(
            out,
            "Warning: {on_volume} of {} strategies use the volume, but the data has none. \
             Their volume rules can be always true or never true.",
            strategies.len()
        )
        .map_err(io)?;
    }
    writeln!(
        out,
        "{} strategies on {} candles in {seconds:.3} s. Best {} by {}:",
        strategies.len(),
        candles.len(),
        order.len(),
        p.text("sort").unwrap_or("net_profit")
    )
    .map_err(io)?;
    write!(out, "{}", table(&strategies, &metrics, &order)).map_err(io)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::generate;
    use crate::testutil::TempFile;

    fn metrics(net: f64, dd: f64, sharpe: Option<f64>, trades: u32) -> Metrics {
        Metrics {
            net_profit: net,
            max_drawdown: dd,
            max_drawdown_pct: dd / 10_000.0,
            sharpe,
            profit_factor: sharpe.map(|s| s + 1.0),
            win_rate: (trades > 0).then_some(0.5),
            trades,
        }
    }

    fn sample() -> Vec<Metrics> {
        vec![
            metrics(10.0, 5.0, Some(1.0), 3),
            metrics(-20.0, 1.0, None, 0),
            metrics(30.0, 9.0, Some(0.5), 7),
            metrics(30.0, 2.0, Some(-1.0), 7),
            metrics(0.0, 3.0, None, 1),
        ]
    }

    #[test]
    fn parses_sort_keys() {
        assert_eq!(SortKey::parse("sharpe").unwrap(), SortKey::Sharpe);
        assert_eq!(
            SortKey::parse("max_drawdown_pct").unwrap(),
            SortKey::MaxDrawdownPct
        );
        let e = SortKey::parse("profit").unwrap_err();
        assert!(e.contains("\"profit\"") && e.contains("net_profit"), "{e}");
    }

    #[test]
    fn best_first_with_ties_in_input_order() {
        let m = sample();
        assert_eq!(rank(&m, SortKey::NetProfit, 10), [2, 3, 0, 4, 1]);
        assert_eq!(rank(&m, SortKey::NetProfit, 2), [2, 3]);
        assert_eq!(rank(&m, SortKey::Trades, 3), [2, 3, 0]);
    }

    #[test]
    fn none_sorts_last() {
        let m = sample();
        assert_eq!(rank(&m, SortKey::Sharpe, 10), [0, 2, 3, 1, 4]);
        // Index 4 has a trade and no losing trade: infinite, first. Index 1 has no trade: last.
        assert_eq!(rank(&m, SortKey::ProfitFactor, 10), [4, 0, 2, 3, 1]);
        assert_eq!(rank(&m, SortKey::WinRate, 10), [0, 2, 3, 4, 1]);
    }

    #[test]
    fn profit_factor_without_a_loss_is_infinite_and_first() {
        let with_pf = |net: f64, pf: Option<f64>, trades: u32| Metrics {
            profit_factor: pf,
            ..metrics(net, 1.0, Some(1.0), trades)
        };
        let m = vec![
            with_pf(0.0, None, 0),      // no trades: last
            with_pf(5.0, Some(3.0), 4), // finite
            with_pf(9.0, None, 2),      // wins only: inf
            with_pf(1.0, Some(50.0), 9),
            with_pf(0.0, None, 1), // a trade that earned nothing and lost nothing: inf too
        ];
        assert_eq!(rank(&m, SortKey::ProfitFactor, 10), [2, 4, 3, 1, 0]);
        let strategies: Vec<Strategy> = (0..5)
            .map(|i| Strategy {
                name: format!("s{i}"),
                long: None,
                short: None,
            })
            .collect();
        let text = table(&strategies, &m, &[2, 1, 0]);
        let lines: Vec<&str> = text.lines().collect();
        assert!(lines[1].contains(" inf "), "{}", lines[1]);
        assert!(
            lines[2].contains("3.00") && !lines[2].contains("inf"),
            "{}",
            lines[2]
        );
        assert!(!lines[3].contains("inf"), "{}", lines[3]);
        assert!(lines[3].contains(" - "), "{}", lines[3]);
    }

    #[test]
    fn smaller_drawdown_is_better() {
        let m = sample();
        assert_eq!(rank(&m, SortKey::MaxDrawdown, 10), [1, 3, 4, 0, 2]);
        assert_eq!(rank(&m, SortKey::MaxDrawdownPct, 3), [1, 3, 4]);
    }

    #[test]
    fn a_value_that_is_not_finite_sorts_last() {
        let mut m = sample();
        m[0].net_profit = f64::NAN;
        assert_eq!(*rank(&m, SortKey::NetProfit, 5).last().unwrap(), 0);
    }

    #[test]
    fn table_shows_dashes_for_none_and_cuts_long_names() {
        let names = ["a".to_string(), "b".repeat(80)];
        let strategies: Vec<Strategy> = names
            .iter()
            .map(|n| Strategy {
                name: n.clone(),
                long: None,
                short: None,
            })
            .collect();
        let m = vec![
            metrics(12.345, 5.0, Some(1.2345), 3),
            metrics(-1.0, 0.0, None, 0),
        ];
        let text = table(&strategies, &m, &[0, 1]);
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 3);
        assert!(lines[0].contains("net profit") && lines[0].contains("trades"));
        assert!(
            lines[1].contains("12.35") && lines[1].contains("1.23") && lines[1].contains("50.0%"),
            "{}",
            lines[1]
        );
        assert!(
            lines[2].contains(&format!("{}~", "b".repeat(43))),
            "{}",
            lines[2]
        );
        assert!(
            lines[2].contains(" -  ") && lines[2].contains("-1.00"),
            "{}",
            lines[2]
        );
        // All the rows have the same width: the columns line up.
        assert!(lines
            .iter()
            .all(|l| l.chars().count() == lines[0].chars().count()));
    }

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    /// The whole path: generate files, read them back, run, print.
    #[test]
    fn runs_generated_files() {
        let (csv, json) = (TempFile::new("run.csv"), TempFile::new("run.json"));
        let mut sink = Vec::new();
        generate::data(&args(&["--candles", "800", "--out", &csv.0]), &mut sink).unwrap();
        generate::strategies(&args(&["--count", "30", "--out", &json.0]), &mut sink).unwrap();
        let mut out = Vec::new();
        run(
            &args(&[
                "--data",
                &csv.0,
                "--strategies",
                &json.0,
                "--top",
                "5",
                "--sort",
                "sharpe",
            ]),
            &mut out,
        )
        .unwrap();
        let text = String::from_utf8(out).unwrap();
        assert!(text.contains("30 strategies on 800 candles"), "{text}");
        assert!(text.contains("Best 5 by sharpe"), "{text}");
        assert_eq!(text.lines().count(), 1 + 1 + 1 + 5, "{text}");
        assert!(
            text.contains("Data: volume from column \"volume\"."),
            "{text}"
        );
    }

    #[test]
    fn config_file_changes_the_costs() {
        let (csv, json, cfg) = (
            TempFile::new("cfg.csv"),
            TempFile::new("cfg.json"),
            TempFile::new("cfg-config.json"),
        );
        let mut sink = Vec::new();
        generate::data(&args(&["--candles", "800", "--out", &csv.0]), &mut sink).unwrap();
        generate::strategies(&args(&["--count", "20", "--out", &json.0]), &mut sink).unwrap();
        std::fs::write(&cfg.0, r#"{"fee_bps": 50, "slippage_bps": 20}"#).unwrap();
        let go = |extra: &[&str]| {
            let mut a = args(&["--data", &csv.0, "--strategies", &json.0, "--top", "3"]);
            a.extend(extra.iter().map(|s| s.to_string()));
            let mut out = Vec::new();
            run(&a, &mut out).map(|()| String::from_utf8(out).unwrap())
        };
        let table = |t: &str| t.lines().skip(2).collect::<Vec<_>>().join("\n");
        let (cheap, costly) = (go(&[]).unwrap(), go(&["--config", &cfg.0]).unwrap());
        assert_ne!(table(&cheap), table(&costly));
        std::fs::write(&cfg.0, r#"{"fee_bps": "x"}"#).unwrap();
        assert!(go(&["--config", &cfg.0])
            .unwrap_err()
            .contains("cfg-config.json"));
        std::fs::write(&cfg.0, r#"{"fee_bps": -1}"#).unwrap();
        assert!(go(&["--config", &cfg.0]).unwrap_err().contains("fee"));
        for costs in [r#"{"spread": 0.1}"#, r#"{"commission_per_unit": 0.1}"#] {
            std::fs::write(&cfg.0, costs).unwrap();
            assert_ne!(table(&cheap), table(&go(&["--config", &cfg.0]).unwrap()));
        }
        // A CSV file has no swap nights.
        std::fs::write(&cfg.0, r#"{"swap_long": -0.1}"#).unwrap();
        assert!(go(&["--config", &cfg.0]).unwrap_err().contains("nights"));
    }

    #[test]
    fn the_run_names_the_volume_column_and_the_reversal() {
        let (csv, json) = (TempFile::new("note.csv"), TempFile::new("note.json"));
        let mut sink = Vec::new();
        generate::strategies(&args(&["--count", "5", "--out", &json.0]), &mut sink).unwrap();
        let rows: String = (0..300)
            .rev()
            .map(|i| {
                let p = 100.0 + (i % 17) as f64;
                format!(
                    "2024-01-{:02} {:02}:00,{p},{},{},{p},{}\n",
                    1 + i / 24,
                    i % 24,
                    p + 1.0,
                    p - 1.0,
                    10 + i
                )
            })
            .collect();
        std::fs::write(
            &csv.0,
            format!(
                "Date;Open;High;Low;Close;Volume BTC\n{}",
                rows.replace(',', ";")
            ),
        )
        .unwrap();
        let mut out = Vec::new();
        run(
            &args(&["--data", &csv.0, "--strategies", &json.0]),
            &mut out,
        )
        .unwrap();
        let text = String::from_utf8(out).unwrap();
        assert!(text.contains("Data: volume from column \"Volume BTC\"; rows were newest first and have been reversed."), "{text}");
    }

    #[test]
    fn warns_about_volume_rules_on_data_without_volume() {
        let (csv, json) = (TempFile::new("novol.csv"), TempFile::new("novol.json"));
        std::fs::write(
            &json.0,
            r#"[
              {"name": "v", "long": {"entry": {"is": [{"price": "volume"}, "below", {"value": 100}]}, "stop": {"type": "percent", "value": 1}}},
              {"name": "c", "long": {"entry": {"is": [{"price": "close"}, "below", {"value": 100}]}, "stop": {"type": "percent", "value": 1}}}
            ]"#,
        )
        .unwrap();
        let go = |text: &str| {
            std::fs::write(&csv.0, text).unwrap();
            let mut out = Vec::new();
            run(
                &args(&["--data", &csv.0, "--strategies", &json.0]),
                &mut out,
            )
            .unwrap();
            String::from_utf8(out).unwrap()
        };
        let text = go("time,open,high,low,close\n1000,1,2,1,2\n2000,1,2,1,2\n");
        assert!(
            text.contains("Warning: 1 of 2 strategies use the volume"),
            "{text}"
        );
        let text = go("time,open,high,low,close,volume\n1000,1,2,1,2,5\n2000,1,2,1,2,5\n");
        assert!(!text.contains("Warning"), "{text}");
    }

    #[test]
    fn bad_input_gives_clear_errors() {
        let (csv, json) = (TempFile::new("bad.csv"), TempFile::new("bad.json"));
        std::fs::write(
            &csv.0,
            "time,open,high,low,close\n1000,1,2,1,2\n2000,1,x,1,2\n",
        )
        .unwrap();
        std::fs::write(&json.0, "[]").unwrap();
        let go = |sort: &str, top: &str| {
            run(
                &args(&[
                    "--data",
                    &csv.0,
                    "--strategies",
                    &json.0,
                    "--sort",
                    sort,
                    "--top",
                    top,
                ]),
                &mut Vec::new(),
            )
            .unwrap_err()
        };
        assert!(go("sharpe", "5").contains("line 3"));
        assert!(go("luck", "5").contains("unknown key"));
        assert!(go("sharpe", "0").contains("--top"));
        std::fs::write(
            &csv.0,
            "time,open,high,low,close\n1000,1,2,1,2\n2000,1,2,1,2\n",
        )
        .unwrap();
        assert!(go("sharpe", "5").contains("empty"));
        std::fs::write(&json.0, "{not json").unwrap();
        assert!(go("sharpe", "5").contains("bad.json"));
    }
}
