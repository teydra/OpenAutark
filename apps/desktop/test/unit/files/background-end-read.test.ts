// 6.1.39 (25.12.2026): the end of a background command is read as soon as its agent can – by a wait on a command that is over, by
// the turn that already works on the same chat or task – and once that turn is done it wakes nobody. What no turn read, or only
// one that failed or was stopped, keeps its wake. On the real dispatcher, queue and tasks; the shell and the engine are fakes,
// and so is the end of a turn: that the real one lets go of what was read is shown in agents/read-wakes.test.ts.
// Owns: these assertions only. Never: starts a real shell or a model.

import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyFold } from '../../../src/runtime/agents/compact.ts';
import { STEER_RETRY_MS } from '../../../src/runtime/agents/dispatch-fold.ts';
import { settleRead } from '../../../src/runtime/agents/read-wakes.ts';
import { bindTurn } from '../../../src/runtime/agents/turn.ts';
import type { RoutedTurn } from '../../../src/runtime/agents/turn-types.ts';
import type { Engine } from '../../../src/runtime/engines/types.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { agent } from '../chat/harness.ts';
import { flush, setup, type FakeCall } from '../dispatcher/fakes.ts';

const pause = async (ms: number) => { await new Promise<void>((resolve) => setTimeout(resolve, ms)); await flush(); };
const textOf = (out: ToolOutput) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
const END = (code: number) => new RegExp(`^My background command "npm test" \\(bg_\\w+\\) ended – exit ${code}\\nresult \\d$`);
const NONE = /^No command bg_\w+ of mine runs or waits to be read here/;
const HANDOVER = { handover: 'Next: read the test result. '.repeat(20) };

function fixture() {
  const h = setup();
  h.org.add(agent('ag_anton', 'Anton'));
  h.org.add(agent('ag_bea', 'Bea'));
  const ends: Array<(code: number) => void> = [];
  const shell = () => {
    const child = new EventEmitter();
    const out = new PassThrough();
    ends.push((code) => { out.end(`result ${ends.length}`); setImmediate(() => child.emit('close', code)); });
    return Object.assign(child, { stdout: out, stderr: null, kill: () => true });
  };
  const tool = fileTools({ shell }).find((item) => item.name === 'shell.exec')!;
  const services = { ...h.services, paths: { workspace: process.cwd() }, secrets: { redact: (text: string) => text } };
  const run = (args: Record<string, unknown>, on: Partial<ToolContext>) => tool.run(args as never, {
    agent: { id: 'ag_anton' }, runId: 'run_1', mode: 'manager', services, signal: new AbortController().signal, status: () => {}, ...on,
  } as unknown as ToolContext) as Promise<ToolOutput>;
  /** Starts one; its id. */
  const start = async (on: Partial<ToolContext>) => /as (bg_\w+)/.exec(textOf(await run({ command: 'npm test', background: true }, on)))![1];
  /** The newest one ends. */
  const end = async (code = 0) => { ends.at(-1)!(code); await pause(20); };
  /** The ends that still wait to wake their agent, by exit code. */
  const waiting = () => h.wakeRows().flatMap((row) => /ended – exit (\d+)/.exec(row.note ?? '')?.[1] ?? []).sort();
  const chat = () => h.chats.create({ agentIds: ['ag_anton'], createdBy: 'human' }).id;
  /** A turn that works on this chat; `steer` is how its engine takes a note. */
  const turn = async (conversationId: string, engine: Partial<Engine> = {}) => {
    h.dispatcher.start();
    h.chats.send({ conversationId, body: 'build it', authorId: 'human' });
    await flush();
    const call = h.executor.last();
    call.request.control.engine = engine as Engine;
    return call;
  };
  /** The turn ends; a done one lets go of what it read, as finishTurn does. */
  const over = async (call: FakeCall, status: 'done' | 'failed' | 'interrupted' = 'done') => {
    if (status === 'done') settleRead(h.services, 'ag_anton', call.request.control);
    call.finish({ status });
    await flush();
  };
  /** The run goes on with its next attempt: in `session`, or in a new one (another account, a renewed session). */
  const goesOn = (call: FakeCall, session?: string) => {
    const { control } = call.request;
    bindTurn(call.request, { engine: control.engine, lastSeq: control.lastSeq, ...(session ? { session: { ref: session, generation: 1 } } : {}) } as unknown as RoutedTurn);
  };
  /** What the turns after the first one were given to read. */
  const later = () => h.executor.calls.slice(1).flatMap((call) => call.request.notes.map((note) => note.text)).join('\n');
  return { ...h, run, start, end, waiting, chat, turn, over, goesOn, later };
}
/** An engine that takes every note at once, and what it was told. */
const taking = () => { const told: string[] = []; return { told, steer: async (_run: string, text: string) => { told.push(text); return true; } }; };
/** One that says later when its model has a note. */
const confirming = () => {
  const confirms: Array<(() => void) | undefined> = [];
  return { confirms, steerConfirms: true, steer: async (_run: string, _text: string, confirmed?: () => void) => { confirms.push(confirmed); return true; } };
};

