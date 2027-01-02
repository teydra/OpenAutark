// Round 18 (16.12.2026, tools/builtin/background.ts): a background command has an id its agent stops it by; the person's Stop
// (a pause) or a drop of its task ends it too, and a stopped one wakes nobody; its output, masked line by line, goes to a
// log file the start result names; shell.exec says the agent ends only processes it started, by PID.
// Owns: these assertions only. Never: starts a real shell.

import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backgroundRunning, stopBackgroundIn } from '../../../src/runtime/tools/builtin/background.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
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

const read = (file: string) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 30));
const textOf = (out: { content: unknown[] }) => (out.content[0] as { text: string }).text;
const tool = (shell: ReturnType<typeof fakeShell>['shell']) => shellExec(shell);

function context(wakes: WakeRequest[], data: string, extra: Partial<ToolContext> = {}) {
  return {
    agent: { id: 'ag_r18' }, runId: 'run_1', taskId: 'task_r18', mode: 'manager',
    services: { paths: { workspace: process.cwd(), data }, secrets: { redact: (text: string) => text.replaceAll('hunter2', '[secret]'), unfinished: () => 0 }, wakes: { wake: (request: WakeRequest) => wakes.push(request) } },
    signal: new AbortController().signal, status: () => {}, ...extra,
  } as unknown as ToolContext;
}

