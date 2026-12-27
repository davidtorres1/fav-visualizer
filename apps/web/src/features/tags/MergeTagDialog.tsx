import type { Tag } from '@fav/shared';
import { useId, useState, type FormEvent } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { useMergeTag } from './api.ts';

interface MergeTagDialogProps {
  tag: Tag;
  /** What it can become part of. */
  otherTags: Tag[];
  onClose: () => void;
}

/** Makes a tag part of another one. */
export function MergeTagDialog({ tag, otherTags, onClose }: MergeTagDialogProps) {
  const [targetId, setTargetId] = useState('');

  const [isMissing, setIsMissing] = useState(false);

  const mergeMutation = useMergeTag(tag);

  const formId = useId();

  const submitMerge = (submitEvent: FormEvent) => {
    submitEvent.preventDefault();

    if (mergeMutation.isPending) {
      return;
    }

    setIsMissing(targetId === '');

    if (targetId !== '') {
      mergeMutation.mutate(targetId, { onSuccess: onClose });
    }
  };

  return (
    <Dialog title={`Merge “${tag.name}”`} onClose={onClose}>
      <form className="add-form" onSubmit={submitMerge} noValidate>
        <p>Its bookmarks get the other tag, and so do new ones that would get “{tag.name}”. This can’t be undone.</p>
        <label htmlFor={`${formId}-target`}>Merge into</label>
        <select
          id={`${formId}-target`}
          className="text-input"
          autoFocus
          value={targetId}
          onChange={(changeEvent) => {
            setTargetId(changeEvent.target.value);

            setIsMissing(false);
          }}
          aria-invalid={isMissing}
          aria-describedby={`${formId}-problem`}
        >
          <option value="">Choose a tag</option>
          {[...otherTags]
            .sort((oneTag, otherTag) => oneTag.name.localeCompare(otherTag.name))
            .map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
        </select>
        <div id={`${formId}-problem`} role="alert">
          {isMissing && <p className="field-error">Choose the tag to merge it into.</p>}
          {mergeMutation.error && <p className="field-error">Couldn’t merge them. {mergeMutation.error.message}</p>}
        </div>
        <div className="dialog-actions">
          <button type="button" className="button button-quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button" aria-disabled={mergeMutation.isPending}>
            Merge
          </button>
        </div>
      </form>
    </Dialog>
  );
}
