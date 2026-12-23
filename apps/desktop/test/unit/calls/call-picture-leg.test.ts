// An agent's picture as a leg of a call: who it is connected to in every kind of call, that it counts as nobody's device
// (display, roster, recording, end of the call) and that a signal reaches it only between the two legs it may link.
// Owns: these assertions only. Never: a real window, audio or a link.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { callDeviceNames, callDevices, callRecord, callSignal, isNobodysKey, type CallJoin, type CallRecord } from '../../../src/shared/model/call.ts';
import { pictureAgent, pictureLegs, PICTURE_LEG } from '../../../src/shared/model/picture-leg.ts';
import { audioEpoch, audioLegs } from '../../../src/shared/model/call-audio.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog, writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { callPeers, LEGS_PER_PC, sendSignal, servePeer } from '../../../src/runtime/calls/call-peer.ts';
import { unseen } from '../../../src/runtime/calls/call-row.ts';
import { callPeople, callRoster, ownerHere } from '../../../src/runtime/calls/live/call-people.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { agent, harness } from '../chat/harness.ts';

const LIVE = { live: () => true };
const CLEO = `${PICTURE_LEG}ag_cleo`, DAN = `${PICTURE_LEG}ag_dan`;
const pc = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({ id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });

function setup(room: boolean) {
  const h = harness();
  h.org.add(agent('ag_cleo', 'Cleo'));
  const chat = h.chats.create({ agentIds: ['ag_cleo'], createdBy: HUMAN_ID, lead: 'ag_cleo', ...(room ? { settings: { room: true as const } } : {}) });
  h.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, 'per_ben', 'human', 1)", [chat.id]);
  const repo = new DevicesRepo(h.db);
  repo.upsert(pc('dev_ava', { self: true }));
  repo.upsert(pc('dev_ben', { personId: 'per_ben' }));
  const sent: Array<Record<string, unknown>> = [], events: Array<Record<string, unknown>> = [];
  h.bus.on('calls.signal', (event) => events.push(event as unknown as Record<string, unknown>));
  Object.assign(h.services, { settings: { get: () => ({ profile: { name: 'Ava' } }) }, devices: { call: async (to: string, _method: string, params: Record<string, unknown>) => { sent.push({ pc: to, ...params }); return { ok: true }; } } });
  const s = h.services as RuntimeServices;
  const log = new CallLog(() => s);
  const id = log.start(chat.id, { key: 'pc', name: 'office', signs: true });
  const row = h.chats.messages(chat.id, { limit: 50 }).find((message) => callRecord(message)?.id === id)!.id;
  const record = () => callRecord(h.chats.message(row)!)!;
  const write = (change: (before: CallRecord) => CallRecord) => writeCallRow(s, row, change);
  const add = (...joined: CallJoin[]) => write((before) => ({ ...before, joined: [...(before.joined ?? []), ...joined] }));
  add({ participant: 'device:phone', name: 'phone', pc: 'dev_ava', signs: true }, { participant: 'device:pc', name: 'laptop', pc: 'dev_ben', person: 'Ben', signs: true });
  return { ...h, s, chat, id, log, record, write, add, sent, events, peers: (key: string) => callPeers(s, chat.id, id, key, LIVE).peers };
}
const cleo: CallJoin = { participant: `device:${CLEO}`, name: 'Cleo', person: 'Cleo', pc: 'dev_ava' };
const dan: CallJoin = { participant: `device:${DAN}`, name: 'Dan', person: 'Dan', pc: 'dev_ben' };

for (const room of [false, true]) test(`${room ? 'in a meeting' : 'in a call'} an agent's picture goes to every device of the people, phones too, never to another picture`, () => {
  const h = setup(room);
  const without = { pc: h.peers('pc').map((peer) => peer.id), phone: h.peers('phone').map((peer) => peer.id) };
  h.add(cleo, dan);
  assert.deepEqual(h.peers(CLEO).map((peer) => peer.id), ['dev_ava/device:pc', 'dev_ava/device:phone', 'dev_ben/device:pc']);
  for (const key of ['pc', 'phone'] as const) {
    assert.deepEqual(h.peers(key).filter((peer) => !peer.agent).map((peer) => peer.id), without[key], 'the people connect as before');
    assert.deepEqual(h.peers(key).filter((peer) => peer.agent), [
      { id: `dev_ava/device:${CLEO}`, name: 'Cleo', audio: true, agent: 'ag_cleo' }, { id: `dev_ben/device:${DAN}`, name: 'Dan', audio: true, agent: 'ag_dan' }]);
  }
});

test('a picture is nobody: no device, person or roster entry, nothing that stops a recording', () => {
  const h = setup(false);
  const before = { names: callDeviceNames(h.record()), legs: callDevices(h.record()).length, people: callPeople(h.record(), 'Ava', ownerHere(h.s)), roster: callRoster(h.record(), [], (id) => id, 'Ava', ownerHere(h.s)) };
  h.add(cleo);
  const record = h.record();
  assert.deepEqual({ names: callDeviceNames(record), legs: callDevices(record).length, people: callPeople(record, 'Ava', ownerHere(h.s)), roster: callRoster(record, [], (id) => id, 'Ava', ownerHere(h.s)) }, before);
  assert.equal(unseen(record), undefined);
  assert.deepEqual(pictureLegs(record), [cleo]);
  assert.equal(pictureAgent({ participant: 'device:picture-' }), undefined, 'no agent, no picture');
  assert.deepEqual([CLEO, 'outside', 'pc'].map(isNobodysKey), [true, true, false]);
});

