import type { BookmarkSummary } from '@fav/shared';
import { REASON_LABELS } from '../lib/health-texts.ts';

/** Only on bookmarks whose link is flagged. */
export function HealthBadge({ bookmark: { health } }: { bookmark: BookmarkSummary }) {
  return health ? <span className="health-badge">{REASON_LABELS[health.flaggedReason]}</span> : null;
}
