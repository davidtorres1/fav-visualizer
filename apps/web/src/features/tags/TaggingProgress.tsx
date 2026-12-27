import '../../styles/tags.css';
import { describeBookmarks } from '../bookmark/use-trash-actions.ts';
import { useTaggingStatus } from './api.ts';

/** How far the AI is. Without `isOnlyWhileRunning`, also what waits while it's away, and what it couldn't do. */
export function TaggingProgress({ isOnlyWhileRunning = false }: { isOnlyWhileRunning?: boolean }) {
  const { data: taggingStatus } = useTaggingStatus();

  if (!taggingStatus) {
    return null;
  }

  const { pending, done, failed, running } = taggingStatus;

  if (running) {
    return (
      <p className="tagging-progress">
        <span>Tagging your bookmarks</span>
        <progress aria-label="Tagging your bookmarks" value={done} max={pending + done} />
        <span>
          {done} of {pending + done}
        </span>
      </p>
    );
  }

  if (isOnlyWhileRunning || pending + failed === 0) {
    return null;
  }

  return (
    <p className="tagging-progress">
      {[
        ...(pending > 0 ? [`${describeBookmarks(pending)} waiting for tags.`] : []),
        ...(failed > 0 ? [`The AI couldn’t tag ${describeBookmarks(failed)}. Re-tag them to try again.`] : []),
      ].join(' ')}
    </p>
  );
}
