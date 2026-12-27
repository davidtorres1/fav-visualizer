import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { startLiveUpdates } from '../api/ws-listener.ts';
import { markLoggedOut } from '../features/auth/useMe.ts';

/** Keeps every page behind the login up to date, and says so when it can't. */
export function LiveBanner() {
  const queryClient = useQueryClient();

  const [isLive, setIsLive] = useState(true);

  useEffect(
    () =>
      startLiveUpdates({
        queryClient,
        onLiveChange: setIsLive,
        onUnauthenticated: () => {
          markLoggedOut(queryClient);
        },
      }),
    [queryClient],
  );

  // Always there, so that screen readers notice the text.
  return (
    <div aria-live="polite">
      {!isLive && <p className="live-banner-text">Live updates are paused. Trying to reconnect…</p>}
    </div>
  );
}
