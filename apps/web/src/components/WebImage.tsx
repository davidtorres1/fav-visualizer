import { useState, type ReactNode } from 'react';

interface WebImageProps {
  className: string;
  url: string | undefined;
  /** Shown without a URL, and when the image can't be loaded. */
  fallback: ReactNode;
}

/** A picture from a bookmark's site, which isn't told where it's shown. Only decoration: the title says the same. */
export function WebImage({ className, url, fallback }: WebImageProps) {
  // By URL, so that a new one gets its chance.
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);

  if (url === undefined || url === brokenUrl) {
    return fallback;
  }

  return (
    <img
      key={url}
      className={className}
      // Before `src`, or the browser would load it right away.
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      src={url}
      alt=""
      onLoad={(loadEvent) => {
        loadEvent.currentTarget.dataset.loaded = 'true';
      }}
      onError={() => {
        setBrokenUrl(url);
      }}
    />
  );
}
