use crate::Error;
use std::ops::Range;

/// OHLCV history of one instrument, one column per field. Always valid: the
/// only ways to make one are [`Candles::new`] and [`Candles::with_nights`].
#[derive(Debug, Clone, PartialEq)]
pub struct Candles {
    time: Vec<i64>,
    open: Vec<f64>,
    high: Vec<f64>,
    low: Vec<f64>,
    close: Vec<f64>,
    volume: Vec<f64>,
    nights: Option<Nights>,
}

#[derive(Debug, Clone, PartialEq)]
struct Nights {
    each: Vec<u8>,
    /// `total[t]` is the sum of `each[0..=t]`: the nights of a position are one
    /// subtraction. A whole number, so f64 is exact.
    total: Vec<f64>,
}

impl Candles {
    /// `time` is the open time of each candle, in Unix milliseconds.
    pub fn new(
        time: Vec<i64>,
        open: Vec<f64>,
        high: Vec<f64>,
        low: Vec<f64>,
        close: Vec<f64>,
        volume: Vec<f64>,
    ) -> Result<Self, Error> {
        let n = time.len();
        if n < 2 {
            return Err(Error::Candles("at least 2 candles are necessary".into()));
        }
        if [&open, &high, &low, &close, &volume]
            .iter()
            .any(|c| c.len() != n)
        {
            return Err(Error::Candles("the columns have different lengths".into()));
        }
        for i in 0..n {
            let (o, h, l, c, v) = (open[i], high[i], low[i], close[i], volume[i]);
            let bad = |m: &str| Err(Error::Candles(format!("candle {i}: {m}")));
            if ![o, h, l, c, v].iter().all(|x| x.is_finite()) {
                return bad("a value is not a finite number");
            }
            if l <= 0.0 {
                return bad("prices must be more than 0");
            }
            if h < o.max(c) || l > o.min(c) {
                return bad("open and close must be between low and high");
            }
            if v < 0.0 {
                return bad("the volume is negative");
            }
            if i > 0 && time[i] <= time[i - 1] {
                return bad("the time must increase");
            }
        }
        Ok(Self {
            time,
            open,
            high,
            low,
            close,
            volume,
            nights: None,
        })
    }

    /// Adds the swap nights: `nights[t]` is the number of nights between candle
    /// `t-1` and candle `t` by the rules of the broker, usually 0, 1 or 3.
    /// `nights[0]` is 0, because there is no candle before it.
    pub fn with_nights(mut self, nights: Vec<u8>) -> Result<Self, Error> {
        if nights.len() != self.len() {
            return Err(Error::Candles(format!(
                "there are {} values of nights for {} candles",
                nights.len(),
                self.len()
            )));
        }
        if nights[0] != 0 {
            return Err(Error::Candles("the first value of nights must be 0".into()));
        }
        let mut sum = 0.0;
        let total = nights
            .iter()
            .map(|&n| {
                sum += f64::from(n);
                sum
            })
            .collect();
        self.nights = Some(Nights {
            each: nights,
            total,
        });
        Ok(self)
    }

    #[allow(clippy::len_without_is_empty)] // never empty
    pub fn len(&self) -> usize {
        self.time.len()
    }
    pub fn time(&self) -> &[i64] {
        &self.time
    }
    pub fn open(&self) -> &[f64] {
        &self.open
    }
    pub fn high(&self) -> &[f64] {
        &self.high
    }
    pub fn low(&self) -> &[f64] {
        &self.low
    }
    pub fn close(&self) -> &[f64] {
        &self.close
    }
    pub fn volume(&self) -> &[f64] {
        &self.volume
    }
    /// `None` without [`Candles::with_nights`].
    pub fn nights(&self) -> Option<&[u8]> {
        self.nights.as_ref().map(|n| n.each.as_slice())
    }
    /// The sum of the nights up to and including each candle.
    pub(crate) fn total_nights(&self) -> Option<&[f64]> {
        self.nights.as_ref().map(|n| n.total.as_slice())
    }

    /// Average number of candles in a year of 365.25 days. It includes the
    /// closed hours of the market, because it uses the real time span.
    pub fn per_year(&self) -> f64 {
        self.per_year_in(&(0..self.len()))
    }

    /// The same for a window of 2 candles or more.
    pub(crate) fn per_year_in(&self, window: &Range<usize>) -> f64 {
        const YEAR_MS: f64 = 365.25 * 86_400_000.0;
        // In f64: the difference of two i64 times can overflow.
        let span = self.time[window.end - 1] as f64 - self.time[window.start] as f64;
        (window.len() - 1) as f64 * YEAR_MS / span
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn per_year_of_the_widest_time_span() {
        let c = Candles::new(
            vec![i64::MIN, i64::MAX],
            vec![1.0; 2],
            vec![1.0; 2],
            vec![1.0; 2],
            vec![1.0; 2],
            vec![1.0; 2],
        )
        .expect("candles");
        let expected = 365.25 * 86_400_000.0 / 2f64.powi(64);
        assert!((c.per_year() / expected - 1.0).abs() < 1e-12);
    }

    #[test]
    fn nights_are_checked_and_summed() {
        let c = crate::testing::closes(&[1.0; 5]);
        assert_eq!((c.nights(), c.total_nights()), (None, None));
        for bad in [vec![], vec![0; 4], vec![0; 6], vec![1, 0, 0, 0, 0]] {
            let result = c.clone().with_nights(bad);
            assert!(matches!(result, Err(Error::Candles(_))), "{result:?}");
        }
        let c = c.with_nights(vec![0, 1, 0, 3, 1]).expect("nights");
        assert_eq!(c.nights(), Some(&[0, 1, 0, 3, 1][..]));
        assert_eq!(c.total_nights(), Some(&[0.0, 1.0, 1.0, 4.0, 5.0][..]));
    }
}
