//! The logic of the app without Tauri: what the commands do, as plain functions.
//! `lib.rs` only moves arguments in and results out. Types follow `app/src/api/types.ts`.
use fvbe_engine::data::{read_csv_info, synthetic};
use fvbe_engine::{
    random, run_batch, run_detail, Candles, Config, Control, Error, ExitReason, Metrics, Side,
    Strategy, Trade,
};
use serde::{Deserialize, Serialize};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

pub const MAX_PAGE: usize = 1000;
pub const MAX_CANDLE_SPAN: usize = 200_000;
pub const BINS: usize = 40;
const MAX_GENERATED_CANDLES: usize = 5_000_000;
const MAX_GENERATED_STRATEGIES: usize = 1_000_000;

// ---- Types of the contract ----

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataInfo {
    pub source: String,
    pub candles: usize,
    pub first_time: i64,
    pub last_time: i64,
    pub interval_ms: i64,
    pub min_price: f64,
    pub max_price: f64,
    /// Decimals that show every price of the data, from 2.
    pub price_decimals: usize,
    pub volume_column: Option<String>,
    pub rows_reversed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StrategySetInfo {
    pub source: String,
    pub count: usize,
    pub long_only: usize,
    pub short_only: usize,
    pub both: usize,
    /// Strategies with a rule that reads the volume.
    pub uses_volume: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunProgress {
    pub run_id: u64,
    pub done: usize,
    pub total: usize,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunSummary {
    pub run_id: u64,
    pub strategies: usize,
    pub candles: usize,
    pub elapsed_ms: u64,
    pub config: Config,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MetricKey {
    NetProfit,
    MaxDrawdown,
    MaxDrawdownPct,
    Sharpe,
    ProfitFactor,
    WinRate,
    Trades,
}

const METRIC_KEYS: [MetricKey; 7] = [
    MetricKey::NetProfit,
    MetricKey::MaxDrawdown,
    MetricKey::MaxDrawdownPct,
    MetricKey::Sharpe,
    MetricKey::ProfitFactor,
    MetricKey::WinRate,
    MetricKey::Trades,
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SortKey {
    NetProfit,
    MaxDrawdown,
    MaxDrawdownPct,
    Sharpe,
    ProfitFactor,
    WinRate,
    Trades,
    Name,
    Id,
}

impl SortKey {
    fn metric(self) -> Option<MetricKey> {
        Some(match self {
            SortKey::NetProfit => MetricKey::NetProfit,
            SortKey::MaxDrawdown => MetricKey::MaxDrawdown,
            SortKey::MaxDrawdownPct => MetricKey::MaxDrawdownPct,
            SortKey::Sharpe => MetricKey::Sharpe,
            SortKey::ProfitFactor => MetricKey::ProfitFactor,
            SortKey::WinRate => MetricKey::WinRate,
            SortKey::Trades => MetricKey::Trades,
            SortKey::Name | SortKey::Id => return None,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SideFilter {
    Long,
    Short,
    Both,
}

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct RangeFilter {
    pub key: MetricKey,
    pub min: Option<f64>,
    pub max: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub struct Sort {
    pub key: SortKey,
    pub descending: bool,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct ResultQuery {
    pub sort: Sort,
    #[serde(default)]
    pub filters: Vec<RangeFilter>,
    pub search: Option<String>,
    pub side: Option<SideFilter>,
    pub offset: usize,
    pub limit: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ResultRow {
    pub id: usize,
    pub name: String,
    pub sides: Vec<Side>,
    pub metrics: Metrics,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ResultPage {
    pub total: usize,
    pub matched: usize,
    pub offset: usize,
    pub rows: Vec<ResultRow>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct MetricStats {
    pub key: MetricKey,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub missing: usize,
    pub bins: Vec<usize>,
}

/// A trade with what only the candles tell. The frontend has a window of the candles, not all.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TradeRow {
    #[serde(flatten)]
    pub trade: Trade,
    /// Open times of the entry and the exit candle.
    pub entry_time: i64,
    pub exit_time: i64,
    /// A stop or a target that the open filled: the position was not held in the exit candle.
    pub gap_exit: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct StrategyDetail {
    pub id: usize,
    pub name: String,
    pub strategy: serde_json::Value,
    pub metrics: Metrics,
    pub trades: Vec<TradeRow>,
    pub equity: Vec<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CandleSlice {
    pub from: usize,
    pub time: Vec<i64>,
    pub open: Vec<f64>,
    pub high: Vec<f64>,
    pub low: Vec<f64>,
    pub close: Vec<f64>,
    pub volume: Vec<f64>,
}

// ---- Sources of data and strategies ----

/// The decimals that write each price exactly, from 2. Prices with calculation noise (such as
/// 1.0854000000000001) have no such number: the limit is about 8 digits of the lowest price.
fn price_decimals(candles: &Candles, min_price: f64) -> usize {
    let limit = (7.0 - min_price.log10().floor()).clamp(2.0, 12.0) as i32;
    let mut decimals = 2;
    for column in [
        candles.open(),
        candles.high(),
        candles.low(),
        candles.close(),
    ] {
        for &price in column {
            // The division gives the double nearest to the decimal, as when a file is read.
            while decimals < limit
                && (price * 10_f64.powi(decimals)).round() / 10_f64.powi(decimals) != price
            {
                decimals += 1;
            }
        }
    }
    decimals as usize
}

fn describe(
    candles: &Candles,
    source: String,
    volume_column: Option<String>,
    reversed: bool,
) -> DataInfo {
    let time = candles.time();
    let mut gaps: Vec<i64> = time.windows(2).map(|w| w[1] - w[0]).collect();
    gaps.sort_unstable();
    // `Candles` has at least 2 candles, so there is at least one gap.
    let mid = gaps.len() / 2;
    let interval_ms = if gaps.len() % 2 == 1 {
        gaps[mid]
    } else {
        ((gaps[mid - 1] as i128 + gaps[mid] as i128) / 2) as i64
    };
    let min_price = candles.low().iter().copied().fold(f64::INFINITY, f64::min);
    DataInfo {
        source,
        candles: candles.len(),
        first_time: time[0],
        last_time: time[time.len() - 1],
        interval_ms,
        min_price,
        max_price: candles
            .high()
            .iter()
            .copied()
            .fold(f64::NEG_INFINITY, f64::max),
        price_decimals: price_decimals(candles, min_price),
        volume_column,
        rows_reversed: reversed,
    }
}

pub fn read_data(path: &str) -> Result<(Candles, DataInfo), String> {
    let file = std::fs::File::open(path).map_err(|e| format!("cannot open {path}: {e}"))?;
    let (candles, csv) = read_csv_info(std::io::BufReader::new(file)).map_err(|e| e.to_string())?;
    let info = describe(
        &candles,
        path.to_string(),
        csv.volume_column,
        csv.rows_reversed,
    );
    Ok((candles, info))
}

pub fn generate_data(count: usize, seed: u64) -> Result<(Candles, DataInfo), String> {
    if !(2..=MAX_GENERATED_CANDLES).contains(&count) {
        return Err(format!(
            "the number of candles must be from 2 to {MAX_GENERATED_CANDLES}"
        ));
    }
    let candles = synthetic(count, seed);
    let info = describe(
        &candles,
        format!("synthetic (seed {seed})"),
        Some("volume".into()),
        false,
    );
    Ok((candles, info))
}

/// Strategies that have only long rules, only short rules, and both.
pub fn side_counts(strategies: &[Strategy]) -> (usize, usize, usize) {
    strategies.iter().fold((0, 0, 0), |(l, s, b), st| {
        match (st.long.is_some(), st.short.is_some()) {
            (true, false) => (l + 1, s, b),
            (false, true) => (l, s + 1, b),
            (true, true) => (l, s, b + 1),
            (false, false) => (l, s, b),
        }
    })
}

fn set_info(strategies: &[Strategy], source: String) -> StrategySetInfo {
    let (long_only, short_only, both) = side_counts(strategies);
    StrategySetInfo {
        source,
        count: strategies.len(),
        long_only,
        short_only,
        both,
        uses_volume: strategies.iter().filter(|s| s.uses_volume()).count(),
    }
}

pub fn random_strategies(
    count: usize,
    seed: u64,
) -> Result<(Vec<Strategy>, StrategySetInfo), String> {
    if !(1..=MAX_GENERATED_STRATEGIES).contains(&count) {
        return Err(format!(
            "the number of strategies must be from 1 to {MAX_GENERATED_STRATEGIES}"
        ));
    }
    let strategies = random::strategies(count, seed);
    let info = set_info(&strategies, format!("random (seed {seed})"));
    Ok((strategies, info))
}

pub fn read_strategies(path: &str) -> Result<(Vec<Strategy>, StrategySetInfo), String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("cannot read {path}: {e}"))?;
    let strategies: Vec<Strategy> = serde_json::from_str(&text)
        .map_err(|e| format!("{path} is not a JSON array of strategies: {e}"))?;
    if strategies.is_empty() {
        return Err(format!("{path} has no strategies"));
    }
    strategies
        .iter()
        .try_for_each(Strategy::validate)
        .map_err(|e| e.to_string())?;
    let info = set_info(&strategies, path.to_string());
    Ok((strategies, info))
}

/// Writes the strategies with these ids (all if `None`), in this order, as a JSON array.
pub fn write_strategies(
    path: &str,
    all: &[Strategy],
    ids: Option<&[usize]>,
) -> Result<usize, String> {
    let chosen: Vec<&Strategy> = match ids {
        None => all.iter().collect(),
        Some(ids) => ids
            .iter()
            .map(|&id| {
                all.get(id)
                    .ok_or_else(|| format!("there is no strategy with id {id}"))
            })
            .collect::<Result<_, _>>()?,
    };
    if chosen.is_empty() {
        return Err("there are no strategies to save".into());
    }
    let text = serde_json::to_string_pretty(&chosen).map_err(|e| e.to_string())?;
    std::fs::write(path, text).map_err(|e| format!("cannot write {path}: {e}"))?;
    Ok(chosen.len())
}

pub fn candle_slice(candles: &Candles, from: usize, to: usize) -> Result<CandleSlice, String> {
    if to < from {
        return Err(format!("the range {from}..{to} is backwards"));
    }
    if to - from > MAX_CANDLE_SPAN {
        return Err(format!(
            "at most {MAX_CANDLE_SPAN} candles per request, asked for {}",
            to - from
        ));
    }
    // Clamp, so that a chart may ask a little past the end.
    let to = to.min(candles.len());
    if from > to {
        return Err(format!(
            "the data has {} candles, from is {from}",
            candles.len()
        ));
    }
    Ok(CandleSlice {
        from,
        time: candles.time()[from..to].to_vec(),
        open: candles.open()[from..to].to_vec(),
        high: candles.high()[from..to].to_vec(),
        low: candles.low()[from..to].to_vec(),
        close: candles.close()[from..to].to_vec(),
        volume: candles.volume()[from..to].to_vec(),
    })
}

/// The time of every candle as f64 in little-endian bytes. JSON would be about twice the size, and
/// the webview would have to parse it. An f64 holds every time that `Candles` can have in practice.
pub fn time_bytes(candles: &Candles) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(candles.len() * 8);
    for &t in candles.time() {
        bytes.extend_from_slice(&(t as f64).to_le_bytes());
    }
    bytes
}

// ---- Results: filter, sort, stats ----

/// One strategy with its metrics of the last run.
#[derive(Debug, Clone)]
pub struct Entry {
    id: usize,
    name: String,
    name_lower: String,
    long: bool,
    short: bool,
    metrics: Metrics,
}

/// What decides the order and the set of a query: the same key gives the same ids.
/// `search` is lower case.
#[derive(Debug, PartialEq)]
struct OrderKey {
    sort: Sort,
    filters: Vec<RangeFilter>,
    search: String,
    side: Option<SideFilter>,
}

/// How many sorted id lists a `Results` keeps. Each list is 8 bytes per matched strategy.
const ORDER_CACHE: usize = 4;

/// The metrics of the last run and the config that made them.
#[derive(Debug)]
pub struct Results {
    entries: Vec<Entry>,
    config: Config,
    /// The filtered and sorted ids of the last queries, newest first. A run or a load makes a new
    /// `Results`, so a cached list is never older than its entries.
    orders: Mutex<Vec<(OrderKey, Arc<Vec<usize>>)>>,
}

impl Results {
    pub fn new(strategies: &[Strategy], metrics: Vec<Metrics>, config: Config) -> Self {
        let entries = strategies
            .iter()
            .zip(metrics)
            .enumerate()
            .map(|(id, (s, metrics))| Entry {
                id,
                name: s.name.clone(),
                name_lower: s.name.to_lowercase(),
                long: s.long.is_some(),
                short: s.short.is_some(),
                metrics,
            })
            .collect();
        Self {
            entries,
            config,
            orders: Mutex::new(Vec::new()),
        }
    }
}

/// The metric as it is filtered and shown. NaN counts as missing.
fn metric_value(m: &Metrics, key: MetricKey) -> Option<f64> {
    let v = match key {
        MetricKey::NetProfit => Some(m.net_profit),
        MetricKey::MaxDrawdown => Some(m.max_drawdown),
        MetricKey::MaxDrawdownPct => Some(m.max_drawdown_pct),
        MetricKey::Sharpe => m.sharpe,
        MetricKey::ProfitFactor => m.profit_factor,
        MetricKey::WinRate => m.win_rate,
        MetricKey::Trades => Some(f64::from(m.trades)),
    };
    v.filter(|v| !v.is_nan())
}

/// The metric as it is sorted and filtered. The engine gives a profit factor of `None` both with
/// no trades and with trades but no loss. The second case is the best one, so it sorts and filters
/// as +infinity: it passes a minimum and fails a maximum. The value in the JSON stays null.
fn sort_value(m: &Metrics, key: MetricKey) -> Option<f64> {
    match metric_value(m, key) {
        None if key == MetricKey::ProfitFactor && m.trades > 0 => Some(f64::INFINITY),
        v => v,
    }
}

fn passes(e: &Entry, filters: &[RangeFilter], search: &str, side: Option<SideFilter>) -> bool {
    let side_ok = match side {
        None => true,
        Some(SideFilter::Long) => e.long,
        Some(SideFilter::Short) => e.short,
        Some(SideFilter::Both) => e.long && e.short,
    };
    side_ok
        && e.name_lower.contains(search)
        && filters.iter().all(|f| {
            if f.min.is_none() && f.max.is_none() {
                return true;
            }
            // A missing value never passes a bound.
            let Some(v) = sort_value(&e.metrics, f.key) else {
                return false;
            };
            f.min.is_none_or(|min| v >= min) && f.max.is_none_or(|max| v <= max)
        })
}

fn matching<'a>(
    results: &'a Results,
    filters: &[RangeFilter],
    search: Option<&str>,
    side: Option<SideFilter>,
) -> Vec<&'a Entry> {
    let search = search.unwrap_or("").to_lowercase();
    results
        .entries
        .iter()
        .filter(|e| passes(e, filters, &search, side))
        .collect()
}

fn compare(a: &Entry, b: &Entry, sort: Sort) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let order = match sort.key.metric() {
        Some(key) => match (sort_value(&a.metrics, key), sort_value(&b.metrics, key)) {
            // A missing value is last in both directions, so it ignores `descending`.
            (None, None) => Ordering::Equal,
            (Some(_), None) => return Ordering::Less.then_with(|| a.id.cmp(&b.id)),
            (None, Some(_)) => return Ordering::Greater.then_with(|| a.id.cmp(&b.id)),
            (Some(x), Some(y)) => x.partial_cmp(&y).unwrap_or(Ordering::Equal),
        },
        None if sort.key == SortKey::Name => a
            .name_lower
            .cmp(&b.name_lower)
            .then_with(|| a.name.cmp(&b.name)),
        None => a.id.cmp(&b.id),
    };
    let order = if sort.descending {
        order.reverse()
    } else {
        order
    };
    order.then_with(|| a.id.cmp(&b.id))
}

fn check_limit(limit: usize) -> Result<(), String> {
    if limit > MAX_PAGE {
        return Err(format!("limit must be at most {MAX_PAGE}, got {limit}"));
    }
    Ok(())
}

/// The ids that match the query, in its order. The next pages of the same query find them in the
/// cache. The cache lock is held during the sort, so equal queries that arrive together sort once.
fn ordered(results: &Results, q: &ResultQuery) -> Arc<Vec<usize>> {
    let key = OrderKey {
        sort: q.sort,
        filters: q.filters.clone(),
        search: q.search.as_deref().unwrap_or("").to_lowercase(),
        side: q.side,
    };
    // A panic cannot leave the list half written: it is stored after the sort.
    let mut cache = results
        .orders
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    if let Some(at) = cache.iter().position(|(k, _)| *k == key) {
        let hit = cache.remove(at);
        let ids = hit.1.clone();
        cache.insert(0, hit);
        return ids;
    }
    let mut rows = matching(results, &key.filters, Some(key.search.as_str()), key.side);
    rows.sort_unstable_by(|a, b| compare(a, b, key.sort));
    let ids = Arc::new(rows.iter().map(|e| e.id).collect::<Vec<_>>());
    cache.insert(0, (key, ids.clone()));
    cache.truncate(ORDER_CACHE);
    ids
}

pub fn query(results: &Results, q: &ResultQuery) -> Result<ResultPage, String> {
    check_limit(q.limit)?;
    let order = ordered(results, q);
    let rows = order
        .iter()
        .skip(q.offset)
        .take(q.limit)
        .map(|&id| &results.entries[id])
        .map(|e| ResultRow {
            id: e.id,
            name: e.name.clone(),
            sides: [(e.long, Side::Long), (e.short, Side::Short)]
                .into_iter()
                .filter_map(|(has, side)| has.then_some(side))
                .collect(),
            metrics: e.metrics,
        })
        .collect();
    Ok(ResultPage {
        total: results.entries.len(),
        matched: order.len(),
        offset: q.offset,
        rows,
    })
}

pub fn stats(
    results: &Results,
    filters: &[RangeFilter],
    search: Option<&str>,
    side: Option<SideFilter>,
) -> Vec<MetricStats> {
    let rows = matching(results, filters, search, side);
    METRIC_KEYS
        .iter()
        .map(|&key| {
            let values: Vec<f64> = rows
                .iter()
                .filter_map(|e| metric_value(&e.metrics, key))
                .filter(|v| v.is_finite())
                .collect();
            let missing = rows.len() - values.len();
            let mut bins = vec![0; BINS];
            if values.is_empty() {
                return MetricStats {
                    key,
                    min: None,
                    max: None,
                    missing,
                    bins,
                };
            }
            let min = values.iter().copied().fold(f64::INFINITY, f64::min);
            let max = values.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let width = max - min;
            for v in values {
                let bin = if width > 0.0 {
                    (((v - min) / width * BINS as f64) as usize).min(BINS - 1)
                } else {
                    BINS / 2
                };
                bins[bin] += 1;
            }
            MetricStats {
                key,
                min: Some(min),
                max: Some(max),
                missing,
                bins,
            }
        })
        .collect()
}

// ---- The state and the run ----

/// The only mutable state of the app. Loading data or strategies clears the results, and is
/// refused while a run is active (the run works on its own copy of both).
#[derive(Default)]
pub struct Store {
    candles: Option<Arc<Candles>>,
    strategies: Option<Arc<Vec<Strategy>>>,
    results: Option<Arc<Results>>,
    active: Option<Arc<Control>>,
    runs: u64,
}

/// Everything a run needs, so that it works without the lock.
#[derive(Debug)]
pub struct RunJob {
    pub run_id: u64,
    candles: Arc<Candles>,
    strategies: Arc<Vec<Strategy>>,
    config: Config,
    control: Arc<Control>,
}

/// One strategy to simulate with its trades and equity.
#[derive(Debug)]
pub struct DetailJob {
    id: usize,
    candles: Arc<Candles>,
    strategy: Strategy,
    config: Config,
}

const BUSY: &str = "a run is active: wait for it or cancel it first";

impl Store {
    pub fn set_data(&mut self, candles: Candles) -> Result<(), String> {
        if self.active.is_some() {
            return Err(BUSY.into());
        }
        self.candles = Some(Arc::new(candles));
        self.results = None;
        Ok(())
    }

    pub fn set_strategies(&mut self, strategies: Vec<Strategy>) -> Result<(), String> {
        if self.active.is_some() {
            return Err(BUSY.into());
        }
        self.strategies = Some(Arc::new(strategies));
        self.results = None;
        Ok(())
    }

    pub fn strategies(&self) -> Result<Arc<Vec<Strategy>>, String> {
        self.strategies
            .clone()
            .ok_or_else(|| "there are no strategies: load or generate them first".into())
    }

    pub fn candles(&self) -> Result<Arc<Candles>, String> {
        self.candles
            .clone()
            .ok_or_else(|| "there is no data: load or generate it first".into())
    }

    pub fn begin_run(&mut self, config: Config) -> Result<RunJob, String> {
        if self.active.is_some() {
            return Err(BUSY.into());
        }
        config.validate().map_err(|e| e.to_string())?;
        let candles = self.candles()?;
        let strategies = self.strategies()?;
        let control = Arc::new(Control::default());
        self.runs += 1;
        self.active = Some(control.clone());
        Ok(RunJob {
            run_id: self.runs,
            candles,
            strategies,
            config,
            control,
        })
    }

    /// Ends the run that `begin_run` started. A failed or cancelled run keeps the old results.
    /// The caller builds the `Results`, so that the lock is not held for it.
    pub fn finish_run(
        &mut self,
        job: &RunJob,
        outcome: Result<Results, String>,
        elapsed: Duration,
    ) -> Result<RunSummary, String> {
        self.active = None;
        self.results = Some(Arc::new(outcome?));
        Ok(RunSummary {
            run_id: job.run_id,
            strategies: job.strategies.len(),
            candles: job.candles.len(),
            elapsed_ms: elapsed.as_millis() as u64,
            config: job.config,
        })
    }

    /// True if a run was active.
    pub fn cancel_run(&self) -> bool {
        self.active.as_ref().is_some_and(|c| {
            c.cancel();
            true
        })
    }

    /// The results of the last run, or empty ones before the first run (an empty page, empty
    /// stats). The `Arc` lets the caller query them without the lock.
    pub fn results(&self) -> Arc<Results> {
        self.results
            .clone()
            .unwrap_or_else(|| Arc::new(Results::new(&[], vec![], Config::default())))
    }

    pub fn detail_job(&self, id: usize) -> Result<DetailJob, String> {
        let results = self
            .results
            .as_ref()
            .ok_or("there are no results: run the batch first")?;
        let strategy = self
            .strategies()?
            .get(id)
            .cloned()
            .ok_or_else(|| format!("there is no strategy with id {id}"))?;
        Ok(DetailJob {
            id,
            candles: self.candles()?,
            strategy,
            config: results.config,
        })
    }
}

fn trade_row(candles: &Candles, config: &Config, trade: Trade) -> TradeRow {
    // The formula of the engine for an exit at the open (SPEC section 4), so the values are equal.
    let direction = match trade.side {
        Side::Long => 1.0,
        Side::Short => -1.0,
    };
    let open = candles.open()[trade.exit_index];
    let open_fill =
        open * (1.0 - direction * config.slippage_bps / 10_000.0) - direction * config.spread / 2.0;
    TradeRow {
        entry_time: candles.time()[trade.entry_index],
        exit_time: candles.time()[trade.exit_index],
        gap_exit: matches!(trade.exit_reason, ExitReason::Stop | ExitReason::Target)
            && trade.exit_price == open_fill,
        trade,
    }
}

impl DetailJob {
    pub fn run(self) -> Result<StrategyDetail, String> {
        let detail =
            run_detail(&self.candles, &self.strategy, &self.config).map_err(|e| e.to_string())?;
        Ok(StrategyDetail {
            id: self.id,
            name: self.strategy.name.clone(),
            strategy: serde_json::to_value(&self.strategy).map_err(|e| e.to_string())?,
            metrics: detail.metrics,
            trades: detail
                .trades
                .into_iter()
                .map(|t| trade_row(&self.candles, &self.config, t))
                .collect(),
            equity: detail.equity,
        })
    }
}

/// The store lock. It is held only for short steps that do not panic, so a poisoned lock still
/// has valid data.
pub fn lock(store: &Mutex<Store>) -> MutexGuard<'_, Store> {
    store.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A whole run on this thread: begins it, runs the batch, stores the results. Whatever happens
/// (cancel, error, panic), the run slot is free at the end and the old results stay.
pub fn run(
    store: &Mutex<Store>,
    config: Config,
    every: Duration,
    emit: impl Fn(RunProgress) + Send + Sync,
) -> Result<RunSummary, String> {
    let job = lock(store).begin_run(config)?;
    let started = Instant::now();
    let ran = catch_unwind(AssertUnwindSafe(|| {
        run_job(&job, every, emit).map(|m| Results::new(&job.strategies, m, job.config))
    }));
    let outcome = match ran {
        Ok(done) => done.map_err(|e| e.to_string()),
        Err(_) => Err("the run failed: the engine stopped unexpectedly".into()),
    };
    lock(store).finish_run(&job, outcome, started.elapsed())
}

/// Runs the batch on this thread, and calls `emit` every `every` from a second thread until it
/// ends (and once more at the end). The result is the engine's, so a cancel is `Error::Cancelled`.
pub fn run_job(
    job: &RunJob,
    every: Duration,
    emit: impl Fn(RunProgress) + Send + Sync,
) -> Result<Vec<Metrics>, Error> {
    let start = Instant::now();
    let progress = || RunProgress {
        run_id: job.run_id,
        done: job.control.done(),
        total: job.strategies.len(),
        elapsed_ms: start.elapsed().as_millis() as u64,
    };
    let (finished, ticks) = mpsc::channel::<()>();
    let (emit, progress) = (&emit, &progress);
    let result = std::thread::scope(|scope| {
        scope.spawn(move || {
            // Timeout: still running. Disconnected: the sender was dropped, the batch ended.
            while let Err(RecvTimeoutError::Timeout) = ticks.recv_timeout(every) {
                emit(progress());
            }
        });
        let result = run_batch(&job.candles, &job.strategies, &job.config, &job.control);
        drop(finished);
        result
    });
    emit(progress());
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use fvbe_engine::{Level, Op, Operand, PriceField, Rule, SideRules};

    fn metrics(net: f64, trades: u32) -> Metrics {
        Metrics {
            net_profit: net,
            max_drawdown: 1.0,
            max_drawdown_pct: 0.01,
            sharpe: None,
            profit_factor: None,
            win_rate: None,
            trades,
        }
    }

    fn rule() -> Rule {
        Rule::Is(
            Operand::Price(PriceField::Close),
            Op::Above,
            Operand::Value(100.0),
        )
    }

    fn side() -> SideRules {
        SideRules {
            entry: rule(),
            exit: None,
            stop: Some(Level::Percent { value: 2.0 }),
            target: None,
        }
    }

    fn strategy(name: &str, long: bool, short: bool) -> Strategy {
        Strategy {
            name: name.into(),
            long: long.then(side),
            short: short.then(side),
        }
    }

    /// Eight strategies with known metrics. Ids 0..8.
    fn sample() -> Results {
        let strategies = [
            strategy("Alpha", true, false),
            strategy("beta", false, true),
            strategy("Gamma", true, true),
            strategy("alphabet", true, false),
            strategy("Delta", true, true),
            strategy("epsilon", false, true),
            strategy("Zeta", true, false),
            strategy("eta", true, true),
        ];
        let m = |net, trades, sharpe, pf, win| Metrics {
            sharpe,
            profit_factor: pf,
            win_rate: win,
            ..metrics(net, trades)
        };
        let metrics = vec![
            m(100.0, 10, Some(1.0), Some(2.0), Some(0.5)),
            m(-50.0, 4, None, Some(0.5), Some(0.25)),
            m(100.0, 7, Some(2.0), None, Some(1.0)), // trades, no loss: profit factor null
            m(0.0, 0, None, None, None),             // no trades
            m(300.0, 20, Some(0.5), Some(3.0), Some(0.6)),
            m(-10.0, 2, Some(-1.0), Some(0.9), Some(0.0)),
            m(100.0, 5, Some(1.0), Some(1.0), Some(0.4)),
            m(5.0, 1, None, None, Some(1.0)), // trades, no loss
        ];
        Results::new(&strategies, metrics, Config::default())
    }

    fn q(key: SortKey, descending: bool) -> ResultQuery {
        ResultQuery {
            sort: Sort { key, descending },
            filters: vec![],
            search: None,
            side: None,
            offset: 0,
            limit: 100,
        }
    }

    /// Ends a run with the results of these metrics, as `run` does.
    fn finish_ok(store: &mut Store, job: &RunJob, m: Vec<Metrics>) -> Result<RunSummary, String> {
        let results = Results::new(&job.strategies, m, job.config);
        store.finish_run(job, Ok(results), Duration::ZERO)
    }

    fn cached(r: &Results) -> usize {
        r.orders.lock().expect("lock").len()
    }

    fn ids(r: &Results, q: &ResultQuery) -> Vec<usize> {
        query(r, q)
            .expect("query")
            .rows
            .iter()
            .map(|r| r.id)
            .collect()
    }

    #[test]
    fn sorts_ties_by_id_in_both_directions() {
        let r = sample();
        // net_profit: 100 (ids 0, 2, 6), 300 (4), 5 (7), 0 (3), -10 (5), -50 (1)
        assert_eq!(
            ids(&r, &q(SortKey::NetProfit, true)),
            [4, 0, 2, 6, 7, 3, 5, 1]
        );
        assert_eq!(
            ids(&r, &q(SortKey::NetProfit, false)),
            [1, 5, 3, 7, 0, 2, 6, 4]
        );
    }

    #[test]
    fn null_is_last_in_both_directions() {
        let r = sample();
        // sharpe: null for ids 1, 3, 7
        assert_eq!(ids(&r, &q(SortKey::Sharpe, true)), [2, 0, 6, 4, 5, 1, 3, 7]);
        assert_eq!(
            ids(&r, &q(SortKey::Sharpe, false)),
            [5, 4, 0, 6, 2, 1, 3, 7]
        );
    }

    #[test]
    fn profit_factor_without_loss_sorts_as_infinity_but_no_trades_is_missing() {
        let r = sample();
        // ids 2 and 7 have trades and no loss; id 3 has no trades.
        assert_eq!(
            ids(&r, &q(SortKey::ProfitFactor, true)),
            [2, 7, 4, 0, 6, 5, 1, 3]
        );
        assert_eq!(
            ids(&r, &q(SortKey::ProfitFactor, false)),
            [1, 5, 6, 0, 4, 2, 7, 3]
        );
        // The row keeps null.
        let page = query(&r, &q(SortKey::ProfitFactor, true)).expect("query");
        assert_eq!(page.rows[0].metrics.profit_factor, None);
        let json = serde_json::to_value(page.rows[0].metrics).expect("json");
        assert!(json["profit_factor"].is_null());
    }

    #[test]
    fn profit_factor_without_loss_passes_a_minimum_but_not_a_maximum() {
        let r = sample();
        let filter = |min, max| RangeFilter {
            key: MetricKey::ProfitFactor,
            min,
            max,
        };
        let mut found: Vec<usize> = matching(&r, &[filter(Some(1.5), None)], None, None)
            .iter()
            .map(|e| e.id)
            .collect();
        found.sort_unstable();
        assert!(found.contains(&2) && found.contains(&7) && !found.contains(&3));
        let capped: Vec<usize> = matching(&r, &[filter(None, Some(1000.0))], None, None)
            .iter()
            .map(|e| e.id)
            .collect();
        assert!(!capped.contains(&2) && !capped.contains(&7) && !capped.contains(&3));
    }

    #[test]
    fn sorts_by_name_without_case_and_by_id() {
        let r = sample();
        assert_eq!(ids(&r, &q(SortKey::Name, false)), [0, 3, 1, 4, 5, 7, 2, 6]);
        assert_eq!(ids(&r, &q(SortKey::Name, true)), [6, 2, 7, 5, 4, 1, 3, 0]);
        assert_eq!(ids(&r, &q(SortKey::Id, true)), [7, 6, 5, 4, 3, 2, 1, 0]);
    }

    #[test]
    fn filters_are_inclusive_and_null_fails_a_bound() {
        let r = sample();
        let mut query_ = q(SortKey::Id, false);
        query_.filters = vec![RangeFilter {
            key: MetricKey::Sharpe,
            min: Some(1.0),
            max: Some(2.0),
        }];
        assert_eq!(ids(&r, &query_), [0, 2, 6]);
        query_.filters = vec![RangeFilter {
            key: MetricKey::Sharpe,
            min: None,
            max: Some(1.0),
        }];
        assert_eq!(ids(&r, &query_), [0, 4, 5, 6]);
        // A filter without a bound lets the null pass.
        query_.filters = vec![RangeFilter {
            key: MetricKey::Sharpe,
            min: None,
            max: None,
        }];
        assert_eq!(ids(&r, &query_).len(), 8);
        // Two filters: both must pass.
        query_.filters = vec![
            RangeFilter {
                key: MetricKey::NetProfit,
                min: Some(100.0),
                max: None,
            },
            RangeFilter {
                key: MetricKey::Trades,
                min: None,
                max: Some(7.0),
            },
        ];
        assert_eq!(ids(&r, &query_), [2, 6]);
        // A profit factor of null without loss counts as +infinity; with no trades it fails.
        query_.filters = vec![RangeFilter {
            key: MetricKey::ProfitFactor,
            min: Some(0.0),
            max: None,
        }];
        assert_eq!(ids(&r, &query_), [0, 1, 2, 4, 5, 6, 7]);
    }

    #[test]
    fn searches_by_name_without_case() {
        let r = sample();
        let mut query_ = q(SortKey::Id, false);
        query_.search = Some("ALPHA".into());
        assert_eq!(ids(&r, &query_), [0, 3]);
        query_.search = Some("ta".into());
        assert_eq!(ids(&r, &query_), [1, 4, 6, 7]);
        query_.search = Some(String::new());
        assert_eq!(ids(&r, &query_).len(), 8);
        query_.search = Some("nothing".into());
        let page = query(&r, &query_).expect("query");
        assert_eq!((page.total, page.matched, page.rows.len()), (8, 0, 0));
    }

    #[test]
    fn filters_by_side() {
        let r = sample();
        let mut query_ = q(SortKey::Id, false);
        query_.side = Some(SideFilter::Long);
        assert_eq!(ids(&r, &query_), [0, 2, 3, 4, 6, 7]);
        query_.side = Some(SideFilter::Short);
        assert_eq!(ids(&r, &query_), [1, 2, 4, 5, 7]);
        query_.side = Some(SideFilter::Both);
        assert_eq!(ids(&r, &query_), [2, 4, 7]);
        let page = query(&r, &query_).expect("query");
        assert_eq!(page.rows[0].sides, [Side::Long, Side::Short]);
    }

    #[test]
    fn pages_and_limits() {
        let r = sample();
        let mut query_ = q(SortKey::Id, false);
        query_.offset = 3;
        query_.limit = 2;
        let page = query(&r, &query_).expect("query");
        assert_eq!((page.total, page.matched, page.offset), (8, 8, 3));
        assert_eq!(page.rows.iter().map(|r| r.id).collect::<Vec<_>>(), [3, 4]);
        query_.offset = 100;
        assert!(query(&r, &query_).expect("query").rows.is_empty());
        query_.limit = 1000;
        assert!(query(&r, &query_).is_ok());
        query_.limit = 1001;
        let err = query(&r, &query_).expect_err("too many");
        assert!(err.contains("at most 1000"), "{err}");
    }

    #[test]
    fn query_json_shapes_of_the_contract() {
        let q: ResultQuery = serde_json::from_str(
            r#"{"sort":{"key":"max_drawdown_pct","descending":true},
                "filters":[{"key":"win_rate","min":0.5}],"search":"alpha","side":"long","offset":0,"limit":10}"#,
        )
        .expect("query");
        assert_eq!(q.sort.key, SortKey::MaxDrawdownPct);
        assert_eq!(q.filters[0].key, MetricKey::WinRate);
        assert_eq!(q.side, Some(SideFilter::Long));
        let page = serde_json::to_value(query(&sample(), &q).expect("page")).expect("json");
        assert_eq!(page["rows"][0]["sides"], serde_json::json!(["long"]));
        assert!(page["rows"][0]["metrics"]["max_drawdown_pct"].is_number());
    }

    #[test]
    fn stats_use_40_equal_bins_over_the_matched_set() {
        let r = sample();
        let all = stats(&r, &[], None, None);
        assert_eq!(all.len(), 7);
        let net = &all[0];
        assert_eq!(net.key, MetricKey::NetProfit);
        assert_eq!(
            (net.min, net.max, net.missing),
            (Some(-50.0), Some(300.0), 0)
        );
        assert_eq!(net.bins.len(), BINS);
        assert_eq!(net.bins.iter().sum::<usize>(), 8);
        assert_eq!(net.bins[0], 1); // -50
        assert_eq!(net.bins[BINS - 1], 1); // 300 is in the last bin
                                           // width 350/40 = 8.75: -10 -> 4, 0 -> 5, 5 -> 6, 100 -> 17 (x3)
        assert_eq!(
            (net.bins[4], net.bins[5], net.bins[6], net.bins[17]),
            (1, 1, 1, 3)
        );
        let sharpe = &all[3];
        assert_eq!(
            (sharpe.min, sharpe.max, sharpe.missing),
            (Some(-1.0), Some(2.0), 3)
        );
        assert_eq!(sharpe.bins.iter().sum::<usize>(), 5);
        // The profit factor of "no loss" stays missing in the stats.
        assert_eq!(all[4].missing, 3);
    }

    #[test]
    fn stats_follow_the_filters_and_handle_equal_and_no_values() {
        let r = sample();
        let filters = [RangeFilter {
            key: MetricKey::NetProfit,
            min: Some(100.0),
            max: Some(100.0),
        }];
        let s = stats(&r, &filters, None, None);
        // Three strategies of 100: all values equal, so all go to the middle bin.
        assert_eq!((s[0].min, s[0].max), (Some(100.0), Some(100.0)));
        assert_eq!(s[0].bins[BINS / 2], 3);
        assert_eq!(s[0].bins.iter().sum::<usize>(), 3);
        let none = stats(&r, &filters, Some("zzz"), None);
        assert_eq!((none[0].min, none[0].max, none[0].missing), (None, None, 0));
        assert!(none[0].bins.iter().all(|&b| b == 0));
        let long = stats(&r, &[], None, Some(SideFilter::Both));
        assert_eq!(long[0].bins.iter().sum::<usize>(), 3);
    }

    #[test]
    fn counts_the_sides() {
        let set = [
            strategy("a", true, false),
            strategy("b", true, false),
            strategy("c", false, true),
            strategy("d", true, true),
        ];
        assert_eq!(side_counts(&set), (2, 1, 1));
        let info = set_info(&set, "x".into());
        let json = serde_json::to_value(&info).expect("json");
        assert_eq!(json["longOnly"], 2);
        assert_eq!(json["shortOnly"], 1);
        assert_eq!(json["both"], 1);
        assert_eq!(json["count"], 4);
    }

    fn candles(time: Vec<i64>, low: Vec<f64>, high: Vec<f64>) -> Candles {
        let mid: Vec<f64> = low.iter().zip(&high).map(|(l, h)| (l + h) / 2.0).collect();
        let n = time.len();
        Candles::new(time, mid.clone(), high, low, mid, vec![1.0; n]).expect("candles")
    }

    #[test]
    fn describes_the_data() {
        // Gaps 10, 10, 30, 10 (median 10), then an even count: 10, 30 -> 20.
        let c = candles(
            vec![1_000, 1_010, 1_020, 1_050, 1_060],
            vec![5.0, 4.0, 6.0, 3.5, 7.0],
            vec![8.0, 9.0, 7.0, 10.0, 8.0],
        );
        let info = describe(&c, "file.csv".into(), Some("Volume".into()), true);
        assert_eq!(
            (
                info.candles,
                info.first_time,
                info.last_time,
                info.interval_ms
            ),
            (5, 1_000, 1_060, 10)
        );
        assert_eq!((info.min_price, info.max_price), (3.5, 10.0));
        let c = candles(vec![0, 10, 40], vec![1.0; 3], vec![2.0; 3]);
        assert_eq!(describe(&c, "x".into(), None, false).interval_ms, 20);
        let json = serde_json::to_value(describe(&c, "x".into(), None, false)).expect("json");
        assert!(json["volumeColumn"].is_null());
        assert_eq!(json["rowsReversed"], false);
        assert_eq!(json["firstTime"], 0);
    }

    #[test]
    fn finds_the_decimals_of_the_prices() {
        let decimals = |low: Vec<f64>| {
            let high = low.clone();
            let c = candles((0..low.len() as i64).collect(), low, high);
            describe(&c, "x".into(), None, false).price_decimals
        };
        assert_eq!(decimals(vec![100.0, 101.0]), 2);
        assert_eq!(decimals(vec![101.25, 99.5]), 2);
        assert_eq!(decimals(vec![1.0854, 1.08615]), 5);
        assert_eq!(decimals(vec![0.0000001234, 0.0000002]), 10);
        // Noise does not make long texts.
        assert_eq!(decimals(vec![0.1 + 0.2, 1.0]), 8);
        assert_eq!(decimals(vec![30_000.123456789, 40_000.0]), 3);
        assert_eq!(generate_data(5_000, 1).expect("data").1.price_decimals, 2);
    }

    #[test]
    fn trades_have_the_times_and_the_gap_of_their_candles() {
        // Long at the open of candle 1 (100). The stop is at 98.
        let run = |open: Vec<f64>, low: Vec<f64>, long: bool, spread: f64| {
            let n = open.len();
            // A weekend between the candles 1 and 2.
            let time = (0..n as i64).map(|i| i * 10 + i64::from(i >= 2) * 1_000);
            let close: Vec<f64> = open.iter().map(|o| o + 0.5).collect();
            let high: Vec<f64> = open.iter().map(|o| o + 1.0).collect();
            let candles = Candles::new(time.collect(), open, high, low, close, vec![1.0; n])
                .expect("candles");
            let job = DetailJob {
                id: 0,
                candles: Arc::new(candles),
                strategy: strategy("s", long, !long),
                config: Config {
                    spread,
                    ..Config::default()
                },
            };
            job.run().expect("detail")
        };
        // The spread is in the fill of a gap: a sell for the long, a buy for the short.
        for (long, price) in [(true, 90.0), (false, 110.0)] {
            let open = vec![100.0, 100.0, price, price];
            let low = open.iter().map(|o| o - 1.0).collect();
            let row = &run(open, low, long, 0.3).trades[0];
            assert_eq!((row.trade.exit_index, row.gap_exit), (2, true));
        }
        let gap = run(
            vec![100.0, 100.0, 90.0, 90.0],
            vec![99.0, 99.0, 89.0, 89.0],
            true,
            0.0,
        );
        let t = &gap.trades[0];
        assert_eq!((t.trade.entry_index, t.trade.exit_index), (1, 2));
        assert_eq!((t.entry_time, t.exit_time, t.gap_exit), (10, 1_020, true));
        let json = serde_json::to_value(t).expect("json");
        assert_eq!(
            (&json["entry_index"], &json["exit_time"], &json["gap_exit"]),
            (&1.into(), &1_020.into(), &true.into())
        );
        let inside = run(
            vec![100.0, 100.0, 99.0, 90.0],
            vec![99.0, 99.0, 97.0, 89.0],
            true,
            0.0,
        );
        let t = &inside.trades[0];
        assert_eq!((t.trade.exit_index, t.gap_exit), (2, false));
    }

    #[test]
    fn reads_a_csv_file_and_reports_what_it_did() {
        let dir = std::env::temp_dir().join(format!("fvbe-app-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("newest-first.csv");
        std::fs::write(
            &path,
            "time,open,high,low,close,volume\n2000,1.5,2,1,1.5,10\n1000,1.5,2,1,1.5,10\n",
        )
        .expect("write");
        let (c, info) = read_data(path.to_str().expect("utf8")).expect("read");
        assert_eq!((c.len(), info.rows_reversed), (2, true));
        assert_eq!(info.volume_column.as_deref(), Some("volume"));
        assert!(read_data("/nonexistent/x.csv")
            .expect_err("missing")
            .contains("cannot open"));
        std::fs::remove_file(&path).expect("cleanup");
        std::fs::remove_dir(&dir).expect("cleanup");
    }

    #[test]
    fn limits_candle_requests() {
        let (c, _) = generate_data(300_000, 1).expect("data");
        let slice = candle_slice(&c, 10, 20).expect("slice");
        assert_eq!(
            (slice.from, slice.time.len(), slice.volume.len()),
            (10, 10, 10)
        );
        assert_eq!(slice.time[0], c.time()[10]);
        assert!(candle_slice(&c, 0, MAX_CANDLE_SPAN).is_ok());
        let err = candle_slice(&c, 0, MAX_CANDLE_SPAN + 1).expect_err("span");
        assert!(err.contains("at most 200000"), "{err}");
        assert!(candle_slice(&c, 20, 10)
            .expect_err("backwards")
            .contains("backwards"));
        // Past the end: clamped. From past the end: an error.
        assert_eq!(
            candle_slice(&c, 299_990, 300_100)
                .expect("clamped")
                .time
                .len(),
            10
        );
        assert!(candle_slice(&c, 300_001, 300_002).is_err());
    }

    #[test]
    fn gives_every_time_as_bytes() {
        let c = candles(vec![-5, 0, 1_704_153_600_123], vec![1.0; 3], vec![2.0; 3]);
        let times: Vec<f64> = time_bytes(&c)
            .as_chunks()
            .0
            .iter()
            .map(|b| f64::from_le_bytes(*b))
            .collect();
        assert_eq!(times, [-5.0, 0.0, 1_704_153_600_123.0]);
    }

    /// Run with `cargo test --release -- --ignored --nocapture time_of_the_candle_times`.
    #[test]
    #[ignore = "a measurement"]
    fn time_of_the_candle_times_against_an_open_strategy() {
        let (c, _) = generate_data(500_000, 1).expect("data");
        let mut store = Store::default();
        let slice = candle_slice(&c, 0, MAX_CANDLE_SPAN).expect("slice");
        store.set_data(c).expect("data");
        store
            .set_strategies(random_strategies(20, 1).expect("s").0)
            .expect("set");
        let job = store.begin_run(Config::default()).expect("run");
        let m = run_job(&job, Duration::from_secs(1), |_| {}).expect("batch");
        let results = Results::new(&job.strategies, m, job.config);
        store
            .finish_run(&job, Ok(results), Duration::ZERO)
            .expect("finish");
        let timed = |what: &str, work: &dyn Fn() -> usize| {
            let mut ms: Vec<f64> = (0..15)
                .map(|_| {
                    let start = Instant::now();
                    std::hint::black_box(work());
                    start.elapsed().as_secs_f64() * 1e3
                })
                .collect();
            ms.sort_by(f64::total_cmp);
            println!("{what}: {:.2} ms, {} bytes", ms[7], work());
        };
        let candles = store.candles().expect("candles");
        timed("open_strategy with its JSON", &|| {
            let detail = store.detail_job(3).expect("job").run().expect("detail");
            serde_json::to_string(&detail).expect("json").len()
        });
        timed("get_candles JSON, one window", &|| {
            serde_json::to_string(&slice).expect("json").len()
        });
        timed("get_times", &|| time_bytes(&candles).len());
    }

    #[test]
    fn rejects_bad_generator_arguments() {
        assert!(generate_data(1, 1).is_err());
        assert!(generate_data(MAX_GENERATED_CANDLES + 1, 1).is_err());
        assert!(random_strategies(0, 1).is_err());
    }

    #[test]
    fn saves_and_loads_strategies() {
        let (all, _) = random_strategies(20, 3).expect("strategies");
        let dir = std::env::temp_dir().join(format!("fvbe-app-save-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("s.json");
        let p = path.to_str().expect("utf8");
        assert_eq!(write_strategies(p, &all, Some(&[5, 2])).expect("save"), 2);
        let (back, info) = read_strategies(p).expect("load");
        assert_eq!(back, [all[5].clone(), all[2].clone()]);
        assert_eq!((info.count, info.source.as_str()), (2, p));
        assert_eq!(write_strategies(p, &all, None).expect("save all"), 20);
        assert!(write_strategies(p, &all, Some(&[20]))
            .expect_err("id")
            .contains("id 20"));
        assert!(write_strategies(p, &all, Some(&[])).is_err());
        std::fs::write(&path, "{\"name\": 1}").expect("write");
        assert!(read_strategies(p)
            .expect_err("not an array")
            .contains("JSON array"));
        std::fs::write(&path, "[]").expect("write");
        assert!(read_strategies(p)
            .expect_err("empty")
            .contains("no strategies"));
        std::fs::remove_file(&path).expect("cleanup");
        std::fs::remove_dir(&dir).expect("cleanup");
    }

    #[test]
    fn one_run_at_a_time_and_loading_is_refused_during_it() {
        let mut store = Store::default();
        assert!(store
            .begin_run(Config::default())
            .expect_err("no data")
            .contains("no data"));
        store
            .set_data(generate_data(100, 1).expect("data").0)
            .expect("set");
        assert!(store
            .begin_run(Config::default())
            .expect_err("no strategies")
            .contains("no strategies"));
        store
            .set_strategies(random_strategies(5, 1).expect("s").0)
            .expect("set");
        let bad = Config {
            trade_value: 0.0,
            ..Config::default()
        };
        assert!(store
            .begin_run(bad)
            .expect_err("config")
            .contains("invalid configuration"));
        assert!(!store.cancel_run());
        let job = store.begin_run(Config::default()).expect("run");
        assert!(store
            .begin_run(Config::default())
            .expect_err("second run")
            .contains("a run is active"));
        assert!(store
            .set_strategies(vec![])
            .expect_err("busy")
            .contains("a run is active"));
        assert!(store.cancel_run());
        assert!(job.control.is_cancelled());
        let err = store
            .finish_run(&job, Err("the run was cancelled".into()), Duration::ZERO)
            .expect_err("cancelled");
        assert!(err.contains("cancelled"));
        // Free again.
        assert!(store.begin_run(Config::default()).is_ok());
    }

    #[test]
    fn runs_a_small_batch_end_to_end() {
        let mut store = Store::default();
        let (candles, info) = generate_data(600, 7).expect("data");
        assert_eq!(info.candles, 600);
        store.set_data(candles).expect("data");
        let (strategies, set) = random_strategies(40, 7).expect("strategies");
        assert_eq!(set.long_only + set.short_only + set.both, 40);
        store.set_strategies(strategies).expect("strategies");
        // Nothing to show before the run.
        let empty = query(&store.results(), &q(SortKey::Id, false)).expect("empty");
        assert_eq!((empty.total, empty.matched), (0, 0));
        assert!(store.detail_job(0).is_err());

        let job = store.begin_run(Config::default()).expect("run");
        let events = std::sync::Mutex::new(Vec::new());
        let started = Instant::now();
        let metrics = run_job(&job, Duration::from_millis(1), |p| {
            events.lock().expect("lock").push(p);
        })
        .expect("batch");
        let results = Results::new(&job.strategies, metrics, job.config);
        let summary = store
            .finish_run(&job, Ok(results), started.elapsed())
            .expect("finish");
        assert_eq!(
            (summary.run_id, summary.strategies, summary.candles),
            (1, 40, 600)
        );
        let events = events.into_inner().expect("events");
        let last = events.last().expect("a final event");
        assert_eq!((last.run_id, last.done, last.total), (1, 40, 40));
        assert!(events.windows(2).all(|w| w[0].done <= w[1].done));

        let page = query(&store.results(), &q(SortKey::NetProfit, true)).expect("page");
        assert_eq!((page.total, page.matched, page.rows.len()), (40, 40, 40));
        assert!(page
            .rows
            .windows(2)
            .all(|w| w[0].metrics.net_profit >= w[1].metrics.net_profit));
        let s = stats(&store.results(), &[], None, None);
        assert_eq!(s.len(), 7);
        assert_eq!(s[0].bins.iter().sum::<usize>(), 40);

        // The detail of a row agrees with its metrics, and has one equity value per candle.
        let top = &page.rows[0];
        let detail = store
            .detail_job(top.id)
            .expect("job")
            .run()
            .expect("detail");
        assert_eq!(
            (detail.id, detail.name.as_str()),
            (top.id, top.name.as_str())
        );
        assert_eq!(detail.metrics, top.metrics);
        assert_eq!(detail.equity.len(), 600);
        assert_eq!(detail.trades.len(), top.metrics.trades as usize);
        assert_eq!(detail.strategy["name"], top.name.as_str());
        assert!(store.detail_job(40).expect_err("id").contains("id 40"));

        // New strategies clear the results.
        store
            .set_strategies(random_strategies(3, 9).expect("s").0)
            .expect("set");
        assert_eq!(store.results().entries.len(), 0);
    }

    #[test]
    fn a_cancelled_run_is_an_error_and_keeps_old_results() {
        let mut store = Store::default();
        store
            .set_data(generate_data(600, 1).expect("d").0)
            .expect("set");
        store
            .set_strategies(random_strategies(10, 1).expect("s").0)
            .expect("set");
        let first = store.begin_run(Config::default()).expect("run");
        let m = run_job(&first, Duration::from_millis(50), |_| {}).expect("batch");
        finish_ok(&mut store, &first, m).expect("finish");
        let second = store.begin_run(Config::default()).expect("run");
        assert!(store.cancel_run());
        let err = run_job(&second, Duration::from_millis(50), |_| {}).expect_err("cancelled");
        assert_eq!(err, Error::Cancelled);
        store
            .finish_run(&second, Err(err.to_string()), Duration::ZERO)
            .expect_err("cancelled");
        let page = query(&store.results(), &q(SortKey::Id, false)).expect("old results");
        assert_eq!(page.total, 10);
    }

    /// A store with data, strategies and the results of one finished `run`.
    fn store_with_results() -> Mutex<Store> {
        let store = Mutex::new(Store::default());
        {
            let mut s = lock(&store);
            s.set_data(generate_data(3_000, 2).expect("d").0)
                .expect("set");
            s.set_strategies(random_strategies(300, 2).expect("s").0)
                .expect("set");
        }
        let summary =
            run(&store, Config::default(), Duration::from_millis(5), |_| {}).expect("run");
        assert_eq!((summary.run_id, summary.strategies), (1, 300));
        store
    }

    fn total_and_ids(store: &Mutex<Store>) -> (usize, Vec<usize>) {
        let results = lock(store).results();
        let page = query(&results, &q(SortKey::NetProfit, true)).expect("page");
        (page.total, page.rows.iter().map(|r| r.id).collect())
    }

    #[test]
    fn run_refuses_a_second_run_with_the_busy_text() {
        let store = store_with_results();
        let job = lock(&store).begin_run(Config::default()).expect("begin");
        let err = run(&store, Config::default(), Duration::from_millis(5), |_| {})
            .expect_err("second run");
        assert_eq!(err, BUSY);
        // The refused call did not end the active run.
        assert!(lock(&store).cancel_run());
        assert!(job.control.is_cancelled());
        assert_eq!(total_and_ids(&store).0, 300);
    }

    #[test]
    fn run_cancelled_keeps_the_previous_results_and_serves_them() {
        let store = store_with_results();
        let before = total_and_ids(&store);
        // A tick at once, from the progress thread, cancels the run while the batch is working.
        let err = run(&store, Config::default(), Duration::ZERO, |_| {
            lock(&store).cancel_run();
        })
        .expect_err("cancelled");
        assert!(err.contains("cancelled"), "{err}");
        assert_eq!(total_and_ids(&store), before);
        // The slot is free: a new run works and is run 3 (the cancelled run was run 2).
        let again = run(&store, Config::default(), Duration::from_millis(5), |_| {}).expect("run");
        assert_eq!(again.run_id, 3);
    }

    #[test]
    fn run_that_panics_frees_the_slot_and_keeps_the_previous_results() {
        let store = store_with_results();
        let before = total_and_ids(&store);
        let err = run(&store, Config::default(), Duration::from_millis(5), |_| {
            panic!("the progress sink fails");
        })
        .expect_err("panic");
        assert!(err.contains("the run failed"), "{err}");
        assert_eq!(total_and_ids(&store), before);
        assert!(!lock(&store).cancel_run(), "the slot is free");
        assert!(run(&store, Config::default(), Duration::from_millis(5), |_| {}).is_ok());
    }

    #[test]
    fn pages_of_one_query_come_from_one_cached_order() {
        let r = sample();
        let mut query_ = q(SortKey::NetProfit, true);
        query_.search = Some("A".into());
        let all = ids(&r, &query_);
        assert_eq!(cached(&r), 1);
        // The same query with other offsets and limits is a slice of the same list.
        for (offset, limit) in [(0, 2), (1, 3), (3, 2), (4, 100), (100, 5)] {
            query_.offset = offset;
            query_.limit = limit;
            let page = query(&r, &query_).expect("page");
            let want: Vec<usize> = all.iter().copied().skip(offset).take(limit).collect();
            assert_eq!(page.rows.iter().map(|x| x.id).collect::<Vec<_>>(), want);
            assert_eq!((page.matched, page.offset), (all.len(), offset));
        }
        assert_eq!(cached(&r), 1);
        // Another sort, filter, search or side is another key: its own order, never a stale one.
        let mut other = q(SortKey::NetProfit, false);
        other.search = query_.search.clone();
        // Ascending: ties (ids 0, 2, 6 of 100) still go by id.
        assert_eq!(ids(&r, &other), [1, 3, 7, 0, 2, 6, 4]);
        other = q(SortKey::NetProfit, true);
        other.search = Some("a".into());
        assert_eq!(ids(&r, &other), all, "the search has no case");
        other.filters = vec![RangeFilter {
            key: MetricKey::NetProfit,
            min: Some(100.0),
            max: None,
        }];
        assert_eq!(ids(&r, &other), [4, 0, 2, 6]);
        other.side = Some(SideFilter::Both);
        assert_eq!(ids(&r, &other), [4, 2]);
        assert_eq!(cached(&r), 4);
        // The cache has a limit, and the newest key is first.
        for sort in [SortKey::Id, SortKey::Name, SortKey::Sharpe] {
            ids(&r, &q(sort, false));
        }
        assert_eq!(cached(&r), ORDER_CACHE);
        query_.offset = 0;
        assert_eq!(query(&r, &query_).expect("page").matched, all.len());
    }

    #[test]
    fn a_new_run_has_its_own_empty_cache() {
        let store = store_with_results();
        let old = lock(&store).results();
        let old_ids = ids(&old, &q(SortKey::NetProfit, true));
        assert_eq!(cached(&old), 1);
        // New strategies clear the results; the old handle stays valid for a query in flight.
        lock(&store)
            .set_strategies(random_strategies(20, 8).expect("s").0)
            .expect("set");
        let cleared = lock(&store).results();
        assert_eq!((cached(&cleared), cleared.entries.len()), (0, 0));
        assert_eq!(ids(&old, &q(SortKey::NetProfit, true)), old_ids);
        // A new run makes new results with an empty cache, and the queries see its numbers.
        run(&store, Config::default(), Duration::from_millis(5), |_| {}).expect("run");
        let fresh = lock(&store).results();
        assert!(!Arc::ptr_eq(&old, &fresh));
        assert_eq!((cached(&fresh), fresh.entries.len()), (0, 20));
        assert_eq!(ids(&fresh, &q(SortKey::NetProfit, true)).len(), 20);
    }

    /// A rising price, so that a long that never exits wins its one trade, and a short loses it.
    fn rising_data() -> Candles {
        let low: Vec<f64> = (0..60).map(|i| 99.5 + f64::from(i)).collect();
        let high: Vec<f64> = (0..60).map(|i| 100.5 + f64::from(i)).collect();
        candles((0..60).map(|i| i64::from(i) * 60_000).collect(), low, high)
    }

    #[test]
    fn profit_factor_semantics_hold_in_real_results() {
        let never = || {
            Rule::Is(
                Operand::Price(PriceField::Close),
                Op::Above,
                Operand::Value(1e9),
            )
        };
        let wide_stop = || Some(Level::Percent { value: 50.0 });
        let side_with = |entry| SideRules {
            entry,
            exit: None,
            stop: wide_stop(),
            target: None,
        };
        let strategies = vec![
            // 0: one trade to the end of the data, with a profit and no loss.
            Strategy {
                name: "wins".into(),
                long: Some(side_with(rule())),
                short: None,
            },
            // 1: its entry never fires: no trades.
            Strategy {
                name: "idle".into(),
                long: Some(side_with(never())),
                short: None,
            },
            // 2: a short in a rising market: one losing trade.
            Strategy {
                name: "loses".into(),
                long: None,
                short: Some(side_with(rule())),
            },
        ];
        // The rule above is close > 100: true from the start of the rising data.
        let mut store = Store::default();
        store.set_data(rising_data()).expect("set");
        store.set_strategies(strategies).expect("set");
        let job = store.begin_run(Config::default()).expect("run");
        let m = run_job(&job, Duration::from_millis(50), |_| {}).expect("batch");
        finish_ok(&mut store, &job, m).expect("finish");

        let page = query(&store.results(), &q(SortKey::ProfitFactor, true)).expect("page");
        let no_loss = |r: &&ResultRow| r.metrics.profit_factor.is_none() && r.metrics.trades > 0;
        let no_trades = |r: &&ResultRow| r.metrics.trades == 0;
        // The data makes both cases, so the checks below are not empty.
        assert_eq!(page.rows.iter().filter(no_loss).count(), 1);
        assert_eq!(page.rows.iter().filter(no_trades).count(), 1);
        // No loss sorts first (as +infinity), a real ratio next, no trades last.
        let order: Vec<usize> = page.rows.iter().map(|r| r.id).collect();
        assert_eq!(order, [0, 2, 1]);
        assert_eq!(page.rows[1].metrics.profit_factor, Some(0.0));
        assert_eq!(page.rows[2].metrics.profit_factor, None);
    }

    /// `n` results without an engine run. Ties are common, a few values are null.
    fn synthetic_results(n: usize) -> Results {
        let mut x = 0x9E37_79B9_7F4A_7C15_u64;
        let mut next = move || {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            x
        };
        let entries = (0..n)
            .map(|id| {
                let (a, b) = (next(), next());
                let name = format!("strategy-{}", a % 100_000);
                Entry {
                    id,
                    name_lower: name.to_lowercase(),
                    name,
                    long: b & 1 == 0 || b & 2 == 0,
                    short: b & 1 == 1 || b & 2 == 0,
                    metrics: Metrics {
                        net_profit: (a % 200_000) as f64 / 10.0 - 10_000.0,
                        max_drawdown: (b % 500_000) as f64 / 10.0,
                        max_drawdown_pct: (b % 1_000) as f64 / 1_000.0,
                        sharpe: (a % 7 != 0).then(|| (b % 6_000) as f64 / 1_000.0 - 2.0),
                        profit_factor: (a % 11 != 0).then(|| (b % 5_000) as f64 / 1_000.0),
                        win_rate: (a % 13 != 0).then(|| (a % 1_001) as f64 / 1_000.0),
                        trades: (b % 400) as u32,
                    },
                }
            })
            .collect();
        Results {
            entries,
            config: Config::default(),
            orders: Mutex::new(Vec::new()),
        }
    }

    /// Run with: `cargo test --release -- --ignored --nocapture one_million_results`.
    #[test]
    #[ignore = "a timing, not a check"]
    fn one_million_results_time_of_a_query_a_cached_page_and_the_stats() {
        let time = |what: &str, work: &mut dyn FnMut()| {
            let start = Instant::now();
            work();
            let took = start.elapsed();
            println!("{what}: {took:?}");
            took
        };
        let r = synthetic_results(1_000_000);
        let mut by_profit = q(SortKey::NetProfit, true);
        by_profit.limit = MAX_PAGE;
        let first = time("first query (filter + sort 1M, page 0)", &mut || {
            let page = query(&r, &by_profit).expect("page");
            assert_eq!((page.total, page.matched), (1_000_000, 1_000_000));
        });
        by_profit.offset = 1_000;
        let mut second_page = Vec::new();
        let cached = time("second page of the same query (cached)", &mut || {
            second_page = ids(&r, &by_profit);
        });
        assert_eq!(second_page.len(), MAX_PAGE);
        by_profit.offset = 500_000;
        time("page 500 of the same query (cached)", &mut || {
            assert_eq!(ids(&r, &by_profit).len(), MAX_PAGE);
        });
        let mut by_name = q(SortKey::Name, false);
        by_name.limit = MAX_PAGE;
        by_name.side = Some(SideFilter::Both);
        by_name.filters = vec![RangeFilter {
            key: MetricKey::Trades,
            min: Some(50.0),
            max: None,
        }];
        time("first query, name sort + filter + side", &mut || {
            assert!(!ids(&r, &by_name).is_empty());
        });
        let filters = by_name.filters.clone();
        time("stats (7 metrics, filtered)", &mut || {
            assert_eq!(stats(&r, &filters, None, Some(SideFilter::Both)).len(), 7);
        });
        time("stats (7 metrics, no filter)", &mut || {
            assert_eq!(stats(&r, &[], None, None).len(), 7);
        });
        assert!(cached < first, "{cached:?} is not faster than {first:?}");
    }
}
