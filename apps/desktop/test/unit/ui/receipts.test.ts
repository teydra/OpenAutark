// Honest send receipts from existing data: an agent here, or a device whose version vector holds the line (identity-sync P6,
// line-receipts.ts), and – by the cursor of an agent that runs here – in its model call (bold ticks). No live-run or cursor
// guess for remote delivery/read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Member, Message } from '../../../src/shared/model/chat.ts';
import { receiptFor } from '../../../src/ui/chat/receipts.ts';

const member = (memberId: string, extras: Partial<Member> = {}): Member =>
  ({ conversationId: 'ch_1', memberId, kind: 'agent', role: 'member', readSeq: 0, joinedAt: 0, ...extras });
const message: Message = {
  id: 'msg_1', conversationId: 'ch_1', authorId: 'human', authorKind: 'human', body: 'hello', kind: 'text',
  state: 'final', priority: 'normal', silent: false, meta: {}, createdAt: 1, seq: 5, mentions: [], attachments: [],
};
const here = (id: string) => id === 'ag_here' || id === 'ag_here2';

test('one tick until we know the message is on an addressed agent’s PC', () => {
  assert.equal(receiptFor(message, [member('ag_far'), member('person', { kind: 'human' })], here), 'sent');
  assert.equal(receiptFor(message, [member('ag_here')], here), 'delivered');
});

test('two ticks are not granted for an unrelated or former local agent, or for other authors', () => {
  const group = [member('ag_far'), member('ag_here')];
  assert.equal(receiptFor(message, group, here), 'sent', 'a local group member is not necessarily the recipient');
  assert.equal(receiptFor({ ...message, mentions: ['ag_here'] }, group, here), 'delivered');
  assert.equal(receiptFor({ ...message, mentions: ['ag_far'] }, group, here), 'sent');
  assert.equal(receiptFor(message, [member('ag_here', { leftAt: 2 })], here), 'sent');
  assert.equal(receiptFor({ ...message, authorKind: 'agent', authorId: 'ag_here' }, group, here), undefined);
});

test('identity-sync P6: two ticks once every addressed member\'s device holds the line (its version vector)', () => {
  const group = [member('ag_far'), member('ag_here'), member('person', { kind: 'human' })];
  const held = new Set(['ag_far']);
  const reached = (id: string) => here(id) || held.has(id);
  assert.equal(receiptFor({ ...message, mentions: ['ag_far'] }, group, reached), 'delivered', 'the far agent\'s device holds it');
  assert.equal(receiptFor(message, group, reached), 'sent', 'the person\'s devices do not yet');
  held.add('person');
  assert.equal(receiptFor(message, group, reached), 'delivered', 'now everyone it is for has it');
});

test('bold ticks only when the agent\'s cursor reached the line', () => {
  assert.equal(receiptFor(message, [member('ag_here', { readSeq: 4 })], here, here), 'delivered', 'the cursor is before the line');
  assert.equal(receiptFor(message, [member('ag_here', { readSeq: 5 })], here, here), 'seen');
  assert.equal(receiptFor(message, [member('ag_here', { readSeq: 9 })], here, here), 'seen', 'later lines moved it on');
  assert.equal(receiptFor(message, [member('ag_far', { readSeq: 9 })], here, here), 'sent', 'a far PC\'s cursor counts for nothing (seqs are per PC)');
});

test('bold ticks in a group: every named agent, or one pick for an open line', () => {
  const group = [member('ag_here', { readSeq: 5 }), member('ag_here2', { readSeq: 2 })];
  assert.equal(receiptFor({ ...message, mentions: ['ag_here', 'ag_here2'] }, group, here, here), 'delivered', 'one of two named agents has not had it');
  assert.equal(receiptFor({ ...message, mentions: ['ag_here'] }, group, here, here), 'seen');
  assert.equal(receiptFor(message, group, here, here), 'seen', 'an open line is answered by one pick – its call is enough');
  assert.equal(receiptFor(message, [member('ag_here', { readSeq: 1 }), member('ag_here2', { readSeq: 2 })], here, here), 'delivered');
});

test('2.1.34: a phone holds no cursor of an agent (readSeq 0, its own line numbers) – the PC\'s `seen` makes the bold ticks', () => {
  const phone = [member('ag_here', { readSeq: 0 }), member('ag_here2', { readSeq: 0 })];
  const had = new Set<string>();
  const seen = (id: string) => had.has(id);
  assert.equal(receiptFor({ ...message, seq: 1_766_000_000_000 }, phone, here, here, seen), 'delivered', 'no agent had it yet');
  had.add('ag_here');
  assert.equal(receiptFor({ ...message, seq: 1_766_000_000_000 }, phone, here, here, seen), 'seen', 'an open line in a group: one agent\'s call is enough');
  assert.equal(receiptFor({ ...message, seq: 1_766_000_000_000, mentions: ['ag_here', 'ag_here2'] }, phone, here, here, seen), 'delivered', 'named: every addressed agent must have had it');
  had.add('ag_here2');
  assert.equal(receiptFor({ ...message, seq: 1_766_000_000_000, mentions: ['ag_here', 'ag_here2'] }, phone, here, here, seen), 'seen');
});

test('2.1.34: `seen` adds nothing to a line that has not reached the agent\'s device', () => {
  assert.equal(receiptFor(message, [member('ag_here')], () => false, here, () => true), 'sent', 'not on its device: one tick, whatever `seen` says');
});

test('26.1.15: an agent on another PC – its cursor here says nothing, what its own PC answered (`seen`) does', () => {
  const far = [member('ag_far', { readSeq: 9 })];
  assert.equal(receiptFor(message, far, () => true, here), 'delivered', 'the cursor here is a copy');
  assert.equal(receiptFor(message, far, () => true, here, (id) => id === 'ag_far'), 'seen');
  assert.equal(receiptFor(message, [member('person', { kind: 'human' })], () => true, here, () => true), 'delivered', 'a person is no agent: no model call');
});

test('3.1.185: an agent that runs on this device is not "reached" without a receipt – one tick; the receipt makes two', () => {
  assert.equal(receiptFor(message, [member('ag_here')], () => false, here), 'sent', 'no receipt (the runtime\'s lineReceipts) yet');
  assert.equal(receiptFor(message, [member('ag_here')], () => true, here), 'delivered');
});

test('2.1.34: the receipts are read again once the connection is back – a phone that was away missed "sync.seen"', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../../../src/ui/chat/line-receipts.ts', import.meta.url), 'utf8');
  assert.match(source, /const offOpen = rpc\.onOpen\(load\);/);
  assert.match(source, /return \(\) => \{[^}]*offOpen\(\);[^}]*\};/, 'and no more once the chat is closed');
});

test('3.1.185: the ticks take "reached" from the runtime\'s receipts only – no agentHere shortcut', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../../../src/ui/chat/line-receipts.ts', import.meta.url), 'utf8');
  assert.match(source, /\(memberId\) => Boolean\(held\?\.members\.includes\(memberId\)\)/);
  assert.match(source, /\(memberId\) => Boolean\(held\?\.seen\?\.includes\(memberId\)\)/, '2.1.34: and "had it in a model call" from the runtime\'s `seen` too');
  assert.doesNotMatch(source, /agentHere\(memberId\) \|\|/);
});
