import { createHash, randomBytes } from 'node:crypto';

/** 32 random bytes for a session cookie, device token or WebSocket ticket. */
export function newSecret(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * What the database stores instead of the secret. A plain sha256 is enough
 * because the input is random; the web password uses argon2.
 */
export function hashSecret(secretText: string): Buffer {
  return createHash('sha256').update(secretText).digest();
}
