// Piece D: two lines whose order is not the same on both PCs. The person writes one at the notebook while it reaches nobody, then
// one at the desk, where the agent is and its part answers. The agent moves to the notebook: there the unread line stands before
// the answered one, and no bookmark says both. The answered one is kept by name (splits/stays.ts `came`).
// Owns: that the part gets the unread one once and the answered one never again, as input and mid-turn, that nobody else sees
// anything else than before, and that an unread one the main part owes goes to it alone. Never: an engine, a real channel, real waiting.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { steerOther, steerTurn } from '../../../src/runtime/agents/dispatch-steer.ts';
import { ringHeld } from '../../../src/runtime/agents/held-chat.ts';
import type { TurnControl } from '../../../src/runtime/agents/turn-types.ts';
import { openOrders } from '../../../src/runtime/context/orders.ts';
import { LINES } from '../../../src/runtime/splits/stay-move.ts';
import { due, keepStay, stayOf, turnRead } from '../../../src/runtime/splits/stays.ts';
import { agent } from '../chat/harness.ts';
import { beats, TOM } from './stay-mail-rig.ts';
import { begun, done, readMark, twoPcs, type Two, type TwoPc } from './two-pcs.ts';

const UNREAD = 'Written at the notebook.';
const ANSWERED = 'Written at the desk.';

const lines = (pc: TwoPc, chat: string) => pc.w.chats.messages(chat, { limit: 100 }).filter((line) => line.authorKind === 'human');
const line = (pc: TwoPc, chat: string, body: string) => lines(pc, chat).find((one) => one.body === body)!;
const by = (two: Two, words: string) => two.got(words).map(({ pc, lane }) => `${pc} ${lane}`);

/** The agent has just moved to b, where the unread line stands before the answered one. `meet`: as the hand-over comes in, before it is taken. */
async function crossed(t: TestContext, meet: (two: Two) => void = () => {}) {
  const two = twoPcs(t);
  const { a, b } = two;
  const chat = a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Daily' }).id;
  await two.settle();
  const part = await begun(two, a, chat);
  await two.link(false);
  b.w.says(chat, UNREAD);
  a.w.says(chat, ANSWERED);
  await two.settle();
  assert.deepEqual([by(two, UNREAD), by(two, ANSWERED)], [[], ['a part']]);
  two.wire.change = (answer) => { meet(two); return answer; };
  two.net.up = true; // the agent moves before the old PC has the line from here
  two.move(b, b);
  return { two, a, b, chat, part };
}

test('the unread line is its next input, once; the answered one is not in it, and both are read then', async (t) => {
  const { two, a, b, chat, part } = await crossed(t);
  let during: string[] | undefined;
  two.think(async (turn) => { if (turn.reason === 'split') during ??= stayOf(b.w.db, part)?.came; return { text: 'Done.' }; });
  await two.settle();
  assert.deepEqual(lines(b, chat).slice(1).map((one) => one.body), [UNREAD, ANSWERED]);
  assert.deepEqual(during, [line(b, chat, ANSWERED).id], 'kept by name while the other one is unread');
  assert.deepEqual([by(two, UNREAD), by(two, ANSWERED)], [['b part'], ['a part']]);

  const stay = stayOf(b.w.db, part)!;
  assert.equal(stay.came, undefined, 'nothing is kept once the bookmark says it');
  assert.ok(stay.seen >= line(b, chat, ANSWERED).seq);
  assert.ok(readMark(b.w, chat) >= line(b, chat, ANSWERED).seq);

  a.w.says(chat, 'And one more.');
  await two.settle();
  assert.deepEqual([by(two, 'And one more.'), by(two, UNREAD), by(two, ANSWERED)], [['b part'], ['b part'], ['a part']]);
  assert.equal(b.w.answers('main'), 0);
});

test('told into a turn of the part that runs: the unread line, not the answered one', async (t) => {
  const { two, b, chat, part } = await crossed(t);
  two.think(async () => ({ hang: true }));
  await beats(200);
  const stay = stayOf(b.w.db, part)!;
  assert.deepEqual([b.w.dispatcher.activity().length, stay.came], [1, [line(b, chat, ANSWERED).id]]);

  const told: string[] = [];
  const engine = { id: 'claude', steer: async (_runId: string, text: string) => { told.push(text); return true; } };
  const run = (lastSeq: number) => ({ agentId: TOM, runId: 'run_x', split: { splitId: part }, control: { lastSeq, steeredSeq: 0, engine } as unknown as TurnControl });
  const own = run(stay.seen); // its input ended before these lines
  assert.equal(await steerTurn(b.w.services, own, chat, () => true), 'all');
  const other = run(0); // it took its place in this very turn
  assert.equal(await steerOther(b.w.services, other, chat, () => true), 'all');
  assert.equal(told.length, 2);
  for (const text of told) assert.deepEqual([text.split(UNREAD).length - 1, text.split(ANSWERED).length - 1], [1, 0], text);
  const last = line(b, chat, ANSWERED).seq;
  assert.deepEqual([own.control.steeredSeq, other.control.others?.get(chat)?.seq], [last, last], 'both lines are behind it');

  const main = { agentId: TOM, runId: 'run_y', control: { lastSeq: stay.from, steeredSeq: 0, engine } as unknown as TurnControl };
  await steerTurn(b.w.services, main, chat, () => true);
  assert.equal(told.length, 2, 'the main part is told neither');
});

