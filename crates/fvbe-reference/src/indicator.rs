//! Indicators, straight from SPEC section 6. `value` sees only the candles `0..=t`,
//! so a value can never depend on the future. Every call starts again from candle 0.
use fvbe_engine::{Candles, Indicator};

/// The candles `0..=t` and nothing after them.
pub struct History<'a> {
    high: &'a [f64],
    low: &'a [f64],
    close: &'a [f64],
    volume: &'a [f64],
}

impl<'a> History<'a> {
    pub fn upto(candles: &'a Candles, t: usize) -> Self {
        let end = t + 1;
        Self {
            high: &candles.high()[..end],
            low: &candles.low()[..end],
            close: &candles.close()[..end],
            volume: &candles.volume()[..end],
        }
    }
}

/// Value of the indicator at the last candle of the history. NaN during warm-up.
pub fn value(indicator: &Indicator, h: &History) -> f64 {
    match *indicator {
        Indicator::Sma { period } => window_mean(h.close, period as usize),
        Indicator::VolumeSma { period } => window_mean(h.volume, period as usize),
        Indicator::Ema { period } => last(&ema_series(h.close, period as usize)),
        Indicator::Rsi { period } => rsi(h.close, period as usize),
        Indicator::Atr { period } => atr(h, period as usize),
        Indicator::Roc { period } => roc(h.close, period as usize),
        Indicator::StochK { period } => stoch_k(h, period as usize),
        Indicator::BollingerUpper { period, mult } => {
            bollinger(h.close, period as usize, mult, 1.0)
        }
        Indicator::BollingerLower { period, mult } => {
            bollinger(h.close, period as usize, mult, -1.0)
        }
        Indicator::MacdLine { fast, slow } => {
            last(&macd_line(h.close, fast as usize, slow as usize))
        }
        Indicator::MacdSignal { fast, slow, signal } => {
            let line = macd_line(h.close, fast as usize, slow as usize);
            last(&ema_series(&line, signal as usize))
        }
        Indicator::DonchianHigh { period } => {
            donchian(h.high, period as usize, f64::NEG_INFINITY, f64::max)
        }
        Indicator::DonchianLow { period } => {
            donchian(h.low, period as usize, f64::INFINITY, f64::min)
        }
    }
}

fn last(series: &[f64]) -> f64 {
    series[series.len() - 1]
}

/// SPEC section 1: values that differ only by rounding are equal.
pub fn equal(a: f64, b: f64) -> bool {
    (a - b).abs() <= 5e-10 * (a.abs() + b.abs())
}

/// The last `p` values, or `None` while there are fewer than `p`.
fn window(x: &[f64], p: usize) -> Option<&[f64]> {
    (x.len() >= p).then(|| &x[x.len() - p..])
}

/// Mean of a window. A flat window gives exactly its value: `sum / len` can be off by
/// one bit, and that would make false crossings on flat prices (SPEC section 6).
fn mean(w: &[f64]) -> f64 {
    if w.iter().all(|&v| v == w[0]) {
        return w[0];
    }
    w.iter().sum::<f64>() / w.len() as f64
}

fn population_std(w: &[f64]) -> f64 {
    let m = mean(w);
    let variance = w.iter().map(|&v| (v - m) * (v - m)).sum::<f64>() / w.len() as f64;
    variance.sqrt()
}

fn window_mean(x: &[f64], p: usize) -> f64 {
    window(x, p).map_or(f64::NAN, mean)
}

/// EMA of every index. The first value is at `first + p - 1`, where `first` is the first
/// index that is not NaN. The seed is the mean of the first `p` values.
fn ema_series(x: &[f64], p: usize) -> Vec<f64> {
    let mut out = vec![f64::NAN; x.len()];
    let Some(first) = x.iter().position(|v| !v.is_nan()) else {
        return out;
    };
    if x.len() < first + p {
        return out;
    }
    let seed = first + p - 1;
    let mut e = mean(&x[first..=seed]);
    out[seed] = e;
    let k = 2.0 / (p as f64 + 1.0);
    for i in seed + 1..x.len() {
        // With p = 1, k = 1 and the formula is not exact in floating point: a window
        // of one value must give that value (SPEC section 6, numeric equality).
        e = if p == 1 { x[i] } else { e + k * (x[i] - e) };
        out[i] = e;
    }
    out
}

