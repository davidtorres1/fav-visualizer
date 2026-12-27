import { verify as verifyPasswordHash } from 'argon2';
import type { Config } from '../../config.ts';
import type { DbPool } from '../../db/client.ts';
import { AppError } from '../../lib/app-error.ts';
import type { Clock } from '../../lib/clock.ts';
import { hashSecret, newSecret } from '../../lib/secrets.ts';
import type { Notifier } from '../realtime/notifier.ts';
import { sessionsRepo } from './repo.ts';

const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export interface NewSession {
  /** The raw cookie value. Only its hash is stored. */
  sessionSecret: string;
  expiresAt: Date;
}

export interface AuthServiceDeps {
  config: Pick<Config, 'APP_PASSWORD_HASH'>;
  db: DbPool;
  clock: Clock;
  notifier: Notifier;
}

export type AuthService = ReturnType<typeof createAuthService>;

/** Password-only web login and its sessions (TD §3 "auth"). */
export function createAuthService({ config, db, clock, notifier }: AuthServiceDeps) {
  const sessions = sessionsRepo(db);

  return {
    async login(password: string): Promise<NewSession> {
      if (!(await verifyPasswordHash(config.APP_PASSWORD_HASH, password))) {
        throw new AppError('INVALID_CREDENTIALS', 401, 'Wrong password.');
      }

      const loginTime = clock.now();

      // Logins are rare, so this is often enough to keep the table small.
      await sessions.deleteExpired(loginTime);

      const sessionSecret = newSecret();

      const expiresAt = new Date(loginTime.getTime() + SESSION_LIFETIME_MS);

      await sessions.insert(hashSecret(sessionSecret), loginTime, expiresAt);

      return { sessionSecret, expiresAt };
    },

    async logout(sessionSecret: string) {
      const sessionHash = hashSecret(sessionSecret);

      await db.begin(async (transaction) => {
        await sessionsRepo(transaction).delete(sessionHash);

        await notifier.notify(transaction, { type: 'session_ended', sessionHash: sessionHash.toString('hex') });
      });
    },

    /** The hashes among these whose session hasn't ended. */
    async listActiveSessions(sessionHashes: Buffer[]): Promise<Buffer[]> {
      return sessions.listActive(sessionHashes, clock.now());
    },

    /** Returns the session's hash. Throws `UNAUTHENTICATED` unless the cookie value belongs to a live session. */
    async requireSession(sessionSecret: string | undefined): Promise<Buffer> {
      const sessionHash = sessionSecret === undefined ? null : hashSecret(sessionSecret);

      if (!sessionHash || !(await sessions.isActive(sessionHash, clock.now()))) {
        throw new AppError('UNAUTHENTICATED', 401, 'Log in to continue.');
      }

      return sessionHash;
    },
  };
}
