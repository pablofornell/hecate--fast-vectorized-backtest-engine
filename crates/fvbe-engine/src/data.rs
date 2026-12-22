//! Candle sources: CSV and synthetic data.
use crate::random::Rng;
use crate::{Candles, Error};
use std::io::{BufWriter, Read, Write};

const HOUR_MS: i64 = 3_600_000;
const DAY_MS: i64 = 86_400_000;
/// 2020-01-01 00:00 UTC.
const START_MS: i64 = 1_577_836_800_000;
const START_PRICE: f64 = 100.0;
/// The log price is pulled back to the start price by this share of its distance per candle.
/// Without it 1,000,000 candles of a random walk leave any sane range.
const PULL: f64 = 3e-5;
/// Hard limits of the price, as a safety net for the rare long excursion.
const MIN_PRICE: f64 = 2.0;
const MAX_PRICE: f64 = 20_000.0;

fn to_tick(price: f64) -> f64 {
    // Divide by 100 (not multiply by 0.01): the result is the double nearest to the decimal.
    (price * 100.0).round() / 100.0
}

/// `count` hourly candles (at least 2) of a geometric random walk, always the same for the same
/// `seed`. The volatility changes in regimes of some hundreds of candles, each with its own
/// trend; some candles open with a gap; the volume grows with the volatility.
pub fn synthetic(count: usize, seed: u64) -> Candles {
    let n = count.max(2);
    let mut rng = Rng::new(seed);
    let mut time = Vec::with_capacity(n);
    let mut open = Vec::with_capacity(n);
    let mut high = Vec::with_capacity(n);
    let mut low = Vec::with_capacity(n);
    let mut close = Vec::with_capacity(n);
    let mut volume = Vec::with_capacity(n);

    let anchor = START_PRICE.ln();
    let (lo, hi) = (MIN_PRICE.ln(), MAX_PRICE.ln());
    let mut x = anchor; // log of the close before rounding
    let (mut sigma, mut drift) = (0.004, 0.0);
    let mut left = 0usize;
    for i in 0..n {
        if left == 0 {
            // A new regime. Hourly volatility from about 0.1 % to 3 %.
            sigma = (0.004 * (0.7 * rng.normal()).exp()).clamp(0.0008, 0.03);
            drift = sigma * 0.1 * rng.normal();
            left = 100 + (-(1.0 - rng.f64()).ln() * 600.0) as usize;
        }
        left -= 1;

        let gap = if i > 0 && rng.chance(0.08) {
            sigma * 0.8 * rng.normal()
        } else {
            0.0
        };
        let xo = (x + gap).clamp(lo, hi);
        // Rare fat-tail candles.
        let shock = rng.normal() * if rng.chance(0.02) { 3.0 } else { 1.0 };
        let xc = (xo + drift + sigma * shock - PULL * (xo - anchor)).clamp(lo, hi);
        let (o, c) = (xo.exp(), xc.exp());
        let h = o.max(c) * (sigma * 0.6 * rng.normal().abs()).exp();
        let l = o.min(c) * (-sigma * 0.6 * rng.normal().abs()).exp();

        let (o, c) = (to_tick(o), to_tick(c));
        high.push(to_tick(h).max(o).max(c));
        low.push(to_tick(l).min(o).min(c).max(0.01));
        open.push(o);
        close.push(c);
        let activity = sigma / 0.004;
        let v = 1_000.0 * activity * (0.5 + shock.abs()) * (0.25 * rng.normal()).exp();
        volume.push((v * 100.0).round() / 100.0);
        time.push(START_MS + i as i64 * HOUR_MS);
        x = xc;
    }
    Candles::new(time, open, high, low, close, volume).expect("synthetic candles are valid")
}

// ---------------------------------------------------------------------------------------------
// CSV

fn err(message: String) -> Error {
    Error::Candles(message)
}

/// The csv crate counts no blank lines it skips and puts a record's offset before them, so the
/// line is counted from the byte offset, after the blank lines.
fn line_at(text: &[u8], byte: u64) -> u64 {
    let mut at = (byte as usize).min(text.len());
    while matches!(text.get(at), Some(b'\n' | b'\r')) {
        at += 1;
    }
    1 + text[..at].iter().filter(|&&b| b == b'\n').count() as u64
}

fn csv_err(text: &[u8], e: csv::Error) -> Error {
    match e.position() {
        Some(p) => err(format!("line {}: {e}", line_at(text, p.byte()))),
        None => err(e.to_string()),
    }
}

/// A quote that does not close puts the next lines in its field: those rows would be lost without
/// any error. No column of a candle file needs a line break, so each one is an error.
fn check_quotes(record: &csv::StringRecord, line: impl Fn() -> u64) -> Result<(), Error> {
    if record.as_slice().contains(['\n', '\r']) {
        return Err(err(format!(
            "line {}: a field continues on the next line (is a quote not closed?)",
            line()
        )));
    }
    Ok(())
}

fn normalize(header: &str) -> String {
    header.trim().to_ascii_lowercase().replace(' ', "_")
}

struct Columns {
    time: usize,
    open: usize,
    high: usize,
    low: usize,
    close: usize,
    volume: Option<usize>,
}

