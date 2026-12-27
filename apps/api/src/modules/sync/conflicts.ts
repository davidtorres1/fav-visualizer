/**
 * The conflict rules of TD §3.1 as pure functions: they decide, the sync
 * service acts. Rule 5 (removing a node that's already gone) lives in the
 * extension and the ack route.
 */

/** What the rules need to know about the bookmark an event is about. */
export type BookmarkState =
  | { status: 'active' }
  | { status: 'trashed'; trashedAt: Date; trashReason: 'user' | 'cleanup' | 'source_removed' };

export type IncomingEvent = { type: 'created'; dateAdded: Date } | { type: 'changed' | 'moved' | 'removed' };

/**
 * - `apply`: do what the event says;
 * - `restore`: take the bookmark out of the trash, then apply;
 * - `ignore`: the app's delete wins.
 */
export type EventDecision = 'apply' | 'restore' | 'ignore';

/** Rules 1 and 2. `bookmarkState` is null when no bookmark has the event's URL yet. */
export function decideEvent(incomingEvent: IncomingEvent, bookmarkState: BookmarkState | null): EventDecision {
  // A node that is gone is gone, whatever happened to its bookmark.
  if (bookmarkState?.status !== 'trashed' || incomingEvent.type === 'removed') {
    return 'apply';
  }

  if (incomingEvent.type !== 'created') {
    return 'ignore';
  }

  // Nobody deleted it in the app: it was trashed because no source had a copy
  // left (rule 3), and now one does.
  if (bookmarkState.trashReason === 'source_removed') {
    return 'restore';
  }

  // Only a copy added after the delete is a wish to have it back. An older one
  // is a browser that was offline when the bookmark was deleted.
  return incomingEvent.dateAdded > bookmarkState.trashedAt ? 'restore' : 'ignore';
}

/**
 * Rule 3: a bookmark goes to the trash when no source has a copy of it anymore.
 * Only for active bookmarks: one already trashed keeps its reason, or an old
 * copy could bring back what the user deleted.
 */
export function decideAfterRemoval(remainingPlacements: number): 'keep' | 'trash' {
  return remainingPlacements > 0 ? 'keep' : 'trash';
}

/**
 * Rule 4: whether a browser's title edit wins, by the time of the change.
 * `titleUpdatedAt` is the bookmark's last title edit, in the app or in any
 * browser: null when nobody edited it yet.
 */
export function decideTitle(eventOccurredAt: Date, titleUpdatedAt: Date | null): 'event' | 'current' {
  return titleUpdatedAt === null || eventOccurredAt > titleUpdatedAt ? 'event' : 'current';
}
