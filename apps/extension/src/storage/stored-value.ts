import type { Static, TSchema } from 'typebox';
import { Value } from 'typebox/value';

/**
 * One typed value in `chrome.storage.local`. Everything the worker must
 * remember goes there, because Chrome stops the worker whenever it's idle.
 */
export function createStoredValue<ValueSchema extends TSchema>(
  storageKey: string,
  valueSchema: ValueSchema,
  defaultValue: Static<ValueSchema>,
) {
  return {
    storageKey,

    /** The default when nothing is stored, or something unreadable, which is then dropped. */
    async get(): Promise<Static<ValueSchema>> {
      const { [storageKey]: storedValue } = await chrome.storage.local.get(storageKey);

      if (storedValue === undefined) {
        return defaultValue;
      }

      if (!Value.Check(valueSchema, storedValue)) {
        await chrome.storage.local.remove(storageKey);

        return defaultValue;
      }

      return storedValue;
    },

    async set(newValue: Static<ValueSchema>): Promise<void> {
      await chrome.storage.local.set({ [storageKey]: newValue });
    },

    async clear(): Promise<void> {
      await chrome.storage.local.remove(storageKey);
    },
  };
}
