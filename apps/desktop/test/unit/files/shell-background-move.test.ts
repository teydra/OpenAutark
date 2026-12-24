// 2.1.189 (23.12.2026): a waited command that takes long moves to the background while it runs – shell.exec {wait: id,
// background: true} –, so its agent does other work or ends its turn instead of sitting in waits of up to an hour. It keeps
// its id and its output, neither the turn's end nor its old limit ends it, and its end comes back like any background one's.
// Owns: these assertions only. Never: starts a real shell.

import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { fileTools, type ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import { backgroundRunning, waitLine } from '../../../src/runtime/tools/builtin/background.ts';
import { SOFT_SECONDS } from '../../../src/runtime/tools/builtin/command-kinds.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';

const LIMIT = { timeout: 20_000 };
const textOf = (out: ToolOutput) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
/** A log is written in its own time: at first there is none. */
const logOf = (file: string) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const logged = async (moved: ToolOutput) => {
  const file = /output goes to (.+?) \(files/.exec(textOf(moved))![1];
  for (let i = 0; i < 2000 && !logOf(file).includes('[ended'); i++) await flush();
  return logOf(file).replace(/\n\[ended[\s\S]*/, '');
};
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };

function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const data = mkdtempSync(path.join(os.tmpdir(), 'bg-move-'));
  t.after(() => rmSync(data, { recursive: true, force: true, maxRetries: 5 }));
  const children: Array<{ say: (text: string) => void; close: (code: number) => void; signal?: AbortSignal }> = [];
  const shell: ShellSpawn = (_command, options) => {
    const stdout = new EventEmitter();
    const child = Object.assign(new EventEmitter(), { stdout, stderr: null, kill: () => true });
    options.signal?.addEventListener('abort', () => child.emit('close', null), { once: true });
    children.push({ say: (text) => stdout.emit('data', text), close: (code) => child.emit('close', code), signal: options.signal });
    return child as unknown as ReturnType<ShellSpawn>;
  };
  const tool = fileTools({ shell }).find((item) => item.name === 'shell.exec')!;
  const turn = new AbortController();
  const wakes: string[] = [];
  const ctx = (id: string, extra: object) => ({
    agent: { id, name: 'Ada' }, runId: 'run_1', taskId: 'task_1', mode: 'coding', signal: turn.signal, status() {},
    services: { paths: { workspace: process.cwd(), data }, secrets: { redact: (value: string) => value.replaceAll('hunter2', '[secret]'), unfinished: () => 0 }, wakes: { wake: (wake: { note: string }) => wakes.push(wake.note) } }, ...extra,
  }) as unknown as ToolContext;
  const run = (args: Record<string, unknown>, id = 'ag_ada', extra = {}) => tool.run(args as never, ctx(id, extra)) as Promise<ToolOutput>;
  const pass = async (ms: number) => { t.mock.timers.tick(ms); await flush(); };
  /** A command held at its soft wait: its id. */
  const hold = async (command: string, args = {}, extra = {}) => {
    const first = run({ command, ...args }, 'ag_ada', extra); await flush();
    children.at(-1)!.say('step 1 hunter2\nstep 2 half');
    await pass(SOFT_SECONDS.build * 1000);
    return /wait: "(run_\w+)"/.exec(textOf(await first))![1];
  };
  return { run, children, turn, pass, hold, wakes, tool, ctx };
}

test('it runs on under its id past the end of the turn and past its old limit; its end wakes its agent with the result', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.hold('npm test');
  const moved = await f.run({ wait: id, background: true });
  assert.notEqual(moved.isError, true);
  assert.match(textOf(moved), new RegExp(`^It runs on in the background as ${id}; its output goes to (.+?) \\(files\\.read follows it\\)\\. When it ends I am woken on task_1`));
  assert.equal(backgroundRunning('ag_ada', 'task_1'), true, 'something brings the agent back');
  f.turn.abort(); await flush();
  await f.pass(600_000); // its old limit
  assert.equal(f.children[0].signal?.aborted, false, 'neither ends it');
  f.children[0].say(' done\nall green\n');
  f.children[0].close(0); await flush();
  for (let i = 0; i < 200 && !f.wakes.length; i++) await flush();
  assert.equal(f.wakes.length, 1);
  assert.match(f.wakes[0], new RegExp(`"npm test" \\(${id}\\) ended – exit 0[\\s\\S]*all green`));
  assert.equal(await logged(moved), '$ npm test\nstep 1 [secret]\nstep 2 half done\nall green\n', 'its whole output once, masked, from its start');
  assert.equal(backgroundRunning('ag_ada', 'task_1'), false);
});

