import { SourceSyncBatch } from '@fav/shared';
import { Type } from 'typebox';
import { createStoredQueue } from '../storage/stored-queue.ts';

export type BatchQueue = ReturnType<typeof createBatchQueue>;

/** What was read from sources and waits to be sent. Create it once per worker. */
export function createBatchQueue() {
  return createStoredQueue(
    'source-batch:',
    Type.Object({
      /** Its place in its run, from 1. */
      batchNumber: Type.Integer({ minimum: 1 }),
      sourceBatch: SourceSyncBatch,
    }),
  );
}
