/** Injected wherever code reads the time, so tests control it (TD §8). */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};

export interface FakeClock extends Clock {
  advance(ms: number): void;
  set(time: Date | string): void;
}

export function createFakeClock(start: Date | string = '2026-01-01T00:00:00Z'): FakeClock {
  let current = new Date(start).getTime();

  return {
    // A fresh Date each call, so callers can't mutate the clock's time.
    now: () => new Date(current),
    advance: (ms) => {
      current += ms;
    },
    set: (time) => {
      current = new Date(time).getTime();
    },
  };
}
