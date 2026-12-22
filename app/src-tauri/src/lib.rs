//! The Tauri side of FVBE: commands that move arguments in and results out. The logic is in
//! `core` and has no Tauri types, so `cargo test` runs it without a window.
pub mod core;

use crate::core::{
    CandleSlice, DataInfo, MetricStats, RangeFilter, ResultPage, ResultQuery, RunSummary,
    SideFilter, Store, StrategyDetail, StrategySetInfo,
};
use fvbe_engine::Config;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tauri::{Emitter, State};

/// The progress event is sent about 10 times a second.
const PROGRESS_EVERY: Duration = Duration::from_millis(100);

/// The store is in an `Arc`, so that a blocking task can own a handle to it.
#[derive(Default)]
struct AppState(Arc<Mutex<Store>>);

impl AppState {
    fn store(&self) -> MutexGuard<'_, Store> {
        core::lock(&self.0)
    }
}

/// Runs heavy work (file reads, big sorts) off the async runtime's threads.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| format!("the task failed: {e}"))?
}

#[tauri::command]
async fn load_data(state: State<'_, AppState>, path: String) -> Result<DataInfo, String> {
    let (candles, info) = blocking(move || core::read_data(&path)).await?;
    state.store().set_data(candles)?;
    Ok(info)
}

#[tauri::command]
async fn generate_data(
    state: State<'_, AppState>,
    candles: usize,
    seed: u64,
) -> Result<DataInfo, String> {
    let (candles, info) = blocking(move || core::generate_data(candles, seed)).await?;
    state.store().set_data(candles)?;
    Ok(info)
}

#[tauri::command]
async fn get_candles(
    state: State<'_, AppState>,
    from: usize,
    to: usize,
) -> Result<CandleSlice, String> {
    let candles = state.store().candles()?;
    core::candle_slice(&candles, from, to)
}

/// Raw bytes, not JSON: see `core::time_bytes`.
#[tauri::command]
async fn get_times(state: State<'_, AppState>) -> Result<tauri::ipc::Response, String> {
    let candles = state.store().candles()?;
    blocking(move || Ok(tauri::ipc::Response::new(core::time_bytes(&candles)))).await
}

#[tauri::command]
async fn generate_strategies(
    state: State<'_, AppState>,
    count: usize,
    seed: u64,
) -> Result<StrategySetInfo, String> {
    let (strategies, info) = blocking(move || core::random_strategies(count, seed)).await?;
    state.store().set_strategies(strategies)?;
    Ok(info)
}

#[tauri::command]
async fn load_strategies(
    state: State<'_, AppState>,
    path: String,
) -> Result<StrategySetInfo, String> {
    let (strategies, info) = blocking(move || core::read_strategies(&path)).await?;
    state.store().set_strategies(strategies)?;
    Ok(info)
}

#[tauri::command]
async fn save_strategies(
    state: State<'_, AppState>,
    path: String,
    ids: Option<Vec<usize>>,
) -> Result<usize, String> {
    let strategies = state.store().strategies()?;
    blocking(move || core::write_strategies(&path, &strategies, ids.as_deref())).await
}

#[tauri::command]
fn default_config() -> Config {
    Config::default()
}

#[tauri::command]
async fn run_batch(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    config: Config,
) -> Result<RunSummary, String> {
    // The whole run (begin, batch, store) is in `core::run`: it frees the run slot on a panic.
    let store = state.0.clone();
    blocking(move || {
        core::run(&store, config, PROGRESS_EVERY, |p| {
            let _ = app.emit("run-progress", p);
        })
    })
    .await
}

#[tauri::command]
async fn cancel_run(state: State<'_, AppState>) -> Result<bool, String> {
    Ok(state.store().cancel_run())
}

#[tauri::command]
async fn query_results(
    state: State<'_, AppState>,
    query: ResultQuery,
) -> Result<ResultPage, String> {
    // The filter and the sort of a big result set run off the runtime and without the lock.
    let results = state.store().results();
    blocking(move || core::query(&results, &query)).await
}

#[tauri::command]
async fn result_stats(
    state: State<'_, AppState>,
    filters: Vec<RangeFilter>,
    search: Option<String>,
    side: Option<SideFilter>,
) -> Result<Vec<MetricStats>, String> {
    let results = state.store().results();
    blocking(move || Ok(core::stats(&results, &filters, search.as_deref(), side))).await
}

#[tauri::command]
async fn open_strategy(state: State<'_, AppState>, id: usize) -> Result<StrategyDetail, String> {
    let job = state.store().detail_job(id)?;
    blocking(move || job.run()).await
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            load_data,
            generate_data,
            get_candles,
            get_times,
            generate_strategies,
            load_strategies,
            save_strategies,
            default_config,
            run_batch,
            cancel_run,
            query_results,
            result_stats,
            open_strategy,
        ])
        .run(tauri::generate_context!())
        .expect("error while running the FVBE app");
}
