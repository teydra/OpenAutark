// The meeting relay's sockets and its own process (runtime/calls/relay/sockets.ts, relay-main.ts), on 127.0.0.1 only: UDP
// and TCP clients reach each other through it, a listener beside it on this PC never hears a byte, lines that are no TURN
// or do not log in are closed, and the process opens, serves and ends with its parent.
// Owns: these assertions only.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createSocket, type Socket as UdpSocket } from 'node:dgram';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { listen } from '../../../../src/runtime/calls/relay/sockets.ts';
import { ATTR, METHOD, build, errorOf, loginKey, parse, readAddress, text, type Address, type Attribute } from '../../../../src/runtime/calls/relay/stun.ts';
import { Relay } from '../../../../src/runtime/calls/relay/turn.ts';
import { TRANSPORT_UDP, carried, peerAttribute } from './turn-client.ts';

const HOST = '127.0.0.1';
const PORT = 41_000 + (process.pid % 2000) * 10;
const closing: Array<() => void> = [];
after(() => { for (const close of closing.splice(0)) close(); });

/** A TURN client on a real socket. */
class Wire {
  readonly packets: Buffer[] = [];
  relayed!: Address;
  closed = false;
  private readonly user: string;
  private readonly key: Buffer;
  private nonce = '';
  private udp?: UdpSocket;
  private tcp?: Socket;
  private rest = Buffer.alloc(0);
  private wake: () => void = () => undefined;

  constructor(user: string, word: string) { this.user = user; this.key = loginKey(user, 'autark', word); }

  async open(port: number, tcp: boolean): Promise<this> {
    if (tcp) {
      const socket = this.tcp = connect(port, HOST);
      socket.on('data', (data) => {
        this.rest = Buffer.concat([this.rest, data]);
        while (this.rest.length >= 4) {
          const length = this.rest.readUInt16BE(2);
          const size = this.rest[0] >> 6 === 1 ? 4 + ((length + 3) & ~3) : 20 + length;
          if (this.rest.length < size) break;
          this.got(Buffer.from(this.rest.subarray(0, size)));
          this.rest = this.rest.subarray(size);
        }
      });
      socket.on('error', () => undefined);
      socket.on('close', () => { this.closed = true; this.wake(); });
      await new Promise((resolve) => { socket.once('connect', resolve); socket.once('close', resolve); });
      closing.push(() => socket.destroy());
    } else {
      const socket = this.udp = createSocket('udp4');
      socket.on('message', (data) => this.got(data));
      await new Promise<void>((resolve) => socket.connect(port, HOST, resolve));
      closing.push(() => { try { socket.close(); } catch { /* closed */ } });
    }
    return this;
  }
  private got(data: Buffer): void { this.packets.push(data); this.wake(); }
  write(data: Buffer): void { if (this.tcp) this.tcp.write(data); else this.udp!.send(data); }

  /** The next packet, or undefined after `ms`. */
  async next(ms = 3000): Promise<Buffer | undefined> {
    const end = Date.now() + ms;
    while (!this.packets.length && !this.closed && Date.now() < end) {
      await new Promise<void>((resolve) => { const timer = setTimeout(resolve, end - Date.now()); this.wake = () => { clearTimeout(timer); resolve(); }; });
    }
    return this.packets.shift();
  }
  async ask(method: number, make: (id: Buffer) => Attribute[]): Promise<number> {
    const id = randomBytes(12);
    const login: Attribute[] = this.nonce ? [[ATTR.username, text(this.user)], [ATTR.realm, text('autark')], [ATTR.nonce, text(this.nonce)]] : [];
    this.write(build('request', method, id, [...make(id), ...login], this.nonce ? this.key : undefined));
    const message = parse((await this.next())!)!;
    const nonce = message.attrs.get(ATTR.nonce);
    if (nonce) this.nonce = nonce.toString('latin1');
    const relayed = message.attrs.get(ATTR.relayed);
    if (relayed) this.relayed = readAddress(relayed, message.id)!;
    return errorOf(message);
  }
  async login(): Promise<this> {
    assert.equal(await this.ask(METHOD.allocate, () => [TRANSPORT_UDP]), 401);
    assert.equal(await this.ask(METHOD.allocate, () => [TRANSPORT_UDP]), 0);
    return this;
  }
  bind(number: number, to: Address): Promise<number> { return this.ask(METHOD.channel, (id) => [[ATTR.channel, Buffer.from([number >> 8, number & 255, 0, 0])], peerAttribute(to.ip, to.port, id)]); }
  channel(number: number, data: string): void {
    const bytes = Buffer.alloc(4 + ((Buffer.byteLength(data) + 3) & ~3));
    bytes.writeUInt16BE(number, 0);
    bytes.writeUInt16BE(Buffer.byteLength(data), 2);
    bytes.write(data, 4);
    this.write(bytes);
  }
}

async function relayHere(shift: number) {
  const relay = new Relay();
  relay.hold('m', [{ name: 'a', word: 'wa' }, { name: 'b', word: 'wb' }]);
  const open = await listen(relay, { addresses: [HOST], port: PORT + shift });
  closing.push(() => open.stop());
  return { relay, open };
}

for (const [one, two] of [[false, false], [true, true], [false, true]]) {
  test(`through real sockets, relay to relay: ${one ? 'TCP' : 'UDP'} and ${two ? 'TCP' : 'UDP'}`, async () => {
    const { open, relay } = await relayHere(0);
    const a = await (await new Wire('a', 'wa').open(open.port, one)).login();
    const b = await (await new Wire('b', 'wb').open(open.port, two)).login();
    assert.deepEqual([await a.bind(0x4001, b.relayed), await b.bind(0x4002, a.relayed)], [0, 0]);
    for (const word of ['x', 'hello', 'a longer line of sound']) {
      a.channel(0x4001, word);
      assert.deepEqual(carried((await b.next())!), { data: word, from: '#4002' });
      b.channel(0x4002, word);
      assert.deepEqual(carried((await a.next())!), { data: word, from: '#4001' });
    }
    assert.equal(relay.use().packets, 6);
    open.stop();
  });
}

