import { UpdateBookmarkRequest, type BookmarkDetail } from '@fav/shared';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { findFormErrors } from '../../lib/form-errors.ts';
import { useEditTitle } from './use-edit-bookmarks.ts';

const TITLE_PROBLEM = 'Enter a title.';

/** A button that turns into a form for the title. */
export function TitleEditor({ bookmark }: { bookmark: BookmarkDetail }) {
  const [isEditing, setIsEditing] = useState(false);

  const editButtonRef = useRef<HTMLButtonElement>(null);

  const wasEditingRef = useRef(false);

  // The form replaces the button, so give the focus back to it.
  useEffect(() => {
    if (wasEditingRef.current && !isEditing) {
      editButtonRef.current?.focus();
    }

    wasEditingRef.current = isEditing;
  }, [isEditing]);

  if (isEditing) {
    return (
      <TitleForm
        bookmark={bookmark}
        onClose={() => {
          setIsEditing(false);
        }}
      />
    );
  }

  return (
    <button
      ref={editButtonRef}
      type="button"
      className="button button-quiet"
      onClick={() => {
        setIsEditing(true);
      }}
    >
      Edit title
    </button>
  );
}

function TitleForm({ bookmark, onClose }: { bookmark: BookmarkDetail; onClose: () => void }) {
  /** Null until something is typed: meanwhile a browser may change the title. */
  const [typedTitle, setTypedTitle] = useState<string | null>(null);

  const shownTitle = typedTitle ?? bookmark.title;

  const [formError, setFormError] = useState<string | null>(null);

  const editMutation = useEditTitle(bookmark.id);

  const errorId = useId();

  const shownError = formError ?? editMutation.error?.message;

  const submitTitle = (submitEvent: FormEvent) => {
    submitEvent.preventDefault();

    if (editMutation.isPending) {
      return;
    }

    const newTitle = shownTitle.trim();

    if (typedTitle === null || newTitle === bookmark.title) {
      onClose();

      return;
    }

    const foundError = findFormErrors(UpdateBookmarkRequest, { title: newTitle }, { title: TITLE_PROBLEM })?.title;

    setFormError(foundError ?? null);

    if (foundError === undefined) {
      editMutation.mutate(newTitle, { onSuccess: onClose });
    }
  };

  return (
    <form
      className="title-form"
      onSubmit={submitTitle}
      onKeyDown={(keyEvent) => {
        // Escape also cancels a word that is still being composed.
        if (keyEvent.key === 'Escape' && !keyEvent.nativeEvent.isComposing) {
          // Only this form: the panel around it would close too.
          keyEvent.preventDefault();

          onClose();
        }
      }}
      noValidate
    >
      <input
        className="text-input"
        aria-label="Title"
        autoFocus
        autoComplete="off"
        value={shownTitle}
        // What is typed after saving would be lost.
        readOnly={editMutation.isPending}
        onChange={(changeEvent) => {
          setTypedTitle(changeEvent.target.value);
        }}
        aria-invalid={shownError !== undefined}
        aria-describedby={shownError === undefined ? undefined : errorId}
      />
      {/* Not `disabled`, which would drop the focus. */}
      <button type="submit" className="button" aria-disabled={editMutation.isPending}>
        Save
      </button>
      <button type="button" className="button button-quiet" onClick={onClose}>
        Cancel
      </button>
      {shownError !== undefined && (
        <p id={errorId} role="alert" className="field-error">
          {shownError}
        </p>
      )}
    </form>
  );
}
