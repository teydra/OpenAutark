// 18.11.2026: the meeting server's fallback tunnel has a daily budget and an emergency stop. A tunnel the server closes
// with code 'quota' marks the fallback as held for the server's UTC day (RelayState.held, shown in Settings), and the
// mark is gone on the next day. The media relay's logins (22.12.2026) have a number of their own: one refused holds no tunnel.
// Owns: these assertions only.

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

test('a login at the media relay is asked for and handed on; one refused for the day leaves the tunnels alone', async () => {
  const { client, sockets: [ws] } = await connected(() => 0);
  const first = client.turn();
  const { ref } = ws.sent.at(-1)!;
  assert.deepEqual(ws.sent.at(-1), { t: 'turn', ref });
  ws.frame({ t: 'turn', ref, servers: [], ttl: 60 });
  assert.equal((await first).ttl, 60);
  const second = client.turn();
  ws.frame({ t: 'error', ref: ws.sent.at(-1)!.ref, code: 'quota' });
  await assert.rejects(second, /refused/);
  assert.equal(client.state().held, undefined);
  client.stop();
});

test('a tunnel closed for the daily budget holds the fallback until the next UTC day', async () => {
  let clock = Date.parse('2026-11-18T22:00:00Z');
  const { client, sockets } = await connected(() => clock);
  assert.equal(client.state().held, undefined);
  sockets[0].frame({ t: 'closed', tid: 7, code: 'quota' });
  await drained(client);
  assert.equal(client.state().held, 'quota');
  sockets[0].frame({ t: 'closed', tid: 8, code: 'closed' });
  await drained(client);
  assert.equal(client.state().held, 'quota', 'an ordinary close changes nothing');
  clock = Date.parse('2026-11-19T00:00:05Z');
  assert.equal(client.state().held, undefined, 'the server starts a new day at 0');
  client.stop();
});
