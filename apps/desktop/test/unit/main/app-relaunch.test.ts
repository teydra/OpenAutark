// Starting Autark again (main/app-relaunch.ts). Linux must not go through Electron's app.relaunch: its helper passes
// "no new privileges" on, the new AppImage cannot mount, and Try again closed Autark for good (0.3.37, Mint 22.2).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { appStart } from '../../../src/host/linux-screen.ts';
import { startAfterQuit } from '../../../src/main/app-relaunch.ts';

type Spawn = NonNullable<Parameters<typeof startAfterQuit>[2]>;
const next = { pid: 4242, execPath: '/home/ann/Apps/Autark.AppImage', args: ['--password-store=gnome-libsecret'], appImage: '/home/ann/Apps/Autark.AppImage' };

function recorder(pid: number | undefined = 99) {
  const spawned: Array<{ file: string; args: string[]; options: Record<string, unknown> }> = [];
  const relaunched: Array<{ execPath: string; args: string[] }> = [];
  const fake = ((file: string, args: string[], options: Record<string, unknown>) => {
    spawned.push({ file, args, options });
    return { pid, on: () => undefined, unref: () => undefined };
  }) as unknown as Spawn;
  return { spawned, relaunched, relaunch: (o: { execPath: string; args: string[] }) => { relaunched.push(o); }, fake };
}

test('Linux starts the successor through its own detached sh, never through Electron\'s relauncher', () => {
  const r = recorder();
  startAfterQuit({ ...next, platform: 'linux' }, r.relaunch, r.fake, () => false);
  assert.deepEqual(r.relaunched, []);
  const [{ file, args, options }] = r.spawned as [typeof r.spawned[number]];
  assert.equal(file, '/bin/sh');
  assert.deepEqual(args.slice(2, 5), ['autark-relaunch', '4242', '/bin/sh'], 'by way of the text that finds it a screen (host/linux-screen.ts)');
  assert.deepEqual(args.slice(-3), ['sh', next.execPath, '--password-store=gnome-libsecret'], 'the AppImage itself, each argument once');
  assert.equal(options.detached, true);
  assert.equal(options.cwd, '/home/ann/Apps', 'outside the mount that ends with this process');
});

test('Windows and Mac keep Electron\'s relaunch; a helper that does not start is an error, not a quit into nothing', () => {
  for (const platform of ['win32', 'darwin'] as const) {
    const r = recorder();
    startAfterQuit({ ...next, platform }, r.relaunch, r.fake, () => assert.fail('Linux only'));
    assert.deepEqual(r.relaunched, [{ execPath: next.execPath, args: next.args }]);
    assert.deepEqual(r.spawned, []);
  }
  const broken = recorder(0);
  const noPid = (() => ({ pid: undefined, on: () => undefined, unref: () => undefined })) as unknown as Spawn;
  assert.throws(() => startAfterQuit({ ...next, platform: 'linux' }, broken.relaunch, noPid, () => false), /did not start/);
});

test('in an app that is a systemd service the successor is one of its own, never as Node; when that fails, the plain start', () => {
  for (const works of [true, false]) {
    const r = recorder();
    const served: unknown[][] = [];
    startAfterQuit({ ...next, platform: 'linux' }, r.relaunch, r.fake, (exe, args, set) => { served.push([exe, args.slice(2), set]); return works; });
    assert.deepEqual(served, [['/bin/sh', ['autark-relaunch', '4242', ...appStart(next.execPath, next.args, 'linux').flat()], undefined]]);
    assert.equal(r.spawned.length, works ? 0 : 1);
  }
});

test('the successor starts only once the old process ended, with its arguments as they are', { skip: process.platform === 'win32' ? 'needs /bin/sh' : false, timeout: 30_000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'autark relaunch ')); // a space: no value may split
  const old = spawn('/bin/sh', ['-c', 'exec sleep 20'], { stdio: 'ignore' });
  try {
    const program = path.join(dir, 'Autark.AppImage');
    const out = path.join(dir, 'started');
    await writeFile(program, `#!/bin/sh\nprintf '%s\\n' "$@" > '${out}.part' && mv '${out}.part' '${out}'\n`, { mode: 0o755 });
    startAfterQuit({ platform: 'linux', pid: old.pid!, execPath: program, args: ['--company=b', 'two words'], appImage: program }, () => assert.fail('not on Linux'), undefined, () => false);
    const exists = () => stat(out).then(() => true, () => false);
    const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
    await wait(700);
    assert.equal(await exists(), false, 'the old process still runs');
    old.kill('SIGKILL');
    for (let i = 0; i < 100 && !(await exists()); i++) await wait(100);
    assert.equal(await readFile(out, 'utf8'), '--company=b\ntwo words\n');
  } finally {
    old.kill('SIGKILL');
    await rm(dir, { recursive: true, force: true });
  }
});
