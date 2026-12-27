import type { Tag } from '@fav/shared';
import { useRef } from 'react';
import type { FilterChange, SearchFilters } from './search-filters.ts';
import { ViewSwitch, type SearchView } from './ViewSwitch.tsx';

interface FiltersProps {
  searchFilters: SearchFilters;
  /** Undefined until they're loaded. */
  sourceNames: Map<string, string> | undefined;
  /** The same. */
  tags: Tag[] | undefined;
  view: SearchView;
  onChange: (filterChange: FilterChange) => void;
  onAdd: () => void;
}

const NO_FILTERS: FilterChange = {
  domain: null,
  sourceId: null,
  folder: null,
  tagIds: [],
  isUntagged: false,
  status: 'active',
};

/** In the list of tags, but not one of them. */
const UNTAGGED = 'untagged';

/** What narrows the list, each with a way to remove it, and the button that adds to it. */
export function Filters({ searchFilters, sourceNames, tags, view, onChange, onAdd }: FiltersProps) {
  const { domain, sourceId, folder, tagIds, isUntagged, status } = searchFilters;

  const statusRef = useRef<HTMLSelectElement>(null);

  const removeFilter = (filterChange: FilterChange) => {
    onChange(filterChange);

    // The chip goes away, and would take the focus with it.
    statusRef.current?.focus();
  };

  const activeFilters: { kind: string; label: string; key?: string; removal: FilterChange }[] = [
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
    ...tagIds.map((tagId) => ({
      kind: 'tag',
      key: tagId,
      label: describeTag(tags, tagId),
      removal: { tagIds: tagIds.filter((otherId) => otherId !== tagId) },
    })),
    ...(isUntagged ? [{ kind: 'tag', label: 'Untagged', removal: { isUntagged: false } }] : []),
  ];

  const tagChoices = (tags ?? [])
    .filter(({ id, count, blocked }) => !blocked && count > 0 && !tagIds.includes(id))
    .sort((oneTag, otherTag) => oneTag.name.localeCompare(otherTag.name));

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
        <select
          className="filter-status"
          aria-label="Filter by tag"
          // Each choice joins the ones before, so the list itself has none.
          value=""
          onChange={(changeEvent) => {
            const chosenValue = changeEvent.target.value;

            // Nothing has a tag and none at the same time.
            onChange(
              chosenValue === UNTAGGED
                ? { tagIds: [], isUntagged: true }
                : { tagIds: [...tagIds, chosenValue], isUntagged: false },
            );
          }}
        >
          <option value="" disabled>
            {tagIds.length > 0 ? 'Or tag…' : 'Tag…'}
          </option>
          {!isUntagged && <option value={UNTAGGED}>Untagged</option>}
          {tagChoices.map(({ id, name, count }) => (
            <option key={id} value={id}>
              {name} ({count})
            </option>
          ))}
        </select>
        {activeFilters.map(({ kind, key = kind, label, removal }) => (
          <button
            key={key}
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

function describeTag(tags: Tag[] | undefined, tagId: string): string {
  return tags ? (tags.find(({ id }) => id === tagId)?.name ?? 'A deleted tag') : 'One tag';
}
