import { setTimeout as sleepMs } from 'node:timers/promises';
import { PostgresError } from 'postgres';
import type { AppError } from '../lib/app-error.ts';

export type ConstraintMap = Record<string, (constraintViolation: PostgresError) => AppError>;

/**
 * Turns a violation of a named constraint into the `AppError` the repo chose
 * for it (TD §4.1). Anything else is rethrown and becomes `INTERNAL`.
 */
export async function mapDbErrors<QueryResult>(
  pendingQuery: PromiseLike<QueryResult>,
  constraintMap: ConstraintMap,
): Promise<QueryResult> {
  try {
    return await pendingQuery;
  } catch (queryError) {
    const constraintName = queryError instanceof PostgresError ? queryError.constraint_name : undefined;

    if (constraintName !== undefined && Object.hasOwn(constraintMap, constraintName)) {
      throw constraintMap[constraintName]!(queryError as PostgresError);
    }

    throw queryError;
  }
}

// serialization_failure, deadlock_detected
const RETRYABLE_SQLSTATES = new Set(['40001', '40P01']);

export function isRetryable(caughtError: unknown): boolean {
  return caughtError instanceof PostgresError && RETRYABLE_SQLSTATES.has(caughtError.code);
}

/**
 * Runs `runTransaction` (a whole transaction) again when Postgres aborts it
 * with a serialization failure or a deadlock, for up to 3 attempts in total.
 */
export async function withTxRetry<TxResult>(
  runTransaction: () => PromiseLike<TxResult>,
  maxAttempts = 3,
): Promise<TxResult> {
  for (let attemptNumber = 1; ; attemptNumber++) {
    try {
      return await runTransaction();
    } catch (transactionError) {
      if (attemptNumber >= maxAttempts || !isRetryable(transactionError)) {
        throw transactionError;
      }

      // A short, jittered pause so the competing transaction can finish.
      await sleepMs(attemptNumber * 10 + Math.random() * 20);
    }
  }
}
