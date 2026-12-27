import { Uuid } from '@fav/shared';
import { Type } from 'typebox';
import { ApiError, sendSourceBatch } from '../api/client.ts';
import { createStoredValue } from '../storage/stored-value.ts';
import type { BatchQueue } from './batch-queue.ts';
import { sourceReaders } from './registry.ts';

/** The run whose batches were sent last, and how many of them arrived without a gap. */
export const storedArrivedBatches = createStoredValue(
  'arrivedSourceBatches',
  Type.Union([Type.Null(), Type.Object({ runId: Uuid, batchCount: Type.Integer({ minimum: 0 }) })]),
  null,
);

/** Sends what was read from sources, oldest first. */
export async function sendWaitingBatches(batchQueue: BatchQueue): Promise<void> {
  for (;;) {
    const [waitingEntry] = await batchQueue.readOldest(1);

    if (!waitingEntry) {
      return;
    }

    const { batchNumber, sourceBatch } = waitingEntry.queuedItem;

    const { runId } = sourceBatch;

    const arrivedBatches = await storedArrivedBatches.get();

    const arrivedCount = arrivedBatches?.runId === runId ? arrivedBatches.batchCount : 0;

    const isInOrder = arrivedCount >= batchNumber - 1;

    try {
      // The server removes what a whole run didn't see. One with a gap isn't whole.
      await sendSourceBatch({ ...sourceBatch, reachedEnd: sourceBatch.reachedEnd && isInOrder });

      if (isInOrder) {
        await storedArrivedBatches.set({ runId, batchCount: Math.max(arrivedCount, batchNumber) });
      }

      await sourceReaders[sourceBatch.kind].noteUploaded(sourceBatch);
    } catch (sendError) {
      // Any other failure keeps the batch for the next alarm.
      if (!(sendError instanceof ApiError) || sendError.code !== 'VALIDATION_FAILED') {
        throw sendError;
      }

      // It would be refused forever. A later run reads its items again.
      console.warn('The server refused a part of what was read from a source.', sendError);
    }

    // Only now: a worker stopped before this sends it again, which has no effect.
    await batchQueue.remove([waitingEntry]);
  }
}
