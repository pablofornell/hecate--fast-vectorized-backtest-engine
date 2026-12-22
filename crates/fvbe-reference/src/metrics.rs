//! Metrics from the trades and the equity curve, SPEC section 5.
use fvbe_engine::{Metrics, Trade};

pub fn metrics(trades: &[Trade], equity: &[f64], initial_capital: f64, per_year: f64) -> Metrics {
    let (max_drawdown, max_drawdown_pct) = drawdown(equity, initial_capital);
    Metrics {
        net_profit: trades.iter().map(|t| t.profit).sum(),
        max_drawdown,
        max_drawdown_pct,
        sharpe: sharpe(equity, initial_capital, per_year),
        profit_factor: profit_factor(trades),
        win_rate: win_rate(trades),
        trades: trades.len() as u32,
    }
}

/// The two maxima are searched apart: they can be at different candles.
fn drawdown(equity: &[f64], initial_capital: f64) -> (f64, f64) {
    let mut peak = initial_capital;
    let (mut max_cash, mut max_pct) = (0.0f64, 0.0f64);
    for &e in equity {
        peak = peak.max(e);
        max_cash = max_cash.max(peak - e);
        max_pct = max_pct.max((peak - e) / peak);
    }
    (max_cash, max_pct)
}

fn sharpe(equity: &[f64], initial_capital: f64, per_year: f64) -> Option<f64> {
    let d: Vec<f64> = (0..equity.len())
        .map(|t| {
            if t == 0 {
                equity[0] - initial_capital
            } else {
                equity[t] - equity[t - 1]
            }
        })
        .collect();
    if d.iter().all(|&x| x == 0.0) {
        return None;
    }
    let n = d.len() as f64;
    let mean = d.iter().sum::<f64>() / n;
    let variance = d.iter().map(|&x| (x - mean) * (x - mean)).sum::<f64>() / n;
    Some(mean / variance.sqrt() * per_year.sqrt())
}

fn profit_factor(trades: &[Trade]) -> Option<f64> {
    let wins: f64 = trades.iter().map(|t| t.profit).filter(|&p| p > 0.0).sum();
    let losses: f64 = trades.iter().map(|t| t.profit).filter(|&p| p < 0.0).sum();
    if trades.iter().all(|t| t.profit >= 0.0) {
        return None;
    }
    Some(wins / losses.abs())
}

fn win_rate(trades: &[Trade]) -> Option<f64> {
    if trades.is_empty() {
        return None;
    }
    let wins = trades.iter().filter(|t| t.profit > 0.0).count();
    Some(wins as f64 / trades.len() as f64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use fvbe_engine::{ExitReason, Side};

    fn trade(profit: f64) -> Trade {
        Trade {
            side: Side::Long,
            entry_index: 0,
            exit_index: 1,
            entry_price: 1.0,
            exit_price: 1.0,
            units: 1.0,
            fees: 0.0,
            swap: 0.0,
            profit,
            exit_reason: ExitReason::Signal,
        }
    }

    fn close(a: f64, b: f64) {
        assert!((a - b).abs() < 1e-9, "{a} != {b}");
    }

    #[test]
    fn all_metrics_by_hand() {
        // Equity 10000 -> 10000 10100 10050 10200 (peak 10100 then 10200).
        // Profits +100 -50 +150 (not tied to the curve: the functions are independent).
        let trades = [trade(100.0), trade(-50.0), trade(150.0)];
        let equity = [10_000.0, 10_100.0, 10_050.0, 10_200.0];
        let m = metrics(&trades, &equity, 10_000.0, 100.0);
        close(m.net_profit, 200.0);
        close(m.max_drawdown, 50.0);
        close(m.max_drawdown_pct, 50.0 / 10_100.0);
        // d = 0 100 -50 150, mean 50, deviations -50 50 -100 100, variance 25000 / 4.
        close(m.sharpe.unwrap(), 50.0 / 6250.0f64.sqrt() * 10.0);
        close(m.profit_factor.unwrap(), 250.0 / 50.0);
        close(m.win_rate.unwrap(), 2.0 / 3.0);
        assert_eq!(m.trades, 3);
    }

    #[test]
    fn the_peak_starts_at_the_initial_capital() {
        let (cash, pct) = drawdown(&[9_900.0, 9_800.0, 9_950.0], 10_000.0);
        close(cash, 200.0);
        close(pct, 0.02);
    }

    #[test]
    fn the_two_drawdown_maxima_can_be_apart() {
        // Peak 100, fall to 60 (cash 40, 40 %); peak 1000, fall to 950 (cash 50, 5 %).
        let (cash, pct) = drawdown(&[100.0, 60.0, 1_000.0, 950.0], 100.0);
        close(cash, 50.0);
        close(pct, 0.4);
    }

    #[test]
    fn nothing_to_measure() {
        let m = metrics(&[], &[100.0, 100.0, 100.0], 100.0, 1.0);
        assert_eq!(m.sharpe, None);
        assert_eq!(m.profit_factor, None);
        assert_eq!(m.win_rate, None);
        assert_eq!(m.trades, 0);
        close(m.max_drawdown, 0.0);
    }

    #[test]
    fn only_winners_have_no_profit_factor_and_a_zero_trade_is_no_win() {
        assert_eq!(profit_factor(&[trade(5.0), trade(0.0)]), None);
        close(win_rate(&[trade(5.0), trade(0.0)]).unwrap(), 0.5);
        close(profit_factor(&[trade(0.0), trade(-4.0)]).unwrap(), 0.0);
    }
}
