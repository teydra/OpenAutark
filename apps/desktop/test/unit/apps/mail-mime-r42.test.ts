// Round 42 F–I: what an agent reads is the mail's real body and subject – alternatives are chosen inside their own group,
// other parts all keep their text, a part without headers has a body, a raw UTF-8 subject survives unfolding.
// Owns: these checks of mime.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMessage } from '../../../src/runtime/apps/mail/mime.ts';

const parse = (text: string) => parseMessage(Buffer.from(text.replace(/\n/g, '\r\n')));
const multi = (kind: string, boundary: string, ...parts: string[]) =>
  `Content-Type: multipart/${kind}; boundary=${boundary}\n\n${parts.map((p) => `--${boundary}\n${p}\n`).join('')}--${boundary}--\n`;
const plain = (text: string) => `Content-Type: text/plain\n\n${text}`;
const html = (text: string) => `Content-Type: text/html\n\n<p>${text}</p>`;
const pdf = 'Content-Type: application/pdf; name=a.pdf\n\nx';

test('F: a plain signature next to an HTML message does not replace it', () => {
  const mail = parse(multi('mixed', 'm', html('Cancel order'), plain('Sent from my phone')));
  assert.equal(mail.text, 'Cancel order\n\nSent from my phone');
  assert.equal(mail.fromHtml, true);
});

test('F: a nested alternative is read once, its mixed siblings and the attachments of every part stay', () => {
  const inner = multi('alternative', 'a', plain('Hello'), multi('mixed', 'h', html('Hello'), pdf));
  const mail = parse(multi('mixed', 'm', inner, html('Footer'), pdf));
  assert.equal(mail.text, 'Hello\n\nFooter');
  assert.deepEqual(mail.attachments.map((a) => a.name), ['a.pdf', 'a.pdf']);
});

test('G: a whitespace-only alternative gives way to the one with content; a nonblank body keeps its whitespace', () => {
  const empty = parse(multi('alternative', 'a', plain('  '), html('Cancel order')));
  assert.deepEqual([empty.text, empty.fromHtml], ['Cancel order', true]);
  const kept = parse(multi('alternative', 'a', plain('  Cancel order  '), html('other')));
  assert.deepEqual([kept.text, kept.fromHtml], ['  Cancel order  ', false]);
});

test('H: a part without headers is plain text with its whole body, CRLF or LF', () => {
  const source = multi('mixed', 'm', '\nCancel order', plain('Regards'));
  for (const text of [source.replace(/\n/g, '\r\n'), source]) {
    assert.equal(parseMessage(Buffer.from(text)).text, 'Cancel order\n\nRegards');
  }
});

test('I: a raw UTF-8 subject ending in à is read as UTF-8, folded too', () => {
  assert.equal(parse('Subject: Déjà\n\nok').subject, 'Déjà');
  assert.equal(parse('Subject:  Voilà  \n\nok').subject, 'Voilà');
  assert.equal(parse('Subject: Café\n déjà\n\nok').subject, 'Café déjà');
});
