import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LinkOutcome } from './classify.ts';
import { applyOutcome, HEALTHY_LINK, type LinkState } from './flag-rule.ts';

const onDay = (day: number) => new Date(Date.UTC(2026, 0, 1 + day));

/** The state after checks on these days. */
const afterChecks = (linkChecks: [day: number, LinkOutcome][], firstState: LinkState = HEALTHY_LINK) =>
  linkChecks.reduce((linkState, [day, linkOutcome]) => applyOutcome(linkState, linkOutcome, onDay(day)), firstState);

test('three failures in a row over 14 days or more flag it', () => {
  assert.deepEqual(afterChecks([[0, 'http_error'], [7, 'timeout'], [14, 'dns_error']]), {
    consecutiveFailures: 3,
    failingSince: onDay(0),
    flaggedAt: onDay(14),
    flaggedReason: 'dead',
    dismissedAt: null,
  });
});

test('fewer failures, or less time, do not', () => {
  assert.equal(afterChecks([[0, 'http_error'], [6, 'http_error'], [13, 'http_error']]).flaggedAt, null);
  assert.equal(afterChecks([[0, 'http_error'], [30, 'http_error']]).flaggedAt, null);
  assert.deepEqual(afterChecks([[13, 'http_error']], afterChecks([[0, 'parked'], [6, 'parked'], [12, 'parked']])).flaggedAt, null);
});

test('one success forgets everything', () => {
  assert.deepEqual(afterChecks([[0, 'http_error'], [7, 'http_error'], [14, 'ok']]), HEALTHY_LINK);
  assert.deepEqual(afterChecks([[0, 'parked'], [7, 'parked'], [14, 'parked'], [21, 'ok']]), HEALTHY_LINK);
  assert.equal(afterChecks([[0, 'timeout'], [7, 'timeout'], [14, 'ok'], [21, 'timeout'], [28, 'timeout']]).flaggedAt, null);
});

test('the reason is the latest one, and a new one undoes a dismissal', () => {
  const flaggedLink = afterChecks([[0, 'http_error'], [7, 'http_error'], [14, 'offsite_redirect']]);

  assert.equal(flaggedLink.flaggedReason, 'offsite_redirect');

  const dismissedLink = { ...flaggedLink, dismissedAt: onDay(15) };

  assert.deepEqual(afterChecks([[21, 'offsite_redirect']], dismissedLink), { ...dismissedLink, consecutiveFailures: 4 });

  assert.deepEqual(afterChecks([[21, 'parked']], dismissedLink), {
    consecutiveFailures: 4,
    failingSince: onDay(0),
    flaggedAt: onDay(21),
    flaggedReason: 'parked',
    dismissedAt: null,
  });

  // For the user, all of these are the same: the page is gone.
  const deadLink = { ...afterChecks([[0, 'timeout'], [7, 'timeout'], [14, 'timeout']]), dismissedAt: onDay(15) };

  assert.deepEqual(afterChecks([[21, 'http_error']], deadLink).dismissedAt, onDay(15));
});
