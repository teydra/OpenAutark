// shell.exec `background: true` (CEO 16.12.2026; 3.1.153: waits/late.ts answers the call, tools/builtin/background.ts keeps it): the
// call returns at once, the command outlives the turn, and when it ends its agent is woken on the task it came from with its output.
// Owns: these assertions only. Never: starts a real shell.

import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backgroundRunning } from '../../../src/runtime/tools/builtin/background.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { WakeRequest } from '../../../src/runtime/contracts/wakes.ts';
import { agent, harness } from '../chat/harness.ts';
import { shellExec } from '../tools/late-shell.ts';

function fakeShell() {
  const children: Array<{ out: PassThrough; end: (code: number) => void }> = [];
  const shell = () => {
    const child = new EventEmitter();
    const out = new PassThrough();
    children.push({ out, end: (code) => { out.end(); setImmediate(() => child.emit('close', code)); } });
    return Object.assign(child, { stdout: out, stderr: null, kill: () => true });
  };
  return { shell, children };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20));
const data = mkdtempSync(path.join(os.tmpdir(), 'bg-shell-'));
after(() => rmSync(data, { recursive: true, force: true, maxRetries: 5 }));
const paths = { workspace: process.cwd(), data };
const said = (output: ToolOutput) => (output.content[0] as { text: string }).text;

function context(wakes: WakeRequest[], turn: AbortController, extra: Partial<ToolContext> = {}) {
  return {
    agent: { id: 'ag_anton' }, runId: 'run_1', taskId: 'task_build', mode: 'manager',
    services: { paths, secrets: { redact: (text: string) => text }, wakes: { wake: (request: WakeRequest) => wakes.push(request) } },
    signal: turn.signal, status: () => {}, ...extra,
  } as unknown as ToolContext;
}

