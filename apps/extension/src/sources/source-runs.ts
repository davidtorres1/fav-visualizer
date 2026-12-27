import type { ReadOnlySourceKind } from '@fav/shared';
import { Type, type Static } from 'typebox';
import { createStoredValue } from '../storage/stored-value.ts';
import type { BatchQueue } from './batch-queue.ts';
import type { RunMode, RunResult } from './reader.ts';
import { sourceReaders } from './registry.ts';

const SourceRun = Type.Union([
  Type.Object({ state: Type.Literal('running'), itemCount: Type.Integer({ minimum: 0 }) }),
  Type.Object({
    state: Type.Literal('ended'),
    isComplete: Type.Boolean(),
    itemCount: Type.Integer({ minimum: 0 }),
    /** Why it isn't complete. */
    problem: Type.Optional(Type.String()),
  }),
]);
export type SourceRun = Static<typeof SourceRun>;

/** The last run, for the popup, which can close and open again meanwhile. */
export const storedSourceRun = createStoredValue('sourceRun', Type.Union([Type.Null(), SourceRun]), null);

export interface SourceRunsDeps {
  batchQueue: BatchQueue;
  /** Called when there's something to send. */
  onStored: () => void;
}

export type SourceRuns = ReturnType<typeof createSourceRuns>;

/** Reads sources when the user asks for it, one at a time. Create it once per worker. */
export function createSourceRuns({ batchQueue, onStored }: SourceRunsDeps) {
  let currentRun: { kind: ReadOnlySourceKind; abortController: AbortController; whenEnded: Promise<void> } | null = null;

  const whenRecovered = endInterruptedRun().catch((storageError: unknown) => {
    console.warn('An interrupted run could not be marked as ended.', storageError);
  });

  /** Never rejects. */
  async function run(kind: ReadOnlySourceKind, mode: RunMode, signal: AbortSignal): Promise<void> {
    let batchNumber = 0;

    let itemCount = 0;

    let runResult: RunResult;

    try {
      runResult = await sourceReaders[kind].run({
        mode,
        signal,

        async send(sourceBatch) {
          batchNumber++;

          await batchQueue.append([{ batchNumber, sourceBatch }]);

          onStored();
        },

        async onProgress(newItemCount) {
          itemCount = newItemCount;

          await storedSourceRun.set({ state: 'running', itemCount });
        },
      });
    } catch (runError) {
      console.warn('Reading a source failed.', runError);

      const reason = runError instanceof Error ? runError.message : String(runError);

      runResult = { complete: false, items: itemCount, reason };
    }

    const { complete, items, reason } = runResult;

    await storedSourceRun
      .set({
        state: 'ended',
        isComplete: complete,
        itemCount: items,
        ...(reason === undefined ? {} : { problem: reason }),
      })
      .catch((storageError: unknown) => {
        console.warn('The end of a run could not be stored for the popup.', storageError);
      });
  }

  return {
    /** Resolves once it has started. Its progress is in `storedSourceRun`. */
    async start(kind: ReadOnlySourceKind, mode: RunMode): Promise<void> {
      await whenRecovered;

      if (currentRun) {
        throw new Error('A sync is already running. Wait until it’s done.');
      }

      const abortController = new AbortController();

      const newRun = { kind, abortController, whenEnded: Promise.resolve() };

      currentRun = newRun;

      try {
        await storedSourceRun.set({ state: 'running', itemCount: 0 });
      } catch (storageError) {
        currentRun = null;

        throw storageError;
      }

      newRun.whenEnded = run(kind, mode, abortController.signal).finally(() => {
        currentRun = null;
      });
    },

    /** Resolves once it reads nothing anymore. */
    async stop(): Promise<void> {
      currentRun?.abortController.abort();

      await currentRun?.whenEnded;
    },

    /** For when the user takes back what a source needs. */
    async stopIfForbidden(removedOrigins: string[]): Promise<void> {
      if (currentRun && sourceReaders[currentRun.kind].hostPermissions.some((origin) => removedOrigins.includes(origin))) {
        await this.stop();
      }
    },
  };
}

/** Chrome stopped the worker in the middle of a run: a new worker can't go on with it. */
async function endInterruptedRun(): Promise<void> {
  const lastRun = await storedSourceRun.get();

  if (lastRun?.state !== 'running') {
    return;
  }

  await Promise.all(Object.values(sourceReaders).map((sourceReader) => sourceReader.cleanUp()));

  await storedSourceRun.set({
    state: 'ended',
    isComplete: false,
    itemCount: lastRun.itemCount,
    problem: 'The browser stopped it. Try again.',
  });
}