fn macd_line(close: &[f64], fast: usize, slow: usize) -> Vec<f64> {
    let fast = ema_series(close, fast);
    let slow = ema_series(close, slow);
    // A zero in mathematics must be exactly 0: the equality of section 1 is tiny near 0.
    (0..close.len())
        .map(|i| {
            if equal(fast[i], slow[i]) {
                0.0
            } else {
                fast[i] - slow[i]
            }
        })
        .collect()
}

fn rsi(close: &[f64], p: usize) -> f64 {
    if close.len() <= p {
        return f64::NAN;
    }
    let gain = |i: usize| (close[i] - close[i - 1]).max(0.0);
    let loss = |i: usize| (close[i - 1] - close[i]).max(0.0);
    let pf = p as f64;
    let mut avg_gain = (1..=p).map(gain).sum::<f64>() / pf;
    let mut avg_loss = (1..=p).map(loss).sum::<f64>() / pf;
    for i in p + 1..close.len() {
        avg_gain = (avg_gain * (pf - 1.0) + gain(i)) / pf;
        avg_loss = (avg_loss * (pf - 1.0) + loss(i)) / pf;
    }
    if avg_gain + avg_loss == 0.0 {
        50.0
    } else {
        100.0 * avg_gain / (avg_gain + avg_loss)
    }
}

fn atr(h: &History, p: usize) -> f64 {
    let n = h.close.len();
    if n < p {
        return f64::NAN;
    }
    let tr = |i: usize| {
        let range = h.high[i] - h.low[i];
        if i == 0 {
            return range;
        }
        let prev = h.close[i - 1];
        range
            .max((h.high[i] - prev).abs())
            .max((h.low[i] - prev).abs())
    };
    let pf = p as f64;
    let mut atr = (0..p).map(tr).sum::<f64>() / pf;
    for i in p..n {
        atr = (atr * (pf - 1.0) + tr(i)) / pf;
    }
    atr
}

fn roc(close: &[f64], p: usize) -> f64 {
    let n = close.len();
    if n <= p {
        return f64::NAN;
    }
    100.0 * (close[n - 1] / close[n - 1 - p] - 1.0)
}

fn stoch_k(h: &History, p: usize) -> f64 {
    let (Some(highs), Some(lows)) = (window(h.high, p), window(h.low, p)) else {
        return f64::NAN;
    };
    let hh = highs.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let ll = lows.iter().copied().fold(f64::INFINITY, f64::min);
    if hh == ll {
        return 50.0;
    }
    100.0 * (last(h.close) - ll) / (hh - ll)
}

fn bollinger(close: &[f64], p: usize, mult: f64, sign: f64) -> f64 {
    match window(close, p) {
        Some(w) => mean(w) + sign * mult * population_std(w),
        None => f64::NAN,
    }
}

/// Extreme of the `p` candles before the last one: the current candle is not included.
fn donchian(x: &[f64], p: usize, start: f64, pick: fn(f64, f64) -> f64) -> f64 {
    let n = x.len();
    if n <= p {
        return f64::NAN;
    }
    x[n - 1 - p..n - 1].iter().copied().fold(start, pick)
}

#[cfg(test)]
mod tests {
    use super::*;

    // (open, high, low, close, volume). Closes 10 12 11 13 12 14.
    const ROWS: [(f64, f64, f64, f64, f64); 6] = [
        (10.0, 11.0, 9.0, 10.0, 100.0),
        (10.0, 13.0, 9.0, 12.0, 200.0),
        (12.0, 13.0, 10.0, 11.0, 300.0),
        (11.0, 14.0, 10.0, 13.0, 400.0),
        (13.0, 14.0, 11.0, 12.0, 500.0),
        (12.0, 15.0, 11.0, 14.0, 600.0),
    ];

