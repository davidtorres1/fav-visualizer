import { vi } from 'vitest';

/** Repeats the assertions until they hold. Patient, because a busy machine can take seconds. */
export const waitUntil = <Outcome>(assertions: () => Outcome | Promise<Outcome>): Promise<Outcome> =>
  vi.waitFor(assertions, { timeout: 10_000 });
