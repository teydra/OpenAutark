import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type WebSocket from 'ws';
import { generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { RelayClient } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import { silentLog } from '../devices/fakes.ts';

class FakeWs extends EventEmitter {
  sent: Array<Record<string, unknown>> = [];
  send(data: string | Buffer): void { if (typeof data === 'string') this.sent.push(JSON.parse(data)); }
  ping(): void { /* none */ }
  close(): void { this.emit('close', 1006); }
  terminate(): void { this.emit('close', 1006); }
  frame(value: Record<string, unknown>): void { this.emit('message', Buffer.from(JSON.stringify(value)), false); }
}

/** Every frame the client got so far is handled (its queue ran through – identity-sync P3). */
const drained = async (client: RelayClient): Promise<void> => { await (client as unknown as { queue: Promise<void> }).queue; };

async function connected(now: () => number) {
  const keys = generateEd25519();
  const sockets: FakeWs[] = [];
  const client = new RelayClient({
    identity: { publicKey: rawPublic(keys.publicKey), sign: (data: Uint8Array) => signEd25519(keys.privateKey, data) },
    log: silentLog, now, random: () => 0.5,
    timers: { set: () => 0, clear: () => undefined },
    socket: () => { const ws = new FakeWs(); sockets.push(ws); return ws as unknown as WebSocket; },
    events: { changed: () => undefined, presence: () => undefined, incoming: () => undefined, pair: async () => ({ ok: true }) },
  });
  client.configure('ws://127.0.0.1:9');
  sockets[0].frame({ t: 'challenge', v: 1, n: 'n' });
  sockets[0].frame({ t: 'ready', fp: 'me', online: [] });
  await drained(client);
  return { client, sockets };
}

test('an old meeting server cannot enable a relay or issue media login', async () => {
  const { client, sockets: [ws] } = await connected(() => 0);
  assert.equal(client.state().status, 'error');
  assert.equal('turn' in client, false);
  assert.deepEqual(ws.sent.map((frame) => frame.t), ['hello']);
  client.stop();
});
