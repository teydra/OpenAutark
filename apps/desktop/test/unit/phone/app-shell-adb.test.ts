// ADB through the Autark app with the real adb client: a server of its own on a free port, with no USB, no nearby and no emulator device,
// so the normal one (5037) and the phones on it are never touched. The device is a few lines here: it answers CNXN and one shell command.
// Once as on a PC, and once as inside a phone, where the server and the door are files (adb-here.ts). Skipped where there is no adb.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { AdbPhone } from '../../../src/runtime/phone/adb.ts';
import { adbAlone, adbHere } from '../../../src/runtime/phone/adb-here.ts';
import { appShell } from '../../../src/runtime/phone/app-shell.ts';
import { MemoryLogger } from '../fakes.ts';
import { recordingBus } from '../devices/fakes.ts';
import { phoneShell } from './shell-fakes.ts';

const run = promisify(execFile);
const PHONE = 'dev_pixel0000001';

/** One adb packet. */
function packet(command: string, a: number, b: number, text = ''): Buffer {
  const body = Buffer.from(text);
  const head = Buffer.alloc(24);
  head.write(command, 0, 'latin1');
  head.writeUInt32LE(a, 4); head.writeUInt32LE(b, 8); head.writeUInt32LE(body.length, 12);
  head.writeUInt32LE(body.reduce((sum, byte) => sum + byte, 0), 16);
  head.writeInt32LE(~head.readInt32LE(0), 20);
  return Buffer.concat([head, body]);
}

/** The device's side of the protocol: no AUTH, no TLS; a shell command is answered with its own words. */
function device() {
  let rest = Buffer.alloc(0);
  return (data: Buffer, say: (data: Buffer) => void) => {
    rest = Buffer.concat([rest, data]);
    while (rest.length >= 24 && rest.length >= 24 + rest.readUInt32LE(12)) {
      const command = rest.toString('latin1', 0, 4);
      const local = rest.readUInt32LE(4);
      const body = rest.subarray(24, 24 + rest.readUInt32LE(12)).toString().replace(/\0$/, '');
      rest = rest.subarray(24 + rest.readUInt32LE(12));
      if (command === 'CNXN') say(packet('CNXN', 0x01000001, 1024 * 1024, 'device::ro.product.name=test;ro.product.model=Test;ro.product.device=test;features=cmd'));
      if (command !== 'OPEN') continue;
      say(packet('OKAY', 1, local));
      say(packet('WRTE', 1, local, `ran ${body}\n`));
      say(packet('CLSE', 1, local));
    }
  };
}

const command = await run(process.platform === 'win32' ? 'where' : 'which', ['adb']).then(({ stdout }) => stdout.split(/\r?\n/)[0].trim(), () => '');

/** The phone's way to a command and back, with whatever server `env` names: every adb of this test reads it. */
async function wayOf(folder: string, env: Record<string, string>, inPhone: boolean): Promise<string> {
  const exec = (args: string[]) => run(command, args, { encoding: 'buffer', env: { ...process.env, ANDROID_USER_HOME: folder, ...env } });
  const { bus } = recordingBus();
  const phone = phoneShell(bus, PHONE, device());
  const log = new MemoryLogger();
  try {
    if (!inPhone) await exec(['--one-device', 'none-of-them', 'start-server']);
    const adb = new AdbPhone({
      log, finder: { find: async () => ({ command, prefixArgs: [], path: command }) },
      ...(inPhone ? { missing: 'none here', serverRuns: async () => existsSync(path.join(folder, 'a', 'server')) } : {}),
      exec: async (_command, args) => { const { stdout, stderr } = await exec(args); return { code: 0, stdout, stderr: stderr.toString() }; },
    });
    assert.deepEqual(await adb.devices(), [], 'a server of its own, with nobody\'s phone on it');
    const here = inPhone ? adbHere({ adb, supervisor: undefined as never, log, folder: path.join(folder, 'a') }) : undefined;
    const shell = appShell({ bus, adb, log, useOf: () => 'on', agentsOff: () => false, direct: () => true, ...(here ? { here } : {}) });
    const { serial, why } = await shell.open(PHONE);
    assert.ok(serial, why);
    assert.match((await exec(['-s', serial, 'shell', 'echo hello'])).stdout.toString(), /^ran shell.*echo hello/);
    assert.deepEqual((await adb.devices()).map((one) => one.serial), [serial]);
    if (inPhone) { // the one form of `forward` an agent may use there (files/shell-phone.ts)
      const file = path.join(folder, 'forward');
      await exec(['-s', serial, 'forward', `localfilesystem:${file}`, 'tcp:1']);
      assert.ok(existsSync(file), 'adb listens on that file');
    }
    await shell.stop();
    assert.deepEqual([await adb.devices(), phone.streams.size], [[], 0]);
    return serial;
  } finally { await exec(['kill-server']).catch(() => undefined); }
}
const own = (): string => mkdtempSync(path.join(os.tmpdir(), 'wf-'));
const gone = (folder: string): void => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

test('the real adb takes the phone as a device, runs a command on it and forgets it', { skip: !command && 'no adb here', timeout: 90_000 }, async (t) => {
  const folder = own();
  t.after(() => gone(folder));
  const free = await new Promise<number>((resolve) => { const server = createServer().listen(0, '127.0.0.1', () => { const { port } = server.address() as AddressInfo; server.close(() => resolve(port)); }); });
  const serial = await wayOf(folder, { ANDROID_ADB_SERVER_PORT: String(free), ADB_MDNS_AUTO_CONNECT: '0', ADB_LOCAL_TRANSPORT_MAX_PORT: '5554', ADB_BURST_MODE: '1' }, false);
  assert.match(serial, /^127\.0\.0\.1:\d+$/);
});

const noFiles = process.platform === 'win32' && 'Windows has no file for a socket';
test('the same inside a phone: adb\'s server and Autark\'s door are files, and no port is open', { skip: (!command && 'no adb here') || noFiles, timeout: 90_000 }, async (t) => {
  const folder = own();
  t.after(() => gone(folder));
  const serial = await wayOf(folder, await adbAlone(path.join(folder, 'a')), true);
  assert.match(serial, /^localfilesystem:.*\/a\/[0-9a-f]{8}$/);
});