    fn candles(rows: &[(f64, f64, f64, f64, f64)]) -> Candles {
        let col = |f: fn(&(f64, f64, f64, f64, f64)) -> f64| rows.iter().map(f).collect::<Vec<_>>();
        Candles::new(
            (0..rows.len() as i64).map(|i| i * 3_600_000).collect(),
            col(|r| r.0),
            col(|r| r.1),
            col(|r| r.2),
            col(|r| r.3),
            col(|r| r.4),
        )
        .unwrap()
    }

    fn at(rows: &[(f64, f64, f64, f64, f64)], ind: Indicator, t: usize) -> f64 {
        let c = candles(rows);
        value(&ind, &History::upto(&c, t))
    }

    fn check(ind: Indicator, t: usize, expected: f64) {
        let got = at(&ROWS, ind, t);
        assert!(
            (got - expected).abs() < 1e-9,
            "{ind:?} at {t}: got {got}, expected {expected}"
        );
    }

    fn nan(ind: Indicator, t: usize) {
        let got = at(&ROWS, ind, t);
        assert!(got.is_nan(), "{ind:?} at {t}: got {got}, expected NaN");
    }

    #[test]
    fn sma_and_volume_sma() {
        nan(Indicator::Sma { period: 3 }, 1);
        check(Indicator::Sma { period: 3 }, 2, 11.0);
        check(Indicator::Sma { period: 3 }, 5, 13.0);
        nan(Indicator::VolumeSma { period: 3 }, 1);
        check(Indicator::VolumeSma { period: 3 }, 2, 200.0);
        check(Indicator::VolumeSma { period: 3 }, 5, 500.0);
    }

    #[test]
    fn ema() {
        let e = Indicator::Ema { period: 3 };
        nan(e, 1);
        check(e, 2, 11.0); // seed: SMA of 10 12 11
        check(e, 3, 12.0); // 11 + 0.5 * (13 - 11)
        check(e, 4, 12.0);
        check(e, 5, 13.0);
    }

    #[test]
    fn rsi() {
        let r = Indicator::Rsi { period: 3 };
        nan(r, 2);
        // Changes +2 -1 +2 -1 +2. Seed: gain 4/3, loss 1/3.
        check(r, 3, 80.0);
        // gain (4/3 * 2 + 0) / 3 = 8/9, loss (1/3 * 2 + 1) / 3 = 5/9.
        check(r, 4, 100.0 * 8.0 / 13.0);
        // gain (8/9 * 2 + 2) / 3 = 34/27, loss (5/9 * 2 + 0) / 3 = 10/27.
        check(r, 5, 100.0 * 34.0 / 44.0);
    }

    #[test]
    fn rsi_without_changes_is_50() {
        let flat = [(5.0, 5.0, 5.0, 5.0, 1.0); 5];
        assert_eq!(at(&flat, Indicator::Rsi { period: 3 }, 4), 50.0);
    }

    #[test]
    fn atr() {
        let a = Indicator::Atr { period: 3 };
        nan(a, 1);
        // tr = 2 4 3 4 3 4. Seed at 2: 9/3.
        check(a, 2, 3.0);
        check(a, 3, 10.0 / 3.0);
        check(a, 4, 29.0 / 9.0);
        check(a, 5, 94.0 / 27.0);
    }

    #[test]
    fn roc() {
        let r = Indicator::Roc { period: 3 };
        nan(r, 2);
        check(r, 3, 30.0); // 13 / 10
        check(r, 5, 100.0 * (14.0 / 11.0 - 1.0));
    }

