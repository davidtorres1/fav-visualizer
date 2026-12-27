import { SnapshotNode } from '@fav/shared';
import { Value } from 'typebox/value';
import { expect, test } from 'vitest';
import { fitDate, fitFolderPath, fitTitle, isUrlSyncable } from './fit-limits.ts';

test('extreme values are cut to what the schema accepts', () => {
  const fittedNode = {
    nodeId: '1',
    parentNodeId: '2',
    url: `https://example.com/${'a'.repeat(4_076)}`,
    title: fitTitle('a'.repeat(5_000)),
    folderPath: fitFolderPath(Array.from({ length: 150 }, () => 'b'.repeat(2_000))),
    dateAdded: fitDate(8_000_000_000_000_000),
  };

  expect(isUrlSyncable(fittedNode.url)).toBe(true);
  expect(isUrlSyncable(`${fittedNode.url}a`)).toBe(false);
  expect(isUrlSyncable('')).toBe(false);
  expect(Value.Check(SnapshotNode, fittedNode)).toBe(true);
  expect(fittedNode.dateAdded).toBe('9999-12-31T23:59:59.999Z');
  expect(fitDate(-8_000_000_000_000_000)).toBe('0001-01-01T00:00:00.000Z');
});

test('ordinary values stay as they are, and a cut emoji does not leave half of itself', () => {
  expect(fitTitle('Un título 💻')).toBe('Un título 💻');
  expect(fitDate(0)).toBe('1970-01-01T00:00:00.000Z');
  expect(fitTitle('a'.repeat(999) + '💻').isWellFormed()).toBe(true);
});
