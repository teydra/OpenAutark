// Heavy commands start one after another while memory is low (agents/heavy-queue.ts, 2.1.131, Stanislaus: "die App muss sich
// selbst begrenzen") – on the whole PC, so two companies share one ledger folder here:
// - with memory to spare none waits; low: one at a time, whichever company; critical: none, but not for ever;
// - a background command keeps its place however long memory is short, at critical pressure at most one every 10 min (6.1.35);
// - a command that runs very long holds nobody, one a person waits on goes ahead, nothing at work is stopped;
// - shell.exec: the wait has its own answer, its time limit begins at the start, a stop or the end of the turn takes it back.
// Owns: these assertions only. Never: starts a real shell.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { HEAVY_MAX_MS, HeavyQueue } from '../../../src/runtime/agents/heavy-queue.ts';
import { PcMemory, STALE_MS } from '../../../src/runtime/system/pc-memory.ts';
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

test('with memory to spare every heavy command starts at once; what just started counts before the readings show it', async (t) => {
  const { state, company, pass } = pc(t);
  const a = company('a');
  await a.run('1'); await a.run('2');
  assert.deepEqual(a.started, ['1', '2']);
  state.free = 3 * GIB; // two starts of 640 MiB each are still to come: 1.75 GiB are left
  void a.run('3'); await flush();
  assert.deepEqual(a.started, ['1', '2']);
  await pass(30_000); // now the readings hold them
  assert.deepEqual(a.started, ['1', '2', '3']);
});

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

test('low commit alone holds too; a dead, silent, broken or older entry of another company holds nobody', async (t) => {
  const { dir, state, company, pass } = pc(t);
  const a = company('a'), b = company('b');
  state.commit = 3 * GIB;
  await a.run('a1');
  void b.run('b1'); await flush();
  assert.deepEqual(b.started, []);
  state.dead.add(a.pid);
  await pass(3000);
  assert.deepEqual(b.started, ['b1'], 'its runtime is gone');
  const c = company('c');
  state.dead.add(b.pid);
  writeFileSync(path.join(dir, 'd.json'), JSON.stringify({ pid: 900, at: state.now, turns: [] }));
  writeFileSync(path.join(dir, 'e.json'), JSON.stringify({ pid: 901, at: state.now, turns: [], heavy: 'x' }));
  writeFileSync(path.join(dir, 'f.json'), JSON.stringify({ pid: 902, at: state.now - STALE_MS - 1, turns: [], heavy: [state.now] }));
  await c.run('c1');
  assert.deepEqual(c.started, ['c1']);
});

