import { resolve } from 'node:path';
import { defineConfig } from 'wxt';

const DEV_API_ORIGIN = 'http://127.0.0.1:3000';

const ENTRYPOINT_FILE = /[\\/]src[\\/](background\.ts|popup[\\/]index\.html)$/;

/** What runs in pages of x.com while its bookmarks are read. Registered by the worker, not by the manifest. */
const PAGE_SCRIPTS = [
  { name: 'x-page-capture', inputPath: 'src/sources/x/page-capture.ts' },
  { name: 'x-page-relay', inputPath: 'src/sources/x/page-relay.ts' },
];

export default defineConfig({
  srcDir: 'src',
  entrypointsDir: '.',
  // The end-to-end tests build their own, next to the one in use.
  outDir: process.env.WXT_OUT_DIR || '.output',
  hooks: {
    // Everything else in src/ is a module of these. `filterEntrypoints` comes
    // too late: WXT would first import files like src/storage/index.ts and fail.
    'entrypoints:found': (_wxt, foundEntrypoints) => {
      const ownEntrypoints = foundEntrypoints.filter(({ inputPath }) => ENTRYPOINT_FILE.test(inputPath));

      const pageScripts = PAGE_SCRIPTS.map(({ name, inputPath }) => ({
        name,
        inputPath: resolve(import.meta.dirname, inputPath),
        type: 'unlisted-script' as const,
      }));

      foundEntrypoints.splice(0, foundEntrypoints.length, ...ownEntrypoints, ...pageScripts);
    },
  },
  // Explicit imports keep typecheck independent of the generated .wxt/ folder.
  imports: false,
  // Functions, because WXT reads .env files after this module.
  manifest: () => ({
    name: 'fav-visualizer',
    description: 'Keeps this browser’s bookmarks in sync with your fav-visualizer.',
    // The first where an open WebSocket keeps the worker running.
    minimum_chrome_version: '116',
    // unlimitedStorage: a large snapshot plus changes made offline can pass 10 MB.
    // scripting: only does something at x.com, and only once the user allows that.
    permissions: ['bookmarks', 'storage', 'unlimitedStorage', 'alarms', 'scripting'],
    host_permissions: [`${readApiOrigin()}/*`],
    optional_host_permissions: ['https://x.com/*'],
  }),
  vite: () => ({
    define: { 'import.meta.env.WXT_API_ORIGIN': JSON.stringify(readApiOrigin()) },
  }),
});

/** Fixed at build time: the only site the extension may talk to (TD §5). */
function readApiOrigin(): string {
  const apiOrigin = process.env.WXT_API_ORIGIN || DEV_API_ORIGIN;

  // Without `*`, which would turn it into a pattern for many sites.
  if (!/^https?:[^*]+$/.test(apiOrigin) || !URL.canParse(apiOrigin) || new URL(apiOrigin).origin !== apiOrigin) {
    throw new Error(`WXT_API_ORIGIN must be an origin like https://fav.example.com, not "${apiOrigin}".`);
  }

  return apiOrigin;
}
