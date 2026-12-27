import { CreateBookmarkRequest, Uuid, type ErrorCode } from '@fav/shared';
import { useId, useRef, useState, type FormEvent } from 'react';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import { ApiError } from '../../api/api-error.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { completeUrl } from '../../lib/complete-url.ts';
import { findFormErrors } from '../../lib/form-errors.ts';
import { useAddBookmark } from './use-edit-bookmarks.ts';

interface AddBookmarkDialogProps {
  onClose: () => void;
  /** Also closes this dialog. */
  onOpenExisting: (bookmarkId: string) => void;
}

const NOT_AN_ADDRESS = 'Enter a web address, such as https://example.com.';

const TITLE_PROBLEM = 'Enter a title, or leave it empty.';

const ExistingBookmark = Type.Object({ existingId: Uuid });

/** Adds a bookmark here and in every connected browser. */
export function AddBookmarkDialog({ onClose, onOpenExisting }: AddBookmarkDialogProps) {
  const [typedUrl, setTypedUrl] = useState('');

  const [typedTitle, setTypedTitle] = useState('');

  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const addMutation = useAddBookmark();

  const urlInputRef = useRef<HTMLInputElement>(null);

  const titleInputRef = useRef<HTMLInputElement>(null);

  const formId = useId();

  const existingId = findExistingId(addMutation.error);

  const urlError =
    formErrors.url ?? (hasCode(addMutation.error, 'INVALID_URL') ? addMutation.error.message : undefined);

  const submitBookmark = (submitEvent: FormEvent) => {
    submitEvent.preventDefault();

    if (addMutation.isPending) {
      return;
    }

    addMutation.reset();

    const fullUrl = completeUrl(typedUrl);

    const createRequest: CreateBookmarkRequest = {
      url: fullUrl ?? typedUrl.trim(),
      ...(typedTitle.trim() === '' ? {} : { title: typedTitle.trim() }),
    };

    const foundErrors = {
      ...(fullUrl === null ? { url: NOT_AN_ADDRESS } : {}),
      ...findFormErrors(CreateBookmarkRequest, createRequest, { url: NOT_AN_ADDRESS, title: TITLE_PROBLEM }),
    };

    setFormErrors(foundErrors);

    if (Object.keys(foundErrors).length > 0) {
      (foundErrors.url === undefined ? titleInputRef : urlInputRef).current?.focus();

      return;
    }

    addMutation.mutate(createRequest, {
      onSuccess: onClose,
      onError: () => urlInputRef.current?.focus(),
    });
  };

  return (
    <Dialog title="Add a bookmark" onClose={onClose}>
      <form className="add-form" onSubmit={submitBookmark} noValidate>
        <label htmlFor={`${formId}-url`}>Address</label>
        <input
          ref={urlInputRef}
          id={`${formId}-url`}
          className="text-input"
          // Not `url`: the browser would refuse what this form completes.
          type="text"
          inputMode="url"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          value={typedUrl}
          onChange={(changeEvent) => {
            setTypedUrl(changeEvent.target.value);

            // What the server said was about the address before.
            addMutation.reset();
          }}
          // What is typed after sending would be lost.
          readOnly={addMutation.isPending}
          aria-invalid={urlError !== undefined || existingId !== null}
          aria-describedby={`${formId}-problem`}
        />
        <div id={`${formId}-problem`} role="alert">
          {urlError !== undefined && <p className="field-error">{urlError}</p>}
          {existingId !== null && (
            <p className="field-error">
              You already have this one.{' '}
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  onOpenExisting(existingId);
                }}
              >
                Open existing
              </button>
            </p>
          )}
          {addMutation.error && existingId === null && urlError === undefined && (
            <p className="field-error">Couldn’t add it. {addMutation.error.message}</p>
          )}
        </div>
        <label htmlFor={`${formId}-title`}>Title (optional)</label>
        <input
          ref={titleInputRef}
          id={`${formId}-title`}
          className="text-input"
          autoComplete="off"
          value={typedTitle}
          onChange={(changeEvent) => {
            setTypedTitle(changeEvent.target.value);
          }}
          readOnly={addMutation.isPending}
          aria-invalid={formErrors.title !== undefined}
          aria-describedby={formErrors.title === undefined ? undefined : `${formId}-title-problem`}
        />
        {formErrors.title !== undefined && (
          <p id={`${formId}-title-problem`} role="alert" className="field-error">
            {formErrors.title}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="button button-quiet" onClick={onClose}>
            Cancel
          </button>
          {/* Not `disabled`, which would drop the focus. */}
          <button type="submit" className="button" aria-disabled={addMutation.isPending}>
            Add
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function hasCode(requestError: Error | null, errorCode: ErrorCode): requestError is ApiError {
  return requestError instanceof ApiError && requestError.code === errorCode;
}

function findExistingId(addError: Error | null): string | null {
  return hasCode(addError, 'BOOKMARK_EXISTS') && Value.Check(ExistingBookmark, addError.details)
    ? addError.details.existingId
    : null;
}
