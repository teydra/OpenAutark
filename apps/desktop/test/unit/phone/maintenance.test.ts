import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AdbPhone, type AdbExec } from '../../../src/runtime/phone/adb.ts';
import { AppPhones } from '../../../src/runtime/phone/app-driver.ts';
import { mergedPhones } from '../../../src/runtime/phone/drivers.ts';
import { parseDisplay, LOG_CHARS_MAX } from '../../../src/runtime/phone/maintenance.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { MemoryLogger } from '../fakes.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { recordingBus } from '../devices/fakes.ts';
import { utf8 } from './fakes.ts';

const S9 = '414537364e473098';
const APP_S9 = 'dev_s90000000001';
const APP_S23 = 'dev_s23000000001';
const READY = 'List of devices attached\n' + S9 + '\tdevice model:SM_G960U transport_id:5\n';
const signal = () => new AbortController().signal;
const ok = (text = '') => ({ code: 0, stdout: utf8(text), stderr: '' });
type Run = (args: string[], command: string) => ReturnType<AdbExec> | ReturnType<typeof ok>;

function rig(run: Run = () => ok(), deps: Partial<ConstructorParameters<typeof AdbPhone>[0]> = {}) {
  const calls: { command: string; args: string[]; maxBytes: number }[] = [];
  const adb = new AdbPhone({
    log: new MemoryLogger(), env: {}, platform: 'linux', home: '/home/test',
    exists: (file) => file === '/usr/bin/adb',
    ...deps,
    exec: async (command, args, opts) => { calls.push({ command, args, maxBytes: opts.maxBytes }); return run(args, command); },
  });
  const { bus } = recordingBus();
  const app = new AppPhones({ bus, devices: () => [] });
  const on = (deviceId: string, model: string | undefined, ready: boolean) => bus.emit('phoneUse.attached', { deviceId, model, on: true, ready });
  const merged = mergedPhones(adb, app);
  return { calls, adb, merged, on };
}

// The dumps are filtered on the phone (10.12.2026: a whole dumpsys overflowed on an emulator): `dumpsys <service> | grep …`.
const dumpOf = (args: string[]) => /^dumpsys (\w+) \| grep /.exec(args.at(-1) ?? '')?.[1];
const statusDump = (args: string[]) => ok(
  args[0] === 'devices' ? READY : dumpOf(args) === 'display' ? 'DisplayDeviceInfo{"Built-in Screen", type INTERNAL, state ON, committedState OFF}'
    : dumpOf(args) === 'power' ? 'mWakefulness=Awake' : dumpOf(args) === 'battery' ? '  level: 36\n  scale: 50\n' : dumpOf(args) === 'diskstats' ? ''
      : args.at(-1) === 'ro.product.model' ? 'SM-G960U\n' : '10\n');

test('S9 over ADB works when no matching app is attached, and with its app attached and phone use on', async () => {
  const { calls, merged, on } = rig(statusDump);
  on(APP_S23, 'samsung SM-S918B', false);
  const expected = { serial: S9, online: true, state: 'device', display: 'off', displaySource: 'built-in display device', power: 'on', batteryPercent: 72, androidVersion: '10', model: 'SM-G960U', adb: 'up' };
  assert.deepEqual(await merged.maintenance!(S9, { kind: 'status' }, signal()), expected);
  on(APP_S9, 'samsung SM-G960U', true);
  assert.deepEqual(await merged.maintenance!(S9, { kind: 'status' }, signal()), expected);
  assert.deepEqual(calls.slice(7).map(({ args }) => args), [
    ['devices', '-l'], ['-t', '5', 'shell', "dumpsys display | grep -E 'DisplayDeviceInfo\\{|Display Power: *state='"],
    ['-t', '5', 'shell', "dumpsys power | grep -m 1 -E 'mWakefulness='"], ['-t', '5', 'shell', "dumpsys battery | grep -E '^ *(level|scale):'"],
    ['-t', '5', 'shell', `dumpsys diskstats | grep -E '^(Data-Free|App Size|App Data Size|App Cache Size|Photos Size|Videos Size|Audio Size|Downloads Size|System Size|Other Size|Package Names|App Sizes|App Data Sizes|Cache Sizes):'`],
    ['-t', '5', 'shell', 'getprop', 'ro.build.version.release'], ['-t', '5', 'shell', 'getprop', 'ro.product.model'],
  ]);
});

