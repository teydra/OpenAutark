// The agent comes to a PC that never hears what it had read before (the PC it left is off): its read mark there is a guess, and a
// line nobody has read stands behind it. A part begins to stay on that PC, so its place says of that line that the main part had
// it. Back on the first PC, which knows better, the line must still reach somebody.
// Owns: that such a line goes to the main part, once, wherever it stands there, and never to the part, and that what the part
// has read or is still to read stays with it. Never: lines both PCs agree on (stay-crossed-lines.test.ts, stay-move.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { takeReads } from '../../../src/runtime/agents/move-reads.ts';
import { LINES, placeHere } from '../../../src/runtime/splits/stay-move.ts';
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

for (const count of [1, LINES - 1]) {
  test(`older than what the other PC removed, and here only after that, before ${count} kept by name: the main part is told of it`, async (t) => {
    const two = twoPcs(t, done, false);
    const { a } = two;
    const [chat, aside] = ['Daily', 'Aside'].map((title) => a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title }).id) as [string, string];
    await two.settle();
    const past = Array.from({ length: LINES - count }, (_, n) => a.w.says(chat, `Line ${n}.`, { silent: true }).id).reverse();
    const lost = a.w.says(chat, LOST, { silent: true });
    const gone = lost.createdAt;
    a.w.db.run('UPDATE messages SET created_at = ? WHERE id = ?', [gone - 1000, lost.id]);
    const came = Array.from({ length: count }, (_, n) => a.w.says(chat, `Report ${n}.`, { silent: true }).id);
    await two.settle();
    const place = { splitId: 'spl_x', conversationId: chat, since: 0, rests: true, notes: [], main: [], owed: [], read: [...came, ...past], open: [], gone };
    takeReads(a.w.services, TOM, [{ id: chat, read: past.slice(0, 100), since: gone, unread: [lost.id, ...came], gone }], { late: false, there: 'dev_b', placed: new Map([[chat, place]]) });
    placeHere(a.w.services, TOM, place, false);
    assert.ok(stayOf(a.w.db, place.splitId)!.seen >= lost.seq);
    two.clear();
    a.w.says(aside, 'Something else.');
    await two.settle();
    assert.ok(a.w.turns[0]!.input.includes(LOST));
  });
}

for (const turn of [false, true]) {
  test(`the place comes only when the agent is back on the first PC, ${turn ? 'after' : 'before'} its next turn there: the main part gets it, once`, async (t) => {
    const { two, a, b, chat, aside } = await guessed(t, true);
    await begun(two, b, chat);
    two.wire.change = undefined;
    two.clear();
    await two.link(false);
    two.move(a);
    await two.settle();
    if (turn) a.w.says(aside, 'Work here.');
    await two.link(true);
    a.w.says(aside, 'Something else.');
    await two.settle();
    assert.deepEqual(by(two, LOST), ['a main']);
    a.w.says(chat, 'And now?');
    await two.settle();
    assert.deepEqual([by(two, LOST), by(two, 'And now?')], [['a main'], ['a part']]);
  });
}

for (const owes of [true, false]) {
  test(`the place comes late, and only this PC guessed: the line that ${owes ? 'the main part still owes there reaches it' : 'the part there has not read, and that has not rung, reaches the main part'}, once`, async (t) => {
    const two = twoPcs(t, done, false);
    const { a, b } = two;
    const [chat, aside] = ['Daily', 'Aside'].map((title) => a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title }).id) as [string, string];
    await two.settle();
    const part = await begun(two, a, chat);
    a.w.says(chat, LOST, { silent: true });
    await two.settle();
    const last = line(a, chat, LOST).seq;
    assert.ok(readMark(a.w, chat) < last);
    if (owes) { // as when the part came to stay only now: all lines up to here are the main part's, and it has not read the last one
      const { rung: _rung, ...stay } = stayOf(a.w.db, part)!;
      keepStay(a.w.services, { ...stay, from: last, seen: last, rung: last } as Stay);
    }
    await two.link(true); // b joins: all of it counts as read there
    await two.link(false);
    two.move(b, b);
    await two.settle();
    assert.ok(readMark(b.w, chat) >= line(b, chat, LOST).seq, 'b counts it as read');
    await two.link(true);
    b.w.says(aside, 'Something else.');
    await two.settle();
    assert.deepEqual(by(two, LOST), ['b main']);
    b.w.says(chat, 'And now?');
    await two.settle();
    assert.deepEqual([by(two, LOST), by(two, 'And now?')], [['b main'], ['b part']]);
  });
}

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