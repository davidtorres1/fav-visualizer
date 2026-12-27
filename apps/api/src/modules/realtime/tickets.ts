import type { WsTicketResponse } from '@fav/shared';
import type { Db } from '../../db/client.ts';
import { AppError } from '../../lib/app-error.ts';
import type { Clock } from '../../lib/clock.ts';
import { hashSecret, newSecret } from '../../lib/secrets.ts';

const TICKET_LIFETIME_MS = 30 * 1000;

/** Who calls the API, or holds a socket: a paired browser or a web login. */
export type Caller = { type: 'device'; deviceId: string } | { type: 'session'; sessionHash: Buffer };

export type TicketsService = ReturnType<typeof createTicketsService>;

/** Single-use tickets, because a browser can't send headers with a WebSocket (TD §5 "Realtime"). */
export function createTicketsService({ db, clock }: { db: Db; clock: Clock }) {
  return {
    async issue(caller: Caller): Promise<WsTicketResponse> {
      const currentTime = clock.now();

      await db`delete from ws_tickets where expires_at <= ${currentTime}`;

      const ticket = newSecret();

      const expiresAt = new Date(currentTime.getTime() + TICKET_LIFETIME_MS);

      const [deviceId, sessionHash] =
        caller.type === 'device' ? [caller.deviceId, null] : [null, caller.sessionHash];

      await db`
        insert into ws_tickets (ticket_hash, device_id, session_hash, expires_at)
        values (${hashSecret(ticket)}, ${deviceId}, ${sessionHash}, ${expiresAt})`;

      return { ticket, expiresAt: expiresAt.toISOString() };
    },

    /** Uses the ticket up. Only one of several calls can win. */
    async redeem(ticket: string): Promise<Caller> {
      const currentTime = clock.now();

      const [redeemedTicket] = await db<{ deviceId: string | null; sessionHash: Buffer | null }[]>`
        update ws_tickets set used_at = ${currentTime}
        where ticket_hash = ${hashSecret(ticket)} and used_at is null and expires_at > ${currentTime}
          and not exists (select 1 from devices d where d.id = device_id and d.revoked_at is not null)
        returning device_id, session_hash`;

      if (!redeemedTicket) {
        throw new AppError('UNAUTHENTICATED', 401, 'This ticket is wrong, expired or already used.');
      }

      const { deviceId, sessionHash } = redeemedTicket;

      return deviceId === null ? { type: 'session', sessionHash: sessionHash! } : { type: 'device', deviceId };
    },
  };
}
