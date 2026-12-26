import { v7 as uuidV7 } from 'uuid';

/**
 * A UUID v7 (TD §4). Ids sort by creation time, also within one millisecond:
 * `uuid` keeps a counter there, while Node's `crypto.randomUUIDv7` doesn't.
 */
export function newId(): string {
  return uuidV7();
}
