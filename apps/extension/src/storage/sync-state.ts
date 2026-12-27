import { DateTime } from '@fav/shared';
import { Type } from 'typebox';
import { createStoredValue } from './stored-value.ts';

/** Whether the server still needs a full snapshot. Stored, so a stopped worker doesn't forget it. */
export const storedSnapshotRequest = createStoredValue('snapshotRequested', Type.Boolean(), false);

/** What the popup shows about the sync. */
export const storedSyncStatus = createStoredValue(
  'syncStatus',
  Type.Object({ lastSyncedAt: Type.Optional(DateTime), lastError: Type.Optional(Type.String()) }),
  {},
);
