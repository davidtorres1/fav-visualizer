import { defineConfig } from 'vitest/config';

// Not WXT's own plugin: the tests use the fake Chrome in test/fake-chrome.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    env: { WXT_API_ORIGIN: 'http://api.test' },
    restoreMocks: true,
    unstubGlobals: true,
  },
});
