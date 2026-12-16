// shell.exec `background: true` (CEO 16.12.2026, tools/builtin/command.ts runInBackground): the call returns at once, the
// command outlives the turn, and when it ends its agent is woken on the task it came from with the exit code and last lines.
// Owns: these assertions only. Never: starts a real shell.

import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import { backgroundRunning } from '../../../src/runtime/tools/builtin/command.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { WakeRequest } from '../../../src/runtime/contracts/wakes.ts';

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
  assert.match(wake.note!, /^My background command "npm test" ended – exit 3\n/);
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
