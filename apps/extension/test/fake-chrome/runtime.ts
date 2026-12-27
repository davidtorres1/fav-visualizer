interface MessageSender {
  url: string;
  tab?: { id: number };
}

type MessageListener = (message: unknown, sender: MessageSender, sendResponse: (reply: unknown) => void) => unknown;

const EXTENSION_ORIGIN = 'chrome-extension://fav';

/** The part of `chrome.runtime` that the extension uses: messages and its own manifest. */
export function createFakeRuntime() {
  const messageListeners = new Set<MessageListener>();

  function deliverMessage(message: unknown, sender: MessageSender): Promise<unknown> {
    if (messageListeners.size === 0) {
      return Promise.reject(new Error('Could not establish connection. Receiving end does not exist.'));
    }

    return new Promise((resolve) => {
      // Messages travel as JSON.
      const sentMessage = JSON.parse(JSON.stringify(message)) as unknown;

      const willReply = [...messageListeners].map((listener) => listener(sentMessage, sender, resolve));

      // `true` means that the reply comes later.
      if (!willReply.includes(true)) {
        resolve(undefined);
      }
    });
  }

  return {
    /** From a script of the extension in a web page. */
    sendFromTab: (tabId: number, message: unknown) =>
      deliverMessage(message, { url: 'https://x.com/i/bookmarks', tab: { id: tabId } }),

    runtimeApi: {
      getManifest: () => ({ version: '0.1.0' }),

      getURL: (path: string) => `${EXTENSION_ORIGIN}/${path}`,

      onMessage: {
        addListener: (listener: MessageListener) => void messageListeners.add(listener),
        removeListener: (listener: MessageListener) => void messageListeners.delete(listener),
      },

      sendMessage: (message: unknown) => deliverMessage(message, { url: `${EXTENSION_ORIGIN}/popup.html` }),
    },

    removeAllListeners: () => {
      messageListeners.clear();
    },
  };
}
