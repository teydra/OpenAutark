// What an agent set to be woken by reaches it as the same words, in the middle of a turn or as a new one, over the real chain
// of wake queue, clock, dispatcher and turn. Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, type Brain, type World } from '../integration/world.ts';
import { agent, tick } from '../chat/harness.ts';
import { Waits } from '../../../src/runtime/waits/service.ts';
import { wakeTools } from '../../../src/runtime/tools/builtin/wake.ts';
import type { RuntimeClock } from '../../../src/runtime/wakes/clock.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const M = 60_000;
const WORDS = /It is \d\d:\d\d: look at the upload/;

/** The app with the real waits. `steered`: what entered a running turn. */
function app(brain: Brain, before?: World): World & { steered: string[]; waits: Waits } {
  const world = boot({ agents: [agent('ag_ava', 'Ava')], brain, ...(before ? { db: before.db, clock: before.clock } : {}) });
  const { services: s } = world;
  const waits = new Waits(s).join(world.scheduler as RuntimeClock);
  s.waits = waits;
  const call = s.tools.call.bind(s.tools);
  s.tools.call = (async (name: string, args: unknown, ctx: Omit<ToolContext, 'services'>, callId: string) =>
    (name === 'wake.me' ? wakeTools[0].run(args as never, { ...ctx, services: s }) : call(name, args, ctx, callId))) as typeof s.tools.call;
  const steered: string[] = [];
  world.engine.steer = async (_runId: string, text: string | (() => string)) => { steered.push(typeof text === 'function' ? text() : text); return true; };
  world.start();
  waits.start();
  return { ...world, steered, waits };
}

/** Time passes, with the clock's timer. */
async function pass(w: World, ms: number): Promise<void> {
  w.clock.advance(ms);
  (w.scheduler as RuntimeClock).tick();
  for (let i = 0; i < 20; i++) await tick();
}

const ask = (w: World, body: string) => {
  const chat = w.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  w.chats.send({ conversationId: chat.id, authorId: 'human', body });
};

test('an agent that sleeps gets its alarm as a new turn, with what it said to itself', async () => {
  const w = app(async (turn) => {
    if (w.turns.length === 1) await turn.call('wake.me', { at: 'in 20 min', note: 'look at the upload', sleep: true });
    return { text: 'ok' };
  });
  ask(w, 'Watch the upload');
  await w.settle();
  assert.equal(w.turns.length, 1);
  await pass(w, 19 * M);
  assert.equal(w.turns.length, 1, 'nothing runs while it sleeps');
  await pass(w, M);
  await w.settle();
  assert.equal(w.turns.length, 2);
  assert.match(w.turns[1].input, WORDS);
  assert.deepEqual(w.steered, []);
  await pass(w, 60 * M);
  await w.settle();
  assert.equal(w.turns.length, 2, 'it rings once');
});

test('an agent at work gets the same words in the middle of its turn, and no second turn for them', async () => {
  let go = () => {};
  const working = new Promise<void>((resolve) => { go = resolve; });
  const w = app(async (turn) => {
    if (w.turns.length === 1) { await turn.call('wake.me', { at: 'in 20 min', note: 'look at the upload' }); await working; }
    return { text: 'ok' };
  });
  ask(w, 'Watch the upload and tidy up');
  for (let i = 0; i < 20; i++) await tick();
  await pass(w, 20 * M);
  assert.equal(w.turns.length, 1);
  assert.equal(w.steered.length, 1);
  assert.match(w.steered[0], WORDS);
  go();
  await w.settle();
  await pass(w, 60 * M);
  await w.settle();
  assert.equal(w.turns.length, 1, 'what the turn read does not come again');
});

test('work on another task hears it too, with the task it belongs to', async () => {
  let go = () => {};
  const working = new Promise<void>((resolve) => { go = resolve; });
  const w = app(async (turn) => {
    if (turn.taskId !== first) { await working; return { text: 'ok' }; }
    await turn.call('wake.me', { at: 'in 20 min', note: 'look at the upload', sleep: true });
    await turn.call('tasks.save', { id: first, waiting: 'the upload' });
    return { text: 'ok' };
  });
  const first = w.tasks.create({ title: 'Upload', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'ag_ava' }).id;
  await w.settle();
  assert.equal(w.waits.list('ag_ava').length, 1);
  w.tasks.create({ title: 'Tidy up', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'ag_ava' });
  for (let i = 0; i < 20; i++) await tick();
  await pass(w, 20 * M);
  assert.match(w.steered.join('\n'), WORDS);
  assert.match(w.steered.join('\n'), new RegExp(`I set this in ${first}`));
  go();
  await w.settle();
});

test('Autark restarts while the agent sleeps: the alarm rings at its time, and at once when that is over', async () => {
  for (const [off, later] of [[5 * M, 15 * M], [60 * M, 0]]) {
    const before = app(async (turn) => { await turn.call('wake.me', { at: 'in 20 min', note: 'look at the upload', sleep: true }); return { text: 'ok' }; });
    ask(before, 'Watch the upload');
    await before.settle();
    before.crash();
    before.waits.stop();
    before.clock.advance(off);
    const w = app(async () => ({ text: 'ok' }), before);
    await pass(w, 0);
    if (later) { assert.equal(w.turns.length, 0); await pass(w, later); }
    await w.settle();
    assert.equal(w.turns.length, 1);
    assert.match(w.turns[0].input, WORDS);
  }
});
