// 2.1.204 (23.12.2026): a command that shows no sign of work for five minutes is told to whoever started it – a call or a wait on
// it ends early, one that goes on by itself wakes its agent – and nothing is stopped. A time limit nobody chose ends only such a
// command: one that works goes on up to the most there is, and its agent hears so once (builtin/command.ts, background.ts,
// command-news.ts, waits/late.ts).
// Owns: these assertions only. Never: starts a real shell or lists real processes.

import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { QuietCommands } from '../../../src/runtime/agents/quiet-commands.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { Redactor } from '../../../src/runtime/secrets/redact.ts';
import type { UsageRow } from '../../../src/runtime/system/pc-usage.ts';
import type { ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { shellExec } from '../tools/late-shell.ts';

const LIMIT = { timeout: 30_000 };
const textOf = (out: ToolOutput) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };
/** Until that many are there. A word reads its log from the disk first, which takes real time, however fast the clock here goes. */
const come = async (list: unknown[], count = 1) => { const end = performance.now() + 10_000; while (list.length < count && performance.now() < end) await flush(); };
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
  // As compose/pc-memory.ts: a list of the last half minute serves again, unless a newer one is asked for.
  let last: { at: number; rows: UsageRow[] } | undefined;
  const list = async (after = Date.now() - 30_000) => last && last.at >= after ? last : pc.lists ? last = { at: Date.now(), rows: children.flatMap(({ pid, ms }) => [
    { pid, parent: 1, name: 'broker', bytes: 1, created: 1, cpuMs: 0, ioBytes: 0 }, { pid: pid + 1, parent: pid, name: 'program', bytes: 1, created: 2, cpuMs: ms, ioBytes: 0 },
  ]) } : undefined;
  const quietCommands = new QuietCommands({ now: () => Date.now(), list });
  const tool = shellExec(shell);
  const turn = new AbortController();
  const wakes: string[] = [];
  const news: string[] = [];
  const services = {
    paths: { workspace: process.cwd(), data }, secrets: { redact: (value: string) => value, unfinished: () => 0 }, quietCommands, wakes: { wake: (wake: { note: string }) => wakes.push(wake.note) },
    splits: { commandStarted: () => true, get: () => undefined, commandEnded: () => true, commandNews: (splitId: string, id: string, text: string) => news.push(`${splitId} ${id} ${text}`) },
  };
  const run = (args: Record<string, unknown>, extra = {}) => tool.run(args, {
    agent: { id: 'ag_ada', name: 'Ada' }, runId: 'run_1', taskId: 'task_1', mode: 'coding', signal: turn.signal, status() {}, services, ...extra,
  } as unknown as ToolContext);
  /** Minute by minute; `work`: the processor time the newest command uses in each. */
  const minutes = async (n: number, work = 0) => { await flush(); for (let i = 0; i < n; i++) { children.at(-1)!.ms += work; t.mock.timers.tick(60_000); await flush(); } };
  /** The answer of a call, or that it still waits. One that is due is awaited itself: it may read a log from the disk first. */
  const now = async (call: Promise<ToolOutput>) => { await flush(); return Promise.race([call.then(textOf), new Promise<string>((resolve) => setImmediate(() => resolve('waits')))]); };
  /** A command whose call was answered after its minute, while it runs on: its id. */
  const hold = async (args = {}, work = 0) => {
    const first = run({ command: 'npm test', ...args }); await flush();
    children.at(-1)!.say(`step 1\n${'.'.repeat(600)}\n`); // the last 512 characters of a running one are not shown
    await minutes(1, work);
    return /as (bg_\w+)/.exec(textOf(await first))![1];
  };
  /** A call that stays ten minutes with its command: it is still open when the command falls silent. */
  const staying = async (args = {}) => { const call = run({ command: 'npm test', seconds: 600, ...args }); await flush(); return { call }; };
  /** Background: its id. */
  const background = async (args = {}, extra = {}) => { const id = /as (bg_\w+)/.exec(textOf(await run({ command: 'node job.js', background: true, ...args }, extra)))![1]; await flush(); return id; };
  /** What its limit asks for again when a list failed: a few seconds. */
  const looks = async () => { for (let i = 0; i < 4; i++) { t.mock.timers.tick(3_000); await flush(); } };
  return { run, children, pc, minutes, looks, list, now, hold, staying, background, wakes, news, services, tick: async (ms: number) => { t.mock.timers.tick(ms); await flush(); }, aborted: () => children.at(-1)!.signal!.aborted };
}

