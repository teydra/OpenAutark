// 2.1.204 (23.12.2026): a command that shows no sign of work for five minutes is told to whoever started it – a wait on it ends
// early, a background one wakes its agent – and nothing is stopped. A time limit nobody chose ends only such a command: one that
// works goes on up to the most there is, and its agent hears so once (builtin/command.ts, background.ts, command-news.ts).
// Owns: these assertions only. Never: starts a real shell or lists real processes.

import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { QuietCommands } from '../../../src/runtime/agents/quiet-commands.ts';
import { fileTools, type ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';

const LIMIT = { timeout: 30_000 };
const textOf = (out: ToolOutput) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };
const QUIET = /shows no sign of work: for 5 min no output, next to no processor time, next to no data read, written or sent and no new process \(all its 2 processes were looked at\)\. Nothing was stopped\. .*server, a watcher or a place in a line.*WSL, SSH, a container/;

function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const data = mkdtempSync(path.join(os.tmpdir(), 'quiet-'));
  t.after(() => rmSync(data, { recursive: true, force: true, maxRetries: 5 }));
  /** `ms`: its program's processor time. */
  const children: Array<{ pid: number; ms: number; say: (text: string) => void; close: (code: number) => void; signal?: AbortSignal }> = [];
  const shell: ShellSpawn = (_command, options) => {
    const stdout = new EventEmitter();
    const pid = 100 + children.length * 10;
    const child = Object.assign(new EventEmitter(), { pid, stdout, stderr: null, kill: () => true });
    options.signal?.addEventListener('abort', () => child.emit('close', null), { once: true });
    children.push({ pid, ms: 0, say: (text) => stdout.emit('data', text), close: (code) => child.emit('close', code), signal: options.signal });
    return child as unknown as ReturnType<ShellSpawn>;
  };
  const pc = { lists: true };
  const quietCommands = new QuietCommands({
    now: () => Date.now(),
    list: async () => pc.lists ? { at: Date.now(), rows: children.flatMap(({ pid, ms }) => [
      { pid, parent: 1, name: 'broker', bytes: 1, created: 1, cpuMs: 0, ioBytes: 0 }, { pid: pid + 1, parent: pid, name: 'program', bytes: 1, created: 2, cpuMs: ms, ioBytes: 0 },
    ]) } : undefined,
  });
  const tool = fileTools({ shell }).find((item) => item.name === 'shell.exec')!;
  const turn = new AbortController();
  const wakes: string[] = [];
  const news: string[] = [];
  const services = {
    paths: { workspace: process.cwd(), data }, secrets: { redact: (value: string) => value }, quietCommands, wakes: { wake: (wake: { note: string }) => wakes.push(wake.note) },
    splits: { commandStarted: () => true, get: () => undefined, commandEnded: () => true, commandNews: (splitId: string, id: string, text: string) => news.push(`${splitId} ${id} ${text}`) },
  };
  const run = (args: Record<string, unknown>, extra = {}) => tool.run(args as never, {
    agent: { id: 'ag_ada', name: 'Ada' }, runId: 'run_1', taskId: 'task_1', mode: 'coding', signal: turn.signal, status() {}, services, ...extra,
  } as unknown as ToolContext) as Promise<ToolOutput>;
  /** Minute by minute; `work`: the processor time the newest command uses in each. */
  const minutes = async (n: number, work = 0) => { await flush(); for (let i = 0; i < n; i++) { children.at(-1)!.ms += work; t.mock.timers.tick(60_000); await flush(); } };
  /** The answer of a call, or that it still waits. One that is due is awaited itself: it may read a log from the disk first. */
  const now = async (call: Promise<ToolOutput>) => { await flush(); return Promise.race([call.then(textOf), new Promise<string>((resolve) => setImmediate(() => resolve('waits')))]); };
  /** A command held at its soft wait (5 min of a build): its id. */
  const hold = async (args = {}, work = 0) => {
    const first = run({ command: 'npm test', ...args }); await flush();
    children.at(-1)!.say(`step 1\n${'.'.repeat(600)}\n`); // the last 512 characters of a running one are not shown
    await minutes(5, work);
    return /wait: "(run_\w+)"/.exec(textOf(await first))![1];
  };
  /** Background: its id. */
  const background = async (args = {}, extra = {}) => { const id = /as (bg_\w+)/.exec(textOf(await run({ command: 'node job.js', background: true, ...args }, extra)))![1]; await flush(); return id; };
  return { run, children, pc, minutes, now, hold, background, wakes, news, services, tick: async (ms: number) => { t.mock.timers.tick(ms); await flush(); }, aborted: () => children.at(-1)!.signal!.aborted };
}

