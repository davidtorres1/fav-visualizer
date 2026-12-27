import { createFakeEvent } from './fake-event.ts';

interface Permissions {
  origins: string[];
}

/** `chrome.permissions` for optional sites. The user allows what's asked, until a test says otherwise. */
export function createFakePermissions() {
  const allowedOrigins = new Set<string>();

  const onAdded = createFakeEvent<[Permissions]>();

  const onRemoved = createFakeEvent<[Permissions]>();

  let doesUserAllow = true;

  return {
    denyRequests: () => {
      doesUserAllow = false;
    },

    permissionsApi: {
      onAdded,
      onRemoved,

      contains: async ({ origins }: Permissions) => Promise.resolve(origins.every((origin) => allowedOrigins.has(origin))),

      request: async ({ origins }: Permissions) => {
        if (doesUserAllow) {
          for (const origin of origins) {
            allowedOrigins.add(origin);
          }

          onAdded.emit({ origins });
        }

        return Promise.resolve(doesUserAllow);
      },

      remove: async ({ origins }: Permissions) => {
        for (const origin of origins) {
          allowedOrigins.delete(origin);
        }

        onRemoved.emit({ origins });

        return Promise.resolve(true);
      },
    },

    removeAllListeners: () => {
      onAdded.removeAllListeners();

      onRemoved.removeAllListeners();
    },
  };
}
