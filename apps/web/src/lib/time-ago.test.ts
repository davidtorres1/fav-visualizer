import { expect, test } from 'vitest';
import { formatTimeAgo } from './time-ago.ts';

const pastTime = '2026-12-01T10:00:00.000Z';

test.each([
  ['2026-12-01T10:00:59.999Z', 'just now'],
  ['2026-12-01T09:00:00.000Z', 'just now'],
  ['2026-12-01T10:01:00.000Z', '1 minute ago'],
  ['2026-12-01T12:59:00.000Z', '2 hours ago'],
  ['2026-12-02T10:00:00.000Z', 'yesterday'],
  ['2026-12-20T10:00:00.000Z', '2 weeks ago'],
  ['2028-12-01T10:00:00.000Z', '2 years ago'],
])('at %s it was %s', (currentTime, expectedText) => {
  expect(formatTimeAgo(pastTime, Date.parse(currentTime))).toBe(expectedText);
});
