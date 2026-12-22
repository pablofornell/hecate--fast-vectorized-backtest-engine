/**
 * Color role of a number or a label. Port of `Tone` in `components/mod.rs`.
 * The role maps to a token color through a Tailwind class.
 */
export type Tone = 'neutral' | 'muted' | 'profit' | 'loss' | 'buy' | 'sell' | 'warn' | 'accent' | 'live';

/** All tones, in declaration order. */
export const TONES: readonly Tone[] = ['neutral', 'muted', 'profit', 'loss', 'buy', 'sell', 'warn', 'accent', 'live'];

/** Tailwind text class of the tone. */
export function toneTextClass(tone: Tone): string {
  switch (tone) {
    case 'neutral':
      return 'text-text-0';
    case 'muted':
      return 'text-text-1';
    case 'profit':
      return 'text-profit-text';
    case 'loss':
      return 'text-loss';
    case 'buy':
      return 'text-up-text';
    case 'sell':
      return 'text-down-text';
    case 'warn':
      return 'text-warn-text';
    case 'accent':
      return 'text-accent-2';
    case 'live':
      return 'text-brand-2-text';
  }
}

/** Tailwind class for the left edge of a tile. The edge carries the tone. */
export function toneEdgeClass(tone: Tone): string {
  switch (tone) {
    case 'profit':
    case 'buy':
    case 'live':
      return 'border-l-brand-2';
    case 'loss':
      return 'border-l-loss';
    case 'sell':
    case 'accent':
      return 'border-l-accent';
    case 'warn':
      return 'border-l-warn';
    case 'neutral':
    case 'muted':
      return 'border-l-glass-border';
  }
}

/** Returns `profit` for a positive number, `loss` for a negative number, else `neutral`. */
export const toneOfSign = (value: number): Tone => (value > 0 ? 'profit' : value < 0 ? 'loss' : 'neutral');
