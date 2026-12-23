// ADB through the Autark app with the real adb client: a server of its own on a free port, with no USB, no nearby and no emulator device,
// so the normal one (5037) and the phones on it are never touched. The device is a few lines here: it answers CNXN and one shell command.
// Skipped where there is no adb.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { AdbPhone } from '../../../src/runtime/phone/adb.ts';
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

test('the real adb takes the phone as a device, runs a command on it and forgets it', { skip: !command && 'no adb here', timeout: 90_000 }, async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'autark-adb-'));
  const free = await new Promise<number>((resolve) => { const server = createServer().listen(0, '127.0.0.1', () => { const { port } = server.address() as AddressInfo; server.close(() => resolve(port)); }); });
  // For this test's process only: every adb started below reads them.
  Object.assign(process.env, { ANDROID_ADB_SERVER_PORT: String(free), ANDROID_USER_HOME: home, ADB_MDNS_AUTO_CONNECT: '0', ADB_LOCAL_TRANSPORT_MAX_PORT: '5554', ADB_BURST_MODE: '1' });
  after(async () => { await run(command, ['kill-server']).catch(() => undefined); rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  await run(command, ['--one-device', 'none-of-them', 'start-server']);
  const adb = new AdbPhone({
    log: new MemoryLogger(), finder: { find: async () => ({ command, prefixArgs: [], path: command }) },
    exec: async (_command, args) => { const { stdout, stderr } = await run(command, args, { encoding: 'buffer' }); return { code: 0, stdout, stderr: stderr.toString() }; },
  });
  assert.deepEqual(await adb.devices(), [], 'a server of its own, with nobody\'s phone on it');
  const { bus } = recordingBus();
  const phone = phoneShell(bus, PHONE, device());
  const shell = appShell({ bus, adb, log: new MemoryLogger(), useOf: () => 'on', agentsOff: () => false, direct: () => true });
  const { serial, why } = await shell.open(PHONE);
  assert.ok(serial, why);
  assert.match((await run(command, ['-s', serial, 'shell', 'echo hello'])).stdout, /^ran shell.*echo hello/);
  await shell.stop();
  assert.deepEqual([await adb.devices(), phone.streams.size], [[], 0]);
});
