/** Progress bar and the time that a wait takes. Port of `components/progress.rs`. */
import { createSignal, onCleanup } from 'solid-js';

export interface ProgressBarProps {
  /** A ratio from 0 to 1. */
  fraction: number;
  /** Names what progresses, for a screen reader. */
  label?: string;
  class?: string;
  /** Classes for the color of the bar. The default is the green of the brand. */
  fill?: string;
  /** `true` while the work goes on but its size is not known: a segment moves and the bar has no value. */
  busy?: boolean;
}

/** A thin progress bar with the role `progressbar`. */
export function ProgressBar(props: ProgressBarProps) {
  const clamped = () => Math.min(Math.max(props.fraction, 0), 1);
  return (
    <div
      class={`h-1.5 w-full bg-accent-soft rounded-pill overflow-hidden ${props.class ?? ''}`}
      role="progressbar"
      aria-label={props.label || undefined}
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow={props.busy ? undefined : String(Math.round(clamped() * 100))}
    >
      <div
        class={`h-full ${props.fill || 'bg-brand-2'} ${props.busy ? 'progress-busy' : 'progress-fill'}`}
        style={{ width: props.busy ? '30%' : `${(clamped() * 100).toFixed(1)}%` }}
      />
    </div>
  );
}

/** A wait shorter than this shows no time, so a fast answer does not flash a number. */
const QUIET_SECONDS = 3;

/** Formats the time of a wait: nothing for a short one, then `12 s` or `2 min 05 s`. */
export function waitText(seconds: number): string {
  if (seconds < QUIET_SECONDS) return '';
  if (seconds < 60) return `${seconds} s`;
  return `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, '0')} s`;
}

/**
 * The time since this element appeared. It shows that a long step still works.
 * A screen reader does not read it, because it changes each second.
 */
export function Elapsed() {
  const start = Date.now();
  const [seconds, setSeconds] = createSignal(0);
  // The clock gives the time, not the number of ticks: a hidden window gets fewer ticks.
  const timer = setInterval(() => setSeconds(Math.floor(Math.max(Date.now() - start, 0) / 1000)), 1000);
  onCleanup(() => clearInterval(timer));
  return (
    <span class="tabular-nums whitespace-nowrap" aria-hidden="true">
      {waitText(seconds())}
    </span>
  );
}
