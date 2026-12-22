# Rules for subagents

- Read `docs/SPEC.md` first. It is the contract. If a trading rule is missing or contradicts itself,
  report it and do not guess.
- Continue until your task is complete and checked. Do not stop at a partial result.
- Change only the paths that your brief gives you. Other agents work in the same folder at the same time.
  If you need a change in another file, report it.
- **No local cargo, npm or browser work.** Run everything on the build node, from the repo root:
  `.dccs/bin/dccs run --workspace <your-task-id> --profile rust --timeout 600 --wait 100 -- 'set -e; <commands>'`
  (`/bin/sh`; one quoted argument). Exit 125 = still running: use `.dccs/bin/dccs logs <job> --follow`
  under `timeout 110`, or `dccs job <job>`. The node syncs the whole folder, so your job can see half-done
  files of others: check with `-p <your crate>` and tell their errors from yours.
  Do not pipe into `tail` without checking the real exit code. The node can be busy: wait, do not go local.
- Make slow commands finish sooner, but run every check that you normally run, as often as you normally run it:
  - Run parts that do not depend on each other (fmt, clippy, test groups) at the same time in one tool call.
    Two jobs at the same time need two workspaces (`<id>` and `<id>-b`), or one job with `a & b & wait` that
    checks each exit code. The node gives us 1 to 2 slots of 3 CPUs, so do not start more than 2 jobs.
  - Keep using the same workspace: its second build is warm.
  - A script that checks or measures something ends in about a minute, unless a reliable answer needs longer.
  - Search with `git grep` or `rg` in named folders, never in a whole tree with `target` or `node_modules`.
- Never print or copy the content of `.dccs/config.json`.
- Do not commit and do not stage. Delete only files that you made.
- This is an MVP: small, clear code. No abstraction without a second user. Comments say why, not what.
- `cargo fmt` and `cargo clippy --all-targets -- -D warnings` must be clean for your crate. Format locally with
  `rustfmt --edition 2021 <your files>` (this is light and permitted).
- Text for people: English, short sentences.
- Final report, 30 lines or less: files changed, the exact check commands with their real results, open problems.

## App phase (frontend only)

- Rust (`app/src-tauri`) builds and tests run on the node with `--profile tauri`.
- Frontend: the node runs the type check, the tests and the build (`--profile tauri` has Node 22 and pnpm).
  Locally, one `pnpm install` and a static build for screenshots are permitted, under `nice -n 10`, one at
  a time; vitest with `--maxWorkers=2`. Local Node is 20: if a tool needs 22, use the node instead.
- Screenshots: Playwright with the Chromium in `~/.cache/ms-playwright`, against `vite preview` on a free
  port (check `ss -ltn` first). Stop only the PIDs that you started.