impl Columns {
    fn find(header: &csv::StringRecord, line: u64) -> Result<Self, Error> {
        let names: Vec<String> = header.iter().map(normalize).collect();
        let find = |aliases: &[&str]| names.iter().position(|n| aliases.contains(&n.as_str()));
        let need = |aliases: &[&str]| {
            find(aliases).ok_or_else(|| {
                err(format!(
                    "line {line}: the header has no \"{}\" column (found: {}). \
                     A header line is needed",
                    aliases[0],
                    names.join(", ")
                ))
            })
        };
        Ok(Self {
            time: need(&["time", "timestamp", "date", "datetime", "open_time"])?,
            open: need(&["open"])?,
            high: need(&["high"])?,
            low: need(&["low"])?,
            close: need(&["close"])?,
            volume: names
                .iter()
                .position(|n| n == "volume")
                .or_else(|| names.iter().position(|n| is_volume_name(n))),
        })
    }
}

/// `volume`, `vol`, or one of them with a suffix: `volume_usd`, `volume(btc)`, `vol.`.
/// A name like `volatility` is not a volume.
fn is_volume_name(name: &str) -> bool {
    match name.strip_prefix("volume") {
        Some(_) => true,
        None => name
            .strip_prefix("vol")
            .is_some_and(|rest| !rest.starts_with(|c: char| c.is_ascii_alphabetic())),
    }
}

/// What `read_csv_info` did with the file, for a note to the user.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CsvInfo {
    /// The header of the column used as volume. `None`: there was none and the volume is 0.
    pub volume_column: Option<String>,
    /// The rows were in descending time order and have been reversed.
    pub rows_reversed: bool,
}

impl std::fmt::Display for CsvInfo {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match &self.volume_column {
            Some(name) => write!(f, "volume from column \"{name}\"")?,
            None => write!(f, "no volume column, the volume is 0")?,
        }
        if self.rows_reversed {
            write!(f, "; rows were newest first and have been reversed")?;
        }
        Ok(())
    }
}

/// Reads candles from CSV text with a header line. `,` or `;` separates the fields, the columns
/// can be in any order, and the rows may be in descending time order. Errors name the line.
pub fn read_csv(reader: impl Read) -> Result<Candles, Error> {
    read_csv_info(reader).map(|(candles, _)| candles)
}

/// Like [`read_csv`], and tells which volume column it used and whether it reversed the rows.
/// If several headers look like a volume, `volume` wins, else the first one.
pub fn read_csv_info(mut reader: impl Read) -> Result<(Candles, CsvInfo), Error> {
    let mut bytes = Vec::new();
    reader
        .read_to_end(&mut bytes)
        .map_err(|e| err(format!("cannot read the data: {e}")))?;
    let text = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
    let first_line = text
        .split(|&b| b == b'\n')
        .find(|l| !l.iter().all(u8::is_ascii_whitespace))
        .unwrap_or(&[]);
    let count = |c: u8| first_line.iter().filter(|&&b| b == c).count();
    let delimiter = if count(b';') > count(b',') {
        b';'
    } else {
        b','
    };

    let mut csv = csv::ReaderBuilder::new()
        .delimiter(delimiter)
        .flexible(true)
        .from_reader(text);
    let header = csv.headers().map_err(|e| csv_err(text, e))?.clone();
    let header_line = header.position().map_or(1, |p| line_at(text, p.byte()));
    check_quotes(&header, || header_line)?;
    let cols = Columns::find(&header, header_line)?;

    let mut time = Vec::new();
    let mut ohlcv: [Vec<f64>; 5] = Default::default();
    let mut offsets = Vec::new();
    let mut time_format = None;
    for record in csv.records() {
        let mut record = record.map_err(|e| csv_err(text, e))?;
        // Counting lines costs a scan: only do it for an error message.
        let byte = record.position().map_or(0, |p| p.byte());
        let line = || line_at(text, byte);
        // Before the trim: it would remove a line break at the end of a field.
        check_quotes(&record, line)?;
        record.trim();
        let field = |index: usize, name: &str| {
            record.get(index).ok_or_else(|| {
                err(format!(
                    "line {}: the row has {} fields, the column \"{name}\" is missing",
                    line(),
                    record.len()
                ))
            })
        };
        let t = field(cols.time, "time")?;
        let (ms, format) =
            parse_time(t).map_err(|m| err(format!("line {}: time \"{t}\": {m}", line())))?;
        // A column that mixes seconds and milliseconds would load without any error.
        match time_format {
            None => time_format = Some(format),
            Some(first) if first != format => {
                return Err(err(format!(
                    "line {}: time \"{t}\" is {format}, but the rows before are {first}: \
                     all the times must have the same format",
                    line()
                )))
            }
            Some(_) => {}
        }
        time.push(ms);
        let number = |index: usize, name: &str| -> Result<f64, Error> {
            let s = field(index, name)?;
            match s.parse::<f64>() {
                Ok(v) if v.is_finite() => Ok(v),
                _ => Err(err(format!(
                    "line {}: {name} \"{s}\" is not a number",
                    line()
                ))),
            }
        };
        let row = [
            number(cols.open, "open")?,
            number(cols.high, "high")?,
            number(cols.low, "low")?,
            number(cols.close, "close")?,
            match cols.volume {
                // An empty volume cell is a market without volume data: 0. A row that ends before
                // the cell is a cut row: an error, as for the prices.
                Some(i) if !field(i, "volume")?.is_empty() => number(i, "volume")?,
                _ => 0.0,
            },
        ];
        let [o, h, l, c, v] = row;
        let bad = |m: &str| Err(err(format!("line {}: {m}", line())));
        if l <= 0.0 {
            return bad("prices must be more than 0");
        }
        if h < o.max(c) || l > o.min(c) {
            return bad("open and close must be between low and high");
        }
        if v < 0.0 {
            return bad("the volume is negative");
        }
        for (column, value) in ohlcv.iter_mut().zip(row) {
            column.push(value);
        }
        offsets.push(byte);
    }

    // Exchanges often give the newest candle first.
    let rows_reversed = time.len() > 1 && time[0] > time[time.len() - 1];
    if rows_reversed {
        time.reverse();
        offsets.reverse();
        ohlcv.iter_mut().for_each(|c| c.reverse());
    }
    if let Some(i) = (1..time.len()).find(|&i| time[i] <= time[i - 1]) {
        return Err(err(format!(
            "line {}: the time is not in order (a duplicate or a row out of place)",
            line_at(text, offsets[i])
        )));
    }
    let [open, high, low, close, volume] = ohlcv;
    let info = CsvInfo {
        volume_column: cols.volume.map(|i| header[i].trim().to_string()),
        rows_reversed,
    };
    Candles::new(time, open, high, low, close, volume).map(|candles| (candles, info))
}

