// Piece D: what can be different when the place of a part that stays comes to the new PC (src/runtime/agents/move.ts,
// splits/stay-move.ts): the old PC's lines cannot be had, the old PC answers only days later, the task there is over by then,
// the part was told something it has not read, or old messages went there and not yet here (chat/old-lines.ts). In each case
// every line still gets one answer.
// Owns: these assertions, on the two real PCs of two-pcs.ts. Never: an engine, a real channel, real waiting.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { removeOldLines } from '../../../src/runtime/chat/old-lines.ts';
import { openOrders } from '../../../src/runtime/context/orders.ts';
import { PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import { endStay } from '../../../src/runtime/splits/stay-end.ts';
import { stayOf, stays } from '../../../src/runtime/splits/stays.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { beats, TOM } from './stay-mail-rig.ts';
import { begun, done, twoPcs, type Two, type TwoPc } from './two-pcs.ts';

/** A part of the agent stays on PC a, in a chat or in the thread of a task, and rests; both PCs know it. */
async function staying(t: TestContext, where: 'chat' | 'task' = 'chat') {
  const two = twoPcs(t);
  const { a, b } = two;
  let chat: string;
  if (where === 'task') {
    chat = a.w.tasks.create({ title: 'Ten days of reports', assigneeKind: 'agent', assigneeId: TOM, createdBy: 'human' }).id;
    await two.settle();
    assert.equal(threadOf(a.w.services, chat, TOM).id, chat);
  } else chat = a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Daily' }).id;
  await two.settle();
  const part = await begun(two, a, chat, where === 'task' ? chat : undefined);
  return { two, a, b, chat, part };
}

const says = async (two: Two, on: TwoPc, chat: string, body: string) => { on.w.says(chat, body); await two.settle(); };
const by = (two: Two, words: string) => two.got(words).map(({ pc, lane }) => `${pc} ${lane}`);
/** Only the part's turns: while no hand-over is here, the main part's first turn is shown older lines once more, as any agent's after a move. */
const byPart = (two: Two, words: string) => by(two, words).filter((one) => one.endsWith('part'));
const owed = (pc: TwoPc) => new KvRepo(pc.w.db).get<string>('move.handover', TOM);

test('the old PC answers, but its lines cannot be had: nothing of the place is taken before they are here', async (t) => {
  const { two, a, b, chat, part } = await staying(t);
  await says(two, a, chat, 'Read on the old PC.');
  const pull = a.handlers.get(PULL_METHOD)!;
  two.wire.change = (answer) => { a.handlers.set(PULL_METHOD, async () => { throw new Error('the disk is slow'); }); return answer; };
  two.move(b);
  await two.settle();
  assert.deepEqual([stays(b.w.db), owed(b), b.w.services.splits!.get(part)], [[], 'dev_a', undefined], 'asked for again later');
  await says(two, b, chat, 'Is anybody there?');
  assert.deepEqual(by(two, 'Is anybody there?'), ['b main'], 'nobody waits for it');

  a.handlers.set(PULL_METHOD, pull);
  two.wire.change = undefined;
  b.core.online('dev_a');
  await two.settle();
  assert.deepEqual([stayOf(b.w.db, part)?.rests, owed(b)], [true, undefined]);
  await says(two, a, chat, 'And one more.');
  assert.deepEqual([byPart(two, 'Read on the old PC.'), by(two, 'Is anybody there?'), by(two, 'And one more.')], [['a part'], ['b main'], ['b part']]);
});

test('the old PC was out of reach: the main part answers until the place comes, then the part, and no line twice', async (t) => {
  const { two, a, b, chat, part } = await staying(t);
  await says(two, a, chat, 'Read on the old PC.');
  await two.link(false);
  await says(two, a, chat, 'Read there too, not known here.');
  two.move(b);
  await two.settle();
  assert.equal(owed(b), 'dev_a');
  await says(two, b, chat, 'Is anybody there?');
  await says(two, a, chat, 'Written where the agent is no more.');
  assert.deepEqual([by(two, 'Is anybody there?'), by(two, 'Written where the agent is no more.')], [['b main'], []]);

  await two.link(true);
  assert.deepEqual([stayOf(b.w.db, part)?.rests, owed(b)], [true, undefined]);
  await says(two, b, chat, 'And one more.');
  assert.deepEqual([byPart(two, 'Read on the old PC.'), by(two, 'Read there too, not known here.'), by(two, 'Is anybody there?'), by(two, 'And one more.')],
    [['a part'], ['a part'], ['b main'], ['b part']]);
  assert.equal(by(two, 'Written where the agent is no more.').length, 1);
});

const over: ReadonlyArray<[string, (pc: TwoPc, task: string) => unknown, string[]]> = [
  ['closed', (pc, task) => pc.w.tasks.finish(task, { status: 'done', summary: 'Done.' }, HUMAN_ID), ['b main']],
  ['removed', (pc, task) => pc.w.tasks.remove(task, HUMAN_ID), []],
];
for (const [name, act, after] of over) {
  test(`its task was ${name} on the new PC as the place came: the part holds it no longer`, async (t) => {
    const { two, a, b, chat, part } = await staying(t, 'task');
    await says(two, a, chat, 'Read on the old PC.');
    two.wire.change = (answer) => { act(b, chat); return answer; };
    two.move(b);
    await two.settle();
    assert.deepEqual([stays(b.w.db), b.w.services.splits!.get(part)?.split.status], [[], 'done']);
    if (after.length) await says(two, b, chat, 'One more thing.');
    assert.deepEqual([by(two, 'Read on the old PC.'), by(two, 'One more thing.')], [['a part'], after]);
  });
}

test('what it was told, and that turn cut by the move: it reads it at the new PC', async (t) => {
  const { two, a, b, chat, part } = await staying(t, 'task');
  two.think(async () => ({ hang: true }));
  a.w.services.splits!.noteFor!(part, 'The server moved to a new address.');
  await beats();
  assert.deepEqual(by(two, 'The server moved'), ['a part']);
  two.think(done);
  two.move(b);
  await two.settle();
  assert.deepEqual(by(two, 'The server moved'), ['a part', 'b part']);
  assert.deepEqual([stayOf(b.w.db, part)?.notes, stayOf(b.w.db, part)?.rests], [[], true]);
  await says(two, b, chat, 'And one more.');
  assert.deepEqual([by(two, 'And one more.'), by(two, 'The server moved')], [['b part'], ['a part', 'b part']]);
});

test('its origin called it back and the move cut its last turn: it has that turn at the new PC and ends, and the next line is the main part\'s', async (t) => {
  const { two, a, b, chat, part } = await staying(t);
  two.think(async () => ({ hang: true }));
  a.w.services.splits!.callBack!(part, true);
  await beats();
  assert.equal(a.w.dispatcher.activity().length, 1);
  two.think(async (turn) => ({ text: turn.reason === 'split' ? 'All ten reports are written.' : 'Good.' }));
  two.move(b);
  await two.settle();
  assert.deepEqual([b.w.services.splits!.get(part)?.split.status, stays(b.w.db)], ['done', []]);
  assert.deepEqual(by(two, 'All ten reports are written.'), ['b main'], 'its last words reach its origin');
  await says(two, b, chat, 'And one more.');
  assert.deepEqual(by(two, 'And one more.'), ['b main']);
});

/** The person asks for a report on each of 20 days, the part answers, and then the chat's time takes the oldest on PC a alone. */
async function weeks(two: Two, chat: string): Promise<string[]> {
  const { a, b } = two;
  a.w.chats.update(chat, { settings: { keep: 'week' } }, HUMAN_ID);
  const asked = Array.from({ length: 20 }, (_, day) => `Report ${day + 1}, please.`);
  for (const words of asked) { a.w.clock.advance(86_400_000); await says(two, a, chat, words); }
  await removeOldLines(a.w.services);
  assert.deepEqual([holds(a, chat, asked[0]!), holds(a, chat, asked[19]!)], [false, true]);
  assert.deepEqual(asked.map((words) => by(two, words)), asked.map(() => ['a part']));
  return asked.filter((words) => holds(b, chat, words));
}
/** The person's lines that stand open for the main part. */
const open = (pc: TwoPc) => openOrders(pc.w.services, TOM).whole.map((line) => line.message.body);
const holds = (pc: TwoPc, chat: string, body: string) => pc.w.chats.messages(chat, { limit: 200 }).some((line) => line.body === body);

test('old messages went on the old PC and not yet on the new one: the part is given none of them as new', async (t) => {
  const { two, b, chat, part } = await staying(t);
  const asked = await weeks(two, chat);
  assert.equal(asked.length, 20, 'the new PC still has them all');
  two.clear();
  two.move(b);
  await two.settle();
  await says(two, b, chat, 'And one more.');
  assert.deepEqual([by(two, 'And one more.'), asked.filter((words) => two.got(words).length)], [['b part'], []]);
  assert.equal(stayOf(b.w.db, part)?.came, undefined, 'and it keeps no names of them');
  assert.equal(b.w.answers('main'), 0);
  assert.deepEqual(open(b), [], 'nor does one stand open for the main part');
});

test('old messages went on the old PC and the stay ended there: at the new PC none of them is open for the main part', async (t) => {
  const { two, a, b, chat, part } = await staying(t);
  await weeks(two, chat);
  endStay(a.w.services, part, 'Reports', { wake: false });
  await two.settle();
  assert.deepEqual(open(a), []);
  two.move(b);
  await two.settle();
  await says(two, b, chat, 'And one more.');
  assert.deepEqual(open(b), ['And one more.']);
});

test('a line from before that time came late, and the move cut its turn: the part reads it at the new PC', async (t) => {
  const { two, a, b, chat } = await staying(t);
  await two.link(false);
  await says(two, b, chat, 'Written long ago, with no link.');
  await weeks(two, chat);
  two.think(async () => ({ hang: true }));
  two.net.up = true;
  a.core.online('dev_b'); b.core.online('dev_a');
  await beats(200);
  assert.deepEqual([by(two, 'Written long ago'), a.w.dispatcher.activity().length], [['a part'], 1]);
  two.think(done);
  two.move(b);
  await two.settle();
  assert.deepEqual(by(two, 'Written long ago'), ['a part', 'b part']);
});
