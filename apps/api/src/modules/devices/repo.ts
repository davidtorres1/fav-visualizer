import type { Browser } from '@fav/shared';
import type { Db } from '../../db/client.ts';

export interface DeviceRow {
  id: string;
  name: string;
  browser: Browser;
  lastSeenAt: Date | null;
  createdAt: Date;
  revokedAt: Date | null;
  pendingOps: number;
  failedOps: number;
}

export interface NewDevice {
  id: string;
  name: string;
  browser: Browser;
  tokenHash: Buffer;
  extensionVersion: string;
  createdAt: Date;
}

export type DeviceTokenRow = Pick<DeviceRow, 'id' | 'lastSeenAt' | 'revokedAt'>;

export function devicesRepo(db: Db) {
  const deviceColumns = db`
    id, name, browser, last_seen_at, created_at, revoked_at,
    (select count(*) from sync_ops o where o.device_id = devices.id and o.status = 'pending') as pending_ops,
    (select count(*) from sync_ops o where o.device_id = devices.id and o.status = 'failed') as failed_ops`;

  return {
    async insertPairingCode(codeHash: Buffer, expiresAt: Date) {
      await db`insert into pairing_codes (code_hash, expires_at) values (${codeHash}, ${expiresAt})`;
    },

    async deleteExpiredPairingCodes(currentTime: Date) {
      await db`delete from pairing_codes where expires_at <= ${currentTime}`;
    },

    /** Marks the code used. False if it's unknown, expired or already used; only one caller can win. */
    async redeemPairingCode(codeHash: Buffer, currentTime: Date): Promise<boolean> {
      const redeemedCodes = await db`
        update pairing_codes set used_at = ${currentTime}
        where code_hash = ${codeHash} and used_at is null and expires_at > ${currentTime}
        returning code_hash`;

      return redeemedCodes.length > 0;
    },

    async insertDevice(newDevice: NewDevice) {
      await db`
        insert into devices
          ${db(newDevice, 'id', 'name', 'browser', 'tokenHash', 'extensionVersion', 'createdAt')}`;
    },

    async insertBrowserSource(sourceId: string, deviceId: string, name: string, createdAt: Date) {
      await db`
        insert into sources (id, kind, name, device_id, created_at)
        values (${sourceId}, 'browser', ${name}, ${deviceId}, ${createdAt})`;
    },

    async list(): Promise<DeviceRow[]> {
      return db<DeviceRow[]>`select ${deviceColumns} from devices order by created_at, id`;
    },

    async rename(deviceId: string, name: string): Promise<DeviceRow | null> {
      const [renamedDevice] = await db<DeviceRow[]>`
        update devices set name = ${name} where id = ${deviceId} returning ${deviceColumns}`;

      await db`update sources set name = ${name} where device_id = ${deviceId}`;

      return renamedDevice ?? null;
    },

    /** The ones among `deviceIds` that aren't revoked. */
    async listConnected(deviceIds: string[]): Promise<string[]> {
      const connectedDevices = await db<{ id: string }[]>`
        select id from devices where id = any(${deviceIds}::uuid[]) and revoked_at is null`;

      return connectedDevices.map((connectedDevice) => connectedDevice.id);
    },

    /** Keeps the first revoke time. False if there's no such device. */
    async revoke(deviceId: string, currentTime: Date): Promise<boolean> {
      const revokedDevices = await db`
        update devices set revoked_at = coalesce(revoked_at, ${currentTime}) where id = ${deviceId} returning id`;

      return revokedDevices.length > 0;
    },

    /** What a disconnected browser leaves: its copies, ops, and what it was sending. Its bookmarks stay. */
    async deleteSyncState(deviceId: string) {
      await db`delete from sources where device_id = ${deviceId}`;

      await db`delete from sync_ops where device_id = ${deviceId}`;

      await db`delete from sync_snapshot_nodes where device_id = ${deviceId}`;
    },

    async findByTokenHash(tokenHash: Buffer): Promise<DeviceTokenRow | null> {
      const [tokenDevice] = await db<DeviceTokenRow[]>`
        select id, last_seen_at, revoked_at from devices where token_hash = ${tokenHash}`;

      return tokenDevice ?? null;
    },

    async setLastSeen(deviceId: string, currentTime: Date) {
      await db`update devices set last_seen_at = ${currentTime} where id = ${deviceId}`;
    },
  };
}
