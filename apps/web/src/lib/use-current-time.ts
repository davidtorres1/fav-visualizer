import { useEffect, useState } from 'react';

/** The time in milliseconds, updated every `updateEveryMs` while mounted. */
export function useCurrentTime(updateEveryMs: number): number {
  const [currentTimeMs, setCurrentTimeMs] = useState(() => Date.now());

  useEffect(() => {
    const updateTimer = setInterval(() => {
      setCurrentTimeMs(Date.now());
    }, updateEveryMs);

    return () => {
      clearInterval(updateTimer);
    };
  }, [updateEveryMs]);

  return currentTimeMs;
}