test('a heavy command without a turn keeps its entry fresh', async (t) => {
  const { state, company } = pc(t);
  const a = company('a'), b = company('b');
  await a.run('a1');
  for (let i = 0; i < 6; i++) { state.now += 60_000; a.memory.beat(); }
  assert.deepEqual(b.memory.heavy(), [360_000]);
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

test('6.1.35: critical memory spaces overdue starts by a minute even across a change of kind', async (t) => {
  for (const first of [true, false]) {
    const { state, company, pass } = pc(t);
    const a = company('a');
    state.commit = 0.5 * GIB;
    void a.run('1', { alone: () => first }); void a.run('2', { alone: () => !first });
    await pass(HEAVY_MAX_MS);
    await pass(59_999);
    assert.deepEqual(a.started, ['1']);
    await pass(1);
    assert.deepEqual(a.started, ['1', '2']);
  }
});

test('6.1.35: twenty background commands under critical memory start one by one, 10 min apart, in their order; memory back, all go', async (t) => {
  const { state, company, pass } = pc(t);
  const a = company('a');
  const alone = () => true;
  state.commit = 0.5 * GIB;
  for (let i = 1; i <= 20; i++) void a.run(`b${i}`, { alone });
  await pass(HEAVY_MAX_MS - 1);
  assert.deepEqual(a.started, []);
  await pass(1);
  assert.deepEqual(a.started, ['b1'], 'the first after 10 min, the others not a minute later');
  await pass(HEAVY_MAX_MS - 1);
  assert.deepEqual(a.started, ['b1']);
  await pass(1);
  assert.deepEqual(a.started, ['b1', 'b2']);
  assert.equal(a.queue.waiting, 18);
  state.commit = 40 * GIB; state.free = 40 * GIB;
  await pass(3000);
  assert.deepEqual(a.started, Array.from({ length: 20 }, (_, i) => `b${i + 1}`));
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

test('6.1.35: a waiting one knows how many wait before it, also after one of them was taken back', async (t) => {
  const { state, company } = pc(t);
  const a = company('a');
  state.free = 1.5 * GIB;
  const release = await a.run('1');
  const gone = new AbortController(), signal = new AbortController().signal, alone = () => true;
  void a.run('2', { alone, signal: gone.signal }); void a.run('3', { alone });
  const last = a.queue.enter({ alone, signal });
  assert.equal(last.ahead!(), 2);
  gone.abort();
  assert.equal(last.ahead!(), 1);
  release!(); await flush();
  assert.deepEqual([a.started, last.ahead!()], [['1', '3'], 0]);
});

test('one that runs longer than 10 min (a server, a hanging test) holds nobody', async (t) => {
  const { state, company, pass } = pc(t);
  const a = company('a');
  state.free = 1.5 * GIB;
  await a.run('server');
  await pass(HEAVY_MAX_MS - 1000);
  void a.run('test'); await flush();
  assert.deepEqual(a.started, ['server']);
  await pass(1000);
  assert.deepEqual(a.started, ['server', 'test']);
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

test('shell.exec: a list says of the command it stopped at whether that still runs or has not started yet', async (t) => {
  const f = shell(t);
  const running = f.run({ commands: [{ command: BUILD }, { command: 'git status' }] }); await flush(); // the first heavy one starts
  const waiting = f.run({ commands: [{ command: 'npm test' }, { command: 'git status' }] }); await flush(); // this one waits for memory
  await f.pass(SOFT_SECONDS.build * 1000);
  const first = textOf(await running), second = textOf(await waiting);
  assert.match(first, /^2 commands one after another: 0 ok, 0 failed, 1 still running, 1 not run/);
  assert.match(first, /git status – not run: command 1 still runs – I wait on it, then send the rest/);
  assert.match(second, /^2 commands one after another: 0 ok, 0 failed, 1 not started yet, 1 not run/);
  assert.match(second, /git status – not run: command 1 has not started yet, it waits for memory – I wait on it, then send the rest/);
  assert.doesNotMatch(second, /still run/);
  assert.deepEqual(f.children.map((child) => child.command), [BUILD]);
  await f.run({ stop: /wait: "(run_\w+)"/.exec(second)![1] });
  f.children[0].close(0); await flush();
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

test('6.1.35: shell.exec: a background command waits longer than 10 min without a process and says how many wait before it', async (t) => {
  const f = shell(t);
  await f.run({ command: BUILD, background: true });
  const second = textOf(await f.run({ command: 'npm test', background: true })), third = textOf(await f.run({ command: 'npm ci', background: true }));
  assert.match(second, /until it is back\. It starts by itself/);
  assert.match(third, /until it is back\. 1 waits before it\. It starts by itself/);
  const inTurn = f.run({ command: 'cargo test' }); await flush(); // moved to the background, it keeps its place too
  await f.pass(SOFT_SECONDS.build * 1000);
  const asked = textOf(await inTurn);
  assert.match(asked, /its time limit begins then\. 2 wait before it\./);
  await f.run({ wait: /wait: "(run_\w+)"/.exec(asked)![1], background: true });
  f.state.free = 0.4 * GIB; // critical from here on
  await f.pass(HEAVY_MAX_MS - SOFT_SECONDS.build * 1000 - 1);
  assert.deepEqual(f.children.map((child) => child.command), [BUILD]);
  await f.pass(3001);
  assert.deepEqual(f.children.map((child) => child.command), [BUILD, 'npm test'], 'one, although three waited 10 min');
  await f.pass(HEAVY_MAX_MS - 60_000);
  assert.equal(f.children.length, 2);
  const id = /as (bg_\w+);/.exec(third)![1];
  const looked = f.run({ wait: id, seconds: 10 }); await flush();
  await f.pass(10_000);
  assert.match(textOf(await looked), /^bg_\w+ has not started yet: it has waited 11\d\d s for memory and starts by itself\. I need not wait/);
  f.state.free = 8 * GIB;
  await f.pass(3000);
  assert.deepEqual(f.children.map((child) => child.command), [BUILD, 'npm test', 'npm ci', 'cargo test']);
  for (const child of f.children) child.close(0);
  await flush();
  assert.equal(f.wakes.length, 4);
});

test('shell.exec: how long a background command runs counts from its start, not from when it was given', async (t) => {
  const f = shell(t);
  await f.run({ command: BUILD, background: true });
  const id = /as (bg_\w+);/.exec(textOf(await f.run({ command: 'npm test', background: true })))![1];
  await f.pass(30_000);
  f.children[0].close(0); await flush();
  assert.equal(f.children.length, 2, 'it starts after 30 s of waiting');
  const looked = f.run({ wait: id, seconds: 20 }); await flush();
  await f.pass(20_000);
  assert.match(textOf(await looked), /^bg_\w+ still runs after 20 s; it has not ended\./);
  const ended = f.run({ wait: id, seconds: 60 }); await flush();
  await f.pass(10_000);
  f.children[1].close(0); await flush();
  assert.match(textOf(await ended), /^bg_\w+ ended after 30 s\.\n[\s\S]*It waited 30 s for memory before it started/);
});

test('shell.exec: a command of a linked PC\'s agent says where it waits, and that the end of the turn does not take it back', async (t) => {
  const f = shell(t, false, 'Notebook');
  const first = f.run({ command: BUILD }), second = f.run({ command: 'npm test' });
  await flush();
  await f.pass(SOFT_SECONDS.build * 1000);
  const text = textOf(await second);
  assert.match(text, /^Not started yet[\s\S]*It waits on that PC, also when my turn ends: wait and stop go there with the same device\./);
  assert.doesNotMatch(text, /takes it back too/);
  await f.run({ stop: /wait: "(run_\w+)"/.exec(text)![1] });
  f.children[0].close(0); await first; await flush();
  assert.deepEqual(f.children.map((child) => child.command), [BUILD], 'taken back, it never starts');
});

test('shell.exec: a turn a person waits on starts its build beside the other one', async (t) => {
  const f = shell(t, true);
  void f.run({ command: BUILD }); void f.run({ command: 'npm test' });
  await flush();
  assert.equal(f.children.length, 2);
});

test('2.1.189: while it waits for memory the step says so; handed to the background it starts by itself without its turn', async (t) => {
  const f = shell(t);
  void f.run({ command: BUILD, timeoutSeconds: 3600 }); await flush();
  assert.deepEqual(f.said, [], 'one that starts at once waits for nothing');
  const second = f.run({ command: 'npm test', why: 'Runs the tests of the login page' }); await flush();
  assert.deepEqual(f.said, ['Waiting for free memory to start tests']);
  await f.pass(SOFT_SECONDS.build * 1000);
  const text = textOf(await second);
  const id = /shell\.exec \{wait: "(run_\w+)", background: true\} lets it wait and run without me/.exec(text)![1];
  assert.match(textOf(await f.run({ wait: id, background: true })), new RegExp(`^Not started yet: [\\s\\S]*It starts by itself in the background as ${id};`));
  const waits = f.run({ wait: id, seconds: 60 }); await flush();
  f.said.length = 0;
  f.turn.abort(); await flush(); await waits;
  assert.deepEqual(f.children.map((child) => child.command), [BUILD, 'npm test'], 'the first ended with the turn, the second takes its turn');
  f.children[1].close(0); await flush();
  assert.equal(f.wakes.length, 1);
  assert.match(f.wakes[0], new RegExp(`"npm test" \\(${id}\\) ended – exit 0`));
});

test('2.1.189: one moved to the background while it waits for memory counts its wait from when it was given, its time from its start', async (t) => {
  const f = shell(t);
  await f.run({ command: BUILD, background: true });
  const second = f.run({ command: 'npm test' }); await flush();
  await f.pass(SOFT_SECONDS.build * 1000);
  const id = /wait: "(run_\w+)"/.exec(textOf(await second))![1];
  await f.run({ wait: id, background: true });
  const looked = f.run({ wait: id, seconds: 30 }); await flush();
  await f.pass(30_000);
  assert.match(textOf(await looked), new RegExp(`^${id} has not started yet: it has waited ${SOFT_SECONDS.build + 30} s for memory`));
  f.children[0].close(0); await flush();
  assert.equal(f.children.length, 2, 'it starts now');
  const runs = f.run({ wait: id, seconds: 20 }); await flush();
  await f.pass(20_000);
  assert.match(textOf(await runs), new RegExp(`^${id} still runs after 20 s; it has not ended\\.`));
  f.children[1].close(0); await flush();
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

test('2.1.189: a wait on a command that waits for memory names the command once it runs', async (t) => {
  const f = shell(t);
  void f.run({ command: BUILD, timeoutSeconds: 3600 }); const second = f.run({ command: 'npm test' }); await flush();
  await f.pass(SOFT_SECONDS.build * 1000);
  const id = /wait: "(run_\w+)"/.exec(textOf(await second))![1];
  const waits = f.run({ wait: id }); await flush();
  f.said.length = 0;
  f.children[0].close(0); await flush();
  assert.ok(f.said.includes('Waiting for tests'), `${f.said}`);
  f.children[1].close(0); await flush(); await waits;
});
