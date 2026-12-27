import type { Op, OpResult, SnapshotNode, SyncEvent } from '@fav/shared';
import type { App } from '../../src/app.ts';
import type { FakeClock } from '../../src/lib/clock.ts';
import type { SeededDevice } from './seed.ts';
import { createSimDevice } from './sim-device.ts';

/** Its paths by node id. The app folder is where ops without a folder go. */
const FOLDERS: Record<string, string[]> = {
  '1': ['Bookmarks bar'],
  '2': ['Other bookmarks'],
  '3': ['Other bookmarks', 'fav-visualizer'],
};

const APP_FOLDER_ID = '3';

/**
 * A browser with real bookmarks and an extension that behaves (TD §3.1): changes
 * go to an outbox, and `sync` sends that, then does what the app asks for. While
 * it doesn't sync, it's offline.
 */
export function createSimBrowser(testApp: { app: App; clock: FakeClock }, seededDevice: SeededDevice) {
  const { clock } = testApp;

  const simDevice = createSimDevice(testApp, seededDevice);

  const nodes = new Map<string, SnapshotNode>();

  let outbox: SyncEvent[] = [];

  let nextNodeId = 100;

  function addNode(url: string, title: string, parentNodeId: string): SnapshotNode {
    const newNode = simDevice.node({
      nodeId: String(nextNodeId++),
      url,
      title,
      parentNodeId,
      folderPath: FOLDERS[parentNodeId]!,
    });

    nodes.set(newNode.nodeId, newNode);

    return newNode;
  }

  function findNodeId(url: string): string {
    const matchingNode = [...nodes.values()].find((node) => node.url === url);

    if (!matchingNode) {
      throw new Error(`The browser has no ${url}`);
    }

    return matchingNode.nodeId;
  }

  function applyOp(op: Op): OpResult {
    if (op.type === 'create') {
      const parentNodeId = op.parentNodeId !== undefined && op.parentNodeId in FOLDERS ? op.parentNodeId : APP_FOLDER_ID;

      const newNode = addNode(op.url, op.title, parentNodeId);

      outbox.push(simDevice.created({ ...newNode, originOpId: op.id }));

      return { opId: op.id, status: 'applied', nodeId: newNode.nodeId };
    }

    const node = nodes.get(op.nodeId);

    if (!node) {
      return { opId: op.id, status: 'skipped' };
    }

    if (op.type === 'remove') {
      nodes.delete(op.nodeId);
    } else {
      nodes.set(op.nodeId, { ...node, title: op.title });
    }

    return { opId: op.id, status: 'applied' };
  }

  /** Changes a node, and reports all of it, as the extension does. */
  function editNode(url: string, changedFields: Partial<SnapshotNode>) {
    clock.advance(1_000);

    const editedNode = { ...nodes.get(findNodeId(url))!, ...changedFields };

    nodes.set(editedNode.nodeId, editedNode);

    outbox.push(simDevice.changed(editedNode));
  }

  const simBrowser = {
    ...simDevice,

    ...seededDevice,

    /** Every node as [url, title, folder id], in a fixed order. */
    listNodes: () => [...nodes.values()].map(({ url, title, parentNodeId }) => [url, title, parentNodeId]).sort(),

    nodeIds: () => [...nodes.keys()].sort(),

    /** What the user does in the browser. Later than whatever happened before. */
    add(url: string, title = 'A bookmark', parentNodeId = '1') {
      clock.advance(1_000);

      const newNode = addNode(url, title, parentNodeId);

      outbox.push(simDevice.created(newNode));
    },

    rename(url: string, title: string) {
      editNode(url, { title });
    },

    changeUrl(oldUrl: string, url: string) {
      editNode(oldUrl, { url });
    },

    move(url: string, parentNodeId: string) {
      clock.advance(1_000);

      const movedNode = { ...nodes.get(findNodeId(url))!, parentNodeId, folderPath: FOLDERS[parentNodeId]! };

      nodes.set(movedNode.nodeId, movedNode);

      outbox.push(
        simDevice.moved({ nodeId: movedNode.nodeId, parentNodeId, folderPath: movedNode.folderPath }),
      );
    },

    delete(url: string) {
      clock.advance(1_000);

      const nodeId = findNodeId(url);

      nodes.delete(nodeId);

      outbox.push(simDevice.removed({ nodeId }));
    },

    /** Forgets the outbox, as when the extension's storage was lost. Only a snapshot can tell now. */
    loseOutbox() {
      outbox = [];
    },

    async flushOutbox() {
      const waitingEvents = outbox;

      outbox = [];

      if (waitingEvents.length > 0) {
        await simDevice.sendEvents(...waitingEvents);
      }
    },

    /** Without an ack yet: the results to pass to `ackOps`. */
    async applyWaitingOps(): Promise<OpResult[]> {
      return (await simDevice.pullOps()).ops.map(applyOp);
    },

    async takeSnapshot() {
      await simBrowser.flushOutbox();

      return simDevice.sendSnapshot([...nodes.values()]);
    },

    /** Until there is nothing left to send or to do. */
    async sync() {
      for (let round = 0; round < 20; round++) {
        await simBrowser.flushOutbox();

        const opResults = await simBrowser.applyWaitingOps();

        if (opResults.length === 0) {
          return;
        }

        await simDevice.ackOps(...opResults);
      }

      throw new Error('The browser and the app keep correcting each other');
    },
  };

  return simBrowser;
}

export type SimBrowser = ReturnType<typeof createSimBrowser>;
