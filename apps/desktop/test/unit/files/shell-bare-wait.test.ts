// A command that only waits starts no process (tools/builtin/bare-wait.ts); for its agent it is a command like any other:
// same answer and log, exit 0 at its time, the same wake, stop by id. Owns: these assertions only. Never: starts a real shell.

import { EventEmitter } from 'node:events';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import { bareWaitMs } from '../../../src/runtime/tools/builtin/bare-wait.ts';
import { backgroundRunning } from '../../../src/runtime/tools/builtin/background.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { WakeRequest } from '../../../src/runtime/contracts/wakes.ts';

const windows = process.platform === 'win32';
const LONG = windows ? 'Start-Sleep -Seconds 2238' : 'sleep 2238';

async function setup(t: TestContext) {
  const data = await mkdtemp(path.join(os.tmpdir(), 'bare-wait-'));
  // A log may still be open (Windows), and rm waits for it with a timer: a mocked one would never come.
  t.after(() => { t.mock.timers.reset(); return rm(data, { recursive: true, force: true, maxRetries: 5 }); });
  const spawned: string[] = [];
  const children: EventEmitter[] = [];
  const shell = (command: string) => {
    spawned.push(command);
    const child = new EventEmitter();
    children.push(child);
    return Object.assign(child, { stdout: new PassThrough(), stderr: null, kill: () => true });
  };
  const tool = fileTools({ shell }).find((item) => item.name === 'shell.exec')!;
  const wakes: WakeRequest[] = [];
  const context = (turn = new AbortController()) => ({
    agent: { id: 'ag_anton' }, runId: 'run_1', taskId: 'task_wait', mode: 'manager',
    services: { paths: { workspace: process.cwd(), data }, secrets: { redact: (text: string) => text }, wakes: { wake: (request: WakeRequest) => wakes.push(request) } },
    signal: turn.signal, status: () => {},
  }) as unknown as ToolContext;
  return { tool, wakes, context, spawned, children };
}

const said = (out: ToolOutput) => (out.content[0] as { text: string }).text;
const idIn = (out: ToolOutput) => /\b((?:bg|run)_[0-9a-f]{8})\b/.exec(said(out))![1];
const logIn = (out: ToolOutput) => /its output goes to (.+?\.log) \(/.exec(said(out))![1];
/** Lets promises and file writes through; the timers may be mocked. */
const until = async (true_: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 20_000; i++) { if (await true_()) return; await new Promise((resolve) => setImmediate(resolve)); }
  assert.fail('did not happen');
};
const settle = async () => { for (let i = 0; i < 50; i++) await new Promise((resolve) => setImmediate(resolve)); };

test('bare wait: which commands are one', () => {
  for (const [command, ms] of [['Start-Sleep 300', 300_000], ['Start-Sleep -Seconds 2238', 2_238_000], ['start-sleep -s 5', 5000], ['sleep 300', 300_000],
    ['Start-Sleep -Milliseconds 250', 250], ['Start-Sleep -m 250', 250], ['  Start-Sleep  5 \r\n', 5000]] as const) assert.equal(bareWaitMs(command, 'win32'), ms, command);
  for (const command of ['Start-Sleep -Seconds 2321; Get-Date -Format o', 'Start-Sleep 5; git push', 'sleep 5m', 'sleep 5d', 'Start-Sleep 5kb', 'Start-Sleep 1.5', 'Start-Sleep $s',
    'Start-Sleep', 'Start-Sleep 5 # the build', 'Start-Sleep\n5', 'sleep 5 | Out-Null', 'Start-Sleep -Duration 5', 'Start-Sleep -ms 5', 'Start-Sleep 100000']) assert.equal(bareWaitMs(command, 'win32'), undefined, command);
  for (const [command, ms] of [['sleep 300', 300_000], ['sleep 0.5', 500], ['sleep 5m', 300_000], ['sleep 2h', 7_200_000]] as const) assert.equal(bareWaitMs(command, 'linux'), ms, command);
  assert.equal(bareWaitMs('sleep 300', 'darwin'), 300_000);
  for (const command of ['sleep 5m', 'Start-Sleep 5']) assert.equal(bareWaitMs(command, 'darwin'), undefined, command);
  for (const command of ['Start-Sleep 5', 'sleep 5; echo ok', 'sleep 5 && ./deploy.sh', 'sleep 5 &', 'sleep 1m 30s', 'sleep $N', 'sleep 2d']) assert.equal(bareWaitMs(command, 'linux'), undefined, command);
});

