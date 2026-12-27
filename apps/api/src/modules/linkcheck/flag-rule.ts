import type { FlaggedReason } from '@fav/shared';
import type { LinkOutcome } from './classify.ts';

/** Both are needed, so that neither a bad day nor a few quick checks flag a link (TD §10.5). */
const MIN_FAILURES = 3;

const MIN_FAILING_MS = 14 * 24 * 60 * 60 * 1000;

export interface LinkState {
  consecutiveFailures: number;
  failingSince: Date | null;
  flaggedAt: Date | null;
  flaggedReason: FlaggedReason | null;
  dismissedAt: Date | null;
}

export const HEALTHY_LINK: LinkState = {
  consecutiveFailures: 0,
  failingSince: null,
  flaggedAt: null,
  flaggedReason: null,
  dismissedAt: null,
};

const FLAG_REASONS: Record<Exclude<LinkOutcome, 'ok'>, FlaggedReason> = {
  http_error: 'dead',
  dns_error: 'dead',
  connection_error: 'dead',
  timeout: 'dead',
  offsite_redirect: 'offsite_redirect',
  homepage_redirect: 'homepage_redirect',
  parked: 'parked',
};

/** What a link is like after another check. */
export function applyOutcome(linkState: LinkState, linkOutcome: LinkOutcome, currentTime: Date): LinkState {
  if (linkOutcome === 'ok') {
    return HEALTHY_LINK;
  }

  const consecutiveFailures = linkState.consecutiveFailures + 1;

  const failingSince = linkState.failingSince ?? currentTime;

  const isFlagged =
    linkState.flaggedAt !== null ||
    (consecutiveFailures >= MIN_FAILURES && currentTime.getTime() - failingSince.getTime() >= MIN_FAILING_MS);

  if (!isFlagged) {
    return { ...linkState, consecutiveFailures, failingSince };
  }

  const flaggedReason = FLAG_REASONS[linkOutcome];

  // The user dismissed the old reason, not this one.
  const isNewReason = flaggedReason !== linkState.flaggedReason;

  return {
    consecutiveFailures,
    failingSince,
    flaggedReason,
    flaggedAt: isNewReason ? currentTime : linkState.flaggedAt,
    dismissedAt: isNewReason ? null : linkState.dismissedAt,
  };
}
