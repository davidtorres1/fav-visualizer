import { createFakeEvent } from './fake-event.ts';

interface FakeTab {
  id: number;
  url: string;
  active: boolean;
}

interface FakeContentScript {
  id: string;
  js: string[];
  world: string;
  matches: string[];
}

/** The part of `chrome.tabs` and `chrome.scripting` that the extension uses. Pages don't run: tests play them. */
export function createFakeTabs() {
  const openTabs = new Map<number, FakeTab>();

  const contentScripts = new Map<string, FakeContentScript>();

  const messagesToTabs: { tabId: number; message: unknown }[] = [];

  const onRemoved = createFakeEvent<[tabId: number]>();

  const onUpdated = createFakeEvent<[tabId: number, changeInfo: { url?: string }]>();

  let lastTabId = 100;

  return {
    openTabs,
    contentScripts,
    messagesToTabs,

    /** The user, or the page itself, goes to another address. */
    navigateTab: (tabId: number, url: string) => {
      openTabs.get(tabId)!.url = url;

      onUpdated.emit(tabId, { url });
    },

    tabsApi: {
      onRemoved,
      onUpdated,

      create: async ({ url, active }: { url: string; active: boolean }) => {
        const newTab = { id: ++lastTabId, url, active };

        openTabs.set(newTab.id, newTab);

        return Promise.resolve({ ...newTab });
      },

      remove: async (tabId: number) => {
        if (!openTabs.delete(tabId)) {
          throw new Error(`No tab with id: ${tabId}.`);
        }

        onRemoved.emit(tabId);

        return Promise.resolve();
      },

      sendMessage: async (tabId: number, message: unknown) => {
        messagesToTabs.push({ tabId, message });

        return Promise.resolve();
      },
    },

    scriptingApi: {
      registerContentScripts: async (newScripts: FakeContentScript[]) => {
        for (const newScript of newScripts) {
          if (contentScripts.has(newScript.id)) {
            throw new Error(`Duplicate script ID '${newScript.id}'`);
          }

          contentScripts.set(newScript.id, newScript);
        }

        return Promise.resolve();
      },

      getRegisteredContentScripts: async ({ ids }: { ids: string[] }) =>
        Promise.resolve([...contentScripts.values()].filter(({ id }) => ids.includes(id))),

      unregisterContentScripts: async ({ ids }: { ids: string[] }) => {
        for (const scriptId of ids) {
          contentScripts.delete(scriptId);
        }

        return Promise.resolve();
      },
    },

    removeAllListeners: () => {
      onRemoved.removeAllListeners();

      onUpdated.removeAllListeners();
    },
  };
}
