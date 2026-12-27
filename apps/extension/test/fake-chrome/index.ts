import { vi } from 'vitest';
import { createFakeAlarms } from './alarms.ts';
import { createFakeBookmarks } from './bookmarks.ts';
import { createFakePermissions } from './permissions.ts';
import { createFakeRuntime } from './runtime.ts';
import { createFakeStorage } from './storage.ts';
import { createFakeTabs } from './tabs.ts';
import { createFakeWebSockets } from './web-socket.ts';

export type FakeChrome = ReturnType<typeof installFakeChrome>;

/** Puts a fresh fake browser in the global `chrome`, until the end of the test. */
export function installFakeChrome() {
  const { bookmarksApi, importBookmarks, ...fakeBookmarks } = createFakeBookmarks();

  const { storageApi, ...fakeStorage } = createFakeStorage();

  const { alarmsApi, fireAlarm, ...fakeAlarms } = createFakeAlarms();

  const { runtimeApi, sendFromTab, ...fakeRuntime } = createFakeRuntime();

  const { permissionsApi, denyRequests, ...fakePermissions } = createFakePermissions();

  const { tabsApi, scriptingApi, ...fakeTabs } = createFakeTabs();

  vi.stubGlobal('chrome', {
    bookmarks: bookmarksApi,
    storage: storageApi,
    alarms: alarmsApi,
    runtime: runtimeApi,
    tabs: tabsApi,
    scripting: scriptingApi,
    permissions: permissionsApi,
  });

  const { FakeWebSocket, openedSockets } = createFakeWebSockets();

  vi.stubGlobal('WebSocket', FakeWebSocket);

  return {
    /** Every WebSocket the worker made, oldest first. */
    openedSockets,
    bookmarks: bookmarksApi,
    storage: storageApi,
    alarms: alarmsApi,
    runtime: runtimeApi,
    importBookmarks,
    fireAlarm,
    sendFromTab,
    denyPermissionRequests: denyRequests,
    tabs: fakeTabs,

    /**
     * What's left when Chrome stops the service worker: bookmarks, storage and
     * alarms stay; listeners and module state are gone. Import the modules again after it.
     */
    stopWorker() {
      for (const fakeApi of [fakeBookmarks, fakeStorage, fakeAlarms, fakeRuntime, fakeTabs, fakePermissions]) {
        fakeApi.removeAllListeners();
      }

      vi.resetModules();
    },
  };
}
