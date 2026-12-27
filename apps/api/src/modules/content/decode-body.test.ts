import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeBody } from './decode-body.ts';

const latin1 = (text: string) => Buffer.from(text, 'latin1');

test('uses the encoding of the header, the page or the byte order mark', () => {
  assert.equal(decodeBody(Buffer.from('señal'), 'text/html; charset=UTF-8'), 'señal');
  assert.equal(decodeBody(latin1('señal'), 'text/html; charset="ISO-8859-1"'), 'señal');
  assert.equal(decodeBody(latin1('<meta charset=windows-1252>señal'), 'text/html'), '<meta charset=windows-1252>señal');
  assert.match(
    decodeBody(latin1('<meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1">ñ'), ''),
    /ñ$/,
  );
  assert.equal(decodeBody(Buffer.from([0x82, 0xb1]), 'text/html; charset=Shift_JIS'), 'こ');
  assert.equal(decodeBody(Buffer.from('\uFEFFhé', 'utf16le'), 'text/html; charset=utf-8'), 'hé');
});

test('without a known encoding, UTF-8 if it can be, also when cut in the middle of a character', () => {
  assert.equal(decodeBody(Buffer.from('señal'), ''), 'señal');
  assert.equal(decodeBody(latin1('señal'), 'text/html; charset=nonsense'), 'señal');
  assert.equal(decodeBody(Buffer.from('señ').subarray(0, 3), ''), 'se');
  assert.equal(decodeBody(Buffer.alloc(0), ''), '');
});
