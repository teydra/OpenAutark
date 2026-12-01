// FCMX0UP4 V3 : the phone's offline copy masks keys, password:-style values, signed URL parameters and
// card numbers – e-mail addresses and user names in paths stay (src/shared/secrets/redact-text.ts redactSecrets); the
// feedback redactor (redactText) stays as it was.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redactSecrets, redactText } from '../../../src/shared/secrets/redact-text.ts';

const TEXT = [
  'key sk-proj-abcdefghijklmnopqrstuvwxyz0123456789',
  'password: hunter2secret',
  'https://x.test/a?token=abc123def&page=2',
  'card 4111 1111 1111 1111',
  'mail anna@example.com',
  'C:\\Users\\ExampleUser\\Documents\\plan.txt',
  '/home/anna/notes.md',
].join('\n');

test('V3: keys, password values, URL parameters and cards are masked', () => {
  const out = redactSecrets(TEXT);
  assert.equal(out.includes('abcdefghijklmnopqrstuvwxyz0123456789'), false, 'the key');
  assert.equal(out.includes('hunter2secret'), false, 'the password value');
  assert.equal(out.includes('abc123def'), false, 'the signed URL parameter');
  assert.equal(out.includes('4111 1111 1111 1111'), false, 'the card number');
  assert.match(out, /\[card\]/);
});

test('V3: e-mail addresses and user paths stay readable; the same text masked twice stays the same', () => {
  const out = redactSecrets(TEXT);
  assert.match(out, /anna@example\.com/);
  assert.match(out, /C:\\Users\\ExampleUser\\Documents/);
  assert.match(out, /\/home\/anna\//);
  assert.equal(redactSecrets(out), out);
});

test('the feedback redactor still masks e-mail and paths', () => {
  const out = redactText(TEXT);
  assert.equal(out.includes('anna@example.com'), false);
  assert.match(out, /C:\\Users\\\[user\]/);
});
