export type EchoGuard = ReturnType<typeof createEchoGuard>;

/**
 * Tells the user's bookmark changes from those the extension makes itself for the
 * app (TD §3.1 "Echo guard"). Create it once per worker.
 */
export function createEchoGuard() {
  const expectedEchoes = new Set<string>();

  const originOpIds = new Map<string, number>();

  let lastCreation: Promise<unknown> = Promise.resolve();

  /** The echo can come before or after `change` resolves, or not at all if it fails. */
  async function expectEcho<ChangeResult>(echoKey: string, change: () => Promise<ChangeResult>): Promise<ChangeResult> {
    expectedEchoes.add(echoKey);

    try {
      return await change();
    } catch (changeError) {
      expectedEchoes.delete(echoKey);

      throw changeError;
    }
  }

  return {
    /** Runs `create`, and remembers that its node came from the op. */
    async create(opId: number, create: () => Promise<chrome.bookmarks.BookmarkTreeNode>) {
      const creation = create();

      lastCreation = creation.catch(() => undefined);

      const createdNode = await creation;

      originOpIds.set(createdNode.id, opId);

      return createdNode;
    },

    async remove(nodeId: string, remove: () => Promise<void>) {
      await expectEcho(removedKey(nodeId), remove);
    },

    async rename(nodeId: string, title: string, rename: () => Promise<chrome.bookmarks.BookmarkTreeNode>) {
      const renamedNode = await expectEcho(renamedKey(nodeId, title), rename);

      // Chrome changed the title a little, so the event doesn't match and isn't dropped.
      if (renamedNode.title !== title) {
        expectedEchoes.delete(renamedKey(nodeId, title));
      }
    },

    /** The `create` op that made a node, if any. Waits for one being made, whose id isn't known yet. */
    async takeOriginOpId(nodeId: string): Promise<number | undefined> {
      await lastCreation;

      // `create` continues after the same promise, and has to be first.
      await Promise.resolve();

      const originOpId = originOpIds.get(nodeId);

      originOpIds.delete(nodeId);

      return originOpId;
    },

    /** Whether this event is an echo. True only once for each change. */
    takeRemoved: (nodeId: string) => expectedEchoes.delete(removedKey(nodeId)),

    takeRenamed: (nodeId: string, title: string) => expectedEchoes.delete(renamedKey(nodeId, title)),
  };
}

const removedKey = (nodeId: string) => `removed:${nodeId}`;

const renamedKey = (nodeId: string, title: string) => `renamed:${nodeId}:${title}`;
