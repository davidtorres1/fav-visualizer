import fp from 'fastify-plugin';
import type { DbPool } from '../db/client.ts';

declare module 'fastify' {
  interface FastifyInstance {
    db: DbPool;
  }
}

/** Shares the pool as `app.db` and closes it together with the app. */
export const dbPlugin = fp<{ db: DbPool }>(
  (app, { db }, done) => {
    app.decorate('db', db);

    app.addHook('onClose', () => db.end({ timeout: 5 }));

    done();
  },
  { name: 'db' },
);