test('a turn that did not get as far keeps it by name, one that did lets it go', async (t) => {
  const { two, b, chat, part } = await crossed(t);
  two.think(async () => ({ hang: true }));
  await beats(200);
  const answered = line(b, chat, ANSWERED);
  turnRead(b.w.services, part, line(b, chat, UNREAD).seq, 'rests');
  assert.deepEqual([stayOf(b.w.db, part)?.came, due(b.w.db, stayOf(b.w.db, part)!)], [[answered.id], false], 'still above the bookmark, so its name still says that it is read');
  turnRead(b.w.services, part, answered.seq, 'rests');
  assert.deepEqual([stayOf(b.w.db, part)?.came, stayOf(b.w.db, part)?.seen], [undefined, answered.seq]);
});

test('its agent moves on while the line is unread: the names go along, and the answered one is not answered again there', async (t) => {
  const { two, a, b, chat, part } = await crossed(t, ({ b: here }) => { (here.w.org as { add(a: unknown): unknown }).add(agent(TOM, 'Tom', { deviceId: 'dev_b', status: 'paused' })); });
  await two.settle();
  assert.deepEqual([by(two, UNREAD), stayOf(b.w.db, part)?.came], [[], [line(b, chat, ANSWERED).id]]);
  two.b.w.clock.advance(60_000);
  two.move(a);
  await two.settle();
  assert.deepEqual([by(two, UNREAD), by(two, ANSWERED)], [['a part'], ['a part']]);
  assert.deepEqual([stayOf(a.w.db, part)?.rests, stayOf(a.w.db, part)?.came, a.w.answers('main') + b.w.answers('main')], [true, undefined, 0]);
});

test('its stay ends while the line is unread: the main part answers that one, and is told that the other one is done', async (t) => {
  const tom = (status: 'idle' | 'paused') => agent(TOM, 'Tom', { deviceId: 'dev_b', status });
  const { two, b, chat, part } = await crossed(t, ({ b: here }) => { (here.w.org as { add(a: unknown): unknown }).add(tom('paused')); });
  await two.settle();
  assert.deepEqual([by(two, UNREAD), stayOf(b.w.db, part)?.came], [[], [line(b, chat, ANSWERED).id]]);
  b.w.services.splits!.stop({ splitId: part }, TOM);
  assert.equal(stayOf(b.w.db, part), undefined);

  (b.w.org as { add(a: unknown): unknown }).add(tom('idle'));
  b.w.bus.emit('agent.upserted', tom('idle'));
  await two.settle();
  assert.deepEqual(by(two, UNREAD), ['b main']);
  const input = b.w.turns.at(-1)!.input;
  const named = (body: string) => new RegExp(`#${line(b, chat, body).seq}\\b`);
  const [owed, had] = input.match(/has not read them, so I answer them now: ([^.]*)\. It has read and answered these already, so they are not open: ([^.]*)\./)?.slice(1) ?? [];
  assert.match(owed ?? '', named(UNREAD), input);
  assert.match(had ?? '', named(ANSWERED), input);
  assert.doesNotMatch(owed!, named(ANSWERED));
  const open = openOrders(b.w.services, TOM).whole.map((order) => order.message.body);
  assert.deepEqual([open.includes(UNREAD), open.includes(ANSWERED)], [true, false], 'now both are read: one is open work, the other is not');
});