test('status: a dump that still overflows leaves its field out instead of failing the whole status (S11, an emulator)', async () => {
  const { merged } = rig((args) => (dumpOf(args) === 'power' ? Promise.reject(new WorkforceError('conflict', 'The phone returned too much data.')) : statusDump(args)));
  const status = await merged.maintenance!(S9, { kind: 'status' }, signal()) as Record<string, unknown>;
  assert.equal(status.power, 'unknown');
  assert.equal(status.batteryPercent, 72);
  assert.equal(status.model, 'SM-G960U');
});

test('phone use off refuses the matching S9 even by ADB serial, not just by app ID', async () => {
  const { calls, merged, on } = rig(statusDump);
  on(APP_S9, 'samsung SM-G960U', false);
  await assert.rejects(merged.maintenance!(APP_S9, { kind: 'status' }, signal()), /Turn on Phone use/);
  assert.equal(calls.length, 0);
  await assert.rejects(merged.maintenance!(S9, { kind: 'apps', action: 'clear', package: 'com.example' }, signal()), /Turn on Phone use/);
  assert.deepEqual(calls.map(({ args }) => args), [['devices', '-l']]);
});

test('a friendly name cannot replace an unknown attached app model in the phone-use check', async () => {
  const { calls, merged, on } = rig(statusDump);
  on(APP_S9, undefined, false); // no model: it may be this phone, so its switch holds
  await assert.rejects(merged.maintenance!(S9, { kind: 'status' }, signal()), /Turn on Phone use/);
  assert.deepEqual(calls.map(({ args }) => args), [['devices', '-l']]);
});

test('status waits for a pinned transport and reports a disconnected serial without probing a different phone', async () => {
  let polls = 0;
  const { calls, merged } = rig((args) => {
    if (args[0] === 'devices' && !polls++) return ok('List of devices attached\n' + S9 + '\toffline\n');
    return statusDump(args);
  });
  assert.equal((await merged.maintenance!(S9, { kind: 'status', waitS: 2 }, signal()) as { online: boolean }).online, true);
  assert.equal(polls, 2);
  assert.deepEqual(await merged.maintenance!('not-the-S9', { kind: 'status' }, signal()), { serial: 'not-the-S9', online: false, state: 'disconnected', adb: 'off' });
  assert.deepEqual(calls.at(-1)?.args, ['devices', '-l']);
});

test('only an unambiguous display dump reports OFF; doze and software display states stay distinct', () => {
  assert.deepEqual(parseDisplay('  Display Power: state=OFF\n'), { display: 'off', displaySource: 'Display Power' });
  assert.equal(parseDisplay('  Display Power: state=OFF\n  Display Power: state=ON\n').display, 'unknown');
  assert.equal(parseDisplay('  Display Power: state=OFF\nDisplayDeviceInfo{"Screen", type INTERNAL, committedState DOZE}').display, 'doze');
  assert.equal(parseDisplay('mWakefulness=Asleep').display, 'unknown');
});

test('settings quotes separators on the phone and verifies the value; app commands target only the specified package', async () => {
  const value = "foo ' bar; $(literal)";
  const { calls, merged } = rig((args) => {
    if (args[0] === 'devices') return ok(READY);
    if (args[4] === 'get') return ok(value + '\n');
    return ok(args[4] === 'disable-user' ? 'Package com.example new state: disabled-user\n' : '');
  });
  const result = await merged.maintenance!(S9, { kind: 'setting', action: 'put', namespace: 'system', key: 'example', value }, signal());
  assert.deepEqual(result, { serial: S9, namespace: 'system', key: 'example', saved: true });
  assert.deepEqual(calls[1].args, ['-t', '5', 'shell', 'settings', 'put', 'system', 'example', "'foo '\\'' bar; $(literal)'"]);
  assert.deepEqual(calls[2].args, ['-t', '5', 'shell', 'settings', 'get', 'system', 'example']);
  await merged.maintenance!(S9, { kind: 'apps', action: 'disable', package: 'com.example' }, signal());
  assert.deepEqual(calls.at(-1)?.args, ['-t', '5', 'shell', 'pm', 'disable-user', '--user', '0', 'com.example']);
  await assert.rejects(merged.maintenance!(S9, { kind: 'apps', action: 'clear', package: 'pkg; other' }, signal()), /valid Android package/);
  assert.deepEqual(calls.at(-1)?.args, ['devices', '-l']);
});

