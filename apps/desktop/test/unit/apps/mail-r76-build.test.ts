// Round 76 I–J: a long unbreakable subject folds into encoded words and round-trips; a reply quote never ends in half a character.
// Owns: these checks of mime-build.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMessage, encodeWords, quoteOriginal } from '../../../src/runtime/apps/mail/mime-build.ts';
import { parseMessage } from '../../../src/runtime/apps/mail/mime.ts';
import type { ParsedMail } from '../../../src/runtime/apps/mail/mime.ts';

test('I: a 1,000-character unbroken subject stays under 998 bytes per line and round-trips', () => {
  const subject = 'X'.repeat(1000);
  const { raw } = buildMessage({ from: { address: 'a@example.org' }, to: [{ address: 'b@example.org' }], subject, text: 'hi' });
  const headers = raw.toString().split('\r\n\r\n')[0].split('\r\n');
  assert.equal(headers.some((h) => Buffer.byteLength(h) > 998), false);
  assert.equal(parseMessage(raw).subject, subject);
});

test('I: short and spaced ASCII subjects stay plain', () => {
  assert.equal(encodeWords('Hello world, this is a normal subject'), 'Hello world, this is a normal subject');
  assert.equal(encodeWords(`${'word '.repeat(40)}end`), `${'word '.repeat(40)}end`);
});

test('J: the reply quote cuts before a half symbol and keeps the prefix', () => {
  const original = { from: [{ address: 'a@example.org' }], date: 'today', text: `${'x'.repeat(7999)}📦rest` } as unknown as ParsedMail;
  const quoted = quoteOriginal('Yes', original);
  assert.equal(quoted.isWellFormed(), true);
  assert.equal(quoted.includes('x'.repeat(7999)), true);
  assert.equal(quoted.includes('📦'), false);
});

test('J: a symbol that fits whole inside the cap stays', () => {
  const original = { from: [{ address: 'a@example.org' }], text: `${'x'.repeat(7998)}📦rest` } as unknown as ParsedMail;
  assert.equal(quoteOriginal('Yes', original).includes(`${'x'.repeat(7998)}📦`), true);
});
