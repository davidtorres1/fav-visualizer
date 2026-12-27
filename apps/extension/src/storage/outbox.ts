import { SyncEvent } from '@fav/shared';
import { createStoredQueue } from './stored-queue.ts';

export type Outbox = ReturnType<typeof createOutbox>;

/** Bookmark events waiting to be sent (TD §7 "Extension"). Create it once per worker. */
export function createOutbox() {
  return createStoredQueue('outbox:', SyncEvent);
}
