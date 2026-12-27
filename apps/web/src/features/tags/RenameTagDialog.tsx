import { normalizeTagName, Uuid, type Tag } from '@fav/shared';
import { useId, useRef, useState, type FormEvent } from 'react';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import { ApiError } from '../../api/api-error.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { useMergeTag, useRenameTag } from './api.ts';

const NOT_A_TAG = 'Enter a name with a letter or a digit, and up to 50 characters.';

const ExistingTag = Type.Object({ existingId: Uuid });

/** Changes a name everywhere. When another tag has it, offers to make them one. */
export function RenameTagDialog({ tag, onClose }: { tag: Tag; onClose: () => void }) {
  const [typedName, setTypedName] = useState(tag.name);

  const [formError, setFormError] = useState<string | null>(null);

  const renameMutation = useRenameTag(tag);

  const mergeMutation = useMergeTag(tag);

  const inputRef = useRef<HTMLInputElement>(null);

  const formId = useId();

  const isPending = renameMutation.isPending || mergeMutation.isPending;

  const existingId = findExistingId(renameMutation.error);

  const shownError = formError ?? mergeMutation.error?.message ?? renameMutation.error?.message;

  const forgetProblem = () => {
    setFormError(null);

    renameMutation.reset();

    mergeMutation.reset();
  };

  const submitName = (submitEvent: FormEvent) => {
    submitEvent.preventDefault();

    if (isPending) {
      return;
    }

    forgetProblem();

    const newName = normalizeTagName(typedName);

    if (newName === tag.name) {
      onClose();
    } else if (newName === null) {
      setFormError(NOT_A_TAG);
    } else {
      renameMutation.mutate(newName, { onSuccess: onClose, onError: () => inputRef.current?.focus() });
    }
  };

  return (
    <Dialog title={`Rename “${tag.name}”`} onClose={onClose}>
      <form className="add-form" onSubmit={submitName} noValidate>
        <label htmlFor={`${formId}-name`}>New name</label>
        <input
          ref={inputRef}
          id={`${formId}-name`}
          className="text-input"
          autoCapitalize="none"
          autoComplete="off"
          autoFocus
          value={typedName}
          readOnly={isPending}
          onChange={(changeEvent) => {
            setTypedName(changeEvent.target.value);

            forgetProblem();
          }}
          aria-invalid={shownError !== undefined}
          aria-describedby={`${formId}-problem`}
        />
        <div id={`${formId}-problem`} role="alert">
          {shownError !== undefined && <p className="field-error">{shownError}</p>}
        </div>
        {existingId !== null && (
          <p>
            Merge instead? Every bookmark with “{tag.name}” gets that one.{' '}
            <button
              type="button"
              className="link-button"
              aria-disabled={isPending}
              onClick={() => {
                if (!isPending) {
                  mergeMutation.mutate(existingId, { onSuccess: onClose });
                }
              }}
            >
              Merge them
            </button>
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="button button-quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button" aria-disabled={isPending}>
            Rename
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function findExistingId(renameError: Error | null): string | null {
  return renameError instanceof ApiError &&
    renameError.code === 'TAG_EXISTS' &&
    Value.Check(ExistingTag, renameError.details)
    ? renameError.details.existingId
    : null;
}
