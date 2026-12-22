//! `fvbe generate-data` and `fvbe generate-strategies`.
use crate::args;
use fvbe_engine::{data, random};
use std::fs::File;
use std::io::{BufWriter, Write};

pub const DATA_HELP: &str = "\
fvbe generate-data --out file.csv [--candles 100000] [--seed 1]

Writes synthetic 1-hour candles as CSV: time (Unix ms),open,high,low,close,volume.
";

pub const STRATEGIES_HELP: &str = "\
fvbe generate-strategies --out file.json [--count 1000] [--seed 1]

Writes random strategies as a JSON array.
";

fn create(path: &str) -> Result<BufWriter<File>, String> {
    File::create(path)
        .map(BufWriter::new)
        .map_err(|e| format!("cannot create {path}: {e}"))
}

pub fn data(raw: &[String], out: &mut dyn Write) -> Result<(), String> {
    let p = args::parse(raw, &["candles", "seed", "out"], &[])?;
    let path = p.required("out")?;
    let count: usize = p.number_or("candles", 100_000)?;
    let seed: u64 = p.number_or("seed", 1)?;
    if count < 2 {
        return Err("--candles must be at least 2".into());
    }
    let candles = data::synthetic(count, seed);
    let mut file = create(path)?;
    data::write_csv(&candles, &mut file)
        .and_then(|()| file.flush())
        .map_err(|e| format!("cannot write {path}: {e}"))?;
    writeln!(out, "wrote {count} candles to {path}").map_err(|e| e.to_string())
}

pub fn strategies(raw: &[String], out: &mut dyn Write) -> Result<(), String> {
    let p = args::parse(raw, &["count", "seed", "out"], &[])?;
    let path = p.required("out")?;
    let count: usize = p.number_or("count", 1_000)?;
    let seed: u64 = p.number_or("seed", 1)?;
    if count == 0 {
        return Err("--count must be at least 1".into());
    }
    let list = random::strategies(count, seed);
    let mut file = create(path)?;
    serde_json::to_writer_pretty(&mut file, &list)
        .map_err(|e| e.to_string())
        .and_then(|()| file.flush().map_err(|e| e.to_string()))
        .map_err(|e| format!("cannot write {path}: {e}"))?;
    writeln!(out, "wrote {count} strategies to {path}").map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempFile;
    use fvbe_engine::Strategy;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn writes_data_that_reads_back() {
        let f = TempFile::new("gen.csv");
        let mut out = Vec::new();
        data(
            &args(&["--candles", "500", "--seed", "3", "--out", &f.0]),
            &mut out,
        )
        .unwrap();
        assert!(String::from_utf8(out)
            .unwrap()
            .contains("wrote 500 candles"));
        let back = data::read_csv(File::open(&f.0).unwrap()).unwrap();
        assert_eq!(back, data::synthetic(500, 3));
    }

    #[test]
    fn writes_strategies_that_read_back() {
        let f = TempFile::new("gen.json");
        let mut out = Vec::new();
        strategies(
            &args(&["--count", "25", "--seed", "4", "--out", &f.0]),
            &mut out,
        )
        .unwrap();
        assert!(String::from_utf8(out)
            .unwrap()
            .contains("wrote 25 strategies"));
        let text = std::fs::read_to_string(&f.0).unwrap();
        let back: Vec<Strategy> = serde_json::from_str(&text).unwrap();
        assert_eq!(back, random::strategies(25, 4));
    }

    #[test]
    fn errors_are_clear() {
        let mut out = Vec::new();
        assert_eq!(data(&args(&[]), &mut out).unwrap_err(), "--out is required");
        assert!(data(&args(&["--out", "/nonexistent-dir/x.csv"]), &mut out)
            .unwrap_err()
            .contains("cannot create /nonexistent-dir/x.csv"));
        assert!(data(&args(&["--out", "x", "--candles", "1"]), &mut out).is_err());
        assert!(strategies(&args(&["--out", "x", "--count", "0"]), &mut out).is_err());
        assert!(strategies(&args(&["--out", "x", "--count", "-3"]), &mut out).is_err());
    }
}
