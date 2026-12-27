import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { createMigrationFile } from './db-new.ts';

let migrationsDir: string;

beforeEach(async () => {
  migrationsDir = await mkdtemp(path.join(tmpdir(), 'fav-db-new-'));
});

afterEach(() => rm(migrationsDir, { recursive: true }));

test('creates 0001 in an empty directory', async () => {
  const createdPath = await createMigrationFile(migrationsDir, 'init');

  assert.equal(path.basename(createdPath), '0001_init.sql');
  assert.match(await readFile(createdPath, 'utf8'), /migrate:no-transaction/);
});

test('numbers after the highest existing file and slugs the name', async () => {
  await writeFile(path.join(migrationsDir, '0001_init.sql'), '');
  await writeFile(path.join(migrationsDir, '0007_tags.sql'), '');
  await writeFile(path.join(migrationsDir, 'README.md'), '');

  const createdPath = await createMigrationFile(migrationsDir, '  Add Link-Health table ');

  assert.equal(path.basename(createdPath), '0008_add_link_health_table.sql');

  assert.equal((await readdir(migrationsDir)).length, 4);
});

test('refuses an empty name', async () => {
  await assert.rejects(createMigrationFile(migrationsDir, ' -- '), /Usage: pnpm db:new <name>/);
});
