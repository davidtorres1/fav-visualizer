import { Value } from 'typebox/value';
import { CapturedResponse, SCROLL_MESSAGE } from './page-messages.ts';
import type { BookmarksPage, PageEvent } from './runner.ts';

const BOOKMARKS_URL = 'https://x.com/i/bookmarks';

const BOOKMARKS_PATH = '/i/bookmarks';

/** Where X sends those who aren't signed in. */
const LOGIN_PATHS = /^\/(?:$|login|logout|i\/flow\/|account\/access)/;

export const X_HOST_PERMISSION = 'https://x.com/*';

// Built by the entrypoints in wxt.config.ts.
const PAGE_SCRIPTS = [
  { id: 'x-page-capture', js: ['x-page-capture.js'], world: 'MAIN' },
  { id: 'x-page-relay', js: ['x-page-relay.js'], world: 'ISOLATED' },
] as const;

/** Opens X's bookmarks in a tab behind the current one, with the scripts that copy what it loads. */
export async function openBookmarksTab(): Promise<BookmarksPage> {
  const waitingEvents: { tabId: number; pageEvent: PageEvent }[] = [];

  let wakeUp = () => {};

  const addEvent = (tabId: number | undefined, pageEvent: PageEvent) => {
    if (tabId !== undefined) {
      waitingEvents.push({ tabId, pageEvent });

      wakeUp();
    }
  };

  const onMessage = (message: unknown, { tab }: chrome.runtime.MessageSender) => {
    if (Value.Check(CapturedResponse, message)) {
      addEvent(tab?.id, { type: 'response', capturedResponse: message });
    }
  };

  const onRemoved = (tabId: number) => {
    addEvent(tabId, { type: 'closed' });
  };

  const onUpdated = (tabId: number, { url }: { url?: string }) => {
    const pathname = url === undefined ? BOOKMARKS_PATH : new URL(url).pathname;

    if (!pathname.startsWith(BOOKMARKS_PATH)) {
      addEvent(tabId, { type: LOGIN_PATHS.test(pathname) ? 'login' : 'left' });
    }
  };

  const stopListening = async () => {
    chrome.runtime.onMessage.removeListener(onMessage);
    chrome.tabs.onRemoved.removeListener(onRemoved);
    chrome.tabs.onUpdated.removeListener(onUpdated);

    await removePageScripts();
  };

  // Before the tab opens, so that nothing it does is missed.
  chrome.runtime.onMessage.addListener(onMessage);
  chrome.tabs.onRemoved.addListener(onRemoved);
  chrome.tabs.onUpdated.addListener(onUpdated);

  let bookmarksTabId: number | undefined;

  try {
    await removePageScripts();

    await chrome.scripting.registerContentScripts(
      PAGE_SCRIPTS.map(({ id, js, world }) => ({
        id,
        js: [...js],
        world,
        matches: [X_HOST_PERMISSION],
        runAt: 'document_start',
        persistAcrossSessions: false,
      })),
    );

    bookmarksTabId = (await chrome.tabs.create({ url: BOOKMARKS_URL, active: false })).id;
  } catch (openError) {
    await stopListening();

    throw openError;
  }

  const takeEvent = (): PageEvent | undefined => {
    // From other tabs at X, which run the scripts too.
    const ownEvents = waitingEvents.filter(({ tabId }) => tabId === bookmarksTabId);

    waitingEvents.splice(0, waitingEvents.length, ...ownEvents);

    return waitingEvents.shift()?.pageEvent;
  };

  return {
    async nextEvent(maxWaitMs) {
      const deadline = Date.now() + maxWaitMs;

      for (;;) {
        const pageEvent = takeEvent();

        const remainingMs = deadline - Date.now();

        if (pageEvent) {
          return pageEvent;
        }

        if (remainingMs <= 0) {
          return { type: 'quiet' };
        }

        await new Promise<void>((resolve) => {
          const waitTimer = setTimeout(resolve, remainingMs);

          wakeUp = () => {
            clearTimeout(waitTimer);

            resolve();
          };
        });
      }
    },

    async scroll() {
      // While the page loads, nobody listens yet.
      await chrome.tabs.sendMessage(bookmarksTabId!, SCROLL_MESSAGE).catch(() => undefined);
    },

    async close() {
      await stopListening();

      await chrome.tabs.remove(bookmarksTabId!).catch(() => undefined);
    },
  };
}

/** Also those of a run that a stopped worker left behind. */
export async function removePageScripts(): Promise<void> {
  const ownScriptIds: string[] = PAGE_SCRIPTS.map(({ id }) => id);

  const leftScripts = await chrome.scripting.getRegisteredContentScripts({ ids: ownScriptIds });

  if (leftScripts.length > 0) {
    await chrome.scripting.unregisterContentScripts({ ids: leftScripts.map(({ id }) => id) });
  }
}
