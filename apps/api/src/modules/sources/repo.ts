import type { ReadOnlySourceKind, SourceKind } from '@fav/shared';
import type { Db } from '../../db/client.ts';
import type { PlacementInput } from './source-definition.ts';

export interface SourceRow {
  id: string;
  kind: SourceKind;
  name: string;
  deviceId: string | null;
  accountHandle: string | null;
  placements: number;
  lastSyncedAt: Date | null;
  lastFullSyncAt: Date | null;
}

export interface SourceAccount {
  kind: ReadOnlySourceKind;
  accountId: string;
  accountHandle: string;
  name: string;
}

export interface KnownPlacement {
  id: string;
  externalId: string;
  /** Null for a tombstone: its bookmark was deleted for good. */
  bookmarkId: string | null;
  url: string;
  title: string;
  metadata: unknown;
  /** When it counts as saved. */
  createdAt: Date;
}

export interface NewSourcePlacement extends PlacementInput {
  id: string;
  bookmarkId: string;
  /** When it counts as saved. */
  savedAt: Date;
}

export function sourcesRepo(db: Db) {
  return {
    /** Oldest first. */
    async list(): Promise<SourceRow[]> {
      return db<SourceRow[]>`
        select s.id, s.kind, s.name, s.device_id, s.account_handle, s.last_synced_at, s.last_full_sync_at,
          (
            select count(*) from placements p
            join bookmarks b on b.id = p.bookmark_id
            where p.source_id = s.id and b.status = 'active'
          ) as placements
        from sources s
        order by s.created_at, s.id`;
    },

    async find(sourceId: string): Promise<{ deviceId: string | null } | null> {
      const [foundSource] = await db<{ deviceId: string | null }[]>`
        select device_id from sources where id = ${sourceId}`;

      return foundSource ?? null;
    },

    /** With its placements and tombstones. */
    async delete(sourceId: string) {
      await db`delete from sources where id = ${sourceId}`;
    },

    /** The source of this account, added if it's the first sync. Returns its id. */
    async upsertForAccount(
      newSourceId: string,
      { kind, accountId, accountHandle, name }: SourceAccount,
      currentTime: Date,
    ): Promise<string> {
      const [accountSource] = await db<{ id: string }[]>`
        insert into sources (id, kind, name, account_id, account_handle, last_synced_at, created_at)
        values (${newSourceId}, ${kind}, ${name}, ${accountId}, ${accountHandle}, ${currentTime}, ${currentTime})
        on conflict on constraint sources_account_uq do update
        set name = excluded.name,
            account_handle = excluded.account_handle,
            last_synced_at = excluded.last_synced_at
        returning id`;

      return accountSource!.id;
    },

    async setLastFullSync(sourceId: string, currentTime: Date) {
      await db`update sources set last_full_sync_at = ${currentTime} where id = ${sourceId}`;
    },

    async findPlacements(sourceId: string, externalIds: string[]): Promise<KnownPlacement[]> {
      return db<KnownPlacement[]>`
        select id, external_id, bookmark_id, url, title, metadata, created_at
        from placements
        where source_id = ${sourceId} and external_id = any(${externalIds}::text[])`;
    },

    async insertPlacements(sourceId: string, newPlacements: NewSourcePlacement[], currentTime: Date) {
      if (newPlacements.length === 0) {
        return;
      }

      const placementRows = newPlacements.map(({ id, bookmarkId, externalId, url, title, metadata, savedAt }) => ({
        id,
        bookmarkId,
        sourceId,
        externalId,
        url,
        title,
        metadata: db.json(metadata),
        createdAt: savedAt,
        updatedAt: currentTime,
      }));

      await db`
        insert into placements
          ${db(
            placementRows,
            'id',
            'bookmarkId',
            'sourceId',
            'externalId',
            'url',
            'title',
            'metadata',
            'createdAt',
            'updatedAt',
          )}`;
    },

    async updatePlacement(placementId: string, { url, title, metadata }: PlacementInput, currentTime: Date) {
      await db`
        update placements
        set url = ${url}, title = ${title}, metadata = ${db.json(metadata)},
            updated_at = ${currentTime}
        where id = ${placementId}`;
    },

    /** The earliest date of what a run saw so far, of those after `laterThan` if it's given. */
    async findEarliestSeen(sourceId: string, runId: string, laterThan: Date | null): Promise<Date | null> {
      const [seenDates] = await db<{ earliestDate: Date | null }[]>`
        select min(created_at) as earliest_date
        from placements
        where source_id = ${sourceId} and last_seen_run_id = ${runId}
          ${laterThan === null ? db`` : db`and created_at > ${laterThan}`}`;

      return seenDates!.earliestDate;
    },

    /** Marks what a run saw, for `deleteUnseen`. */
    async markSeen(sourceId: string, externalIds: string[], runId: string) {
      await db`
        update placements set last_seen_run_id = ${runId}
        where source_id = ${sourceId} and external_id = any(${externalIds}::text[])`;
    },

    /** Forgets what a complete run didn't see, tombstones too. Returns the bookmarks that lost a copy. */
    async deleteUnseen(sourceId: string, runId: string): Promise<string[]> {
      const deletedPlacements = await db<{ bookmarkId: string | null }[]>`
        delete from placements
        where source_id = ${sourceId} and last_seen_run_id is distinct from ${runId}
        returning bookmark_id`;

      return deletedPlacements.flatMap(({ bookmarkId }) => (bookmarkId === null ? [] : [bookmarkId]));
    },
  };
}
