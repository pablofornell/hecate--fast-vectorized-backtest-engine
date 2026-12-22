/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';
import tailwindcss from '@tailwindcss/vite';

// Tauri expects a fixed port and the build in `dist` (see src-tauri/tauri.conf.json).
export default defineConfig({
  plugins: [tailwindcss(), solid()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  preview: { strictPort: true },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    outDir: 'dist',
    target: 'es2022',
    // The bundle is local to the app: one chunk for the chart library keeps the main chunk small.
    chunkSizeWarningLimit: 900,
    rollupOptions: { output: { manualChunks: { charts: ['lightweight-charts'] } } },
  },
  test: {
    // The tests are pure logic and run in Node: jsdom takes more than the 60 s that Vitest waits for a
    // worker to start on the busy build node. `tests/setup.ts` gives component modules a stub window.
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.{ts,tsx}'],
    maxWorkers: 2,
    testTimeout: 30_000,
  },
});
