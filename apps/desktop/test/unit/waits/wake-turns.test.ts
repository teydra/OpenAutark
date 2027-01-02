// What an agent set to be woken by reaches it as the same words, in the middle of a turn or as a new one, over the real chain
// of wake queue, clock, dispatcher and turn. Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, type Brain, type World } from '../integration/world.ts';
import { agent, tick } from '../chat/harness.ts';
import { until } from './wake-rig.ts';
import { Waits } from '../../../src/runtime/waits/service.ts';
import { stay } from '../../../src/runtime/waits/late.ts';
import { wakeTools } from '../../../src/runtime/tools/builtin/wake.ts';
import type { RuntimeClock } from '../../../src/runtime/wakes/clock.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const M = 60_000;
const WORDS = /It is \d\d:\d\d: look at the upload/;

/** The app with the real waits. `steered`: what entered a running turn. */
function app(brain: Brain, before?: World): World & { steered: string[]; waits: Waits } {
  const world = boot({ agents: [agent('ag_ava', 'Ava'), agent('ag_ben', 'Ben')], brain, ...(before ? { db: before.db, clock: before.clock } : {}) });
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

/** A person pauses the agent, or lets it go on. */
function setStatus(w: World, status: 'paused' | 'active'): void {
  const ava = Object.assign(w.org.get('ag_ava')!, { status });
  w.bus.emit('agent.upserted', ava);
}

test('an alarm that came between two turns is read by the turn that starts first, whatever that is about', async () => {
  let go = () => {};
  const working = new Promise<void>((resolve) => { go = resolve; });
  const w = app(async (turn) => {
    if (w.turns.length === 1) await turn.call('wake.me', { at: 'in 20 min', note: 'look at the upload', sleep: true });
    else if (w.turns.length === 2) await working;
    return { text: 'ok' };
  });
  ask(w, 'Watch the upload');
  await w.settle();
  setStatus(w, 'paused');
  await pass(w, 30 * M);
  ask(w, 'Tidy up');
  for (let i = 0; i < 20; i++) await tick();
  assert.equal(w.turns.length, 1, 'a pause holds over an alarm');
  setStatus(w, 'active');
  await pass(w, 0); // the pause held the alarm in the wait engine: it rings now, as the clock of the app does by itself
  await until(() => w.turns.length > 1 && w.steered.length > 0);
  assert.match(w.turns[1].input, /Tidy up/);
  assert.match(w.steered.join('\n'), WORDS);
  go();
  await w.settle();
  await pass(w, 60 * M);
  await w.settle();
  assert.equal(w.turns.length, 2, 'what the turn read does not come again');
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

/** An agent that waits on a slow call: what the call answered, and `end` to let it end. */
function slow(before: (call: (name: string, args: Record<string, unknown>) => Promise<unknown>) => Promise<unknown> = async () => undefined, stays?: 'idle') {
  const answers: string[] = [];
  let end = () => {};
  const ended = new Promise<void>((resolve) => { end = resolve; });
  const w = app(async (turn) => {
    if (w.turns.length > 1) return { text: 'ok' };
    await before((name, args) => turn.call(name, args));
    answers.push(JSON.stringify(await turn.call('probe.slow', {})));
    return { text: 'ok' };
  });
  const call = w.services.tools.call;
  const run = async (ctx: ToolContext) => {
    const came = new Promise<'came'>((resolve) => ctx.letGo?.addEventListener('abort', () => resolve('came'), { once: true }));
    if (stays && await Promise.race([ended, came]) === 'came') return { content: [{ type: 'text' as const, text: 'it still runs' }] };
    await ended;
    return { content: [{ type: 'text' as const, text: 'the real output' }] };
  };
  w.services.tools.call = (async (name: string, args: Record<string, unknown>, ctx: ToolContext, callId: string) =>
    (name === 'probe.slow' ? (await stay({ ...ctx, services: w.services }, { name, ...(stays ? { stays: () => stays } : {}) }, args, { summary: 'slow', guest: false }, run)).output : call(name, args, ctx, callId))) as typeof call;
  return { w, answers, end };
}

test('a line of the person does not wait for a running call: it answers at once, and its output comes by itself', async () => {
  const { w, answers, end } = slow();
  const chat = w.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  w.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Build it' });
  for (let i = 0; i < 20; i++) await tick();
  assert.deepEqual(answers, []);
  w.chats.send({ conversationId: chat.id, authorId: 'human', body: 'And how far are you?' });
  await until(() => answers.length > 0);
  assert.match(w.steered.join('\n'), /And how far are you\?/, 'the turn had the line before the call answered');
  assert.match(answers[0], /Something came in for me/);
  end();
  await until(() => [...w.steered, ...w.turns.slice(1).map((turn) => turn.input)].join('\n').includes('the real output'));
  await w.settle();
});

test('an alarm that rings does not wait for a running call either', async () => {
  const { w, answers, end } = slow((call) => call('wake.me', { at: 'in 20 min', note: 'look at the upload' }));
  ask(w, 'Watch the upload and build');
  for (let i = 0; i < 20; i++) await tick();
  assert.deepEqual(answers, []);
  await pass(w, 20 * M);
  await until(() => answers.length > 0);
  assert.match(w.steered[0], WORDS);
  assert.match(answers[0], /Something came in for me/);
  end();
  await w.settle();
});

test('a colleague\'s plain line ends a call that only waits; one that works goes on, and the line is read after it', async () => {
  for (const stays of ['idle', undefined] as const) {
    const { w, answers, end } = slow(undefined, stays);
    const chat = w.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: 'human' });
    w.chats.send({ conversationId: chat.id, authorId: 'human', body: '@Ava build it' });
    for (let i = 0; i < 20; i++) await tick();
    w.chats.send({ conversationId: chat.id, authorId: 'ag_ben', body: '@Ava the plan has changed' });
    await until(() => w.steered.length > 0);
    for (let i = 0; i < 20; i++) await tick();
    assert.match(w.steered.join('\n'), /the plan has changed/, 'the turn has the line either way');
    assert.deepEqual(answers.map((answer) => answer.includes('it still runs')), stays ? [true] : []);
    end();
    await w.settle();
  }
});
