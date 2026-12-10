// The `draft` block (a mail the person sends themselves): validation, the aliases models write, the messenger's plain
// form and the one line that teaches an agent when to use it. The card and its mailto link: test/ui/draft-card.test.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mailtoLink, recipients } from '../../../src/shared/blocks/draft.ts';
import { validateBlock } from '../../../src/shared/blocks/validate.ts';
import { blockHelp, blockLine, blockPrompt } from '../../../src/shared/blocks/prompt.ts';
import { toPlainText } from '../../../src/runtime/bridges/text.ts';

const F = '```';
const TEXT = 'Hello Alex,\n\nthe offer is attached.\nKind regards';

test('a draft keeps its address, subject and the line breaks of its text', () => {
  const result = validateBlock({ type: 'draft', to: 'alex@example.com', subject: 'Offer', text: TEXT, extra: 'x' });
  assert.ok(result.ok, JSON.stringify(result));
  assert.deepEqual(result.block, { type: 'draft', to: 'alex@example.com', subject: 'Offer', text: TEXT });
});

test('a draft without a text is none; "body" and "email" are read as models write them', () => {
  const empty = validateBlock({ type: 'draft', to: 'alex@example.com', subject: 'Offer' });
  assert.ok(!empty.ok);
  assert.match(empty.error, /"text" missing in draft/);
  const mail = validateBlock({ type: 'email', subject: 'Offer', body: TEXT });
  assert.ok(mail.ok, JSON.stringify(mail));
  assert.deepEqual(mail.block, { type: 'draft', subject: 'Offer', text: TEXT });
});

test('a messenger gets the draft as To, Subject and text, not "open the app"', () => {
  const body = `Here is the mail:\n\n${F}ui\n${JSON.stringify({ type: 'draft', to: 'alex@example.com', subject: 'Offer', text: TEXT })}\n${F}`;
  assert.equal(toPlainText(body), `Here is the mail:\n\nTo: alex@example.com\nSubject: Offer\n\n${TEXT}`);
});

test('the agent learns when to use it in the one line of every prompt', () => {
  for (const helpTool of ['ui__help', undefined]) {
    assert.match(blockLine({ tier: 'full', helpTool }), /a mail the person sends themselves.*```ui draft\{to\?,subject\?,text\}/i);
    assert.doesNotMatch(blockLine({ tier: 'lite', helpTool }), /draft/, 'not taught to small local models');
  }
  assert.ok(blockPrompt({ tier: 'full' }).includes('draft{to?,subject?,text}'));
  assert.match(blockHelp('draft'), /```ui\n\{"type":"draft"/);
  assert.match(blockHelp('draft'), /mail draft tool puts it straight into Drafts/);
});

test('the mailto link never passes its limit: a subject too long for one leaves no link', () => {
  assert.equal(mailtoLink('alex@example.com', 'ü'.repeat(400), TEXT), undefined);
  const fits = mailtoLink('alex@example.com', 'Offer '.repeat(100), TEXT.repeat(100));
  assert.ok(fits && fits.cut && fits.url.length <= 1800);
});

test('who "to" names: names apart from addresses, nobody lost', () => {
  assert.deepEqual(recipients('Alex Example <alex@example.com>; sam@example.com, "Berger, Thomas" <t@example.com>, Herr Roth'), [
    { name: 'Alex Example', address: 'alex@example.com' },
    { name: '', address: 'sam@example.com' },
    { name: 'Berger, Thomas', address: 't@example.com' },
    { name: 'Herr Roth', address: '' },
  ]);
  assert.deepEqual(recipients('Herr Berger'), []);
});
