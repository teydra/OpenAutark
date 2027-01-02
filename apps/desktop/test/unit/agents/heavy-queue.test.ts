// Heavy commands start one after another while memory is low (agents/heavy-queue.ts, 2.1.131, Stanislaus: "die App muss sich
// selbst begrenzen") – on the whole PC, so two companies share one ledger folder here:
// - with memory to spare none waits; low: one at a time, whichever company; critical: none, but not for ever;
// - a background command keeps its place however long memory is short, at critical pressure at most one every 10 min (6.1.35);
// - a command that runs very long holds nobody, one a person waits on goes ahead, nothing at work is stopped;
// - shell.exec: the wait has its own answer, its time limit begins at the start, a stop or the end of the turn takes it back.
// Owns: these assertions only. Never: starts a real shell.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { HEAVY_MAX_MS, HeavyQueue } from '../../../src/runtime/agents/heavy-queue.ts';
import { PcMemory } from '../../../src/runtime/system/pc-memory.ts';
import { SOFT_SECONDS } from '../../../src/runtime/tools/builtin/command-kinds.ts';
import { fileTools, type ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';

const GIB = 1024 ** 3;
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

function pc(t: TestContext) {
  const dir = mkdtempSync(path.join(tmpdir(), 'heavy-queue-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const state = { now: 1_000_000, free: 8 * GIB, commit: 12 * GIB as number | undefined, dead: new Set<number>() };
  const checks = new Set<() => void>();
  let pids = 100;
  const company = (id: string) => {
    const pid = ++pids;
    const started: string[] = [];
    const memory = new PcMemory({ dir, id, pid, now: () => state.now, alive: (other) => !state.dead.has(other), total: 12 * GIB, relieve: async () => undefined, inUse: () => undefined, measure: async () => undefined });
    const queue = new HeavyQueue({
      now: () => state.now, free: () => state.free, commit: () => state.commit, others: () => memory.heavy(), tell: (starts) => memory.tellHeavy(starts),
      schedule: (check) => { checks.add(check); return () => { checks.delete(check); }; },
    });
    memory.open();
    const run = async (name: string, options: { person?: boolean; alone?: () => boolean; signal?: AbortSignal } = {}) => {
      const place = queue.enter({ signal: new AbortController().signal, ...options });
      const release = place.release ?? await place.wait;
      if (release) started.push(name);
      return release;
    };
    return { pid, queue, memory, started, run };
  };
  const pass = async (ms: number) => { state.now += ms; for (const check of [...checks]) check(); await flush(); };
  return { dir, state, company, pass };
}

test('low memory: one at a time on the whole PC, in the order they came, and the next starts as one ends', async (t) => {
  const { state, company, pass } = pc(t);
  const a = company('a'), b = company('b');
  state.free = 1.5 * GIB;
  const first = await a.run('a1');
  let second: (() => void) | undefined;
  void a.run('a2').then((release) => { second = release; }); void a.run('a3'); void b.run('b1');
  await pass(60_000);
  assert.deepEqual([a.started, b.started], [['a1'], []]);
  first!(); first!(); // giving a place back twice frees one
  await flush();
  assert.deepEqual([a.started, b.started], [['a1', 'a2'], []]);
  state.free = 8 * GIB;
  await pass(3000);
  assert.deepEqual([a.started, b.started], [['a1', 'a2', 'a3'], ['b1']], 'memory is back: all start');
  second!();
});

test('critical memory: none starts, a person\'s does; after 10 min one a minute goes anyway', async (t) => {
  const { state, company, pass } = pc(t);
  const a = company('a');
  state.commit = 0.5 * GIB;
  void a.run('1'); void a.run('2'); await flush();
  await a.run('person', { person: true });
  assert.deepEqual(a.started, ['person']);
  await pass(HEAVY_MAX_MS - 1);
  assert.deepEqual(a.started, ['person']);
  await pass(1);
  assert.deepEqual(a.started, ['person', '1']);
  await pass(59_000);
  assert.deepEqual(a.started, ['person', '1']);
  await pass(1000);
  assert.deepEqual(a.started, ['person', '1', '2']);
});

test('6.1.35: a command a turn waits for still starts after 10 min, past the background ones before it', async (t) => {
  const { state, company, pass } = pc(t);
  const a = company('a');
  state.commit = 0.5 * GIB;
  let moved = false;
  void a.run('b1', { alone: () => true }); void a.run('b2', { alone: () => true });
  await pass(60_000);
  void a.run('turn'); void a.run('moves', { alone: () => moved });
  await pass(HEAVY_MAX_MS - 60_000);
  assert.deepEqual(a.started, ['b1']);
  moved = true; // it went to the background while it waited: from now on it keeps its place instead
  await pass(60_000);
  assert.deepEqual(a.started, ['b1', 'turn']);
  await pass(60_000);
  assert.deepEqual(a.started, ['b1', 'turn']);
  await pass(HEAVY_MAX_MS - 120_000);
  assert.deepEqual(a.started, ['b1', 'turn', 'b2']);
  await pass(HEAVY_MAX_MS);
  assert.deepEqual(a.started, ['b1', 'turn', 'b2', 'moves']);
});

test('an abort while it waits takes it back and lets the next one through', async (t) => {
  const { state, company } = pc(t);
  const a = company('a');
  state.free = 1.5 * GIB;
  const release = await a.run('1');
  const gone = new AbortController();
  const waiting = a.run('2', { signal: gone.signal });
  void a.run('3');
  gone.abort();
  assert.equal(await waiting, undefined);
  assert.equal(await a.run('4', { signal: AbortSignal.abort() }), undefined);
  release!(); await flush();
  assert.deepEqual(a.started, ['1', '3']);
  assert.equal(a.queue.waiting, 0);
});

// --- shell.exec

const BUILD = 'npm run build';
const textOf = (out: ToolOutput) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');

function shell(t: TestContext, awaited = false, fromPc?: string) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const state = { free: 1.5 * GIB };
  const children: Array<{ command: string; close: (code: number) => void }> = [];
  const spawn: ShellSpawn = (command, options) => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: null, kill: () => true });
    options.signal?.addEventListener('abort', () => child.emit('close', null), { once: true });
    children.push({ command, close: (code) => child.emit('close', code) });
    return child as unknown as ReturnType<ShellSpawn>;
  };
  const heavyCommands = new HeavyQueue({ now: () => Date.now(), free: () => state.free, commit: () => undefined, others: () => [], tell: () => undefined });
  const tool = fileTools({ shell: spawn }).find((item) => item.name === 'shell.exec')!;
  const turn = new AbortController();
  const wakes: string[] = [];
  const said: Array<string | undefined> = [];
  const ctx = {
    waiting: (line: string | undefined) => { said.push(line); },
    agent: { id: 'ag_ada', name: 'Ada' }, runId: 'run_1', taskId: 'task_1', mode: 'coding', signal: turn.signal, status() {}, ...(fromPc ? { fromPc } : {}),
    services: { paths: { workspace: process.cwd(), data: mkdtempSync(path.join(tmpdir(), 'heavy-shell-')) }, secrets: { redact: (value: string) => value.replaceAll('hunter2', '[secret]'), unfinished: () => 0 }, heavyCommands, dispatcher: { awaited: () => awaited }, wakes: { wake: (wake: { note: string }) => wakes.push(wake.note) } },
  } as unknown as ToolContext;
  t.after(() => rmSync(ctx.services.paths.data, { recursive: true, force: true, maxRetries: 5 }));
  const run = async (args: Record<string, unknown>) => tool.run(args as never, ctx) as Promise<ToolOutput>;
  const pass = async (ms: number) => { t.mock.timers.tick(ms); await flush(); };
  return { run, children, turn, state, pass, wakes, said };
}

