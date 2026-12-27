import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { WsQuery, WsTicketResponse } from '@fav/shared';
import type { FastifyRequest } from 'fastify';
import { Type } from 'typebox';
import { AppError } from '../../lib/app-error.ts';
import type { Hub } from './hub.ts';
import type { Caller, TicketsService } from './tickets.ts';

export const realtimeRoutes: FastifyPluginAsyncTypebox<{ ticketsService: TicketsService; hub: Hub }> = async (
  app,
  { ticketsService, hub },
) => {
  app.post(
    '/v1/ws-ticket',
    { config: { auth: 'session_or_device' }, schema: { response: { 200: WsTicketResponse } } },
    async (request, reply) => {
      reply.header('cache-control', 'no-store');

      return ticketsService.issue(request.caller);
    },
  );

  const ticketCallers = new WeakMap<FastifyRequest['raw'], Caller>();

  // The ticket is the credential here.
  app.get(
    '/v1/ws',
    {
      websocket: true,
      config: { auth: 'none' },
      schema: { querystring: WsQuery, response: { 101: Type.Null() } },
      // Before the upgrade, so that a bad ticket gets an ordinary 401.
      preHandler: async (request) => {
        if (!request.ws) {
          throw new AppError('NOT_FOUND', 404, 'This address is only for WebSockets.');
        }

        ticketCallers.set(request.raw, await ticketsService.redeem(request.query.ticket));
      },
    },
    (socket, request) => {
      hub.add(socket, ticketCallers.get(request.raw)!);
    },
  );
};
