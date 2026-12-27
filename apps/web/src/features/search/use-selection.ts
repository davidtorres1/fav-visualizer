import { useCallback, useMemo, useState } from 'react';

const NOTHING: ReadonlySet<string> = new Set();

/**
 * The selected rows. Only those on screen count, so that nothing is deleted that
 * the user doesn't see. Another search (`listKey`) starts with none.
 */
export function useSelection(listKey: string, shownIds: string[]) {
  const [storedSelection, setStoredSelection] = useState({ listKey, ids: NOTHING });

  const isSameList = storedSelection.listKey === listKey;

  // Forgotten for good, not only hidden: coming back to a search starts anew.
  if (!isSameList) {
    setStoredSelection({ listKey, ids: NOTHING });
  }

  const storedIds = isSameList ? storedSelection.ids : NOTHING;

  const selectedIds = useMemo(() => shownIds.filter((shownId) => storedIds.has(shownId)), [shownIds, storedIds]);

  const select = useCallback(
    (bookmarkIds: string[]) => {
      setStoredSelection({ listKey, ids: new Set(bookmarkIds) });
    },
    [listKey],
  );

  const deselect = useCallback((bookmarkIds: string[]) => {
    const removedIds = new Set(bookmarkIds);

    setStoredSelection(({ listKey: storedListKey, ids }) => ({
      listKey: storedListKey,
      ids: new Set([...ids].filter((selectedId) => !removedIds.has(selectedId))),
    }));
  }, []);

  const toggle = useCallback(
    (bookmarkId: string) => {
      select(
        selectedIds.includes(bookmarkId)
          ? selectedIds.filter((selectedId) => selectedId !== bookmarkId)
          : [...selectedIds, bookmarkId],
      );
    },
    [selectedIds, select],
  );

  return { selectedIds, select, deselect, toggle };
}
