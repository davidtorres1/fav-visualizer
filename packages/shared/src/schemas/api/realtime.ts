import { Type, type Static } from 'typebox';
import { DateTime } from '../common.ts';

/** `POST /v1/ws-ticket`. Opens one WebSocket, within 30 s. */
export const WsTicketResponse = Type.Object(
  { ticket: Type.String({ minLength: 1 }), expiresAt: DateTime },
  { additionalProperties: false },
);
export type WsTicketResponse = Static<typeof WsTicketResponse>;

/** The query of `GET /v1/ws`. */
export const WsQuery = Type.Object(
  { ticket: Type.String({ minLength: 1, maxLength: 200 }) },
  { additionalProperties: false },
);
export type WsQuery = Static<typeof WsQuery>;
