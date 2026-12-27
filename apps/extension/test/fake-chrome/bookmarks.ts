import { createFakeEvent } from './fake-event.ts';

export interface FakeBookmarkNode {
  id: string;
  parentId?: string;
  index?: number;
  title: string;
  /** Missing on folders. */
  url?: string;
  dateAdded?: number;
  children?: FakeBookmarkNode[];
}

interface StoredNode {
  id: string;
  parentId: string | null;
  title: string;
  url?: string;
  dateAdded: number;
  /** Ids in order; folders only. */
  childIds?: string[];
}

export interface CreateDetails {
  parentId?: string;
  index?: number;
  title?: string;
  url?: string;
}

const ROOT_ID = '0';

const BOOKMARKS_BAR_ID = '1';

const OTHER_BOOKMARKS_ID = '2';

const MISSING_NODE = "Can't find bookmark for id.";

const MISSING_PARENT = "Can't find parent bookmark for id.";

/**
 * An in-memory `chrome.bookmarks`. Payloads, defaults and error messages are
 * copied from what Chrome 155 does; fields the extension never reads are left out.
 */
export function createFakeBookmarks() {
  const nodesById = new Map<string, StoredNode>();

  const addFixedFolder = (id: string, parentId: string | null, title: string, childIds: string[]) => {
    nodesById.set(id, { id, parentId, title, dateAdded: Date.now(), childIds });
  };

  addFixedFolder(ROOT_ID, null, '', [BOOKMARKS_BAR_ID, OTHER_BOOKMARKS_ID]);

  addFixedFolder(BOOKMARKS_BAR_ID, ROOT_ID, 'Bookmarks bar', []);

  addFixedFolder(OTHER_BOOKMARKS_ID, ROOT_ID, 'Other bookmarks', []);

  // Chrome also keeps some ids for itself.
  let nextId = 5;

  const events = {
    onCreated: createFakeEvent<[id: string, node: FakeBookmarkNode]>(),
    onChanged: createFakeEvent<[id: string, changeInfo: { title: string; url?: string }]>(),
    onMoved: createFakeEvent<
      [id: string, moveInfo: { parentId: string; index: number; oldParentId: string; oldIndex: number }]
    >(),
    onRemoved: createFakeEvent<[id: string, removeInfo: { parentId: string; index: number; node: FakeBookmarkNode }]>(),
    onImportBegan: createFakeEvent<[]>(),
    onImportEnded: createFakeEvent<[]>(),
  };

  function findNode(id: string, missingMessage = MISSING_NODE): StoredNode {
    if (!/^\d+$/.test(id)) {
      throw new Error('Bookmark id is invalid.');
    }

    const storedNode = nodesById.get(id);

    if (!storedNode) {
      throw new Error(missingMessage);
    }

    return storedNode;
  }

  function findFolder(id: string): StoredNode & { childIds: string[] } {
    const storedNode = findNode(id, MISSING_PARENT);

    if (!storedNode.childIds) {
      throw new Error("Parameter 'parentId' does not specify a folder.");
    }

    return storedNode as StoredNode & { childIds: string[] };
  }

  function findEditableNode(id: string, missingMessage?: string): StoredNode & { parentId: string } {
    const storedNode = findNode(id, missingMessage);

    if (storedNode.parentId === null || storedNode.parentId === ROOT_ID) {
      throw new Error("Can't modify the root bookmark folders.");
    }

    return storedNode as StoredNode & { parentId: string };
  }

  function toNode(storedNode: StoredNode, { withChildren }: { withChildren: boolean }): FakeBookmarkNode {
    const { id, parentId, title, url, dateAdded, childIds } = storedNode;

    return {
      id,
      ...(parentId === null ? {} : { parentId, index: findFolder(parentId).childIds.indexOf(id) }),
      title,
      ...(url === undefined ? {} : { url }),
      dateAdded,
      ...(withChildren && childIds
        ? { children: childIds.map((childId) => toNode(findNode(childId), { withChildren })) }
        : {}),
    };
  }

  /** Where to insert: at the end by default. */
  function checkIndex({ childIds }: { childIds: string[] }, index = childIds.length): number {
    if (index < 0 || index > childIds.length) {
      throw new Error('Index out of bounds.');
    }

    return index;
  }

  function detachNode(id: string, parentId: string): number {
    const { childIds } = findFolder(parentId);

    const oldIndex = childIds.indexOf(id);

    childIds.splice(oldIndex, 1);

    return oldIndex;
  }

  function forgetSubtree(storedNode: StoredNode) {
    for (const childId of storedNode.childIds ?? []) {
      forgetSubtree(findNode(childId));
    }

    nodesById.delete(storedNode.id);
  }

  function removeSubtree(storedNode: StoredNode & { parentId: string }) {
    const { id, parentId } = storedNode;

    const removedNode = toNode(storedNode, { withChildren: true });

    // Chrome leaves these two out of the removed node itself, but not of its children.
    delete removedNode.parentId;
    delete removedNode.index;

    const oldIndex = detachNode(id, parentId);

    forgetSubtree(storedNode);

    // One event, also for a folder with bookmarks in it.
    events.onRemoved.emit(id, { parentId, index: oldIndex, node: removedNode });
  }

  // `async` so that a problem rejects, as in Chrome, instead of throwing.
  /* eslint-disable @typescript-eslint/require-await */
  const bookmarksApi = {
    ...events,

    async getTree(): Promise<FakeBookmarkNode[]> {
      return [toNode(findNode(ROOT_ID), { withChildren: true })];
    },

    async getSubTree(id: string): Promise<FakeBookmarkNode[]> {
      return [toNode(findNode(id), { withChildren: true })];
    },

    async get(idOrIds: string | string[]): Promise<FakeBookmarkNode[]> {
      return [idOrIds].flat().map((id) => toNode(findNode(id), { withChildren: false }));
    },

    /** Only by exact title, which is all the extension looks for. */
    async search({ title }: { title: string }): Promise<FakeBookmarkNode[]> {
      return [...nodesById.values()]
        .filter((storedNode) => storedNode.parentId !== null && storedNode.title === title)
        .map((storedNode) => toNode(storedNode, { withChildren: false }));
    },

    async getChildren(id: string): Promise<FakeBookmarkNode[]> {
      return (findNode(id).childIds ?? []).map((childId) => toNode(findNode(childId), { withChildren: false }));
    },

    async create({ parentId = OTHER_BOOKMARKS_ID, index, title = '', url }: CreateDetails): Promise<FakeBookmarkNode> {
      const parentFolder = findFolder(parentId);

      if (parentId === ROOT_ID) {
        throw new Error("Can't modify the root bookmark folders.");
      }

      const newIndex = checkIndex(parentFolder, index);

      const id = String(nextId++);

      const storedNode: StoredNode = {
        id,
        parentId,
        title,
        dateAdded: Date.now(),
        ...(url === undefined ? { childIds: [] } : { url: toStoredUrl(url) }),
      };

      nodesById.set(id, storedNode);

      parentFolder.childIds.splice(newIndex, 0, id);

      const createdNode = toNode(storedNode, { withChildren: false });

      events.onCreated.emit(id, createdNode);

      return createdNode;
    },

    async update(id: string, { title, url }: { title?: string; url?: string }): Promise<FakeBookmarkNode> {
      const storedNode = findEditableNode(id, MISSING_PARENT);

      if (url !== undefined && storedNode.childIds) {
        throw new Error("Can't set URL of a bookmark folder.");
      }

      const newTitle = title ?? storedNode.title;

      const newUrl = url === undefined ? storedNode.url : toStoredUrl(url);

      const emitChanged = () => {
        events.onChanged.emit(id, {
          title: storedNode.title,
          ...(storedNode.url === undefined ? {} : { url: storedNode.url }),
        });
      };

      // One event for the title and one for the URL, and none for what stays the same.
      if (newTitle !== storedNode.title) {
        storedNode.title = newTitle;

        emitChanged();
      }

      if (newUrl !== undefined && newUrl !== storedNode.url) {
        storedNode.url = newUrl;

        emitChanged();
      }

      return toNode(storedNode, { withChildren: false });
    },

    async move(id: string, { parentId, index }: { parentId?: string; index?: number }): Promise<FakeBookmarkNode> {
      const storedNode = findEditableNode(id);

      const oldParentId = storedNode.parentId;

      const newParent = findFolder(parentId ?? oldParentId);

      if (newParent.id === ROOT_ID) {
        throw new Error("Can't modify the root bookmark folders.");
      }

      for (let ancestor: StoredNode | undefined = newParent; ancestor; ancestor = nodesById.get(ancestor.parentId ?? '')) {
        if (ancestor.id === id) {
          throw new Error("Can't move a folder to itself or its descendant.");
        }
      }

      const wantedIndex = checkIndex(newParent, index);

      const oldIndex = detachNode(id, oldParentId);

      // Chrome counts the index as if the node were still in its old place.
      const newIndex = newParent.id === oldParentId && wantedIndex > oldIndex ? wantedIndex - 1 : wantedIndex;

      newParent.childIds.splice(newIndex, 0, id);

      storedNode.parentId = newParent.id;

      if (newParent.id !== oldParentId || newIndex !== oldIndex) {
        events.onMoved.emit(id, { parentId: newParent.id, index: newIndex, oldParentId, oldIndex });
      }

      return toNode(storedNode, { withChildren: false });
    },

    async remove(id: string): Promise<void> {
      const storedNode = findEditableNode(id);

      if (storedNode.childIds && storedNode.childIds.length > 0) {
        throw new Error("Can't remove non-empty folder (use recursive to force).");
      }

      removeSubtree(storedNode);
    },

    async removeTree(id: string): Promise<void> {
      removeSubtree(findEditableNode(id));
    },
  };
  /* eslint-enable @typescript-eslint/require-await */

  return {
    bookmarksApi,

    /** What Chrome does when the user imports a file or another browser's bookmarks. */
    importBookmarks: async (importedBookmarks: CreateDetails[]) => {
      events.onImportBegan.emit();

      for (const importedBookmark of importedBookmarks) {
        await bookmarksApi.create(importedBookmark);
      }

      events.onImportEnded.emit();
    },

    removeAllListeners: () => {
      for (const event of Object.values(events)) {
        event.removeAllListeners();
      }
    },
  };
}

/** Chrome stores the parsed form: `https://a.example` becomes `https://a.example/`. */
function toStoredUrl(url: string): string {
  if (!URL.canParse(url)) {
    throw new Error('Invalid URL.');
  }

  return new URL(url).href;
}