test('a wait on a command that shows no sign of work ends early, with the reason; the next wait stays', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.hold();
  const long = f.run({ wait: id, seconds: 600 });
  await f.minutes(3);
  assert.equal(await f.now(long), 'waits');
  await f.minutes(3);
  const said = textOf(await long);
  assert.match(said, new RegExp(`^${id} still runs after \\d+ s; it has not ended\\. It shows no sign of work`));
  assert.match(said, QUIET);
  assert.match(said, new RegExp(`shell\\.exec \\{stop: "${id}"\\} ends it\\. I need not wait for it: its output comes to me by itself\\. Output so far:\\nstep 1`));
  assert.deepEqual([f.aborted(), f.wakes], [false, []], 'nothing is stopped, and the wait was told, so no wake says it again');
  const again = f.run({ wait: id, seconds: 120 });
  await f.minutes(1);
  assert.equal(await f.now(again), 'waits', 'told once: the agent chose to wait on');
  await f.minutes(1);
  const next = textOf(await again);
  assert.match(next, /still runs after \d+ s/);
  assert.doesNotMatch(next, /no sign of work/);
  const last = f.run({ wait: id }); await flush();
  f.children[0].say('done\n'); f.children[0].close(0);
  assert.match(textOf(await last), /exit 0\nstep 1\n\.+\ndone/);
  await flush();
  assert.deepEqual(f.wakes, [], 'read by the wait: its end wakes nobody');
});

test('a call that still stays when its command falls silent is answered then, with the reason, and no wake says it again', LIMIT, async (t) => {
  const f = fixture(t);
  const { call } = await f.staying();
  f.children[0].say('step 1\n');
  await f.minutes(3);
  assert.equal(await f.now(call), 'waits');
  await f.minutes(5);
  const said = textOf(await call);
  assert.match(said, /^No sign of work: still running after \d+ s, as bg_\w+; nothing was stopped, it goes on by itself\. It shows no sign of work/);
  assert.match(said, QUIET);
  await f.minutes(20);
  assert.deepEqual([f.wakes, f.aborted()], [[], false]);
});

test('one that works keeps the wait its agent asked for, and a wait that is open when its usual limit passes says once that it goes on', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.hold({}, 400);
  await f.minutes(50, 400);
  const long = f.run({ wait: id, seconds: 600 });
  await f.minutes(9, 400);
  assert.equal(await f.now(long), 'waits', 'the limit has passed, and that ends no wait');
  await f.minutes(1, 400);
  const said = textOf(await long);
  assert.match(said, /still runs after 3660 s; it has not ended\. It still worked when its usual time limit of 3600 s came\. Nobody had chosen that limit, so it goes on, up to 86400 s at most\. /);
  const short = f.run({ wait: id, seconds: 1 });
  await f.minutes(1, 400);
  const next = textOf(await short);
  assert.match(next, /still runs after/);
  assert.doesNotMatch(next, /usual time limit/);
  assert.deepEqual([f.wakes, f.aborted()], [[], false]);
});

test('a word that came while no call waited wakes its agent and is not said again by the next wait; an end that came too says it all', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.hold();
  await f.minutes(7);
  await come(f.wakes);
  assert.match(f.wakes[0], QUIET);
  const next = f.run({ wait: id, seconds: 1 }); await flush(); await f.tick(1_000);
  assert.doesNotMatch(textOf(await next), /no sign of work/);
  await f.hold();
  await f.minutes(7);
  await come(f.wakes, 2);
  f.children[1].close(0);
  await come(f.wakes, 3);
  assert.match(f.wakes[2], /ended – exit 0/);
  assert.doesNotMatch(f.wakes[2], /no sign of work/);
});

