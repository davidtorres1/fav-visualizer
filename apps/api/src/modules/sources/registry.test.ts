import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SourceKind } from '@fav/shared';
import { Value } from 'typebox/value';
import { browserSource } from './browser.ts';
import { canWrite, ownerOfUrl, readOnlyKinds, sourceDefinitions } from './registry.ts';
import type { SourceDefinitions } from './source-definition.ts';

test('the app may change everything in a browser', () => {
  assert.equal(canWrite('browser', 'create'), true);
  assert.equal(canWrite('browser', 'remove'), true);
  assert.equal(canWrite('browser', 'updateTitle'), true);
});

test('the app may change nothing on X', () => {
  assert.equal(canWrite('x', 'create'), false);
  assert.equal(canWrite('x', 'remove'), false);
  assert.equal(canWrite('x', 'updateTitle'), false);

  assert.deepEqual(readOnlyKinds(), ['x']);
});

test('an ordinary URL has no owner, and one that a source claims does', () => {
  assert.equal(ownerOfUrl('example.com/article'), null);
  assert.equal(ownerOfUrl('x.com/i/status/20'), 'x');
  assert.equal(ownerOfUrl('x.com/jack'), null);

  const claimingSource = { ...browserSource, ownsUrl: (url: string) => url.startsWith('https://claimed.example/') };

  assert.equal(ownerOfUrl('https://claimed.example/1', [browserSource, claimingSource]), 'browser');
  assert.equal(ownerOfUrl('https://example.com/article', [browserSource, claimingSource]), null);
});

test('every definition is registered under its own kind', () => {
  for (const [registeredKind, sourceDefinition] of Object.entries(sourceDefinitions)) {
    assert.equal(sourceDefinition.kind, registeredKind);
    assert.ok(Value.Check(SourceKind, registeredKind));
  }
});

test('links saved in a browser are checked, and posts on X are not', () => {
  assert.equal(sourceDefinitions.browser.linkCheck, true);
  assert.equal(sourceDefinitions.x.linkCheck, false);
});

test('a browser placement has no metadata', () => {
  assert.equal(Value.Check(browserSource.metadata, {}), true);
  assert.equal(Value.Check(browserSource.metadata, { likes: 3 }), false);
});

// Checked by `pnpm typecheck`.
// @ts-expect-error a kind without a definition doesn't compile
const incompleteDefinitions: SourceDefinitions = {};

void incompleteDefinitions;
