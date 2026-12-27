import { expect, vi } from 'vitest';

/** Runs the real worker with a fresh memory, as Chrome does for an event. */
export async function startWorker() {
  vi.resetModules();

  const { default: background } = await import('../src/background.ts');

  void background.main();

  // Its alarms are created without anyone waiting for them.
  await vi.waitFor(async () => {
    expect(await chrome.alarms.getAll()).toHaveLength(2);
  });
}
