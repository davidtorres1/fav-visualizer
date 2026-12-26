/** Injected wherever code reads the time, so tests control it (TD §8). */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};

export interface FakeClock extends Clock {
  advance(elapsedMs: number): void;
  set(newTime: Date | string): void;
}

export function createFakeClock(startTime: Date | string = '2026-01-01T00:00:00Z'): FakeClock {
  let currentMs = new Date(startTime).getTime();

  return {
    // A fresh Date each call, so callers can't mutate the clock's time.
    now: () => new Date(currentMs),
    advance: (elapsedMs) => {
      currentMs += elapsedMs;
    },
    set: (newTime) => {
      currentMs = new Date(newTime).getTime();
    },
  };
}
