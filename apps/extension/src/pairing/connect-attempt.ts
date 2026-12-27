import { Type, type Static } from 'typebox';
import { createStoredValue } from '../storage/stored-value.ts';

const ConnectAttempt = Type.Object({ startedAt: Type.Number(), errorMessage: Type.Optional(Type.String()) });
type ConnectAttempt = Static<typeof ConnectAttempt>;

/** The last try to connect, unless it worked. Stored, because the popup can close and open again meanwhile. */
export const storedConnectAttempt = createStoredValue(
  'connectAttempt',
  Type.Union([Type.Null(), ConnectAttempt]),
  null,
);

/** Longer than the request can take. After that, the worker must have stopped. */
const MAX_CONNECT_MS = 30_000;

/** Later, an old error would only confuse. */
const ERROR_SHOWN_MS = 5 * 60_000;

/** How long the attempt can still take, or 0 if none is running. */
export function remainingConnectMs(connectAttempt: ConnectAttempt | null): number {
  if (connectAttempt === null || connectAttempt.errorMessage !== undefined) {
    return 0;
  }

  return Math.max(0, connectAttempt.startedAt + MAX_CONNECT_MS - Date.now());
}

export function recentConnectError(connectAttempt: ConnectAttempt | null): string | null {
  const isRecent = connectAttempt !== null && Date.now() - connectAttempt.startedAt < ERROR_SHOWN_MS;

  return isRecent ? (connectAttempt.errorMessage ?? null) : null;
}

/** Runs one attempt at a time: two codes at once would leave a browser nobody uses in the web app. */
export function createConnectAttempts() {
  let isConnecting = false;

  return {
    async run(connect: () => Promise<void>): Promise<void> {
      if (isConnecting) {
        throw new Error('This browser is already connecting. Wait a moment.');
      }

      isConnecting = true;

      const startedAt = Date.now();

      try {
        await storedConnectAttempt.set({ startedAt });

        await connect();

        await storedConnectAttempt.clear();
      } catch (connectError) {
        await storedConnectAttempt.set({
          startedAt,
          errorMessage: connectError instanceof Error ? connectError.message : String(connectError),
        });

        throw connectError;
      } finally {
        isConnecting = false;
      }
    },
  };
}
