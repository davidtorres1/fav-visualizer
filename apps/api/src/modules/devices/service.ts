import type { Device, PairingCodeResponse, PairRequest, PairResponse } from '@fav/shared';
import type { DbPool } from '../../db/client.ts';
import { AppError } from '../../lib/app-error.ts';
import type { Clock } from '../../lib/clock.ts';
import { newId } from '../../lib/ids.ts';
import { hashSecret, newSecret } from '../../lib/secrets.ts';
import { newPairingCode, normalizePairingCode } from './pairing-code.ts';
import { devicesRepo, type DeviceRow } from './repo.ts';

const PAIRING_CODE_LIFETIME_MS = 10 * 60 * 1000;
const LAST_SEEN_INTERVAL_MS = 60 * 1000;

export type DevicesService = ReturnType<typeof createDevicesService>;

/** Pairing, device tokens and device management (TD §3 "devices"). */
export function createDevicesService({ db, clock }: { db: DbPool; clock: Clock }) {
  const devices = devicesRepo(db);

  return {
    async createPairingCode(): Promise<PairingCodeResponse> {
      const currentTime = clock.now();

      await devices.deleteExpiredPairingCodes(currentTime);

      const pairingCode = newPairingCode();

      const expiresAt = new Date(currentTime.getTime() + PAIRING_CODE_LIFETIME_MS);

      await devices.insertPairingCode(hashSecret(pairingCode), expiresAt);

      return { code: pairingCode, expiresAt: expiresAt.toISOString() };
    },

    /** Exchanges a pairing code for a token, creating the device and its browser source. */
    async pair({ code, name, browser, extensionVersion }: PairRequest): Promise<PairResponse> {
      const deviceId = newId();

      const deviceToken = newSecret();

      const createdAt = clock.now();

      // One transaction, so a failure doesn't use up the code.
      await db.begin(async (transaction) => {
        const pairingDevices = devicesRepo(transaction);

        if (!(await pairingDevices.redeemPairingCode(hashSecret(normalizePairingCode(code)), createdAt))) {
          throw new AppError(
            'PAIRING_CODE_INVALID',
            400,
            'This pairing code is wrong, expired or already used. Get a new one from the web app.',
          );
        }

        await pairingDevices.insertDevice({
          id: deviceId,
          name,
          browser,
          tokenHash: hashSecret(deviceToken),
          extensionVersion,
          createdAt,
        });

        await pairingDevices.insertBrowserSource(newId(), deviceId, name, createdAt);
      });

      return { deviceId, token: deviceToken };
    },

    async list(): Promise<Device[]> {
      return (await devices.list()).map(toDevice);
    },

    async rename(deviceId: string, name: string): Promise<Device> {
      const renamedDevice = await db.begin((transaction) => devicesRepo(transaction).rename(deviceId, name));

      if (!renamedDevice) {
        throw deviceNotFound();
      }

      return toDevice(renamedDevice);
    },

    async revoke(deviceId: string) {
      if (!(await devices.revoke(deviceId, clock.now()))) {
        throw deviceNotFound();
      }
    },

    /** The device a bearer token belongs to. Also records that it was seen. */
    async requireDevice(deviceToken: string | undefined): Promise<string> {
      const tokenDevice = deviceToken ? await devices.findByTokenHash(hashSecret(deviceToken)) : null;

      if (!tokenDevice) {
        throw new AppError('UNAUTHENTICATED', 401, 'This browser is not paired.');
      }

      if (tokenDevice.revokedAt) {
        throw new AppError('DEVICE_REVOKED', 401, 'This browser was disconnected. Pair it again to keep syncing.');
      }

      const currentTime = clock.now();

      const seenRecently =
        tokenDevice.lastSeenAt !== null &&
        currentTime.getTime() - tokenDevice.lastSeenAt.getTime() < LAST_SEEN_INTERVAL_MS;

      if (!seenRecently) {
        await devices.setLastSeen(tokenDevice.id, currentTime);
      }

      return tokenDevice.id;
    },
  };
}

function deviceNotFound() {
  return new AppError('NOT_FOUND', 404, 'This browser doesn’t exist.');
}

function toDevice({ id, name, browser, lastSeenAt, createdAt, revokedAt }: DeviceRow): Device {
  return {
    id,
    name,
    browser,
    // Real counts come with the op queue (task 4.7).
    pendingOps: 0,
    createdAt: createdAt.toISOString(),
    ...(lastSeenAt && { lastSeenAt: lastSeenAt.toISOString() }),
    ...(revokedAt && { revokedAt: revokedAt.toISOString() }),
  };
}
