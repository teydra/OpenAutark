// adb for a runtime that lives inside the phone (2.1.101, stage 8): fetched at the first need, waited for a minute at most, and with its
// sockets where no other app of the phone comes. A pretend package tool stands in for apk; the real one runs on the emulator.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { adbAlone, adbHere, NO_ADB_HERE } from '../../../src/runtime/phone/adb-here.ts';
import { adbServerRuns } from '../../../src/runtime/phone/adb-exec.ts';
import { AdbPhone } from '../../../src/runtime/phone/adb.ts';
import { connectPhone, disconnectPhone } from '../../../src/runtime/phone/connect.ts';
import type { CliResult } from '../../../src/runtime/accounts/cli.ts';
import { MemoryLogger } from '../fakes.ts';
import { utf8 } from './fakes.ts';

const done = (more: Partial<CliResult> = {}): CliResult => ({ code: 0, stdout: '', stderr: '', timedOut: false, ...more });

function rig(free: number | undefined = 5e9) {
  const at = { there: false, runs: 0, awake: 0, end: (_result: CliResult | Error) => {}, minute: undefined as (() => void) | undefined };
  const here = adbHere({
    adb: { available: async () => at.there }, supervisor: undefined as never, log: new MemoryLogger(), free: async () => free,
    awake: () => { at.awake++; return () => { at.awake--; }; },
    timers: { set: (fn, ms) => { assert.equal(ms, 60_000); at.minute = fn; return fn; }, clear: () => { at.minute = undefined; } },
    apk: () => { at.runs++; return new Promise((resolve, reject) => { at.end = (result) => { if (result instanceof Error) reject(result); else resolve(result); }; }); },
  });
  return { at, here };
}
const soon = () => new Promise((resolve) => { setImmediate(resolve); });

test('adb that is there is used, and one that is missing is fetched once for all who ask, with the phone held awake', async () => {
  const { at, here } = rig();
  const both = [here.fetch(), here.fetch()];
  await soon();
  assert.deepEqual([at.runs, at.awake], [1, 1]);
  at.there = true; at.end(done());
  assert.deepEqual([await Promise.all(both), at.awake, at.minute], [[undefined, undefined], 0, undefined]);
  assert.deepEqual([await here.fetch(), at.runs], [undefined, 1]);
});

test('after a minute the agent hears that it is on its way, a later step hears it at once, and the fetch goes on', async () => {
  const { at, here } = rig();
  const first = here.fetch();
  await soon();
  at.minute!();
  assert.match((await first)!, /is fetching adb/);
  assert.match((await here.fetch())!, /is fetching adb/);
  assert.deepEqual([at.runs, at.awake], [1, 1]);
  at.there = true; at.end(done());
  await soon();
  assert.deepEqual([await here.fetch(), at.runs, at.awake], [undefined, 1, 0]);
});

test('a fetch that fails after its minute is told to the next one who waits', async () => {
  const { at, here } = rig();
  const first = here.fetch();
  await soon();
  at.minute!();
  assert.doesNotMatch((await first)!, /failed/);
  at.end(done({ code: 1, stderr: 'ERROR: no route to host' }));
  await soon();
  const second = here.fetch();
  await soon();
  at.minute!();
  assert.match((await second)!, /is fetching adb.* The try before this one failed: no route to host\.$/);
  at.there = true; at.end(done());
  await soon();
  assert.deepEqual([await here.fetch(), at.runs], [undefined, 2]);
});

test('what stopped it is said, and the next step tries again', async () => {
  const { at, here } = rig();
  const cases: Array<[CliResult | Error, RegExp]> = [
    [done({ code: 1, stderr: 'fetch …\nERROR: unable to select packages: temporary error (try again later)\n1 error; 60 MiB' }), /could not fetch it: .*error/],
    [done({ code: null, timedOut: true }), /longer than 15 minutes/],
    [done({ code: 0 }), /ended with 0/], // it says it worked, and there is no adb
  ];
  for (const [index, [result, why]] of cases.entries()) {
    const asked = here.fetch();
    await soon();
    at.end(result);
    assert.match((await asked)!, why);
    assert.deepEqual([at.runs, at.awake], [index + 1, 0]);
  }
  const asked = here.fetch();
  await soon();
  at.end(new Error('ENOENT'));
  await assert.rejects(asked, /package tool of this phone did not start/);
  assert.equal(at.awake, 0);
});

