import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newId } from './ids.ts';

test('newId returns a UUID v7', () => {
  assert.match(newId(), /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('newId values sort by creation time, also within one millisecond', () => {
  // Many ids land in the same millisecond, which is where ordering can break.
  const generatedIds = Array.from({ length: 10_000 }, () => newId());

  assert.deepEqual(generatedIds.toSorted(), generatedIds);
  assert.equal(new Set(generatedIds).size, generatedIds.length);
});

test('newId embeds the current time', () => {
  const msBefore = Date.now();

  const embeddedMs = parseInt(newId().replaceAll('-', '').slice(0, 12), 16);

  assert.ok(embeddedMs >= msBefore && embeddedMs <= Date.now());
});
