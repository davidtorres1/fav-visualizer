export type Listener<EventArgs extends unknown[]> = (...eventArgs: EventArgs) => unknown;

/** A `chrome.*` event, plus `emit` and a way to forget the listeners. */
export function createFakeEvent<EventArgs extends unknown[]>() {
  const listeners = new Set<Listener<EventArgs>>();

  return {
    addListener: (listener: Listener<EventArgs>) => void listeners.add(listener),
    removeListener: (listener: Listener<EventArgs>) => void listeners.delete(listener),
    hasListener: (listener: Listener<EventArgs>) => listeners.has(listener),
    hasListeners: () => listeners.size > 0,
    /** Each listener gets its own copy, as in Chrome. */
    emit: (...eventArgs: EventArgs) => {
      // A copy: listeners added or removed meanwhile only count for the next event.
      for (const listener of [...listeners]) {
        try {
          listener(...structuredClone(eventArgs));
        } catch (listenerError) {
          // Chrome only reports it, and goes on. Unhandled, it fails the test run.
          void Promise.reject(listenerError as Error);
        }
      }
    },
    removeAllListeners: () => {
      listeners.clear();
    },
  };
}