test('its new limit counts from the move; stop ends it by the same id and wakes nobody', LIMIT, async (t) => {
  const f = fixture(t);
  const one = await f.hold('npm test');
  await f.run({ wait: one, background: true, timeoutSeconds: 900 });
  await f.pass(899_000);
  assert.equal(f.children[0].signal?.aborted, false);
  await f.pass(1000);
  assert.equal(f.children[0].signal?.aborted, true);
  for (let i = 0; i < 200 && !f.wakes.length; i++) await flush();
  assert.match(f.wakes[0], /time limit of 900 s/);
  const two = await f.hold('npm run build');
  await f.run({ wait: two, background: true });
  assert.equal(textOf(await f.run({ stop: two })), `Stopped ${two}.`);
  assert.equal(f.children[1].signal?.aborted, true);
  for (let i = 0; i < 20; i++) await flush();
  assert.equal(f.wakes.length, 1);
});

test('one that ended meanwhile gives its result; another agent or another PC takes none over; a wait goes on after the move', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.hold('npm test');
  assert.equal((await f.run({ wait: id, background: true }, 'ag_other')).isError, true, 'not another agent\'s');
  assert.equal((await f.run({ wait: id, background: true }, 'ag_ada', { fromPc: 'Notebook' })).isError, true);
  await f.run({ wait: id, background: true });
  const waits = f.run({ wait: id, seconds: 600 }); await flush();
  await f.pass(30_000);
  f.children[0].close(0); await flush();
  assert.match(textOf(await waits), new RegExp(`^${id} ended after 330 s\\.\\nexit 0`), 'counted from the start of the command');
  for (let i = 0; i < 20; i++) await flush();
  assert.equal(f.wakes.length, 0, 'the end was read there');
  const quick = await f.hold('npm run build');
  f.children[1].close(1); await flush();
  assert.match(textOf(await f.run({ wait: quick, background: true })), /ended after 300 s\.\nexit 1/);
});

test('the step of a wait names the command, by its why when it has one, before and after the move', LIMIT, async (t) => {
  const f = fixture(t);
  const summary = (wait: string) => f.tool.describe!({ wait } as never, f.ctx('ag_ada', {}) as never).summary;
  const plain = await f.hold('gh run view 20461234567 --log');
  assert.equal(summary(plain), 'Waiting for a run on GitHub');
  const said = await f.hold('npm test', { why: 'Runs the tests of the login page' });
  assert.equal(summary(said), 'Waiting: Runs the tests of the login page');
  await f.run({ wait: said, background: true });
  assert.equal(summary(said), 'Waiting: Runs the tests of the login page');
  assert.equal(waitLine(said, 'ag_other'), `Wait for command ${said}`, 'another agent learns nothing of it');
  f.children.forEach((child) => child.close(0)); await flush();
});

test('the why of a list is the line of a wait on a command of it', LIMIT, async (t) => {
  const f = fixture(t);
  const list = f.run({ commands: [{ command: 'npm run build' }, { command: 'npm test' }], why: 'Builds and tests the login page' }); await flush();
  await f.pass(SOFT_SECONDS.build * 1000);
  const id = /wait: "(run_\w+)"/.exec(textOf(await list))![1];
  assert.equal(f.tool.describe!({ wait: id } as never, f.ctx('ag_ada', {}) as never).summary, 'Waiting: Builds and tests the login page');
  f.children[0].close(0); await flush();
});

test('the line of a wait shows no secret of the command or its why, whole or cut in two, before and after the move', LIMIT, async (t) => {
  const f = fixture(t);
  const summary = (wait: string) => f.tool.describe!({ wait } as never, f.ctx('ag_ada', {}) as never).summary;
  for (const pad of [0, 14, 16, 18]) { // the last ones: the line's cut goes through the value
    const id = await f.hold(`curl -H "x-api-key: ${'0'.repeat(pad)}hunter2" "https://shop.example/report?token=madeup-7341"`);
    assert.doesNotMatch(summary(id), /hun|madeup/, summary(id));
    await f.run({ wait: id, background: true });
    assert.doesNotMatch(summary(id), /hun|madeup/, summary(id));
  }
  assert.equal(summary(await f.hold('npm test', { why: 'Signs in with hunter2' })), 'Waiting: Signs in with [secret]');
  f.children.forEach((child) => child.close(0)); await flush();
});

