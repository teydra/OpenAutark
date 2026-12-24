// adb's server as a real process: whether it answers, which process holds its port, and ending exactly that one (adb-server.ts). The
// server here is Node under the name adb, on a free port of its own; the real one (5037) and the phones on it are never touched.
// Runs on Windows and Linux; macOS is read from lsof's words.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, linkSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { AdbPhone } from '../../../src/runtime/phone/adb.ts';
import { adbServerAt } from '../../../src/runtime/phone/adb-exec.ts';
import { adbServer, askServer, isAdb, listeningInodes, parseLsof, parseWindowsHolder } from '../../../src/runtime/phone/adb-server.ts';
import { Supervisor } from '../../../src/runtime/system/supervisor.ts';
import { MemoryLogger } from '../fakes.ts';
import { AWAKE, CABLE, WAITS } from './adb-server-fakes.ts';

const REAL = { skip: process.platform !== 'win32' && process.platform !== 'linux', timeout: 120_000 };
/** argv: the port (0: a free one), and whether it answers. */
const SERVER = `const s = require('net').createServer((c) => { c.on('error', () => {}); if (process.argv[2] === 'answers') c.on('data', () => c.end('OKAY00040029')); });
s.listen(Number(process.argv[1]), '127.0.0.1', () => console.log(s.address().port));`;

