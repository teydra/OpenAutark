// My ID peer openings on memory streams and a fake meeting connection. Never opens a port or needs a device.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { Duplex } from 'node:stream';
import { test, type TestContext } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { type WebSocket, WebSocketServer } from 'ws';
import { HEADER, type CounterCipher } from '../../../src/shared/link/index.ts';
import { PersonTunnel } from '../../../src/runtime/devices/rendezvous/person-tunnel.ts';
import { personSocket } from '../../../src/runtime/person/person-socket.ts';

const SMALL = 4096;
const LIST = Buffer.from(JSON.stringify({ t: 'list', v: 1, list: [], cards: ['a'.repeat(20_000)] }));

function memory(t: TestContext): Duplex {
  const stream = new Duplex({ read() {}, write(_bytes, _encoding, done) { done(); } });
  t.after(() => { stream.destroy(); });
  return stream;
}

/** A frame head only, including a zero mask. */
function head(bytes: number, first = 0x81): Buffer {
  const size = bytes < 126 ? 0 : bytes <= 65535 ? 2 : 8;
  const header = Buffer.alloc(6 + size);
  header[0] = first;
  header[1] = 128 + (size === 8 ? 127 : size ? 126 : bytes);
  if (size === 8) header.writeBigUInt64BE(BigInt(bytes), 2);
  if (size === 2) header.writeUInt16BE(bytes, 2);
  return header;
}

function frame(bytes: Buffer, first?: number): Buffer { return Buffer.concat([head(bytes.length, first), bytes]); }

/** Real ws framing over a fake HTTP upgrade. */
function local(t: TestContext, ahead: Buffer = Buffer.alloc(0)) {
  const server = new WebSocketServer({ noServer: true, clientTracking: false, maxPayload: 8 * 1024 * 1024, perMessageDeflate: false });
  t.after(() => { server.close(); });
  const stream = memory(t);
  const request = { method: 'GET', headers: { upgrade: 'websocket', 'sec-websocket-key': Buffer.alloc(16).toString('base64'), 'sec-websocket-version': '13' } } as IncomingMessage;
  let wire!: ReturnType<typeof personSocket>;
  server.handleUpgrade(request, stream, ahead, (ws) => { wire = personSocket(ws, stream); });
  const heard: [number, boolean][] = [];
  wire.onMessage((data, text) => { heard.push([data.length, text]); });
  return { stream, wire, heard };
}

test('the setup limit includes its last byte, also across fragments and a ping', async (t) => {
  const first = frame(Buffer.alloc(SMALL - 1, 97), 0x01);
  const { stream, heard } = local(t, first);
  stream.push(frame(Buffer.alloc(0), 0x89));
  stream.push(frame(Buffer.from('a'), 0x80));
  await tick();
  assert.deepEqual(heard, [[SMALL, true]]);
  assert.equal(stream.destroyed, false);
});

test('one byte beyond the limit ends setup at the length, without waiting for the body', async (t) => {
  for (const header of [head(SMALL + 1), head(8 * 1024 * 1024, 0x82)]) {
    const { stream, heard } = local(t, header.subarray(0, 3));
    await tick();
    stream.push(header.subarray(3));
    await tick();
    assert.equal(stream.destroyed, true);
    assert.deepEqual(heard, []);
  }
  const split = local(t, frame(Buffer.alloc(SMALL), 0x01));
  split.stream.push(head(1, 0x80));
  await tick();
  assert.equal(split.stream.destroyed, true);
});

test('the socket this device dialed checks the length too', async (t) => {
  const ws = new EventEmitter();
  const socket = memory(t);
  personSocket(ws as WebSocket);
  ws.emit('upgrade', { socket });
  socket.push(Buffer.from([0x81, 126, 16, 1]));
  await tick();
  assert.equal(socket.destroyed, true);
});

test('the first list in the same read as the proof stays on the stream until the channel listens', async (t) => {
  const hello = frame(Buffer.from('hello'));
  const { stream, wire, heard } = local(t, hello);
  await tick();
  wire.send('welcome');
  const list = frame(LIST, 0x82);
  stream.push(Buffer.concat([hello, frame(Buffer.from('auth')), list]));
  await tick();
  assert.deepEqual(heard, [[5, true], [5, true], [4, true]]);
  assert.equal(stream.readableLength, list.length);
  const delivered: boolean[] = [];
  wire.onMessage((data, text) => delivered.push(!text && LIST.equals(data)));
  wire.proved!();
  await tick();
  assert.deepEqual(delivered, [true]);
  assert.equal(stream.destroyed, false);
});

test('the whole setup has its own budget even when every text fits', async (t) => {
  const hello = frame(Buffer.alloc(SMALL, 97));
  const { stream, wire } = local(t, hello);
  await tick();
  wire.send('welcome');
  stream.push(Buffer.concat([hello, hello, head(SMALL)]));
  await tick();
  assert.equal(stream.destroyed, true);
});

/** A fake seal stands for its tag; the tunnel still opens it asynchronously. */
function meeting(mine: boolean) {
  const calls = { opens: 0, paused: false };
  const cipher = {
    seal: async (bytes: Uint8Array) => bytes,
    open: async (bytes: Uint8Array) => { calls.opens++; return bytes.subarray(16); },
  } as unknown as CounterCipher;
  const tunnel = new PersonTunnel(mine, 1, 'peer', { close() {}, send() {} }, cipher);
  const ws = { pause() { calls.paused = true; }, resume() { calls.paused = false; } };
  const heard: [number, boolean][] = [];
  tunnel.onMessage((bytes, text) => { heard.push([bytes.length, text]); });
  const part = (flags: number, bytes: number) => {
    const data = Buffer.alloc(HEADER + bytes);
    data[4] = flags;
    return tunnel.part(ws, data);
  };
  return { calls, tunnel, part, heard };
}

test('the tunnel counts the whole setup message before joining or opening it', async () => {
  for (const mine of [true, false]) {
    const { tunnel, calls, part } = meeting(mine);
    await part(3, SMALL + 16); // text and more
    assert.equal(tunnel.closed, false);
    await part(1, 1);
    assert.equal(tunnel.closed, true);
    assert.equal(calls.opens, 0);
  }
});

test('both tunnel directions wait for proof, then the first list uses the connected limit', async () => {
  for (const mine of [true, false]) {
    const { tunnel, calls, part, heard } = meeting(mine);
    if (mine) tunnel.send('hello'); // the dialing side speaks first (shared/link/dial.ts)
    else {
      const first = part(1, 16 + 5);
      await tick();
      tunnel.send('welcome');
      await first;
    }
    const proof = part(1, 16 + SMALL);
    const list = Promise.resolve(proof).then(() => part(0, LIST.length));
    await tick();
    assert.equal(calls.paused, true);
    assert.deepEqual(heard.at(-1), [SMALL, true]);
    tunnel.proved();
    await list;
    assert.equal(calls.paused, false);
    assert.deepEqual(heard.at(-1), [LIST.length, false]);
    assert.equal(tunnel.closed, false);
  }
});

test('ending a tunnel during setup frees the meeting connection', async () => {
  const { tunnel, calls, part } = meeting(true);
  const proof = part(1, 16 + 3);
  assert.equal(calls.paused, true);
  tunnel.close();
  await proof;
  assert.equal(calls.paused, false);
});
