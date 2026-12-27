import type { Source } from '@fav/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { Dialog } from '../../components/Dialog.tsx';
import { formatTimeAgo } from '../../lib/time-ago.ts';
import { useRemoveSource } from './api.ts';

interface AccountSourceRowProps {
  source: Source;
  currentTimeMs: number;
}

/** An account that bookmarks are read from, such as one on X. */
export function AccountSourceRow({ source, currentTimeMs }: AccountSourceRowProps) {
  const { id, name, placements, lastSyncedAt, lastFullSyncAt } = source;

  const [isRemoving, setIsRemoving] = useState(false);

  // Here rather than in the dialog, which can be closed before the answer arrives.
  const removeMutation = useRemoveSource(id);

  const closeDialog = () => {
    setIsRemoving(false);
  };

  return (
    <li className="device-row">
      <div className="device-text">
        <h2 className="device-name">{name}</h2>
        <p className="device-detail">
          <Link to={{ pathname: '/', search: new URLSearchParams({ sourceId: id }).toString() }}>
            {formatPostCount(placements)}
          </Link>
          {' · '}
          {lastSyncedAt ? `last synced ${formatTimeAgo(lastSyncedAt, currentTimeMs)}` : 'not synced yet'}
          {' · '}
          {lastFullSyncAt ? `last full sync ${formatTimeAgo(lastFullSyncAt, currentTimeMs)}` : 'no full sync yet'}
        </p>
      </div>
      <div className="device-actions">
        <button
          type="button"
          className="button button-quiet"
          aria-label={`Remove ${name}`}
          onClick={() => {
            removeMutation.reset();

            setIsRemoving(true);
          }}
        >
          Remove
        </button>
      </div>
      {!isRemoving && removeMutation.error && (
        <p role="alert" className="field-error">
          Couldn’t remove it. {removeMutation.error.message}
        </p>
      )}
      {isRemoving && <RemoveDialog source={source} removeMutation={removeMutation} onClose={closeDialog} />}
    </li>
  );
}

function formatPostCount(postCount: number): string {
  return postCount === 1 ? '1 post' : `${postCount} posts`;
}

interface RemoveDialogProps {
  source: Source;
  removeMutation: ReturnType<typeof useRemoveSource>;
  onClose: () => void;
}

/** Goes away with its row once the source is removed. */
function RemoveDialog({ source, removeMutation, onClose }: RemoveDialogProps) {
  return (
    <Dialog title={`Remove ${source.name}?`} onClose={onClose}>
      <p>Its bookmarks stay here, but no longer show their posts. Nothing changes on X.</p>
      <p>
        The next sync from a browser adds it again, along with posts you had deleted here for good. To prevent that,
        turn X off in the extension first.
      </p>
      {removeMutation.error && (
        <p role="alert" className="field-error">
          Couldn’t remove it. {removeMutation.error.message}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="button button-quiet" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="button"
          aria-disabled={removeMutation.isPending}
          onClick={() => {
            if (!removeMutation.isPending) {
              removeMutation.mutate();
            }
          }}
        >
          Remove
        </button>
      </div>
    </Dialog>
  );
}