test('bare wait in the background: no process, the usual answer and log, exit 0 at its time with the usual wake', async (t) => {
  const { tool, wakes, context, spawned } = await setup(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const turn = new AbortController();
  const result = await tool.run({ command: LONG, background: true }, context(turn));
  assert.deepEqual(spawned, [], 'no process');
  assert.match(said(result), /^Started in the background as bg_\w+; its output goes to .*When it ends I am woken on task_wait/);
  turn.abort(); // the turn ends: the wait goes on
  t.mock.timers.tick(2_237_999);
  await settle();
  assert.equal(wakes.length, 0);
  assert.equal(backgroundRunning('ag_anton', 'task_wait'), true);
  t.mock.timers.tick(1);
  await until(() => wakes.length === 1);
  assert.deepEqual([wakes[0].agentId, wakes[0].taskId, wakes[0].reason], ['ag_anton', 'task_wait', 'schedule']);
  assert.match(wakes[0].note!, new RegExp(`^My background command "${LONG}" \\(bg_\\w+\\) ended – exit 0\\n`));
  assert.equal(backgroundRunning('ag_anton', 'task_wait'), false);
  await until(async () => (await readFile(logIn(result), 'utf8').catch(() => '')) === `$ ${LONG}\n\n[ended: exit 0]\n`);
});

test('bare wait: stop by its id ends it at once and wakes nobody', async (t) => {
  const { tool, wakes, context, spawned } = await setup(t);
  const result = await tool.run({ command: LONG, background: true }, context()); // a real timer: were it left running, the run would hang
  assert.match(said(await tool.run({ stop: idIn(result) }, context())), /^Stopped bg_/);
  await until(() => !backgroundRunning('ag_anton', 'task_wait'));
  await until(async () => (await readFile(logIn(result), 'utf8').catch(() => '')).endsWith('[ended: I stopped it]\n'));
  assert.equal(wakes.length, 0);
  assert.deepEqual(spawned, []);
});

test('bare wait: a time limit shorter than the wait ends it like any command', async (t) => {
  const { tool, wakes, context, spawned } = await setup(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await tool.run({ command: LONG, background: true, timeoutSeconds: 60 }, context());
  t.mock.timers.tick(60_000);
  await until(() => wakes.length === 1);
  assert.match(wakes[0].note!, /ended – The app stopped the command after its time limit of 60 s.*\nexit timeout/s);
  assert.deepEqual(spawned, []);
});

test('bare wait: waited on, then moved to the background – still no process, and its end comes back', async (t) => {
  const { tool, wakes, context, spawned } = await setup(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const waited = tool.run({ command: LONG }, context());
  await settle();
  t.mock.timers.tick(120_000);
  const question = await waited;
  assert.match(said(question), /^Timeout reached: the command still runs/);
  await tool.run({ wait: idIn(question), background: true }, context());
  t.mock.timers.tick(2_118_000);
  await until(() => wakes.length === 1);
  assert.match(wakes[0].note!, /ended – exit 0/);
  assert.deepEqual(spawned, []);
});

test('bare wait: more than a wait, or one with env, still starts a process', async (t) => {
  const { tool, wakes, context, spawned, children } = await setup(t);
  const more = windows ? 'Start-Sleep -Seconds 2321; Get-Date -Format o' : 'sleep 2321; date';
  await tool.run({ command: more, background: true }, context());
  await tool.run({ command: LONG, background: true, env: { A: 'b' } }, context());
  await until(() => spawned.length === 2);
  assert.deepEqual(spawned, [more, LONG]);
  for (const child of children) child.emit('close', 0);
  await until(() => wakes.length === 2);
});
