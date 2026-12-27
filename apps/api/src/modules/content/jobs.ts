import type { JobAttempt } from '../../jobs/registry.ts';
import type { ContentService } from './service.ts';

/** `content.fetch`. A problem that may pass is stored too, in case it doesn't. */
export const fetchContentJob =
  (contentService: Pick<ContentService, 'fetchContent'>) =>
  async ({ bookmarkId }: { bookmarkId: string }, { isLast }: JobAttempt) => {
    const { problemToRetry } = await contentService.fetchContent(bookmarkId);

    if (problemToRetry !== null && !isLast) {
      throw new Error(`Page of ${bookmarkId}: ${problemToRetry}`);
    }
  };
