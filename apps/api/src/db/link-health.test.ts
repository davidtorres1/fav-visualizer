import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withOlderDb } from '../../test/helpers/older-db.ts';
import { createBookmark } from '../../test/helpers/seed.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

test('bookmarks from before the migration get a check each, spread over a week', async () => {
  await withOlderDb('0007', async (ownerDb, applyRest) => {
    for (let bookmarkNumber = 0; bookmarkNumber < 28; bookmarkNumber++) {
      await createBookmark(ownerDb);
    }

    await applyRest();

    const plannedChecks = await ownerDb<{ delayMs: number }[]>`
      select extract(epoch from next_check_at - now())::float8 * 1000 as delay_ms
      from bookmarks b
      join link_health h on h.bookmark_id = b.id
      order by next_check_at`;

    assert.equal(plannedChecks.length, 28);

    for (let day = 0; day < 7; day++) {
      const checksOfDay = plannedChecks.filter(({ delayMs }) => Math.floor((delayMs + 60_000) / DAY_MS) === day);

      assert.equal(checksOfDay.length, 4, `day ${day}`);
    }
  });
});
