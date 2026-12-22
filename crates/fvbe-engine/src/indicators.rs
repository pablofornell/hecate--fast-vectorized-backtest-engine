//! Indicator columns (SPEC section 6). Each one is O(n) for every period.
use crate::signals::equal;
use crate::{Candles, Control, Error, Indicator, Level, Operand, Rule, Strategy};
use rayon::prelude::*;
use std::collections::{HashMap, HashSet};
use std::mem::{discriminant, size_of, Discriminant};
use std::ops::Range;

type Key = (Discriminant<Indicator>, [u64; 3]);

fn key(indicator: &Indicator) -> Key {
    use Indicator::*;
    let parameters = match *indicator {
        Sma { period }
        | Ema { period }
        | Rsi { period }
        | Atr { period }
        | Roc { period }
        | StochK { period }
        | DonchianHigh { period }
        | DonchianLow { period }
        | VolumeSma { period } => [period as u64, 0, 0],
        BollingerUpper { period, mult } | BollingerLower { period, mult } => {
            [period as u64, mult.to_bits(), 0]
        }
        MacdLine { fast, slow } => [fast as u64, slow as u64, 0],
        MacdSignal { fast, slow, signal } => [fast as u64, slow as u64, signal as u64],
    };
    (discriminant(indicator), parameters)
}

/// All the different indicators of a batch, each calculated once. One flat
/// buffer, one column of `n` values after the other.
pub(crate) struct Indicators {
    n: usize,
    columns: HashMap<Key, usize>,
    values: Vec<f64>,
}

impl Indicators {
    /// The memory limit must be checked before, with [`groups`].
    pub fn compute(
        candles: &Candles,
        strategies: &[Strategy],
        control: &Control,
    ) -> Result<Self, Error> {
        let mut columns = HashMap::new();
        let mut distinct = Vec::new();
        for_each_indicator(strategies, &mut |indicator| {
            columns.entry(key(&indicator)).or_insert_with(|| {
                distinct.push(indicator);
                distinct.len() - 1
            });
        });

        let n = candles.len();
        let mut values = vec![0.0; distinct.len() * n];
        values
            .par_chunks_exact_mut(n)
            .zip(&distinct)
            .try_for_each(|(out, indicator)| {
                if control.is_cancelled() {
                    return Err(Error::Cancelled);
                }
                compute(indicator, candles, out);
                Ok(())
            })?;
        Ok(Self { n, columns, values })
    }

    /// The indicator must come from the strategies given to [`Self::compute`].
    pub fn column(&self, indicator: &Indicator) -> &[f64] {
        let start = self.columns[&key(indicator)] * self.n;
        &self.values[start..start + self.n]
    }
}

/// Consecutive groups of strategies whose indicators fit in `limit` bytes.
/// The groups do not change the results: each column is the same in every group.
pub(crate) fn groups(
    strategies: &[Strategy],
    n: usize,
    limit: usize,
) -> Result<Vec<Range<usize>>, Error> {
    let column = n * size_of::<f64>();
    let fit = limit / column;
    let mut groups = Vec::new();
    let mut start = 0;
    let mut keys = HashSet::new();
    for (i, strategy) in strategies.iter().enumerate() {
        let mut own = HashSet::new();
        for_each_indicator(std::slice::from_ref(strategy), &mut |indicator| {
            own.insert(key(&indicator));
        });
        if own.len() > fit {
            return Err(Error::Memory {
                needed: own.len().saturating_mul(column),
                limit,
            });
        }
        if keys.len() + own.difference(&keys).count() > fit {
            groups.push(start..i);
            start = i;
            keys.clear();
        }
        keys.extend(own);
    }
    groups.push(start..strategies.len());
    Ok(groups)
}

fn for_each_indicator(strategies: &[Strategy], visit: &mut impl FnMut(Indicator)) {
    fn rule(r: &Rule, visit: &mut impl FnMut(Indicator)) {
        match r {
            Rule::All(rules) | Rule::Any(rules) => rules.iter().for_each(|r| rule(r, visit)),
            Rule::Is(a, _, b) => {
                for operand in [a, b] {
                    if let Operand::Indicator(i) = operand {
                        visit(*i);
                    }
                }
            }
        }
    }
    for side in strategies
        .iter()
        .flat_map(|s| [&s.long, &s.short])
        .flatten()
    {
        rule(&side.entry, visit);
        if let Some(exit) = &side.exit {
            rule(exit, visit);
        }
        for level in [side.stop, side.target].into_iter().flatten() {
            if let Level::Atr { period, .. } = level {
                visit(Indicator::Atr { period });
            }
        }
    }
}

