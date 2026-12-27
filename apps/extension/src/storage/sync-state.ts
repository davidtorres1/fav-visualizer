import { DateTime } from '@fav/shared';
import { Type } from 'typebox';
import { createStoredValue } from './stored-value.ts';

/** What the popup shows about the sync. */
export const storedSyncStatus = createStoredValue(
  'syncStatus',
  Type.Object({ lastSyncedAt: Type.Optional(DateTime), lastError: Type.Optional(Type.String()) }),
  {},
);

/** Shows a problem in the popup, and keeps when it last worked. */
export async function storeSyncError(errorMessage: string): Promise<void> {
  const { lastSyncedAt } = await storedSyncStatus.get();

  await storedSyncStatus.set({ ...(lastSyncedAt === undefined ? {} : { lastSyncedAt }), lastError: errorMessage });
}
