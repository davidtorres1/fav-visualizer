import '../../styles/bookmark.css';
import '../../styles/devices.css';
import '../../styles/tags.css';
import type { Tag } from '@fav/shared';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { useFocusRescue } from '../../lib/use-focus-rescue.ts';
import { describeBookmarks } from '../bookmark/use-trash-actions.ts';
import { useAllowTag, useTags } from './api.ts';
import { DeleteTagDialog } from './DeleteTagDialog.tsx';
import { MergeTagDialog } from './MergeTagDialog.tsx';
import { RenameTagDialog } from './RenameTagDialog.tsx';
import { TaggingProgress } from './TaggingProgress.tsx';

/** The vocabulary that the AI chooses from, and that the user keeps in order. */
export function TagsPage() {
  const { data: allTags, error, refetch } = useTags();

  const [nameFilter, setNameFilter] = useState('');

  const headingRef = useRef<HTMLHeadingElement>(null);

  // A tag that was merged or deleted takes the focus with it.
  useFocusRescue(headingRef);

  const usableTags = allTags?.filter(({ blocked }) => !blocked) ?? [];

  const blockedTags = allTags?.filter(({ blocked }) => blocked) ?? [];

  const wantedText = nameFilter.trim().toLowerCase();

  const shownTags = usableTags
    .filter(({ name, aliases }) => [name, ...aliases].some((tagName) => tagName.includes(wantedText)))
    .sort((oneTag, otherTag) => otherTag.count - oneTag.count || oneTag.name.localeCompare(otherTag.name));

  return (
    <section className="devices">
      <header className="devices-header">
        <h1 ref={headingRef} tabIndex={-1} className="page-title">
          Tags
        </h1>
        {usableTags.length > 0 && (
          <input
            type="search"
            className="text-input tag-filter"
            aria-label="Find a tag"
            placeholder="Find a tag"
            value={nameFilter}
            onChange={(changeEvent) => {
              setNameFilter(changeEvent.target.value);
            }}
          />
        )}
      </header>
      <TaggingProgress />
      {!allTags && !error && (
        <p role="status" className="appears-late">
          Loading your tags…
        </p>
      )}
      {error && !allTags && (
        <div role="alert" className="devices-problem">
          <p className="field-error">Couldn’t load your tags. {error.message}</p>
          <button type="button" className="button button-quiet" onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      )}
      {allTags && usableTags.length === 0 && (
        <p className="devices-empty">No tags yet. The AI adds them once it has read your bookmarks.</p>
      )}
      {usableTags.length > 0 && shownTags.length === 0 && (
        <p className="devices-empty">No tag has “{nameFilter.trim()}” in its name.</p>
      )}
      {shownTags.length > 0 && (
        <ul className="device-list" aria-label="Tags">
          {shownTags.map((tag) => (
            <TagRow key={tag.id} tag={tag} otherTags={usableTags.filter(({ id }) => id !== tag.id)} />
          ))}
        </ul>
      )}
      {blockedTags.length > 0 && (
        <section className="blocked-tags" aria-labelledby="blocked-tags-heading">
          <h2 id="blocked-tags-heading" className="panel-heading">
            Blocked
          </h2>
          <p className="devices-empty">The AI doesn’t use these.</p>
          <ul className="device-list" aria-label="Blocked tags">
            {blockedTags.map((tag) => (
              <BlockedTagRow key={tag.id} tag={tag} />
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

function TagRow({ tag, otherTags }: { tag: Tag; otherTags: Tag[] }) {
  const [openDialog, setOpenDialog] = useState<'rename' | 'merge' | 'delete' | null>(null);

  const closeDialog = () => {
    setOpenDialog(null);
  };

  const { id, name, count, aliases } = tag;

  return (
    <li className="device-row">
      <div className="device-text">
        <h2 className="device-name">{name}</h2>
        <p className="device-detail">
          {count === 0 ? describeBookmarks(0) : <Link to={`/?tag=${id}`}>{describeBookmarks(count)}</Link>}
          {aliases.length > 0 && ` · also ${aliases.join(', ')}`}
        </p>
      </div>
      <div className="device-actions">
        <button
          type="button"
          className="button button-quiet"
          aria-label={`Rename ${name}`}
          onClick={() => {
            setOpenDialog('rename');
          }}
        >
          Rename
        </button>
        {otherTags.length > 0 && (
          <button
            type="button"
            className="button button-quiet"
            aria-label={`Merge ${name}`}
            onClick={() => {
              setOpenDialog('merge');
            }}
          >
            Merge
          </button>
        )}
        <button
          type="button"
          className="button button-quiet"
          aria-label={`Delete ${name}`}
          onClick={() => {
            setOpenDialog('delete');
          }}
        >
          Delete
        </button>
      </div>
      {openDialog === 'rename' && <RenameTagDialog tag={tag} onClose={closeDialog} />}
      {openDialog === 'merge' && <MergeTagDialog tag={tag} otherTags={otherTags} onClose={closeDialog} />}
      {openDialog === 'delete' && <DeleteTagDialog tag={tag} onClose={closeDialog} />}
    </li>
  );
}

function BlockedTagRow({ tag }: { tag: Tag }) {
  const allowMutation = useAllowTag(tag);

  return (
    <li className="device-row">
      <div className="device-text">
        <h3 className="device-name">{tag.name}</h3>
      </div>
      <button
        type="button"
        className="button button-quiet"
        aria-label={`Allow ${tag.name} again`}
        aria-disabled={allowMutation.isPending}
        onClick={() => {
          if (!allowMutation.isPending) {
            allowMutation.mutate();
          }
        }}
      >
        Allow again
      </button>
      {allowMutation.error && (
        <p role="alert" className="field-error">
          Couldn’t allow it. {allowMutation.error.message}
        </p>
      )}
    </li>
  );
}
