import { vi } from 'vitest';
import { createFakeAlarms } from './alarms.ts';
import { createFakeBookmarks } from './bookmarks.ts';
import { createFakeStorage } from './storage.ts';

export type FakeChrome = ReturnType<typeof installFakeChrome>;

/** Puts a fresh fake browser in the global `chrome`, until the end of the test. */
export function installFakeChrome() {
  const { bookmarksApi, importBookmarks, ...fakeBookmarks } = createFakeBookmarks();

  const { storageApi, ...fakeStorage } = createFakeStorage();

  const { alarmsApi, fireAlarm, ...fakeAlarms } = createFakeAlarms();

  vi.stubGlobal('chrome', { bookmarks: bookmarksApi, storage: storageApi, alarms: alarmsApi });

  return {
    bookmarks: bookmarksApi,
    storage: storageApi,
    alarms: alarmsApi,
    importBookmarks,
    fireAlarm,

    /**
     * What's left when Chrome stops the service worker: bookmarks, storage and
     * alarms stay; listeners and module state are gone. Import the modules again after it.
     */
    stopWorker() {
      for (const fakeApi of [fakeBookmarks, fakeStorage, fakeAlarms]) {
        fakeApi.removeAllListeners();
      }

      vi.resetModules();
    },
  };
}
