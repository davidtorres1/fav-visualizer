import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { testDbConfig } from '../../test/helpers/test-db.ts';
import { createDb } from './client.ts';
import { escapeLike } from './escape-like.ts';

test('escapes backslash, percent and underscore', () => {
  assert.equal(escapeLike('50%_off\\'), '50\\%\\_off\\\\');
  assert.equal(escapeLike('plain text'), 'plain text');
});

const db = createDb(testDbConfig, 'fav-api');

after(() => db.end());

test('escaped input matches literally in a LIKE pattern', async () => {
  const pattern = `%${escapeLike('50%_off\\')}%`;

  const [row] = await db<{ literal: boolean; wildcard: boolean }[]>`
    select 'get 50%_off\\ now' like ${pattern} as literal,
           'get 50 x off\\ now' like ${pattern} as wildcard`;

  assert.deepEqual({ ...row }, { literal: true, wildcard: false });
});
