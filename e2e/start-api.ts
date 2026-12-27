import { execFileSync } from 'node:child_process';
import postgres from 'postgres';
import { API_PORT, APP_PASSWORD, DATABASE_NAME, REPO_DIR } from './environment.ts';

// Starts the API on an empty database. Without the worker, nothing here
// fetches a page or asks the AI for tags.

const apiDir = `${REPO_DIR}apps/api/`;

const ownerUrl = process.env.TEST_MIGRATION_DATABASE_URL ?? 'postgres://fav_owner:fav_owner@localhost:5433/fav_test';

const appUrl = process.env.TEST_DATABASE_URL ?? 'postgres://fav_app:fav_app@localhost:5433/fav_test';

const ownerPool = postgres(ownerUrl, { max: 1, onnotice: () => undefined });

await ownerPool`drop database if exists ${ownerPool(DATABASE_NAME)} with (force)`;
await ownerPool`create database ${ownerPool(DATABASE_NAME)}`;

await ownerPool.end();

execFileSync('node', ['src/db/migrate.ts'], {
  cwd: apiDir,
  env: { ...process.env, MIGRATION_DATABASE_URL: withDatabase(ownerUrl), LOG_LEVEL: 'warn' },
  stdio: 'inherit',
});

const passwordLine = execFileSync('node', ['scripts/password-hash.ts'], {
  cwd: apiDir,
  input: `${APP_PASSWORD}\n`,
  encoding: 'utf8',
});

Object.assign(process.env, {
  PORT: String(API_PORT),
  LOG_LEVEL: 'warn',
  DATABASE_URL: withDatabase(appUrl),
  APP_PASSWORD_HASH: passwordLine.trim().replace(/^APP_PASSWORD_HASH='(.*)'$/, '$1'),
});

// In this process, so that Playwright's signal to stop reaches the server. By
// URL, because its types need the settings of its own package.
await import(new URL('../apps/api/src/server.ts', import.meta.url).href);

function withDatabase(databaseUrl: string): string {
  const changedUrl = new URL(databaseUrl);

  changedUrl.pathname = `/${DATABASE_NAME}`;

  return changedUrl.href;
}
