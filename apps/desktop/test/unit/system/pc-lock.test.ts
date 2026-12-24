// The lock for steps that companies on one PC share (runtime/system/pc-lock.ts): one at a time, also against another program
// and after one that was killed; and never a reason not to run.
// Owns: these assertions. Never: a real logins folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { aloneOnPc } from '../../../src/runtime/system/pc-lock.ts';

type Test = { after(fn: () => void | Promise<void>): void };
/** Ends the other programs of a lock file's folder: Windows removes no folder with a file somebody has open. */
const holders = new Map<string, Array<() => Promise<void>>>();

function lockFile(t: Test): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pc-lock-'));
  const file = path.join(dir, 'step.lock');
  t.after(async () => {
    for (const kill of holders.get(file) ?? []) await kill();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  return file;
}

/** Another program that holds the lock until it is killed. */
async function holder(file: string) {
  const code = `const db = new (require('node:sqlite').DatabaseSync)(${JSON.stringify(file)}); db.exec('BEGIN EXCLUSIVE'); console.log('held'); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['--no-warnings', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = new Promise<void>((done) => { child.once('exit', () => done()); });
  const kill = () => { child.kill('SIGKILL'); return ended; };
  holders.set(file, [...holders.get(file) ?? [], kill]);
  await new Promise((held, failed) => { child.stdout.once('data', held); child.once('exit', () => failed(new Error('it did not take the lock'))); });
  return { kill };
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

test('steps on a file whose folder is not there yet run one after another too', async (t) => {
  const file = path.join(path.dirname(lockFile(t)), 'logins', 'first', 'step.lock');
  let running = 0;
  const step = async () => { running++; assert.equal(running, 1); await sleep(40); running--; return existsSync(file); };
  assert.deepEqual(await Promise.all([aloneOnPc(file, step), aloneOnPc(file, step), aloneOnPc(file, step)]), [true, true, true]);
});

test('a step waits for another program that holds the lock, and goes on when that one is killed', async (t) => {
  const file = lockFile(t);
  const other = await holder(file);
  let ran = false;
  const step = aloneOnPc(file, async () => { ran = true; }, { waitMs: 60_000 });
  await sleep(300);
  assert.equal(ran, false);
  await other.kill();
  await step;
  assert.equal(ran, true);
});

test('without the lock the step runs all the same, and the caller hears of it: held for too long, no folder possible there, no file named', async (t) => {
  const file = lockFile(t);
  await holder(file);
  let missed = 0;
  const heard = () => { missed++; };
  assert.equal(await aloneOnPc(file, async () => 'ran', { waitMs: 100, missed: heard }), 'ran');
  assert.equal(await aloneOnPc(path.join(file, 'nowhere', 'step.lock'), async () => 'ran', { missed: heard }), 'ran');
  assert.equal(missed, 2);
  assert.equal(await aloneOnPc(undefined, async () => 'ran', { missed: heard }), 'ran');
  assert.equal(await aloneOnPc(`${file}.free`, async () => 'ran', { missed: heard }), 'ran');
  assert.equal(missed, 2, 'nobody to wait for, or the lock was had');
});
