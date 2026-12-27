import { Op, OpId, OpResult } from '@fav/shared';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import { ackOps, fetchOps } from '../api/client.ts';
import { storedOpCursor } from '../storage/op-cursor.ts';
import { storedPairing } from '../storage/pairing.ts';
import { createStoredValue } from '../storage/stored-value.ts';
import type { EchoGuard } from './echo-guard.ts';
import { applyOp, failedResult, storedStartedCreate } from './op-applier.ts';

/**
 * What was done but not acknowledged yet. Doing an op twice could add a bookmark
 * again, or undo a newer edit, so this is stored after each one.
 */
const storedOpResults = createStoredValue('opResults', Type.Array(OpResult), []);

export interface PullDeps {
  echoGuard: EchoGuard;
  /** Sends the changes that the server doesn't know of yet. */
  sendEvents: () => Promise<void>;
}

/** Does everything the app asks for, in order. Returns whether there was anything. */
export async function pullOps({ echoGuard, sendEvents }: PullDeps): Promise<boolean> {
  // From a worker that was stopped, or that couldn't reach the server.
  let hasDoneAnything = await sendResults(sendEvents);

  for (;;) {
    const cursor = await storedOpCursor.get();

    const { ops, hasMore } = await fetchOps(cursor);

    for (const receivedOp of ops) {
      const opId = readOpId(receivedOp);

      if (opId === null) {
        console.warn('The server sent something that isn’t an op.');

        continue;
      }

      // Disconnected meanwhile: nothing here is the app's business anymore.
      if ((await storedPairing.get()).status !== 'paired') {
        return hasDoneAnything;
      }

      const opResult = Value.Check(Op, receivedOp)
        ? await applyOp(receivedOp, echoGuard)
        : failedResult(opId, 'The extension doesn’t understand this change.');

      await storedOpResults.set([...(await storedOpResults.get()), opResult]);

      await storedStartedCreate.clear();
    }

    hasDoneAnything = (await sendResults(sendEvents)) || hasDoneAnything;

    // The second check: a page without a single usable op would come again forever.
    if (!hasMore || (await storedOpCursor.get()) === cursor) {
      return hasDoneAnything;
    }
  }
}

export async function forgetOps(): Promise<void> {
  await Promise.all([storedOpCursor.clear(), storedOpResults.clear(), storedStartedCreate.clear()]);
}

/** Acknowledges what was done, and only then moves the cursor. Returns whether there was anything. */
async function sendResults(sendEvents: PullDeps['sendEvents']): Promise<boolean> {
  const opResults = await storedOpResults.get();

  if (opResults.length === 0) {
    return false;
  }

  // What the user did before an op must not arrive after it: the server would take
  // that for the newest, while the browser shows what the op did.
  await sendEvents();

  await ackOps(opResults);

  await storedOpCursor.set(Math.max(...opResults.map((opResult) => opResult.opId)));

  await storedOpResults.clear();

  return true;
}

function readOpId(receivedOp: unknown): number | null {
  const opId = typeof receivedOp === 'object' && receivedOp !== null && 'id' in receivedOp ? receivedOp.id : null;

  return Value.Check(OpId, opId) ? opId : null;
}