test('a held command belongs to the one of its agent that started it: nobody else moves it or reads its end', LIMIT, async (t) => {
  const f = fixture(t);
  const [one, two] = ['sp_1', 'sp_2'].map((splitId) => ({ split: { splitId } }));
  const id = await f.hold('npm test', {}, one);
  for (const [who, extra] of [['its origin', {}], ['another part', two]] as const) {
    const moved = await f.run({ wait: id, background: true }, 'ag_ada', extra);
    assert.equal(moved.isError, true, `${who} takes it over: ${textOf(moved)}`);
    assert.match(textOf(moved), /is a command of (?:a|another) part of me, not mine here/);
    assert.equal((await f.run({ wait: id, seconds: 1 }, 'ag_ada', extra)).isError, true, who);
  }
  f.children[0].close(0); await flush();
  assert.equal((await f.run({ wait: id }, 'ag_ada', two)).isError, true, 'its end neither');
  assert.match(textOf(await f.run({ wait: id }, 'ag_ada', one)), new RegExp(`^${id} ended after \\d+ s\\.\\nexit 0`), 'it is still there for the part that started it');
  const mine = await f.hold('npm run build');
  assert.match(textOf(await f.run({ wait: mine, background: true }, 'ag_ada', one)), /is a command of my main turn, not mine here/);
  assert.match(textOf(await f.run({ wait: mine, background: true })), /^It runs on in the background/);
  f.children[1].close(0); await flush();
});

test('a wait and a move of one command side by side: its end comes once; a wait that runs out says where it went', LIMIT, async (t) => {
  const f = fixture(t);
  const one = await f.hold('npm test');
  const waits = f.run({ wait: one, seconds: 900 }); await flush();
  await f.run({ wait: one, background: true });
  f.children[0].close(0); await flush();
  assert.match(textOf(await waits), new RegExp(`^${one} ended after 300 s\\.\\nexit 0`));
  for (let i = 0; i < 20; i++) await flush();
  assert.equal(f.wakes.length, 0, 'read in the wait');
  const two = await f.hold('npm run build');
  const short = f.run({ wait: two, seconds: 5 }); await flush();
  await f.run({ wait: two, background: true });
  await f.pass(5000);
  assert.match(textOf(await short), new RegExp(`^${two} has not ended; it went to the background while I waited`));
  f.children[1].close(0);
  for (let i = 0; i < 200 && !f.wakes.length; i++) await flush();
  assert.equal(f.wakes.length, 1, 'nobody waits any more: it wakes');
});

test('a second move says that its time limit is not taken; the step of a move is a move', LIMIT, async (t) => {
  const f = fixture(t);
  const step = (args: object) => f.tool.describe!(args as never, f.ctx('ag_ada', {}) as never).summary;
  const id = await f.hold('npm test');
  assert.equal(step({ wait: id, background: true }), 'Moved to the background: tests');
  assert.equal(step({ wait: 'run_gone', background: true }), 'Moved to the background: a command');
  await f.run({ wait: id, background: true, timeoutSeconds: 900 });
  const again = async (args: object) => { const out = f.run({ wait: id, background: true, ...args }); await flush(); await f.pass(1000); return textOf(await out); };
  assert.match(await again({ timeoutSeconds: 7200 }), /^It was in the background already: the time limit it has stays, this timeoutSeconds is not taken\.\n[\s\S]*still runs after 301 s/);
  assert.match(await again({}), new RegExp(`^${id} still runs after 302 s`));
  await f.pass(898_000);
  assert.equal(f.children[0].signal?.aborted, true, 'its limit is the one of the move');
  const why = await f.hold('npm run build', { why: 'Builds the login page' });
  assert.equal(step({ wait: why, background: true }), 'Moved to the background: Builds the login page');
  f.children[1].close(0); await flush();
});

test('one that ends in the moment it moves keeps its output from before in the log', LIMIT, async (t) => {
  const f = fixture(t);
  const id = await f.hold('npm test');
  f.children[0].say(' done\n');
  f.children[0].close(0);
  assert.equal(await logged(await f.run({ wait: id, background: true })), '$ npm test\nstep 1 [secret]\nstep 2 half done\n');
});
