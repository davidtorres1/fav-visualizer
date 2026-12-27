import type { BookmarkDetail } from '@fav/shared';
import { useMarkLowValue } from '../cleanup/api.ts';

/** The user's own reason to review a bookmark. */
export function LowValueToggle({ bookmark: { id, lowValue } }: { bookmark: BookmarkDetail }) {
  const { isPending, variables: wantedMark, mutate: markLowValue } = useMarkLowValue(id);

  return (
    <label className="low-value">
      <input
        type="checkbox"
        // The new state right away, not once the server has it.
        checked={isPending ? wantedMark : lowValue}
        onChange={(changeEvent) => {
          if (!isPending) {
            markLowValue(changeEvent.target.checked);
          }
        }}
      />
      <span>
        No longer interested
        <span className="low-value-hint"> Adds it to the cleanup list.</span>
      </span>
    </label>
  );
}