test('a background command that falls silent wakes its agent once, with its last output; it runs on, and its end comes as always', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.background();
  f.children[0].say('Continue? (y/n)');
  await f.minutes(8);
  await come(f.wakes);
  assert.equal(f.wakes.length, 1);
  assert.ok(f.wakes[0].startsWith(`My background command "node job.js" (${id}) shows no sign of work`), f.wakes[0]);
  assert.match(f.wakes[0], QUIET);
  assert.match(f.wakes[0], new RegExp(`shell\\.exec \\{stop: "${id}"\\} ends it\\. Its output is in .+\\.log, the last of it:\\nContinue\\? \\(y/n\\)$`));
  await f.minutes(40);
  assert.deepEqual([f.wakes.length, f.aborted()], [1, false]);
  f.children[0].say('\nall done\n'); f.children[0].close(0);
  await come(f.wakes, 2);
  assert.match(f.wakes[1], /ended – exit 0[\s\S]*all done/);
});

test('6.1.39: the running turn reads such a word at its next step; one it reads only after the end takes no wake of the end', LIMIT, async (t) => {
  const f = fixture(t);
  const db = new Db(':memory:'); migrate(db);
  const told: Array<{ text: string; read: () => void }> = [];
  const seen = new Map<string, string>();
  Object.assign(f.services, { db, dispatcher: {
    wakesRead: (run: string) => (run === 'run_1' ? seen : undefined),
    activity: () => [{ agentId: 'ag_ada', runId: 'run_1', taskId: 'task_1', startedAt: Date.now() }],
    tell: async (_agent: string, _run: string, text: () => string, _lost: unknown, read: () => void) => { told.push({ text: text(), read }); return 'all'; },
  } });
  const id = await f.background();
  await f.minutes(8);
  await come(told);
  assert.match(told[0].text, QUIET);
  told[0].read();
  assert.deepEqual([...seen], [[`command:${id}`, told[0].text]], 'read: its wake goes with that turn');
  f.children[0].say('all done\n'); f.children[0].close(0);
  await come(told, 2);
  assert.match(told[1].text, /ended – exit 0[\s\S]*all done/);
  assert.equal(f.wakes.length, 2, 'each had its wake first');
  seen.clear();
  told[0].read();
  assert.equal(seen.size, 0, 'the older word says nothing about the end');
  told[1].read();
  assert.deepEqual([...seen.values()], [told[1].text]);
});
test('a part hears of its background command; a call that waits on one answers at once, and nobody is told twice', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.background({}, { split: { splitId: 'sp_1', part: 1 } });
  await f.minutes(8);
  await come(f.news);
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
  await come(f.wakes);
  assert.equal(f.aborted(), false);
  assert.match(f.wakes[0], /still worked when its usual time limit of 3600 s came\. Nobody had chosen that limit, so it goes on, up to 86400 s at most\./);
  await f.minutes(23 * 60 - 2, 400);
  assert.deepEqual([f.aborted(), f.wakes.length], [false, 1]);
  await f.minutes(2, 400);
  assert.equal(f.aborted(), true, 'the most there is ends it');
  await come(f.wakes, 2);
  assert.match(f.wakes[1], /after its time limit of 86400 s and ended/);

  await f.background();
  await f.minutes(10);
  await come(f.wakes, 3);
  await f.minutes(51);
  assert.equal(f.aborted(), true);
  await come(f.wakes, 4);
  assert.match(f.wakes[3], /after its time limit of 3600 s, because it had shown no sign of work for 5 min, and ended its process tree/);
});

