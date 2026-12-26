import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFakeClock, systemClock } from './clock.ts';

test('systemClock returns the current time', () => {
  const msBefore = Date.now();

  const reportedMs = systemClock.now().getTime();

  assert.ok(reportedMs >= msBefore && reportedMs <= Date.now());
});

test('the fake clock starts where told, advances and can be set', () => {
  const fakeClock = createFakeClock('2026-12-21T10:00:00Z');

  assert.equal(fakeClock.now().toISOString(), '2026-12-21T10:00:00.000Z');

  fakeClock.advance(14 * 24 * 60 * 60 * 1000);

  assert.equal(fakeClock.now().toISOString(), '2027-01-04T10:00:00.000Z');

  fakeClock.set('2030-01-01T00:00:00Z');

  assert.equal(fakeClock.now().toISOString(), '2030-01-01T00:00:00.000Z');
});

test('mutating a returned Date does not move the fake clock', () => {
  const fakeClock = createFakeClock('2026-12-21T10:00:00Z');

  fakeClock.now().setFullYear(1999);

  assert.equal(fakeClock.now().toISOString(), '2026-12-21T10:00:00.000Z');
});
