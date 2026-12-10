// Room signaling routes between active endpoint legs, without opening audio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { callRecord } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog, writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { callPeers, sendSignal, servePeer, PEER_METHOD } from '../../../src/runtime/calls/call-peer.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { agent, harness } from '../chat/harness.ts';

const pcRecord = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({ id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });
function setup(room = true) {
  const h = harness();
  h.org.add(agent('ag_cleo', 'Cleo'));
  const chat = h.chats.create({ agentIds: ['ag_cleo'], createdBy: HUMAN_ID, lead: 'ag_cleo', ...(room ? { settings: { room: true as const } } : {}) });
  h.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, 'per_ben', 'human', 1)", [chat.id]);
  const repo = new DevicesRepo(h.db);
  repo.upsert(pcRecord('dev_ava', { self: true }));
  repo.upsert(pcRecord('dev_ben', { personId: 'per_ben' }));
  const sent: Array<{ pc: string; method: string; params: Record<string, unknown> }> = [];
  const events: unknown[] = [];
  h.bus.on('calls.signal', event => events.push(event));
  Object.assign(h.services, { settings: { get: () => ({ profile: { name: 'Ava' } }) }, devices: { call: async (pc: string, method: string, params: Record<string, unknown>) => { sent.push({ pc, method, params }); return { ok: true }; } } });
  const s = h.services as RuntimeServices;
  const log = new CallLog(() => s);
  const id = log.start(chat.id, { key: 'pc', name: 'office' });
  const row = h.chats.messages(chat.id, { limit: 50 }).find(m => callRecord(m)?.id === id)!;
  const local = { participant: 'device:phone', name: 'phone', pc: 'dev_ava' };
  const remotePc = { participant: 'device:pc', name: 'laptop', pc: 'dev_ben', person: 'Ben' };
  const remotePhone = { participant: 'device:mobile', name: 'mobile', pc: 'dev_ben', person: 'Ben' };
  const setJoined = (joined: typeof local[]) => writeCallRow(s, row.id, record => ({ ...record, joined }));
  setJoined([local, remotePc, remotePhone]);
  return { ...h, s, chat, id, log, sent, events, local, remotePc, remotePhone, setJoined };
}
const hello = { op: 'hello' } as const;

test('room peers include active PC and handset endpoints on both PCs, but not self', async () => {
  const h = setup();
  assert.deepEqual(callPeers(h.s, h.chat.id, h.id, 'phone').peers.map(p => p.id).sort(), ['dev_ava/device:pc', 'dev_ben/device:mobile', 'dev_ben/device:pc']);
  assert.equal(await sendSignal(h.s, h.chat.id, h.id, 'phone', 'dev_ava/device:pc', hello), true);
  assert.deepEqual(h.events.at(-1), { conversationId: h.chat.id, callId: h.id, from: 'dev_ava/device:phone', to: 'dev_ava/device:pc', data: hello });
  assert.equal(h.sent.length, 0, 'same PC does not use mesh');
  assert.equal(await sendSignal(h.s, h.chat.id, h.id, 'pc', 'dev_ben/device:mobile', hello), true);
  assert.deepEqual(h.sent.at(-1), { pc: 'dev_ben', method: PEER_METHOD, params: { op: 'signal', conversationId: h.chat.id, callId: h.id, from: 'dev_ava/device:pc', to: 'dev_ben/device:mobile', data: hello } });
});

test('room incoming signal requires authenticated sender PC and two active legs in the same room', async () => {
  const h = setup();
  const signal = { op: 'signal', conversationId: h.chat.id, callId: h.id, from: 'dev_ben/device:mobile', to: 'dev_ava/device:phone', data: hello };
  assert.deepEqual(servePeer(h.s, signal, 'dev_ben'), { ok: true });
  assert.deepEqual(h.events.at(-1), { conversationId: h.chat.id, callId: h.id, from: signal.from, to: signal.to, data: hello });
  assert.throws(() => servePeer(h.s, signal, 'dev_ava'));
  assert.throws(() => servePeer(h.s, { ...signal, from: 'dev_ben/device:missing' }, 'dev_ben'));
  assert.throws(() => servePeer(h.s, { ...signal, to: 'dev_ava/device:missing' }, 'dev_ben'));
  assert.throws(() => servePeer(h.s, { ...signal, conversationId: 'wrong_room' }, 'dev_ben'));
  h.setJoined([h.remotePc, h.remotePhone]); // recipient leaves while the message was in flight
  assert.throws(() => servePeer(h.s, signal, 'dev_ben'));
  assert.equal(await sendSignal(h.s, h.chat.id, h.id, 'phone', signal.from, hello), false);
  h.setJoined([h.local, h.remotePc]); // sender has left
  assert.throws(() => servePeer(h.s, signal, 'dev_ben'));
  assert.equal(await sendSignal(h.s, h.chat.id, h.id, 'pc', signal.from, hello), false);
  assert.equal(h.events.length, 1, 'rejected signals are not emitted');
});

test('non-room keeps its existing PC-only peer behavior', () => {
  const h = setup(false);
  assert.deepEqual(callPeers(h.s, h.chat.id, h.id, 'phone').peers, []);
  assert.deepEqual(callPeers(h.s, h.chat.id, h.id, 'pc').peers.map(p => p.id), ['dev_ben/device:pc']);
});
