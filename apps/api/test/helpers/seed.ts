import type { Db } from '../../src/db/client.ts';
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
