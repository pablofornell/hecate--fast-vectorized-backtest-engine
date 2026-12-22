//! Small data sets for the unit tests.
use crate::Candles;

/// One candle for each day. Rows are open, high, low, close.
pub(crate) fn candles(rows: &[[f64; 4]], volume: &[f64]) -> Candles {
    let field = |i: usize| rows.iter().map(|r| r[i]).collect();
    let time = (0..rows.len() as i64).map(|i| i * 86_400_000).collect();
    Candles::new(
        time,
        field(0),
        field(1),
        field(2),
        field(3),
        volume.to_vec(),
    )
    .expect("valid candles")
}

/// Candles with open = high = low = close.
pub(crate) fn closes(x: &[f64]) -> Candles {
    let rows: Vec<_> = x.iter().map(|v| [*v; 4]).collect();
    candles(&rows, &vec![1.0; x.len()])
}

/// An irregular series around 100 that needs no random generator.
pub(crate) fn wave(n: usize) -> Candles {
    let price = |i: usize| {
        let x = i as f64;
        100.0 + 5.0 * (x * 0.61).sin() + 9.0 * (x * 0.083).sin() + 2.0 * (x * x * 0.37).cos()
    };
    let rows: Vec<_> = (0..n)
        .map(|i| {
            let (open, close) = (price(i), price(i + 1));
            [open, open.max(close) + 0.7, open.min(close) - 0.6, close]
        })
        .collect();
    let volume: Vec<_> = (0..n).map(|i| 50.0 + (i * 37 % 101) as f64).collect();
    candles(&rows, &volume)
}
