import { Uuid } from '@fav/shared';
import { Type, type Static } from 'typebox';
import { createStoredValue } from './stored-value.ts';

/**
 * Whether this browser is connected. One value, so the token can't outlive the
 * state. The popup follows it through `chrome.storage.onChanged`.
 */
export const Pairing = Type.Union([
  Type.Object({ status: Type.Literal('unpaired') }),
  Type.Object({ status: Type.Literal('paired'), deviceId: Uuid, token: Type.String({ minLength: 1 }) }),
  /** The server no longer accepts the token. */
  Type.Object({ status: Type.Literal('revoked') }),
]);
export type Pairing = Static<typeof Pairing>;

export const storedPairing = createStoredValue('pairing', Pairing, { status: 'unpaired' });
