// A call's sound to and from the phone stays the same bytes (phone/adb-pipe.ts), through the real adb. adb.exe takes 0x1A for the
// end of its input on Windows: the helper on the phone left at the AI's first sentence, and with it the AI (30.12.2026).
// adb's server here is one of its own on a free port, its phone a few lines that send back every byte, say `ready` first and end
// with code 0 when their stdin ends, as a call's helpers do.
// Owns: that check. Never: the normal server (5037), a real phone.

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { AdbPhone } from '../../../src/runtime/phone/adb.ts';
import type { Lease, SpawnInput } from '../../../src/runtime/system/supervisor.ts';
import { MemoryLogger } from '../fakes.ts';

const run = promisify(execFile);
const windows = process.platform === 'win32';
const sdk = path.join(process.env.ANDROID_HOME ?? '', 'platform-tools', windows ? 'adb.exe' : 'adb');
const adbHere = await run(windows ? 'where' : 'which', ['adb']).then(({ stdout }) => stdout.split(/\r?\n/)[0]!.trim(), () => (existsSync(sdk) ? sdk : ''));

/** The parts of adb's shell protocol: one byte that says which, four for the length, the bytes. */
const STDIN = 0, STDOUT = 1, STDERR = 2, EXIT = 3, CLOSE_STDIN = 4;

function packet(command: string, a: number, b: number, body: Buffer = Buffer.alloc(0)): Buffer {
  const head = Buffer.alloc(24);
  head.write(command, 0, 'latin1');
  head.writeUInt32LE(a, 4); head.writeUInt32LE(b, 8); head.writeUInt32LE(body.length, 12);
  head.writeUInt32LE(body.reduce((sum, byte) => sum + byte, 0), 16);
  head.writeInt32LE(~head.readInt32LE(0), 20);
  return Buffer.concat([head, body]);
}
const part = (id: number, body: Buffer): Buffer => { const head = Buffer.alloc(5); head[0] = id; head.writeUInt32LE(body.length, 1); return Buffer.concat([head, body]); };

function device(socket: Socket): void {
  let rest = Buffer.alloc(0), shell = Buffer.alloc(0), host = 0, busy = false, ended = false;
  const waiting: Buffer[] = [];
  const next = () => { const body = busy ? undefined : waiting.shift(); if (body) { busy = true; socket.write(packet('WRTE', 1, host, body)); } };
  const say = (id: number, body: Buffer) => { waiting.push(part(id, body)); next(); };
  const hear = () => {
    while (shell.length >= 5 && shell.length >= 5 + shell.readUInt32LE(1)) {
      const id = shell[0], body = Buffer.from(shell.subarray(5, 5 + shell.readUInt32LE(1)));
      shell = shell.subarray(5 + body.length);
      if (id === STDIN) say(STDOUT, body);
      if (id === CLOSE_STDIN) { ended = true; say(EXIT, Buffer.from([0])); }
    }
  };
  socket.on('error', () => undefined);
  socket.on('data', (data: Buffer) => {
    rest = Buffer.concat([rest, data]);
    while (rest.length >= 24 && rest.length >= 24 + rest.readUInt32LE(12)) {
      const command = rest.toString('latin1', 0, 4), from = rest.readUInt32LE(4);
      const body = Buffer.from(rest.subarray(24, 24 + rest.readUInt32LE(12)));
      rest = rest.subarray(24 + body.length);
      if (command === 'CNXN') socket.write(packet('CNXN', 0x01000001, 1024 * 1024, Buffer.from('device::ro.product.name=test;ro.product.model=Test;ro.product.device=test;features=cmd,shell_v2')));
      else if (command === 'OPEN') {
        host = from; busy = false; ended = false; waiting.length = 0; shell = Buffer.alloc(0);
        socket.write(packet('OKAY', 1, host));
        say(STDERR, Buffer.from('ready\n'));
      } else if (command === 'WRTE') { socket.write(packet('OKAY', 1, host)); shell = Buffer.concat([shell, body]); hear(); }
      else if (command === 'OKAY') { busy = false; if (ended && !waiting.length) socket.write(packet('CLSE', 1, host)); next(); }
    }
  });
}

const listening = (server: Server): Promise<number> => new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)); });

/** The app's own ADB driver on that server and device. This process then uses that server alone. */
async function pipePhone(): Promise<{ phone: AdbPhone; serial: string; stop(): Promise<void> }> {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wf-'));
  const free = createServer();
  const port = await listening(free);
  await new Promise((resolve) => { free.close(resolve); });
  Object.assign(process.env, { ANDROID_USER_HOME: folder, ANDROID_ADB_SERVER_PORT: String(port), ADB_MDNS_AUTO_CONNECT: '0', ADB_LOCAL_TRANSPORT_MAX_PORT: '5554' });
  const sockets = new Set<Socket>();
  const server = createServer((socket) => { sockets.add(socket); device(socket); });
  const serial = `127.0.0.1:${await listening(server)}`;
  await run(adbHere, ['--one-device', serial, 'start-server']);
  await run(adbHere, ['connect', serial]);
  const start = (input: SpawnInput): Lease => {
    const child = spawn(input.command, input.args, { stdio: (input.stdio ?? ['pipe', 'pipe', 'pipe']) as never, windowsHide: true });
    const exited = new Promise<number | null>((resolve) => { child.once('exit', resolve); child.once('error', () => resolve(null)); });
    return { child, exited, touch() {}, release: async () => { child.kill(); await exited; }, releaseAfter: async () => { await exited; } } as unknown as Lease;
  };
  const phone = new AdbPhone({ log: new MemoryLogger(), supervisor: { spawn: start }, finder: { find: async () => ({ command: adbHere, prefixArgs: [], path: adbHere }) } } as never);
  return { phone, serial, stop: async () => {
    phone.stop();
    await run(adbHere, ['kill-server']).catch(() => undefined);
    for (const socket of sockets) socket.destroy();
    server.close();
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } };
}

// AUTARK_ADB_PIPE_TEST: where adb has to be there (build.yml), a missing one fails instead of skipping.
test('every byte of a call reaches the phone and comes back the same', { skip: !adbHere && !process.env.AUTARK_ADB_PIPE_TEST && 'no adb here', timeout: 60_000 }, async (t) => {
  const { phone, serial, stop } = await pipePhone();
  t.after(stop);
  const { child, exited } = await phone.shellPipe(serial, 'echo');
  const sent = Buffer.concat([Buffer.from(Array.from({ length: 256 }, (_, byte) => byte)), Buffer.from('\r\n\n\r\x1a')]);
  const back: Buffer[] = [];
  let said = '';
  child.stdout!.on('data', (chunk: Buffer) => { back.push(chunk); });
  child.stderr!.on('data', (chunk: Buffer) => { said += String(chunk); });
  child.stdin!.write(sent);
  child.stdin!.end(sent);
  assert.equal(await exited, 0);
  assert.deepEqual(Buffer.concat(back), Buffer.concat([sent, sent]));
  assert.equal(said, 'ready\n');
});
