import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  Device,
  DeviceList,
  IdParams,
  PairingCodeResponse,
  PairRequest,
  PairResponse,
  RenameDeviceRequest,
} from '@fav/shared';
import { Type } from 'typebox';
import type { DevicesService } from './service.ts';

export const devicesRoutes: FastifyPluginAsyncTypebox<{ devicesService: DevicesService }> = async (
  app,
  { devicesService },
) => {
  app.post(
    '/v1/devices/pairing-codes',
    { config: { auth: 'session' }, schema: { response: { 200: PairingCodeResponse } } },
    async (_request, reply) => {
      reply.header('cache-control', 'no-store');

      return devicesService.createPairingCode();
    },
  );

  // The code is the credential here, so guessing is rate-limited.
  app.post(
    '/v1/devices/pair',
    {
      config: { auth: 'none', rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: { body: PairRequest, response: { 200: PairResponse } },
    },
    async (request, reply) => {
      reply.header('cache-control', 'no-store');

      return devicesService.pair(request.body);
    },
  );

  app.get(
    '/v1/devices',
    { config: { auth: 'session' }, schema: { response: { 200: DeviceList } } },
    async () => ({ items: await devicesService.list() }),
  );

  app.patch(
    '/v1/devices/:id',
    {
      config: { auth: 'session' },
      schema: { params: IdParams, body: RenameDeviceRequest, response: { 200: Device } },
    },
    async (request) => devicesService.rename(request.params.id, request.body.name),
  );

  app.delete(
    '/v1/devices/:id',
    { config: { auth: 'session' }, schema: { params: IdParams, response: { 204: Type.Null() } } },
    async (request, reply) => {
      await devicesService.revoke(request.params.id);

      return reply.code(204).send(null);
    },
  );
};
