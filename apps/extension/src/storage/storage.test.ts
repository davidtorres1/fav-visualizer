import type { SyncEvent } from '@fav/shared';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { installFakeChrome, type FakeChrome } from '../../test/fake-chrome/index.ts';

let fakeChrome: FakeChrome;

beforeEach(() => {
  fakeChrome = installFakeChrome();
});

const pairedState = { status: 'paired', deviceId: '0190b6c4-7e3a-7c1d-8f2e-123456789abc', token: 'secret' } as const;

const loadPairing = async () => (await import('./pairing.ts')).storedPairing;

const loadOpCursor = async () => (await import('./op-cursor.ts')).storedOpCursor;

const loadOutbox = async () => (await import('./outbox.ts')).createOutbox();

const removedEvent = (nodeId: string): SyncEvent => ({
  eventId: crypto.randomUUID(),
  occurredAt: '2026-12-26T10:00:00.000Z',
  type: 'removed',
  nodeId,
});

describe('stored values', () => {
  test('have defaults, and survive a worker restart until cleared', async () => {
    expect(await (await loadPairing()).get()).toEqual({ status: 'unpaired' });
    expect(await (await loadOpCursor()).get()).toBe(0);

    await (await loadPairing()).set(pairedState);
    await (await loadOpCursor()).set(42);

    fakeChrome.stopWorker();

    expect(await (await loadPairing()).get()).toEqual(pairedState);
    expect(await (await loadOpCursor()).get()).toBe(42);

    await (await loadPairing()).clear();

    expect(await (await loadPairing()).get()).toEqual({ status: 'unpaired' });
  });

  test('an unreadable value is dropped, not thrown', async () => {
    await chrome.storage.local.set({ pairing: { status: 'paired' }, opCursor: 'seven' });

    expect(await (await loadPairing()).get()).toEqual({ status: 'unpaired' });
    expect(await (await loadOpCursor()).get()).toBe(0);
    expect(await chrome.storage.local.get(null)).toEqual({});
  });
});

describe('outbox', () => {
  const readNodeIds = async (outbox: Awaited<ReturnType<typeof loadOutbox>>, maxEntries = 100) =>
    (await outbox.readOldest(maxEntries)).map((outboxEntry) => outboxEntry.queuedItem.nodeId);

  test('keeps the order of appends that overlap', async () => {
    const outbox = await loadOutbox();

    await Promise.all([
      outbox.append([removedEvent('1'), removedEvent('2')]),
      outbox.append([removedEvent('3')]),
      outbox.append([removedEvent('4')]),
    ]);

    expect(await readNodeIds(outbox)).toEqual(['1', '2', '3', '4']);
    expect(await readNodeIds(outbox, 2)).toEqual(['1', '2']);
  });

  test('goes on after a worker restart, past nine events', async () => {
    const nodeIds = Array.from({ length: 12 }, (_unused, eventIndex) => `${eventIndex}`);

    await (await loadOutbox()).append(nodeIds.map(removedEvent));

    fakeChrome.stopWorker();

    const outbox = await loadOutbox();

    await outbox.append([removedEvent('last')]);

    expect(await readNodeIds(outbox)).toEqual([...nodeIds, 'last']);
  });

  test('goes on after storage failed to answer once', async () => {
    vi.spyOn(chrome.storage.local, 'get').mockRejectedValueOnce(new Error('Storage is busy.'));

    const outbox = await loadOutbox();

    await outbox.append([removedEvent('1')]);

    expect(await readNodeIds(outbox)).toEqual(['1']);
  });

  test('reads in order, however Chrome lists the keys', async () => {
    await chrome.storage.local.set({ 'outbox:000000000010': removedEvent('10') });
    await chrome.storage.local.set({ 'outbox:000000000009': removedEvent('9') });

    expect(await readNodeIds(await loadOutbox())).toEqual(['9', '10']);
  });

  test('removes only the entries it is given, and new ones still come last', async () => {
    const outbox = await loadOutbox();

    await outbox.append([removedEvent('1'), removedEvent('2'), removedEvent('3')]);

    await outbox.remove(await outbox.readOldest(2));

    await outbox.append([removedEvent('4')]);

    expect(await readNodeIds(outbox)).toEqual(['3', '4']);
  });

  test('drops unreadable entries and keeps the others', async () => {
    const outbox = await loadOutbox();

    await outbox.append([removedEvent('1')]);

    await chrome.storage.local.set({ 'outbox:000000000000': { type: 'exploded' } });

    expect(await readNodeIds(outbox)).toEqual(['1']);
    expect(Object.keys(await chrome.storage.local.get(null))).toHaveLength(1);
  });

  test('clearing it leaves other values alone', async () => {
    const outbox = await loadOutbox();

    await outbox.append([removedEvent('1')]);

    await (await loadOpCursor()).set(7);

    await outbox.clear();

    expect(await readNodeIds(outbox)).toEqual([]);
    expect(await (await loadOpCursor()).get()).toBe(7);
  });
});
