import { useRef, type ReactNode } from 'react';
import { useFocusRescue } from '../../lib/use-focus-rescue.ts';
import { describeBookmarks } from '../bookmark/use-trash-actions.ts';

interface SelectionBarProps {
  selectedCount: number;
  /** How many could be selected. */
  loadedCount: number;
  onSelectAll: () => void;
  onClear: () => void;
  /** The buttons for what can be done with them. */
  children: ReactNode;
}

/** Stays in view while the list scrolls. */
export function SelectionBar({ selectedCount, loadedCount, onSelectAll, onClear, children }: SelectionBarProps) {
  const barRef = useRef<HTMLDivElement>(null);

  // "Select all" goes away when it's used.
  useFocusRescue(barRef);

  return (
    <div ref={barRef} tabIndex={-1} className="bulk-actions" role="group" aria-label="Selected bookmarks">
      <p role="status">{describeBookmarks(selectedCount)} selected</p>
      {selectedCount < loadedCount && (
        <button type="button" className="button button-quiet" onClick={onSelectAll}>
          Select all {loadedCount}
        </button>
      )}
      <button type="button" className="button button-quiet" onClick={onClear}>
        Clear
      </button>
      {children}
    </div>
  );
}
