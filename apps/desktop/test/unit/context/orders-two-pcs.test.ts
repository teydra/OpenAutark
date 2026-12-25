// Piece D: the person's finished lines (src/runtime/context/orders.ts) move with their agent. What it took out or marked as replaced
// is kept in kv, which does not sync, so on the next PC every line of the last days stood open again. No part that stays is
// needed for that: it was so for every agent that moved.
// Each PC removes a chat's old messages by itself (chat/old-lines.ts), and what went on the old one is over on the new one too.
// Owns: which lines stand open after a move. Never: an engine, a real channel, how the open lines are rendered (orders.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { removeOldLines } from '../../../src/runtime/chat/old-lines.ts';
import { openOrders, replacedLines, settleOrders, takeSettled } from '../../../src/runtime/context/orders.ts';
import { TOM } from '../splits/stay-mail-rig.ts';
import { twoPcs, type TwoPc } from '../splits/two-pcs.ts';

const open = (pc: TwoPc) => openOrders(pc.w.services, TOM).whole.map((line) => line.message.body);
const idOf = (pc: TwoPc, chat: string, body: string) => pc.w.chats.messages(chat, { limit: 100 }).find((line) => line.body === body)!.id;

/** The agent on the old PC with these lines of the person, all read. */
async function told(t: TestContext, ...bodies: string[]) {
  const two = twoPcs(t);
  const chat = two.a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Daily' }).id;
  await two.settle();
  for (const body of bodies) { two.a.w.says(chat, body); await two.settle(); }
  const settle = (pc: TwoPc, change: { done?: string[]; replaced?: Array<[string, string]> }) => assert.deepEqual(settleOrders(pc.w.services, TOM, {
    done: (change.done ?? []).map((body) => idOf(pc, chat, body)),
    replaced: (change.replaced ?? []).map(([old, by]) => ({ id: idOf(pc, chat, old), by: idOf(pc, chat, by) })),
  }), []);
  /** The agent is on this PC from now on and has read there what the person wrote last. */
  const goes = async (pc: TwoPc, body: string) => { two.move(pc); await two.settle(); pc.w.says(chat, body); await two.settle(); };
  return { two, ...two, chat, settle, goes };
}

test('what it finished on the old PC is not open again on the new one, there and back', async (t) => {
  const { a, b, settle, goes } = await told(t, 'Clean the disk.', 'Report at nine.', 'Report at ten.', 'Look after the backups.');
  settle(a, { done: ['Clean the disk.'], replaced: [['Report at nine.', 'Report at ten.']] });
  assert.deepEqual(open(a), ['Report at ten.', 'Look after the backups.']);

  await goes(b, 'Are you there?');
  assert.deepEqual(open(b), ['Report at ten.', 'Look after the backups.', 'Are you there?']);
  assert.equal(replacedLines(b.w.services, TOM).size, 1, 'and the newer line still says which one it replaces');

  settle(b, { done: ['Look after the backups.'] });
  await goes(a, 'And back again?');
  assert.deepEqual(open(a), ['Report at ten.', 'Are you there?', 'And back again?'], 'what each PC knew is finished here');
});

test('the old PC was out of reach as it moved: finished lines are finished here as soon as it answers, beside those finished here', async (t) => {
  const { two, a, b, chat, settle } = await told(t, 'Clean the disk.', 'Report at nine.', 'Look after the backups.');
  settle(a, { done: ['Clean the disk.'] });
  await two.link(false);
  two.move(b, b);
  await two.settle();
  b.w.says(chat, 'Are you there?');
  await two.settle();
  settle(b, { done: ['Look after the backups.'] });
  assert.deepEqual(open(b), ['Clean the disk.', 'Report at nine.', 'Are you there?']);

  await two.link(true);
  assert.deepEqual(open(b), ['Report at nine.', 'Are you there?']);
});

test('a line he edited after it was finished is open again there too', async (t) => {
  const { two, a, b, chat, settle, goes } = await told(t, 'Clean the disk.', 'Report at nine.');
  settle(a, { done: ['Clean the disk.', 'Report at nine.'] });
  a.w.chats.edit(idOf(a, chat, 'Report at nine.'), 'Report at eleven.', 'human');
  await two.settle();
  await goes(b, 'Are you there?');
  assert.deepEqual(open(b), ['Report at eleven.', 'Are you there?']);
});

test('old messages went on the old PC and not yet on the new one: none of them is open again there, but one he edited since is', async (t) => {
  const { two, a, b, chat, settle, goes } = await told(t, 'Clean the disk.', 'Report at nine.');
  settle(a, { done: ['Clean the disk.'] });
  a.w.chats.update(chat, { settings: { keep: 'week' } }, HUMAN_ID);
  a.w.clock.advance(8 * 86_400_000);
  const today = Array.from({ length: 10 }, (_, n) => `Letter ${n + 1}.`);
  for (const body of today) { a.w.says(chat, body); await two.settle(); }
  await removeOldLines(a.w.services);
  settle(a, { done: ['Letter 1.'] }); // from here on it no longer knows what it finished before
  assert.deepEqual(open(a), today.slice(1));
  b.w.chats.edit(idOf(b, chat, 'Report at nine.'), 'Report at eleven.', 'human');
  await two.settle();

  await goes(b, 'Are you there?');
  assert.ok(idOf(b, chat, 'Clean the disk.'), 'the new PC still has it');
  assert.deepEqual(open(b).sort(), [...today.slice(1), 'Are you there?', 'Report at eleven.'].sort());
});

test('what an older release or a wrong answer holds changes nothing', async (t) => {
  const { two, a, b, chat, settle, goes } = await told(t, 'Clean the disk.', 'Report at nine.');
  settle(a, { done: ['Clean the disk.'] });
  two.wire.change = ({ orders: _none, ...older }) => older;
  await goes(b, 'Are you there?');
  assert.deepEqual(open(b), ['Clean the disk.', 'Report at nine.', 'Are you there?'], 'as before this release');

  settle(b, { done: ['Report at nine.'] });
  for (const wrong of [undefined, null, 7, 'x', [], {}, { done: 'x', replaced: 7 }, { done: [7, null, {}, ''], replaced: { a: 7, b: null } }, { done: ['x'.repeat(10_000)], replaced: [] },
    { gone: 7 }, { gone: [null, 7, {}, { conversationId: chat }, { conversationId: chat, before: 'x' }, { before: 7 }] }]) takeSettled(b.w.services, TOM, wrong);
  assert.deepEqual(open(b), ['Clean the disk.', 'Are you there?']);
  takeSettled(b.w.services, TOM, { done: [7, idOf(b, chat, 'Clean the disk.')], replaced: 'x' });
  assert.deepEqual(open(b), ['Are you there?'], 'a right entry beside a wrong one counts');
});
