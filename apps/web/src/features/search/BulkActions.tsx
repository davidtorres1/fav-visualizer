import { ignoreRestOfDoubleClick } from '../../lib/ignore-double-click.ts';
import { useDeleteBookmarks } from '../bookmark/use-trash-actions.ts';
import { useRetagBookmarks } from '../tags/api.ts';
import { SelectionBar } from './SelectionBar.tsx';

interface BulkActionsProps {
  selectedIds: string[];
  /** How many could be selected. */
  loadedCount: number;
  onSelectAll: () => void;
  onClear: () => void;
  onDeleted: (bookmarkIds: string[]) => void;
}

/** What can be done with the selected rows. */
export function BulkActions({ selectedIds, loadedCount, onSelectAll, onClear, onDeleted }: BulkActionsProps) {
  const deleteMutation = useDeleteBookmarks({ onDeleted });

  const retagMutation = useRetagBookmarks();

  return (
    <SelectionBar
      selectedCount={selectedIds.length}
      loadedCount={loadedCount}
      onSelectAll={onSelectAll}
      onClear={onClear}
    >
      <button
        type="button"
        className="button button-quiet"
        aria-disabled={retagMutation.isPending}
        onClick={() => {
          if (!retagMutation.isPending) {
            retagMutation.mutate(selectedIds);
          }
        }}
      >
        Re-tag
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
    </SelectionBar>
  );
}
