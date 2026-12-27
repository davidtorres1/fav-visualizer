import type { CleanupReason } from '@fav/shared';

/** Why a bookmark waits for a review, in a few words. */
export const REASON_LABELS: Record<CleanupReason, string> = {
  dead: 'Dead link',
  offsite_redirect: 'Leads to another site',
  homepage_redirect: 'Leads to the homepage',
  parked: 'Domain for sale',
  low_value: 'No longer interested',
};

const OUTCOME_TEXTS: Record<string, string> = {
  ok: 'The page works.',
  http_error: 'The page is gone, or the site has an error.',
  dns_error: 'The site’s name doesn’t exist anymore.',
  connection_error: 'The site can’t be reached.',
  timeout: 'The site doesn’t answer.',
  offsite_redirect: 'It leads to another site.',
  homepage_redirect: 'It leads to the site’s homepage.',
  parked: 'Its domain is for sale.',
};

/** What a link check found. */
export function describeOutcome(linkOutcome: string): string {
  return OUTCOME_TEXTS[linkOutcome] ?? 'Something is wrong with it.';
}