test('a limit that was given holds to the second, also for one that works; so does the usual one when this PC cannot tell', LIMIT, async (t) => {
  const f = fixture(t);
  await f.background({ timeoutSeconds: 1200 });
  await f.minutes(19, 400);
  assert.equal(f.aborted(), false);
  await f.minutes(1, 400);
  assert.equal(f.aborted(), true);
  await come(f.wakes);
  assert.match(f.wakes[0], /after its time limit of 1200 s and ended/);

  f.pc.lists = false;
  const id = await f.hold();
  await f.minutes(55);
  const wait = f.run({ wait: id, seconds: 600 });
  await f.minutes(4);
  await f.looks();
  assert.equal(f.aborted(), true);
  const said = textOf(await wait);
  assert.match(said, /after its time limit of 3600 s and ended/);
  assert.doesNotMatch(said, /no sign of work/, 'and it does not claim a silence nobody looked for');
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
  await come(f.wakes);
  assert.match(f.wakes[0], QUIET);
  assert.equal(f.aborted(), false);
});

test('a silent command does not go on past its usual limit only because the PC slept or its first look came late', LIMIT, async (t) => {
  const f = fixture(t);
  await f.hold();
  await f.minutes(4);
  t.mock.timers.setTime(Date.now() + 3600_000); await flush();
  await f.looks();
  assert.equal(f.children[0].signal!.aborted, true);
  await come(f.wakes);
  assert.match(f.wakes.at(-1)!, /after its time limit of 3600 s and ended/, 'and no silence is claimed');

  f.pc.lists = false;
  await f.hold();
  await f.minutes(58);
  f.pc.lists = true;
  await f.minutes(1);
  await f.looks();
  assert.equal(f.children[1].signal!.aborted, true);
});

test('a build that goes on again half a minute before its limit is not ended by an older look', LIMIT, async (t) => {
  const f = fixture(t);
  await f.hold();
  await f.minutes(58);
  await f.tick(35_000);
  await f.list(); // somebody else lists now
  f.children[0].ms += 15_000;
  await f.tick(25_000);
  await f.looks();
  assert.equal(f.aborted(), false);
});

test('a short burst of work in the last minute before the usual limit keeps a command that was reported silent', LIMIT, async (t) => {
  const f = fixture(t);
  await f.hold();
  await f.minutes(58); // reported long before; its next regular look would come after the limit
  await f.minutes(1, 180);
  await f.looks();
  assert.equal(f.aborted(), false);
});

test('the time it takes to judge the usual limit comes out of the most there is', LIMIT, async (t) => {
  const f = fixture(t);
  await f.hold();
  await f.minutes(58);
  f.pc.lists = false;
  await f.minutes(1);
  f.pc.lists = true;
  f.children[0].ms += 2_000;
  await f.tick(3_000);
  assert.equal(f.aborted(), false, 'it works, seen 3 s after its limit');
  await f.tick((86_400 - 3600 - 3 - 1) * 1000);
  assert.equal(f.aborted(), false);
  await f.tick(1_000);
  assert.equal(f.aborted(), true, '86400 s after its start');
  const end = () => f.wakes.some((wake) => /after its time limit of 86400 s and ended/.test(wake));
  for (let i = 0; i < 100 && !end(); i++) await flush();
  assert.ok(end(), f.wakes.join('\n---\n'));
});

test('silence that is five minutes old just when the limit comes is told once, with the end', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.hold({}, 400);
  await f.minutes(54, 400);
  const wait = f.run({ wait: id, seconds: 600 });
  await f.minutes(5);
  await f.looks();
  assert.match(textOf(await wait), /after its time limit of 3600 s, because it had shown no sign of work for 5 min[\s\S]*\nexit timeout\n/);
  await flush();
  assert.deepEqual(f.wakes, []);

  await f.background();
  await f.minutes(55, 400);
  await f.minutes(5);
  await f.looks();
  assert.equal(f.aborted(), true);
  await come(f.wakes);
  await flush();
  assert.equal(f.wakes.length, 1);
  assert.match(f.wakes[0], /ended – [\s\S]*after its time limit of 3600 s, because it had shown no sign of work/);
});

