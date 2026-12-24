import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SdkTools, sdkRoots } from '../../../src/runtime/phone/sdk-tools.ts';
import type { Lease, SpawnInput } from '../../../src/runtime/system/supervisor.ts';
import { utf8 } from './fakes.ts';

test('emulator locates the SDK, lists AVDs with argv, and stops only a lease it started', async () => {
  const argv: Array<{ command: string; args: string[] }> = [];
  const spawned: SpawnInput[] = [];
  let releases = 0;
  let exit!: (code: number) => void;
  const exited = new Promise<number>((resolve) => { exit = resolve; });
  const sdk = new SdkTools({
    env: { ANDROID_SDK_ROOT: '/sdk' }, platform: 'linux', home: '/home/phone-test',
    exists: (file) => file === '/sdk/emulator/emulator',
    exec: async (command, args) => { argv.push({ command, args }); return { code: 0, stdout: utf8('Bench_Test\nOtherAvd\n'), stderr: '' }; },
    devices: async () => [{ serial: 'emulator-5554', state: 'device' }, { serial: 'serial-01', state: 'device' }],
    adbAvailable: async () => true,
    supervisor: { spawn: (input) => { spawned.push(input); return { pid: 3, exited, release: async () => { releases++; exit(0); } } as Lease; } },
  });
  const signal = new AbortController().signal;
  assert.deepEqual(await sdk.emulator({ action: 'list' }, signal), { avds: ['Bench_Test', 'OtherAvd'] });
  assert.deepEqual(argv, [{ command: '/sdk/emulator/emulator', args: ['-list-avds'] }]);
  await assert.rejects(sdk.emulator({ action: 'stop', avd: 'OtherAvd' }, signal), /did not start/);
  await assert.rejects(sdk.emulator({ action: 'boot', avd: 'OtherAvd -wipe-data' }, signal), /Pass avd/);
  const booted = await sdk.emulator({ action: 'boot', avd: 'Bench_Test' }, signal);
  assert.equal((booted as { starting: boolean }).starting, true);
  assert.deepEqual(spawned.map(({ args }) => args), [['-avd', 'Bench_Test', '-no-snapshot-save', '-no-window', '-no-audio']]);
  assert.deepEqual(await sdk.emulator({ action: 'status' }, signal), {
    managed: ['Bench_Test'], adbAvailable: true, transports: [{ serial: 'emulator-5554', state: 'device', online: true }],
  });
  assert.deepEqual(await sdk.emulator({ action: 'stop', avd: 'Bench_Test' }, signal), { avd: 'Bench_Test', stopped: true });
  assert.equal(releases, 1);
});

test('SDK discovery includes the Windows SDK default; an absent emulator says so without spawning', async () => {
  assert.deepEqual(sdkRoots({ LOCALAPPDATA: 'C:\\Users\\Me\\AppData\\Local', ANDROID_HOME: 'relative-sdk' }, 'win32', 'C:\\Users\\Me'), ['C:\\Users\\Me\\AppData\\Local\\Android\\Sdk']);
  const sdk = new SdkTools({
    env: {}, platform: 'linux', exists: () => false,
    exec: async () => { throw new Error('must not exec'); },
    devices: async () => [], adbAvailable: async () => false,
  });
  await assert.rejects(sdk.emulator({ action: 'list' }, new AbortController().signal), /No emulator on this PC/);
});
