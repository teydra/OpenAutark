// Piece D: a part that stays with a chat goes along when its agent moves to another PC (src/runtime/splits/stay-move.ts,
// handover.ts, agents/move.ts). Whatever the person writes there before, while and after the agent moves gets one answer, from
// the part – although each PC counts the lines of the chat by itself, and although a line can come before or after the hand-over.
// Owns: these assertions, on the two real PCs of two-pcs.ts. Never: an engine, a real channel, real waiting.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { MOVED_TEXT } from '../../../src/runtime/splits/handover.ts';
import { stayOf, stays } from '../../../src/runtime/splits/stays.ts';
import type { Brain } from '../integration/world.ts';
import { beats, TOM } from './stay-mail-rig.ts';
import { begun, done, readMark, twoPcs, type Two, type TwoPc } from './two-pcs.ts';

/** A part of the agent stays with a chat on PC a and rests; both PCs know the chat. */
async function staying(t: TestContext) {
  const two = twoPcs(t);
  const chat = two.a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Daily' }).id;
  await two.settle();
  const part = await begun(two, two.a, chat);
  return { two, a: two.a, b: two.b, chat, part };
}

const says = async (two: Two, on: TwoPc, chat: string, body: string) => { on.w.says(chat, body); await two.settle(); };
/** The turns that got these words, as 'b part': which PC, which of the agent's parts. */
const by = (two: Two, words: string) => two.got(words).map(({ pc, lane }) => `${pc} ${lane}`);
/** What a PC on an older release sends. */
const older = (answer: Record<string, unknown>) => { const { orders: _orders, ...rest } = answer; delete (rest.splits as { stays?: unknown }).stays; return rest; };
/** The part works until something stops it, the main part answers at once. */
const works: Brain = async (turn) => (turn.reason === 'split' ? { hang: true } : { text: 'Done.' });
/** The person's lines in this PC's order. */
const order = (pc: TwoPc, chat: string) => pc.w.chats.messages(chat, { limit: 100 }).filter((line) => line.authorKind === 'human').map((line) => line.body);
const number = (pc: TwoPc, chat: string, body: string) => pc.w.chats.messages(chat, { limit: 100 }).find((line) => line.body === body)?.seq;

test('a line before, while and after its agent moves: one answer each, from the part, though the lines have other numbers there', async (t) => {
  const { two, a, b, chat, part } = await staying(t);
  await two.link(false); // both PCs get a line while they do not reach each other
  await says(two, b, chat, 'Written at the notebook.');
  await says(two, a, chat, 'Written at the desk.');
  await two.link(true);
  assert.deepEqual(order(a, chat).slice(1), ['Written at the desk.', 'Written at the notebook.']);
  assert.deepEqual(order(b, chat).slice(1), ['Written at the notebook.', 'Written at the desk.'], 'each PC has its own order');

  let late: string | undefined;
  two.wire.change = (answer) => { // the old PC has said what it knows; the new one has not read it yet
    late ??= (b.w.says(chat, 'Meanwhile, at the notebook.'), a.w.says(chat, 'Meanwhile, at the desk.').id);
    return answer;
  };
  two.move(b);
  await two.settle();
  await says(two, b, chat, 'After it, at the notebook.');
  await says(two, a, chat, 'After it, at the desk.');

  for (const words of ['Written at the desk.', 'Written at the notebook.']) assert.deepEqual(by(two, words), ['a part'], words);
  for (const words of ['Meanwhile, at the notebook.', 'Meanwhile, at the desk.', 'After it, at the notebook.', 'After it, at the desk.']) assert.deepEqual(by(two, words), ['b part'], words);
  assert.equal(stayOf(b.w.db, part)?.rests, true);
  assert.equal(b.w.answers('main'), 0, 'no turn of the main part beside it');
});