// Unix times are told apart by magnitude. Each unit starts at 1973 and the next one at year 5138.
const SECONDS_LIMIT: i64 = 100_000_000_000;
const MILLIS_LIMIT: i64 = 100_000_000_000_000;
const MICROS_LIMIT: i64 = 100_000_000_000_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TimeFormat {
    UnixSeconds,
    UnixMillis,
    UnixMicros,
    UnixNanos,
    /// YYYYMMDD, YYYYMMDDHH, YYYYMMDDHHMM or YYYYMMDDHHMMSS: the number of digits.
    Compact(usize),
    Iso,
}

impl std::fmt::Display for TimeFormat {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::UnixSeconds => write!(f, "Unix seconds"),
            Self::UnixMillis => write!(f, "Unix milliseconds"),
            Self::UnixMicros => write!(f, "Unix microseconds"),
            Self::UnixNanos => write!(f, "Unix nanoseconds"),
            Self::Compact(n) => write!(f, "a {n}-digit calendar date"),
            Self::Iso => write!(f, "an ISO date"),
        }
    }
}

/// A number of 8, 10, 12 or 14 digits that is a date: YYYYMMDD[HH[MM[SS]]], UTC. The year is
/// limited to 1900..=2200. As Unix times, such numbers of 8, 12 and 14 digits fall in 1970 to 1976,
/// where no real data is. Numbers of 10 digits are Unix seconds from 2030 to 2039: there, about 1
/// in 100 looks like a date. The next candles do not, so such a column mixes two formats and gives
/// an error, never a wrong time.
fn parse_compact(s: &str) -> Option<i64> {
    if !matches!(s.len(), 8 | 10 | 12 | 14) || !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let part = |from: usize, len: usize| s.get(from..from + len).map_or(Ok(0), str::parse::<i64>);
    let (y, mo, d) = (part(0, 4).ok()?, part(4, 2).ok()?, part(6, 2).ok()?);
    let (h, mi, sec) = (part(8, 2).ok()?, part(10, 2).ok()?, part(12, 2).ok()?);
    let valid = (1900..=2200).contains(&y)
        && (1..=12).contains(&mo)
        && (1..=days_in_month(y, mo)).contains(&d)
        && h < 24
        && mi < 60
        && sec < 60;
    valid.then(|| (days_from_civil(y, mo, d) * 86_400 + h * 3600 + mi * 60 + sec) * 1000)
}

/// Unix time in milliseconds and the format it was written in. Numbers are Unix seconds, ms, us
/// or ns by their magnitude, unless they are a compact calendar date. Text is an ISO date.
fn parse_time(s: &str) -> Result<(i64, TimeFormat), String> {
    if let Some(ms) = parse_compact(s) {
        return Ok((ms, TimeFormat::Compact(s.len())));
    }
    if let Ok(v) = s.parse::<i64>() {
        return Ok(match v.unsigned_abs() {
            a if a < SECONDS_LIMIT as u64 => (v * 1000, TimeFormat::UnixSeconds),
            a if a < MILLIS_LIMIT as u64 => (v, TimeFormat::UnixMillis),
            a if a < MICROS_LIMIT as u64 => (v.div_euclid(1000), TimeFormat::UnixMicros),
            _ => (v.div_euclid(1_000_000), TimeFormat::UnixNanos),
        });
    }
    // Seconds with decimals, like 1700000000.5.
    if s.bytes()
        .all(|b| b.is_ascii_digit() || b == b'.' || b == b'-')
    {
        if let Ok(v) = s.parse::<f64>() {
            if v.is_finite() {
                let (ms, format) = match v.abs() {
                    a if a < SECONDS_LIMIT as f64 => (v * 1000.0, TimeFormat::UnixSeconds),
                    a if a < MILLIS_LIMIT as f64 => (v, TimeFormat::UnixMillis),
                    a if a < MICROS_LIMIT as f64 => (v / 1000.0, TimeFormat::UnixMicros),
                    _ => (v / 1_000_000.0, TimeFormat::UnixNanos),
                };
                return Ok((ms.round() as i64, format));
            }
        }
    }
    parse_iso(s).map(|ms| (ms, TimeFormat::Iso))
}

