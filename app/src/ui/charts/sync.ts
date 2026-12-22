/** Shared view of several charts. Port of `RangeSync` in `charts/mod.rs`. */
import { createSignal } from 'solid-js';

/**
 * Shares the visible time range between charts, so that they pan and zoom together.
 *
 * Only the chart that the user works with (the leader) publishes its range. The other charts
 * follow and never publish, so a range that one chart sets cannot come back.
 */
export class RangeSync {
  /** Last range `[from, to, source chart id]` in seconds. */
  private readonly range = createSignal<[number, number, number] | undefined>(undefined, { equals: false });
  private nextId = 1;
  /** Id of the chart that the user works with. `0` means no chart. */
  private leader = 0;

  /** Returns a new chart id. */
  register(): number {
    return this.nextId++;
  }

  /** Makes chart `id` the leader. Call it when the user starts to work with the chart. */
  lead(id: number) {
    this.leader = id;
  }

  /** Returns `true` when chart `id` is the leader. */
  isLeader(id: number): boolean {
    return this.leader === id;
  }

  /** Reports a range that the user changed in chart `source`. */
  publish(source: number, from: number, to: number) {
    const last = this.range[0]();
    const same = last !== undefined && Math.abs(last[0] - from) < 1 && Math.abs(last[1] - to) < 1;
    if (!same) this.range[1]([from, to, source]);
  }

  /** Returns the range that came from another chart, if any. Reactive: an effect that reads it follows the range. */
  foreign(id: number): [number, number] | undefined {
    const value = this.range[0]();
    return value && value[2] !== id ? [value[0], value[1]] : undefined;
  }
}
