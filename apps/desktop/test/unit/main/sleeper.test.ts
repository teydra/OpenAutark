// Sicher-Runde 19.11.2026 (D2): when main starts the wake helper (src/main/sleeper.ts) and where the quit says goodbye
// (src/main/shutdown.ts desktopStop, tested in lifecycle.test.ts): the goodbye before the runtime stops, the helper after it – only after the person's
// own quit with the runtime's yes; at a launcher start that stays quit while the helper's file is there; the helper is the
// app's own executable as Node with its script and the app's start arguments.
// Owns: these assertions only. Never: spawns a process or touches the person's data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { helperRuns, helperServiceArgs, isServiceCgroup, sleeperAtLaunch, sleeperAtQuit, sleeperScript, startSleeper, wakeHelperExe, WAKE_FILE } from '../../../src/main/sleeper.ts';

test('the helper after a quit: only the person\'s, only when the runtime wrote its file', () => {
  assert.equal(sleeperAtQuit('person', { sleeper: true }), true);
  assert.equal(sleeperAtQuit('person', { sleeper: false }), false);
  assert.equal(sleeperAtQuit('person', undefined), false, 'no answer from the runtime');
  assert.equal(sleeperAtQuit('system', { sleeper: true }), false, 'the session ends: the helper would end with it');
  assert.equal(sleeperAtQuit('update', { sleeper: true }), false, 'an update starts the app again itself');
  assert.equal(sleeperAtQuit('rest', undefined), true, 'a company at rest always has its helper: nothing else starts it');
});

test('the helper at a launcher start: one that leaves the app closed, with the file there', () => {
  assert.equal(sleeperAtLaunch({ start: false, reason: 'quit' }, 'task', true), true);
  assert.equal(sleeperAtLaunch({ start: false, reason: 'quit' }, 'task', false), false);
  assert.equal(sleeperAtLaunch({ start: true, reason: 'signin' }, 'task', true), false, 'the app itself starts');
  assert.equal(sleeperAtLaunch({ start: true, reason: 'needed' }, 'task', true), false);
  assert.equal(sleeperAtLaunch({ start: false, reason: 'unneeded' }, 'task', true), true, '12.1.3: nothing needs it now');
  assert.equal(sleeperAtLaunch({ start: false, reason: 'unneeded' }, 'unit', true), true);
  assert.equal(sleeperAtLaunch({ start: false, reason: 'capped' }, 'task', true), true, '12.1.3: another device can still start it');
  assert.equal(sleeperAtLaunch({ start: false, reason: 'updating' }, 'task', true), false, 'it would hold the files the installer replaces');
  assert.equal(sleeperAtLaunch({ start: false, reason: 'quit' }, 'person', true), false);
});

