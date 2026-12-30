// The meeting server without a name lookup (relay-dial.ts, relay-address.ts): a name server that does not answer made this
// PC look off to every other device, although the server's addresses answered. The real RelayClient against the real server
// (services/remote-relay) behind TLS on loopback; only the lookup is injected.
// Owns: these assertions only.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net, { type AddressInfo, type LookupFunction } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { WebSocketServer, type WebSocket } from 'ws';
import { generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { LOOKUP_PATIENT_MS, LOOKUP_WAIT_MS, RELAY_ADDRESS_FILE, RelayAddresses } from '../../../src/runtime/devices/relay-address.ts';
import { RelayClient } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import { relayAddressFile, type RelayAddressFile } from '../../../src/runtime/devices/rendezvous/relay-dial.ts';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { certFor, trusted } from './test-cert.ts';
import { makePc, startRelay, stopAll, until, type RelayHandle } from './rig.ts';

const HOST = 'relay.test';
const DAY = 24 * 60 * 60_000;
const NOT_FOUND = 'The meeting server is not reachable (ENOTFOUND)';
const TOLD = 'info the name lookup of the meeting server gave nothing: connecting to its last address';
const pair = certFor(HOST);
let untrust = () => {};
let relay: RelayHandle;
let front: Front;

/** TLS on loopback before a plain server, as a host's front does it; `names`: the host each connection asked for. */
interface Front { port: number; names: string[]; close(): Promise<void> }
async function tlsFront(target: number, cert = pair, port = 0, host = '127.0.0.1'): Promise<Front> {
  const names: string[] = [];
  const open = new Set<net.Socket>();
  const server = tls.createServer({ cert: cert.cert, key: cert.key, SNICallback: (name, done) => { names.push(name); done(null); } }, (socket) => {
    const inner = net.connect(target, '127.0.0.1');
    for (const [one, other] of [[socket, inner], [inner, socket]] as const) {
      open.add(one);
      one.on('error', () => other.destroy());
      one.on('close', () => other.destroy());
      one.pipe(other);
    }
  });
  server.on('tlsClientError', () => undefined); // a client that refuses the certificate
  await new Promise<void>((resolve) => server.listen(port, host, resolve));
  return {
    port: (server.address() as AddressInfo).port, names,
    close: () => new Promise<void>((resolve) => { for (const socket of open) socket.destroy(); server.close(() => resolve()); }),
  };
}

before(async () => {
  for (const name of Object.keys(process.env)) if (/^(https?|all|no)_proxy$/i.test(name)) delete process.env[name];
  untrust = trusted(pair);
  relay = await startRelay();
  front = await tlsFront(relay.port);
});
after(async () => { untrust(); await front.close(); await relay.close(); });

type Answer = Parameters<LookupFunction>[2];
const fails: LookupFunction = (hostname, _options, done) => { setImmediate(() => done(Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }), '', 4)); };
const answers: LookupFunction = (_hostname, options, done) => { setImmediate(() => (options.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4))); };
const kept = (host: string, addresses: unknown) => JSON.stringify({ v: 1, host, addresses, at: Date.now() });

/** A RelayClient whose address file holds `text` and whose lookup is `lookup`; `asked`: the hosts looked up. */
function rig(text: string, lookup: LookupFunction): { pc: RelayClient; lines: string[]; file: { text: string; writes: number }; asked: string[] } {
  const lines: string[] = [];
  const asked: string[] = [];
  const put = (level: string) => (message: string, fields?: unknown) => { lines.push(`${level} ${message}${fields ? ` ${JSON.stringify(fields)}` : ''}`); };
  const file = { text, writes: 0 };
  const addresses: RelayAddressFile = {
    read: () => file.text, write: (next) => { file.text = next; file.writes++; },
    lookup: (hostname, options, done) => { asked.push(hostname); lookup(hostname, options, done); },
  };
  const keys = generateEd25519();
  const pc = new RelayClient({
    identity: { publicKey: rawPublic(keys.publicKey), sign: (data: Uint8Array) => signEd25519(keys.privateKey, data) },
    log: { debug: put('debug'), info: put('info'), warn: put('warn'), error: put('error') } as Logger, random: () => 0.5, addresses,
    events: { changed: () => undefined, presence: () => undefined, incoming: () => undefined, pair: async () => ({ ok: true }) },
  });
  return { pc, lines, file, asked };
}
const connected = (pc: RelayClient) => until(() => pc.state().status, (status) => status === 'connected', 'connected');
const refused = (pc: RelayClient) => until(() => pc.state(), (state) => state.status === 'error', 'the error');

test('the lookup fails: connected by the address that worked last, said once per outage and without the address', async () => {
  const { pc, lines, file } = rig(kept(HOST, ['127.0.0.1']), fails);
  try {
    pc.configure(`wss://${HOST}:${front.port}`);
    await connected(pc);
    assert.equal(front.names.at(-1), HOST, 'TLS asks for the host, not for the address');
    pc.renew(); // the same outage: the next connection says nothing new
    await until(() => pc.state().status, (status) => status !== 'connected', 'the end of the first connection');
    await connected(pc);
    assert.deepEqual(lines.filter((line) => line.includes('name lookup')), [TOLD]);
    assert.ok(!lines.join('\n').includes('127.0.0.1'));
    assert.equal(file.writes, 0, 'the file said so already');
  } finally { pc.stop(); }
});

