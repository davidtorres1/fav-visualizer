import { randomBytes } from 'node:crypto';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  fastify,
  LogController,
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyPluginAsync,
  type RawServerDefault,
} from 'fastify';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Config } from './config.ts';
import type { DbPool } from './db/client.ts';
import type { JobQueue } from './jobs/job-queue.ts';
import type { Clock } from './lib/clock.ts';
import { authRoutes } from './modules/auth/routes.ts';
import { createAuthService } from './modules/auth/service.ts';
import { bookmarksRoutes } from './modules/bookmarks/routes.ts';
import { createBookmarksService } from './modules/bookmarks/service.ts';
import { cleanupRoutes } from './modules/cleanup/routes.ts';
import { createCleanupService } from './modules/cleanup/service.ts';
import { createFetchScheduler } from './modules/content/fetch-scheduler.ts';
import { devicesRoutes } from './modules/devices/routes.ts';
import { createDevicesService } from './modules/devices/service.ts';
import { graphRoutes } from './modules/graph/routes.ts';
import { createGraphService } from './modules/graph/service.ts';
import { healthRoutes } from './modules/health/routes.ts';
import { createHub } from './modules/realtime/hub.ts';
import { createCheckScheduler } from './modules/linkcheck/check-scheduler.ts';
import { linkcheckRoutes } from './modules/linkcheck/routes.ts';
import { createNotifier } from './modules/realtime/notifier.ts';
import { realtimeRoutes } from './modules/realtime/routes.ts';
import { createTicketsService } from './modules/realtime/tickets.ts';
import { sourcesRoutes } from './modules/sources/routes.ts';
import { createSourcesService } from './modules/sources/service.ts';
import { syncRoutes } from './modules/sync/routes.ts';
import { createOpsService } from './modules/sync/ops-service.ts';
import { createSyncService } from './modules/sync/service.ts';
import { createSnapshotService } from './modules/sync/snapshot.ts';
import { createDrainScheduler } from './modules/tagging/drain-scheduler.ts';
import { taggingRoutes } from './modules/tagging/routes.ts';
import { createTaggingService } from './modules/tagging/service.ts';
import { tagsRoutes } from './modules/tags/routes.ts';
import { createTagsService } from './modules/tags/service.ts';
import { authPlugin } from './plugins/auth.ts';
import { dbPlugin } from './plugins/db.ts';
import { errorHandlerPlugin, handleRouterError } from './plugins/error-handler.ts';
import { jobsPlugin } from './plugins/jobs.ts';
import { rateLimitPlugin } from './plugins/rate-limit.ts';
import { realtimePlugin } from './plugins/realtime.ts';
import { requestLogPlugin } from './plugins/request-log.ts';

export interface AppDeps {
  config: Config;
  /** The app closes it on `app.close()`. */
  db: DbPool;
  clock: Clock;
  logger: FastifyBaseLogger;
  /** Started and stopped with the app. */
  jobQueue: Pick<JobQueue, 'start' | 'stop' | 'enqueue'>;
}

export type App = FastifyInstance<
  RawServerDefault,
  IncomingMessage,
  ServerResponse,
  FastifyBaseLogger,
  TypeBoxTypeProvider
>;

export interface BuildAppOptions {
  /** Routes registered next to the real modules. Tests use it for probe routes. */
  extraRoutes?: FastifyPluginAsync;
}

/** Builds the app without listening, so tests can `inject()` into it (TD §8). */
export async function buildApp(appDeps: AppDeps, { extraRoutes }: BuildAppOptions = {}): Promise<App> {
  const app = fastify({
    loggerInstance: appDeps.logger,
    // Replaced by one entry per request (plugins/request-log.ts).
    logController: new LogController({ disableRequestLogging: true }),
    genReqId: () => `req-${randomBytes(6).toString('hex')}`,
    frameworkErrors: handleRouterError,
    ajv: {
      customOptions: {
        // 'array' also wraps a single `?tag=x` into a list.
        coerceTypes: 'array',
        // Unknown fields are rejected, not silently dropped (TD §6).
        removeAdditional: false,
        // Otherwise `?limit=Infinity` skips the check of its maximum.
        strictNumbers: false,
      },
    },
  }).withTypeProvider<TypeBoxTypeProvider>();

  // TD §8 "CI": a response schema is what keeps internal columns from leaking.
  app.addHook('onRoute', (routeOptions) => {
    if (!routeOptions.schema?.response) {
      throw new Error(`${String(routeOptions.method)} ${routeOptions.url} has no response schema`);
    }
  });

  await app.register(requestLogPlugin);

  await app.register(errorHandlerPlugin);

  await app.register(dbPlugin, { db: appDeps.db });

  await app.register(rateLimitPlugin);

  const serviceDeps = { ...appDeps, notifier: createNotifier() };

  const authService = createAuthService(serviceDeps);

  const devicesService = createDevicesService(serviceDeps);

  const opsService = createOpsService(serviceDeps);

  const tagsService = createTagsService(serviceDeps);

  const fetchScheduler = createFetchScheduler(appDeps);

  const checkScheduler = createCheckScheduler(appDeps);

  const bookmarksService = createBookmarksService({
    ...serviceDeps,
    opsService,
    tagsService,
    fetchScheduler,
    checkScheduler,
  });

  const drainScheduler = createDrainScheduler(appDeps);

  const taggingService = createTaggingService({ ...serviceDeps, tagsService, drainScheduler });

  const sourcesService = createSourcesService({ ...serviceDeps, bookmarksService, devicesService, drainScheduler });

  const syncService = createSyncService({ ...serviceDeps, bookmarksService, opsService });

  const snapshotService = createSnapshotService({ ...serviceDeps, bookmarksService, opsService });

  const graphService = createGraphService({ ...appDeps, bookmarksService });

  const cleanupService = createCleanupService({ ...appDeps, bookmarksService });

  const ticketsService = createTicketsService(appDeps);

  const hub = createHub({ ...appDeps, authService, devicesService });

  await app.register(realtimePlugin, { hub });

  await app.register(jobsPlugin, { jobQueue: appDeps.jobQueue });

  await app.register(authPlugin, { authService, devicesService });

  await app.register(healthRoutes);

  await app.register(authRoutes, { authService });

  await app.register(devicesRoutes, { devicesService });

  await app.register(sourcesRoutes, { sourcesService });

  await app.register(bookmarksRoutes, { bookmarksService });

  await app.register(tagsRoutes, { tagsService, bookmarksService });

  await app.register(graphRoutes, { graphService });

  await app.register(taggingRoutes, { taggingService });

  await app.register(linkcheckRoutes, { checkScheduler });

  await app.register(cleanupRoutes, { cleanupService });

  await app.register(syncRoutes, { syncService, snapshotService, opsService });

  await app.register(realtimeRoutes, { ticketsService, hub });

  if (extraRoutes) {
    await app.register(extraRoutes);
  }

  await app.ready();

  return app;
}
