/**
 * Size of the interface for 2K and 4K screens: the native zoom of the Tauri webview, so text,
 * controls, charts and media queries all follow (UULCS CLAUDE.md, "Native 2K and 4K support"; a port
 * of `helios-nautilus-backtester-ui` `state/scale.rs`, ADR 0020). In a web browser the size is 100%:
 * the browser and the system have their own zoom, and the setting is hidden.
 *
 * Needs the Tauri permission `core:webview:allow-set-webview-zoom` (src-tauri/capabilities).
 */
import { createSignal } from 'solid-js';
import { inTauri } from '../api/client';
import * as storage from '../ui/lib/storage';

/** The sizes that the user can choose. */
export const SIZES: readonly number[] = [1, 1.1, 1.25, 1.5, 1.75, 2];

/** The minimum supported resolution of the app, in CSS pixels (also the window's minimum size). */
export const MIN_WIDTH = 1280;
export const MIN_HEIGHT = 760;

const STORAGE_KEY = 'interface-size';
/** Longest wait for the first zoom. After it, the app opens with the size that it has. */
const START_LIMIT_MS = 1500;

export interface Screen {
  width: number;
  height: number;
  /** The scale that the system gives to all applications. */
  factor: number;
}

const largest = (test: (size: number) => boolean): number => [...SIZES].reverse().find(test) ?? 1;

/**
 * The size that a screen needs, from its short side in physical pixels. A system scale above 1 means
 * the user already chose a size there. `text` is the text size of the system that WebKitGTK gives
 * to the whole page: only the rest is missing.
 */
export function sizeFor(screen: Screen, text = 1): number {
  const short = Math.min(screen.width, screen.height);
  if (screen.factor > 1 || short < 1400) return 1;
  const needed = short < 1800 ? 1.25 : short < 2000 ? 1.5 : 1.75;
  return largest((size) => size * text <= needed + 1e-9);
}

/** The largest size up to `wanted` at which the window still holds the minimum resolution. */
export const fitting = (wanted: number, width: number, height: number): number =>
  largest((size) => size <= wanted + 1e-9 && size * MIN_WIDTH <= width && size * MIN_HEIGHT <= height);

/** A stored or chosen size. `undefined` means automatic. */
export function parseSize(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  const value = Number(text);
  return SIZES.find((s) => Math.abs(s - value) < 1e-6);
}

/** WebKit on Linux: no reliable `devicePixelRatio`, and the system text size zooms the page. */
export const isWebKitGtk = (agent: string): boolean => agent.includes('Linux') && !agent.includes('Chrome');

const [automatic, setAutomatic] = createSignal(1);
const [choice, setChoice] = createSignal<number | undefined>(parseSize(storage.get(STORAGE_KEY)));
const [current, setCurrent] = createSignal(1);
/** The size for this screen when the user does not choose one. */
export const automaticSize = automatic;
/** The size that the user chose, `undefined` for automatic. */
export const chosenSize = choice;
/** The zoom that the page has now. */
export const currentSize = current;
/** `true` when the app can change its size (the desktop app). */
export const scaleAvailable = (): boolean => inTauri;

const page = { factor: undefined as number | undefined, zoom: 1, text: 1 };

async function setZoom(size: number) {
  const before = page.zoom;
  // First, because the charts measure themselves while the zoom changes.
  page.zoom = size;
  try {
    const { getCurrentWebview } = await import('@tauri-apps/api/webview');
    await getCurrentWebview().setZoom(size);
    setCurrent(size);
  } catch (error) {
    page.zoom = before;
    throw error;
  }
}

/** Looks at the screen and the window, and gives the page its size. */
async function look() {
  const { getCurrentWindow, currentMonitor } = await import('@tauri-apps/api/window');
  const win = getCurrentWindow();
  const [inner, factor, monitor] = await Promise.all([win.innerSize(), win.scaleFactor(), currentMonitor()]);
  // The window without any zoom: it does not depend on our size, so the two cannot chase each other.
  const [width, height] = [inner.width / factor, inner.height / factor];
  if (!(width > 0) || !(innerWidth > 0)) return;
  if (isWebKitGtk(navigator.userAgent)) {
    const text = Math.round((width / innerWidth / page.zoom) * 100) / 100;
    page.factor = factor;
    page.text = Math.abs(text - 1) < 0.03 ? 1 : text;
  }
  if (monitor) setAutomatic(sizeFor({ width: monitor.size.width, height: monitor.size.height, factor: monitor.scaleFactor }, page.text));
  const size = fitting(choice() ?? automatic(), width / page.text, height / page.text);
  if (Math.abs(size - page.zoom) > 1e-6) await setZoom(size);
}

let queue: Promise<void> = Promise.resolve();
/** One look after the other: a measure during a change is wrong. */
const next = () =>
  (queue = queue.then(look).catch((error) => console.warn('The size of the interface did not change:', error)));

/**
 * Makes `devicePixelRatio` the screen pixels in one CSS pixel on WebKitGTK, so the canvases of the
 * charts are sharp (system scale x zoom x system text size).
 */
function correctPixelRatio() {
  const own = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
  const real = own?.get?.bind(window);
  Object.defineProperty(window, 'devicePixelRatio', {
    configurable: true,
    get: () => (page.factor !== undefined ? page.factor * page.zoom * page.text : (real?.() ?? 1)),
  });
}

/** Stores the choice of the user (`undefined` = automatic) and applies it. */
export function chooseSize(size: number | undefined) {
  if (size === undefined) storage.remove(STORAGE_KEY);
  else storage.set(STORAGE_KEY, String(size));
  setChoice(size);
  if (inTauri) void next();
}

/** Gives the page its size before the first view (at most 1.5 s), then follows the window and its screen. */
export async function startScale(): Promise<void> {
  if (!inTauri) return;
  if (isWebKitGtk(navigator.userAgent)) {
    try {
      correctPixelRatio();
    } catch (error) {
      console.warn('devicePixelRatio cannot change:', error);
    }
  }
  // After a reload, the window still has the zoom from before.
  queue = queue.then(() => setZoom(1)).catch(() => undefined);
  const first = next();
  await Promise.race([first, new Promise((r) => setTimeout(r, START_LIMIT_MS))]);
  let timer = 0;
  const later = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => void next(), 200);
  };
  addEventListener('resize', later);
  // Wayland does not tell a window its place: the focus after a move to another screen helps.
  addEventListener('focus', later);
  void import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().onMoved(later)).catch(() => undefined);
  later();
}