test('background stop: the start result names an id; its agent stops it by that id, and a stopped one wakes nobody', async (t) => {
  const data = mkdtempSync(path.join(os.tmpdir(), 'r18-bg-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const { shell, children } = fakeShell();
  const exec = tool(shell);
  const wakes: WakeRequest[] = [];
  const started = textOf(await exec.run({ command: 'npm run dev', background: true }, context(wakes, data)));
  const id = /\b(bg_[\w-]+)/.exec(started)?.[1];
  assert.ok(id, `an id in: ${started}`);
  t.after(() => children[0].end(0));
  const other = await exec.run({ command: 'stop', stop: id }, context(wakes, data, { agent: { id: 'ag_other' } as never }));
  assert.equal(other.isError, true, 'another agent cannot stop it');
  const stopped = await exec.run({ command: 'stop', stop: id }, context(wakes, data));
  assert.notEqual(stopped.isError, true);
  await settle();
  assert.equal(backgroundRunning('ag_r18', 'task_r18'), false, 'it ended');
  assert.equal(wakes.length, 0, 'a command stopped on purpose wakes nobody');
  assert.equal((await exec.run({ command: 'stop', stop: id }, context(wakes, data))).isError, true, 'twice: none runs');
});

test('background stop: the person\'s Stop (a pause) and a drop of its task end its background commands without a wake', async (t) => {
  const data = mkdtempSync(path.join(os.tmpdir(), 'r18-bg-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const h = harness();
  h.org.add(agent('ag_r18', 'Anton'));
  t.after(h.ownership.start());
  const paused = h.tasks.create({ title: 'Serve', assigneeKind: 'agent', assigneeId: 'ag_r18', createdBy: 'ag_r18' });
  const dropped = h.tasks.create({ title: 'Build', assigneeKind: 'agent', assigneeId: 'ag_r18', createdBy: 'ag_r18' });
  const { shell, children } = fakeShell();
  const exec = tool(shell);
  const ctx = (taskId: string) => ({ agent: { id: 'ag_r18' }, runId: 'run_1', taskId, mode: 'manager', services: { ...h.services, paths: { workspace: process.cwd(), data }, secrets: { redact: (text: string) => text } }, signal: new AbortController().signal, status: () => {} }) as unknown as ToolContext;
  await exec.run({ command: 'npm run dev', background: true }, ctx(paused.id));
  await exec.run({ command: 'npm run build', background: true }, ctx(dropped.id));
  t.after(() => children.forEach((child) => child.end(0)));
  const before = h.wakeRows().length;
  h.tasks.pause(paused.id, 'human');
  h.tasks.finish(dropped.id, { status: 'dropped', summary: 'Not needed' }, 'human');
  await settle();
  assert.equal(backgroundRunning('ag_r18', paused.id), false, 'the pause stopped it');
  assert.equal(backgroundRunning('ag_r18', dropped.id), false, 'the drop stopped it');
  assert.equal(h.wakeRows().slice(before).filter((row) => /background command/.test(row.note ?? '')).length, 0, 'no wake restarts stopped work');
});

test('background wait: its agent waits for it by its id, reads the end there and is not woken for it again', async (t) => {
  const data = mkdtempSync(path.join(os.tmpdir(), 'r18-bg-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const { shell, children } = fakeShell();
  const exec = tool(shell);
  const wakes: WakeRequest[] = [];
  const id = /\b(bg_[\w-]+)/.exec(textOf(await exec.run({ command: 'npm run build', background: true }, context(wakes, data))))![1];
  await settle();
  children[0].out.write('step 1 hunter2\n');
  await settle();
  const early = await exec.run({ command: '', wait: id, seconds: 0.01 }, context(wakes, data));
  assert.match(textOf(early), /still runs after 0 s; it has not ended\..*\nstep 1 \[secret\]$/s);
  assert.equal((await exec.run({ command: '', wait: id }, context(wakes, data, { agent: { id: 'ag_other' } as never }))).isError, true, 'not another agent\'s');
  const cut = new AbortController();
  const given = exec.run({ command: '', wait: id }, context(wakes, data, { signal: cut.signal }));
  cut.abort();
  assert.match(textOf(await given), /Stopped waiting .*it runs on/);
  const waits = exec.run({ command: '', wait: id }, context(wakes, data));
  children[0].out.write('built\n');
  children[0].end(0);
  const out = await waits;
  assert.match(out.content.map((part) => (part as { text: string }).text).join('\n'), /ended after 0 s\.\nexit 0[\s\S]*built/);
  await settle();
  assert.equal(wakes.length, 0, 'the end was read');
  // A wait that was cut off reads nothing: the end wakes as ever.
  const next = /\b(bg_[\w-]+)/.exec(textOf(await exec.run({ command: 'npm run build', background: true }, context(wakes, data))))![1];
  const over = new AbortController();
  const gone = exec.run({ command: '', wait: next }, context(wakes, data, { signal: over.signal }));
  over.abort();
  await gone;
  children[1].end(0);
  await settle();
  assert.equal(wakes.length, 1);
});

test('background log: its output goes, masked, to the log file the start result names, readable while it runs', async (t) => {
  const data = mkdtempSync(path.join(os.tmpdir(), 'r18-bg-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const { shell, children } = fakeShell();
  const wakes: WakeRequest[] = [];
  const started = textOf(await tool(shell).run({ command: 'npm run dev', background: true }, context(wakes, data)));
  const file = /Its log: (.+?\.log) \(files\.read/.exec(started)?.[1];
  assert.ok(file, `a log file in: ${started}`);
  t.after(() => children[0].end(0)); // also when an assertion fails: its time limit must not hold the run
  children[0].out.write('listening on 5173\npassword hunter2\nhalf a li');
  for (let i = 0; i < 100 && !read(file).includes('[secret]'); i++) await settle();
  const running = readFileSync(file, 'utf8');
  assert.match(running, /listening on 5173\n/);
  assert.match(running, /password \[secret\]\n/, 'masked before the write');
  assert.doesNotMatch(running, /hunter2/);
  assert.doesNotMatch(running, /half a li/, 'only whole lines while it runs');
  children[0].out.write('ne\n');
  children[0].end(0);
  for (let i = 0; i < 100 && !read(file).includes('[ended'); i++) await settle();
  assert.match(readFileSync(file, 'utf8'), /half a line\n[\s\S]*\[ended: exit 0\]/);
  assert.equal(wakes.length, 1, 'an ended one still wakes its agent');
});

test('shell.exec says the agent ends only processes it started, by PID', () => {
  const exec = fileTools().find((item) => item.name === 'shell.exec')!;
  assert.match(exec.description, /A process I did not start may be someone's work, so I end only my own, by PID\./);
});

test('5.1.19: this device left one company: that one\'s background commands end and wake nobody, another company\'s runs on', async (t) => {
  const data = mkdtempSync(path.join(os.tmpdir(), 'r18-bg-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const { shell, children } = fakeShell();
  const exec = tool(shell);
  const wakes: WakeRequest[] = [];
  const dbs = [{}, {}];
  const start = async (db: object, id: string) => {
    const ctx = context(wakes, data, { agent: { id } as never });
    Object.assign(ctx.services, { db });
    await exec.run({ command: 'npm run dev', background: true }, ctx);
  };
  await start(dbs[0]!, 'ag_left');
  await start(dbs[1]!, 'ag_stays');
  t.after(() => children.forEach((child) => child.end(0)));
  assert.equal(stopBackgroundIn(dbs[0] as never, 'removed'), 1);
  await settle();
  assert.deepEqual([backgroundRunning('ag_left', 'task_r18'), backgroundRunning('ag_stays', 'task_r18'), wakes.length], [false, true, 0]);
  assert.equal(stopBackgroundIn(dbs[1] as never, 'removed'), 1);
  await settle();
});