test('the lookup hangs: connected within about 3 s, and its late answer does no harm', async () => {
  const late: Array<() => void> = [];
  const { pc, file } = rig(kept(HOST, ['127.0.0.1']), (_hostname, options, done: Answer) => {
    late.push(() => (options.all ? done(null, [{ address: '192.0.2.1', family: 4 }]) : done(null, '192.0.2.1', 4)));
  });
  try {
    const from = Date.now();
    pc.configure(`wss://${HOST}:${front.port}`);
    await connected(pc);
    assert.ok(Date.now() - from < 3_500, `took ${Date.now() - from} ms`);
    for (const answer of late) answer();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(pc.state().status, 'connected');
    assert.equal(file.writes, 0);
  } finally { pc.stop(); }
});

test('no file, another host\'s or a broken one: the error of the lookup, and no connection', async () => {
  const none = [
    '', kept('other.test', ['127.0.0.1']), '{"v":1,"host":"relay.test","addr', 'null', '[]',
    kept(HOST, '127.0.0.1'), kept(HOST, ['localhost', 7, null]), JSON.stringify({ v: 2, host: HOST, addresses: ['127.0.0.1'] }),
  ];
  const seen = front.names.length;
  for (const text of none) {
    const { pc, lines, file } = rig(text, fails);
    try {
      pc.configure(`wss://${HOST}:${front.port}`);
      assert.equal((await refused(pc)).error, NOT_FOUND, text);
      assert.ok(!lines.includes(TOLD), text);
      assert.equal(file.text, text);
    } finally { pc.stop(); }
  }
  assert.equal(front.names.length, seen);
});

test('an address whose certificate is not the host\'s is refused', async () => {
  const text = kept('other.test', ['127.0.0.1']);
  const { pc, file } = rig(text, fails);
  try {
    pc.configure(`wss://other.test:${front.port}`);
    assert.equal((await refused(pc)).error, 'The meeting server is not reachable');
    assert.equal(front.names.at(-1), 'other.test', 'the kept address was tried');
    assert.equal(relay.stats().connections, 0);
    assert.equal(file.text, text);
  } finally { pc.stop(); }
});

// macOS has only 127.0.0.1 on loopback
test('the first kept address is someone else\'s by now: refused, and the next attempt gets through by the second', { skip: process.platform === 'darwin' }, async () => {
  const other = await tlsFront(relay.port, certFor('other.test'), front.port, '127.0.0.2');
  const { pc, file } = rig(kept(HOST, ['127.0.0.2', '127.0.0.1']), fails);
  try {
    pc.configure(`wss://${HOST}:${front.port}`);
    assert.equal((await refused(pc)).error, 'The meeting server is not reachable');
    assert.equal(other.names.at(-1), HOST, 'the stranger was asked first');
    await connected(pc);
    assert.equal(file.writes, 0);
  } finally { pc.stop(); await other.close(); }
});

test('the address is kept once the server said ready, not when the socket opened', async () => {
  const plain = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((resolve) => plain.once('listening', resolve));
  const own = await tlsFront((plain.address() as AddressInfo).port);
  const { pc, file } = rig('', answers);
  try {
    let server: WebSocket | undefined;
    let heard = false;
    plain.once('connection', (socket) => { server = socket; socket.once('pong', () => { heard = true; }); socket.ping(); });
    pc.configure(`wss://${HOST}:${own.port}`);
    await until(() => heard, Boolean, 'the socket open on both sides');
    assert.equal(file.writes, 0);
    server!.send(JSON.stringify({ t: 'ready', directOnly: true, online: [] }));
    await connected(pc);
    assert.equal(file.writes, 1);
    const { at, ...rest } = JSON.parse(file.text) as { at: number };
    assert.deepEqual(rest, { v: 1, host: HOST, addresses: ['127.0.0.1'] });
    assert.ok(Math.abs(Date.now() - at) < 60_000);
  } finally { pc.stop(); await own.close(); plain.close(); }
});

