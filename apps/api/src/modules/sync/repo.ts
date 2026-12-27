import type { Db } from '../../db/client.ts';
import { chunkList } from '../../lib/chunk-list.ts';
import type { BookmarkStateRow } from '../bookmarks/repo.ts';

/** One browser's copy of a bookmark, as the browser reports it. */
export interface BrowserCopy {
  nodeId: string;
  parentNodeId: string;
  url: string;
  title: string;
  folderPath: string[];
  dateAdded: Date;
}

export interface PlacementRow extends BrowserCopy {
  id: string;
  bookmarkId: string;
  normalizedUrl: string;
  bookmarkStatus: BookmarkStateRow['status'];
  bookmarkTitle: string;
  titleUpdatedAt: Date | null;
}

export interface StagedCopy extends BrowserCopy {
  part: number;
}

export interface NewPlacement extends BrowserCopy {
  id: string;
  bookmarkId: string;
}

// 11 parameters a row, well under the limit of 65,535 for one statement.
const ROWS_PER_INSERT = 2_000;

export function syncRepo(db: Db) {
  const selectPlacements = db`
    select p.id, p.bookmark_id, p.external_id as node_id, p.parent_external_id as parent_node_id, p.url, p.title,
           p.folder_path, p.date_added, b.normalized_url, b.status as bookmark_status,
           b.title as bookmark_title, b.title_updated_at
    from placements p
    join bookmarks b on b.id = p.bookmark_id`;

  return {
    /** Records the event ids and returns the ones not seen before. */
    async recordNewEvents(deviceId: string, eventIds: string[], receivedAt: Date): Promise<Set<string>> {
      const recordedEvents = await db<{ eventId: string }[]>`
        insert into sync_events (device_id, event_id, received_at)
        select ${deviceId}, event_id, ${receivedAt} from unnest(${eventIds}::uuid[]) as event_id
        on conflict do nothing
        returning event_id`;

      return new Set(recordedEvents.map((recordedEvent) => recordedEvent.eventId));
    },

    /** Null when the device is disconnected. */
    async findBrowserSourceId(deviceId: string): Promise<string | null> {
      const [browserSource] = await db<{ id: string }[]>`
        select s.id from sources s join devices d on d.id = s.device_id
        where d.id = ${deviceId} and d.revoked_at is null`;

      return browserSource?.id ?? null;
    },

    /** Until the transaction ends, the device can't be revoked. False if it is already. */
    async holdDevice(deviceId: string): Promise<boolean> {
      const heldDevices = await db`
        select 1 from devices where id = ${deviceId} and revoked_at is null for share`;

      return heldDevices.length > 0;
    },

    async setLastSynced(sourceId: string, currentTime: Date) {
      await db`update sources set last_synced_at = ${currentTime} where id = ${sourceId}`;
    },

    async findPlacement(sourceId: string, nodeId: string): Promise<PlacementRow | null> {
      const [placement] = await db<PlacementRow[]>`
        ${selectPlacements} where p.source_id = ${sourceId} and p.external_id = ${nodeId}`;

      return placement ?? null;
    },

    async findPlacements(sourceId: string): Promise<PlacementRow[]> {
      return db<PlacementRow[]>`${selectPlacements} where p.source_id = ${sourceId}`;
    },

    async upsertPlacements(sourceId: string, newPlacements: NewPlacement[], currentTime: Date) {
      const placementRows = newPlacements.map((newPlacement) => ({
        id: newPlacement.id,
        sourceId,
        externalId: newPlacement.nodeId,
        bookmarkId: newPlacement.bookmarkId,
        parentExternalId: newPlacement.parentNodeId,
        url: newPlacement.url,
        title: newPlacement.title,
        folderPath: newPlacement.folderPath,
        dateAdded: newPlacement.dateAdded,
        createdAt: currentTime,
        updatedAt: currentTime,
      }));

      for (const rowChunk of chunkList(placementRows, ROWS_PER_INSERT)) {
        await db`
          insert into placements
            ${db(
              rowChunk,
              'id',
              'sourceId',
              'externalId',
              'bookmarkId',
              'parentExternalId',
              'url',
              'title',
              'folderPath',
              'dateAdded',
              'createdAt',
              'updatedAt',
            )}
          on conflict on constraint placements_source_external_uq do update
          set bookmark_id = excluded.bookmark_id,
              parent_external_id = excluded.parent_external_id,
              url = excluded.url,
              title = excluded.title,
              folder_path = excluded.folder_path,
              date_added = excluded.date_added,
              updated_at = excluded.updated_at`;
      }
    },

    async updatePlacementText(placementId: string, url: string, title: string, currentTime: Date) {
      await db`
        update placements set url = ${url}, title = ${title}, updated_at = ${currentTime} where id = ${placementId}`;
    },

    async movePlacement(placementId: string, parentNodeId: string, folderPath: string[], currentTime: Date) {
      await db`
        update placements
        set parent_external_id = ${parentNodeId}, folder_path = ${folderPath}, updated_at = ${currentTime}
        where id = ${placementId}`;
    },

    async deletePlacements(placementIds: string[]) {
      await db`delete from placements where id = any(${placementIds}::uuid[])`;
    },

    /**
     * Copies per bookmark, over all sources. Bookmarks without any are left out.
     * Counts those the app is still adding to a browser: right after undoing a
     * delete, the old copy goes first and the new one comes later.
     */
    async countPlacements(bookmarkIds: string[]): Promise<Map<string, number>> {
      const placementCounts = await db<{ bookmarkId: string; count: number }[]>`
        select bookmark_id, count(*) from (
          select bookmark_id from placements
          where bookmark_id = any(${bookmarkIds}::uuid[])
          union all
          select bookmark_id from sync_ops
          where bookmark_id = any(${bookmarkIds}::uuid[]) and type = 'create' and status = 'pending'
        ) as copies
        group by bookmark_id`;

      return new Map(placementCounts.map(({ bookmarkId, count }) => [bookmarkId, count]));
    },

    async setAppFolder(deviceId: string, appFolderNodeId: string) {
      await db`update devices set app_folder_node_id = ${appFolderNodeId} where id = ${deviceId}`;
    },

    /** Stores a snapshot part, replacing what an earlier try stored for it. */
    async stageCopies(
      deviceId: string,
      snapshotId: string,
      part: number,
      browserCopies: BrowserCopy[],
      receivedAt: Date,
    ) {
      await db`
        delete from sync_snapshot_nodes
        where device_id = ${deviceId} and snapshot_id = ${snapshotId} and part = ${part}`;

      if (browserCopies.length === 0) {
        return;
      }

      const stagingRows = browserCopies.map((browserCopy) => ({
        ...browserCopy,
        deviceId,
        snapshotId,
        part,
        receivedAt,
      }));

      await db`
        insert into sync_snapshot_nodes
          ${db(
            stagingRows,
            'deviceId',
            'snapshotId',
            'part',
            'nodeId',
            'parentNodeId',
            'url',
            'title',
            'folderPath',
            'dateAdded',
            'receivedAt',
          )}
        on conflict on constraint sync_snapshot_nodes_pk do nothing`;
    },

    /** Oldest first, so that of several copies of a URL the first saved one names the bookmark. */
    async findStagedCopies(deviceId: string, snapshotId: string): Promise<StagedCopy[]> {
      return db<StagedCopy[]>`
        select part, node_id, parent_node_id, url, title, folder_path, date_added
        from sync_snapshot_nodes
        where device_id = ${deviceId} and snapshot_id = ${snapshotId}
        order by date_added, node_id`;
    },

    async deleteStagedCopies(deviceId: string, snapshotId: string) {
      await db`delete from sync_snapshot_nodes where device_id = ${deviceId} and snapshot_id = ${snapshotId}`;
    },

    async deleteOtherSnapshots(deviceId: string, snapshotId: string) {
      await db`delete from sync_snapshot_nodes where device_id = ${deviceId} and snapshot_id <> ${snapshotId}`;
    },
  };
}