test('its stay ends after the unread line was taken back: the main part hears of its end and has no line to answer', async (t) => {
  const tom = (status: 'idle' | 'paused') => agent(TOM, 'Tom', { deviceId: 'dev_b', status });
  const { two, b, chat, part } = await crossed(t, ({ b: here }) => { (here.w.org as { add(a: unknown): unknown }).add(tom('paused')); });
  await two.settle();
  b.w.chats.removeMessage(line(b, chat, UNREAD).id, 'human');
  b.w.services.splits!.stop({ splitId: part }, TOM);
  assert.equal(stayOf(b.w.db, part), undefined);
  assert.ok(readMark(b.w, chat) >= line(b, chat, ANSWERED).seq);

  (b.w.org as { add(a: unknown): unknown }).add(tom('idle'));
  b.w.bus.emit('agent.upserted', tom('idle'));
  await two.settle();
  const [end, ...more] = b.w.turns.map((turn) => turn.input);
  assert.match(end!, /# Split results/, 'the one turn of the main part is for the end of the part');
  assert.doesNotMatch(end!, /has not read them|Written at the/);
  assert.deepEqual([more, b.w.wakes.list(TOM).length], [[], 0]);
  b.w.says(chat, 'And one more.');
  await two.settle();
  assert.deepEqual([by(two, 'And one more.'), by(two, ANSWERED)], [['b main'], ['a part']]);
});

test('for the answered line alone the part does not start', async (t) => {
  const { two, b, chat, part } = await crossed(t);
  await two.settle();
  two.clear();
  const stay = stayOf(b.w.db, part)!;
  const last = line(b, chat, ANSWERED);
  // As it stands when the line before it was taken back: nothing else is unread, and one rang for it.
  const alone = { ...stay, seen: last.seq - 1, rung: last.seq, came: [last.id] };
  keepStay(b.w.services, alone);
  assert.deepEqual([due(b.w.db, alone), due(b.w.db, { ...alone, came: undefined })], [false, true]);
  b.w.wakes.wake({ agentId: TOM, reason: 'message', conversationId: chat });
  ringHeld(b.w.services, TOM);
  b.w.look();
  await two.settle();
  assert.deepEqual([b.w.answers('part'), b.w.answers('main'), b.w.wakes.list(TOM).length], [0, 0, 0]);
  two.think(done);
  b.w.says(chat, 'And one more.');
  await two.settle();
  assert.deepEqual([by(two, 'And one more.'), by(two, ANSWERED)], [['b part'], []]);
});

const seqOf = (pc: TwoPc, chat: string, body: string) => Number(pc.w.db.get<{ seq: number }>('SELECT seq FROM messages WHERE conversation_id = ? AND body = ?', [chat, body])!.seq);

/** The agent moves from a to b, where UNREAD stands before more lines than a place has room to name, all read by the part on a. `then`: what a gets before the move. */
async function many(t: TestContext, then: (two: Two, chat: string) => Promise<void>) {
  const two = twoPcs(t);
  const { a, b } = two;
  const [chat, aside] = ['Daily', 'Aside'].map((title) => a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title }).id) as [string, string];
  await two.settle();
  const part = await begun(two, a, chat);
  await two.link(false);
  for (let n = 0; n < LINES + 20; n++) a.w.says(chat, `Report ${n}.`, { silent: true });
  const { seq: last } = a.w.says(chat, ANSWERED, { silent: true });
  keepStay(a.w.services, { ...stayOf(a.w.db, part)!, seen: last, rung: last });
  await then(two, chat);
  two.think(done);
  two.clear();
  return { two, a, b, chat, aside, part };
}
/** `says` on b, where a's lines are not yet, and the link up again; `known`: a gets it before the agent moves. */
const before = (known: boolean, options: { silent?: true }) => async (two: Two, chat: string) => {
  two.b.w.says(chat, UNREAD, options);
  await two.settle();
  two.think(async () => ({ hang: true })); // the move cuts a turn that was given it
  two.net.up = true;
  if (!known) return;
  two.a.core.online('dev_b'); two.b.core.online('dev_a');
  await beats(400);
};

for (const [name, known, options, who] of [
  ['it rang for the part, and the move cut that turn: the part gets it', true, {}, 'b part'],
  ['a quiet one that the part had not read yet: the main part is told of it', true, { silent: true }, 'b main'],
  ['one the old PC never had: the main part is told of it', false, { silent: true }, 'b main'],
] as const) {
  test(`an unread line stands before more read ones than the place names; ${name}, once, and nobody gets the read ones`, async (t) => {
    const { two, b, chat, aside } = await many(t, before(known, options));
    two.move(b);
    await two.settle();
    assert.ok(seqOf(b, chat, UNREAD) < seqOf(b, chat, 'Report 0.'));
    b.w.says(aside, 'Something else.');
    await two.settle();
    b.w.says(chat, 'And one more.');
    await two.settle();
    assert.deepEqual([by(two, UNREAD), by(two, 'And one more.')], [[who], ['b part']]);
    assert.deepEqual([by(two, 'Report '), by(two, ANSWERED)], [[], []]);
  });
}