test('a call ends when its last person leaves, a picture never takes its place', () => {
  const h = harness();
  h.org.add(agent('ag_cleo', 'Cleo'));
  const chat = h.chats.create({ agentIds: ['ag_cleo'], createdBy: HUMAN_ID, lead: 'ag_cleo' });
  const log = new CallLog(() => h.services as RuntimeServices);
  const id = log.start(chat.id, { key: 'pc', name: 'office' });
  const gone: string[] = [];
  log.onEnd((_chat, callId) => gone.push(callId));
  log.joinDevice(chat.id, id, { key: CLEO, name: 'Cleo' });
  assert.equal(log.live(chat.id, id, CLEO), true);
  log.end(id, 'pc');
  assert.deepEqual(gone, [id]);
});

test('a signal to a picture on this PC takes the bus in every call; one from another PC only between a person\'s leg and a picture', async () => {
  const h = setup(false);
  h.add(cleo, dan);
  const picture = `dev_ava/device:${CLEO}`, stop = { op: 'stop' } as const;
  assert.deepEqual(callSignal({ op: 'stop', more: 1 }), stop);
  assert.equal(await sendSignal(h.s, h.chat.id, h.id, 'phone', picture, stop, LIVE), true);
  assert.deepEqual(h.events.at(-1), { conversationId: h.chat.id, callId: h.id, from: 'dev_ava/device:phone', to: picture, data: stop });
  assert.equal(h.sent.length, 0);
  assert.equal(await sendSignal(h.s, h.chat.id, h.id, CLEO, `dev_ben/device:${DAN}`, stop, LIVE), false, 'two pictures never talk');

  const from = (leg: string, to: string) => servePeer(h.s, { op: 'signal', conversationId: h.chat.id, callId: h.id, from: `dev_ben/device:${leg}`, to, data: { op: 'hello' } }, 'dev_ben', LIVE);
  assert.deepEqual(from('pc', picture), { ok: true });
  assert.deepEqual(from(DAN, 'dev_ava/device:phone'), { ok: true });
  assert.throws(() => from(DAN, picture), /must be in the running call/);
  assert.throws(() => from('phone', picture), /must be in the running call/, 'a leg that is not in the call');
  assert.throws(() => from('pc', 'dev_ava/device:phone'), /Not a call signal/, 'two devices in a call that is no meeting');
});

test('a picture that starts or stops moves nobody\'s sound, and its own is always heard', () => {
  const h = setup(true);
  const before = { legs: [...audioLegs(h.record())], epoch: audioEpoch(h.record()) };
  const now = () => ({ legs: [...audioLegs(h.record())], epoch: audioEpoch(h.record()) });
  h.add(cleo);
  assert.deepEqual(now(), before);
  assert.equal(h.peers('phone').find((peer) => peer.agent)?.audio, true);
  assert.equal(callPeers(h.s, h.chat.id, h.id, CLEO, LIVE).audio, true);
  h.write((row) => ({ ...row, joined: row.joined?.filter((leg) => !pictureAgent(leg)) }));
  assert.deepEqual(now(), before);
});

test('a linked PC adds a picture only for an agent in the call, and may always take one away', () => {
  const h = setup(false);
  const note = (left: boolean) => servePeer(h.s, { op: 'note', conversationId: h.chat.id, callId: h.id, device: dan, left }, 'dev_ben', LIVE);
  h.write((before) => ({ ...before, present: ['ag_cleo'] }));
  assert.throws(() => note(false), /Only an agent in the call/);
  assert.deepEqual(pictureLegs(h.record()), []);
  h.write((before) => ({ ...before, present: ['ag_cleo', 'ag_dan'] }));
  note(false);
  assert.deepEqual(pictureLegs(h.record()).map(pictureAgent), ['ag_dan']);
  h.write((before) => ({ ...before, present: ['ag_cleo'] })); // it left the call before its picture did
  note(true);
  assert.deepEqual(pictureLegs(h.record()), []);
});

test('pictures from a linked PC: no person behind them, counted beside its devices', () => {
  const h = setup(false);
  const note = (key: string) => servePeer(h.s, { op: 'note', conversationId: h.chat.id, callId: h.id, device: { participant: `device:${key}`, name: key, pc: 'dev_ben', person: key }, left: false }, 'dev_ben', LIVE);
  const ids = Array.from({ length: LEGS_PER_PC }, (_, i) => `ag_${i}`);
  h.write((before) => ({ ...before, present: ['ag_cleo', ...ids.slice(1)], listening: [ids[0], 'ag_more'] }));
  for (const id of ids) note(PICTURE_LEG + id);
  assert.equal(pictureLegs(h.record()).length, LEGS_PER_PC);
  assert.equal(pictureLegs(h.record()).some((leg) => leg.personId), false);
  assert.throws(() => note(`${PICTURE_LEG}ag_more`), /at most/);
  note('mobile');
  assert.equal(callDevices(h.record()).filter((leg) => leg.pc === 'dev_ben').length, 2, 'a device still comes in');
});
