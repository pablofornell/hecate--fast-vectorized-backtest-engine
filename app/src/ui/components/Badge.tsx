/** Badge: a small solid label. Port of `components/badge.rs`. */
import type { JSX } from 'solid-js';
import type { RunStatus } from '../domain';

/** Color of a badge. */
export type BadgeTone = 'neutral' | 'accent' | 'live' | 'up' | 'danger' | 'warn' | 'info';

export const BADGE_TONES: readonly BadgeTone[] = ['neutral', 'accent', 'live', 'up', 'danger', 'warn', 'info'];

function badgeClass(tone: BadgeTone): string {
  switch (tone) {
    case 'neutral':
      return 'bg-bg-hover text-text-1';
    case 'accent':
      return 'bg-accent text-on-accent';
    case 'live':
      return 'bg-brand-2-soft text-brand-2-text inset-ring-1 inset-ring-brand-2';
    case 'up':
      return 'bg-up text-on-up';
    case 'danger':
      return 'bg-danger text-on-danger';
    case 'warn':
      return 'bg-warn text-on-warn';
    case 'info':
      return 'bg-info text-on-accent';
  }
}

/** A badge with text. */
export function Badge(props: { tone?: BadgeTone; class?: string; children?: JSX.Element }) {
  return (
    <span
      class={`inline-flex items-center px-1.5 py-px rounded-xs text-xs font-bold leading-4 whitespace-nowrap ${badgeClass(props.tone ?? 'neutral')} ${props.class ?? ''}`}
    >
      {props.children}
    </span>
  );
}

/**
 * A small round color tag. `var` is the name of a rainbow token, for example `--rainbow-4`,
 * so that a tag matches a chart line.
 */
export function ColorDot(props: { var: string }) {
  return (
    <span
      class="inline-block h-2 w-2 shrink-0 rounded-pill border border-glass-border"
      style={{ 'background-color': `var(${props.var})` }}
      aria-hidden="true"
    />
  );
}

/** Returns the badge color of a run status. */
export function statusTone(status: RunStatus): BadgeTone {
  switch (status) {
    case 'queued':
      return 'neutral';
    case 'starting':
      return 'info';
    case 'running':
      return 'live';
    case 'cancelling':
      return 'warn';
    case 'completed':
      return 'up';
    case 'failed':
      return 'danger';
    case 'cancelled':
      return 'warn';
  }
}

/** Badge for a run status. */
export function StatusBadge(props: { status: RunStatus }) {
  return <Badge tone={statusTone(props.status)}>{props.status.toUpperCase()}</Badge>;
}
