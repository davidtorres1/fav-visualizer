import { SyncEvent } from '@fav/shared';
import { Value } from 'typebox/value';

/** An event waiting to be sent, and the key that removes it. */
export interface OutboxEntry {
  entryKey: string;
  syncEvent: SyncEvent;
}

const KEY_PREFIX = 'outbox:';

export type Outbox = ReturnType<typeof createOutbox>;

/**
 * Events waiting to be sent, oldest first (TD §7 "Extension"). Each has its own
 * storage key, so adding one of thousands doesn't rewrite the others. Create it
 * once per worker: it hands out the numbers that keep the order.
 */
export function createOutbox() {
  let lastSequence = readLastSequence();

  // Handled where it's awaited; a failed read is tried again by the next append.
  lastSequence.catch(() => undefined);

  return {
    /**
     * Resolves once the events are stored. Calls keep their order without waiting
     * for each other. After a rejection (a full storage), don't append the events
     * again: later ones may be stored already. Ask for a snapshot instead.
     */
    async append(syncEvents: SyncEvent[]): Promise<void> {
      const previousSequence = lastSequence.catch(readLastSequence);

      lastSequence = previousSequence.then((sequence) => sequence + syncEvents.length);

      lastSequence.catch(() => undefined);

      const firstSequence = (await previousSequence) + 1;

      await chrome.storage.local.set(
        Object.fromEntries(
          syncEvents.map((syncEvent, eventIndex) => [toEntryKey(firstSequence + eventIndex), syncEvent]),
        ),
      );
    },

    /** The oldest entries. Unreadable ones are dropped: the server would refuse them forever. */
    async readOldest(maxEntries: number): Promise<OutboxEntry[]> {
      const storedItems = await readStoredItems();

      const unreadableKeys = Object.keys(storedItems).filter((key) => !Value.Check(SyncEvent, storedItems[key]));

      if (unreadableKeys.length > 0) {
        await chrome.storage.local.remove(unreadableKeys);
      }

      return Object.keys(storedItems)
        .filter((key) => !unreadableKeys.includes(key))
        .sort()
        .slice(0, maxEntries)
        .map((entryKey) => ({ entryKey, syncEvent: storedItems[entryKey] as SyncEvent }));
    },

    async remove(outboxEntries: OutboxEntry[]): Promise<void> {
      await chrome.storage.local.remove(outboxEntries.map((outboxEntry) => outboxEntry.entryKey));
    },

    async clear(): Promise<void> {
      await chrome.storage.local.remove(Object.keys(await readStoredItems()));
    },
  };
}

async function readStoredItems(): Promise<Record<string, unknown>> {
  const allItems = await chrome.storage.local.get(null);

  return Object.fromEntries(Object.entries(allItems).filter(([key]) => key.startsWith(KEY_PREFIX)));
}

async function readLastSequence(): Promise<number> {
  const sequences = Object.keys(await readStoredItems()).map((key) => Number(key.slice(KEY_PREFIX.length)));

  return sequences.reduce((highest, sequence) => Math.max(highest, sequence || 0), 0);
}

/** Padded, so that sorting the keys as text sorts them by number. */
function toEntryKey(sequence: number): string {
  return KEY_PREFIX + String(sequence).padStart(12, '0');
}
