import type { Db } from '../../db/client.ts';

export function sessionsRepo(db: Db) {
  return {
    async insert(idHash: Buffer, createdAt: Date, expiresAt: Date) {
      await db`
        insert into sessions (id_hash, created_at, expires_at)
        values (${idHash}, ${createdAt}, ${expiresAt})`;
    },

    async isActive(idHash: Buffer, currentTime: Date): Promise<boolean> {
      const activeSessions = await db`
        select 1 from sessions where id_hash = ${idHash} and expires_at > ${currentTime}`;

      return activeSessions.length > 0;
    },

    /** The ones among `idHashes` that are still logged in. */
    async listActive(idHashes: Buffer[], currentTime: Date): Promise<Buffer[]> {
      const activeSessions = await db<{ idHash: Buffer }[]>`
        select id_hash from sessions where id_hash = any(${idHashes}::bytea[]) and expires_at > ${currentTime}`;

      return activeSessions.map((activeSession) => activeSession.idHash);
    },

    async delete(idHash: Buffer) {
      await db`delete from sessions where id_hash = ${idHash}`;
    },

    async deleteExpired(currentTime: Date) {
      await db`delete from sessions where expires_at <= ${currentTime}`;
    },
  };
}
