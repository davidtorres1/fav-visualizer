import type { BookmarkDetail } from '@fav/shared';
import { HealthBadge } from '../../components/HealthBadge.tsx';
import { describeOutcome } from '../../lib/health-texts.ts';
import { useCheckLink } from '../cleanup/api.ts';

const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });

/** Whether the page still answers. */
export function HealthSection({ bookmark }: { bookmark: BookmarkDetail }) {
  const { id, linkHealth } = bookmark;

  const checkMutation = useCheckLink();

  return (
    <section aria-label="Link" className="panel-health">
      <h3 className="panel-heading">Link</h3>
      <HealthBadge bookmark={bookmark} />
      {linkHealth ? (
        <>
          <p>
            {describeOutcome(linkHealth.lastOutcome)}
            {linkHealth.consecutiveFailures > 1 && ` It failed ${linkHealth.consecutiveFailures} times in a row.`}
          </p>
          <p className="panel-problem">
            Checked <time dateTime={linkHealth.lastCheckedAt}>{dateFormat.format(new Date(linkHealth.lastCheckedAt))}</time>
          </p>
        </>
      ) : (
        <p className="panel-problem">Not checked yet.</p>
      )}
      <button
        type="button"
        className="button button-quiet"
        aria-disabled={checkMutation.isPending}
        onClick={() => {
          if (!checkMutation.isPending) {
            checkMutation.mutate(id);
          }
        }}
      >
        Check now
      </button>
    </section>
  );
}
