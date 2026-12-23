// What a start runs again (22.12.2026, the phone's proof logs: one message seemed to run 28 times after restarts): a message
// whose turn ended never runs again; the brake's count of automatic turns (tasks/ownership.ts) goes on over a restart; a task
// turn that a crash cuts off is taken up again, but not for ever; a quit, an update or a shutdown of the PC counts nothing.
// Owns: these assertions only, on one database started several times (world.ts). Never: real engines, timers or a network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPaused } from '../../../src/shared/model/tasks.ts';
import { BRAKE_TURNS } from '../../../src/runtime/tasks/ownership.ts';
import { recordShutdownRuns } from '../../../src/runtime/runs/journal.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import type { ManualClock } from '../fakes.ts';
import { agent } from '../chat/harness.ts';
import { boot, type Brain, type World } from './world.ts';

const TOM = 'ag_tom';
/** agents/turn-cuts.ts CRASH_CUTS, as the person meets it. */
const CRASHES = 3;

/** One start of the runtime on `last`'s database and clock (or on a new one). */
function start(brain: Brain, last?: { db: Db; clock: ManualClock }) {
  const w = boot({ agents: [agent(TOM, 'Tom')], brain, ...(last ? { db: last.db, clock: last.clock } : {}) });
  const settings = w.services.settings.get();
  w.services.settings.get = () => ({ ...settings, routing: { ...settings.routing, allowPaidFallback: true } });
  w.start();
  return w;
}

test('a message whose turn ended never runs again, however often the runtime starts', async (t) => {
  const answer: Brain = async () => ({ text: 'Done.' });
  let w = start(answer);
  t.after(() => { w.crash(); w.db.close(); });
  const chat = w.chats.create({ agentIds: [TOM], createdBy: 'human' });
  const line = w.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Finish the report.' });
  await w.settle();
  assert.equal(w.turns.length, 1);
  for (let i = 0; i < 5; i++) {
    w.crash();
    w = start(answer, w);
    await w.settle();
    assert.equal(w.turns.length, 0, `start ${i + 2} runs nothing`);
  }
  assert.equal(w.db.all('SELECT id FROM runs').length, 1, 'one run for the message');
  assert.ok(line);
});

test('the brake counts on over a restart: the automatic turns of every start are one row', async (t) => {
  const PER_START = 6;
  let ended = 0;
  let taskId = '';
  /** Works PER_START turns after each start; the next one is cut off by the crash. */
  const works = (): Brain => {
    let left = PER_START;
    return async ({ call }) => {
      if (left-- <= 0) return { hang: true };
      await call('tasks.save', { id: taskId, notes: `Step ${++ended} is done.` });
      return { text: `Went on ${ended}.` };
    };
  };
  let w = start(works());
  t.after(() => { w.crash(); w.db.close(); });
  taskId = w.tasks.create({ title: 'Write the notes', assigneeKind: 'agent', assigneeId: TOM, createdBy: 'human' }).id;
  await w.settle();
  let starts = 1;
  for (; starts < 10 && !isPaused(w.tasks.get(taskId)!); starts++) {
    w.crash();
    w = start(works(), w);
    await w.settle();
  }
  t.diagnostic(`${ended} turns ended in ${starts} starts`);
  assert.ok(isPaused(w.tasks.get(taskId)!), 'the brake holds although no single start had BRAKE_TURNS turns');
  assert.ok(starts > 2 && ended <= BRAKE_TURNS + 1, `${ended} turns in ${starts} starts`);
});

/** How a runtime can end while a turn runs. */
const ENDS: Record<'crash' | 'quit' | 'quit, the turn still open', (w: World) => Promise<void>> = {
  crash: async (w) => { w.crash(); },
  /** A quit, an update, the PC's shutdown (main/desktop.ts): the dispatcher stops its turns itself. */
  quit: async (w) => { await w.dispatcher.stop(); w.crash(); },
  /** The same, but the PC was off before the turn had closed. */
  'quit, the turn still open': async (w) => { recordShutdownRuns(w.services, w.dispatcher.activity().map((run) => run.runId)); w.crash(); },
};

