import postgres, { type ISql, type PostgresType, type Sql } from 'postgres';
import type { Config } from '../config.ts';

const INT8_OID = 20;

/** int8 as `number`, so `count(*)` and `sync_ops.id` aren't strings (TD §4.1). */
const int8AsNumber: PostgresType<number> = {
  to: INT8_OID,
  from: [INT8_OID],
  serialize: (numericValue) => String(numericValue),
  parse: (int8Text: string) => {
    const parsedNumber = Number(int8Text);

    // Fail loudly instead of rounding: ids and counts must stay exact.
    if (!Number.isSafeInteger(parsedNumber)) {
      throw new RangeError(`int8 ${int8Text} doesn't fit a number`);
    }

    return parsedNumber;
  },
};

const dbTypeParsers = { bigint: int8AsNumber };
type DbTypes = { bigint: number };

/** The pool: the only handle that can `begin`, `listen` and `end`. Services hold it. */
export type DbPool = Sql<DbTypes>;

/**
 * Any handle a query can run on: the pool, a transaction or a reserved
 * connection. Repos take this, so they work the same inside a transaction.
 */
export type Db = ISql<DbTypes>;

export type AppName = 'fav-api' | 'fav-worker' | 'fav-migrate';

export interface DbOptions {
  /** 10 s by default. The worker raises it for long jobs; 0 turns it off (migrations). */
  statementTimeoutMs?: number;
}

/** One pool per process (TD §4.1). */
export function createDb(
  dbConfig: Pick<Config, 'DATABASE_URL'>,
  appName: AppName,
  { statementTimeoutMs = 10_000 }: DbOptions = {},
): DbPool {
  return postgres(dbConfig.DATABASE_URL, {
    transform: postgres.camel,
    types: dbTypeParsers,
    connection: {
      application_name: appName,
      statement_timeout: statementTimeoutMs,
      idle_in_transaction_session_timeout: 30_000,
    },
  });
}