/** Node under another name in a folder of its own. */
function programs(t: TestContext) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'autark-adb-server-'));
  const running = new Set<ChildProcess>();
  t.after(async () => {
    await Promise.all([...running].map((child) => new Promise<void>((resolve) => { if (child.exitCode !== null || child.signalCode !== null) return resolve(); child.once('exit', () => resolve()); child.kill('SIGKILL'); })));
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const named = (name: string): string => {
    const file = path.join(folder, process.platform === 'win32' ? `${name}.exe` : name);
    try { linkSync(process.execPath, file); } catch { copyFileSync(process.execPath, file); } // another drive, or not ours to link
    return file;
  };
  const serve = async (file: string, does: 'hangs' | 'answers', port = 0): Promise<{ port: number; child: ChildProcess; gone: Promise<void> }> => {
    const child = spawn(file, ['-e', SERVER, String(port), does], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
    running.add(child);
    const gone = new Promise<void>((resolve) => { child.once('exit', () => { running.delete(child); resolve(); }); });
    const said = await new Promise<string>((resolve, reject) => { child.once('error', reject); child.once('exit', (code) => reject(new Error(`exit ${code}`))); child.stdout!.once('data', (data: Buffer) => resolve(String(data))); });
    return { port: Number(said), child, gone };
  };
  return { named, serve };
}

const envOf = (port: number): NodeJS.ProcessEnv => ({ ANDROID_ADB_SERVER_PORT: String(port) });

test('a server\'s answer, its silence and its absence are three things; another program\'s words are no answer', async () => {
  const says = async (serve: Parameters<typeof createServer>[1], ms = 1_000) => {
    const server = createServer(serve as never);
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    const at = { host: '127.0.0.1', port: (server.address() as AddressInfo).port };
    const said = await askServer(at, ms);
    await new Promise<void>((resolve) => { server.close(() => resolve()); });
    return { said, at };
  };
  const answering = (words: string, after = 0) => ((socket: import('node:net').Socket) => {
    socket.on('error', () => undefined);
    socket.on('data', (data: Buffer) => { assert.equal(String(data), '000chost:version'); setTimeout(() => socket.end(words), after); });
  }) as never;
  assert.equal((await says(answering('OKAY00040029'))).said, 'answers');
  assert.equal((await says(answering('OKAY00040029', 300))).said, 'answers', 'slow is not hung');
  assert.equal((await says(answering('FAIL0007unknown'))).said, 'answers');
  assert.equal((await says(answering('HTTP/1.1 400 Bad Request\r\n\r\n'))).said, 'silent');
  assert.equal((await says(((socket: import('node:net').Socket) => { socket.on('error', () => undefined); socket.on('data', () => undefined); }) as never, 150)).said, 'silent');
  const { at } = await says(answering('OKAY00040029'));
  assert.equal(await askServer(at, 1_000), 'none', 'nobody is there any more');
});

test('a standstill of this process is not the silence of the server; a server that hangs stays silent after one too', REAL, async (t) => {
  const { serve } = programs(t);
  const [well, hung] = await Promise.all([serve(process.execPath, 'answers'), serve(process.execPath, 'hangs')]);
  const standstill = (ms: number) => { const until = performance.now() + ms; while (performance.now() < until) { /* nothing is read meanwhile */ } };
  const says = async (port: number, standstills: number) => {
    const asked = askServer({ host: '127.0.0.1', port }, 300);
    for (let n = 0; n < standstills; n++) { standstill(600); await new Promise<void>((resolve) => { setImmediate(resolve); }); }
    return asked;
  };
  assert.equal(await says(well.port, 1), 'answers', 'it answered long before the timer ran');
  assert.equal(await says(well.port, 3), 'answers');
  assert.equal(await says(hung.port, 1), 'silent');
  assert.equal(await says(hung.port, 12), 'silent', 'it does not wait for ever');
});

test('real processes: the adb that holds the port is found and ended, and nothing else', REAL, async (t) => {
  const { named, serve } = programs(t);
  const supervisor = new Supervisor({ log: { warn: () => {} } });
  const adb = named('adb');
  const [hung, other, stranger] = await Promise.all([serve(adb, 'hangs'), serve(adb, 'answers'), serve(process.execPath, 'hangs')]);

  const server = adbServer(supervisor, envOf(hung.port));
  assert.equal(server.where, `port ${hung.port}`);
  assert.equal(await server.says(300), 'silent');
  const holder = await server.holder();
  assert.equal(holder?.pid, hung.child.pid);
  assert.ok(isAdb(holder!), holder!.name);
  assert.equal(await server.end(holder!), true);
  await hung.gone;
  assert.equal(await server.says(1_000), 'none');
  assert.equal(await server.holder(), undefined);
  assert.equal(await adbServer(supervisor, envOf(other.port)).says(5_000), 'answers', 'an adb on another port lives on');

  const foreign = adbServer(supervisor, envOf(stranger.port));
  const program = await foreign.holder();
  assert.equal(program?.pid, stranger.child.pid);
  assert.equal(isAdb(program!), false);
  assert.equal(await foreign.end(program!), false);
  assert.equal(await foreign.says(300), 'silent', 'it still runs');
});

test('real processes: a phone step meets a hung adb and comes through on a fresh one', REAL, async (t) => {
  const { named, serve } = programs(t);
  const adb = named('adb');
  const hung = await serve(adb, 'hangs');
  let fresh: Awaited<ReturnType<typeof serve>> | undefined;
  let starts = 0;
  const server = adbServer(new Supervisor({ log: { warn: () => {} } }), envOf(hung.port));
  const phone = new AdbPhone({
    log: new MemoryLogger(), server, repairWaits: { ...WAITS, answer: 400, gone: 10_000 }, finder: { find: async () => ({ command: adb, prefixArgs: [], path: adb }) },
    timers: { set: (fn, ms) => setTimeout(fn, ms), clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) },
    // The client: as long as the server is silent it waits, until it is ended.
    exec: async (_command, args, options) => {
      if (args[0] === 'start-server') { starts++; fresh = await serve(adb, 'answers', hung.port); }
      else if (await server.says(300) !== 'answers') await new Promise((_resolve, reject) => { options.signal?.addEventListener('abort', () => reject(new Error('ended')), { once: true }); });
      return { code: 0, stdout: Buffer.from(args[0] === 'devices' ? `List of devices attached\n${CABLE} device transport_id:1\n` : AWAKE), stderr: '' };
    },
  });
  t.after(() => phone.stop());
  assert.equal((await phone.state(CABLE)).serial, CABLE);
  await hung.gone;
  assert.equal(starts, 1);
  assert.equal(fresh!.child.exitCode, null, 'the fresh one is left alone');
});

test('who holds the port, from the words of each system', () => {
  assert.deepEqual(parseWindowsHolder('4711 1766500000000 127.0.0.1 adb\r\n'), { pid: 4711, created: 1766500000000, name: 'adb' });
  assert.deepEqual(parseWindowsHolder('12 5 0.0.0.0 other\r\n4711 6 127.0.0.1 adb\r\n')?.pid, 4711, 'the one that names 127.0.0.1 is asked there');
  assert.equal(parseWindowsHolder('12 5 192.0.2.4 other\r\n'), undefined, 'at another address it is not the server adb asks');
  assert.equal(parseWindowsHolder(''), undefined);
  assert.deepEqual(parseLsof('p4711\ncadb\n'), { pid: 4711, name: 'adb' });
  assert.equal(parseLsof(''), undefined);
  const table = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n'
    + '   0: 0100007F:13AD 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 5551 1\n'
    + '   1: 0100007F:13AD 0100007F:C001 01 00000000:00000000 00:00000000 00000000  1000        0 5552 1\n'
    + '   2: 0A01A8C0:13AD 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 5553 1\n';
  assert.deepEqual(listeningInodes(table, 5037), ['5551'], 'who listens there, not who is connected or at another address');
  assert.deepEqual(['adb', 'adb.exe', 'ADB.EXE', 'node', 'adbd', 'my-adb.exe'].map((name) => isAdb({ pid: 1, name })), [true, true, true, false, false, false]);
});

test('where the server is: its own port, the usual one, or on a phone its file', () => {
  assert.deepEqual(adbServerAt({}), { host: '127.0.0.1', port: 5037 });
  assert.deepEqual(adbServerAt({ ANDROID_ADB_SERVER_PORT: '6001' }), { host: '127.0.0.1', port: 6001 });
  assert.deepEqual(adbServerAt({ ADB_SERVER_SOCKET: 'localfilesystem:/data/x/adb.sock' }), { path: '/data/x/adb.sock' });
});