    #[test]
    fn stoch_k() {
        let s = Indicator::StochK { period: 3 };
        nan(s, 1);
        // Candles 3..=5: highest high 15, lowest low 10, close 14.
        check(s, 5, 80.0);
        // Candles 0..=2: HH 13, LL 9, close 11.
        check(s, 2, 100.0 * 2.0 / 4.0);
        let flat = [(5.0, 5.0, 5.0, 5.0, 1.0); 4];
        assert_eq!(at(&flat, s, 3), 50.0);
    }

    #[test]
    fn bollinger() {
        // Window 13 12 14: mean 13, population variance 2/3.
        let std = (2.0f64 / 3.0).sqrt();
        check(
            Indicator::BollingerUpper {
                period: 3,
                mult: 2.0,
            },
            5,
            13.0 + 2.0 * std,
        );
        check(
            Indicator::BollingerLower {
                period: 3,
                mult: 2.0,
            },
            5,
            13.0 - 2.0 * std,
        );
        nan(
            Indicator::BollingerUpper {
                period: 3,
                mult: 2.0,
            },
            1,
        );
    }

    #[test]
    fn macd() {
        let line = Indicator::MacdLine { fast: 2, slow: 3 };
        nan(line, 1);
        // EMA(2): 11 at 1 and 2, then 37/3, 109/9, 361/27. EMA(3): 11 12 12 13 from 2.
        check(line, 2, 0.0);
        check(line, 3, 1.0 / 3.0);
        check(line, 4, 1.0 / 9.0);
        check(line, 5, 10.0 / 27.0);
        let sig = Indicator::MacdSignal {
            fast: 2,
            slow: 3,
            signal: 2,
        };
        nan(sig, 2);
        check(sig, 3, 1.0 / 6.0); // seed: mean of 0 and 1/3
        check(sig, 4, 7.0 / 54.0); // 1/6 + 2/3 * (1/9 - 1/6)
        check(sig, 5, 7.0 / 54.0 + 2.0 / 3.0 * (10.0 / 27.0 - 7.0 / 54.0));
    }

    #[test]
    fn donchian_leaves_out_the_current_candle() {
        let hi = Indicator::DonchianHigh { period: 3 };
        let lo = Indicator::DonchianLow { period: 3 };
        nan(hi, 2);
        nan(lo, 2);
        check(hi, 3, 13.0); // highs of 0..=2: 11 13 13
        check(lo, 3, 9.0); // lows of 0..=2: 9 9 10
        check(hi, 5, 14.0); // highs of 2..=4: 13 14 14
        check(lo, 5, 10.0); // lows of 2..=4: 10 10 11
    }

    #[test]
    fn flat_prices_are_exact() {
        let flat = [(0.1, 0.1, 0.1, 0.1, 0.1); 8];
        for ind in [
            Indicator::Sma { period: 3 },
            Indicator::VolumeSma { period: 3 },
            Indicator::Ema { period: 3 },
            Indicator::Ema { period: 1 },
            Indicator::BollingerUpper {
                period: 3,
                mult: 2.0,
            },
            Indicator::BollingerLower {
                period: 3,
                mult: 2.0,
            },
        ] {
            assert_eq!(at(&flat, ind, 7), 0.1, "{ind:?}");
        }
    }

    #[test]
    fn ema_with_period_one_is_the_close() {
        let rows = [
            (100.1, 100.1, 100.1, 100.1, 1.0),
            (99.9, 99.9, 99.9, 99.9, 1.0),
            (100.3, 100.3, 100.3, 100.3, 1.0),
        ];
        assert_eq!(at(&rows, Indicator::Ema { period: 1 }, 2), 100.3);
    }

    #[test]
    fn macd_line_is_exactly_zero_when_the_emas_are_equal() {
        let flat = |c: f64| (c, c, c, c, 1.0);
        let rows = [flat(10.04), flat(10.12), flat(10.08)];
        let m = Indicator::MacdLine { fast: 2, slow: 3 };
        assert_eq!(at(&rows, m, 2), 0.0);
    }
}
