import type { CheckScheduler } from './check-scheduler.ts';
import type { LinkcheckService } from './service.ts';

/** `linkcheck.check`. */
export const checkLinkJob =
  (linkcheckService: Pick<LinkcheckService, 'checkBookmark'>) =>
  ({ bookmarkId }: { bookmarkId: string }) =>
    linkcheckService.checkBookmark(bookmarkId);

/** `linkcheck.scan`, every 10 minutes. */
export const scanDueLinksJob = (checkScheduler: Pick<CheckScheduler, 'enqueueDue'>) => async () => {
  await checkScheduler.enqueueDue();
};