fn compute(indicator: &Indicator, candles: &Candles, out: &mut [f64]) {
    use Indicator::*;
    let (high, low, close) = (candles.high(), candles.low(), candles.close());
    match *indicator {
        Sma { period } => sma(close, period as usize, out),
        VolumeSma { period } => sma(candles.volume(), period as usize, out),
        Ema { period } => ema(close, period as usize, out),
        Rsi { period } => rsi(close, period as usize, out),
        Atr { period } => atr(high, low, close, period as usize, out),
        Roc { period } => {
            let p = period as usize;
            warm_up(out, p);
            for t in p..close.len() {
                out[t] = 100.0 * (close[t] / close[t - p] - 1.0);
            }
        }
        StochK { period } => stoch_k(high, low, close, period as usize, out),
        BollingerUpper { period, mult } => bollinger(close, period as usize, mult, out),
        BollingerLower { period, mult } => bollinger(close, period as usize, -mult, out),
        MacdLine { fast, slow } => macd_line(close, fast as usize, slow as usize, out),
        MacdSignal { fast, slow, signal } => {
            let mut line = vec![0.0; close.len()];
            macd_line(close, fast as usize, slow as usize, &mut line);
            let first = slow as usize - 1;
            warm_up(out, first);
            if first < line.len() {
                ema(&line[first..], signal as usize, &mut out[first..]);
            }
        }
        DonchianHigh { period } => donchian(high, period as usize, f64::max, out),
        DonchianLow { period } => donchian(low, period as usize, f64::min, out),
    }
}

/// The first `count` values do not exist.
fn warm_up(out: &mut [f64], count: usize) {
    let count = count.min(out.len());
    out[..count].fill(f64::NAN);
}

/// Folds each window of `p` values in O(1) per value, with no subtraction and
/// so with no drift. The data is cut in blocks of `p`: a window is the end of
/// one block plus the start of the next one.
fn windows<S: Copy>(
    x: &[f64],
    p: usize,
    out: &mut [f64],
    first: impl Fn(f64) -> S,
    push: impl Fn(S, f64) -> S,
    merge: impl Fn(S, S) -> S,
    finish: impl Fn(S) -> f64,
) {
    warm_up(out, p - 1);
    if x.len() < p {
        return;
    }
    // ends[j] = fold of the previous block from position j to its end.
    let mut ends = vec![first(x[0]); p];
    for (b, block) in x.chunks(p).enumerate() {
        let out = &mut out[b * p..];
        let mut start = first(block[0]);
        for (j, &v) in block.iter().enumerate() {
            if j > 0 {
                start = push(start, v);
            }
            if j == p - 1 {
                out[j] = finish(start);
            } else if b > 0 {
                out[j] = finish(merge(ends[j + 1], start));
            }
        }
        if block.len() == p {
            let mut end = first(block[p - 1]);
            ends[p - 1] = end;
            for j in (0..p - 1).rev() {
                end = push(end, block[j]);
                ends[j] = end;
            }
        }
    }
}

/// A window of equal values has exactly that mean, without rounding.
fn fix_flat_windows(x: &[f64], p: usize, out: &mut [f64]) {
    let mut equal = 0;
    for t in 0..x.len() {
        equal = if t > 0 && x[t] == x[t - 1] {
            equal + 1
        } else {
            1
        };
        if equal >= p {
            out[t] = x[t];
        }
    }
}

fn sma(x: &[f64], p: usize, out: &mut [f64]) {
    let add = |a: f64, b: f64| a + b;
    windows(x, p, out, |v| v, add, add, |sum| sum / p as f64);
    fix_flat_windows(x, p, out);
}

/// `mult` is negative for the lower band.
fn bollinger(x: &[f64], p: usize, mult: f64, out: &mut [f64]) {
    // Count, mean and sum of squared deviations (Welford): no cancellation
    // when the deviation is small compared with the price.
    type Stats = (f64, f64, f64);
    let push = |(n, mean, m2): Stats, v: f64| {
        let n = n + 1.0;
        let delta = v - mean;
        let mean = mean + delta / n;
        (n, mean, m2 + delta * (v - mean))
    };
    let merge = |a: Stats, b: Stats| {
        let n = a.0 + b.0;
        let delta = b.1 - a.1;
        let m2 = a.2 + b.2 + delta * delta * (a.0 * b.0 / n);
        (n, a.1 + delta * b.0 / n, m2)
    };
    let mut deviation = vec![0.0; x.len()];
    windows(
        x,
        p,
        &mut deviation,
        |v| (1.0, v, 0.0),
        push,
        merge,
        |s| (s.2 / p as f64).sqrt(),
    );
    sma(x, p, out);
    for (o, d) in out.iter_mut().zip(&deviation) {
        *o += mult * d;
    }
    fix_flat_windows(x, p, out);
}

