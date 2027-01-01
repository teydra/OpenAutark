// shell.exec `background: true` (CEO 16.12.2026, tools/builtin/background.ts runInBackground): the call returns at once, the
// command outlives the turn, and when it ends its agent is woken on the task it came from with the exit code and last lines.
// Owns: these assertions only. Never: starts a real shell.

import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import { backgroundRunning } from '../../../src/runtime/tools/builtin/background.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { WakeRequest } from '../../../src/runtime/contracts/wakes.ts';
import { agent, harness } from '../chat/harness.ts';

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

function context(wakes: WakeRequest[], turn: AbortController, extra: Partial<ToolContext> = {}) {
  return {
    agent: { id: 'ag_anton' }, runId: 'run_1', taskId: 'task_build', mode: 'manager',
    services: { paths: { workspace: process.cwd() }, secrets: { redact: (text: string) => text }, wakes: { wake: (request: WakeRequest) => wakes.push(request) } },
    signal: turn.signal, status: () => {}, ...extra,
  } as unknown as ToolContext;
}

test('background: returns at once, survives the turn, wakes its task with exit code and last lines', async () => {
  const { shell, children } = fakeShell();
  const tool = fileTools({ shell }).find((item) => item.name === 'shell.exec')!;
  const wakes: WakeRequest[] = [];
  const turn = new AbortController();
  const result = await tool.run({ command: 'npm test', background: true }, context(wakes, turn));
  assert.notEqual(result.isError, true);
  assert.match((result.content[0] as { text: string }).text, /Started in the background.*task_build/);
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
  assert.match(wake.note!, /line 30$/);
  assert.doesNotMatch(wake.note!, /line 5\n/, 'only the last lines');
  assert.equal(backgroundRunning('ag_anton', 'task_build'), false);
});

test('background: a split part wakes on its parent task; a linked PC refuses it; without background nothing changes', async () => {
  const { shell, children } = fakeShell();
  const tool = fileTools({ shell }).find((item) => item.name === 'shell.exec')!;
  const wakes: WakeRequest[] = [];
  await tool.run({ command: 'build', background: true }, context(wakes, new AbortController(), { taskId: undefined, split: { parentTaskId: 'task_parent' } as never }));
  children[0].end(0);
  await settle();
  assert.equal(wakes[0]?.taskId, 'task_parent');
  assert.match(wakes[0].note!, /ended – exit 0/);
  const remote = await tool.run({ command: 'build', background: true }, context(wakes, new AbortController(), { fromPc: 'teydra-linux' }));
  assert.equal(remote.isError, true);
  assert.equal(children.length, 1, 'a linked PC never starts it');
  const waited = tool.run({ command: 'echo hi' }, context(wakes, new AbortController()));
  await settle();
  children[1].out.write('hi');
  children[1].end(0);
  assert.match(((await waited).content[0] as { text: string }).text, /^exit 0\nhi/);
  assert.equal(wakes.length, 1, 'a waited command wakes nobody');
});

test('1.1.114: an agent of another company starts no background command here, and reaches none of the agent here with its id', async () => {
  const { shell, children } = fakeShell();
  const tool = fileTools({ shell }).find((item) => item.name === 'shell.exec')!;
  const wakes: WakeRequest[] = [];
  const said = (output: unknown) => ((output as { content: { text: string }[] }).content[0]).text;
  const guest = () => context(wakes, new AbortController(), { fromCompany: 'Side Shop' });
  const refused = await tool.run({ command: 'build', background: true }, guest());
  assert.equal(refused.isError, true);
  assert.match(said(refused), /without background/);
  assert.equal(children.length, 0, 'nothing started');

  const id = /bg_\w+/.exec(said(await tool.run({ command: 'build', background: true }, context(wakes, new AbortController()))))![0];
  for (const args of [{ wait: id, seconds: 1 }, { stop: id }]) {
    const answer = await tool.run(args, guest());
    assert.equal(answer.isError, true);
    assert.match(said(answer), /^No command bg_\w+ of mine runs/);
  }
  children[0].end(0);
  await settle();
  assert.equal(wakes.length, 1, 'its own agent hears its end');
  assert.equal((await tool.run({ wait: id, seconds: 1 }, guest())).isError, true, 'its end is not read by the other one either');
});

test('background: Autark restarts while it runs – the next start wakes its task once, outcome unknown; an ended one leaves no row', async (t) => {
  const h = harness();
  h.org.add(agent('ag_anton', 'Anton'));
  const task = h.tasks.create({ title: 'Build', assigneeKind: 'agent', assigneeId: 'ag_anton', createdBy: 'ag_anton' });
  const { shell, children } = fakeShell();
  const tool = fileTools({ shell }).find((item) => item.name === 'shell.exec')!;
  const ctx = (taskId: string) => ({ agent: { id: 'ag_anton' }, runId: 'run_1', taskId, mode: 'manager', services: { ...h.services, paths: { workspace: process.cwd() }, secrets: { redact: (text: string) => text } }, signal: new AbortController().signal, status: () => {} }) as unknown as ToolContext;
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
  const tool = fileTools({ shell }).find((item) => item.name === 'shell.exec')!;
  const goes: Array<(release: () => void) => void> = [];
  const heavyCommands = { enter: () => ({ wait: new Promise<() => void>((resolve) => { goes.push(resolve); }), ahead: () => 0 }) };
  const ctx = { agent: { id: 'ag_anton' }, runId: 'run_1', taskId: task.id, mode: 'manager', services: { ...h.services, heavyCommands, paths: { workspace: process.cwd() }, secrets: { redact: (text: string) => text } }, signal: new AbortController().signal, status: () => {} } as unknown as ToolContext;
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
