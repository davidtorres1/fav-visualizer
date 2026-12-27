import { verify as verifyPasswordHash } from 'argon2';
import type { Config } from '../../config.ts';
import type { Db } from '../../db/client.ts';
import { AppError } from '../../lib/app-error.ts';
import type { Clock } from '../../lib/clock.ts';
import { hashSecret, newSecret } from '../../lib/secrets.ts';
import { sessionsRepo } from './repo.ts';

const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export interface NewSession {
  /** The raw cookie value. Only its hash is stored. */
  sessionSecret: string;
  expiresAt: Date;
}

export interface AuthServiceDeps {
  config: Pick<Config, 'APP_PASSWORD_HASH'>;
  db: Db;
  clock: Clock;
}

export type AuthService = ReturnType<typeof createAuthService>;

/** Password-only web login and its sessions (TD §3 "auth"). */
export function createAuthService({ config, db, clock }: AuthServiceDeps) {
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
      await sessions.delete(hashSecret(sessionSecret));
    },

    /** Throws `UNAUTHENTICATED` unless the cookie value belongs to a live session. */
    async requireSession(sessionSecret: string | undefined) {
      const hasSession =
        sessionSecret !== undefined && (await sessions.isActive(hashSecret(sessionSecret), clock.now()));

      if (!hasSession) {
        throw new AppError('UNAUTHENTICATED', 401, 'Log in to continue.');
      }
    },
  };
}