fn ema(x: &[f64], p: usize, out: &mut [f64]) {
    if p == 1 {
        // The formula gives the value itself, but with a rounding error.
        out.copy_from_slice(x);
        return;
    }
    warm_up(out, p - 1);
    if x.len() < p {
        return;
    }
    let flat = x[..p].iter().all(|v| *v == x[0]);
    let mut e = if flat {
        x[0]
    } else {
        x[..p].iter().sum::<f64>() / p as f64
    };
    out[p - 1] = e;
    let k = 2.0 / (p as f64 + 1.0);
    for t in p..x.len() {
        e += k * (x[t] - e);
        out[t] = e;
    }
}

fn macd_line(close: &[f64], fast: usize, slow: usize, out: &mut [f64]) {
    let mut slow_ema = vec![0.0; close.len()];
    ema(close, slow, &mut slow_ema);
    ema(close, fast, out);
    for (o, s) in out.iter_mut().zip(&slow_ema) {
        // Equal EMAs give 0, not a rounding error: near 0 the equality of
        // the signals has no margin.
        *o = if equal(*o, *s) { 0.0 } else { *o - s };
    }
}

fn rsi(close: &[f64], p: usize, out: &mut [f64]) {
    warm_up(out, p);
    if close.len() <= p {
        return;
    }
    let period = p as f64;
    let (mut gain, mut loss) = (0.0, 0.0);
    for t in 1..close.len() {
        let change = close[t] - close[t - 1];
        let (up, down) = (change.max(0.0), (-change).max(0.0));
        if t <= p {
            gain += up;
            loss += down;
            if t < p {
                continue;
            }
            gain /= period;
            loss /= period;
        } else {
            gain = (gain * (period - 1.0) + up) / period;
            loss = (loss * (period - 1.0) + down) / period;
        }
        let sum = gain + loss;
        // Divide first: the result is then exactly 100 when there is no loss.
        out[t] = if sum == 0.0 {
            50.0
        } else {
            100.0 * (gain / sum)
        };
    }
}

fn atr(high: &[f64], low: &[f64], close: &[f64], p: usize, out: &mut [f64]) {
    warm_up(out, p - 1);
    let period = p as f64;
    let mut average = 0.0;
    for t in 0..close.len() {
        let mut range = high[t] - low[t];
        if t > 0 {
            let previous = close[t - 1];
            range = range
                .max((high[t] - previous).abs())
                .max((low[t] - previous).abs());
        }
        if t < p {
            average += range;
            if t < p - 1 {
                continue;
            }
            average /= period;
        } else {
            average = (average * (period - 1.0) + range) / period;
        }
        out[t] = average;
    }
}

fn extreme(x: &[f64], p: usize, pick: fn(f64, f64) -> f64, out: &mut [f64]) {
    windows(x, p, out, |v| v, pick, pick, |v| v);
}

fn stoch_k(high: &[f64], low: &[f64], close: &[f64], p: usize, out: &mut [f64]) {
    let mut lowest = vec![0.0; low.len()];
    extreme(low, p, f64::min, &mut lowest);
    extreme(high, p, f64::max, out);
    for t in (p - 1).min(out.len())..out.len() {
        let range = out[t] - lowest[t];
        out[t] = if range == 0.0 {
            50.0
        } else {
            100.0 * ((close[t] - lowest[t]) / range)
        };
    }
}

