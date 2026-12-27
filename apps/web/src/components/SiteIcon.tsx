import type { BookmarkSummary } from '@fav/shared';
import { WebImage } from './WebImage.tsx';

/** The site's icon, or the first letter of its name. */
export function SiteIcon({ bookmark: { faviconUrl, domain } }: { bookmark: BookmarkSummary }) {
  return (
    <span className="bookmark-icon" aria-hidden="true">
      <WebImage className="bookmark-favicon" url={faviconUrl} fallback={domain.charAt(0).toUpperCase()} />
    </span>
  );
}