test('the newest lines come to the new PC only after the hand-over: the part answers them, and none twice', async (t) => {
  const { two, a, b, chat } = await staying(t);
  await says(two, a, chat, 'Read on the old PC.');
  two.net.up = false; // what the part reads now, the new PC does not have yet when the agent comes to it
  await says(two, a, chat, 'Read there too, not known here.');
  two.net.up = true;
  let known: number | undefined = -1;
  two.wire.change = (answer) => { known = number(b, chat, 'Read there too, not known here.'); return answer; };
  two.move(b, b);
  await two.settle();
  assert.equal(known, undefined, 'the line was not here when the answer came');
  await says(two, a, chat, 'And one more.');

  assert.deepEqual(by(two, 'Read on the old PC.'), ['a part']);
  assert.deepEqual(by(two, 'Read there too, not known here.'), ['a part']);
  assert.deepEqual(by(two, 'And one more.'), ['b part']);
  assert.equal(b.w.answers('main'), 0);
});

test('a line that is gone meanwhile holds nothing up: the part rests at the new PC and answers the next one', async (t) => {
  const { two, a, b, chat, part } = await staying(t);
  await says(two, a, chat, 'Read on the old PC.');
  two.wire.change = (answer) => {
    const [place] = (answer.splits as { stays: Array<Record<string, string[]>> }).stays;
    for (const list of ['main', 'read', 'open']) place![list]!.push('msg_gone');
    return answer;
  };
  two.move(b);
  await two.settle();
  const stay = stayOf(b.w.db, part)!;
  assert.deepEqual([stay.rests, stay.rung <= stay.seen, by(two, 'Read on the old PC.')], [true, true, ['a part']]);
  assert.equal(b.w.answers('part'), 0, 'no turn for a line nobody has');
  await says(two, b, chat, 'And one more.');
  assert.deepEqual(by(two, 'And one more.'), ['b part']);
});

test('its turn is cut by the move: the part reads the same line again at the new PC, and only that one', async (t) => {
  const { two, a, b, chat, part } = await staying(t);
  await says(two, a, chat, 'Answered before.');
  two.think(async () => ({ hang: true })); // it works until something stops it
  a.w.says(chat, 'Cut in the middle.');
  await beats();
  assert.deepEqual([by(two, 'Cut in the middle.'), a.w.dispatcher.activity().length], [['a part'], 1]);
  two.think(done);
  two.move(b);
  await two.settle();
  assert.deepEqual(by(two, 'Cut in the middle.'), ['a part', 'b part']);
  const ended = (status: string) => new Set([a, b].flatMap((pc) => pc.w.runs.list(TOM, 100).filter((run) => run.splitId === part && run.status === status).map((run) => run.id)));
  assert.deepEqual([ended('done').size, ended('interrupted').size], [3, 1], 'its first turn, the line before, the cut line once: at the new PC');
  assert.deepEqual(by(two, 'Answered before.'), ['a part']);
  await says(two, b, chat, 'And one more.');
  assert.deepEqual(by(two, 'And one more.'), ['b part']);
  assert.equal(b.w.answers('main'), 0);
});

test('there and back again: at each stop the part answers what comes, and nothing it answered before', async (t) => {
  const { two, a, b, chat, part } = await staying(t);
  const lines: Array<[string, string]> = [];
  const stop = async (pc: TwoPc, words: string) => {
    two.move(pc);
    await two.settle();
    a.w.clock.advance(60_000);
    await says(two, pc === a ? b : a, chat, words); // from the PC it is not on
    lines.push([words, `${pc.id.slice(4)} part`]);
    a.w.clock.advance(60_000);
  };
  await stop(b, 'First stop.');
  await stop(a, 'Second stop.');
  await stop(b, 'Third stop.');
  assert.deepEqual(lines.map(([words]) => by(two, words)), lines.map(([, who]) => [who]));
  assert.equal(stayOf(b.w.db, part)?.rests, true);
  assert.equal(a.w.answers('main') + b.w.answers('main'), 0);
});

test('its main part does not answer lines once more that were answered on the old PC', async (t) => {
  const { two, a, b, chat, part } = await staying(t);
  await says(two, a, chat, 'Read on the old PC.');
  assert.ok(readMark(a.w, chat) > 0);
  two.move(b);
  await two.settle();
  assert.equal(b.w.answers('main'), 0);
  assert.equal(readMark(b.w, chat), readMark(a.w, chat), 'what the part has read is read here too');
  assert.ok(readMark(b.w, chat) >= stayOf(b.w.db, part)!.from, 'and what came before it');
});