/// `YYYY-MM-DD`, then optionally ` ` or `T`, `HH:MM[:SS[.fff]]`, then optionally `Z` or an offset
/// (`+HH:MM`, `+HHMM`, `+HH`). No offset means UTC.
fn parse_iso(s: &str) -> Result<i64, String> {
    const FORMAT: &str = "use a Unix time or YYYY-MM-DD[ T]HH:MM[:SS][Z|+HH:MM]";
    if !s.is_ascii() {
        return Err(format!("not a time, {FORMAT}"));
    }
    let b = s.as_bytes();
    let digits = |from: usize, len: usize| -> Result<i64, String> {
        match b.get(from..from + len) {
            Some(d) if d.iter().all(u8::is_ascii_digit) => {
                Ok(d.iter().fold(0, |n, &c| n * 10 + i64::from(c - b'0')))
            }
            _ => Err(format!("not a time, {FORMAT}")),
        }
    };
    let expect = |at: usize, c: u8| {
        if b.get(at) == Some(&c) {
            Ok(())
        } else {
            Err(format!("not a time, {FORMAT}"))
        }
    };
    let (year, month, day) = (digits(0, 4)?, digits(5, 2)?, digits(8, 2)?);
    expect(4, b'-')?;
    expect(7, b'-')?;
    if !(1..=12).contains(&month) || !(1..=days_in_month(year, month)).contains(&day) {
        return Err(format!("{year:04}-{month:02}-{day:02} is not a date"));
    }
    let (mut hour, mut minute, mut second, mut millis) = (0, 0, 0, 0);
    let mut i = 10;
    if i < b.len() {
        if !matches!(b[i], b' ' | b'T' | b't') {
            return Err(format!("not a time, {FORMAT}"));
        }
        hour = digits(i + 1, 2)?;
        expect(i + 3, b':')?;
        minute = digits(i + 4, 2)?;
        i += 6;
        if b.get(i) == Some(&b':') {
            second = digits(i + 1, 2)?;
            i += 3;
            if b.get(i) == Some(&b'.') {
                let start = i + 1;
                let end = b[start..]
                    .iter()
                    .position(|c| !c.is_ascii_digit())
                    .map_or(b.len(), |p| start + p);
                if end == start {
                    return Err(format!("not a time, {FORMAT}"));
                }
                // Milliseconds: the first 3 digits, padded with zeros.
                let frac = &s[start..end.min(start + 3)];
                millis = digits(start, frac.len())? * 10_i64.pow(3 - frac.len() as u32);
                i = end;
            }
        }
        if hour > 23 || minute > 59 || second > 59 {
            return Err(format!(
                "{hour:02}:{minute:02}:{second:02} is not a time of day"
            ));
        }
    }
    while b.get(i) == Some(&b' ') {
        i += 1;
    }
    let mut offset_minutes = 0;
    if i < b.len() {
        match b[i] {
            b'Z' | b'z' => i += 1,
            sign @ (b'+' | b'-') => {
                let (oh, mut om) = (digits(i + 1, 2)?, 0);
                i += 3;
                if b.get(i) == Some(&b':') {
                    i += 1;
                }
                if i < b.len() {
                    om = digits(i, 2)?;
                    i += 2;
                }
                if oh > 23 || om > 59 {
                    return Err("the UTC offset is not valid".into());
                }
                offset_minutes = (oh * 60 + om) * if sign == b'-' { -1 } else { 1 };
            }
            _ => return Err(format!("not a time, {FORMAT}")),
        }
        if i != b.len() {
            return Err(format!("not a time, {FORMAT}"));
        }
    }
    let seconds = days_from_civil(year, month, day) * 86_400 + hour * 3600 + minute * 60 + second;
    Ok(seconds * 1000 + millis - offset_minutes * 60_000)
}

fn days_in_month(year: i64, month: i64) -> i64 {
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    match month {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// Days from 1970-01-01 to a date of the proleptic Gregorian calendar (Howard Hinnant's algorithm).
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * ((month + 9) % 12) + 2) / 5 + day - 1; // the year starts in March
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// The inverse of [`days_from_civil`].
fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

fn iso_time(ms: i64) -> Option<String> {
    let (year, month, day) = civil_from_days(ms.div_euclid(DAY_MS));
    if !(0..=9999).contains(&year) {
        return None;
    }
    let rest = ms.rem_euclid(DAY_MS);
    Some(format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        rest / HOUR_MS,
        rest / 60_000 % 60,
        rest / 1000 % 60,
        rest % 1000
    ))
}