test('phone.apps asks the phone for its user as a number: `--user current` lists nothing on Android 10 (S9, 16.12.2026)', async () => {
  const { calls, merged } = rig((args) => {
    if (args[0] === 'devices') return ok(READY);
    if (args.at(-1) === 'get-current-user') return ok('11\n');
    return ok('package:com.example.one\npackage:com.example.two\n');
  });
  const listed = await merged.maintenance!(S9, { kind: 'apps', action: 'list', thirdParty: true }, signal()) as { packages: string[] };
  assert.deepEqual(listed.packages, ['com.example.one', 'com.example.two']);
  assert.deepEqual(calls.at(-2)?.args, ['-t', '5', 'shell', 'am', 'get-current-user']);
  assert.deepEqual(calls.at(-1)?.args, ['-t', '5', 'shell', 'pm', 'list', 'packages', '--user', '11', '-3']);
});

test('a phone that does not name its user falls back to user 0, never to the word "current"', async () => {
  const { calls, merged } = rig((args) => ok(args[0] === 'devices' ? READY : args.at(-1) === 'get-current-user' ? 'cmd: not found\n' : ''));
  await merged.maintenance!(S9, { kind: 'apps', action: 'list' }, signal());
  assert.deepEqual(calls.at(-1)?.args, ['-t', '5', 'shell', 'pm', 'list', 'packages', '--user', '0']);
});

test('APK install reads SDK metadata, passes one file argument and refuses paths outside the workspace', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'phone-apk-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'workspace');
  const sdk = path.join(root, 'sdk');
  const buildTools = path.join(sdk, 'build-tools', '35.0.0');
  await mkdir(workspace);
  await mkdir(buildTools, { recursive: true });
  const local = path.join(workspace, 'team app.apk');
  const outside = path.join(root, 'outside.apk');
  await writeFile(local, 'fake test APK');
  await writeFile(outside, 'outside');
  const { merged, calls } = rig((args, command) => /aapt2(?:\.exe)?$/.test(command)
    ? ok("package: name='com.example' versionCode='42' versionName='1.2' platformBuildVersionName='15'\n")
    : args[0] === 'devices' ? ok(READY) : ok('Performing Streamed Install\nSuccess\n'),
  { platform: process.platform, env: { ANDROID_SDK_ROOT: sdk }, finder: { find: async () => ({ command: 'adb' } as never) }, exists: (file) => file === path.join(buildTools, process.platform === 'win32' ? 'aapt2.exe' : 'aapt2') });
  const tool = phoneTools(merged).find(({ name }) => name === 'phone.install')!;
  const ctx = { signal: signal(), services: { paths: { workspace } } } as ToolContext;
  await assert.rejects(tool.run({ apk: outside, serial: S9 }, ctx), /outside the folder/i);
  assert.equal(calls.length, 0);
  assert.deepEqual((await tool.run({ apk: local, serial: S9 }, ctx)).structured,
    { serial: S9, installed: true, package: 'com.example', versionCode: '42', versionName: '1.2' });
  const realLocal = calls[1].args[2];
  assert.ok(realLocal.endsWith(path.join('workspace', 'team app.apk')));
  assert.deepEqual(calls.slice(1).map(({ args }) => args), [['dump', 'badging', realLocal], ['-t', '5', 'install', realLocal]]);
});

test('logcat selects a PID without a broad fallback, filters times and caps lines and encoded output', async () => {
  const recent = '1771761601.000000 100 100 W Test: ';
  const { merged, calls } = rig((args) => {
    if (args[0] === 'devices') return ok(READY);
    if (args[3] === 'pidof') return ok('100\n');
    return ok('1771761599.000000 100 100 W Test: old line\n' + (recent + 'x'.repeat(1000) + '\n').repeat(60));
  });
  const result = await merged.maintenance!(S9, { kind: 'logcat', count: 100, package: 'com.example', tag: 'Test', priority: 'W', since: new Date(1771761600_000).toISOString() }, signal()) as { lines: string[]; truncated: boolean };
  assert.deepEqual(calls[1].args, ['-t', '5', 'shell', 'pidof', 'com.example']);
  assert.deepEqual(calls[2].args, ['-t', '5', 'logcat', '-d', '-t', '100', '-v', 'threadtime,epoch,usec', '--pid=100', 'Test:W', '*:S']);
  assert.equal(calls[2].maxBytes, 2 * 1024 * 1024);
  assert.ok(result.lines.length > 0 && result.lines.every((line) => line.startsWith(recent)));
  assert.ok(JSON.stringify(result.lines).length <= LOG_CHARS_MAX + 2);
  assert.equal(result.truncated, true);
  const ambiguity = rig((args) => ok(args[0] === 'devices' ? READY : '100 200\n'));
  await assert.rejects(ambiguity.merged.maintenance!(S9, { kind: 'logcat', package: 'com.example' }, signal()), /No unfiltered logs/);
  assert.equal(ambiguity.calls.length, 2);
});
