import '../../styles/tags.css';
import { MAX_TAGS_PER_BOOKMARK, normalizeTagName, type BookmarkDetail } from '@fav/shared';
import { useId, useRef, useState, type FormEvent } from 'react';
import { useSetTags, useTags } from '../tags/api.ts';

const TOO_MANY_TAGS = `A bookmark can have up to ${MAX_TAGS_PER_BOOKMARK} tags. Remove one first.`;

const NOT_A_TAG = 'Enter a tag with a letter or a digit, and up to 50 characters.';

/** The tags of a bookmark. Those of the user are marked: the AI leaves them alone. */
export function TagEditor({ bookmark: { id, tags } }: { bookmark: BookmarkDetail }) {
  const [typedName, setTypedName] = useState('');

  const [formError, setFormError] = useState<string | null>(null);

  const { data: vocabulary = [] } = useTags();

  const tagsMutation = useSetTags(id);

  const inputRef = useRef<HTMLInputElement>(null);

  const formId = useId();

  const shownError = formError ?? tagsMutation.error?.message;

  const tagNames = tags.map(({ name }) => name);

  const forgetProblem = () => {
    setFormError(null);

    tagsMutation.reset();
  };

  const addTag = (submitEvent: FormEvent) => {
    submitEvent.preventDefault();

    if (tagsMutation.isPending) {
      return;
    }

    forgetProblem();

    const tagName = normalizeTagName(typedName);

    if (tagName === null) {
      setFormError(NOT_A_TAG);
    } else if (tagNames.includes(tagName)) {
      setTypedName('');
    } else if (tags.length >= MAX_TAGS_PER_BOOKMARK) {
      setFormError(TOO_MANY_TAGS);
    } else {
      tagsMutation.mutate([...tagNames, tagName], {
        onSuccess: () => {
          setTypedName('');
        },
      });
    }
  };

  const removeTag = (removedName: string) => {
    if (tagsMutation.isPending) {
      return;
    }

    forgetProblem();

    tagsMutation.mutate(tagNames.filter((tagName) => tagName !== removedName));

    // The button goes away with its tag.
    inputRef.current?.focus();
  };

  return (
    <section className="tag-editor" aria-label="Tags">
      <h3 className="panel-heading">Tags</h3>
      {tags.length > 0 && (
        <ul className="tag-chips">
          {tags.map(({ id: tagId, name, source }) => (
            <li key={tagId} className={source === 'user' ? 'tag-chip is-own' : 'tag-chip'}>
              <span>{name}</span>
              {source === 'user' && (
                <span className="tag-own" title="Added by you. The AI doesn’t change it.">
                  yours
                </span>
              )}
              <button
                type="button"
                className="tag-remove"
                aria-label={`Remove tag ${name}`}
                aria-disabled={tagsMutation.isPending}
                onClick={() => {
                  removeTag(name);
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="tag-form" onSubmit={addTag} noValidate>
        <input
          ref={inputRef}
          className="text-input"
          aria-label="New tag"
          placeholder="Add a tag"
          list={`${formId}-names`}
          autoCapitalize="none"
          autoComplete="off"
          value={typedName}
          // What is typed after sending would be lost.
          readOnly={tagsMutation.isPending}
          onChange={(changeEvent) => {
            setTypedName(changeEvent.target.value);

            forgetProblem();
          }}
          aria-invalid={shownError !== undefined}
          aria-describedby={shownError === undefined ? undefined : `${formId}-problem`}
        />
        <datalist id={`${formId}-names`}>
          {vocabulary
            .filter(({ name, blocked }) => !blocked && !tagNames.includes(name))
            .map(({ id: tagId, name }) => (
              <option key={tagId} value={name} />
            ))}
        </datalist>
        <button type="submit" className="button button-quiet" aria-disabled={tagsMutation.isPending}>
          Add tag
        </button>
        {shownError !== undefined && (
          <p id={`${formId}-problem`} role="alert" className="field-error">
            {shownError}
          </p>
        )}
      </form>
    </section>
  );
}
