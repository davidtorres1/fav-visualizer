import type { OpResult, SourceKind } from '@fav/shared';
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

/** A browser the app can write to. */
export interface TargetDevice {
  deviceId: string;
  sourceId: string;
}

export function opsRepo(db: Db) {
  return {
    /** One `remove` per placement in a source of these kinds. */
    async insertRemoveOps(bookmarkIds: string[], sourceKinds: SourceKind[]) {
      await db`
        insert into sync_ops (device_id, type, bookmark_id, payload)
        select d.id, 'remove', p.bookmark_id,
               jsonb_strip_nulls(jsonb_build_object('nodeId', p.external_id, 'parentNodeId', p.parent_external_id))
        from placements p
        join sources s on s.id = p.source_id
        join devices d on d.id = s.device_id
        where p.bookmark_id = any(${bookmarkIds}::uuid[])
          and s.kind = any(${sourceKinds}::text[])
          and d.revoked_at is null
        order by p.bookmark_id, p.id`;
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

    async insertCreateOp(deviceId: string, bookmarkId: string, payload: OpPayload) {
      await db`
        insert into sync_ops (device_id, type, bookmark_id, payload)
        values (${deviceId}, 'create', ${bookmarkId}, ${db.json({ ...payload })})`;
    },

    /** One `update` per placement in a source of these kinds. */
    async insertUpdateOps(bookmarkId: string, title: string, sourceKinds: SourceKind[]) {
      await db`
        insert into sync_ops (device_id, type, bookmark_id, payload)
        select d.id, 'update', p.bookmark_id, jsonb_build_object('nodeId', p.external_id, 'title', ${title}::text)
        from placements p
        join sources s on s.id = p.source_id
        join devices d on d.id = s.device_id
        where p.bookmark_id = ${bookmarkId}
          and s.kind = any(${sourceKinds}::text[])
          and d.revoked_at is null
        order by p.id`;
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

    /** The ones among `opIds` that belong to the device. */
    async listOwnOpIds(deviceId: string, opIds: number[]): Promise<number[]> {
      const ownOps = await db<{ id: number }[]>`
        select id from sync_ops where device_id = ${deviceId} and id = any(${opIds}::bigint[])`;

      return ownOps.map((ownOp) => ownOp.id);
    },

    /** Null when the bookmark is gone for good. */
    async findBookmarkStatus(bookmarkId: string): Promise<'active' | 'trashed' | null> {
      const [bookmark] = await db<{ status: 'active' | 'trashed' }[]>`
        select status from bookmarks where id = ${bookmarkId}`;

      return bookmark?.status ?? null;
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

    async deletePlacement(sourceId: string, nodeId: string) {
      await db`delete from placements where source_id = ${sourceId} and external_id = ${nodeId}`;
    },

    async setPlacementTitle(sourceId: string, nodeId: string, title: string, currentTime: Date) {
      await db`
        update placements set title = ${title}, updated_at = ${currentTime}
        where source_id = ${sourceId} and external_id = ${nodeId}`;
    },
  };
}
