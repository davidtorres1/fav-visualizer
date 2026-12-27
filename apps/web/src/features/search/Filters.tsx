import { useRef } from 'react';
import type { FilterChange, SearchFilters } from './search-filters.ts';
import { ViewSwitch, type SearchView } from './ViewSwitch.tsx';

interface FiltersProps {
  searchFilters: SearchFilters;
  /** Undefined until they're loaded. */
  sourceNames: Map<string, string> | undefined;
  view: SearchView;
  onChange: (filterChange: FilterChange) => void;
  onAdd: () => void;
}

const NO_FILTERS: FilterChange = { domain: null, sourceId: null, folder: null, status: 'active' };

/** What narrows the list, each with a way to remove it, and the button that adds to it. */
export function Filters({ searchFilters, sourceNames, view, onChange, onAdd }: FiltersProps) {
  const { domain, sourceId, folder, status } = searchFilters;

  const statusRef = useRef<HTMLSelectElement>(null);

  const removeFilter = (filterChange: FilterChange) => {
    onChange(filterChange);

    // The chip goes away, and would take the focus with it.
    statusRef.current?.focus();
  };

  const activeFilters: { kind: string; label: string; removal: FilterChange }[] = [
    ...(domain === null ? [] : [{ kind: 'domain', label: domain, removal: { domain: null } }]),
    // A folder belongs to its browser, so without the browser it goes too.
    ...(sourceId === null
      ? []
      : [{ kind: 'browser', label: describeBrowser(sourceNames, sourceId), removal: { sourceId: null, folder: null } }]),
    ...(folder === null
      ? []
      : [
          {
            kind: 'folder',
            label: folder.map((folderName) => folderName.trim() || 'Unnamed folder').join(' › '),
            removal: { folder: null },
          },
        ]),
  ];

  return (
    <div className="filters">
      <div className="filter-choices" role="group" aria-label="Filters">
        <select
          ref={statusRef}
          className="filter-status"
          aria-label="Show"
          value={status}
          onChange={(changeEvent) => {
            onChange({ status: changeEvent.target.value === 'trashed' ? 'trashed' : 'active' });
          }}
        >
          <option value="active">Bookmarks</option>
          <option value="trashed">Trash</option>
        </select>
        {activeFilters.map(({ kind, label, removal }) => (
          <button
            key={kind}
            type="button"
            className="filter-chip"
            aria-label={`Remove ${kind} filter ${label}`}
            onClick={() => {
              removeFilter(removal);
            }}
          >
            {label}
          </button>
        ))}
        {(activeFilters.length > 0 || status === 'trashed') && (
          <button
            type="button"
            className="filter-clear"
            onClick={() => {
              removeFilter(NO_FILTERS);
            }}
          >
            Clear filters
          </button>
        )}
      </div>
      <ViewSwitch currentView={view} />
      <button type="button" className="button filter-add" onClick={onAdd}>
        Add bookmark
      </button>
    </div>
  );
}

function describeBrowser(sourceNames: Map<string, string> | undefined, sourceId: string): string {
  return sourceNames ? (sourceNames.get(sourceId) ?? 'A disconnected browser') : 'One browser';
}