test('the old PC runs an older release: the place does not come, and the main part answers as before', async (t) => {
  const { two, b, chat, part } = await staying(t);
  two.wire.change = older;
  two.move(b);
  await two.settle();
  assert.equal(stayOf(b.w.db, part), undefined);
  assert.equal(b.w.services.splits!.get(part)?.split.id, part, 'the part itself came');
  await says(two, b, chat, 'Is anybody there?');
  assert.deepEqual(by(two, 'Is anybody there?'), ['b main']);
});

test('it let go of its place on the new PC and its agent moves back while it works: the old PC does not put it back there', async (t) => {
  const { two, a, b, chat, part } = await staying(t);
  two.move(b);
  await two.settle();
  two.think(works);
  b.w.services.splits!.stayWith!(part); // a part like any other again: it has one more turn
  await beats(200);
  assert.deepEqual([stayOf(b.w.db, part), b.w.dispatcher.activity().length], [undefined, 1]);
  assert.equal(stayOf(a.w.db, part)?.conversationId, chat, 'the old PC still has the row it had');
  a.w.clock.advance(60_000);
  two.move(a);
  await beats(200);
  assert.deepEqual([stayOf(a.w.db, part), a.w.dispatcher.activity().length], [undefined, 1], 'it goes on there, with no place');
  a.w.says(chat, 'Is anybody there?');
  await beats(200);
  assert.deepEqual(by(two, 'Is anybody there?'), ['a main']);
});

test('its agent comes back from a PC on an older release, which knows no places: the part has the one it had here', async (t) => {
  const { two, a, b, chat, part } = await staying(t);
  two.wire.change = older;
  two.think(works);
  two.move(b);
  await beats(200);
  assert.deepEqual([stayOf(b.w.db, part), b.w.dispatcher.activity().length], [undefined, 1]);
  a.w.clock.advance(60_000);
  two.think(done);
  two.move(a);
  await two.settle();
  await says(two, b, chat, 'And one more.');
  assert.deepEqual([by(two, 'And one more.'), stayOf(a.w.db, part)?.rests], [['a part'], true]);
});

test('an older release reads in the answer what it always did', async (t) => {
  const { two, b, part } = await staying(t);
  two.move(b);
  await two.settle();
  const answer = two.wire.answers.at(-1) as { ok: unknown; splits: Record<string, Array<Record<string, unknown>>> };
  assert.equal(answer.ok, true);
  const { groups, splits, runs, items } = answer.splits;
  assert.deepEqual([groups!.length, splits!.map((row) => [row.id, row.status, row.error])], [1, [[part, 'stopped', MOVED_TEXT]]]);
  assert.ok(runs!.length && items!.length);
});

test('places that make no sense never keep the parts from coming, nor the right one', async (t) => {
  const { two, a, b, chat, part } = await staying(t);
  await says(two, a, chat, 'Read on the old PC.');
  two.wire.change = (answer) => {
    const wire = answer.splits as { stays: unknown[] };
    const right = wire.stays[0] as Record<string, unknown>;
    wire.stays = [
      null, 7, 'a', [], {}, { ...right, conversationId: 5 }, { ...right, since: 'today' }, { ...right, rests: 'yes' },
      { ...right, splitId: 'sp_nobody' }, // a place without its part
      { ...right, notes: [null, { text: 4, at: 1 }, { text: 'No time.' }], owner: 9, called: 'wake', read: [...right.read as string[], 3, null], open: 'all', owed: { a: 1 } },
    ];
    return answer;
  };
  two.move(b);
  await two.settle();
  assert.deepEqual(stays(b.w.db).map((stay) => [stay.splitId, stay.notes, stay.owner, stay.called, stay.rests]), [[part, [], undefined, undefined, true]]);
  await says(two, b, chat, 'And one more.');
  assert.deepEqual([by(two, 'Read on the old PC.'), by(two, 'And one more.')], [['a part'], ['b part']]);
});
