/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset paths so `dist/` works from any static host, at any sub-path.
  base: './',
  test: {
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/effects/testDoubleEffect.ts'],
      reporter: ['text', 'html', 'lcovonly'],
    },
  },
});
