# Benchmark

Measured on 22-12-2026 with `target/release/fvbe bench` (release build, `target-cpu=x86-64-v3`).
The time includes the indicator calculation: it is the whole `run_batch` call. Data: `data::synthetic`
(1-hour candles), strategies: `random::strategies`, seed 1.

Machine: AMD Ryzen 7 4800H (8 cores, 16 threads), 15 GiB RAM, Linux. Other programs were busy during the
runs: the load average was 4.8 before and 10.6 after. The numbers on an idle machine can be better.

| Run | Strategies x candles | Threads | Runs (s) | Median | Strategies/s | Peak RSS |
|---|---|---|---|---|---|---|
| Target | 10,000 x 100,000 | 16 | 2.133, 1.964, 2.160, 2.093, 2.028 | **2.093 s** | 4,777 | 113 MiB |
| Physical cores | 10,000 x 100,000 | 8 | 2.187, 2.122, 2.208, 2.174, 2.407 | 2.187 s | 4,572 | 101 MiB |
| One thread | 1,000 x 100,000 | 1 | 1.193, 1.152, 1.145 | 1.152 s | 868 | 84 MiB |

- Result: **PASS**. 2.09 s against the target of 5 s (2.4 times faster than the target).
- Work done: 25,769,841 trades in total, 1,000 million candle steps, about 0.48 billion candle steps/s.
- One thread needs 1.15 ms per strategy. 16 threads are 5.5 times faster than one, 8 threads 5.3 times:
  the machine was busy, and the second thread of a core adds little to this kind of loop.
- Memory stays low because a batch keeps only the metrics: no trades and no equity curve.

Repeat: `cargo build --release -p fvbe-cli && ./target/release/fvbe bench --runs 5`.
