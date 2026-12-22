/**
 * A range filter for one metric with its distribution: drag on the histogram to choose the range,
 * or type the bounds. The light bars are all strategies of the run; the strong bars are the ones
 * that pass the other filters; the bars inside the range are the brand colour. New in FVBE.
 */
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import type { MetricKey, MetricStats } from '../../api/types';
import { METRICS, boundText, fromInput, inputUnit, toInput } from '../../lib/metrics';
import { count, num } from '../../lib/format';
import { filterText, type Bounds } from '../../state/query';
import { cleanNumber } from '../../state/inputs';
import { Icon } from '../components/Icons';
import { observeSize } from '../lib/resize';
import { bars, binCount, domain, roundStep, roundTo, valueAt, xAt } from './filterGeometry';

export interface MetricFilterProps {
  metric: MetricKey;
  base?: MetricStats;
  cross?: MetricStats;
  bounds?: Bounds;
  onChange: (bounds: Bounds) => void;
  /** `true` while the stats load the first time. */
  loading?: boolean;
  /**
   * Profit factor only: the strategies of `cross` with the value +∞ (trades, no losing trade). The
   * stats count them in `missing`, because the bins hold only finite values.
   */
  infinite?: number;
}

const HEIGHT = 34;

export function MetricFilter(props: MetricFilterProps) {
  const meta = () => METRICS[props.metric];
  const integer = () => meta().unit === 'count';
  let host!: HTMLDivElement;
  const [width, setWidth] = createSignal(0);
  const [drag, setDrag] = createSignal<[number, number]>();
  const [hover, setHover] = createSignal<number>();
  onMount(() => {
    setWidth(host.clientWidth);
    const stop = observeSize(host, (w) => setWidth(w));
    onCleanup(() => stop?.());
  });

  const dom = () => domain(props.base, props.cross);
  /** The strategies with no value. `missing` of the stats also counts the ∞ ones: they are shown apart. */
  const empty = () => Math.max(0, (props.cross?.missing ?? 0) - (props.infinite ?? 0));
  const active = () => props.bounds && (props.bounds.min !== undefined || props.bounds.max !== undefined);
  const range = (): [number, number] | undefined => {
    const d = drag();
    if (d) return [Math.min(d[0], d[1]), Math.max(d[0], d[1])];
    const b = props.bounds;
    const dm = dom();
    if (!b || !dm || (b.min === undefined && b.max === undefined)) return undefined;
    return [b.min ?? -Infinity, b.max ?? Infinity];
  };
  const inRange = (from: number, to: number) => {
    const r = range();
    return !r || (to > r[0] && from <= r[1]);
  };
  const crossPeak = () => Math.max(1, ...(props.cross?.bins ?? [1]));
  const baseBars = () => {
    const dm = dom();
    return dm ? bars(props.base, dm, width(), HEIGHT) : [];
  };
  const crossBars = () => {
    const dm = dom();
    return dm ? bars(props.cross, dm, width(), HEIGHT, Math.max(crossPeak(), 1)) : [];
  };

  const pointerValue = (event: PointerEvent) => {
    const dm = dom();
    if (!dm) return undefined;
    const rect = host.getBoundingClientRect();
    return roundTo(valueAt(event.clientX - rect.left, dm, rect.width), roundStep(dm, integer()));
  };
  let startX = 0;
  let anchor: number | undefined;
  const onDown = (event: PointerEvent) => {
    const v = pointerValue(event);
    const dm = dom();
    if (v === undefined || !dm || event.button !== 0) return;
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    startX = event.clientX;
    // A press near a bound moves that bound; elsewhere it starts a new range. When the other side is
    // open, the anchor is the end of the axis: `onUp` then leaves that side open.
    const b = props.bounds;
    const near = (bound: number | undefined) => bound !== undefined && Math.abs(xAt(bound, dm, width()) - (event.clientX - host.getBoundingClientRect().left)) < 7;
    if (b && near(b.min)) anchor = b.max ?? dm[1];
    else if (b && near(b.max)) anchor = b.min ?? dm[0];
    else anchor = v;
    setDrag([anchor, v]);
  };
  const onMove = (event: PointerEvent) => {
    const v = pointerValue(event);
    setHover(v);
    if (drag() && anchor !== undefined && v !== undefined) setDrag([anchor, v]);
  };
  const onUp = (event: PointerEvent) => {
    const d = drag();
    setDrag(undefined);
    anchor = undefined;
    if (!d || Math.abs(event.clientX - startX) < 3) return;
    const dm = dom()!;
    const [lo, hi] = [Math.min(d[0], d[1]), Math.max(d[0], d[1])];
    // A range that reaches the end of the axis is open on that side.
    const step = roundStep(dm, integer());
    props.onChange({ min: lo <= dm[0] + step / 2 ? undefined : lo, max: hi >= dm[1] - step / 2 ? undefined : hi });
  };

  const hoverText = () => {
    const v = hover();
    const s = props.cross;
    const dm = dom();
    if (v === undefined || !s || !dm || s.min == null || s.max == null) return undefined;
    return `${boundText(props.metric, v)} \u00b7 ${count(binCount(s, v, dm))} here`;
  };

  const rangeX = () => {
    const r = range();
    const dm = dom();
    if (!r || !dm) return undefined;
    const w = width();
    return [Number.isFinite(r[0]) ? xAt(r[0], dm, w) : 0, Number.isFinite(r[1]) ? xAt(r[1], dm, w) : w] as const;
  };

  return (
    <div class="flex flex-col gap-1 py-2 border-b border-border/60" data-filter={props.metric}>
      <div class="flex items-center gap-1.5 min-w-0 h-5">
        <span class="text-xs font-semibold text-text-0 truncate" data-tip={meta().help}>
          {meta().label}
        </span>
        <Show when={active()}>
          <span class="text-xs text-accent-2 truncate">{filterText(props.metric, props.bounds!).slice(meta().short.length + 1)}</span>
        </Show>
        <span class="flex-1" />
        <Show when={empty() > 0}>
          <span class="text-2xs text-text-1 whitespace-nowrap" data-tip="These strategies have no value for this metric, for example because they have no trades. They never pass a bounded filter.">
            {count(empty())} empty
          </span>
        </Show>
        <Show when={(props.infinite ?? 0) > 0}>
          <span
            class="text-2xs text-text-1 whitespace-nowrap tabular-nums"
            data-tip="These strategies have trades and no losing trade: their profit factor is \u221e. It counts as +\u221e: it passes a minimum and fails a maximum. The histogram shows only the finite values."
          >
            {`${count(props.infinite!)} at \u221e`}
          </span>
        </Show>
        <Show when={active()}>
          <button
            type="button"
            class="inline-flex h-5 w-5 items-center justify-center rounded-xs text-text-1 hover:bg-bg-hover hover:text-text-0"
            aria-label={`Clear the ${meta().label} filter`}
            data-tip="Clear this filter"
            onClick={() => props.onChange({})}
          >
            <Icon kind="close" size={12} />
          </button>
        </Show>
      </div>
      <div
        ref={host}
        class="relative w-full cursor-crosshair select-none touch-none"
        style={{ height: `${HEIGHT}px` }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerLeave={() => setHover(undefined)}
        onDblClick={() => props.onChange({})}
        aria-hidden="true"
      >
        <Show when={!props.loading && dom()} fallback={<div class="skeleton absolute inset-x-0 bottom-0 h-3" />}>
          <svg width={width()} height={HEIGHT} class="block overflow-visible">
            <For each={baseBars()}>
              {(b) => <rect x={b.x} y={HEIGHT - b.height} width={b.width} height={b.height} class="fill-(--text-1)" fill-opacity={0.16} />}
            </For>
            <For each={crossBars()}>
              {(b) => (
                <rect
                  x={b.x}
                  y={HEIGHT - b.height}
                  width={b.width}
                  height={b.height}
                  class={inRange(b.from, b.to) ? 'fill-(--accent-2)' : 'fill-(--text-1)'}
                  fill-opacity={inRange(b.from, b.to) ? 0.9 : 0.35}
                />
              )}
            </For>
            <line x1="0" x2={width()} y1={HEIGHT - 0.5} y2={HEIGHT - 0.5} class="stroke-(--border)" />
            <Show when={rangeX()}>
              {(r) => (
                <>
                  <rect x={r()[0]} y="0" width={Math.max(r()[1] - r()[0], 1)} height={HEIGHT} class="fill-(--accent-soft)" />
                  <line x1={r()[0]} x2={r()[0]} y1="0" y2={HEIGHT} class="stroke-(--accent-2)" stroke-width="1.5" />
                  <line x1={r()[1]} x2={r()[1]} y1="0" y2={HEIGHT} class="stroke-(--accent-2)" stroke-width="1.5" />
                </>
              )}
            </Show>
          </svg>
          <Show when={hoverText()}>
            {(t) => (
              <span class="pointer-events-none absolute -top-0.5 right-0 rounded-xs bg-bg-2/90 px-1 text-2xs text-text-1 tabular-nums">{t()}</span>
            )}
          </Show>
        </Show>
      </div>
      <div class="flex items-center gap-1.5">
        <BoundInput metric={props.metric} which="min" bounds={props.bounds} placeholder={props.base?.min ?? undefined} onChange={props.onChange} />
        <span class="text-text-1 text-xs" aria-hidden="true">
          {'\u2013'}
        </span>
        <BoundInput metric={props.metric} which="max" bounds={props.bounds} placeholder={props.base?.max ?? undefined} onChange={props.onChange} />
        <span class="w-7 shrink-0 text-2xs text-text-1">{inputUnit(props.metric)}</span>
      </div>
    </div>
  );
}

/** One bound as text in display units. It applies on Enter and when the focus leaves. */
function BoundInput(props: {
  metric: MetricKey;
  which: 'min' | 'max';
  bounds?: Bounds;
  placeholder?: number;
  onChange: (b: Bounds) => void;
}) {
  const shown = () => {
    const v = props.bounds?.[props.which];
    return v === undefined ? '' : String(Number(toInput(props.metric, v).toPrecision(10)));
  };
  const [invalid, setInvalid] = createSignal(false);
  const apply = (el: HTMLInputElement) => {
    const text = cleanNumber(el.value).replace('\u2212', '-');
    if (text === '') {
      setInvalid(false);
      if (props.bounds?.[props.which] !== undefined) props.onChange({ ...props.bounds, [props.which]: undefined });
      return;
    }
    const v = Number(text);
    if (!Number.isFinite(v)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    const value = fromInput(props.metric, v);
    if (value !== props.bounds?.[props.which]) props.onChange({ ...props.bounds, [props.which]: value });
  };
  const hint = () => {
    if (props.placeholder === undefined) return props.which;
    const v = toInput(props.metric, props.placeholder);
    return num(v, Math.abs(v) >= 100 || METRICS[props.metric].unit === 'count' ? 0 : 2);
  };
  return (
    <input
      class="field-input h-(--control-sm-h)! min-w-0 flex-1 px-1.5! text-right tabular-nums text-xs"
      inputmode="decimal"
      spellcheck={false}
      autocomplete="off"
      aria-label={`${METRICS[props.metric].label} ${props.which === 'min' ? 'at least' : 'at most'}`}
      aria-invalid={invalid() ? 'true' : undefined}
      placeholder={hint()}
      value={shown()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') apply(e.currentTarget);
        if (e.key === 'Escape') {
          e.currentTarget.value = shown();
          e.currentTarget.blur();
        }
      }}
      onBlur={(e) => apply(e.currentTarget)}
    />
  );
}