test('a task turn that a crash cuts off is taken up again; the third in a row pauses the task, and Resume starts afresh', async (t) => {
  const hang: Brain = async () => ({ hang: true });
  let w = start(hang);
  t.after(() => { w.crash(); w.db.close(); });
  const task = w.tasks.create({ title: 'Write the notes', assigneeKind: 'agent', assigneeId: TOM, createdBy: 'human' });
  await w.settle(12);
  assert.equal(w.turns.length, 1, 'it starts');
  const starts = async (count: number) => {
    let turns = 0;
    for (let i = 0; i < count; i++) {
      w.crash();
      w = start(hang, w);
      await w.settle(12);
      turns += w.turns.length;
    }
    return turns;
  };
  assert.equal(await starts(CRASHES - 1), CRASHES - 1, 'a turn that was cut off is taken up again');
  assert.equal(await starts(2 * BRAKE_TURNS), 0, 'after the third crash in a row it does not begin again');
  assert.ok(isPaused(w.tasks.get(task.id)!));
  const why = () => w.chats.messages(task.id).filter((message) => (message.body ?? '').includes(`Autark paused this task: the app stopped in the middle of its turn ${CRASHES} times in a row`)).length;
  assert.equal(why(), 1, 'its room says why, once');
  w.tasks.resume(task.id, 'human');
  await w.settle(12);
  assert.equal(w.turns.length, 1, 'Resume goes on');
  assert.equal(await starts(CRASHES - 1), CRASHES - 1, 'with the same three tries');
  assert.equal(await starts(3), 0);
  assert.equal(why(), 2);
});

for (const how of ['quit', 'quit, the turn still open'] as const) test(`an ordinary restart counts nothing (${how}): the turn goes on at every start`, async (t) => {
  const hang: Brain = async () => ({ hang: true });
  let w = start(hang);
  t.after(() => { w.crash(); w.db.close(); });
  const task = w.tasks.create({ title: 'Write the notes', assigneeKind: 'agent', assigneeId: TOM, createdBy: 'human' });
  await w.settle(12);
  for (let i = 0; i < 2 * BRAKE_TURNS; i++) {
    await ENDS[how](w);
    w = start(hang, w);
    await w.settle(12);
    assert.equal(w.turns.length, 1, `start ${i + 2} takes it up again`);
    assert.ok(!isPaused(w.tasks.get(task.id)!), `not paused at start ${i + 2}`);
  }
});

for (const how of ['quit', 'quit, the turn still open', 'crash'] as const) test(`a task that gets on is not paused, however often a turn of it is cut off (${how})`, async (t) => {
  let done = 0;
  /** The first turn of a start works and sets the next time; the turn at that time is cut off. */
  const works = (id: () => string): Brain => {
    let turn = 0;
    return async ({ call, services }) => {
      if (turn++ > 0) return { hang: true };
      await call('tasks.save', { id: id(), at: new Date(services.clock.now() + 3_600_000).toISOString(), notes: `Step ${++done} is done.` });
      return { text: `Step ${done}.` };
    };
  };
  let taskId = '';
  let w = start(works(() => taskId));
  t.after(() => { w.crash(); w.db.close(); });
  taskId = w.tasks.create({ title: 'Write the notes', assigneeKind: 'agent', assigneeId: TOM, createdBy: 'human' }).id;
  await w.settle();
  for (let i = 0; i < BRAKE_TURNS + 5; i++) {
    assert.equal(done, i + 1, `a turn ended after start ${i + 1}`);
    const before = w.turns.length;
    w.clock.advance(3_600_000);
    w.wakes.wake({ agentId: TOM, reason: 'schedule', taskId, dueAt: w.clock.now(), note: 'Its time is here.' }); // what tasks/due.ts does at its time
    await w.settle(12);
    assert.equal(w.turns.length, before + 1, 'the turn at its time runs');
    await ENDS[how](w);
    w = start(works(() => taskId), w);
    await w.settle();
    assert.ok(!isPaused(w.tasks.get(taskId)!), `not paused at start ${i + 2}`);
  }
});
