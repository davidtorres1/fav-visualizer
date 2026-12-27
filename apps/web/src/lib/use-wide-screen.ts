import { useSyncExternalStore } from 'react';

/** Where the search page puts the folders beside the list (search.css). */
const WIDE_SCREEN = '(min-width: 60rem)';

export function useWideScreen(): boolean {
  return useSyncExternalStore(subscribeToWidth, () => matchMedia(WIDE_SCREEN).matches);
}

function subscribeToWidth(onChange: () => void) {
  const mediaQuery = matchMedia(WIDE_SCREEN);

  mediaQuery.addEventListener('change', onChange);

  return () => {
    mediaQuery.removeEventListener('change', onChange);
  };
}