fn donchian(x: &[f64], p: usize, pick: fn(f64, f64) -> f64, out: &mut [f64]) {
    // The window ends at the previous candle.
    let last = x.len() - 1;
    out[0] = f64::NAN;
    extreme(&x[..last], p, pick, &mut out[1..]);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{candles, closes, wave};
    use Indicator::*;

    const NAN: f64 = f64::NAN;

    fn column(candles: &Candles, indicator: Indicator) -> Vec<f64> {
        let mut out = vec![0.0; candles.len()];
        compute(&indicator, candles, &mut out);
        out
    }

    #[track_caller]
    fn check(actual: &[f64], expected: &[f64]) {
        assert_eq!(actual.len(), expected.len());
        for (t, (a, e)) in actual.iter().zip(expected).enumerate() {
            let same = (a.is_nan() && e.is_nan()) || (a - e).abs() <= 1e-9 * e.abs().max(1.0);
            assert!(same, "t = {t}: {a} is not {e}");
        }
    }

    #[test]
    fn averages() {
        let c = closes(&[1.0, 2.0, 6.0, 3.0, 9.0]);
        check(
            &column(&c, Sma { period: 3 }),
            &[NAN, NAN, 3.0, 11.0 / 3.0, 6.0],
        );
        // Seed 3, k = 0.5.
        check(&column(&c, Ema { period: 3 }), &[NAN, NAN, 3.0, 3.0, 6.0]);
        let v = candles(&[[1.0; 4]; 3], &[10.0, 20.0, 60.0]);
        check(&column(&v, VolumeSma { period: 2 }), &[NAN, 15.0, 40.0]);
    }

    #[test]
    fn rsi_by_hand() {
        // Changes +2, -1, +1, -3. Seed 1 / 0.5, then 1 / 0.25, then 0.5 / 1.625.
        let c = closes(&[10.0, 12.0, 11.0, 12.0, 9.0]);
        check(
            &column(&c, Rsi { period: 2 }),
            &[NAN, NAN, 100.0 / 1.5, 80.0, 50.0 / 2.125],
        );
        check(
            &column(&closes(&[5.0; 4]), Rsi { period: 2 }),
            &[NAN, NAN, 50.0, 50.0],
        );
        let up = column(&wave_up(50), Rsi { period: 3 });
        assert!(up[3..].iter().all(|v| *v == 100.0), "exactly 100");
    }

    fn wave_up(n: usize) -> Candles {
        closes(&(0..n).map(|i| 1.0 + 0.137 * i as f64).collect::<Vec<_>>())
    }

    #[test]
    fn atr_by_hand() {
        // True ranges 2, 4 (gap up from 10), 5 (gap down from 13).
        let c = candles(
            &[
                [10.0, 11.0, 9.0, 10.0],
                [13.0, 14.0, 12.0, 13.0],
                [9.0, 10.0, 8.0, 9.0],
            ],
            &[1.0; 3],
        );
        check(&column(&c, Atr { period: 2 }), &[NAN, 3.0, 4.0]);
        check(&column(&c, Atr { period: 1 }), &[2.0, 4.0, 5.0]);
    }

    #[test]
    fn roc_stochastic_and_donchian() {
        let c = candles(
            &[
                [10.0, 12.0, 8.0, 10.0],
                [10.0, 11.0, 9.0, 11.0],
                [11.0, 18.0, 10.0, 15.0],
                [15.0, 15.0, 14.0, 14.0],
            ],
            &[1.0; 4],
        );
        check(
            &column(&c, Roc { period: 2 }),
            &[NAN, NAN, 50.0, 300.0 / 11.0],
        );
        check(
            &column(&c, StochK { period: 2 }),
            &[NAN, 75.0, 600.0 / 9.0, 50.0],
        );
        check(
            &column(&c, DonchianHigh { period: 2 }),
            &[NAN, NAN, 12.0, 18.0],
        );
        check(
            &column(&c, DonchianLow { period: 2 }),
            &[NAN, NAN, 8.0, 9.0],
        );
        check(
            &column(&closes(&[5.0; 3]), StochK { period: 2 }),
            &[NAN, 50.0, 50.0],
        );
    }

    #[test]
    fn bollinger_by_hand() {
        // Window 1, 3: mean 2, deviation 1. Window 3, 7: mean 5, deviation 2.
        let c = closes(&[1.0, 3.0, 7.0]);
        let (period, mult) = (2, 1.5);
        check(
            &column(&c, BollingerUpper { period, mult }),
            &[NAN, 3.5, 8.0],
        );
        check(
            &column(&c, BollingerLower { period, mult }),
            &[NAN, 0.5, 2.0],
        );
    }

    #[test]
    fn macd_by_hand() {
        let c = closes(&[1.0, 2.0, 6.0, 3.0, 9.0]);
        // The fast EMA is the close, the slow EMA is NaN NaN 3 3 6.
        let (fast, slow) = (1, 3);
        check(
            &column(&c, MacdLine { fast, slow }),
            &[NAN, NAN, 3.0, 0.0, 3.0],
        );
        let signal = 2;
        // Seed 1.5, k = 2/3: 1.5 + 2/3 * 1.5 = 2.5.
        check(
            &column(&c, MacdSignal { fast, slow, signal }),
            &[NAN, NAN, NAN, 1.5, 2.5],
        );
    }

    #[test]
    fn windows_agree_with_the_direct_formula() {
        let c = wave(500);
        let x = c.close();
        for p in [1, 2, 3, 7, 64, 249, 250, 499, 500, 501] {
            let period = p as u32;
            let direct = |f: &dyn Fn(&[f64]) -> f64| -> Vec<f64> {
                (0..x.len())
                    .map(|t| if t + 1 < p { NAN } else { f(&x[t + 1 - p..=t]) })
                    .collect()
            };
            let mean = |w: &[f64]| w.iter().sum::<f64>() / p as f64;
            check(&column(&c, Sma { period }), &direct(&mean));
            let upper = direct(&|w| {
                let m = mean(w);
                let var = w.iter().map(|v| (v - m).powi(2)).sum::<f64>() / p as f64;
                m + 2.0 * var.sqrt()
            });
            check(&column(&c, BollingerUpper { period, mult: 2.0 }), &upper);
            let highest: Vec<f64> = (0..x.len())
                .map(|t| match t.checked_sub(p) {
                    Some(s) => c.high()[s..t].iter().copied().fold(0.0, f64::max),
                    None => NAN,
                })
                .collect();
            check(&column(&c, DonchianHigh { period }), &highest);
        }
    }

    #[test]
    fn flat_windows_are_exact() {
        let price = 0.1 + 0.2;
        let mut x = vec![7.7, 1.3, 9.1];
        x.extend([price; 40]);
        let c = closes(&x);
        for period in [3, 7, 10] {
            for indicator in [
                Sma { period },
                BollingerUpper { period, mult: 2.5 },
                BollingerLower { period, mult: 2.5 },
            ] {
                let out = column(&c, indicator);
                assert!(out[2 + period as usize..].iter().all(|v| *v == price));
                assert!(out[1 + period as usize] != price);
            }
            let flat = closes(&[price; 40]);
            let out = column(&flat, Ema { period });
            assert!(out[period as usize - 1..].iter().all(|v| *v == price));
        }
        assert_eq!(column(&c, Ema { period: 1 }), x);
    }

    #[test]
    fn equal_emas_give_a_macd_of_exactly_zero() {
        // Both EMAs are 10.08, but the slow one differs in the last bit.
        let c = closes(&[10.04, 10.12, 10.08, 10.08]);
        let (fast, slow) = (2, 3);
        let line = column(&c, MacdLine { fast, slow });
        assert_eq!(line[2..], [0.0, 0.0]);
        assert_eq!(
            column(
                &c,
                MacdSignal {
                    fast,
                    slow,
                    signal: 2
                }
            )[3],
            0.0
        );
    }

    #[test]
    fn ema_equality() {
        // Period 1 is exactly the input, also for the signal line.
        let c = wave(200);
        assert_eq!(column(&c, Ema { period: 1 }), c.close());
        let (fast, slow, signal) = (3, 8, 1);
        let line = column(&c, MacdLine { fast, slow });
        let signal_line = column(&c, MacdSignal { fast, slow, signal });
        assert_eq!(signal_line[7..], line[7..]);
        assert!(signal_line[..7].iter().all(|v| v.is_nan()));

        // A close equal to the previous EMA does not change it.
        let mut x = c.close().to_vec();
        for period in [2, 5, 9] {
            let e = column(&closes(&x), Ema { period })[x.len() - 1];
            x.extend([e; 5]);
            let out = column(&closes(&x), Ema { period });
            assert!(out[x.len() - 6..].iter().all(|v| *v == e));
        }
    }

    #[test]
    fn a_period_longer_than_the_data_gives_no_values() {
        let c = wave(5);
        let period = 6;
        let mult = 1.0;
        for indicator in [
            Sma { period },
            Ema { period },
            Rsi { period: 5 },
            Atr { period },
            Roc { period: 5 },
            StochK { period },
            BollingerUpper { period, mult },
            BollingerLower { period, mult },
            MacdLine { fast: 2, slow: 6 },
            MacdSignal {
                fast: 2,
                slow: 9,
                signal: 2,
            },
            MacdSignal {
                fast: 2,
                slow: 4,
                signal: 3,
            },
            DonchianHigh { period: 5 },
            DonchianLow { period: 5 },
            VolumeSma { period },
        ] {
            let out = column(&c, indicator);
            assert!(out.iter().all(|v| v.is_nan()), "{indicator:?}: {out:?}");
        }
    }
}
