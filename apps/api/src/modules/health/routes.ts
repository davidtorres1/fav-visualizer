import { setTimeout as rejectAfterMs } from 'node:timers/promises';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import type { DbPool } from '../../db/client.ts';
import { AppError } from '../../lib/app-error.ts';

const HealthResponse = Type.Object({ status: Type.Literal('ok') }, { additionalProperties: false });

const DB_PING_TIMEOUT_MS = 2_000;

/** `GET /healthz`: the process is up and the DB answers. No auth (TD §5 "Ops"). */
export const healthRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.get('/healthz', { config: { auth: 'none' }, schema: { response: { 200: HealthResponse } } }, async (request) => {
    try {
      await pingDatabase(app.db);
    } catch (pingError) {
      request.log.warn({ err: pingError }, 'database ping failed');

      throw new AppError('UNAVAILABLE', 503, 'The database is not available.');
    }

    return { status: 'ok' as const };
  });
};

async function pingDatabase(dbPool: DbPool) {
  const pingTimer = new AbortController();

  try {
    await Promise.race([
      dbPool`select 1`,
      rejectAfterMs(DB_PING_TIMEOUT_MS, undefined, { signal: pingTimer.signal }).then(() => {
        throw new Error(`No answer in ${DB_PING_TIMEOUT_MS} ms`);
      }),
    ]);
  } finally {
    pingTimer.abort();
  }
}