test('shell.exec: the second build waits, a search does not; it starts when the first ends and says how long it waited', async (t) => {
  const f = shell(t);
  const first = f.run({ command: BUILD }), second = f.run({ command: 'npm test', timeoutSeconds: 60 }), search = f.run({ command: 'rg needle src' });
  await flush();
  assert.deepEqual(f.children.map((child) => child.command), [BUILD, 'rg needle src']);
  f.children[1].close(0); await search;
  await f.pass(100_000); // longer than the limit of the second: that begins with its start
  f.children[0].close(0); await flush();
  assert.equal(textOf(await first), 'exit 0\n', 'one that did not wait reads as ever');
  assert.equal(f.children.length, 3);
  await f.pass(59_000);
  f.children[2].close(0);
  assert.equal(textOf(await second), 'exit 0\n\n[It waited 100 s for memory before it started.]');
});

test('shell.exec: a long wait answers with an id; wait goes on, stop takes it back and it never starts', async (t) => {
  const f = shell(t);
  void f.run({ command: BUILD, timeoutSeconds: 3600 }); const second = f.run({ command: 'npm test', timeoutSeconds: 60 }); const third = f.run({ command: 'npm ci' });
  await flush();
  await f.pass(SOFT_SECONDS.build * 1000);
  const text = textOf(await second);
  assert.match(text, /^Not started yet: this PC is short of memory/);
  const id = /wait: "(run_\w+)"/.exec(text)![1], other = /wait: "(run_\w+)"/.exec(textOf(await third))![1];
  const stopped = f.run({ stop: id }); await stopped;
  const waited = f.run({ wait: other, seconds: 30 }); await flush();
  await f.pass(30_000);
  assert.match(textOf(await waited), /^Not started yet/);
  const again = f.run({ wait: other }); await flush();
  f.children[0].close(0); await flush();
  assert.deepEqual(f.children.map((child) => child.command), [BUILD, 'npm ci']);
  await f.pass(2000);
  f.children[1].close(0);
  assert.match(textOf(await again), /^run_\w+ ended after 2 s\.\nexit 0\n\n\[It waited 330 s for memory/);
});

test('shell.exec: the end of the turn takes a waiting command back;a background one waits on and wakes its agent', async (t) => {
  const f = shell(t);
  const release = f.run({ command: BUILD, background: true }); await release;
  const queued = textOf(await f.run({ command: 'npm test', background: true }));
  assert.match(queued, /^Not started yet: this PC is short of memory[\s\S]*It starts by itself in the background as bg_\w+; its output goes to /);
  const id = /as (bg_\w+);/.exec(queued)![1];
  const asked = f.run({ wait: id, seconds: 30 }); await flush();
  await f.pass(30_000);
  assert.match(textOf(await asked), /^bg_\w+ has not started yet: it has waited 30 s for memory and starts by itself\./);
  const mine = f.run({ command: 'npm ci' }); await flush();
  f.turn.abort();
  assert.deepEqual(await mine.then((out) => [textOf(out), out.isError]), ['Stopped before the command started.', true]);
  f.children[0].close(0); await flush();
  assert.deepEqual(f.children.map((child) => child.command), [BUILD, 'npm test']);
  f.children[1].close(1); await flush();
  assert.equal(f.wakes.length, 2);
  assert.match(f.wakes[1], /"npm test" \(bg_\w+\) ended – exit 1/);
});

test('2.1.189: the line of a command that waits for memory shows no secret of it', async (t) => {
  const f = shell(t);
  void f.run({ command: BUILD, timeoutSeconds: 3600 }); await flush();
  const second = f.run({ command: 'dotnet publish -p:Key=hunter2' }); await flush();
  assert.equal(f.said.length, 1);
  assert.match(f.said[0]!, /^Waiting for free memory to start a command: dotnet publish -p:Key=/);
  assert.doesNotMatch(f.said[0]!, /hunter2/);
  f.turn.abort(); await flush(); await second;
});
