import { setImmediate as nextMacrotask } from 'node:timers/promises';
import { noteStorageCall } from '../idle-worker.ts';
import { createFakeEvent } from './fake-event.ts';

type StorageItems = Record<string, unknown>;

type StorageChanges = Record<string, { oldValue?: unknown; newValue?: unknown }>;

/** 10 MB, for keys and values together. */
const QUOTA_BYTES = 10_485_760;

/**
 * An in-memory `chrome.storage` with the `local` area. Every call takes a
 * macrotask, so that one made by a bookmark listener finishes after the
 * `chrome.bookmarks` call that fired it, as in Chrome.
 */
export function createFakeStorage() {
  const jsonByKey = new Map<string, string>();

  const onChanged = createFakeEvent<[changes: StorageChanges, areaName: string]>();

  const readItem = (key: string): unknown => JSON.parse(jsonByKey.get(key)!) as unknown;

  function writeItem(key: string, newJson: string | undefined): StorageChanges {
    const oldJson = jsonByKey.get(key);

    if (oldJson === newJson) {
      return {};
    }

    const change = {
      ...(oldJson === undefined ? {} : { oldValue: JSON.parse(oldJson) as unknown }),
      ...(newJson === undefined ? {} : { newValue: JSON.parse(newJson) as unknown }),
    };

    if (newJson === undefined) {
      jsonByKey.delete(key);
    } else {
      jsonByKey.set(key, newJson);
    }

    return { [key]: change };
  }

  function writeItems(newJsonByKey: [key: string, newJson: string | undefined][]) {
    const changes = Object.assign({}, ...newJsonByKey.map(([key, newJson]) => writeItem(key, newJson))) as StorageChanges;

    if (Object.keys(changes).length > 0) {
      onChanged.emit(changes, 'local');
    }
  }

  const local = {
    /** By key, by list of keys, or with an object of defaults; everything without an argument. */
    async get(wantedKeys: string | string[] | StorageItems | null = null): Promise<StorageItems> {
      await startCall();

      const defaults = typeof wantedKeys === 'object' && !Array.isArray(wantedKeys) ? wantedKeys : {};

      const keys =
        wantedKeys === null
          ? [...jsonByKey.keys()]
          : typeof wantedKeys === 'object' && !Array.isArray(wantedKeys)
            ? Object.keys(wantedKeys)
            : [wantedKeys].flat();

      const foundItems = keys.filter((key) => jsonByKey.has(key)).map((key) => [key, readItem(key)] as const);

      return { ...defaults, ...Object.fromEntries(foundItems) };
    },

    async set(newItems: StorageItems): Promise<void> {
      // Taken now: changing the object after the call has no effect.
      const newJsonByKey = Object.entries(newItems)
        .map(([key, newValue]) => [key, toChromeJson(newValue)] as [string, string | undefined])
        .filter(([, newJson]) => newJson !== undefined);

      await startCall();

      const allJsonByKey = Object.entries({
        ...Object.fromEntries(jsonByKey),
        ...(Object.fromEntries(newJsonByKey) as Record<string, string>),
      });

      const usedBytes = allJsonByKey.reduce((sum, [key, json]) => sum + Buffer.byteLength(key + json), 0);

      if (usedBytes > QUOTA_BYTES) {
        throw new Error('Resource::kQuotaBytes quota exceeded');
      }

      writeItems(newJsonByKey);
    },

    async remove(keys: string | string[]): Promise<void> {
      await startCall();

      writeItems([keys].flat().map((key) => [key, undefined]));
    },

    setAccessLevel: async (): Promise<void> => {
      await startCall();
    },

    async clear(): Promise<void> {
      await startCall();

      writeItems([...jsonByKey.keys()].map((key) => [key, undefined]));
    },
  };

  return {
    storageApi: { local, onChanged },
    removeAllListeners: onChanged.removeAllListeners,
  };
}

async function startCall() {
  noteStorageCall();

  await nextMacrotask();
}

/** Chrome's own JSON: `toJSON` is ignored, so a Date becomes `{}`, and a number JSON can't hold is left out. */
function toChromeJson(value: unknown): string | undefined {
  return JSON.stringify(value, function replaceValue(this: Record<string, unknown>, key: string, jsonValue: unknown) {
    const originalValue = this[key];

    if (typeof originalValue === 'object' && originalValue !== null && 'toJSON' in originalValue) {
      return { ...originalValue };
    }

    return typeof jsonValue === 'number' && !Number.isFinite(jsonValue) ? undefined : jsonValue;
  });
}
