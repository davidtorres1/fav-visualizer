import { useRef } from 'react';
import { ignoreRestOfDoubleClick } from '../../lib/ignore-double-click.ts';
import { useFocusRescue } from '../../lib/use-focus-rescue.ts';
import { describeBookmarks, useDeleteBookmarks } from '../bookmark/use-trash-actions.ts';

interface BulkActionsProps {
  selectedIds: string[];
  /** How many could be selected. */
  loadedCount: number;
  onSelectAll: () => void;
  onClear: () => void;
  onDeleted: (bookmarkIds: string[]) => void;
}

/** What can be done with the selected rows. Stays in view while the list scrolls. */
export function BulkActions({ selectedIds, loadedCount, onSelectAll, onClear, onDeleted }: BulkActionsProps) {
  const deleteMutation = useDeleteBookmarks({ onDeleted });

  const barRef = useRef<HTMLDivElement>(null);

  // "Select all" goes away when it's used.
  useFocusRescue(barRef);

  return (
    <div ref={barRef} tabIndex={-1} className="bulk-actions" role="group" aria-label="Selected bookmarks">
      <p role="status">{describeBookmarks(selectedIds.length)} selected</p>
      {selectedIds.length < loadedCount && (
        <button type="button" className="button button-quiet" onClick={onSelectAll}>
          Select all {loadedCount}
        </button>
      )}
      <button type="button" className="button button-quiet" onClick={onClear}>
        Clear
      </button>
      <button
        type="button"
        className="button"
        aria-disabled={deleteMutation.isPending}
        onClick={() => {
          if (!deleteMutation.isPending) {
            ignoreRestOfDoubleClick();

            deleteMutation.mutate(selectedIds);
          }
        }}
      >
        Delete
      </button>
    </div>
  );
}
