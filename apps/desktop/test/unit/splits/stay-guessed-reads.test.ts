// The agent comes to a PC that never hears what it had read before (the PC it left is off): its read mark there is a guess, and a
// line nobody has read stands behind it. A part begins to stay on that PC, so its place says of that line that the main part had
// it. Back on the first PC, which knows better, the line must still reach somebody.
// Owns: that such a line goes to the main part, once, wherever it stands there, and never to the part, and that what the part
// has read or is still to read stays with it. Never: lines both PCs agree on (stay-crossed-lines.test.ts, stay-move.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { takeReads } from '../../../src/runtime/agents/move-reads.ts';
import { LINES } from '../../../src/runtime/splits/stay-move.ts';
import { keepStay, stayOf, type Stay } from '../../../src/runtime/splits/stays.ts';
import { TOM } from './stay-mail-rig.ts';
import { begun, done, readMark, twoPcs, type Two, type TwoPc } from './two-pcs.ts';

const LOST = 'The backups are full.';
const OTHER = 'The printer is empty.';

const line = (pc: TwoPc, chat: string, body: string) => pc.w.chats.messages(chat, { limit: 100 }).find((one) => one.body === body)!;
const by = (two: Two, words: string) => two.got(words).map(({ pc, lane }) => `${pc} ${lane}`);

/** The agent is on b, which only guesses that LOST was read; on a it is unread. `before`: a quiet line in front of it, unread too. */
async function guessed(t: TestContext, quiet: boolean, before?: string) {
  const two = twoPcs(t, done, false);
  const { a, b } = two;
  const [chat, aside] = ['Daily', 'Aside'].map((title) => a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title }).id) as [string, string];
  await two.settle();
  a.w.says(chat, 'Old and read.');
  await two.settle();
  if (before) a.w.says(chat, before, { silent: true });
  if (!quiet) two.think(async () => ({ hang: true })); // the move cuts the turn that was given it
  two.hangs = !quiet;
  a.w.says(chat, LOST, quiet ? { silent: true } : {});
  await two.settle();
  assert.ok(readMark(a.w, chat) < line(a, chat, LOST).seq);
  two.wire.change = () => ({ ok: false }); // what it had read never comes to b
  two.think(done);
  two.hangs = false;
  await two.link(true);
  two.move(b);
  await two.settle();
  return { two, a, b, chat, aside };
}

/** Back to a, and its place says that the main part had the line. `unknown`: lines that b does not have, so its place says nothing of them. */
async function back({ two, a, b, chat }: { two: Two; a: TwoPc; b: TwoPc; chat: string }, unknown: string[] = []) {
  assert.ok(readMark(b.w, chat) >= line(b, chat, LOST).seq, 'b counts it as read');
  two.wire.change = (answer) => {
    for (const stay of (answer.splits as { stays: Array<{ main: string[] }> }).stays) stay.main = stay.main.filter((id) => !unknown.includes(id));
    return answer;
  };
  two.clear();
  two.move(a);
  await two.settle();
  const [stay] = (two.wire.answers.at(-1)!.splits as { stays: Array<{ main: string[]; owed: string[] }> }).stays;
  assert.deepEqual([stay!.main.includes(line(b, chat, LOST).id), stay!.owed], [true, []]);
}

test('before a line that the part has read: the main part gets it, once', async (t) => {
  const world = await guessed(t, true);
  const { two, a, b, chat, aside } = world;
  await begun(two, b, chat);
  await back(world);
  a.w.says(aside, 'Something else.');
  await two.settle();
  assert.deepEqual(by(two, LOST), ['a main']);
  for (const more of ['And now?', 'And one more.']) a.w.says(chat, more);
  await two.settle();
  assert.deepEqual([by(two, LOST), by(two, 'And now?'), by(two, 'And one more.'), by(two, 'Ten days of reports')], [['a main'], ['a part'], ['a part'], []]);
});

test('with nothing read after it: the main part gets it, once', async (t) => {
  const world = await guessed(t, true);
  const { two, a, b, chat, aside } = world;
  const part = await begun(two, b, aside);
  const last = line(b, chat, LOST).seq;
  const { rung: _rung, ...stay } = stayOf(b.w.db, part)!;
  keepStay(b.w.services, { ...stay, conversationId: chat, from: last, seen: last, rung: last } as Stay);
  await back(world);
  a.w.says(aside, 'Something else.');
  await two.settle();
  assert.deepEqual([by(two, LOST), stayOf(a.w.db, part)?.conversationId], [['a main'], chat]);
  a.w.says(chat, 'And now?');
  await two.settle();
  assert.deepEqual([by(two, LOST), by(two, 'And now?')], [['a main'], ['a part']]);
});

test('behind a line that b does not know: that one is the part\'s, and each gets its own, once', async (t) => {
  const world = await guessed(t, true, OTHER);
  const { two, a, b, chat, aside } = world;
  await begun(two, b, chat);
  await back(world, [line(b, chat, OTHER).id]);
  a.w.says(aside, 'Something else.');
  await two.settle();
  a.w.says(chat, 'And now?');
  await two.settle();
  assert.deepEqual([by(two, LOST), by(two, OTHER), by(two, 'And now?'), by(two, 'Ten days of reports')], [['a main'], ['a part'], ['a part'], []]);
});

test('before all that the place has room to name: the main part is told of it too', async (t) => {
  const two = twoPcs(t, done, false);
  const { a } = two;
  const [chat, aside] = ['Daily', 'Aside'].map((title) => a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title }).id) as [string, string];
  await two.settle();
  const { createdAt } = a.w.says(chat, LOST, { silent: true });
  const main = Array.from({ length: LINES }, (_, n) => a.w.says(chat, `Line ${n}.`, { silent: true }).id);
  const place = { splitId: 'spl_x', conversationId: chat, since: 0, rests: true, notes: [], main, owed: [], read: [], open: [] };
  takeReads(a.w.services, TOM, [{ id: chat, read: [], unread: [], unsure: createdAt + 60_000 }], { late: false, there: 'dev_b', placed: new Map([[chat, place]]) });
  two.clear();
  a.w.says(aside, 'Something else.');
  await two.settle();
  assert.ok(a.w.turns[0]!.input.includes(LOST));
});

test('older than what the other PC removed: one the part has read stays its own, only one nobody read is told to the main part', async (t) => {
  const two = twoPcs(t, done, false);
  const { a } = two;
  const [chat, aside] = ['Daily', 'Aside'].map((title) => a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title }).id) as [string, string];
  await two.settle();
  const lost = a.w.says(chat, LOST, { silent: true });
  const had = a.w.says(chat, OTHER, { silent: true });
  const gone = had.createdAt + 1;
  const place = { splitId: 'spl_x', conversationId: chat, since: 0, rests: true, notes: [], main: [], owed: [], read: [had.id], open: [], gone };
  takeReads(a.w.services, TOM, [{ id: chat, read: [], unread: [lost.id, had.id], gone }], { late: false, there: 'dev_b', placed: new Map([[chat, place]]) });
  two.clear();
  a.w.says(aside, 'Something else.');
  await two.settle();
  assert.deepEqual([LOST, OTHER].map((words) => a.w.turns[0]!.input.includes(words)), [true, false]);
});

test('one that had rung wakes the main part, not the part', async (t) => {
  const world = await guessed(t, false);
  const { two, a, b, chat } = world;
  await begun(two, b, chat);
  await back(world);
  assert.deepEqual(by(two, LOST), ['a main']);
  a.w.says(chat, 'And now?');
  await two.settle();
  assert.deepEqual([by(two, LOST), by(two, 'And now?')], [['a main'], ['a part']]);
});