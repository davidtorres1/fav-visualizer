import type { CleanupItem as QueuedItem } from '@fav/shared';
import { describeOutcome, REASON_LABELS } from '../../lib/health-texts.ts';
import { ignoreRestOfDoubleClick } from '../../lib/ignore-double-click.ts';
import { useCheckLink } from './api.ts';

const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium' });

interface CleanupItemProps {
  queuedItem: QueuedItem;
  isSelected: boolean;
  /** While a review is being sent. */
  isBusy: boolean;
  onToggle: () => void;
  onApprove: () => void;
  onDismiss: () => void;
}

/** A bookmark that may be deleted, why, and what to do with it. */
export function CleanupItem({ queuedItem, isSelected, isBusy, onToggle, onApprove, onDismiss }: CleanupItemProps) {
  const { bookmark, reason, since, lastOutcome } = queuedItem;

  const checkMutation = useCheckLink();

  const shownTitle = bookmark.title.trim() || bookmark.url;

  const review = (sendReview: () => void) => {
    if (!isBusy) {
      // The next row takes the place of this one.
      ignoreRestOfDoubleClick();

      sendReview();
    }
  };

  return (
    <li className="bookmark-row cleanup-row">
      <input
        type="checkbox"
        className="bookmark-select"
        aria-label={`Select ${shownTitle}`}
        checked={isSelected}
        onChange={onToggle}
      />
      <div className="bookmark-text">
        <a className="bookmark-title" href={bookmark.url} target="_blank" rel="noreferrer">
          {shownTitle}
        </a>
        <p className="bookmark-detail">{bookmark.domain}</p>
        <p className="cleanup-reason">
          <span className="health-badge">{REASON_LABELS[reason]}</span> since{' '}
          <time dateTime={since}>{dateFormat.format(new Date(since))}</time>.
          {lastOutcome !== undefined && ` Last check: ${describeOutcome(lastOutcome)}`}
        </p>
      </div>
      <div className="cleanup-actions">
        <button
          type="button"
          className="bookmark-more"
          aria-label={`Check ${shownTitle} now`}
          aria-disabled={checkMutation.isPending}
          onClick={() => {
            if (!checkMutation.isPending) {
              checkMutation.mutate(bookmark.id);
            }
          }}
        >
          Check now
        </button>
        <button
          type="button"
          className="bookmark-more"
          aria-label={`Keep ${shownTitle}`}
          aria-disabled={isBusy}
          onClick={() => {
            review(onDismiss);
          }}
        >
          Keep
        </button>
        <button
          type="button"
          className="bookmark-more"
          aria-label={`Delete ${shownTitle}`}
          aria-disabled={isBusy}
          onClick={() => {
            review(onApprove);
          }}
        >
          Delete
        </button>
      </div>
    </li>
  );
}
