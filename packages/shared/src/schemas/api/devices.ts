import { Type, type Static } from 'typebox';
import { DateTime, Uuid } from '../common.ts';

export const BROWSERS = ['chrome', 'brave', 'edge', 'vivaldi', 'other'] as const;

export const Browser = Type.Enum([...BROWSERS]);
export type Browser = Static<typeof Browser>;

/** What the user calls a paired browser: not blank, and without control characters. */
export const DeviceName = Type.String({
  minLength: 1,
  maxLength: 100,
  pattern: '^[^\\u0000-\\u001f]*[^\\u0000-\\u001f\\s][^\\u0000-\\u001f]*$',
});
export type DeviceName = Static<typeof DeviceName>;

export const Device = Type.Object(
  {
    id: Uuid,
    name: DeviceName,
    browser: Browser,
    lastSeenAt: Type.Optional(DateTime),
    /** Changes from the app that it hasn't made yet. */
    pendingOps: Type.Integer({ minimum: 0 }),
    /** Changes from the app that it couldn't make. */
    failedOps: Type.Integer({ minimum: 0 }),
    createdAt: DateTime,
    revokedAt: Type.Optional(DateTime),
  },
  { additionalProperties: false },
);
export type Device = Static<typeof Device>;

export const DeviceList = Type.Object({ items: Type.Array(Device) }, { additionalProperties: false });
export type DeviceList = Static<typeof DeviceList>;

/** `POST /v1/devices/pairing-codes`. The code reads `ABCD-1234`. */
export const PairingCodeResponse = Type.Object(
  { code: Type.String({ pattern: '^[A-Z]{4}-[0-9]{4}$' }), expiresAt: DateTime },
  { additionalProperties: false },
);
export type PairingCodeResponse = Static<typeof PairingCodeResponse>;

/** `POST /v1/devices/pair`. A mistyped code is `PAIRING_CODE_INVALID`, not a validation error. */
export const PairRequest = Type.Object(
  {
    code: Type.String({ minLength: 1, maxLength: 32 }),
    name: DeviceName,
    browser: Browser,
    extensionVersion: Type.String({ maxLength: 32, pattern: '^[0-9A-Za-z.+-]+$' }),
  },
  { additionalProperties: false },
);
export type PairRequest = Static<typeof PairRequest>;

/** The only time the token is ever sent. The server keeps its hash. */
export const PairResponse = Type.Object(
  { deviceId: Uuid, token: Type.String({ minLength: 1 }) },
  { additionalProperties: false },
);
export type PairResponse = Static<typeof PairResponse>;

export const RenameDeviceRequest = Type.Object({ name: DeviceName }, { additionalProperties: false });
export type RenameDeviceRequest = Static<typeof RenameDeviceRequest>;
