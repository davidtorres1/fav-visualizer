import { normalizeUrl, registrableDomain } from '@fav/shared';
import type { Db } from '../../src/db/client.ts';
import { newId } from '../../src/lib/ids.ts';
import { hashSecret, newSecret } from '../../src/lib/secrets.ts';

// Small factories, one per table. Each inserts a valid row with defaults and
// returns what a test needs from it.

/** A web session. Returns the raw cookie value; the table only has its hash. */
export async function createSession(
  db: Db,
  { expiresAt = new Date('2100-01-01T00:00:00Z') }: { expiresAt?: Date } = {},
): Promise<string> {
  const sessionSecret = newSecret();

  await db`insert into sessions (id_hash, expires_at) values (${hashSecret(sessionSecret)}, ${expiresAt})`;

  return sessionSecret;
}

export interface SeededDevice {
  deviceId: string;
  /** The device's browser source, which every paired device has. */
  sourceId: string;
  /** The raw bearer token; the table only has its hash. */
  deviceToken: string;
}

/** A paired browser and its source. */
export async function createDevice(
  db: Db,
  { name = 'Test Chrome', revokedAt = null }: { name?: string; revokedAt?: Date | null } = {},
): Promise<SeededDevice> {
  const [deviceId, sourceId, deviceToken] = [newId(), newId(), newSecret()];

  await db`
    insert into devices (id, name, browser, token_hash, extension_version, revoked_at)
    values (${deviceId}, ${name}, 'chrome', ${hashSecret(deviceToken)}, '1.0.0', ${revokedAt})`;

  await db`insert into sources (id, kind, name, device_id) values (${sourceId}, 'browser', ${name}, ${deviceId})`;

  return { deviceId, sourceId, deviceToken };
}

export interface BookmarkSeed {
  url?: string;
  title?: string;
  createdAt?: Date;
  /** Set to put the bookmark in the trash. */
  trashedAt?: Date | null;
}

/** A merged bookmark, without any placement. Returns its id. */
export async function createBookmark(
  db: Db,
  { url, title = 'A bookmark', createdAt = new Date('2026-01-01T00:00:00Z'), trashedAt = null }: BookmarkSeed = {},
): Promise<string> {
  const bookmarkId = newId();

  const bookmarkUrl = url ?? `https://example.com/${bookmarkId}`;

  const normalizedUrl = normalizeUrl(bookmarkUrl);

  if (!normalizedUrl.ok) {
    throw new Error(`Not a valid bookmark URL: ${bookmarkUrl}`);
  }

  await db`
    insert into bookmarks (id, normalized_url, url, title, domain, status, trashed_at, trash_reason, created_at)
    values (
      ${bookmarkId}, ${normalizedUrl.key}, ${bookmarkUrl}, ${title}, ${registrableDomain(bookmarkUrl)},
      ${trashedAt ? 'trashed' : 'active'}, ${trashedAt}, ${trashedAt ? 'user' : null}, ${createdAt}
    )`;

  return bookmarkId;
}

/** One source's copy of a bookmark. Returns its id. */
export async function createPlacement(
  db: Db,
  {
    bookmarkId,
    sourceId,
    externalId = newId(),
    title = 'A bookmark',
    folderPath = ['Bookmarks bar'],
  }: {
    bookmarkId: string | null;
    sourceId: string;
    externalId?: string;
    title?: string;
    folderPath?: string[];
  },
): Promise<string> {
  const placementId = newId();

  await db`
    insert into placements (id, bookmark_id, source_id, external_id, parent_external_id, url, title, folder_path)
    values (
      ${placementId}, ${bookmarkId}, ${sourceId}, ${externalId}, '1',
      coalesce((select url from bookmarks where id = ${bookmarkId}), 'https://example.com/purged'),
      ${title}, ${folderPath}
    )`;

  return placementId;
}

/** A tag of the vocabulary. Returns its id. */
export async function createTag(
  db: Db,
  name: string,
  { createdBy = 'llm', aliases = [], blockedAt = null }: {
    createdBy?: 'llm' | 'user';
    aliases?: string[];
    blockedAt?: Date | null;
  } = {},
): Promise<string> {
  const tagId = newId();

  await db`
    insert into tags (id, name, created_by, blocked_at) values (${tagId}, ${name}, ${createdBy}, ${blockedAt})`;

  for (const alias of aliases) {
    await db`insert into tag_aliases (alias, tag_id) values (${alias}, ${tagId})`;
  }

  return tagId;
}

export async function tagBookmark(db: Db, bookmarkId: string, tagId: string, source: 'llm' | 'user' = 'llm') {
  await db`insert into bookmark_tags (bookmark_id, tag_id, source) values (${bookmarkId}, ${tagId}, ${source})`;
}
