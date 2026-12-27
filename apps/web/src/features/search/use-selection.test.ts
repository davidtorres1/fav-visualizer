import { act, renderHook } from '@testing-library/react';
import { expect, test } from 'vitest';
import { useSelection } from './use-selection.ts';

test('only rows on screen count, and removed ones stay unselected', () => {
  const { result, rerender } = renderHook(({ shownIds }) => useSelection('list', shownIds), {
    initialProps: { shownIds: ['a', 'b', 'c'] },
  });

  act(() => {
    result.current.select(['a', 'b', 'c']);
  });

  rerender({ shownIds: ['b', 'c'] });

  expect(result.current.selectedIds).toEqual(['b', 'c']);

  act(() => {
    result.current.deselect(['b']);
  });

  expect(result.current.selectedIds).toEqual(['c']);
});
