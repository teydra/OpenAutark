import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { execFile, execFileSync, spawn, spawnDesktopApp, spawnSync } from '../../../src/host/child-process.ts';
import { runInside } from '../../../src/host/inside-process.ts';
import { defaultShell } from '../../../src/runtime/tools/builtin/files.ts';

// The real shell comes with the iPhone app; here a thread that knows a few lines stands in for it.
const SHELL = `
import { parentPort, workerData } from 'node:worker_threads';
let lines = 0;
parentPort.on('message', ({ line, cwd, env }) => {
  lines += 1;
  if (line === 'count') { setTimeout(() => { parentPort.postMessage({ stdout: String(lines), stderr: '', code: 0 }); }, 300); return; }
  if (line === 'half') { parentPort.postMessage({ stdout: '', stderr: '', code: 124, busy: true }); return; }
  if (line === 'loop') for (;;);
  if (line === 'eat') { const all = []; for (;;) all.push(new Array(1e5).fill(Math.random())); }
  if (line === 'break') throw new Error('broken');
  if (line === 'leave') process.exit(0);
  parentPort.postMessage({ stdout: 'Grüße ' + line, stderr: JSON.stringify({ cwd, env, own: Object.keys(process.env), mounts: workerData.mounts }), code: 3 });
});`;
let dir = '';
before(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'inside-'));
  writeFileSync(path.join(dir, 'shell.mjs'), SHELL);
  runInside({ worker: path.join(dir, 'shell.mjs'), mounts: [{ at: '/work', dir }], memoryMb: 32 });
});
after(() => { runInside(undefined); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

const line = (text: string) => {
  const child = spawn(text, { shell: true, cwd: dir, env: { A: 'b', NONE: undefined } });
  const got = { out: '', err: '', events: [] as string[] };
  child.stdout.on('data', (chunk) => { got.out += String(chunk); });
  child.stderr.on('data', (chunk) => { got.err += String(chunk); });
  child.on('exit', () => got.events.push('exit'));
  const closed = new Promise<[number | null, string | null]>((resolve) => { child.on('close', (code, signal) => { got.events.push('close'); resolve([code, signal]); }); });
  return { child, got, closed };
};

test('a shell line runs in a thread and looks like a child process', async () => {
  const { child, got, closed } = line('hello');
  assert.equal(child.pid, undefined);
  assert.deepEqual(await closed, [3, null]);
  assert.equal(got.out, 'Grüße hello');
  assert.deepEqual(JSON.parse(got.err), { cwd: dir, env: { A: 'b' }, own: [], mounts: [{ at: '/work', dir }] }, 'its own env only, nothing of the runtime');
  assert.deepEqual(got.events, ['exit', 'close']);
  assert.equal(child.exitCode, 3);
  assert.equal(child.kill(), false, 'it has ended');
});

test('the thread of a line that ended well takes the next one, that of a stopped line does not', async () => {
  await line('hello').closed;
  const holding = () => process.getActiveResourcesInfo().filter((one) => one === 'MessagePort').length; // threads this process listens to and stays for
  const none = holding();
  const first = line('count');
  await first.closed;
  assert.equal(holding(), none);
  const next = line('count');
  first.child.unref(); // long ended: it must not touch the thread, which has another line now
  assert.equal(holding(), none + 1);
  assert.deepEqual(await next.closed, [0, null]);
  assert.equal(Number(next.got.out), Number(first.got.out) + 1, 'the same thread');
  const both = [line('count'), line('count')];
  await Promise.all(both.map((one) => one.closed));
  assert.deepEqual(both.map((one) => one.got.out), [String(Number(next.got.out) + 1), '1'], 'two at once are two threads');
  const loop = line('loop');
  setTimeout(() => { loop.child.kill(); }, 100);
  await loop.closed;
  const after = line('count');
  await after.closed;
  assert.equal(after.got.out, '1');
  assert.deepEqual(await line('half').closed, [124, null]);
  const fresh = line('count');
  await fresh.closed;
  assert.equal(fresh.got.out, '1', 'nor that of a line which left something at work');
});

test('a thread carries nothing of its lines on', async () => {
  const warned: string[] = [];
  const hear = (warning: Error) => { warned.push(warning.name); };
  process.on('warning', hear);
  try { for (let i = 0; i < 12; i += 1) await line('hello').closed; } finally { process.off('warning', hear); }
  assert.ok(!warned.includes('MaxListenersExceededWarning'), 'listeners of ended lines');
});

test('output nobody reads does not keep the end away', async () => {
  const child = spawn('hello', { shell: true, stdio: ['ignore', 'pipe', 'ignore'] });
  assert.equal(child.stderr, null);
  assert.equal(await new Promise((resolve) => { child.on('close', resolve); }), 3);
});

test('an endless line leaves the runtime free and ends when it is stopped', async () => {
  const { child, closed } = line('loop');
  const from = Date.now();
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  assert.ok(Date.now() - from < 3000, 'the timer came while the line was busy');
  assert.equal(child.kill('SIGKILL'), true);
  assert.deepEqual(await closed, [null, 'SIGKILL']);
});

test('the shell tool stops its line the same way', { skip: process.platform === 'win32' && 'on Windows the tool starts PowerShell itself' }, async () => {
  const stop = new AbortController();
  const child = defaultShell('loop', { cwd: dir, env: {}, signal: stop.signal });
  const closed = new Promise((resolve) => { child.on('close', resolve); });
  setTimeout(() => { stop.abort(); }, 100);
  assert.equal(await closed, null);
});

test('a line that fails in the shell itself ends with a reason, and the next one runs', async () => {
  const hungry = line('eat');
  assert.deepEqual(await hungry.closed, [137, null]);
  assert.match(hungry.got.err, /more memory/);
  const broken = line('break');
  assert.deepEqual(await broken.closed, [1, null]);
  assert.match(broken.got.err, /broken/);
  assert.deepEqual(await line('leave').closed, [1, null]);
  assert.deepEqual(await line('hello').closed, [3, null]);
});

test('a kept thread that ended by itself gets no line', async () => {
  const file = path.join(dir, 'ends.mjs');
  writeFileSync(file, 'process.exit(0);');
  runInside({ worker: file, mounts: [] });
  try {
    for (let i = 0; i < 2; i += 1) {
      assert.deepEqual(await line('hello').closed, [1, null]);
      await new Promise((resolve) => { setTimeout(resolve, 500); }); // the kept one is loaded and has ended
    }
  } finally { runInside({ worker: path.join(dir, 'shell.mjs'), mounts: [{ at: '/work', dir }], memoryMb: 32 }); }
});

test('a program without a shell is a missing program in every form', async () => {
  for (const start of [() => spawn('claude', ['--version']), () => spawnDesktopApp('chrome', [], {})]) {
    const child = start();
    const error = await new Promise<NodeJS.ErrnoException>((resolve) => { child.on('error', resolve); });
    assert.equal(error.code, 'ENOENT');
  }
  assert.equal((await new Promise<{ code?: unknown } | null>((resolve) => { execFile('git', ['--version'], (error) => { resolve(error); }); }))?.code, 'ENOENT');
  assert.equal((spawnSync('git', ['--version']).error as NodeJS.ErrnoException).code, 'ENOENT');
  assert.throws(() => execFileSync('git', ['--version']), { code: 'ENOENT' });
});
