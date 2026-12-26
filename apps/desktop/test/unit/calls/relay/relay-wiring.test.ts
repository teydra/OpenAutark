// The meeting relay in a runtime (runtime/calls/relay/relay-wiring.ts) with its real process on 127.0.0.1: a window in the
// call and the PC of a member get their logins, a PC asks for its own devices only, the end of the call closes the port,
// and without a PC that relays the meeting server's login serves.
// Owns: these assertions only.

import { after, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { HUMAN_ID } from '../../../../src/shared/ids.ts';
import { callRecord } from '../../../../src/shared/model/call.ts';
import type { MediaRelayAnswer, MediaRelayLogin } from '../../../../src/shared/model/media-relay.ts';
import { CallLog, writeCallRow } from '../../../../src/runtime/calls/call-log.ts';
import { keepRelayShut, READ_AHEAD_MS, relayLogin, stopMeetingRelay, wireMeetingRelay } from '../../../../src/runtime/calls/relay/relay-wiring.ts';
import type { RuntimeServices } from '../../../../src/runtime/contracts.ts';
import { setRemovedHere } from '../../../../src/runtime/devices/removed-here.ts';
import { DevicesRepo, type DeviceRecord } from '../../../../src/runtime/devices/repo.ts';
import { agent, harness } from '../../chat/harness.ts';

const before = { data: process.env.WORKFORCE_TEST_DATA, relay: process.env.WORKFORCE_TEST_RELAY };
process.env.WORKFORCE_TEST_DATA = 'relay-wiring';
process.env.WORKFORCE_TEST_RELAY = '127.0.0.1';
after(() => { for (const [name, value] of [['WORKFORCE_TEST_DATA', before.data], ['WORKFORCE_TEST_RELAY', before.relay]] as const) if (value === undefined) delete process.env[name]; else process.env[name] = value; });

const pcRecord = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({ id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });
const SERVER: MediaRelayLogin = { servers: [{ urls: ['turn:relay.test:3478'], username: 'server', credential: 'word' }], ttl: 3600 };
const listens = (port: number) => new Promise<boolean>((resolve) => { const socket = connect(port, '127.0.0.1'); socket.once('connect', () => { socket.destroy(); resolve(true); }); socket.once('error', () => resolve(false)); });

function setup(t: TestContext, devices: { peer: string; meetingRelay?: boolean } = { peer: 'lan' }, firewall?: () => Promise<boolean>) {
  const h = harness();
  h.org.add(agent('ag_cleo', 'Cleo'));
  const chat = h.chats.create({ agentIds: ['ag_cleo'], createdBy: HUMAN_ID, lead: 'ag_cleo', settings: { room: true as const } });
  const repo = new DevicesRepo(h.db);
  repo.upsert(pcRecord('dev_ava', { self: true }));
  repo.upsert(pcRecord('dev_ben', { personId: 'per_ben' }));
  const method: { serve?: (params: unknown, from: string) => Promise<unknown>; kinds?: readonly string[] } = {};
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Ava' }, devices }) },
    devices: {
      self: () => ({ addresses: [] }), online: () => false,
      register: (_name: string, serve: typeof method.serve, kinds: readonly string[]) => { Object.assign(method, { serve, kinds }); },
      call: (pc: string, _name: string, params: unknown) => (pc === 'dev_ava' ? method.serve!(params, pc) : Promise.reject(new Error('away'))),
    },
  });
  const s = h.services as RuntimeServices;
  const log = new CallLog(() => s);
  const callId = log.start(chat.id, { key: 'pc', name: 'office' });
  const row = h.chats.messages(chat.id, { limit: 50 }).find((message) => callRecord(message)?.id === callId)!;
  writeCallRow(s, row.id, (record) => ({ ...record, joined: [{ participant: 'device:pc', name: 'laptop', pc: 'dev_ben', person: 'Ben' }] }));
  wireMeetingRelay(s, { log, rings: { live: () => [{ callId, conversationId: chat.id, state: 'running' }] } as never, firewall });
  t.after(() => { stopMeetingRelay(s); log.stop(); });
  let asked = 0;
  const server = async () => { asked++; return SERVER; };
  return { s, chat, callId, log, method, server, times: () => asked };
}