for (const by of ['a wait', 'its next step'] as const) for (const status of ['done', 'failed', 'interrupted'] as const) {
  test(`read by ${by} in a turn that ends ${status}: ${status === 'done' ? 'no other turn comes for it' : 'it may be lost there, so the wake brings it'}`, async () => {
    const f = fixture();
    const conversationId = f.chat();
    const engine = taking();
    const call = await f.turn(conversationId, by === 'a wait' ? {} : engine);
    const on = { conversationId, runId: call.request.runId };
    const id = await f.start(on);
    await f.end(3);
    const read = by === 'a wait' ? [textOf(await f.run({ wait: id }, on))] : engine.told;
    assert.equal(read.length, 1);
    assert.match(read[0], END(3));
    assert.deepEqual(f.waiting(), ['3'], 'that turn is not over yet');
    await f.over(call, status);
    if (status === 'done') assert.deepEqual([f.waiting(), f.executor.calls.length], [[], 1]);
    else assert.ok(f.waiting().includes('3') || /ended – exit 3/.test(f.later()), 'it still comes');
  });
}

test('a wait gives the end to the agent that started the command alone: to no other one, and to no part, which would read it for itself', async () => {
  const f = fixture();
  const conversationId = f.chat();
  const call = await f.turn(conversationId);
  const on = { conversationId, runId: call.request.runId };
  const id = await f.start(on);
  await f.end();
  for (const who of [{ agent: { id: 'ag_bea' } }, { split: { splitId: 'sp_1' } }]) assert.match(textOf(await f.run({ wait: id }, { ...on, ...who } as never)), NONE);
  assert.equal(call.request.control.wakesRead?.size ?? 0, 0);
  assert.match(textOf(await f.run({ wait: id, background: true }, on)), END(0), 'the agent itself, also on the way to the background');
  assert.match(textOf(await f.run({ wait: id }, on)), END(0), 'and again as long as its turn runs');
  await f.over(call);
  assert.deepEqual(f.waiting(), []);
  assert.match(textOf(await f.run({ wait: id }, on)), NONE, 'then it is read');
});

test('an engine that says later when its model has a note: what it had not said by the end of the turn comes in a turn of its own', async () => {
  const f = fixture();
  const conversationId = f.chat();
  const engine = confirming();
  const call = await f.turn(conversationId, engine);
  for (const code of [1, 2]) { await f.start({ conversationId }); await f.end(code); }
  assert.equal(engine.confirms.length, 2);
  engine.confirms[0]!();
  await f.over(call);
  assert.equal(f.executor.calls.length, 2);
  assert.match(f.later(), /ended – exit 2/);
  assert.doesNotMatch(f.later(), /ended – exit 1/, 'that one was read');
});

