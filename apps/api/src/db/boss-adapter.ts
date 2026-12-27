import type { Db as BossDatabase } from 'pg-boss';
import type { Db } from './client.ts';

/**
 * Lets pg-boss write inside our own transaction, so that a job exists only if
 * what it's about was saved (TD §4.1). It passes its own SQL with the values
 * apart, which is why `.unsafe` is allowed here.
 */
export function toBossDatabase(transaction: Db): BossDatabase {
  return {
    async executeSql(sqlText: string, sqlValues: unknown[] = []) {
      return { rows: [...(await transaction.unsafe(sqlText, sqlValues as never[]))] };
    },
  };
}
