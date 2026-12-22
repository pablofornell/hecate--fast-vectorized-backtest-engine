/**
 * Link between the price chart and the equity chart, and the keys of a chart. Port of `charts/link.rs`.
 *
 * The two charts have different bars, so the link works with times in seconds and never with
 * pixels. Lightweight Charts has an index time axis: the same time range gives another x position
 * on each chart.
 */
import { createSignal, type Accessor } from 'solid-js';

/** Signals that connect the price chart and the equity chart. */
export class PriceLink {
  private readonly focusSignal = createSignal<[number, number] | undefined>(undefined, { equals: false });
  private readonly viewSignal = createSignal<[number, number] | undefined>(undefined, { equals: false });
  private readonly fromEquitySignal = createSignal<number | undefined>(undefined, { equals: false });
  private readonly fromPriceSignal = createSignal<number | undefined>(undefined, { equals: false });

  /** A request of the equity chart: show this time (seconds) in the price chart. The second value counts the requests. */
  readonly focus: Accessor<[number, number] | undefined> = this.focusSignal[0];
  /** The time range (seconds) that the price chart shows now. The equity chart draws it as a band. */
  readonly view: Accessor<[number, number] | undefined> = this.viewSignal[0];
  /** The time (seconds) under the pointer in the equity chart. `undefined` when the pointer leaves. */
  readonly fromEquity: Accessor<number | undefined> = this.fromEquitySignal[0];
  /** The time (seconds) under the pointer in the price chart. `undefined` when the pointer leaves. */
  readonly fromPrice: Accessor<number | undefined> = this.fromPriceSignal[0];

  setView(range: [number, number] | undefined) {
    this.viewSignal[1](range);
  }

  setFromEquity(time: number | undefined) {
    this.fromEquitySignal[1](time);
  }

  setFromPrice(time: number | undefined) {
    this.fromPriceSignal[1](time);
  }

  /** Asks the price chart to show a time. A click on the same time works again. */
  show(secs: number) {
    const count = this.focusSignal[0]()?.[1] ?? 0;
    this.focusSignal[1]([secs, (count + 1) >>> 0]);
  }
}

/** What a key does to a chart: show a logical range, or fit the data. */
export type KeyMove = { kind: 'range'; from: number; to: number } | { kind: 'fit' };

/**
 * Returns the effect of a key on a chart that shows the logical range `from` to `to`.
 *
 * `ArrowLeft` and `ArrowRight` move the view by a tenth of its width. `+` and `-` zoom around
 * the centre. `0` fits the data. Any other key does nothing.
 */
export function keyMove(key: string, from: number, to: number): KeyMove | undefined {
  const width = to - from;
  if (!(Number.isFinite(width) && width > 0)) return undefined;
  const step = width / 10;
  const centre = (from + to) / 2;
  const zoom = (factor: number): KeyMove => {
    const half = (width * factor) / 2;
    return { kind: 'range', from: centre - half, to: centre + half };
  };
  switch (key) {
    case 'ArrowLeft':
      return { kind: 'range', from: from - step, to: to - step };
    case 'ArrowRight':
      return { kind: 'range', from: from + step, to: to + step };
    case '+':
    case '=':
      return zoom(0.8);
    case '-':
    case '_':
      return zoom(1.25);
    case '0':
      return { kind: 'fit' };
    default:
      return undefined;
  }
}