test('of a long log only its end is read, in whole characters', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.background();
  f.children[0].say(`${'€ä😀 passed\n'.repeat(40_000)}Overwrite the file?\n`);
  await f.minutes(1);
  let said = '';
  for (let i = 0; i < 100 && !said.includes('Overwrite'); i++) { const wait = f.run({ wait: id, seconds: 1 }); await f.tick(1_000); said = textOf(await wait); }
  assert.match(said, /Overwrite the file\?$/);
  const shown = said.slice(said.indexOf('Output so far:\n') + 15);
  assert.equal(shown.length <= 2_000 && shown.length > 1_900, true, String(shown.length));
  assert.doesNotMatch(shown, /\ufffd|node job\.js/);
});

// 6.1.14 (23.12.2026): a silent command mostly hangs on a question, and exactly that was cut off its report. Synthetic values.
const catalog = 'synthetic-catalog-fixture-9ACD7';
const stripe = 'sk_live_' + 'd3adb33f'.repeat(6);
const QUESTION = 'Overwrite the old archive? (y/n) ';
const LONG = { timeoutSeconds: 3600 }; // the usual limit would end a held one before it is silent
/** What a wait of a second on it answers. */
const look = async (f: ReturnType<typeof fixture>, id: string) => { const call = f.run({ wait: id, seconds: 1 }); await flush(); await f.tick(1_000); return textOf(await call); };
const masked = (f: ReturnType<typeof fixture>) => {
  const redactor = new Redactor();
  redactor.set('fixture', catalog);
  Object.assign(f.services.secrets, { redact: (value: string) => redactor.redact(value), list: () => [{ id: 'fixture' }], use: async () => catalog });
  return f;
};

test('the question a silent command hangs on: a waiting call shows it once the command is silent, and new output hides the end again', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.hold(LONG);
  f.children[0].say(QUESTION);
  await f.minutes(1);
  let before = '';
  for (let i = 0; i < 100 && !before.includes('step 1'); i++) before = await look(f, id); // its log is written in real time
  assert.match(before, /Output so far:\nstep 1\n\.+$/, 'asking alone shows only its whole lines');
  const long = f.run({ wait: id, seconds: 600 });
  await f.minutes(7);
  const said = textOf(await long);
  assert.match(said, QUIET);
  assert.ok(said.endsWith(`\n${QUESTION}`), said.slice(-300));
  assert.match(said, /run it again so that it asks nothing, with a flag such as -y or its input given\..*This is the only word of it until it ends, or works again and then falls silent for twice as long\./);
  f.children[0].say('y\nnow the next');
  const after = await look(f, id);
  assert.doesNotMatch(after, /now the next/, 'new output: the line it has not ended is hidden again');
});

test('a background command: its word and a wait on it end with the question, and new output hides it again', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.background();
  f.children[0].say(`packing\n${QUESTION}`);
  let said = '';
  for (let i = 0; i < 100 && !said.includes('packing'); i++) said = await look(f, id); // its log is written in real time
  assert.match(said, /Output so far:\npacking$/, 'not before it is silent');
  await f.minutes(7);
  await come(f.wakes);
  assert.ok(f.wakes[0].endsWith(`, the last of it:\npacking\n${QUESTION}`), f.wakes[0]);
  assert.ok((await look(f, id)).endsWith(`Output so far:\npacking\n${QUESTION}`));
  f.children[0].say('y');
  assert.match(await look(f, id), /Output so far:\npacking$/);
});

test('a call that is answered because its command fell silent has the question, which its log does not', LIMIT, async (t) => {
  const f = fixture(t);
  const { call } = await f.staying(LONG);
  f.children[0].say(QUESTION);
  await f.minutes(8);
  const said = textOf(await call);
  assert.match(said, QUIET);
  assert.ok(said.endsWith(`Output so far:\n${QUESTION}`), said.slice(-300));
});

