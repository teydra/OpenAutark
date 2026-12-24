// The lock for steps that companies on one PC share (runtime/system/pc-lock.ts): one at a time, also against another program
// and after one that was killed; and never a reason not to run.
// Owns: these assertions. Never: a real logins folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { aloneOnPc } from '../../../src/runtime/system/pc-lock.ts';

function lockFile(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pc-lock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return path.join(dir, 'step.lock');
}

/** Another program that holds the lock until it is killed. */
async function holder(t: { after(fn: () => void): void }, file: string) {
  const code = `const db = new (require('node:sqlite').DatabaseSync)(${JSON.stringify(file)}); db.exec('BEGIN EXCLUSIVE'); console.log('held'); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['--no-warnings', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => { child.kill('SIGKILL'); });
  await new Promise((held, failed) => { child.stdout.once('data', held); child.once('exit', () => failed(new Error('it did not take the lock'))); });
  return { kill: () => child.kill('SIGKILL') };
}

test('steps on one file run one after another, also after one that failed; those on another file do not wait', async (t) => {
  const [file, other] = [lockFile(t), lockFile(t)];
  let running = 0;
  const step = async () => { running++; assert.equal(running, 1); await sleep(40); running--; return 'done'; };
  const failing = aloneOnPc(file, async () => { await step(); throw new Error('it failed'); });
  const rest = [aloneOnPc(file, step), aloneOnPc(file, step)];
  assert.equal(await aloneOnPc(other, async () => running), 1, 'the other file is free while the first step runs');
  await assert.rejects(failing, /it failed/);
  assert.deepEqual(await Promise.all(rest), ['done', 'done']);
});

test('a step waits for another program that holds the lock, and goes on when that one is killed', async (t) => {
  const file = lockFile(t);
  const other = await holder(t, file);
  let ran = false;
  const step = aloneOnPc(file, async () => { ran = true; }, 60_000);
  await sleep(300);
  assert.equal(ran, false);
  other.kill();
  await step;
  assert.equal(ran, true);
});

test('without the lock the step runs all the same: held for too long, no such folder, no file named', async (t) => {
  const file = lockFile(t);
  await holder(t, file);
  assert.equal(await aloneOnPc(file, async () => 'ran', 100), 'ran');
  assert.equal(await aloneOnPc(path.join(file, 'nowhere', 'step.lock'), async () => 'ran'), 'ran');
  assert.equal(await aloneOnPc(undefined, async () => 'ran'), 'ran');
});