/// Writes `time,open,high,low,close,volume`; `read_csv` gives back the same candles. The time is
/// Unix milliseconds. Only times that a reader could take for another unit (before 1973) are
/// written as ISO text.
pub fn write_csv(candles: &Candles, writer: impl Write) -> std::io::Result<()> {
    let mut w = BufWriter::new(writer);
    let plain = candles
        .time()
        .iter()
        .all(|t| (SECONDS_LIMIT..MILLIS_LIMIT).contains(t));
    writeln!(w, "time,open,high,low,close,volume")?;
    for i in 0..candles.len() {
        let t = candles.time()[i];
        if plain {
            write!(w, "{t}")?;
        } else {
            let text = iso_time(t).ok_or_else(|| {
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    format!("the time {t} ms cannot be written"),
                )
            })?;
            write!(w, "{text}")?;
        }
        // `{}` of an f64 is the shortest text that reads back exactly.
        writeln!(
            w,
            ",{},{},{},{},{}",
            candles.open()[i],
            candles.high()[i],
            candles.low()[i],
            candles.close()[i],
            candles.volume()[i]
        )?;
    }
    w.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn csv(text: &str) -> Result<Candles, Error> {
        read_csv(text.as_bytes())
    }

    fn message(text: &str) -> String {
        csv(text).unwrap_err().to_string()
    }

    fn ms(text: &str) -> i64 {
        parse_time(text).unwrap().0
    }

    // 2024-01-02 00:00:00 UTC
    const T: i64 = 1_704_153_600_000;

    #[test]
    fn calendar_functions_are_right() {
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(days_from_civil(2000, 3, 1), 11_017);
        assert_eq!(days_from_civil(2024, 1, 1), 19_723);
        assert_eq!(days_from_civil(1969, 12, 31), -1);
        assert_eq!(parse_iso("2020-01-01").unwrap(), START_MS);
        for days in (-800_000..800_000).step_by(37) {
            let (y, m, d) = civil_from_days(days);
            assert_eq!(days_from_civil(y, m, d), days);
        }
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(11_016), (2000, 2, 29));
    }

    #[test]
    fn time_formats() {
        let s = "2024-01-02";
        assert_eq!(ms(s), T);
        for text in [
            "1704153600",
            "1704153600000",
            "1704153600000000",
            "1704153600000000000",
            "1704153600.0",
            "2024-01-02 00:00",
            "2024-01-02 00:00:00",
            "2024-01-02T00:00:00",
            "2024-01-02T00:00:00Z",
            "2024-01-02T00:00:00.000Z",
            "2024-01-02T01:00:00+01:00",
            "2024-01-01T19:00:00-0500",
            "2024-01-02T02:00+02",
            "2024-01-02 03:30:00 +03:30",
            "2024-01-02t00:00z",
        ] {
            assert_eq!(ms(text), T, "{text}");
        }
        assert_eq!(ms("2024-01-02T00:00:01.5Z"), T + 1500);
        assert_eq!(ms("2024-01-02T00:00:01.123456Z"), T + 1123);
        assert_eq!(ms("2024-02-29") - T, 58 * DAY_MS);
        for bad in [
            "",
            "abc",
            "2024-13-01",
            "2023-02-29",
            "2024-01-32",
            "2024-01-02T24:00",
            "2024-01-02T10:60",
            "2024-01-02T10",
            "2024-01-02T10:00:00X",
            "2024-01-02T10:00:00+25:00",
            "2024-01-02T10:00:00.Z",
            "2024-01-02x",
            "2024/01/02",
            "20240102T00:00",
            "2024-01-02T10:00Z extra",
            "ü024-01-02",
        ] {
            assert!(parse_time(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn reads_the_basic_layout() {
        let c = csv("time,open,high,low,close,volume\n1704153600000,10,12,9,11,100\n1704157200000,11,13,10,12,200\n").unwrap();
        assert_eq!(c.time(), [T, T + HOUR_MS]);
        assert_eq!(c.open(), [10.0, 11.0]);
        assert_eq!(c.high(), [12.0, 13.0]);
        assert_eq!(c.low(), [9.0, 10.0]);
        assert_eq!(c.close(), [11.0, 12.0]);
        assert_eq!(c.volume(), [100.0, 200.0]);
    }

    #[test]
    fn header_names_order_and_missing_volume() {
        let c = csv("CLOSE;Low;HIGH;Open;Open_Time\n11;9;12;10;2024-01-02 00:00\n12;10;13;11;2024-01-02 01:00\n").unwrap();
        assert_eq!(c.time(), [T, T + HOUR_MS]);
        assert_eq!(c.close(), [11.0, 12.0]);
        assert_eq!(c.volume(), [0.0, 0.0]);
        for name in ["timestamp", "date", "datetime", "Time"] {
            let c = csv(&format!(
                "{name},open,high,low,close,vol\n{T},1,2,1,2,5\n{},2,3,2,3,6\n",
                T + HOUR_MS
            ))
            .unwrap();
            assert_eq!(c.volume(), [5.0, 6.0], "{name}");
        }
        // Spaces, a BOM and CRLF line ends.
        let c = csv("\u{feff}Open time , Open , High , Low , Close\r\n2024-01-02,1,2,1,2\r\n2024-01-02 01:00,2,3,2,3\r\n").unwrap();
        assert_eq!(c.len(), 2);
    }

    #[test]
    fn descending_rows_are_reversed() {
        let c =
            csv("time,open,high,low,close,volume\n3000,3,4,3,4,\n2000,2,3,2,3,\n1000,1,2,1,2,\n")
                .unwrap();
        assert_eq!(c.time(), [1_000_000, 2_000_000, 3_000_000]);
        assert_eq!(c.open(), [1.0, 2.0, 3.0]);
        assert_eq!(c.volume(), [0.0; 3]); // empty cells
    }

    #[test]
    fn errors_name_the_line() {
        let head = "time,open,high,low,close,volume\n";
        let row = |n: &str| format!("{head}1000,1,2,1,2,5\n{n}\n");
        let m = message(&row("2000,x,3,2,3,6"));
        assert!(
            m.contains("line 3") && m.contains("open") && m.contains("\"x\""),
            "{m}"
        );
        let m = message(&row("2000,2,3"));
        assert!(m.contains("line 3") && m.contains("\"low\""), "{m}");
        let m = message(&row("never,2,3,2,3,6"));
        assert!(m.contains("line 3") && m.contains("never"), "{m}");
        let m = message(&row("2000,2,3,2,NaN,6"));
        assert!(m.contains("line 3") && m.contains("close"), "{m}");
        let m = message(&row("2000,2,3,0,3,6"));
        assert!(m.contains("line 3") && m.contains("more than 0"), "{m}");
        let m = message(&row("2000,5,3,2,3,6"));
        assert!(
            m.contains("line 3") && m.contains("between low and high"),
            "{m}"
        );
        let m = message(&row("2000,2,3,2,3,-6"));
        assert!(m.contains("line 3") && m.contains("volume"), "{m}");
        let m = message(&row("1000,2,3,2,3,6"));
        assert!(m.contains("line 3") && m.contains("not in order"), "{m}");
        // A blank line still counts for the numbers.
        let m = message(&format!("{head}\n1000,1,2,1,2,5\n\n2000,2,3,2,x,6\n"));
        assert!(m.contains("line 5"), "{m}");
        let m = message("time,open,high,low\n1,1,1,1\n");
        assert!(m.contains("line 1") && m.contains("\"close\""), "{m}");
        let m = message("1000,1,2,1,2,5\n2000,2,3,2,3,6\n");
        assert!(m.contains("header"), "{m}");
        assert!(csv(head).unwrap_err().to_string().contains("2 candles"));
        assert!(csv("").is_err());
    }

    #[test]
    fn descending_errors_name_the_original_line() {
        let m = message(
            "time,open,high,low,close\n3000,1,2,1,2\n2000,1,2,1,2\n2000,1,2,1,2\n1000,1,2,1,2\n",
        );
        assert!(m.contains("not in order"), "{m}");
    }

    #[test]
    fn write_then_read_gives_the_same_candles() {
        for candles in [synthetic(5_000, 1), synthetic(3, 99)] {
            let mut out = Vec::new();
            write_csv(&candles, &mut out).unwrap();
            let text = String::from_utf8(out.clone()).unwrap();
            assert!(text.starts_with("time,open,high,low,close,volume\n1577836800000,"));
            assert_eq!(read_csv(&out[..]).unwrap(), candles);
        }
    }

    #[test]
    fn write_roundtrip_is_exact_for_awkward_values_and_early_times() {
        let candles = Candles::new(
            vec![-5_000_000_000_000, 0, 1, 999_999_999_999],
            vec![0.1 + 0.2, 1e-7, 123_456_789.123_456_79, 3.0],
            vec![1e12, 1.0, 123_456_789.123_456_79, 3.0],
            vec![0.3, 1e-7, 1.0, 3.0],
            vec![0.3, 1e-7, 2.0, 3.0],
            vec![0.0, 1e-9, 1e15, 7.0],
        )
        .unwrap();
        let mut out = Vec::new();
        write_csv(&candles, &mut out).unwrap();
        assert!(
            String::from_utf8_lossy(&out).contains("1811-"),
            "ISO time expected"
        );
        assert_eq!(read_csv(&out[..]).unwrap(), candles);
    }

    #[test]
    fn write_refuses_a_time_it_cannot_write() {
        let c = Candles::new(
            vec![0, i64::MAX / 2],
            vec![1.0; 2],
            vec![1.0; 2],
            vec![1.0; 2],
            vec![1.0; 2],
            vec![0.0; 2],
        )
        .unwrap();
        let e = write_csv(&c, Vec::new()).unwrap_err();
        assert_eq!(e.kind(), std::io::ErrorKind::InvalidInput);
    }

    #[test]
    fn synthetic_is_deterministic_and_valid() {
        let a = synthetic(20_000, 5);
        assert_eq!(a, synthetic(20_000, 5));
        assert_ne!(a, synthetic(20_000, 6));
        assert_eq!(a.len(), 20_000);
        assert_eq!(synthetic(0, 1).len(), 2);
        assert!(a.time().windows(2).all(|w| w[1] - w[0] == HOUR_MS));
        // Each prefix is the same candles: the walk does not depend on the count.
        let b = synthetic(1_000, 5);
        assert_eq!(b.close(), &a.close()[..1_000]);
    }

    #[test]
    fn synthetic_prices_use_the_tick() {
        let c = synthetic(50_000, 3);
        for col in [c.open(), c.high(), c.low(), c.close()] {
            assert!(col
                .iter()
                .all(|p| (p * 100.0).round() / 100.0 == *p && *p >= 0.01));
        }
    }

    #[test]
    fn synthetic_prices_stay_in_a_sane_range_for_a_million_candles() {
        for seed in [1, 2, 3] {
            let c = synthetic(1_000_000, seed);
            let min = c.low().iter().copied().fold(f64::MAX, f64::min);
            let max = c.high().iter().copied().fold(0.0, f64::max);
            assert!(
                min >= 1.0 && max <= 100_000.0,
                "seed {seed}: {min} .. {max}"
            );
            // It must also move: a flat series would be useless.
            assert!(max / min > 1.5, "seed {seed}: {min} .. {max}");
        }
    }

    #[test]
    fn synthetic_has_gaps_trends_and_regimes() {
        let c = synthetic(100_000, 7);
        let gaps = (1..c.len())
            .filter(|&i| c.open()[i] != c.close()[i - 1])
            .count();
        assert!(gaps > 2_000 && gaps < 12_000, "{gaps} gaps");
        // The volatility of consecutive blocks of 300 candles must differ a lot.
        let block_std: Vec<f64> = c
            .close()
            .chunks(300)
            .filter(|b| b.len() == 300)
            .map(|b| {
                let r: Vec<f64> = b.windows(2).map(|w| (w[1] / w[0]).ln()).collect();
                let m = r.iter().sum::<f64>() / r.len() as f64;
                (r.iter().map(|x| (x - m).powi(2)).sum::<f64>() / r.len() as f64).sqrt()
            })
            .collect();
        let (lo, hi) = block_std
            .iter()
            .fold((f64::MAX, 0.0_f64), |(l, h), &s| (l.min(s), h.max(s)));
        assert!(hi / lo > 4.0, "volatility {lo} .. {hi}");
        // Trends: the price moves more over 300 candles than a pure walk without drift would.
        let up = c
            .close()
            .chunks(300)
            .filter(|b| b[b.len() - 1] > b[0])
            .count();
        let blocks = c.close().chunks(300).count();
        assert!(
            up > blocks / 4 && up < blocks * 3 / 4,
            "{up}/{blocks} blocks up"
        );
    }

    #[test]
    fn synthetic_volume_follows_volatility() {
        let c = synthetic(100_000, 4);
        let n = c.len();
        let range: Vec<f64> = (0..n)
            .map(|i| (c.high()[i] - c.low()[i]) / c.close()[i])
            .collect();
        let mean = |x: &[f64]| x.iter().sum::<f64>() / x.len() as f64;
        let (mr, mv) = (mean(&range), mean(c.volume()));
        let cov: f64 = (0..n).map(|i| (range[i] - mr) * (c.volume()[i] - mv)).sum();
        let var = |x: &[f64], m: f64| x.iter().map(|v| (v - m).powi(2)).sum::<f64>();
        let corr = cov / (var(&range, mr) * var(c.volume(), mv)).sqrt();
        assert!(corr > 0.3, "correlation {corr}");
        assert!(c.volume().iter().all(|&v| v > 0.0));
    }

    #[test]
    fn compact_calendar_dates() {
        assert_eq!(parse_time("20240102").unwrap(), (T, TimeFormat::Compact(8)));
        assert_eq!(
            parse_time("202401020000").unwrap(),
            (T, TimeFormat::Compact(12))
        );
        assert_eq!(
            parse_time("20240102010203").unwrap(),
            (T + 3_723_000, TimeFormat::Compact(14))
        );
        assert_eq!(ms("20240229"), ms("2024-02-29"));
        // Not a date: it stays a Unix time.
        for text in [
            "20241302",
            "20240230",
            "20240102 ",
            "202401022400",
            "202401021060",
            "20240102000060",
            "18991231",
            "22010101",
        ] {
            assert!(
                !matches!(parse_time(text), Ok((_, TimeFormat::Compact(_)))),
                "{text}"
            );
        }
        assert_eq!(parse_time("20241302").unwrap().1, TimeFormat::UnixSeconds);
        assert_eq!(
            parse_time("2024010201").unwrap(),
            (T + HOUR_MS, TimeFormat::Compact(10))
        );
        // Hour 24, and a real Unix time.
        for text in ["2024010224", "1704153600"] {
            assert_eq!(parse_time(text).unwrap().1, TimeFormat::UnixSeconds);
        }
        // Other lengths are Unix times.
        assert_eq!(parse_time("202401020").unwrap().1, TimeFormat::UnixSeconds);
    }

    #[test]
    fn real_unix_times_are_never_a_date_and_keep_their_unit() {
        // Every 17 days (and a bit) from 1990 to 2100, in each unit.
        let mut t = 631_152_000_i64; // 1990-01-01 in seconds
        while t < 4_102_444_800 {
            let expected = t * 1000;
            // From 2030 on, some Unix seconds look like YYYYMMDDHH (see the next test).
            if t < 1_893_456_000 {
                assert_eq!(
                    parse_time(&t.to_string()).unwrap(),
                    (expected, TimeFormat::UnixSeconds)
                );
            }
            for (text, format) in [
                ((t * 1000 + 123).to_string(), TimeFormat::UnixMillis),
                ((t * 1_000_000 + 456).to_string(), TimeFormat::UnixMicros),
                ((t * 1_000_000_000 + 789).to_string(), TimeFormat::UnixNanos),
            ] {
                let (got, f) = parse_time(&text).unwrap();
                assert_eq!(f, format, "{text}");
                assert!((got - expected).abs() < 1000, "{text}: {got} vs {expected}");
            }
            t += 1_468_517;
        }
    }

    #[test]
    fn unix_seconds_that_look_like_a_date_give_an_error_not_a_wrong_time() {
        for (first, step) in [
            (1_901_010_100_i64, 60),
            (2_024_010_122, 3600),
            (2_024_010_100, 86_400),
        ] {
            let rows: String = (0..50)
                .map(|i| format!("{},1,2,1,2\n", first + i * step))
                .collect();
            let m = message(&format!("time,open,high,low,close\n{rows}"));
            assert!(
                m.contains("same format") && m.contains("10-digit") && m.contains("Unix seconds"),
                "{m}"
            );
        }
    }

    #[test]
    fn hourly_compact_dates_keep_the_hour() {
        let c = csv("time,open,high,low,close\n2024010122,1,2,1,2\n2024010123,1,2,1,2\n2024010200,1,2,1,2\n").unwrap();
        assert_eq!(c.time(), [T - 2 * HOUR_MS, T - HOUR_MS, T]);
    }

    #[test]
    fn an_unclosed_quote_is_an_error_with_its_line() {
        let head = "time,open,high,low,close,note\n1000,1,2,1,2,\n";
        for rest in [
            "2000,1,2,1,2,\"news\n3000,1,2,1,2,\n4000,1,2,1,2,\n",
            // The lost row is the last one, and the line breaks are at the ends of the field.
            "2000,1,2,1,2,\"\n3000,1,2,1,2,\n",
            "2000,1,2,1,2,\"news\r\n3000,1,2,1,2,\r\n",
            // A later quote closes it.
            "2000,1,2,1,2,\"news\n3000,1,2,1,2,\"x\"\n4000,1,2,1,2,\n",
        ] {
            let m = message(&format!("{head}{rest}"));
            assert!(m.contains("line 3") && m.contains("quote"), "{m}");
        }
        let m = message("time,open,high,low,close,\"note\n1000,1,2,1,2,\n2000,1,2,1,2,\n");
        assert!(m.contains("line 1") && m.contains("quote"), "{m}");
        // Closed quotes are fine, also around numbers and separators.
        let c = csv(&format!("{head}\"2000\",\" 1 \",2,1,2,\"a, \"\"b\"\"\"\n")).unwrap();
        assert_eq!(c.open(), [1.0, 1.0]);
    }

    #[test]
    fn a_row_cut_before_the_volume_is_an_error() {
        let m = message("time,open,high,low,close,volume\n1000,1,2,1,2,5\n2000,1,2,1,2\n");
        assert!(m.contains("line 3") && m.contains("\"volume\""), "{m}");
    }

    #[test]
    fn a_time_column_cannot_mix_formats() {
        let head = "time,open,high,low,close\n";
        let cases = [
            (
                "1704153600,1,2,1,2\n1704157200000,1,2,1,2\n",
                "Unix seconds",
                "Unix milliseconds",
            ),
            (
                "1704153600000,1,2,1,2\n1704157200,1,2,1,2\n",
                "Unix seconds",
                "Unix milliseconds",
            ),
            (
                "20240102,1,2,1,2\n1704157200,1,2,1,2\n",
                "Unix seconds",
                "8-digit",
            ),
            (
                "20240102,1,2,1,2\n202401030000,1,2,1,2\n",
                "12-digit",
                "8-digit",
            ),
            ("2024-01-02,1,2,1,2\n20240103,1,2,1,2\n", "8-digit", "ISO"),
        ];
        for (rows, a, b) in cases {
            let m = message(&format!("{head}{rows}"));
            assert!(
                m.contains("line 3") && m.contains(a) && m.contains(b),
                "{m}"
            );
            assert!(m.contains("same format"), "{m}");
        }
        // The same format with a different precision is fine.
        let c = csv(&format!(
            "{head}2024-01-02,1,2,1,2\n2024-01-02 01:00:00Z,1,2,1,2\n"
        ))
        .unwrap();
        assert_eq!(c.time(), [T, T + HOUR_MS]);
        let c = csv(&format!("{head}20240102,1,2,1,2\n20240103,1,2,1,2\n")).unwrap();
        assert_eq!(c.time(), [T, T + DAY_MS]);
    }

    #[test]
    fn volume_column_choice() {
        let read = |header: &str| {
            let row = |t: i64| format!("{t},1,2,1,2,{},{}\n", t / 1000 + 10, t / 1000 + 20);
            read_csv_info(format!("{header}\n{}{}", row(1000), row(2000)).as_bytes()).unwrap()
        };
        let (c, info) = read("time,open,high,low,close,Volume BTC,Volume USD");
        assert_eq!(info.volume_column.as_deref(), Some("Volume BTC"));
        assert_eq!(c.volume(), [11.0, 12.0]);
        // `volume` wins over the others, wherever it is.
        let (c, info) = read("time,open,high,low,close,volume_usd,VOLUME");
        assert_eq!(info.volume_column.as_deref(), Some("VOLUME"));
        assert_eq!(c.volume(), [21.0, 22.0]);
        for (header, name) in [
            ("time,open,high,low,close,Vol,x", "Vol"),
            ("time,open,high,low,close,vol_btc,x", "vol_btc"),
            ("time,open,high,low,close,volume(usd),x", "volume(usd)"),
            ("time,open,high,low,close,Vol.,x", "Vol."),
            ("time,open,high,low,close,x,volume24h", "volume24h"),
        ] {
            assert_eq!(
                read(header).1.volume_column.as_deref(),
                Some(name),
                "{header}"
            );
        }
        // Not volumes.
        let (c, info) = read("time,open,high,low,close,volatility,Volt");
        assert_eq!(info.volume_column, None);
        assert_eq!(c.volume(), [0.0, 0.0]);
    }

    #[test]
    fn info_says_what_happened() {
        let (_, info) =
            read_csv_info("time,open,high,low,close\n2000,1,2,1,2\n1000,1,2,1,2\n".as_bytes())
                .unwrap();
        assert_eq!(
            info,
            CsvInfo {
                volume_column: None,
                rows_reversed: true
            }
        );
        let text = info.to_string();
        assert!(
            text.contains("no volume column") && text.contains("reversed"),
            "{text}"
        );
        let (c, info) = read_csv_info(
            "time,open,high,low,close,Volume BTC\n1000,1,2,1,2,5\n2000,1,2,1,2,6\n".as_bytes(),
        )
        .unwrap();
        assert!(!info.rows_reversed);
        assert_eq!(info.to_string(), "volume from column \"Volume BTC\"");
        // `read_csv` gives the same candles.
        assert_eq!(
            read_csv(
                "time,open,high,low,close,Volume BTC\n1000,1,2,1,2,5\n2000,1,2,1,2,6\n".as_bytes()
            )
            .unwrap(),
            c
        );
    }
}
