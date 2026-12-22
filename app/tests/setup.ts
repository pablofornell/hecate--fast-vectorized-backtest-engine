/**
 * Tests run in Node. Compiled SolidJS JSX registers its delegated events on `window.document` when a
 * component module loads, so the pure functions of a component file cannot be imported without a
 * window. This stub is enough for that; no test renders a component.
 */
if (typeof window === 'undefined') {
  const noop = () => {};
  const document = { addEventListener: noop, removeEventListener: noop };
  Object.assign(globalThis, { window: { document, addEventListener: noop, removeEventListener: noop }, document });
}
// With a window, the chart library reads the browser; Node 20 has no `navigator` (Node 22 has one).
if (typeof navigator === 'undefined') Object.assign(globalThis, { navigator: { userAgent: 'node', platform: 'node' } });
