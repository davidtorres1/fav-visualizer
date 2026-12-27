import { MAX_EVENTS_PER_BATCH } from '@fav/shared';
import { ApiError, sendEvents } from '../api/client.ts';
import type { Outbox } from '../storage/outbox.ts';
import { requestSnapshot } from '../storage/snapshot-request.ts';

/** Reading any of the outbox reads all of it, so several batches are taken at once. */
const ENTRIES_PER_READ = 20 * MAX_EVENTS_PER_BATCH;

/** Sends what waits in the outbox, oldest first. Returns whether there was anything. */
export async function sendWaitingEvents(outbox: Outbox): Promise<boolean> {
  let hasSentEvents = false;

  for (;;) {
    const waitingEntries = await outbox.readOldest(ENTRIES_PER_READ);

    if (waitingEntries.length === 0) {
      return hasSentEvents;
    }

    for (let batchStart = 0; batchStart < waitingEntries.length; batchStart += MAX_EVENTS_PER_BATCH) {
      const batchEntries = waitingEntries.slice(batchStart, batchStart + MAX_EVENTS_PER_BATCH);

      try {
        await sendEvents({ events: batchEntries.map((batchEntry) => batchEntry.syncEvent) });
      } catch (sendError) {
        // Any other failure keeps the events for the next alarm.
        if (!(sendError instanceof ApiError) || sendError.code !== 'VALIDATION_FAILED') {
          throw sendError;
        }

        console.warn('The server refused some bookmark changes; a snapshot will replace them.', sendError);

        // They would be refused forever, and hold up everything after them.
        await requestSnapshot();
      }

      // Only now: a worker stopped before this sends them again, which has no effect.
      await outbox.remove(batchEntries);

      hasSentEvents = true;
    }
  }
}
