import { setTimeout as sleep } from 'node:timers/promises';
import { PostgresError } from 'postgres';
import type { AppError } from '../lib/app-error.ts';

export type ConstraintMap = Record<string, (error: PostgresError) => AppError>;

/**
 * Turns a violation of a named constraint into the `AppError` the repo chose
 * for it (TD §4.1). Anything else is rethrown and becomes `INTERNAL`.
 */
export async function mapDbErrors<T>(query: PromiseLike<T>, map: ConstraintMap): Promise<T> {
  try {
    return await query;
  } catch (error) {
    const name = error instanceof PostgresError ? error.constraint_name : undefined;

    if (name !== undefined && Object.hasOwn(map, name)) throw map[name]!(error as PostgresError);

    throw error;
  }
}

// serialization_failure, deadlock_detected
const RETRYABLE = new Set(['40001', '40P01']);

export function isRetryable(error: unknown): boolean {
  return error instanceof PostgresError && RETRYABLE.has(error.code);
}

/**
 * Runs `fn` (a whole transaction) again when Postgres aborts it with a
 * serialization failure or a deadlock, for up to 3 attempts in total.
 */
export async function withTxRetry<T>(fn: () => PromiseLike<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      if (attempt >= attempts || !isRetryable(error)) throw error;

      // A short, jittered pause so the competing transaction can finish.
      await sleep(attempt * 10 + Math.random() * 20);
    }
  }
}
