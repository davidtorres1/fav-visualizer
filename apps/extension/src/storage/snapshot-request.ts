import { Uuid } from '@fav/shared';
import { Type } from 'typebox';
import { createStoredValue } from './stored-value.ts';

const OptionalUuid = Type.Union([Type.Null(), Uuid]);

// Two values that are only ever set, each by one side. With a single flag, one
// asked for while the previous snapshot is being built would be cleared with it.
const storedLastRequest = createStoredValue('snapshotRequest', OptionalUuid, null);

const storedAnsweredRequest = createStoredValue('snapshotRequestAnswered', OptionalUuid, null);

/** Asks for a full snapshot. Stored, so a stopped worker doesn't forget it. */
export async function requestSnapshot(): Promise<void> {
  await storedLastRequest.set(crypto.randomUUID());
}

/** The request that no snapshot answers yet. Read it before looking at the bookmarks. */
export async function readOpenSnapshotRequest(): Promise<string | null> {
  const [lastRequest, answeredRequest] = await Promise.all([storedLastRequest.get(), storedAnsweredRequest.get()]);

  return lastRequest === answeredRequest ? null : lastRequest;
}

/** Call it once the snapshot can't be lost anymore. */
export async function answerSnapshotRequest(requestId: string): Promise<void> {
  await storedAnsweredRequest.set(requestId);
}

export async function forgetSnapshotRequests(): Promise<void> {
  await Promise.all([storedLastRequest.clear(), storedAnsweredRequest.clear()]);
}