test('a turn that compacts between the hand-over of an end and the moment its model has it: the next turn reads it', async () => {
  const f = fixture();
  const conversationId = f.chat();
  const engine = confirming();
  const call = await f.turn(conversationId, engine);
  await f.start({ conversationId });
  await f.end(4);
  assert.equal(engine.confirms.length, 1);
  applyFold(f.db, 'ag_anton', MAIN_THREAD, HANDOVER, [], f.clock.now());
  engine.confirms[0]!();
  await f.over(call);
  assert.match(f.later(), /ended – exit 4/);
});

for (const confirmed of ['before', 'after'] as const) {
  test(`a run that is told an end and goes on in a new session, confirmed ${confirmed} that: the new session never had it, so the wake brings it`, async () => {
    const f = fixture();
    const conversationId = f.chat();
    const engine = confirming();
    const call = await f.turn(conversationId, engine);
    await f.start({ conversationId });
    await f.end(5);
    if (confirmed === 'before') engine.confirms[0]!();
    f.goesOn(call);
    if (confirmed === 'after') engine.confirms[0]!();
    await f.over(call);
    assert.match(f.later(), /ended – exit 5/);
  });
}

test('a run that goes on in the session that was told, or that read the end by a wait, has read it', async () => {
  const f = fixture();
  const conversationId = f.chat();
  const engine = taking();
  const call = await f.turn(conversationId, engine);
  await f.start({ conversationId });
  await f.end(6);
  assert.equal(engine.told.length, 1);
  f.goesOn(call, 'told');
  await f.over(call);
  assert.deepEqual([f.waiting(), f.executor.calls.length], [[], 1], 'the same session');

  const w = fixture();
  const other = w.chat();
  const waits = await w.turn(other);
  const on = { conversationId: other, runId: waits.request.runId };
  const id = await w.start(on);
  await w.end(7);
  assert.match(textOf(await w.run({ wait: id }, on)), END(7));
  w.goesOn(waits);
  await w.over(waits);
  assert.deepEqual([w.waiting(), w.executor.calls.length], [[], 1], 'the next attempt is given the calls of the one before');
});

test('an engine that refused an end is offered it again, but not once a wait has read it', async () => {
  const f = fixture();
  const conversationId = f.chat();
  let tries = 0;
  const call = await f.turn(conversationId, { steer: async () => { tries++; return false; } });
  const on = { conversationId, runId: call.request.runId };
  const id = await f.start(on);
  await f.end();
  assert.equal(tries, 1);
  await pause(STEER_RETRY_MS + 200);
  assert.equal(tries, 2);
  assert.match(textOf(await f.run({ wait: id }, on)), END(0));
  await pause(STEER_RETRY_MS + 200);
  assert.equal(tries, 2);
  await f.over(call);
  assert.deepEqual([f.waiting(), f.executor.calls.length], [[], 1]);
});

test('a turn on other work is not told, nor one that compacted: there the wake brings the end', async () => {
  const f = fixture();
  const [conversationId, elsewhere] = [f.chat(), f.chat()];
  const engine = taking();
  const call = await f.turn(conversationId, engine);
  assert.deepEqual([call.request.conversationId, call.request.taskId], [conversationId, undefined]);
  await f.start({ conversationId: elsewhere });
  await f.end(1);
  assert.deepEqual([engine.told.length, f.waiting()], [0, ['1']], 'another chat');
  const task = f.tasks.create({ title: 'Build', assigneeKind: 'agent', assigneeId: 'ag_anton', createdBy: 'ag_anton', conversationId });
  await f.start({ conversationId, taskId: task.id });
  await f.end(2);
  assert.deepEqual([engine.told.length, f.waiting()], [0, ['1', '2']], 'a task in the same chat');
  applyFold(f.db, 'ag_anton', MAIN_THREAD, HANDOVER, [], f.clock.now());
  await f.start({ conversationId });
  await f.end(3);
  assert.deepEqual([engine.told.length, f.waiting()], [0, ['1', '2', '3']], 'its handover is written: the next turn would not know what it read');
});
