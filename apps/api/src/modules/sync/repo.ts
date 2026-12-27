import type { Db } from '../../db/client.ts';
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

export interface PlacementRow {
  id: string;
  bookmarkId: string;
  parentNodeId: string;
  url: string;
  title: string;
  folderPath: string[];
  dateAdded: Date;
  bookmarkStatus: BookmarkStateRow['status'];
  titleUpdatedAt: Date | null;
}

export function syncRepo(db: Db) {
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

    async setLastSynced(sourceId: string, currentTime: Date) {
      await db`update sources set last_synced_at = ${currentTime} where id = ${sourceId}`;
    },

    async findPlacement(sourceId: string, nodeId: string): Promise<PlacementRow | null> {
      const [placement] = await db<PlacementRow[]>`
        select p.id, p.bookmark_id, p.parent_external_id as parent_node_id, p.url, p.title, p.folder_path, p.date_added,
               b.status as bookmark_status, b.title_updated_at
        from placements p
        join bookmarks b on b.id = p.bookmark_id
        where p.source_id = ${sourceId} and p.external_id = ${nodeId}`;

      return placement ?? null;
    },

    async upsertPlacement(
      placementId: string,
      sourceId: string,
      bookmarkId: string,
      browserCopy: BrowserCopy,
      currentTime: Date,
    ) {
      await db`
        insert into placements
          (id, source_id, external_id, bookmark_id, parent_external_id, url, title, folder_path, date_added,
           created_at, updated_at)
        values
          (${placementId}, ${sourceId}, ${browserCopy.nodeId}, ${bookmarkId}, ${browserCopy.parentNodeId},
           ${browserCopy.url}, ${browserCopy.title}, ${browserCopy.folderPath}, ${browserCopy.dateAdded},
           ${currentTime}, ${currentTime})
        on conflict on constraint placements_source_external_uq do update
        set bookmark_id = excluded.bookmark_id,
            parent_external_id = excluded.parent_external_id,
            url = excluded.url,
            title = excluded.title,
            folder_path = excluded.folder_path,
            date_added = excluded.date_added,
            updated_at = excluded.updated_at`;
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

    async deletePlacement(placementId: string) {
      await db`delete from placements where id = ${placementId}`;
    },

    async countPlacements(bookmarkId: string): Promise<number> {
      const [placementCount] = await db<{ count: number }[]>`
        select count(*) from placements where bookmark_id = ${bookmarkId}`;

      return placementCount!.count;
    },
  };
}
