// A locked iPhone rings (calls/ring-iphone.ts): from the phone saying its token over its own connection to the meeting
// server's Apple push, against the real server with a fake Apple. The server is told the token and Apple's endpoint and
// nothing else; a token Apple calls dead is dropped, and a removed phone rings no more.
// Owns: these assertions only. Never: Apple itself (services/remote-relay/test/apns.test.ts speaks to a fake of it).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocketServer, type ServerOptions } from 'ws';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { Rings } from '../../../src/runtime/calls/ring.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { register } from '../../../src/runtime/rpc/handlers/phone-use.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { ringPhones } from '../../../src/runtime/pwa/ring-tokens.ts';
import { agent, harness } from '../chat/harness.ts';
import { makePc, reset, startRelay, stopAll, until } from '../rendezvous/rig.ts';

const TOKEN = 'ab'.repeat(32);
const device = (id: string, name: string, extra: Partial<DeviceRecord>): DeviceRecord => ({ id, name, kind: 'phone', role: 'home', fingerprint: `fp_${id}`, publicKey: `pk_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });

test('a ring wakes the iPhone through the meeting server, which hears the token and nothing about the call', async (t) => {
  const pushed: string[][] = [];
  let answer = 'ok';
  const frames: Array<Record<string, unknown>> = [];
  class Heard extends WebSocketServer {
    constructor(options: ServerOptions) {
      super(options);
      this.on('connection', (ws) => ws.on('message', (data) => frames.push(JSON.parse(String(data)) as Record<string, unknown>)));
    }
  }
  const relay = await startRelay(0, { WebSocketServer: Heard, rings: { send: async (token: string, env: string) => { pushed.push([token, env]); return answer; }, close: () => {} } });
  reset();
  const pc = await makePc('Office', relay.url);
  t.after(async () => { stopAll([pc]); await relay.close(); });
  pc.meeting.start();
  await until(() => pc.meeting.relay.state().status, (status) => status === 'connected', 'the PC at the server');

  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const repo = new DevicesRepo(h.db);
  repo.upsert(device('dev_book', 'Office PC', { kind: 'pc', self: true }));
  repo.upsert(device('dev_iphone', 'iPhone', {}));
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Gerd', timezone: 'UTC' } }) },
    secrets: { redact: (text: string) => text },
    devices: { online: () => false },
    appleRing: (token: string, env: 'sandbox' | 'production') => pc.meeting.relay.ring(token, env),
  });
  const services = h.services as RuntimeServices;
  const rings = new Rings({ services: () => services, log: new CallLog(() => services), timers: { set: () => 0, clear: () => {} } });
  t.after(() => rings.stop());

  const table = new HandlerTable();
  register(table);
  const phone = { services, scope: { kind: 'device', deviceId: 'dev_iphone', secure: true } } as unknown as HandlerContext;
  const say = (params: object) => table.get('phone.ringToken')!.handler(params as never, phone);
  assert.deepEqual(await say({ token: TOKEN, env: 'sandbox' }), { ok: true });

  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  const ring = () => rings.ring({ conversationId: chat.id, agentId: 'ag_ava', why: 'Logo decision', everyPhone: true });
  assert.equal((await ring()).online.phones, 1);
  await until(() => pushed.length, (count) => count === 1, 'the push');
  assert.deepEqual(pushed[0], [TOKEN, 'sandbox']);
  const frame = frames.find((one) => one.t === 'ring')!;
  assert.deepEqual(Object.keys(frame).sort(), ['env', 'ref', 't', 'token']);

  answer = 'gone'; // the app was deleted: Apple says so, and the PC forgets the token
  await ring();
  await until(() => ringPhones(services).length, (count) => count === 0, 'the dead token dropped');

  await say({ token: TOKEN, env: 'sandbox' });
  repo.upsert(device('dev_iphone', 'iPhone', { status: 'revoked', revokedAt: h.clock.now() }));
  assert.equal((await ring()).online.phones, 0);
  assert.equal(pushed.length, 2, 'a removed phone gets no ring');
});
