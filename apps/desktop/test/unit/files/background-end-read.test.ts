// 6.1.39 (25.12.2026): the end of a background command is read as soon as its agent can – by a wait on a command that is over, by
// the turn that already works on the same chat or task – and then wakes nobody. What no turn read keeps its wake. On the real
// dispatcher, queue and tasks; the shell and the engine are fakes.
// Owns: these assertions only. Never: starts a real shell or a model.

import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyFold } from '../../../src/runtime/agents/compact.ts';
import type { Engine } from '../../../src/runtime/engines/types.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { agent } from '../chat/harness.ts';
import { flush, setup } from '../dispatcher/fakes.ts';

const settle = async () => { await new Promise<void>((resolve) => setTimeout(resolve, 20)); await flush(); };
const textOf = (out: ToolOutput) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');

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
  const end = async (code = 0) => { ends.at(-1)!(code); await settle(); };
  const notes = () => h.wakeRows().map((row) => row.note);
  const chat = () => h.chats.create({ agentIds: ['ag_anton'], createdBy: 'human' }).id;
  /** A turn that works on this chat; `steer` is how its engine takes a note. */
  const turn = async (conversationId: string, engine: Partial<Engine>) => {
    h.dispatcher.start();
    h.chats.send({ conversationId, body: 'build it', authorId: 'human' });
    await flush();
    const call = h.executor.last();
    call.request.control.engine = engine as Engine;
    return call;
  };
  return { ...h, run, start, end, notes, chat, turn };
}

test('a wait on a command that ended a moment ago gives its end, and its wake is gone; read once', async () => {
  const f = fixture();
  const task = f.tasks.create({ title: 'Build', assigneeKind: 'agent', assigneeId: 'ag_anton', createdBy: 'ag_anton' });
  const before = f.wakeRows().length;
  const id = await f.start({ taskId: task.id });
  await f.end(3);
  assert.equal(f.wakeRows().length, before + 1, 'nobody waited: it wakes its agent');

  const other = await f.run({ wait: id }, { taskId: task.id, agent: { id: 'ag_bea' } as never });
  assert.equal(other.isError, true, "another agent's");
  const part = await f.run({ wait: id }, { taskId: task.id, split: { splitId: 'sp_1', parentTaskId: task.id } as never });
  assert.equal(part.isError, true, 'the end belongs to the agent, not to a part of it');
  assert.equal(f.wakeRows().length, before + 1, 'and neither takes its wake');

  const read = await f.run({ wait: id }, { taskId: task.id });
  assert.notEqual(read.isError, true);
  assert.match(textOf(read), new RegExp(`^My background command "npm test" \\(${id}\\) ended – exit 3\\nresult 1`));
  assert.equal(f.wakeRows().length, before, 'read: no turn comes for it');
  assert.match(textOf(await f.run({ wait: id }, { taskId: task.id })), /^No command bg_\w+ of mine runs or waits to be read here/);

  const next = await f.start({ taskId: task.id });
  await f.end();
  assert.match(textOf(await f.run({ wait: next, background: true }, { taskId: task.id })), /ended – exit 0/, 'the same on the way to the background');
  assert.equal(f.wakeRows().length, before);
});

test('the turn that works on the same chat reads the end at its next step; no second turn comes for it', async () => {
  const f = fixture();
  const conversationId = f.chat();
  const steered: string[] = [];
  const call = await f.turn(conversationId, { steer: async (_run: string, text: string) => { steered.push(text); return true; } });
  await f.start({ conversationId });
  await f.end();
  assert.equal(steered.length, 1);
  assert.match(steered[0], /^My background command "npm test" \(bg_\w+\) ended – exit 0\nresult 1$/);
  assert.deepEqual(f.notes().filter(Boolean), [], 'its wake is gone');
  call.finish();
  await flush();
  assert.equal(f.executor.calls.length, 1);
});

test('an engine that says later when the model has it: until then the wake stays, and a turn that ends first loses nothing', async () => {
  const f = fixture();
  const conversationId = f.chat();
  const confirms: Array<(() => void) | undefined> = [];
  const call = await f.turn(conversationId, { steerConfirms: true, steer: async (_run: string, _text: string, confirmed?: () => void) => { confirms.push(confirmed); return true; } });
  await f.start({ conversationId });
  await f.end(1);
  await f.start({ conversationId });
  await f.end(2);
  assert.equal(confirms.length, 2);
  assert.deepEqual(f.notes().filter(Boolean).map((note) => /exit \d/.exec(note!)![0]).sort(), ['exit 1', 'exit 2'], 'handed over, but not read yet');
  confirms[0]!();
  assert.deepEqual(f.notes().filter(Boolean).map((note) => /exit \d/.exec(note!)![0]), ['exit 2'], 'only the one that was read goes');
  call.finish();
  await flush();
  assert.equal(f.executor.calls.length, 2, 'the other one comes in a turn of its own');
  assert.match(f.executor.last().request.notes.map((note) => note.text).join('\n'), /ended – exit 2/);
});

test('a turn on other work is not told, nor one that compacted: there the wake brings the end', async () => {
  const f = fixture();
  const [conversationId, elsewhere] = [f.chat(), f.chat()];
  const steered: string[] = [];
  const call = await f.turn(conversationId, { steer: async (_run: string, text: string) => { steered.push(text); return true; } });
  assert.deepEqual([call.request.conversationId, call.request.taskId], [conversationId, undefined]);
  const ended = () => f.notes().filter((note) => note?.includes('ended – exit')).length;
  await f.start({ conversationId: elsewhere });
  await f.end();
  assert.deepEqual([steered.length, ended()], [0, 1], 'another chat');
  const task = f.tasks.create({ title: 'Build', assigneeKind: 'agent', assigneeId: 'ag_anton', createdBy: 'ag_anton', conversationId });
  await f.start({ conversationId, taskId: task.id });
  await f.end();
  assert.deepEqual([steered.length, ended()], [0, 2], 'a task in the same chat');
  applyFold(f.db, 'ag_anton', MAIN_THREAD, { handover: 'Next: read the test result. '.repeat(20) }, [], f.clock.now());
  await f.start({ conversationId });
  await f.end();
  assert.deepEqual([steered.length, ended()], [0, 3], 'its handover is written: the next turn would not know what it read');
});