test('background: returns at once, survives the turn, wakes its task with exit code and output', async () => {
  const { shell, children } = fakeShell();
  const tool = shellExec(shell);
  const wakes: WakeRequest[] = [];
  const turn = new AbortController();
  const result = await tool.run({ command: 'npm test', background: true }, context(wakes, turn));
  assert.notEqual(result.isError, true);
  assert.match(said(result), /^Started as bg_\w+; it runs by itself\. Its output comes to me by itself when it ends, on task_build/);
  assert.equal(backgroundRunning('ag_anton', 'task_build'), true, 'the turn-end check sees it running');
  turn.abort(); // the turn ends: the command goes on
  await settle();
  children[0].out.write(Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n'));
  assert.equal(wakes.length, 0, 'no wake while it runs');
  children[0].end(3);
  await settle();
  assert.equal(wakes.length, 1);
  const [wake] = wakes;
  assert.deepEqual([wake.agentId, wake.taskId, wake.reason], ['ag_anton', 'task_build', 'schedule']);
  assert.match(wake.note!, /^My background command "npm test" \(bg_\w+\) ended – exit 3\n/);
  assert.match(wake.note!, /\nline 1\n[\s\S]*line 30$/, 'a short output whole');
  assert.equal(backgroundRunning('ag_anton', 'task_build'), false);

  await tool.run({ command: 'npm test', background: true }, context(wakes, new AbortController()));
  children[1].out.write(Array.from({ length: 600 }, (_, i) => `line ${i + 1}`).join('\n'));
  children[1].end(0);
  await settle();
  const long = wakes[1].note!;
  assert.match(long, /\nline 1\n[\s\S]*line 600$/);
  assert.doesNotMatch(long, /\nline 200\n/, 'of a long one its start and its end');
  assert.match(long, /bg_\w+\.log/, 'and where the rest stands');
  assert.ok(long.length < 3_600, `${long.length} characters`);
});

test('background: a split part wakes on its parent task; a linked PC\'s call runs it to its end; without background nothing changes', async () => {
  const { shell, children } = fakeShell();
  const tool = shellExec(shell);
  const wakes: WakeRequest[] = [];
  await tool.run({ command: 'build', background: true }, context(wakes, new AbortController(), { taskId: undefined, split: { parentTaskId: 'task_parent' } as never }));
  children[0].end(0);
  await settle();
  assert.equal(wakes[0]?.taskId, 'task_parent');
  assert.match(wakes[0].note!, /ended – exit 0/);
  const remote = tool.run({ command: 'build', background: true }, context(wakes, new AbortController(), { fromPc: 'teydra-linux' }));
  await settle();
  children[1].end(0);
  assert.match(said(await remote), /^exit 0/, 'answered only with its end: nothing is left running here for a linked PC');
  const waited = tool.run({ command: 'echo hi' }, context(wakes, new AbortController()));
  await settle();
  children[2].out.write('hi');
  children[2].end(0);
  assert.match(said(await waited), /^exit 0\nhi/);
  assert.equal(wakes.length, 1, 'a waited command wakes nobody');
});

test('1.1.114: an agent of another company leaves no background command here, and reaches none of the agent here with its id', async () => {
  const { shell, children } = fakeShell();
  const tool = shellExec(shell);
  const wakes: WakeRequest[] = [];
  const guest = () => context(wakes, new AbortController(), { fromCompany: 'Side Shop' });
  const theirs = tool.run({ command: 'build', background: true }, guest());
  await settle();
  assert.equal(backgroundRunning('ag_anton', 'task_build'), false, 'nothing of it is kept here');
  children[0].end(0);
  assert.match(said(await theirs), /^exit 0/);
  assert.equal(wakes.length, 0, 'and nobody here is woken for it');

  const id = /bg_\w+/.exec(said(await tool.run({ command: 'build', background: true }, context(wakes, new AbortController()))))![0];
  for (const args of [{ wait: id, seconds: 1 }, { stop: id }]) {
    const answer = await tool.run(args, guest());
    assert.equal(answer.isError, true);
    assert.match(said(answer), /^Nothing of mine runs (here )?as bg_\w+/);
  }
  children[1].end(0);
  await settle();
  assert.equal(wakes.length, 1, 'its own agent hears its end');
  assert.equal((await tool.run({ wait: id, seconds: 1 }, guest())).isError, true, 'its end is not read by the other one either');
});

test('background: Autark restarts while it runs – the next start wakes its task once, outcome unknown; an ended one leaves no row', async (t) => {
  const h = harness();
  h.org.add(agent('ag_anton', 'Anton'));
  const task = h.tasks.create({ title: 'Build', assigneeKind: 'agent', assigneeId: 'ag_anton', createdBy: 'ag_anton' });
  const { shell, children } = fakeShell();
  const tool = shellExec(shell);
  const ctx = (taskId: string) => ({ agent: { id: 'ag_anton' }, runId: 'run_1', taskId, mode: 'manager', services: { ...h.services, paths, secrets: { redact: (text: string) => text } }, signal: new AbortController().signal, status: () => {} }) as unknown as ToolContext;
  await tool.run({ command: 'npm run release', background: true }, ctx(task.id));
  t.after(() => children[0].end(0)); // also when an assertion fails: its time limit must not hold the run
  await tool.run({ command: 'echo quick', background: true }, ctx(task.id));
  children[1].end(0); // this one ends before the restart: woken normally, row gone
  await settle();
  const before = h.wakeRows().length;
  h.ownership.recover(); // the app restarted; the first command never reported
  const woken = h.wakeRows().slice(before);
  assert.equal(woken.length, 1, 'exactly the command that did not end');
  assert.equal(woken[0].task_id, task.id);
  assert.match(woken[0].note!, /Autark restarted while my background command "npm run release" ran; its outcome is unknown – I check its result before running it again\./);
  h.ownership.recover();
  assert.equal(h.wakeRows().length, before + 1, 'once: the row is cleared');
  children[0].end(0);
  await settle();
});

test('6.1.35: Autark restarts while one still waits for memory – its agent checks for a result even if the last record still says waiting; one whose turn came reads as ever', async (t) => {
  const h = harness();
  h.org.add(agent('ag_anton', 'Anton'));
  const task = h.tasks.create({ title: 'Build', assigneeKind: 'agent', assigneeId: 'ag_anton', createdBy: 'ag_anton' });
  const { shell, children } = fakeShell();
  const tool = shellExec(shell);
  const goes: Array<(release: () => void) => void> = [];
  const heavyCommands = { enter: () => ({ wait: new Promise<() => void>((resolve) => { goes.push(resolve); }), ahead: () => 0 }) };
  const ctx = { agent: { id: 'ag_anton' }, runId: 'run_1', taskId: task.id, mode: 'manager', services: { ...h.services, heavyCommands, paths, secrets: { redact: (text: string) => text } }, signal: new AbortController().signal, status: () => {} } as unknown as ToolContext;
  await tool.run({ command: 'npm run build', background: true }, ctx);
  await tool.run({ command: 'npm test', background: true }, ctx);
  goes[0](() => {}); // only the first one's turn comes
  await settle();
  t.after(async () => { children[0].end(0); goes[1](() => {}); await settle(); children[1].end(0); await settle(); });
  assert.equal(children.length, 1);
  const before = h.wakeRows().length;
  h.ownership.recover();
  const woken = h.wakeRows().slice(before);
  assert.equal(woken.length, 1, 'one wake for the task, with a line for each command');
  assert.deepEqual(woken[0].note!.split('\n').filter(Boolean).sort(), [
    'Autark restarted while my background command "npm run build" ran; its outcome is unknown – I check its result before running it again.',
    'Before Autark restarted, the last record of my background command "npm test" was that it waited for memory. It may have started since – I check its result before running it again.',
  ]);
});
