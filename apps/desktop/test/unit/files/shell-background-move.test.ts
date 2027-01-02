// 2.1.189 (23.12.2026), 3.1.153 (2.1.2027): a command that takes long goes on by itself once its call is answered – no question, no
// second wait. It keeps its id and its output, neither the turn's end nor the stay cuts it off, its own time limit does, and its end
// comes back once. The line of a wait on it names it and shows no secret.
// Owns: these assertions only. Never: starts a real shell.

import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { fileTools, type ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import { backgroundRunning, waitLine } from '../../../src/runtime/tools/builtin/background.ts';
import { CALL_SECONDS } from '../../../src/runtime/waits/late.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { shellExec } from '../tools/late-shell.ts';

const LIMIT = { timeout: 20_000 };
const textOf = (out: ToolOutput) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
/** A log is written in its own time: at first there is none. */
const logOf = (file: string) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const logged = async (answer: string) => {
  const file = /Its log: (.+?) \(files/.exec(answer)![1];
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
  const run = (args: Record<string, unknown>, id = 'ag_ada', extra = {}) => shellExec(shell).run(args, ctx(id, extra));
  const pass = async (ms: number) => { t.mock.timers.tick(ms); await flush(); };
  /** A command answered while it runs: its id and that answer. */
  const late = async (command: string, args = {}) => {
    const first = run({ command, ...args }); await flush();
    children.at(-1)!.say('step 1 hunter2\nstep 2 half');
    await pass(CALL_SECONDS * 1000);
    const answer = textOf(await first);
    return { answer, id: /as (bg_\w+)/.exec(answer)![1] };
  };
  const woken = async (count: number) => { for (let i = 0; i < 200 && wakes.length < count; i++) await flush(); };
  return { run, children, turn, pass, late, wakes, woken, tool, ctx };
}

test('it runs on under its id past the end of the turn; its end wakes its agent with the result', LIMIT, async (t) => {
  const f = fixture(t);
  const { answer, id } = await f.late('npm test');
  assert.equal(backgroundRunning('ag_ada', 'task_1'), true, 'something brings the agent back');
  f.turn.abort(); await flush();
  await f.pass(600_000);
  assert.equal(f.children[0].signal?.aborted, false, 'neither the turn nor the stay ends it');
  f.children[0].say(' done\nall green\n');
  f.children[0].close(0); await flush();
  await f.woken(1);
  assert.equal(f.wakes.length, 1);
  assert.match(f.wakes[0], new RegExp(`"npm test" \\(${id}\\) ended – exit 0[\\s\\S]*all green`));
  assert.equal(await logged(answer), '$ npm test\nstep 1 [secret]\nstep 2 half done\nall green\n', 'its whole output once, masked, from its start');
  assert.equal(backgroundRunning('ag_ada', 'task_1'), false);
});

test('its time limit counts from its start; stop ends it by the same id and wakes nobody', LIMIT, async (t) => {
  const f = fixture(t);
  await f.late('npm test', { timeoutSeconds: 900 });
  await f.pass((900 - CALL_SECONDS - 1) * 1000);
  assert.equal(f.children[0].signal?.aborted, false);
  await f.pass(1000);
  assert.equal(f.children[0].signal?.aborted, true);
  await f.woken(1);
  assert.match(f.wakes[0], /time limit of 900 s/);
  const two = await f.late('npm run build');
  assert.equal(textOf(await f.run({ stop: two.id })), `Stopped ${two.id}.`);
  assert.equal(f.children[1].signal?.aborted, true);
  await flush();
  assert.equal(f.wakes.length, 1);
});

test('another agent can neither wait on it nor stop it; a wait of its own reads the end, and then nothing wakes', LIMIT, async (t) => {
  const f = fixture(t);
  const { id } = await f.late('npm test');
  for (const args of [{ wait: id }, { stop: id }]) {
    const other = await f.run(args, 'ag_other');
    assert.equal(other.isError, true);
    assert.doesNotMatch(textOf(other), /step|npm/);
  }
  assert.equal(f.children[0].signal?.aborted, false);
  const waits = f.run({ wait: id, seconds: 600 }); await flush();
  await f.pass(30_000);
  f.children[0].close(0); await flush();
  assert.match(textOf(await waits), new RegExp(`^${id} ended after ${CALL_SECONDS + 30} s\\.\\nexit 0`), 'counted from the start of the command');
  await flush();
  assert.equal(f.wakes.length, 0, 'the end was read there');
});

test('the step of a wait names the command, by its why when it has one', LIMIT, async (t) => {
  const f = fixture(t);
  const summary = (wait: string) => f.tool.describe!({ wait } as never, f.ctx('ag_ada', {}) as never).summary;
  const plain = await f.late('gh run view 20461234567 --log');
  assert.equal(summary(plain.id), 'Waiting for a run on GitHub');
  const said = await f.late('npm test', { why: 'Runs the tests of the login page' });
  assert.equal(summary(said.id), 'Waiting: Runs the tests of the login page');
  assert.equal(waitLine(said.id, 'ag_other'), `Wait for command ${said.id}`, 'another agent learns nothing of it');
  f.children.forEach((child) => child.close(0)); await flush();
});

test('the why of a list is the line of a wait on it', LIMIT, async (t) => {
  const f = fixture(t);
  const list = f.run({ commands: [{ command: 'npm run build' }, { command: 'npm test' }], why: 'Builds and tests the login page' }); await flush();
  await f.pass(CALL_SECONDS * 1000);
  const id = /as (bg_\w+)/.exec(textOf(await list))![1];
  assert.equal(f.tool.describe!({ wait: id } as never, f.ctx('ag_ada', {}) as never).summary, 'Waiting: Builds and tests the login page');
  f.children[0].close(0); await flush();
  f.children[1].close(0); await flush();
});

test('the line of a wait shows no secret of the command or its why, whole or cut in two', LIMIT, async (t) => {
  const f = fixture(t);
  const summary = (wait: string) => f.tool.describe!({ wait } as never, f.ctx('ag_ada', {}) as never).summary;
  for (const pad of [0, 14, 16, 18]) { // the last ones: the line's cut goes through the value
    const { id } = await f.late(`curl -H "x-api-key: ${'0'.repeat(pad)}hunter2" "https://shop.example/report?token=hidden"`);
    assert.doesNotMatch(summary(id), /hun|madeup/, summary(id));
  }
  assert.equal(summary((await f.late('npm test', { why: 'Signs in with hunter2' })).id), 'Waiting: Signs in with [secret]');
  f.children.forEach((child) => child.close(0)); await flush();
});

test('a list that goes on shows no half of a secret where it cuts a long command', LIMIT, async (t) => {
  const f = fixture(t);
  const long = `curl -H "x-api-key: ${'0'.repeat(93)}hunter2" "https://shop.example/report"`; // the list's cut goes through the value
  const list = f.run({ commands: [{ command: long }] }); await flush();
  await f.pass(CALL_SECONDS * 1000);
  const answer = textOf(await list);
  const id = /as (bg_\w+)/.exec(answer)![1];
  const line = f.tool.describe!({ wait: id } as never, f.ctx('ag_ada', {}) as never).summary;
  f.children[0].close(0); await flush();
  await f.woken(1);
  const log = await logged(answer);
  for (const [where, text] of Object.entries({ answer, line, log, wake: f.wakes.join('') })) assert.doesNotMatch(text, /hun/, `${where}: ${text}`);
});

test('one that ends in the moment it is answered keeps all its output, told once', LIMIT, async (t) => {
  const f = fixture(t);
  const first = f.run({ command: 'npm test' }); await flush();
  f.children[0].say('step 1 hunter2\n');
  t.mock.timers.tick(CALL_SECONDS * 1000);
  f.children[0].say('step 2\n');
  f.children[0].close(0);
  const answer = textOf(await first);
  const late = answer.startsWith('Still running');
  await f.woken(late ? 1 : 0);
  await flush();
  assert.match(late ? f.wakes.join('') : answer, /step 1 \[secret\]\nstep 2\n/);
  assert.equal(f.wakes.length, late ? 1 : 0, 'in the answer or by itself, never both');
});
