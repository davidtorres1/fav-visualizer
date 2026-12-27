import { Type } from 'typebox';

/**
 * A `timestamptz` as text with its microseconds, for cursors. PostgreSQL
 * refuses some other valid timestamps, such as the year 0.
 */
export const PreciseTimestamp = Type.String({
  format: 'date-time',
  pattern: '^(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-5][0-9]\\.[0-9]{6}Z$',
});
