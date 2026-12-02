// F25 p13 (29.11.2026): a phone that reaches the PC only through the meeting server's tunnel reopened it about once a second
// (22 times in 60 s). The PC's log did not say who ended each tunnel, so these lines do: the server's 'closed' frame with its code
// and the tunnel's age, and the PC's own cut when its send buffer to the server is full. Owns: these two lines only.
// (Merged onto identity-sync P3: the tunnel and its box are the link core's, the server's frames go through one queue.)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type WebSocket from 'ws';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { b64url, fingerprintOf, generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { RelayClient } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import { newBox, tunnelText, type Tunnel } from '../../../src/shared/link/index.ts';

class FakeWs extends EventEmitter {
  sent: Array<Record<string, unknown>> = [];
  binary = 0;
  bufferedAmount = 0;
  send(data: string | Buffer): void { if (typeof data === 'string') this.sent.push(JSON.parse(data)); else this.binary++; }
  ping(): void { /* none */ }
  close(): void { this.terminate(); }
  terminate(): void { this.emit('close', 1006); }
  frame(value: Record<string, unknown>): void { this.emit('message', Buffer.from(JSON.stringify(value)), false); }
}

/** Every frame the client got so far is handled (its queue ran through). */
const drained = async (client: RelayClient): Promise<void> => { await (client as unknown as { queue: Promise<void> }).queue; };

async function setup() {
  const keys = generateEd25519();
  const peer = generateEd25519();
  const lines: Array<{ level: string; message: string; data?: Record<string, unknown> }> = [];
  const log: Logger = {
    debug() {},
    info: (message, data) => { lines.push({ level: 'info', message, data }); },
    warn: (message, data) => { lines.push({ level: 'warn', message, data }); },
    error() {},
  };
  const sockets: FakeWs[] = [];
  const incoming: Tunnel[] = [];
  const client = new RelayClient({
    identity: { publicKey: rawPublic(keys.publicKey), sign: (data: Uint8Array) => signEd25519(keys.privateKey, data) },
    log, random: () => 0.5, timers: { set: () => 0, clear: () => undefined },
    socket: () => { const ws = new FakeWs(); sockets.push(ws); return ws as unknown as WebSocket; },
    events: { changed: () => undefined, presence: () => undefined, incoming: (tunnel) => incoming.push(tunnel), pair: async () => ({ ok: true }) },
  });
  const fp = fingerprintOf(rawPublic(peer.publicKey));
  client.setPeers([{ fp, pub: b64url(rawPublic(peer.publicKey)) }], false);
  client.configure('ws://127.0.0.1:9');
  const ws = sockets[0];
  ws.frame({ t: 'challenge', v: 1, n: 'n' });
  await drained(client);
  const box = (ws.sent[0] as { box: string }).box;
  ws.frame({ t: 'ready', fp: 'me', online: [] });
  await drained(client);
  /** The peer opens a tunnel the way the relay announces it: its ephemeral key, signed with its device key. */
  const open = async (tid: number) => {
    const e = (await newBox()).pub;
    ws.frame({ t: 'incoming', tid, from: fp, e, es: b64url(signEd25519(peer.privateKey, Buffer.from(tunnelText(e, box)))) });
    await drained(client);
    return incoming[incoming.length - 1];
  };
  return { client, ws, lines, open, incoming };
}

test('the server ending a tunnel is logged with its code and age; the other end closing says so too', async () => {
  const { client, ws, lines, open } = await setup();
  const slow = await open(3);
  ws.frame({ t: 'closed', tid: 3, code: 'slow' });
  await drained(client);
  assert.equal(slow.closed, true);
  const ended = lines.filter((line) => line.message === 'relay tunnel ended by the server side');
  assert.equal(ended.length, 1);
  assert.equal(ended[0].data?.code, 'slow');
  assert.equal(typeof ended[0].data?.ms, 'number');
  await open(4);
  ws.frame({ t: 'closed', tid: 4, code: 'closed' });
  await drained(client);
  assert.deepEqual(lines.filter((line) => line.message === 'relay tunnel ended by the server side').map((line) => line.data?.code), ['slow', 'closed']);
  ws.frame({ t: 'closed', tid: 99, code: 'slow' });
  await drained(client);
  assert.equal(lines.filter((line) => line.message === 'relay tunnel ended by the server side').length, 2, 'a tunnel this PC does not know is no line');
  client.stop();
});

test('a send buffer to the server past its cap closes the tunnel that sends and says so', async () => {
  const { client, ws, lines, open } = await setup();
  const tunnel = await open(5);
  tunnel.send(Buffer.alloc(10));
  await drained(client);
  assert.equal(ws.binary, 1);
  assert.equal(lines.some((line) => line.message === 'relay send buffer full; tunnel closed'), false);
  ws.bufferedAmount = 17 * 1024 * 1024;
  tunnel.send(Buffer.alloc(10));
  await drained(client);
  assert.equal(tunnel.closed, true);
  assert.equal(ws.binary, 1, 'nothing more went to the server');
  const full = lines.filter((line) => line.message === 'relay send buffer full; tunnel closed');
  assert.equal(full.length, 1);
  assert.equal(full[0].level, 'warn');
  assert.equal(full[0].data?.buffered, 17 * 1024 * 1024);
  client.stop();
});