test('a wait on a held command that shows no sign of work ends early, with the question and the reason; the next wait stays', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.hold();
  const long = f.run({ wait: id, seconds: 3600 });
  assert.equal(await f.now(long), 'waits');
  await f.minutes(2);
  const said = textOf(await long);
  assert.match(said, /^No sign of work: the command still runs after \d+ s\. Do you want to keep waiting\?\nIt shows no sign of work/);
  assert.match(said, QUIET);
  assert.match(said, new RegExp(`\\{wait: "${id}", background: true\\}[\\s\\S]*\\{stop: "${id}"\\} ends it\\.[\\s\\S]*Its time limit comes in \\d+ s; if it still works then, it goes on, up to 3600 s in all\\. The end of my turn ends it\\.[\\s\\S]*step 1`));
  assert.equal(f.aborted(), false, 'nothing is stopped');
  const again = f.run({ wait: id, seconds: 120 });
  await f.minutes(1);
  assert.equal(await f.now(again), 'waits', 'told once: the agent chose to wait on');
  await f.minutes(1);
  assert.match(textOf(await again), /^Timeout reached: the command still runs/);
  const last = f.run({ wait: id }); await flush();
  f.children[0].say('done\n'); f.children[0].close(0);
  assert.match(textOf(await last), /exit 0\nstep 1\n\.+\ndone/);
});

test('one that works keeps the wait its agent asked for', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.hold({}, 400);
  const long = f.run({ wait: id, seconds: 1200 });
  await f.minutes(19, 400);
  assert.equal(await f.now(long), 'waits');
  await f.minutes(1, 400);
  const said = textOf(await long);
  assert.match(said, /^Timeout reached: the command still runs after 1500 s/);
  assert.match(said, /\nIt still worked when its usual time limit of 600 s came\. Nobody had chosen that limit, so it goes on, up to 3600 s at most\.\n/, 'and says once that it went on');
  assert.match(said, /Its time limit ends it in 2100 s; so does the end of my turn\./);
  const short = f.run({ wait: id, seconds: 1 });
  await f.minutes(1, 400);
  const next = textOf(await short);
  assert.match(next, /^Timeout reached/);
  assert.doesNotMatch(next, /usual time limit/);
});

test('a word that came while no call waited opens the next one; an end that came too says it all', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.hold();
  await f.minutes(3);
  assert.match(textOf(await f.run({ wait: id })), QUIET, 'at once');
  const other = await f.hold();
  await f.minutes(3);
  f.children[1].close(0); await flush();
  const end = textOf(await f.run({ wait: other }));
  assert.match(end, /exit 0/);
  assert.doesNotMatch(end, /no sign of work/);
});

test('a background command that falls silent wakes its agent once, with its last output; it runs on, and its end comes as always', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.background();
  f.children[0].say('Continue? (y/n)');
  await f.minutes(8);
  for (let i = 0; i < 200 && !f.wakes.length; i++) await flush();
  assert.equal(f.wakes.length, 1);
  assert.ok(f.wakes[0].startsWith(`My background command "node job.js" (${id}) shows no sign of work`), f.wakes[0]);
  assert.match(f.wakes[0], QUIET);
  assert.match(f.wakes[0], new RegExp(`shell\\.exec \\{stop: "${id}"\\} ends it\\. Its output is in .+\\.log`));
  await f.minutes(40);
  assert.deepEqual([f.wakes.length, f.aborted()], [1, false]);
  f.children[0].say('\nall done\n'); f.children[0].close(0);
  for (let i = 0; i < 200 && f.wakes.length < 2; i++) await flush();
  assert.match(f.wakes[1], /ended – exit 0[\s\S]*all done/);
});

