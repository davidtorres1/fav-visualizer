import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TSchema } from 'typebox';
import { Value } from 'typebox/value';
import { DateTime, HttpUrl, PageQuery, Paginated, Title, Uuid } from './common.ts';

const cases: [name: string, schema: TSchema, valid: unknown[], invalid: unknown[]][] = [
  [
    'Uuid',
    Uuid,
    ['0190b6c4-7e3a-7c1d-8f2e-123456789abc'],
    ['not-a-uuid', '0190b6c47e3a7c1d8f2e123456789abc', 42],
  ],
  [
    'DateTime',
    DateTime,
    ['2026-12-21T10:00:00Z', '2026-12-21T10:00:00.123+01:00'],
    ['2026-12-21', 'yesterday', 1766311200000],
  ],
  [
    'HttpUrl',
    HttpUrl,
    ['https://example.com/a?b=1#c', `https://example.com/${'a'.repeat(4096 - 20)}`],
    ['not a url', '/relative/path', `https://example.com/${'a'.repeat(4096)}`],
  ],
  ['Title', Title, ['', 'A title', 'a'.repeat(1000)], ['a'.repeat(1001), null]],
  [
    'Paginated(Uuid)',
    Paginated(Uuid),
    [
      { items: [], nextCursor: null },
      { items: ['0190b6c4-7e3a-7c1d-8f2e-123456789abc'], nextCursor: 'abc' },
    ],
    [
      { items: ['nope'], nextCursor: null },
      { items: [] },
      { items: [], nextCursor: null, total: 0 },
    ],
  ],
  [
    'PageQuery',
    PageQuery,
    [{}, { cursor: 'abc', limit: 1 }, { limit: 200 }],
    [{ limit: 0 }, { limit: 201 }, { limit: 1.5 }, { offset: 10 }],
  ],
];

for (const [name, schema, valid, invalid] of cases) {
  describe(name, () => {
    for (const value of valid) {
      test(`accepts ${JSON.stringify(value).slice(0, 60)}`, () => {
        assert.ok(Value.Check(schema, value));
      });
    }

    for (const value of invalid) {
      test(`rejects ${JSON.stringify(value).slice(0, 60)}`, () => {
        assert.equal(Value.Check(schema, value), false);
      });
    }
  });
}

test('PageQuery.limit defaults to 50', () => {
  assert.deepEqual(Value.Default(PageQuery, {}), { limit: 50 });
});
