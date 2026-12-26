# Source of `app/src/ui`

Copied from the Helios library of the UULCS repository
(`prometeo--uxui-libraries-components-storybook`, `libraries/helios`, commit `aca7351`).
Helios is the SolidJS port of the design system of `helios-nautilus-backtester-ui` (commit `3e2c110`).
Licenses: `NOTICE` (MIT for Helios, Apache 2.0 for TradingView Lightweight Charts 5.2.1) and `licenses/`.
Helios bundles no fonts: it uses the system font stack, so there is no font license to carry.

The folder keeps the Helios structure: `theme/`, `components/`, `charts/`, `lib/`, `domain.ts`, `assets/`.
The unit tests of the copied pure modules came with them (`*.test.ts`).

## Taken as they are

- Components: Badge, Button, ContextMenu, Dialog, Fields (Field, TextInput, NumberField, Checkbox,
  Segmented), Icons, MetricStrip, Modal, modalStack, Panel (Panel, EmptyState, ErrorState, ErrorBox),
  ProgressBar, Select, Skeleton, SplitPane, StatTile, Tabs, Toast, Tooltip, tone.
- Charts: EquityChart (+ equity, lwc, theme, link, sync, timemap, resample, compare), HistogramChart
  (+ histogram), LineChart (+ line), markers.
- Lib: fmt, fuzzy, numeric, vwindow, shortcuts, resize, ids, heat.

## Adapted

- `theme/index.css`: Tailwind scans the whole app (`@source "../../"`), not only this folder.
- `lib/storage.ts`: key prefix `fvbe.` instead of `helios.`.
- `components/CommandPalette.tsx`: the Nautilus command list (`buildCommands`, `lib/nav`) is left out;
  the app passes its commands. A `placeholder` prop.
- `components/VirtualTable.tsx`: `onHeaderClick` (sort in the backend), `Cell.node` and `Cell.tip`,
  `Column.tip`, `onRowActivate` (double click and Enter), `onRowContext`, `reveal`, `empty`, `id`, `label`.
- `components/Icons.tsx`: two more icons, `chevron-up` and `chevron-left`.
- `LogoMark` and `assets/logo-mark.svg`: the FVBE mark (equity curves and the best one), not the Nautilus shell.
  The desktop icons come from `src-tauri/icons/app-icon.svg` (`app-icon-small.svg` up to 32 px).
- The copied tests run in Node, not jsdom; `app/tests/setup.ts` gives the component modules a stub
  window for the delegated events of the compiled JSX.

## Not taken

PriceChart (bound to the Nautilus catalog windows and timeframes; FVBE has its own `CandleChart` in
`fvbe/`), CompareChart, TimeframeBar, SearchModal, ParamForm, DataTable (sorts in the
browser; FVBE sorts in the backend), Activity, the `search`, `params`, `strategy`, `nav` and `activity`
modules, and the Storybook helpers.

## New for FVBE (`fvbe/`)

Built on the Helios tokens and chart layer, for this domain:

- `MetricFilter` (+ `filterGeometry`): a range filter with the distribution of the metric; drag or type.
- `ScatterPlot` (+ `scatter`): the strategy map on a canvas, with the best edge (Pareto front) and a box
  brush that sets two filters.
- `CandleChart` (+ `tradeMarkers`): candles, volume and trade markers on the Helios `lwc` wrapper, linked
  to the `EquityChart` with `PriceLink`; only the markers in view are drawn.
- `RuleTree`, `JsonView`: the rules of a strategy as a tree, and its JSON in the Helios code colours.
- `Kbd`, `Callout`, `SideBadges`, `KeyValue`: small parts.