test('a window and a member\'s PC get logins for their own devices; the end of the call closes the port', { timeout: 30_000 }, async (t) => {
  const { s, chat, callId, log, method, server, times } = setup(t);
  const own = await relayLogin(s, 'pc', ['guest-ada1'], server);
  assert.equal(times(), 0, 'the meeting server is not asked');
  assert.match(own.servers[0].urls[0], /^turn:127\.0\.0\.1:\d+\?transport=udp$/);
  assert.notEqual(own.guests?.['guest-ada1'][0].username, own.servers[0].username);
  const port = Number(own.servers[0].urls[0].split(':')[2].split('?')[0]);
  assert.equal(await listens(port), true);

  assert.deepEqual(method.kinds, ['ceo', 'coceo', 'employee', 'employer'], 'linked PCs of this company, another CEO\'s too, nobody else');
  const ask = { op: 'login', conversationId: chat.id, callId };
  const ben = await method.serve!({ ...ask, leg: 'dev_ben/device:pc' }, 'dev_ben') as MediaRelayAnswer;
  assert.ok(ben.servers[0].username && ben.servers[0].username !== own.servers[0].username);
  await assert.rejects(method.serve!({ ...ask, leg: 'dev_ava/device:pc' }, 'dev_ben'), /its own devices only/);
  assert.deepEqual(await method.serve!({ ...ask, callId: 'call_other', leg: 'dev_ben/device:pc' }, 'dev_ben'), { none: true });
  for (const bad of [undefined, {}, { op: 'hold', meeting: 'x' }, { op: 'hold', meeting: 'x', words: [{ name: 1 }] }, { op: 'login', leg: 'dev_ben/device:pc' }]) await assert.rejects(method.serve!(bad, 'dev_ben'), /Not a question/);
  assert.deepEqual(await method.serve!({ op: 'end', meeting: callId }, 'dev_ben'), { ok: true });
  assert.equal(await listens(port), true, 'another PC does not end this meeting');

  log.end(callId, 'pc');
  for (let i = 0; i < 100 && await listens(port); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(await listens(port), false);
});

test('5.1.22: a PC that was removed from the company carries no meeting of it', { timeout: 30_000 }, async (t) => {
  const { s, server, times } = setup(t);
  new DevicesRepo(s.db).upsert(pcRecord('dev_ava', { self: true, publicKey: 'key-ava' }));
  setRemovedHere(s.db, { key: 'key-ava', at: 1, by: 'key-other' }, 1);
  assert.deepEqual(await relayLogin(s, 'pc', undefined, server), SERVER);
  assert.equal(times(), 1);
});

test('switched off, or no network for linked PCs: the meeting server\'s login, asked for once', { timeout: 30_000 }, async (t) => {
  for (const devices of [{ peer: 'lan', meetingRelay: false }, { peer: 'tailscale' }, { peer: 'off' }]) {
    const { s, server, times } = setup(t, devices);
    assert.deepEqual(await relayLogin(s, 'pc', undefined, server), SERVER);
    assert.deepEqual(await relayLogin(s, 'pc', ['guest-ada1'], server), SERVER);
    assert.equal(times(), 1);
  }
  const { s } = setup(t, { peer: 'off' });
  await assert.rejects(relayLogin(s, 'pc', undefined, () => Promise.reject(new Error('it has none'))), /No relay for this call/);
});

test('a process that runs with --peer off or self relays nothing, though the setting still says lan', { timeout: 30_000 }, async (t) => {
  const { s, server, times } = setup(t);
  keepRelayShut(s);
  assert.deepEqual(await relayLogin(s, 'pc', undefined, server), SERVER);
  assert.equal(times(), 1);
});

test('the firewall\'s rules are read soon after the start and when a call begins, before anybody needs the relay', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let reads = 0;
  const firewall = async () => { reads++; return true; };
  const { chat, callId, log } = setup(t, { peer: 'lan' }, firewall);
  t.mock.timers.tick(READ_AHEAD_MS - 1);
  assert.equal(reads, 0, 'the start itself is left alone');
  t.mock.timers.tick(1);
  assert.equal(reads, 1);
  log.end(callId, 'pc');
  log.start(chat.id, { key: 'pc', name: 'office' });
  assert.equal(reads, 2);

  const off = setup(t, { peer: 'lan', meetingRelay: false }, firewall);
  t.mock.timers.tick(READ_AHEAD_MS);
  off.log.end(off.callId, 'pc');
  off.log.start(off.chat.id, { key: 'pc', name: 'office' });
  assert.equal(reads, 2, 'a PC that does not relay reads nothing');

  const gone = setup(t, { peer: 'lan' }, firewall);
  stopMeetingRelay(gone.s);
  t.mock.timers.tick(READ_AHEAD_MS);
  assert.equal(reads, 2, 'nor one that stopped');
});
