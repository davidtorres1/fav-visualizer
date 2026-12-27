import type { Static, TSchema } from 'typebox';
import { Value } from 'typebox/value';

/** Something waiting to be sent, and the key that removes it. */
export interface QueueEntry<QueuedItem> {
  entryKey: string;
  queuedItem: QueuedItem;
}

/**
 * What waits to be sent, oldest first, in `chrome.storage.local`. Each item has its
 * own storage key, so adding one of thousands doesn't rewrite the others. Create it
 * once per worker: it hands out the numbers that keep the order.
 */
export function createStoredQueue<ItemSchema extends TSchema>(keyPrefix: string, itemSchema: ItemSchema) {
  type QueuedItem = Static<ItemSchema>;

  let lastSequence = readLastSequence();

  // Handled where it's awaited; a failed read is tried again by the next append.
  lastSequence.catch(() => undefined);

  return {
    /**
     * Resolves once the items are stored. Calls keep their order without waiting
     * for each other. After a rejection (a full storage), don't append the items
     * again: later ones may be stored already. Start over instead, as with a snapshot.
     */
    async append(newItems: QueuedItem[]): Promise<void> {
      const previousSequence = lastSequence.catch(readLastSequence);

      lastSequence = previousSequence.then((sequence) => sequence + newItems.length);

      lastSequence.catch(() => undefined);

      const firstSequence = (await previousSequence) + 1;

      await chrome.storage.local.set(
        Object.fromEntries(
          newItems.map((newItem, itemIndex) => [toEntryKey(firstSequence + itemIndex), newItem]),
        ),
      );
    },

    /** The oldest entries. Unreadable ones are dropped: the server would refuse them forever. */
    async readOldest(maxEntries: number): Promise<QueueEntry<QueuedItem>[]> {
      const storedItems = await readStoredItems();

      const unreadableKeys = Object.keys(storedItems).filter((key) => !Value.Check(itemSchema, storedItems[key]));

      if (unreadableKeys.length > 0) {
        await chrome.storage.local.remove(unreadableKeys);
      }

      return Object.keys(storedItems)
        .filter((key) => !unreadableKeys.includes(key))
        .sort()
        .slice(0, maxEntries)
        .map((entryKey) => ({ entryKey, queuedItem: storedItems[entryKey] as QueuedItem }));
    },

    async remove(sentEntries: QueueEntry<QueuedItem>[]): Promise<void> {
      await chrome.storage.local.remove(sentEntries.map((sentEntry) => sentEntry.entryKey));
    },

    async clear(): Promise<void> {
      await chrome.storage.local.remove(Object.keys(await readStoredItems()));
    },
  };

  async function readStoredItems(): Promise<Record<string, unknown>> {
    const allItems = await chrome.storage.local.get(null);

    return Object.fromEntries(Object.entries(allItems).filter(([key]) => key.startsWith(keyPrefix)));
  }

  async function readLastSequence(): Promise<number> {
    const sequences = Object.keys(await readStoredItems()).map((key) => Number(key.slice(keyPrefix.length)));

    return sequences.reduce((highest, sequence) => Math.max(highest, sequence || 0), 0);
  }

  /** Padded, so that sorting the keys as text sorts them by number. */
  function toEntryKey(sequence: number): string {
    return keyPrefix + String(sequence).padStart(12, '0');
  }
}
