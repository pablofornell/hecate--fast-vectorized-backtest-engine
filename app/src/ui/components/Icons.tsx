/** Inline SVG icons. All icons use a 24 by 24 grid and a 1.75 px stroke. Port of `components/icons.rs`. */
import { For } from 'solid-js';

/** Icon names (Rust `IconKind`, kebab-case). */
export type IconKind =
  | 'database'
  | 'layers'
  | 'sliders'
  | 'activity'
  | 'bar-chart'
  | 'columns'
  | 'grid'
  | 'gear'
  | 'search'
  | 'sun'
  | 'moon'
  | 'check'
  | 'close'
  | 'plus'
  | 'trash'
  | 'upload'
  | 'play'
  | 'stop'
  | 'pause'
  | 'chevron-down'
  | 'chevron-up'
  | 'chevron-left'
  | 'chevron-right'
  | 'arrow-up'
  | 'arrow-down'
  | 'alert'
  | 'info'
  | 'refresh'
  | 'save'
  | 'folder'
  | 'keyboard'
  | 'command'
  | 'file'
  | 'copy'
  | 'code';

/** Path data of every icon. */
export const ICON_PATHS: Record<IconKind, readonly string[]> = {
  database: [
    'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z',
    'M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6',
    'M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6',
  ],
  layers: ['M12 3l9 5-9 5-9-5 9-5z', 'M3 12.5l9 5 9-5', 'M3 17l9 5 9-5'],
  sliders: ['M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1', 'M15 4v4M9 10v4M17 16v4'],
  activity: ['M3 12h4l3-8 4 16 3-8h4'],
  'bar-chart': ['M5 20V11M12 20V4M19 20v-6'],
  columns: ['M4 4h7v16H4z', 'M13 4h7v16h-7z'],
  grid: ['M4 4h6v6H4z', 'M14 4h6v6h-6z', 'M4 14h6v6H4z', 'M14 14h6v6h-6z'],
  gear: [
    'M12 15a3 3 0 100-6 3 3 0 000 6z',
    'M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9L7 7M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1',
  ],
  search: ['M11 18a7 7 0 100-14 7 7 0 000 14z', 'M20 20l-4-4'],
  sun: [
    'M12 16a4 4 0 100-8 4 4 0 000 8z',
    'M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  ],
  moon: ['M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z'],
  check: ['M5 12.5l4.5 4.5L19 7'],
  close: ['M6 6l12 12M18 6L6 18'],
  plus: ['M12 5v14M5 12h14'],
  trash: ['M4 7h16M10 11v6M14 11v6', 'M6 7l1 13h10l1-13M9 7V4h6v3'],
  upload: ['M12 16V4M7 9l5-5 5 5', 'M4 16v4h16v-4'],
  play: ['M7 4l13 8-13 8z'],
  stop: ['M6 6h12v12H6z'],
  pause: ['M8 5v14M16 5v14'],
  'chevron-down': ['M6 9l6 6 6-6'],
  'chevron-up': ['M6 15l6-6 6 6'],
  'chevron-left': ['M15 6l-6 6 6 6'],
  'chevron-right': ['M9 6l6 6-6 6'],
  'arrow-up': ['M12 19V5M6 11l6-6 6 6'],
  'arrow-down': ['M12 5v14M6 13l6 6 6-6'],
  alert: ['M12 3l10 18H2L12 3z', 'M12 10v5M12 18v.5'],
  info: ['M12 21a9 9 0 100-18 9 9 0 000 18z', 'M12 11v6M12 7.5v.5'],
  refresh: ['M20 11a8 8 0 00-14-4L4 9', 'M4 4v5h5', 'M4 13a8 8 0 0014 4l2-2', 'M20 20v-5h-5'],
  save: ['M5 4h11l3 3v13H5z', 'M8 4v5h7V4', 'M8 20v-6h8v6'],
  folder: ['M3 6h6l2 2h10v11H3z'],
  keyboard: ['M3 6h18v12H3z', 'M7 10h.5M11 10h.5M15 10h.5M7 14h10'],
  command: ['M9 9V6a3 3 0 10-3 3h12a3 3 0 10-3-3v12a3 3 0 103-3H6a3 3 0 103 3V9z'],
  file: ['M6 3h8l4 4v14H6z', 'M14 3v4h4'],
  copy: ['M8 8h12v12H8z', 'M16 8V4H4v12h4'],
  code: ['M8 7l-5 5 5 5M16 7l5 5-5 5', 'M14 4l-4 16'],
};

/** All icon names, in declaration order. */
export const ICON_KINDS = Object.keys(ICON_PATHS) as IconKind[];

/**
 * The app logo: the equity curves of many strategies, and the best one above them. The path data is the
 * same as in `assets/logo-mark.svg`. The colors come from the tokens `--accent` (the strategies) and
 * `--brand-2` (the best one), so the mark follows the theme.
 */
export function LogoMark(props: { size?: number }) {
  const size = () => props.size ?? 20;
  return (
    <svg
      width={size()}
      height={size()}
      viewBox="0 0 1024 1024"
      fill="none"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="shrink-0"
      aria-hidden="true"
    >
      <g stroke-width="56" class="stroke-accent">
        <path d="M70 620L133 622L196 638L259 631L323 645L386 626L449 664L512 666L575 680L638 720L701 725L765 736L828 760L891 765L954 782" stroke-opacity="0.55" />
        <path d="M70 620L133 637L196 624L259 627L323 681L386 673L449 656L512 683L575 645L638 625L701 612L765 573L828 601L891 619L954 648" stroke-opacity="0.75" />
        <path d="M70 620L133 594L196 586L259 584L323 577L386 554L449 563L512 564L575 604L638 579L701 623L765 613L828 584L891 561L954 564" />
      </g>
      <path d="M70 620L133 614L196 572L259 516L323 477L386 479L449 450L512 411L575 449L638 364L701 284L765 269L828 260L891 203L954 190" stroke-width="104" class="stroke-brand-2" />
    </svg>
  );
}

export interface IconProps {
  kind: IconKind;
  /** Size in pixels. Default 16. */
  size?: number;
  class?: string;
}

/** Draws an icon. The icon uses the current text color. */
export function Icon(props: IconProps) {
  return (
    <svg
      width={props.size ?? 16}
      height={props.size ?? 16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      class={`shrink-0 ${props.class ?? ''}`}
      aria-hidden="true"
    >
      <For each={ICON_PATHS[props.kind]}>{(d) => <path d={d} />}</For>
    </svg>
  );
}
