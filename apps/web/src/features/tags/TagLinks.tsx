import type { BookmarkTag } from '@fav/shared';

/** The tags of a listed bookmark. Each shows what else has it. */
export function TagLinks({ tags, onSelectTag }: { tags: BookmarkTag[]; onSelectTag: (tagId: string) => void }) {
  return tags.map(({ id, name }) => (
    <button
      key={id}
      type="button"
      className="bookmark-domain bookmark-tag"
      title={`Only show the tag ${name}`}
      onClick={() => {
        onSelectTag(id);
      }}
    >
      {name}
    </button>
  ));
}
