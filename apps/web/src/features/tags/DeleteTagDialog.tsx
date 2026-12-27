import type { Tag } from '@fav/shared';
import { useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { describeBookmarks } from '../bookmark/use-trash-actions.ts';
import { useDeleteTag } from './api.ts';

/** Takes a tag off every bookmark. */
export function DeleteTagDialog({ tag, onClose }: { tag: Tag; onClose: () => void }) {
  const [isBlocking, setIsBlocking] = useState(false);

  const deleteMutation = useDeleteTag(tag);

  return (
    <Dialog title={`Delete “${tag.name}”?`} onClose={onClose}>
      <p>
        {tag.count === 0
          ? 'No bookmark has it.'
          : `It’s taken off ${describeBookmarks(tag.count)}. The bookmarks themselves stay.`}
      </p>
      <label className="low-value">
        <input
          type="checkbox"
          checked={isBlocking}
          onChange={(changeEvent) => {
            setIsBlocking(changeEvent.target.checked);
          }}
        />
        <span>
          Block from AI
          <span className="low-value-hint"> Otherwise it may add the tag again.</span>
        </span>
      </label>
      {deleteMutation.error && (
        <p role="alert" className="field-error">
          Couldn’t delete it. {deleteMutation.error.message}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="button button-quiet" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="button"
          aria-disabled={deleteMutation.isPending}
          onClick={() => {
            if (!deleteMutation.isPending) {
              deleteMutation.mutate({ isBlocking }, { onSuccess: onClose });
            }
          }}
        >
          Delete
        </button>
      </div>
    </Dialog>
  );
}