test('a part hears of its background command; a call that waits on one answers at once, and nobody is told twice', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.background({}, { split: { splitId: 'sp_1', part: 1 } });
  await f.minutes(8);
  for (let i = 0; i < 200 && !f.news.length; i++) await flush();
  assert.equal(f.news.length, 1);
  assert.ok(f.news[0].startsWith(`sp_1 ${id} My background command "node job.js" (${id}) shows no sign of work`), f.news[0]);
  const mine = await f.background();
  const wait = f.run({ wait: mine, seconds: 3600 });
  await f.minutes(8);
  const said = textOf(await wait);
  assert.match(said, QUIET);
  assert.match(said, new RegExp(`\\{stop: "${mine}"\\} ends it`));
  assert.deepEqual([f.wakes, f.news.length, f.aborted()], [[], 1, false]);
});

test('the usual limit of a background command: one that works goes on up to 24 h and its agent hears so once; a silent one ends', LIMIT, async (t) => {
  const f = fixture(t);
  await f.background();
  await f.minutes(61, 400);
  for (let i = 0; i < 200 && !f.wakes.length; i++) await flush();
  assert.equal(f.aborted(), false);
  assert.match(f.wakes[0], /still worked when its usual time limit of 3600 s came\. Nobody had chosen that limit, so it goes on, up to 86400 s at most\./);
  await f.minutes(23 * 60 - 2, 400);
  assert.deepEqual([f.aborted(), f.wakes.length], [false, 1]);
  await f.minutes(2, 400);
  assert.equal(f.aborted(), true, 'the most there is ends it');
  for (let i = 0; i < 200 && f.wakes.length < 2; i++) await flush();
  assert.match(f.wakes[1], /after its time limit of 86400 s and ended/);

  await f.background();
  await f.minutes(61);
  assert.equal(f.aborted(), true);
  for (let i = 0; i < 200 && f.wakes.length < 4; i++) await flush();
  assert.match(f.wakes[3], /after its time limit of 3600 s, because it had shown no sign of work for 5 min, and ended its process tree/);
});

test('a limit that was given holds to the second, also for one that works; so does the usual one when this PC cannot tell', LIMIT, async (t) => {
  const f = fixture(t);
  await f.background({ timeoutSeconds: 1200 });
  await f.minutes(19, 400);
  assert.equal(f.aborted(), false);
  await f.minutes(1, 400);
  assert.equal(f.aborted(), true);
  for (let i = 0; i < 200 && !f.wakes.length; i++) await flush();
  assert.match(f.wakes[0], /after its time limit of 1200 s and ended/);

  f.pc.lists = false;
  const id = await f.hold();
  const wait = f.run({ wait: id, seconds: 3600 });
  await f.minutes(5);
  assert.equal(f.aborted(), true);
  assert.match(textOf(await wait), /after its time limit of 600 s and ended/, 'and it does not claim a silence nobody looked for');
});

test('a command that waits for memory has not started: nothing is said of it, and its quiet time begins with its start', LIMIT, async (t) => {
  const f = fixture(t);
  let free: (release: () => void) => void = () => {};
  Object.assign(f.services, { heavyCommands: { enter: () => ({ wait: new Promise<() => void>((resolve) => { free = resolve; }) }) } });
  await f.background({ command: 'npm test' });
  for (let i = 0; i < 9; i++) await f.tick(60_000);
  assert.deepEqual([f.children.length, f.wakes.length], [0, 0]);
  free(() => {}); await flush();
  assert.equal(f.children.length, 1);
  await f.minutes(5);
  assert.equal(f.wakes.length, 0);
  await f.minutes(2);
  for (let i = 0; i < 200 && !f.wakes.length; i++) await flush();
  assert.match(f.wakes[0], QUIET);
  assert.equal(f.aborted(), false);
});

test('moved to the background: what was not read yet is in the answer, and the most is that of the background', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.hold();
  await f.minutes(3);
  assert.match(textOf(await f.run({ wait: id, background: true })), QUIET);
  await f.minutes(70, 400);
  for (let i = 0; i < 200 && !f.wakes.length; i++) await flush();
  assert.match(f.wakes[0], /usual time limit of 3600 s came.*up to 86400 s/);
  const given = await f.hold({}, 400);
  await f.run({ wait: given, background: true, timeoutSeconds: 900 });
  await f.minutes(15, 400);
  assert.equal(f.aborted(), true);
});