test('it moves on while such a line is unread: the part gets it at the next PC, and of the read ones only those the place has no room to name', async (t) => {
  const { two, a, b, chat, part } = await many(t, before(true, {}));
  const tom = (deviceId: string) => agent(TOM, 'Tom', { deviceId, status: 'paused' });
  two.wire.change = (answer) => { (b.w.org as { add(a: unknown): unknown }).add(tom('dev_b')); return answer; };
  two.move(b);
  await two.settle();
  assert.deepEqual([by(two, UNREAD), stayOf(b.w.db, part)!.came!.length > LINES], [[], true]);
  two.wire.change = undefined;
  // On the next PC that line stands before the read ones as well.
  a.w.db.run('UPDATE messages SET seq = -seq WHERE conversation_id = ?', [chat]);
  const order = b.w.db.all<{ id: string }>('SELECT id FROM messages WHERE conversation_id = ? ORDER BY seq', [chat]).map((one) => one.id);
  order.forEach((id, n) => a.w.db.run('UPDATE messages SET seq = ? WHERE id = ?', [n + 1, id]));
  b.w.clock.advance(60_000); // the parts that come are newer than those that stood here
  two.move(a);
  await two.settle();
  a.w.says(chat, 'And one more.');
  await two.settle();
  assert.deepEqual([by(two, UNREAD), by(two, 'And one more.'), by(two, ANSWERED)], [['a part'], ['a part'], []]);
  // Kept by name are the reports and ANSWERED, LINES + 21; LINES - 1 of them travel. The oldest 22 come again, rather than an unread one never.
  assert.deepEqual([0, 21, 22, LINES + 19].map((n) => by(two, `Report ${n}.`)), [['a part'], ['a part'], [], []]);
});

for (const late of [false, true]) {
  test(`an unread line stands before hundreds kept by name, and the place comes ${late ? 'late' : 'in time'}: the main part is told of it, once`, async (t) => {
    const two = twoPcs(t, done, !late);
    const { a, b } = two;
    const [chat, aside] = ['Daily', 'Aside'].map((title) => a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title }).id) as [string, string];
    await two.settle();
    const part = await begun(two, a, chat);
    await two.link(false);
    a.w.says(chat, ANSWERED);
    await two.settle();
    (late ? a : b).w.says(chat, UNREAD, { silent: true });
    if (!late) await two.link(true);
    // As an earlier move leaves it: what came after that line has been read, and only its names say so.
    const came = Array.from({ length: LINES - 1 }, (_, n) => a.w.says(chat, `Report ${n}.`, { silent: true }).id);
    keepStay(a.w.services, { ...stayOf(a.w.db, part)!, came });
    await two.link(true);
    if (late) await two.link(false);
    two.clear();
    two.move(b, b);
    await two.settle();
    if (late) await two.link(true);
    b.w.says(aside, 'Something else.');
    await two.settle();
    b.w.says(chat, 'And one more.');
    await two.settle();
    assert.deepEqual([by(two, UNREAD), by(two, 'And one more.')], [['b main'], ['b part']]);
    assert.deepEqual([by(two, 'Report '), by(two, ANSWERED)], [[], []]);
  });
}

test('a line the main part still owes stands before one that was read there: the main part gets it, once, and the part never', async (t) => {
  const two = twoPcs(t);
  const { a, b } = two;
  const [chat, aside] = ['Daily', 'Aside'].map((title) => a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title }).id) as [string, string];
  await two.settle();
  const part = await begun(two, a, chat);
  await two.link(false);
  b.w.says(chat, UNREAD, { silent: true });
  a.w.says(chat, ANSWERED);
  await two.settle();
  await two.link(true);
  assert.deepEqual([by(two, UNREAD), by(two, ANSWERED)], [[], ['a part']], 'a quiet line starts no turn');
  // As when the part came to stay only now: all lines up to here are the main part's, and it has not read the last one.
  const last = line(a, chat, UNREAD).seq;
  assert.ok(readMark(a.w, chat) < last);
  keepStay(a.w.services, { ...stayOf(a.w.db, part)!, from: last, seen: last, rung: last });
  two.move(b);
  await two.settle();
  assert.deepEqual(lines(b, chat).slice(1).map((one) => one.body), [UNREAD, ANSWERED]);
  assert.deepEqual(two.wire.answers.at(-1)!.splits && (two.wire.answers.at(-1)!.splits as { stays: Array<{ owed: string[] }> }).stays[0]!.owed, [line(b, chat, UNREAD).id]);

  b.w.says(aside, 'Something else.');
  await two.settle();
  assert.deepEqual([by(two, UNREAD), by(two, ANSWERED)], [['b main'], ['a part']]);
  b.w.says(chat, 'And one more.');
  await two.settle();
  assert.deepEqual([by(two, 'And one more.'), by(two, UNREAD), by(two, ANSWERED)], [['b part'], ['b main'], ['a part']]);
});
