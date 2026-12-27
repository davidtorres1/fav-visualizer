import type { OpResult, SourceKind } from '@fav/shared';
import type { PendingQuery, Row } from 'postgres';
import type { Db } from '../../db/client.ts';

export interface OpRow {
  id: number;
  type: 'create' | 'remove' | 'update';
  bookmarkId: string;
  payload: OpPayload;
}

/** Which fields there are depends on the op's type. */
export interface OpPayload {
  url?: string;
  title?: string;
  nodeId?: string;
  /** For a `remove`, where the node was. Not sent, but kept so that undo can put it back there. */
  parentNodeId?: string;
}

export interface RemoveOpRow {
  id: number;
  nodeId: string;
  isWaiting: boolean;
}

/** A title that copies of a bookmark should get: all, or only one. */
export interface TitleUpdate {
  bookmarkId: string;
  title: string;
  onlyPlacementId?: string;
}

/** A browser the app can write to. */
export interface TargetDevice {
  deviceId: string;
  sourceId: string;
}

export function opsRepo(db: Db) {
  /** One `remove` per matching placement `p`, unless it's waiting already. Returns the devices with new ones. */
  async function insertRemoveOpsWhere(
    placementCondition: PendingQuery<Row[]>,
    sourceKinds: SourceKind[],
  ): Promise<string[]> {
    const targetDevices = await db<{ deviceId: string }[]>`
      with new_ops as (
        insert into sync_ops (device_id, type, bookmark_id, payload)
        select d.id, 'remove', p.bookmark_id,
               jsonb_strip_nulls(jsonb_build_object('nodeId', p.external_id, 'parentNodeId', p.parent_external_id))
        from placements p
        join sources s on s.id = p.source_id
        join devices d on d.id = s.device_id
        where ${placementCondition}
          and s.kind = any(${sourceKinds}::text[])
          and d.revoked_at is null
          and not exists (
            select 1 from sync_ops waiting
            where waiting.device_id = d.id and waiting.type = 'remove' and waiting.status = 'pending'
              and waiting.payload ->> 'nodeId' = p.external_id
          )
        order by p.bookmark_id, p.id
        returning device_id
      )
      select distinct device_id from new_ops`;

    return targetDevices.map((targetDevice) => targetDevice.deviceId);
  }

  return {
    /** Removes every copy of the bookmarks. */
    async insertRemoveOps(bookmarkIds: string[], sourceKinds: SourceKind[]): Promise<string[]> {
      return insertRemoveOpsWhere(db`p.bookmark_id = any(${bookmarkIds}::uuid[])`, sourceKinds);
    },

    /** Removes these copies in one source. */
    async insertRemoveOpsForNodes(
      sourceId: string,
      nodeIds: string[],
      sourceKinds: SourceKind[],
    ): Promise<string[]> {
      return insertRemoveOpsWhere(
        db`p.source_id = ${sourceId} and p.external_id = any(${nodeIds}::text[])`,
        sourceKinds,
      );
    },

    /**
     * Which of the nodes the app removed or is about to remove. Not those whose
     * removal failed: they're still there.
     */
    async findRemoveOps(deviceId: string, nodeIds: string[]): Promise<RemoveOpRow[]> {
      return db<RemoveOpRow[]>`
        select id, payload ->> 'nodeId' as node_id, status = 'pending' as is_waiting
        from sync_ops
        where device_id = ${deviceId} and type = 'remove' and status <> 'failed'
          and payload ->> 'nodeId' = any(${nodeIds}::text[])`;
    },

    async findCreateOp(deviceId: string, opId: number): Promise<OpRow | null> {
      const [createOp] = await db<OpRow[]>`
        select id, type, bookmark_id, payload from sync_ops
        where id = ${opId} and device_id = ${deviceId} and type = 'create'`;

      return createOp ?? null;
    },

    /** The titles that waiting `update` ops will give a node, in order. */
    async listWaitingTitles(deviceId: string, nodeId: string): Promise<string[]> {
      const waitingOps = await db<{ title: string }[]>`
        select payload ->> 'title' as title from sync_ops
        where device_id = ${deviceId} and type = 'update' and status = 'pending' and payload ->> 'nodeId' = ${nodeId}
        order by id`;

      return waitingOps.map((waitingOp) => waitingOp.title);
    },

    /** Whether the app itself gave the node this title at some point. */
    async hasUpdateOp(deviceId: string, nodeId: string, title: string): Promise<boolean> {
      const matchingOps = await db`
        select 1 from sync_ops
        where device_id = ${deviceId} and type = 'update' and status <> 'failed'
          and payload ->> 'nodeId' = ${nodeId} and payload ->> 'title' = ${title}
        limit 1`;

      return matchingOps.length > 0;
    },

    /** For one node, unless it already has one. */
    async insertRemoveOp(deviceId: string, bookmarkId: string, nodeId: string) {
      await db`
        insert into sync_ops (device_id, type, bookmark_id, payload)
        select ${deviceId}, 'remove', ${bookmarkId}, ${db.json({ nodeId })}
        where not exists (
          select 1 from sync_ops
          where device_id = ${deviceId} and type = 'remove' and payload ->> 'nodeId' = ${nodeId}
            and status = 'pending'
        )`;
    },

    /** For one node. */
    async insertUpdateOp(deviceId: string, bookmarkId: string, nodeId: string, title: string) {
      await db`
        insert into sync_ops (device_id, type, bookmark_id, payload)
        values (${deviceId}, 'update', ${bookmarkId}, ${db.json({ nodeId, title })})`;
    },

    async insertCreateOp(deviceId: string, bookmarkId: string, payload: OpPayload, currentTime: Date) {
      await db`
        insert into sync_ops (device_id, type, bookmark_id, payload, created_at)
        values (${deviceId}, 'create', ${bookmarkId}, ${db.json({ ...payload })}, ${currentTime})`;
    },

    /**
     * Asks again for a copy that was skipped because of this placement, if the user
     * removed that before the app asked. A new op: the browser may be past the old
     * one. Returns whether there was one.
     */
    async repeatSkippedCreateOp(deviceId: string, placementId: string, removedAt: Date): Promise<boolean> {
      const { count } = await db`
        insert into sync_ops (device_id, type, bookmark_id, payload, created_at)
        select skipped.device_id, 'create', skipped.bookmark_id, skipped.payload, skipped.created_at
        from placements removed
        join bookmarks b on b.id = removed.bookmark_id and b.status = 'active'
        join sync_ops skipped on skipped.bookmark_id = b.id
        where removed.id = ${placementId}
          and skipped.device_id = ${deviceId} and skipped.type = 'create' and skipped.status = 'skipped'
          and skipped.created_at > ${removedAt}
          and not exists (
            select 1 from placements other
            where other.source_id = removed.source_id and other.bookmark_id = b.id and other.id <> removed.id
          )
          and not exists (
            select 1 from sync_ops waiting
            where waiting.device_id = ${deviceId} and waiting.bookmark_id = b.id
              and waiting.type = 'create' and waiting.status = 'pending'
          )
        order by skipped.id desc
        limit 1`;

      return count > 0;
    },

    /**
     * One `update` per placement in a source of these kinds, or only for the node
     * of `onlyPlacementId`. Not for those that have the title, or will once the
     * browser did what is waiting. All in one statement: a snapshot can bring thousands.
     */
    async insertUpdateOps(titleUpdates: TitleUpdate[], sourceKinds: SourceKind[]): Promise<string[]> {
      const targetDevices = await db<{ deviceId: string }[]>`
        with new_ops as (
          insert into sync_ops (device_id, type, bookmark_id, payload)
          select d.id, 'update', p.bookmark_id, jsonb_build_object('nodeId', p.external_id, 'title', wanted.title)
          from unnest(
            ${titleUpdates.map(({ bookmarkId }) => bookmarkId)}::uuid[],
            ${titleUpdates.map(({ title }) => title)}::text[],
            ${titleUpdates.map(({ onlyPlacementId }) => onlyPlacementId ?? null)}::uuid[]
          ) as wanted (bookmark_id, title, placement_id)
          join placements p on p.bookmark_id = wanted.bookmark_id
          join sources s on s.id = p.source_id
          join devices d on d.id = s.device_id
          where (wanted.placement_id is null or p.id = wanted.placement_id)
            and s.kind = any(${sourceKinds}::text[])
            and d.revoked_at is null
            and wanted.title is distinct from coalesce(
              (select waiting.payload ->> 'title' from sync_ops waiting
               where waiting.device_id = d.id and waiting.type = 'update' and waiting.status = 'pending'
                 and waiting.payload ->> 'nodeId' = p.external_id
               order by waiting.id desc
               limit 1),
              p.title
            )
            -- Those are going, so a new title would come too late.
            and not exists (
              select 1 from sync_ops removal
              where removal.device_id = d.id and removal.type = 'remove' and removal.status = 'pending'
                and removal.payload ->> 'nodeId' = p.external_id
            )
          order by p.id
          returning device_id
        )
        select distinct device_id from new_ops`;

      return targetDevices.map((targetDevice) => targetDevice.deviceId);
    },

    /** The devices with a `create` for the bookmark that they haven't done yet. */
    async listDevicesAwaitingCreate(bookmarkId: string): Promise<string[]> {
      const waitingOps = await db<{ deviceId: string }[]>`
        select distinct device_id from sync_ops
        where bookmark_id = ${bookmarkId} and type = 'create' and status = 'pending'`;

      return waitingOps.map((waitingOp) => waitingOp.deviceId);
    },

    /** The devices that have a copy of the bookmark, and won't be told to remove it. */
    async listDevicesKeepingCopy(bookmarkId: string): Promise<string[]> {
      const keptCopies = await db<{ deviceId: string }[]>`
        select distinct s.device_id
        from placements p
        join sources s on s.id = p.source_id
        where p.bookmark_id = ${bookmarkId}
          and s.device_id is not null
          and not exists (
            select 1 from sync_ops waiting
            where waiting.device_id = s.device_id and waiting.type = 'remove' and waiting.status = 'pending'
              and waiting.payload ->> 'nodeId' = p.external_id
          )`;

      return keptCopies.map((keptCopy) => keptCopy.deviceId);
    },

    /** Where the bookmark was in each browser when it was last removed from it. */
    async findRemovedFolders(bookmarkId: string): Promise<Map<string, string>> {
      const lastRemovals = await db<{ deviceId: string; parentNodeId: string }[]>`
        select distinct on (device_id) device_id, payload ->> 'parentNodeId' as parent_node_id
        from sync_ops
        where bookmark_id = ${bookmarkId} and type = 'remove' and payload ? 'parentNodeId'
        order by device_id, id desc`;

      return new Map(lastRemovals.map(({ deviceId, parentNodeId }) => [deviceId, parentNodeId]));
    },

    async listTargetDevices(sourceKinds: SourceKind[]): Promise<TargetDevice[]> {
      return db<TargetDevice[]>`
        select d.id as device_id, s.id as source_id
        from devices d
        join sources s on s.device_id = d.id
        where s.kind = any(${sourceKinds}::text[]) and d.revoked_at is null
        order by d.id`;
    },

    async listPendingOps(deviceId: string, afterId: number, maxOps: number): Promise<OpRow[]> {
      return db<OpRow[]>`
        select id, type, bookmark_id, payload
        from sync_ops
        where device_id = ${deviceId} and status = 'pending' and id > ${afterId}
        order by id
        limit ${maxOps}`;
    },

    /** Null when it isn't an op of this device, or was acked before. */
    async ackOp(deviceId: string, { opId, status, error }: OpResult, ackedAt: Date): Promise<OpRow | null> {
      const [ackedOp] = await db<OpRow[]>`
        update sync_ops
        set status = ${status}, error = ${error ?? null}, acked_at = ${ackedAt}
        where id = ${opId} and device_id = ${deviceId} and status = 'pending'
        returning id, type, bookmark_id, payload`;

      return ackedOp ?? null;
    },

    /**
     * For bookmarks the browser turns out to have: adding them would make a
     * second copy. Returns how many there were.
     */
    async skipCreateOps(deviceId: string, bookmarkIds: string[], currentTime: Date): Promise<number> {
      const { count } = await db`
        update sync_ops set status = 'skipped', acked_at = ${currentTime}
        where device_id = ${deviceId} and type = 'create' and status = 'pending'
          and bookmark_id = any(${bookmarkIds}::uuid[])`;

      return count;
    },

    /** The ones among `opIds` that belong to the device. */
    async listOwnOpIds(deviceId: string, opIds: number[]): Promise<number[]> {
      const ownOps = await db<{ id: number }[]>`
        select id from sync_ops where device_id = ${deviceId} and id = any(${opIds}::bigint[])`;

      return ownOps.map((ownOp) => ownOp.id);
    },

    /** Null when the bookmark is gone for good. */
    async findBookmark(bookmarkId: string): Promise<{ status: 'active' | 'trashed'; title: string } | null> {
      const [bookmark] = await db<{ status: 'active' | 'trashed'; title: string }[]>`
        select status, title from bookmarks where id = ${bookmarkId}`;

      return bookmark ?? null;
    },

    /**
     * The copy that a `create` op made. The browser's own event says more, so if
     * that was first, it stays. Without `parentNodeId`, it's in the app folder.
     */
    async insertCreatedPlacement(createdPlacement: {
      id: string;
      sourceId: string;
      bookmarkId: string;
      nodeId: string;
      parentNodeId: string | null;
      url: string;
      title: string;
      createdAt: Date;
    }) {
      const { id, sourceId, bookmarkId, nodeId, parentNodeId, url, title, createdAt } = createdPlacement;

      await db`
        with parent_folder as (
          select coalesce(${parentNodeId}::text, d.app_folder_node_id) as node_id
          from sources s join devices d on d.id = s.device_id
          where s.id = ${sourceId}
        )
        insert into placements
          (id, source_id, bookmark_id, external_id, parent_external_id, folder_path, url, title, date_added, created_at, updated_at)
        select ${id}, ${sourceId}, ${bookmarkId}, ${nodeId}, parent_folder.node_id,
               coalesce(
                 (select sibling.folder_path from placements sibling
                  where sibling.source_id = ${sourceId} and sibling.parent_external_id = parent_folder.node_id
                  limit 1),
                 '{}'
               ),
               ${url}, ${title}, ${createdAt}, ${createdAt}, ${createdAt}
        from parent_folder
        on conflict on constraint placements_source_external_uq do nothing`;
    },

    /** Returns the bookmark it was a copy of. */
    async deletePlacement(sourceId: string, nodeId: string): Promise<string | null> {
      const [deletedPlacement] = await db<{ bookmarkId: string }[]>`
        delete from placements where source_id = ${sourceId} and external_id = ${nodeId}
        returning bookmark_id`;

      return deletedPlacement?.bookmarkId ?? null;
    },

    /** Returns the placement, and the title its bookmark has. Null if there is no such copy. */
    async setPlacementTitle(sourceId: string, nodeId: string, title: string, currentTime: Date) {
      const [renamedPlacement] = await db<{ id: string; bookmarkId: string; bookmarkTitle: string }[]>`
        update placements p set title = ${title}, updated_at = ${currentTime}
        from bookmarks b
        where p.source_id = ${sourceId} and p.external_id = ${nodeId} and b.id = p.bookmark_id
        returning p.id, p.bookmark_id, b.title as bookmark_title`;

      return renamedPlacement ?? null;
    },
  };
}
