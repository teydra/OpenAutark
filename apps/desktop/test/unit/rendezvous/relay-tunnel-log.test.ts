import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type WebSocket from 'ws';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { b64url, fingerprintOf, generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import type { DirectPeer } from '../../../src/runtime/devices/rendezvous/relay-shapes.ts';
import { RelayClient } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import { newBox, tunnelText } from '../../../src/shared/link/index.ts';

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
  const incoming: DirectPeer[] = [];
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
  ws.frame({ t: 'ready', directOnly: true, fp: 'me', online: [] });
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

test('even a signed legacy opening is ignored; server binary ends registration', async () => {
  const { client, ws, incoming, open } = await setup();
  await open(1);
  assert.deepEqual(incoming, []);
  ws.emit('message', Buffer.of(1), true);
  await drained(client);
  assert.equal(client.state().status, 'error');
  assert.equal(ws.binary, 0);
  client.stop();
});
