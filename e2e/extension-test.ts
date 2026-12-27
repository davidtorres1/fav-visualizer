import { test as baseTest, chromium, type BrowserContext, type Worker } from '@playwright/test';
import { EXTENSION_DIR } from './environment.ts';

interface ExtensionFixtures {
  /** A new browser profile with the extension in it. */
  context: BrowserContext;
  extensionWorker: Worker;
}

export const test = baseTest.extend<ExtensionFixtures>({
  context: async ({ headless, baseURL }, provideContext) => {
    // Extensions only load in a profile of their own, and not in the "headless shell".
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless,
      ...(baseURL === undefined ? {} : { baseURL }),
      args: [`--disable-extensions-except=${EXTENSION_DIR}`, `--load-extension=${EXTENSION_DIR}`],
    });

    await provideContext(context);

    await context.close();
  },

  extensionWorker: async ({ context }, provideWorker) => {
    await provideWorker(context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker')));
  },
});

export { expect } from '@playwright/test';
