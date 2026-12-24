/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import { offlinePlugin } from './tools/offline/offlinePlugin.ts';

export default defineConfig({
  // Relative asset paths so `dist/` works from any static host, at any sub-path.
  base: './',
  // Precache the build in a service worker and reject external origins (#30).
  plugins: [offlinePlugin()],
  test: {
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/effects/testDoubleEffect.ts'],
      reporter: ['text', 'html', 'lcovonly'],
    },
  },
});
