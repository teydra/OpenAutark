// The first link-up of two PCs counts what it brings as history the agents have read (devices/sync/first-reads.ts). It lasts until
// the first whole run through the other PC's lines, so it can also bring a line somebody wrote after the two were linked.
// Two PCs with the real chain, sync and move (splits/two-pcs.ts).
// Owns: such a line still reaches the agent it was written for. Never: which lines are new after a move (move-reads.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import { TOM } from '../splits/stay-mail-rig.ts';
import { done, readMark, twoPcs, type TwoPc } from '../splits/two-pcs.ts';

const quiet = { silent: true } as const;
const unread = (pc: TwoPc, chat: string) => pc.w.db.all<{ body: string }>(
  "SELECT body FROM messages WHERE conversation_id = ? AND author_id <> ? AND kind = 'text' AND seq > ? ORDER BY seq", [chat, TOM, readMark(pc.w, chat)]).map((line) => line.body);
const here = (pc: TwoPc, chat: string) => pc.w.chats.messages(chat, { limit: 200 }).map((line) => line.body);

/** The new PC b has the chat, but the link broke before the agent's PC a had taken anything from b: a's first run is still owed. */
async function halfLinked(t: TestContext) {
  const two = twoPcs(t, done, false);
  const { a, b } = two;
  const chat = a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Daily' }).id;
  await two.settle();
  const says = async (pc: TwoPc, body: string, more?: { silent: true }) => { pc.w.clock.advance(1000); pc.w.says(chat, body, more); await two.settle(); };
  await says(a, 'Old and read.');
  const serve = b.handlers.get(PULL_METHOD)!;
  b.handlers.set(PULL_METHOD, async () => { throw new Error('the link broke'); });
  await two.link(true);
  await two.link(false);
  b.handlers.set(PULL_METHOD, serve);
  assert.ok(here(b, chat).includes('Old and read.'), 'the rig: the new PC has the chat');
  two.clear();
  return { two, a, b, chat, says };
}

test('a quiet line written on the new PC before the first run ended is new to the agent on the old one', async (t) => {
  const { two, a, b, chat, says } = await halfLinked(t);
  await says(b, 'The backups are full.', quiet);
  await two.link(true);
  assert.ok(here(a, chat).includes('The backups are full.'), 'the rig: the line came');
  assert.deepEqual(unread(a, chat), ['The backups are full.']);
  await says(a, 'And now?');
  assert.deepEqual(two.heard('The backups are full.'), ['a main input']);
});

test('a line that asks for an answer, written on the new PC before the first run ended, is answered on the old one', async (t) => {
  const { two, b, says } = await halfLinked(t);
  await says(b, 'Please order one cable.');
  await two.link(true);
  assert.deepEqual(two.heard('Please order one cable.'), ['a main input']);
});

test('there and back while the first run is still owed: a line that waited on the new PC reaches the agent', async (t) => {
  const { two, a, b, chat, says } = await halfLinked(t);
  await says(b, 'The backups are full.', quiet);
  b.w.clock.advance(1000);
  two.move(b, b);
  await two.settle();
  assert.deepEqual(unread(b, chat), ['The backups are full.'], 'the rig: not read there');
  b.w.clock.advance(1000);
  two.move(a, b);
  await two.settle();
  await two.link(true);
  assert.ok(here(a, chat).includes('The backups are full.'), 'the rig: the line came');
  await says(a, 'And now?');
  assert.deepEqual(two.heard('The backups are full.'), ['a main input']);
  assert.deepEqual(two.heard('Old and read.'), []);
});

test('the rig: once the first run has ended, a line written on the new PC while they are apart is answered on the old one', async (t) => {
  const { two, b, says } = await halfLinked(t);
  await two.link(true);
  await two.link(false);
  two.clear();
  await says(b, 'Please order one cable.');
  await two.link(true);
  assert.deepEqual(two.heard('Please order one cable.'), ['a main input']);
});
