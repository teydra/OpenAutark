// The hidden Claude Code ends with the app, however the app ends (runtime/voice/claude/guard.ts).
// Owns: these assertions. Never: starts the real program or opens a microphone.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { UsageRow } from '../../../src/runtime/system/pc-usage.ts';
import { endsWithUs, insideTerminal } from '../../../src/runtime/voice/claude/guard.ts';

const runs = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

test('the app is killed hard while it listens: the program in the hidden terminal ends too', { timeout: 120_000 }, async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'claude-guard-test-'));
  const home = path.join(root, 'home');
  await mkdir(home);
  // it stays when its input ends, as the real one does on Windows
  await writeFile(path.join(home, 'scenario.json'), JSON.stringify({ staysOpen: true, rounds: [{ shows: [[10, 'hello']] }] }));
  const app = spawn(process.execPath, [fileURLToPath(new URL('./claude-guard-app.mjs', import.meta.url)), root], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  let program = 0;
  t.after(async () => {
    app.kill('SIGKILL');
    if (program && runs(program)) process.kill(program, 'SIGKILL');
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  await new Promise<void>((resolve, reject) => {
    app.stdout.once('data', () => resolve());
    app.once('exit', (code) => reject(new Error(`the app ended by itself: ${code}`)));
  });
  program = (JSON.parse((await readFile(path.join(home, 'starts.txt'), 'utf8')).trim()) as { pid: number }).pid;
  assert.equal(runs(program), true);
  app.kill('SIGKILL');
  for (const end = Date.now() + 10_000; runs(program) && Date.now() < end;) await pause(50);
  assert.equal(runs(program), false, 'it still listens');
});

test('only what this terminal started is ended', async () => {
  const row = (pid: number, parent: number, created: number): UsageRow => ({ pid, parent, created, name: 'x.exe', bytes: 1 });
  const list = [row(10, 1, 500), row(11, 10, 501), row(12, 10, 400), row(13, 11, 502), row(14, 1, 503)]; // 12 is older: the pid 10 was another's then
  assert.deepEqual(await insideTerminal(10, async () => list), [11]);
  assert.deepEqual(await insideTerminal(10, async () => undefined), []);
});

test('the waiting command of each system', () => {
  assert.deepEqual(endsWithUs([11, 12], 'win32', { SystemRoot: 'D:\\Windows' }), {
    command: 'D:\\Windows\\System32\\cmd.exe',
    args: ['/d', '/c', 'D:\\Windows\\System32\\cmd.exe', '/d', '/s', '/c', 'echo.& set /p end=& taskkill /F /T /PID 11 /PID 12 >nul 2>nul'],
  });
  assert.deepEqual(endsWithUs([11], 'linux', {}), { command: '/bin/sh', args: ['-c', 'echo; read -r end; kill -KILL 11'] });
});
