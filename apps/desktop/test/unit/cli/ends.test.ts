// 3.1.82 (24.12.2026): wf as a real process ends by itself with its code. process.exit() can hang for ever in Node 24
// (src/host/process-end.ts), and a shell or git would wait with it; here it says 99, so a way through it is seen.
// Owns: these assertions only. Never: starts the real runtime.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeRuntime, TOKEN } from './fake-runtime.ts';
import { LAUNCH_TOKEN, fixture } from '../http/fixture.ts';

const WF = fileURLToPath(new URL('../../../src/runtime/wf-cli/wf.ts', import.meta.url));
const LOUD = ['--import', `data:text/javascript,${encodeURIComponent('process.exit = () => process.reallyExit(99);')}`];

/** `stdin` stays open unless it is given: a shell that never closes it must not hold wf. */
async function wf(args: string[], stdin?: string, afterPipeClosed?: () => void) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith('AUTARK_')) delete env[name]; // an agent's shell may run this test
  const child = spawn(process.execPath, [...LOUD, WF, ...args], { env, windowsHide: true, timeout: 60_000 });
  let [out, err] = ['', ''];
  child.stdout.setEncoding('utf8').on('data', (text: string) => { out += text; });
  if (afterPipeClosed) child.stdout.once('data', () => {
    child.stdout.once('close', afterPipeClosed);
    child.stdout.destroy();
  });
  child.stderr.setEncoding('utf8').on('data', (text: string) => { err += text; });
  child.stdin.on('error', () => undefined);
  if (stdin !== undefined) child.stdin.end(stdin);
  const [code] = await once(child, 'close') as [number | null];
  return { code, out, err };
}

function folder(t: TestContext): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-ends-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

test('wf that needs no runtime, or finds none, ends by itself with its code', { timeout: 180_000 }, async (t) => {
  assert.deepEqual(await wf(['--version']), { code: 0, out: 'wf dev\n', err: '' });
  assert.equal((await wf(['no-such-command'])).code, 2);
  const none = await wf(['--data', folder(t), 'chats']);
  assert.equal(none.code, 5, none.err);
});

test('wf that asked a runtime ends by itself once the answer is out, with a stdin that was read and with one left open', { timeout: 180_000 }, async (t) => {
  const f = fixture();
  t.after(() => f.close());
  const { port } = await f.server.listen();
  const dir = folder(t);
  writeFileSync(path.join(dir, 'runtime.json'), JSON.stringify({ port, token: LAUNCH_TOKEN, pid: process.pid }));
  for (const [args, stdin] of [[['call', 'chats.list']], [['call', 'chats.list', '-'], '{}']] as const) {
    const asked = await wf(['--data', dir, ...args], stdin);
    assert.equal(asked.code, 0, asked.err);
    assert.deepEqual(JSON.parse(asked.out), { method: 'chats.list', scope: 'owner' });
  }
});

test('wf events | head -1: losing stdout ends a live subscription quietly without process.exit', { timeout: 90_000 }, async (t) => {
  const runtime = await fakeRuntime({
    'events.subscribe': (_params, fake) => {
      fake.push('task.upserted', { id: 'first' }, 'tasks');
      return { ok: true };
    },
  });
  t.after(() => runtime.stop());
  const dir = folder(t);
  writeFileSync(path.join(dir, 'runtime.json'), JSON.stringify({ port: runtime.port, token: TOKEN, pid: process.pid }));
  const result = await wf(['--data', dir, 'events', 'tasks', '--json'], undefined, () => {
    // The next write hits EPIPE. Neither the runtime nor stdin closes to help wf exit.
    runtime.push('task.upserted', { id: 'second' }, 'tasks');
  });
  assert.equal(result.code, 0, result.err);
  assert.equal(result.err, '');
  assert.deepEqual(JSON.parse(result.out).data, { id: 'first' });
});
