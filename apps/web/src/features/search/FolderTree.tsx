import type { FolderNode, FolderTrees } from '@fav/shared';
import { useState } from 'react';
import type { FilterChange, SearchFilters } from './search-filters.ts';

interface FolderTreeProps {
  sourceTree: FolderTrees['sources'][number];
  searchFilters: SearchFilters;
  onChange: (filterChange: FilterChange) => void;
}

/** One source, and its folders if it has any. Choosing one shows its bookmarks; choosing it again shows all. */
export function FolderTree({ sourceTree, searchFilters, onChange }: FolderTreeProps) {
  const { sourceId, name, tree } = sourceTree;

  const isThisSource = searchFilters.sourceId === sourceId;

  const selectedPath = isThisSource ? searchFilters.folder : null;

  const isWholeSourceSelected = isThisSource && searchFilters.folder === null;

  return (
    <section className="folder-tree" aria-label={tree.length > 0 ? `Folders in ${name}` : name}>
      <button
        type="button"
        className="folder-browser"
        aria-pressed={isWholeSourceSelected}
        onClick={() => {
          onChange({ sourceId: isWholeSourceSelected ? null : sourceId, folder: null });
        }}
      >
        {name}
      </button>
      {tree.length > 0 && (
        <FolderLevel
          folderNodes={tree}
          parentPath={[]}
          selectedPath={selectedPath}
          onSelect={(folderPath) => {
            onChange(folderPath === null ? { sourceId: null, folder: null } : { sourceId, folder: folderPath });
          }}
        />
      )}
    </section>
  );
}

interface FolderLevelProps {
  folderNodes: FolderNode[];
  parentPath: string[];
  selectedPath: string[] | null;
  /** Null when the selected folder is chosen again. */
  onSelect: (folderPath: string[] | null) => void;
}

function FolderLevel({ folderNodes, parentPath, selectedPath, onSelect }: FolderLevelProps) {
  return (
    <ul className="folder-level">
      {folderNodes.map((folderNode) => (
        <FolderItem
          key={folderNode.name}
          folderNode={folderNode}
          folderPath={[...parentPath, folderNode.name]}
          selectedPath={selectedPath}
          onSelect={onSelect}
        />
      ))}
    </ul>
  );
}

type FolderItemProps = Omit<FolderLevelProps, 'folderNodes' | 'parentPath'> & {
  folderNode: FolderNode;
  folderPath: string[];
};

function FolderItem({ folderNode, folderPath, selectedPath, onSelect }: FolderItemProps) {
  const { name, count, children } = folderNode;

  const isOnSelectedPath =
    selectedPath !== null && folderPath.every((folderName, depth) => selectedPath[depth] === folderName);

  const isSelected = isOnSelectedPath && selectedPath.length === folderPath.length;

  const leadsToSelected = isOnSelectedPath && !isSelected;

  const [isOpen, setIsOpen] = useState(folderPath.length === 1 || leadsToSelected);

  const [didLeadToSelected, setDidLeadToSelected] = useState(leadsToSelected);

  // Opens the way to a newly selected folder. It stays open after that: closing it
  // would take away the button that was just used.
  if (leadsToSelected !== didLeadToSelected) {
    setDidLeadToSelected(leadsToSelected);

    setIsOpen(isOpen || leadsToSelected);
  }

  const shownName = name.trim() || 'Unnamed folder';

  return (
    <li>
      <div className="folder-row">
        {children.length > 0 && (
          <button
            type="button"
            className="folder-toggle"
            aria-expanded={isOpen}
            aria-label={`Subfolders of ${shownName}`}
            onClick={() => {
              setIsOpen(!isOpen);
            }}
          />
        )}
        <button
          type="button"
          className="folder-name"
          aria-pressed={isSelected}
          onClick={() => {
            onSelect(isSelected ? null : folderPath);
          }}
        >
          <span>{shownName}</span> <span className="folder-count">{count}</span>
        </button>
      </div>
      {isOpen && children.length > 0 && (
        <FolderLevel
          folderNodes={children}
          parentPath={folderPath}
          selectedPath={selectedPath}
          onSelect={onSelect}
        />
      )}
    </li>
  );
}
