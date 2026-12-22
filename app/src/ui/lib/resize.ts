/** Size observer: calls a function when an element changes its size. Port of `components/resize.rs`. */

/**
 * Watches the content box of an element. The callback gets width and height in pixels. It runs
 * once after the first layout. Returns a function that stops the observer (`undefined` when the
 * browser has no `ResizeObserver`).
 */
export function observeSize(element: Element, onSize: (width: number, height: number) => void): (() => void) | undefined {
  if (typeof ResizeObserver === 'undefined') return undefined;
  const observer = new ResizeObserver((entries) => {
    const rect = entries[0]?.contentRect;
    if (rect) onSize(rect.width, rect.height);
  });
  observer.observe(element);
  return () => observer.disconnect();
}