test('and a stored secret in that line comes masked there, half of one not at all', LIMIT, async (t) => {
  const f = masked(fixture(t));
  const leaving = async (end: string) => {
    const { call } = await f.staying(LONG);
    f.children.at(-1)!.say(end);
    await f.minutes(8);
    const said = textOf(await call);
    f.children.at(-1)!.close(0); await flush();
    return said;
  };
  const whole = await leaving(`Use ${catalog}`);
  assert.ok(whole.endsWith('Output so far:\nUse secret://fixture') && !whole.includes(catalog), whole.slice(-300));
  const half = await leaving(`Use ${catalog.slice(0, 20)}`);
  assert.match(half, /shows no sign of work/);
  assert.ok(!half.includes(catalog.slice(0, 9)), half);
});

test('at the end of a silent command a stored secret and a key come masked, and half of one not at all', LIMIT, async (t) => {
  const f = masked(fixture(t));
  /** What the word of a background command says, and what a call that waits on one says. */
  const report = async (end: string) => {
    const from = f.wakes.length;
    await f.background();
    f.children.at(-1)!.say(end);
    await f.minutes(8);
    await come(f.wakes, from + 1);
    const word = f.wakes[from];
    f.children.at(-1)!.close(0);
    await come(f.wakes, from + 2);
    const id = await f.hold(LONG);
    f.children.at(-1)!.say(end);
    const wait = f.run({ wait: id, seconds: 600 });
    await f.minutes(8);
    const said = textOf(await wait);
    f.children.at(-1)!.close(0); await flush();
    return [word, said];
  };
  for (const said of await report(`Use ${catalog}`)) assert.ok(said.endsWith('\nUse secret://fixture'), said.slice(-200));
  for (const said of await report(`Use ${stripe}`)) assert.match(said, /\nUse ‹secret:stripe-[^›]+›$/);
  for (const half of [catalog.slice(0, 20), stripe.slice(0, 20)]) {
    for (const said of await report(`Use ${half}`)) {
      assert.ok(said.endsWith('\nUse \n… [its last 20 characters not shown: they may be part of a secret]'), said.slice(-200));
      assert.ok(!said.includes(half.slice(0, 9)));
    }
  }
});

test('silent or not: a call with a secret in its env stays withheld, and so does output the masker fails on', LIMIT, async (t) => {
  const f = masked(fixture(t));
  const env = { env: { FIXTURE: 'secret://fixture' } };
  const { call } = await f.staying({ ...env, ...LONG });
  f.children[0].say(QUESTION);
  await f.minutes(8);
  const said = textOf(await call);
  assert.match(said, /no sign of work[\s\S]*Output so far:\n\[command output withheld\]$/);
  assert.doesNotMatch(await look(f, /as (bg_\w+)/.exec(said)![1]), /Overwrite/, 'nor does a later look show it');
  await f.background(env);
  f.children[1].say(QUESTION);
  await f.minutes(8);
  await come(f.wakes);
  assert.match(f.wakes[0], /no sign of work[\s\S]*: no whole line yet\.$/);
  await f.background();
  f.children[2].say(QUESTION);
  Object.assign(f.services.secrets, { redact: () => { throw new Error('fixture redactor failed'); } });
  await f.minutes(8);
  await come(f.wakes, 2);
  assert.match(f.wakes.at(-1)!, /the last of it:\n\[command output withheld\]$/);
});

test('a silent command that its time limit ends shows its question too', LIMIT, async (t) => {
  const f = fixture(t);
  await f.background({ timeoutSeconds: 1200 });
  f.children[0].say(QUESTION);
  await f.minutes(8);
  await come(f.wakes);
  await f.minutes(12);
  await come(f.wakes, 2);
  assert.match(f.wakes[1], /after its time limit of 1200 s[\s\S]*exit timeout\nOverwrite the old archive\? \(y\/n\)/);
});