test('a service on this PC never hears from a logged-in client, whatever address he names', async () => {
  const { open } = await relayHere(20);
  let heard = 0;
  const udp = createSocket('udp4');
  udp.on('message', () => { heard++; });
  await new Promise<void>((resolve) => udp.bind(0, '0.0.0.0', resolve));
  const tcp = createServer(() => { heard++; });
  await new Promise<void>((resolve) => tcp.listen(0, '0.0.0.0', resolve));
  closing.push(() => udp.close(), () => tcp.close());
  const a = await (await new Wire('a', 'wa').open(open.port, false)).login();
  for (const port of [udp.address().port, (tcp.address() as AddressInfo).port]) {
    for (const ip of ['127.0.0.1', '0.0.0.0', '127.0.0.2']) {
      assert.equal(await a.ask(METHOD.permission, (id) => [peerAttribute(ip, port, id)]), 403);
      assert.equal(await a.bind(0x4001, { family: 4, ip, port }), 403);
      const id = randomBytes(12);
      a.write(build('indication', METHOD.send, id, [peerAttribute(ip, port, id), [ATTR.data, Buffer.from('GET / HTTP/1.0\r\n\r\n')]]));
      a.channel(0x4001, 'GET / HTTP/1.0\r\n\r\n');
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(heard, 0);
  open.stop();
});

test('a TCP line that is no TURN is closed at once, one packet in pieces is read', async () => {
  const { open } = await relayHere(30);
  for (const bytes of [Buffer.from('GET / HTTP/1.1\r\n\r\n'), Buffer.from('16030100c8010000c40303', 'hex'), Buffer.from([0, 3, 0xff, 0xfc]), Buffer.from([0x40, 1, 0, 0])]) {
    const line = await new Wire('a', 'wa').open(open.port, true);
    line.write(bytes);
    assert.equal(await line.next(), undefined);
    assert.equal(line.closed, true, bytes.toString('hex'));
  }
  const line = await new Wire('a', 'wa').open(open.port, true);
  const question = build('request', METHOD.binding, randomBytes(12), []);
  for (const byte of question) { line.write(Buffer.from([byte])); await new Promise((resolve) => setTimeout(resolve, 2)); }
  assert.equal(readAddress(parse((await line.next())!)!.attrs.get(ATTR.mapped)!, question.subarray(8))?.ip, HOST);
  open.stop();
});

test('a line that does not log in is closed after ten seconds, and a hundred from one address are too many', { timeout: 30_000 }, async () => {
  const { open } = await relayHere(40);
  const logged = await (await new Wire('b', 'wb').open(open.port, true)).login();
  const lines = await Promise.all(Array.from({ length: 100 }, () => new Wire('a', 'wa').open(open.port, true)));
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(open.lines(), 65);
  await new Promise((resolve) => setTimeout(resolve, 12_500));
  assert.equal(open.lines(), 1);
  assert.equal(lines.every((line) => line.closed), true);
  assert.equal(logged.closed, false);
  open.stop();
});

test('a taken port: the next one; an address this PC does not have: left out, or an error when it is the only one', async () => {
  const first = await relayHere(60);
  const second = await relayHere(60);
  assert.equal(second.open.port, first.open.port + 1);
  first.open.stop();
  second.open.stop();
  const both = await listen(new Relay(), { addresses: ['192.0.2.200', HOST], port: PORT + 70 });
  assert.deepEqual(both.addresses, [HOST]);
  both.stop();
  await assert.rejects(listen(new Relay(), { addresses: ['192.0.2.200'], port: PORT + 80 }), { code: 'EADDRNOTAVAIL' });
});

test('its own process: opens on order, tells who logged in, puts out, and ends when its parent lets go', { timeout: 30_000 }, async () => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../../../../src/runtime/calls/relay/relay-main.ts', import.meta.url))], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  closing.push(() => child.kill());
  const news: Array<Record<string, unknown>> = [];
  let wake = () => undefined as void;
  createInterface({ input: child.stdout }).on('line', (line) => { news.push(JSON.parse(line) as Record<string, unknown>); wake(); });
  const heard = async (at: string) => { for (;;) { const found = news.findIndex((entry) => entry.at === at); if (found >= 0) return news.splice(found, 1)[0]; await new Promise<void>((resolve) => { wake = resolve; }); } };
  const order = (value: object) => child.stdin.write(`${JSON.stringify(value)}\n`);
  order({ op: 'open', addresses: [HOST], port: PORT + 90 });
  const { port } = await heard('open') as { port: number };
  order({ op: 'hold', meeting: 'm', words: [{ name: 'a', word: 'wa' }] });
  assert.deepEqual(await heard('held'), { at: 'held', meeting: 'm' });
  const a = await (await new Wire('a', 'wa').open(port, true)).login();
  assert.deepEqual(await heard('used'), { at: 'used', login: 'a', address: HOST, tcp: true });
  order({ op: 'hold', meeting: 'm', words: [] });
  order({ op: 'use' });
  const use = await heard('use');
  assert.deepEqual([use.meetings, use.logins, use.allocations], [0, 0, 0]);
  a.channel(0x4001, 'still there?');
  assert.equal(await a.next(), undefined);
  assert.equal(a.closed, true);
  const ended = new Promise((resolve) => child.once('exit', resolve));
  child.stdin.end();
  assert.equal(await ended, 0);
});
