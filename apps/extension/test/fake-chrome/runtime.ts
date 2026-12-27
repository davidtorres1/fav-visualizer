type MessageListener = (message: unknown, sender: object, sendResponse: (reply: unknown) => void) => unknown;

/** The part of `chrome.runtime` that the extension uses: messages and its own manifest. */
export function createFakeRuntime() {
  const messageListeners = new Set<MessageListener>();

  return {
    runtimeApi: {
      getManifest: () => ({ version: '0.1.0' }),

      onMessage: {
        addListener: (listener: MessageListener) => void messageListeners.add(listener),
        removeListener: (listener: MessageListener) => void messageListeners.delete(listener),
      },

      sendMessage: (message: unknown): Promise<unknown> => {
        if (messageListeners.size === 0) {
          return Promise.reject(new Error('Could not establish connection. Receiving end does not exist.'));
        }

        return new Promise((resolve) => {
          // Messages travel as JSON.
          const sentMessage = JSON.parse(JSON.stringify(message)) as unknown;

          const willReply = [...messageListeners].map((listener) => listener(sentMessage, {}, resolve));

          // `true` means that the reply comes later.
          if (!willReply.includes(true)) {
            resolve(undefined);
          }
        });
      },
    },

    removeAllListeners: () => {
      messageListeners.clear();
    },
  };
}