test('nothing is fetched where it would fill the phone', async () => {
  const { at, here } = rig(150e6);
  assert.match((await here.fetch())!, /260 MB must be free, this phone has 150 MB/);
  assert.equal(at.runs, 0);
  const unknown = rig(undefined);
  const asked = unknown.here.fetch();
  await soon();
  assert.equal(unknown.at.runs, 1, 'a room that nobody can tell is no reason');
  unknown.at.end(done({ code: 1 }));
  await asked;
});

test('adb\'s server and its door are files in a folder of this app alone', async (t) => {
  const folder = path.join(mkdtempSync(path.join(tmpdir(), 'wf-')), 'a');
  t.after(() => rmSync(path.dirname(folder), { recursive: true, force: true }));
  const env = await adbAlone(folder);
  assert.deepEqual(env, { ADB_SERVER_SOCKET: `localfilesystem:${path.join(folder, 'server')}`, ADB_USB: '0', ADB_MDNS: '0', ADB_EMU: '0' });
  if (process.platform !== 'win32') assert.equal(statSync(folder).mode & 0o777, 0o700);
  rmSync(folder, { recursive: true });
  const here = adbHere({ adb: { available: async () => true }, supervisor: undefined as never, log: new MemoryLogger(), folder });
  const [one, two] = [await here.door(), await here.door()];
  assert.ok(existsSync(folder), 'made again where /tmp was emptied');
  assert.deepEqual([path.dirname(one), one === two, existsSync(one)], [folder, false, false]);
  assert.ok((await adbAlone()).ADB_SERVER_SOCKET.length < 40);
  // A folder that cannot be made: the runtime starts all the same, adb gets no port instead, and the door says it.
  const file = path.join(path.dirname(folder), 'f');
  writeFileSync(file, '');
  assert.equal((await adbAlone(path.join(file, 'a'))).ADB_SERVER_SOCKET, `localfilesystem:${path.join(file, 'a', 'server')}`);
  await assert.rejects(adbHere({ adb: { available: async () => true }, supervisor: undefined as never, log: new MemoryLogger(), folder: path.join(file, 'a') }).door());
});

test('whether the server runs is asked at its file, and only on a phone', { skip: process.platform === 'win32' && 'Windows has no file for a socket' }, async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'wf-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const env = await adbAlone(folder);
  assert.equal(await adbServerRuns(undefined, env), false);
  const server = createServer((socket) => socket.end());
  await new Promise<void>((resolve) => { server.listen({ path: path.join(folder, 'server') }, resolve); });
  t.after(() => server.close());
  assert.equal(await adbServerRuns(undefined, env), true);
});

test('a phone\'s runtime starts no server for a list, and says what brings adb', async () => {
  const ran: string[][] = [];
  let runs = false;
  const phone = new AdbPhone({
    log: new MemoryLogger(), missing: NO_ADB_HERE, serverRuns: async () => runs, finder: { find: async () => ({ command: '/usr/bin/adb', prefixArgs: [], path: '/usr/bin/adb' }) } as never,
    exec: async (_command, args) => { ran.push(args); return { code: 0, stdout: utf8('List of devices attached\nlocalfilesystem:/tmp/.adb/1f2e3d4c device product:x model:Pixel_6\n'), stderr: '' }; },
  });
  await phone.firstLook();
  assert.deepEqual([await phone.devices(), ran], [[], []]);
  runs = true;
  assert.deepEqual((await phone.devices()).map((device) => [device.serial, device.state, device.model]), [['localfilesystem:/tmp/.adb/1f2e3d4c', 'device', 'Pixel 6']]);
  const none = new AdbPhone({ log: new MemoryLogger(), missing: NO_ADB_HERE, env: {}, exists: () => false });
  await assert.rejects(none.connect('192.168.1.20:37099'), (error: Error) => error.message === NO_ADB_HERE);
});

test('only Autark\'s own door may be a file: an agent\'s address stays host:port', async () => {
  const ran: string[][] = [];
  const run = async (args: string[]) => { ran.push(args); return { code: 0, stdout: utf8(`${args[0] === 'connect' ? 'connected to' : 'disconnected'} ${args[1]}\n`), stderr: '' }; };
  const file = 'localfilesystem:/tmp/.adb/1f2e3d4c';
  await assert.rejects(connectPhone(run, file), /IP address and port/);
  await assert.rejects(disconnectPhone(run, file), /Only phones on wireless debugging/);
  assert.deepEqual(ran, []);
  assert.deepEqual([await connectPhone(run, file, true), await disconnectPhone(run, file, true)], [{ address: file, already: false }, { serial: file, was: true }]);
  await assert.rejects(connectPhone(async () => ({ code: 1, stdout: utf8(''), stderr: `failed to connect to '${file}': Connection refused` }), file, true), /adb did not come: failed to connect/);
});