test('the helper: the app\'s own executable as Node, its unpacked script, the wake file, the app\'s start arguments', () => {
  const appDir = path.join('C:', 'Program Files', 'Autark', 'resources', 'app.asar', 'app');
  const script = sleeperScript(appDir, (file) => file.includes('app.asar.unpacked'));
  assert.equal(script, path.join('C:', 'Program Files', 'Autark', 'resources', 'app.asar.unpacked', 'app', 'sleeper.mjs'));
  assert.equal(sleeperScript(appDir, () => false), undefined, 'a build without it');
  const calls: Array<{ exe: string; args: readonly string[]; options: { env?: NodeJS.ProcessEnv; detached?: boolean } }> = [];
  const spawn = ((exe: string, args: readonly string[], options: { env?: NodeJS.ProcessEnv; detached?: boolean }) => {
    calls.push({ exe, args, options });
    return Object.assign(new EventEmitter(), { unref: () => undefined });
  }) as unknown as NonNullable<Parameters<typeof startSleeper>[0]['spawn']>;
  const dataDir = path.join('C:', 'Users', 'me', 'AppData', 'Roaming', 'Autark');
  const started = startSleeper({ exe: 'Autark.exe', script, dataDir, args: ['--company=co_1'], spawn, exists: () => true });
  assert.equal(started, true);
  assert.deepEqual(calls[0].args, [script, path.join(dataDir, WAKE_FILE), '--', '--company=co_1']);
  assert.equal(calls[0].options.env?.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(calls[0].options.detached, true);
  assert.equal(startSleeper({ exe: 'Autark.exe', script, dataDir, args: [], spawn, exists: () => false }), false, 'no wake file: nobody could wake it');
  assert.equal(startSleeper({ exe: 'Autark.exe', script: undefined, dataDir, args: [], spawn, exists: () => true }), false);
});

test('12.1.3 Linux: an app that is a systemd service gives its helper one of its own; else, or when that fails, the plain start', () => {
  assert.equal(isServiceCgroup('0::/user.slice/user-1000.slice/user@1000.service/app.slice/autark-launcher.service\n'), true);
  assert.equal(isServiceCgroup('0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-autark-4711.scope\n'), false, 'a desktop scope');
  assert.equal(isServiceCgroup('0::/user.slice/user-1000.slice/user@1000.service\n'), false, 'the person\'s own service manager');
  assert.equal(isServiceCgroup('0::/user.slice/user-1000.slice/session-2.scope\n'), false, 'a terminal');
  const args = helperServiceArgs('/opt/autark', ['/opt/sleeper.mjs', '/data/wake.json', '--'], { DISPLAY: ':0', SOME_TOKEN: 'x' });
  assert.deepEqual(args.slice(-5), ['--', '/opt/autark', '/opt/sleeper.mjs', '/data/wake.json', '--']);
  assert.ok(args.includes('--property=KillMode=process') && args.includes('--setenv=ELECTRON_RUN_AS_NODE=1') && args.includes('--setenv=DISPLAY=:0'));
  assert.ok(!args.join(' ').includes('SOME_TOKEN'), 'only what the app needs: other users can read a command line');
  const spawned: string[] = [], served: string[] = [];
  const spawn = ((exe: string) => { spawned.push(exe); return Object.assign(new EventEmitter(), { unref: () => undefined }); }) as unknown as NonNullable<Parameters<typeof startSleeper>[0]['spawn']>;
  const start = (works: boolean) => startSleeper({ exe: '/opt/autark', script: '/opt/sleeper.mjs', dataDir: '/data', args: [], spawn, exists: () => true, service: (exe) => { served.push(exe); return works; } });
  assert.equal(start(true), true);
  assert.deepEqual([served.length, spawned.length], [1, 0]);
  assert.equal(start(false), true);
  assert.deepEqual([served.length, spawned.length], [2, 1]);
});

test('whether the native helper runs here: it ends with 0 without arguments; refused, failed or absent is a no', async () => {
  const calls: Array<{ exe: string; args: readonly string[] }> = [];
  const answers = (event: string, value: unknown) => ((exe: string, args: readonly string[]) => {
    calls.push({ exe, args });
    const child = new EventEmitter();
    setImmediate(() => child.emit(event, value));
    return child;
  }) as unknown as Parameters<typeof helperRuns>[1];
  assert.equal(await helperRuns('helper.exe', answers('exit', 0)), true);
  assert.deepEqual(calls, [{ exe: 'helper.exe', args: [] }], 'no wake file: it may not start to wait');
  assert.equal(await helperRuns('helper.exe', answers('exit', 1)), false);
  assert.equal(await helperRuns('helper.exe', answers('exit', null)), false, 'ended by its time limit');
  assert.equal(await helperRuns('helper.exe', answers('error', new Error('spawn UNKNOWN'))), false);
  assert.equal(await helperRuns('helper.exe', (() => { throw new Error('spawn EPERM'); }) as unknown as Parameters<typeof helperRuns>[1]), false);
  assert.equal(await helperRuns(undefined, answers('exit', 0)), false);
  assert.equal(calls.length, 4);
});

test('the slim native helper (0.3.22): Windows only, unpacked beside the broker, started without ELECTRON_RUN_AS_NODE with the app path and the app\'s arguments; the Node helper takes over when it does not start', () => {
  const root = 'C:\\Program Files\\Autark\\resources\\app.asar';
  const helper = wakeHelperExe(root, 'win32', (file) => file.includes('app.asar.unpacked'));
  assert.equal(helper, 'C:\\Program Files\\Autark\\resources\\app.asar.unpacked\\resources\\broker\\AutarkWakeHelper.exe');
  assert.equal(wakeHelperExe(root, 'win32', () => false), undefined, 'a build without it');
  assert.equal(wakeHelperExe(root, 'darwin', () => true), undefined, 'Mac keeps the Node helper');
  assert.equal(wakeHelperExe(root, 'linux', () => true), undefined, 'Linux keeps the Node helper');
  const calls: Array<{ exe: string; args: readonly string[]; options: { env?: NodeJS.ProcessEnv; detached?: boolean }; child: EventEmitter }> = [];
  const spawn = ((exe: string, args: readonly string[], options: { env?: NodeJS.ProcessEnv; detached?: boolean }) => {
    const child = Object.assign(new EventEmitter(), { unref: () => undefined });
    calls.push({ exe, args, options, child });
    return child;
  }) as unknown as NonNullable<Parameters<typeof startSleeper>[0]['spawn']>;
  const dataDir = path.join('C:', 'Users', 'me', 'AppData', 'Roaming', 'Autark');
  const script = 'C:\\Program Files\\Autark\\resources\\app.asar.unpacked\\app\\sleeper.mjs';
  const before = process.env.ELECTRON_RUN_AS_NODE;
  process.env.ELECTRON_RUN_AS_NODE = '1';
  try {
    assert.equal(startSleeper({ exe: 'C:\\Autark.exe', script, helper, dataDir, args: ['--company=co_1'], spawn, exists: () => true }), true);
  } finally {
    if (before === undefined) delete process.env.ELECTRON_RUN_AS_NODE; else process.env.ELECTRON_RUN_AS_NODE = before;
  }
  assert.equal(calls.length, 1);
  assert.equal(calls[0].exe, helper);
  assert.deepEqual(calls[0].args, [path.join(dataDir, WAKE_FILE), '--app', 'C:\\Autark.exe', '--', '--company=co_1']);
  assert.equal(calls[0].options.env?.ELECTRON_RUN_AS_NODE, undefined, 'the app a wake starts must not inherit Node mode');
  assert.equal(calls[0].options.env?.COMPlus_gcConcurrent, '0', 'plain GC: no background thread');
  assert.equal(calls[0].options.env?.COMPlus_GCgen0size, '100000', 'a 1 MB youngest generation (hex)');
  assert.equal(calls[0].options.detached, true);
  // refused or damaged (Smart App Control, missing runtime): the Node helper starts instead
  calls[0].child.emit('error', new Error('spawn UNKNOWN'));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].exe, 'C:\\Autark.exe');
  assert.deepEqual(calls[1].args, [script, path.join(dataDir, WAKE_FILE), '--', '--company=co_1']);
  assert.equal(calls[1].options.env?.ELECTRON_RUN_AS_NODE, '1');
  // without the native helper nothing changes; with only the native helper there is nothing to fall back to
  assert.equal(startSleeper({ exe: 'C:\\Autark.exe', script, helper: undefined, dataDir, args: [], spawn, exists: () => true }), true);
  assert.equal(calls[2].exe, 'C:\\Autark.exe');
  assert.equal(startSleeper({ exe: 'C:\\Autark.exe', script: undefined, helper, dataDir, args: [], spawn, exists: () => true }), true);
  calls[3].child.emit('error', new Error('x'));
  assert.equal(calls.length, 4);
  assert.equal(startSleeper({ exe: 'C:\\Autark.exe', script, helper, dataDir, args: [], spawn, exists: () => false }), false, 'no wake file');
});
