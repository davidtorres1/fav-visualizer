import { PgBoss } from 'pg-boss';

/**
 * Creates or updates pg-boss's tables. As the owner role, like the migrations:
 * the role of the API and the worker can't create any.
 */
export async function installBossSchema(ownerDatabaseUrl: string) {
  const installer = new PgBoss({
    connectionString: ownerDatabaseUrl,
    application_name: 'fav-migrate',
    max: 1,
    supervise: false,
    schedule: false,
  });

  const connectionErrors: Error[] = [];

  // Without a listener, an error would end the process.
  installer.on('error', (connectionError) => connectionErrors.push(connectionError));

  await installer.start();

  await installer.stop({ graceful: false });

  if (connectionErrors[0]) {
    throw connectionErrors[0];
  }
}
