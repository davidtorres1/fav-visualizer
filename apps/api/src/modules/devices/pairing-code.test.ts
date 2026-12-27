import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newPairingCode, normalizePairingCode } from './pairing-code.ts';

test('codes look like ABCD-2345 and avoid characters that look alike', () => {
  for (let codeIndex = 0; codeIndex < 1_000; codeIndex++) {
    assert.match(newPairingCode(), /^[A-HJ-NP-Z]{4}-[2-9]{4}$/);
  }
});

test('typing the code loosely still matches', () => {
  for (const typedCode of ['ABCD-2345', 'abcd-2345', ' abcd 2345 ', 'ABCD2345', 'ab cd–23 45']) {
    assert.equal(normalizePairingCode(typedCode), 'ABCD-2345');
  }
});