test('with a proxy from the environment, and for a plain ws:// server, nothing changes', async () => {
  const targets: string[] = [];
  const proxy = http.createServer().on('connect', (req: http.IncomingMessage, client: net.Socket) => {
    targets.push(String(req.url));
    const inner = net.connect(front.port, '127.0.0.1', () => { client.write('HTTP/1.1 200 Connection Established\r\n\r\n'); inner.pipe(client).pipe(inner); });
    inner.on('error', () => client.destroy()).on('close', () => client.destroy());
    client.on('error', () => inner.destroy()).on('close', () => inner.destroy());
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  const cloud = rig('', fails);
  process.env.HTTPS_PROXY = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  try {
    cloud.pc.configure(`wss://${HOST}:${front.port}`);
    await connected(cloud.pc);
    assert.deepEqual(targets, [`${HOST}:${front.port}`], 'the proxy looks the name up');
  } finally { cloud.pc.stop(); delete process.env.HTTPS_PROXY; proxy.close(); }
  const local = rig(kept('localhost', ['192.0.2.1']), fails);
  try {
    local.pc.configure(`ws://localhost:${relay.port}`);
    await connected(local.pc);
  } finally { local.pc.stop(); }
  assert.deepEqual([cloud.asked, local.asked], [[], []]);
  assert.deepEqual([cloud.file.text, local.file.writes], ['', 0], 'the proxy\'s address is not the server\'s');
});

test('the meeting service hands the file to its connection', async () => {
  let text = '';
  const pc = await makePc('Kept', `wss://${HOST}:${front.port}`, { addresses: { read: () => text, write: (next) => { text = next; }, lookup: answers } });
  try {
    pc.meeting.start();
    await until(() => pc.meeting.relay.state().status, (status) => status === 'connected', 'connected');
    assert.deepEqual((JSON.parse(text) as { addresses: string[] }).addresses, ['127.0.0.1']);
  } finally { stopAll([pc]); }
});

test('relay-address.json: whole in the data folder, no text when missing, no throw when it cannot be written', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'relay-address-'));
  try {
    const file = relayAddressFile(dir);
    assert.equal(file.read(), '');
    writeFileSync(path.join(dir, RELAY_ADDRESS_FILE), 'old');
    file.write('new');
    assert.equal(readFileSync(path.join(dir, RELAY_ADDRESS_FILE), 'utf8'), 'new');
    assert.equal(file.read(), 'new');
    assert.deepEqual(readdirSync(dir), [RELAY_ADDRESS_FILE]);
    const nowhere = relayAddressFile(path.join(dir, 'gone'));
    nowhere.write('new');
    assert.equal(nowhere.read(), '');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an entry older than a day is written again; an older lookup\'s late answer is no address of the new host', () => {
  let now = 10 * DAY;
  let text = '';
  const waiting = new Map<string, Answer>();
  const addresses = new RelayAddresses({ read: () => text, write: (next) => { text = next; }, now: () => now, lookup: (hostname, _options, done) => { waiting.set(hostname, done); } });
  const at = () => (JSON.parse(text) as { at: number }).at;
  addresses.worked(`wss://${HOST}`, '192.0.2.2');
  now += DAY - 1;
  addresses.worked(`wss://${HOST}`, '192.0.2.2');
  assert.equal(at(), 10 * DAY);
  now += 1;
  addresses.worked(`wss://${HOST}`, '192.0.2.2');
  assert.equal(at(), 11 * DAY);

  addresses.lookup('old.test', { all: true }, () => undefined);
  addresses.lookup('new.test', { all: true }, () => undefined);
  waiting.get('new.test')!(null, [{ address: '192.0.2.3', family: 4 }]);
  waiting.get('old.test')!(null, [{ address: '192.0.2.9', family: 4 }]);
  addresses.worked('wss://new.test', '192.0.2.3');
  assert.deepEqual((JSON.parse(text) as { addresses: string[] }).addresses, ['192.0.2.3']);
});

test('a lookup that hangs: the last address after 2 s; did that not work, the next lookup gets 8 s, so a server that moved is found', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let text = kept(HOST, ['192.0.2.1']);
  let answer: Answer = () => undefined;
  const addresses = new RelayAddresses({ read: () => text, write: (next) => { text = next; }, lookup: (_hostname, _options, done) => { answer = done; } });
  const dial = () => {
    const got: string[] = [];
    addresses.lookup(HOST, { all: true }, (_error, found) => { got.push((found as Array<{ address: string }>).map((one) => one.address).join()); });
    return got;
  };
  const first = dial();
  t.mock.timers.tick(LOOKUP_WAIT_MS - 1);
  assert.deepEqual(first, []);
  t.mock.timers.tick(1);
  answer(null, [{ address: '192.0.2.7', family: 4 }]);
  assert.deepEqual(first, ['192.0.2.1'], 'one answer; a later one changes nothing');

  const second = dial(); // nothing answered at the last address
  t.mock.timers.tick(LOOKUP_PATIENT_MS - 1);
  assert.deepEqual(second, []);
  answer(null, [{ address: '192.0.2.7', family: 4 }]);
  t.mock.timers.tick(LOOKUP_PATIENT_MS);
  assert.deepEqual(second, ['192.0.2.7']);
  addresses.worked(`wss://${HOST}`, '192.0.2.7');
  assert.deepEqual((JSON.parse(text) as { addresses: string[] }).addresses, ['192.0.2.7'], 'the old address is gone');

  const third = dial();
  t.mock.timers.tick(LOOKUP_WAIT_MS);
  assert.deepEqual(third, ['192.0.2.7'], 'after a good connection it is 2 s again');
});
