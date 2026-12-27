import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  decideAfterRemoval,
  decideEvent,
  decideTitle,
  type BookmarkState,
  type EventDecision,
  type IncomingEvent,
} from './conflicts.ts';

const trashedAt = new Date('2026-12-20T10:00:00.000Z');
const justBefore = new Date(trashedAt.getTime() - 1);
const justAfter = new Date(trashedAt.getTime() + 1);

const activeBookmark: BookmarkState = { status: 'active' };
const trashedBookmark: BookmarkState = { status: 'trashed', trashedAt, trashReason: 'user' };
const cleanedUpBookmark: BookmarkState = { status: 'trashed', trashedAt, trashReason: 'cleanup' };
const orphanedBookmark: BookmarkState = { status: 'trashed', trashedAt, trashReason: 'source_removed' };

describe('decideEvent', () => {
  const eventCases: [
    description: string,
    incomingEvent: IncomingEvent,
    bookmarkState: BookmarkState | null,
    expectedDecision: EventDecision,
  ][] = [
    ['created, URL never seen', { type: 'created', dateAdded: justBefore }, null, 'apply'],
    ['created, bookmark active', { type: 'created', dateAdded: justBefore }, activeBookmark, 'apply'],
    ['created after the delete', { type: 'created', dateAdded: justAfter }, trashedBookmark, 'restore'],
    ['created at the same moment', { type: 'created', dateAdded: trashedAt }, trashedBookmark, 'ignore'],
    ['created before the delete', { type: 'created', dateAdded: justBefore }, trashedBookmark, 'ignore'],
    ['created before a cleanup', { type: 'created', dateAdded: justBefore }, cleanedUpBookmark, 'ignore'],
    ['older copy of one no source had left', { type: 'created', dateAdded: justBefore }, orphanedBookmark, 'restore'],
    ['changed, no source had it left', { type: 'changed' }, orphanedBookmark, 'ignore'],
    ['changed, bookmark active', { type: 'changed' }, activeBookmark, 'apply'],
    ['changed, bookmark trashed', { type: 'changed' }, trashedBookmark, 'ignore'],
    ['moved, bookmark active', { type: 'moved' }, activeBookmark, 'apply'],
    ['moved, bookmark trashed', { type: 'moved' }, trashedBookmark, 'ignore'],
    ['removed, bookmark active', { type: 'removed' }, activeBookmark, 'apply'],
    ['removed, bookmark trashed', { type: 'removed' }, trashedBookmark, 'apply'],
  ];

  for (const [description, incomingEvent, bookmarkState, expectedDecision] of eventCases) {
    test(`${description} → ${expectedDecision}`, () => {
      assert.equal(decideEvent(incomingEvent, bookmarkState), expectedDecision);
    });
  }
});

describe('decideAfterRemoval', () => {
  test('keeps a bookmark another copy still backs, and trashes one without copies', () => {
    assert.equal(decideAfterRemoval(2), 'keep');
    assert.equal(decideAfterRemoval(1), 'keep');
    assert.equal(decideAfterRemoval(0), 'trash');
  });
});

describe('decideTitle', () => {
  const titleUpdatedAt = new Date('2026-12-20T10:00:00.000Z');

  const titleCases: [
    description: string,
    eventOccurredAt: Date,
    lastEditedAt: Date | null,
    expectedWinner: 'event' | 'current',
  ][] = [
    ['nobody edited it before', justBefore, null, 'event'],
    ['the event is newer', justAfter, titleUpdatedAt, 'event'],
    ['the event is older', justBefore, titleUpdatedAt, 'current'],
    ['a tie', titleUpdatedAt, titleUpdatedAt, 'current'],
  ];

  for (const [description, eventOccurredAt, lastEditedAt, expectedWinner] of titleCases) {
    test(`${description} → ${expectedWinner}`, () => {
      assert.equal(decideTitle(eventOccurredAt, lastEditedAt), expectedWinner);
    });
  }
});
