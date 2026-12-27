// Team-Call 21.11.2026: people on their own PCs in one call (src/runtime/calls/call-peer.ts, call-log.ts, ring.ts). The CEO's
// PC holds a call in a chat it shares with Momo; Momo's PC joins it: the join note goes there by the mesh (that sync takes no
// system rows) and is written there as the same note; the peers of each window are the other people's PC windows, never this
// person's other devices; a signal goes only to a peer and arrives as the event calls.signal after its checks; the holder
// leaving while Momo is still in keeps the call with the CEO's PC (holderOut) until the last one is out, or it is back;
// calls.live on a seat lists running calls, and another person's call says `others`.
// Owns: these assertions only. Never: audio or a real link.

import { audioEpoch } from '../../../src/shared/model/call-audio.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { callDeviceNames, callRecord, type CallRecord } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog, writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { PEER_METHOD, callPeers, sendSignal, servePeer } from '../../../src/runtime/calls/call-peer.ts';
import { ownerPersonId, personOfPc } from '../../../src/runtime/calls/call-row.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { Rings } from '../../../src/runtime/calls/ring.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { agent, harness } from '../chat/harness.ts';
/** Every local leg counts as live (CallLog.live); S1's own test passes the real log. */
const LIVE = { live: () => true };

const PC = { key: 'pc', name: 'office' };
const pcRecord = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({ id, name: id.slice(4), kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });

/** One PC (`self`) with the chat Momo is in, and the PCs it links to; `sent` collects what goes over the mesh. */
function setup(self: string, profile: string, linked: DeviceRecord[], room = false) {
  const h = harness();
  h.org.add(agent('ag_jonas', 'Jonas'));
  const chat = h.chats.create({ agentIds: ['ag_jonas'], createdBy: HUMAN_ID, lead: 'ag_jonas', ...(room ? { settings: { room: true as const } } : {}) });
  h.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, 'per_momo', 'human', 1)", [chat.id]);
  const repo = new DevicesRepo(h.db);
  repo.upsert(pcRecord(self, { self: true }));
  for (const record of linked) {
    if (record.personId) giveUser(h.db, record.personId, 'human', 1); // a linked person's PC carries that person's user number
    repo.upsert(record);
  }
  const sent: Array<{ pc: string; method: string; params: Record<string, unknown> }> = [];
  const signals: unknown[] = [];
  h.bus.on('calls.signal', (event) => signals.push(event));
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: profile } }) },
    devices: { online: (id: string) => linked.some((record) => record.id === id), call: async (pc: string, method: string, params: Record<string, unknown>) => { sent.push({ pc, method, params }); return { ok: true }; } },
  });
  const s = h.services as RuntimeServices;
  const log = new CallLog(() => s);
  const record = (callId: string): CallRecord => h.chats.messages(chat.id, { limit: 200 }).map((m) => callRecord(m)).find((call) => call?.id === callId)!;
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
  const personOf = (pc: string) => personOfPc(new DevicesRepo(h.db).get(pc)!);
  return { ...h, s, chat, log, record, sent, signals, tick, personOf };
}

test('the CEO\'s PC: Momo\'s join note by the mesh is written there, peers are the other people\'s windows, signals go to a peer only', async () => {
  const h = setup('dev_ceo', 'Dominik', [pcRecord('dev_momo', { personId: 'per_momo' }), pcRecord('dev_laptop')]);
  const id = h.log.start(h.chat.id, PC);
  assert.equal(h.record(id).person, 'Dominik', 'the holder names its person');
  const momo = { participant: 'device:pc', name: 'MacBook', pc: 'dev_momo', person: 'Momo' };
  assert.deepEqual(servePeer(h.s, { op: 'note', conversationId: h.chat.id, callId: id, device: momo, left: false }, 'dev_momo', LIVE), { ok: true });
  assert.deepEqual(h.record(id).joined, [{ ...momo, personId: h.personOf('dev_momo') }], 'the person comes from that PC\'s record (personOfPc), not from the note');
  assert.notEqual(h.personOf('dev_momo'), ownerPersonId(h.s), 'Momo is not the person whose PC holds the call');
  assert.equal(callDeviceNames(h.record(id)), 'Dominik and Momo', 'several people by name');
  writeCallRow(h.s, h.chats.messages(h.chat.id, { limit: 50 }).find((m) => callRecord(m)?.id === id)!.id, (record) => ({ ...record, joined: [...record.joined!, { participant: 'device:pc', name: 'laptop', pc: 'dev_laptop', person: 'Dominik' }] }));
  assert.deepEqual(callPeers(h.s, h.chat.id, id, 'pc', LIVE), { me: 'dev_ceo/device:pc', audio: true, epoch: audioEpoch(h.record(id)), peers: [{ id: 'dev_momo/device:pc', name: 'Momo', audio: true }] }, 'never my own laptop');
  assert.deepEqual(callPeers(h.s, h.chat.id, id, 'dev_phone', LIVE).peers, [], 'only the PC window talks to people');

  assert.equal(await sendSignal(h.s, h.chat.id, id, 'pc', 'dev_laptop/device:pc', { op: 'hello' }, LIVE), false, 'not a peer');
  assert.equal(await sendSignal(h.s, h.chat.id, id, 'pc', 'dev_momo/device:pc', { op: 'offer', sdp: 'v=0' }, LIVE), true);
  assert.deepEqual(h.sent.at(-1), { pc: 'dev_momo', method: PEER_METHOD, params: { op: 'signal', conversationId: h.chat.id, callId: id, from: 'dev_ceo/device:pc', to: 'dev_momo/device:pc', data: { op: 'offer', sdp: 'v=0' } } });

  servePeer(h.s, { op: 'signal', conversationId: h.chat.id, callId: id, from: 'dev_momo/device:pc', to: 'dev_ceo/device:pc', data: { op: 'answer', sdp: 'v=0' } }, 'dev_momo', LIVE);
  assert.deepEqual(h.signals, [{ conversationId: h.chat.id, callId: id, from: 'dev_momo/device:pc', to: 'dev_ceo/device:pc', data: { op: 'answer', sdp: 'v=0' } }]);
  assert.throws(() => servePeer(h.s, { op: 'signal', conversationId: h.chat.id, callId: id, from: 'dev_momo/device:pc', to: 'dev_ceo/device:pc', data: { op: 'answer', sdp: 'v=0' } }, 'dev_laptop', LIVE), /Not a call signal/, 'a PC speaks only for its own devices');
  assert.throws(() => servePeer(h.s, { op: 'note', conversationId: h.chat.id, callId: id, device: { ...momo, pc: 'dev_laptop' }, left: false }, 'dev_momo', LIVE), /own PC/);
  h.db.run("UPDATE members SET left_at = 1 WHERE member_id = 'per_momo'");
  assert.throws(() => servePeer(h.s, { op: 'signal', conversationId: h.chat.id, callId: id, from: 'dev_momo/device:pc', to: 'dev_ceo/device:pc', data: { op: 'hello' } }, 'dev_momo', LIVE), /not in this chat/);
  assert.throws(() => servePeer(h.s, { op: 'note', conversationId: h.chat.id, callId: 'call_none', device: momo }, 'dev_momo', LIVE), /does not run here/);
});

test('the holder leaving while Momo is in keeps the call with this PC (holderOut); it is back with Talk; the last one out ends it', () => {
  const h = setup('dev_ceo', 'Dominik', [pcRecord('dev_momo', { personId: 'per_momo' })]);
  const id = h.log.start(h.chat.id, PC);
  const momo = { participant: 'device:pc', name: 'MacBook', pc: 'dev_momo', person: 'Momo' };
  servePeer(h.s, { op: 'note', conversationId: h.chat.id, callId: id, device: momo, left: false }, 'dev_momo', LIVE);
  h.log.end(id, PC.key);
  assert.deepEqual([h.record(id).holderOut, h.record(id).pc, h.record(id).endedAt, h.record(id).joined], [true, 'dev_ceo', undefined, [{ ...momo, personId: h.personOf('dev_momo') }]], 'nothing handed to another person\'s PC');
  assert.deepEqual(callPeers(h.s, h.chat.id, id, 'pc', LIVE).peers, [], 'out: this window hears nobody');
  assert.equal(callDeviceNames(h.record(id)), 'MacBook', 'who is in now');
  assert.equal(h.log.start(h.chat.id, PC), id, 'Talk again: the same call');
  assert.equal(h.record(id).holderOut, undefined, 'back in');
  h.log.end(id, PC.key);
  servePeer(h.s, { op: 'note', conversationId: h.chat.id, callId: id, device: momo, left: true }, 'dev_momo', LIVE);
  assert.ok(h.record(id).endedAt !== undefined, 'the last one out ends it');
});

/** The CEO's window holds the call, Momo is in it; the window's connection closes for good, the call stays here for Momo (holderOut). */
function keptForMomo() {
  const h = setup('dev_ceo', 'Dominik', [pcRecord('dev_momo', { personId: 'per_momo' }), pcRecord('dev_tab')]);
  const mine = { ...PC, personId: ownerPersonId(h.s), stay: 's1' };
  const id = h.log.start(h.chat.id, mine);
  servePeer(h.s, { op: 'note', conversationId: h.chat.id, callId: id, device: { participant: 'device:pc', name: 'MacBook', pc: 'dev_momo', person: 'Momo' }, left: false }, 'dev_momo', LIVE);
  h.log.end(id, PC.key, true);
  assert.deepEqual([h.record(id).holderOut, h.record(id).joined?.length, h.log.live(h.chat.id, id, PC.key)], [true, 1, false]);
  return { ...h, id, mine };
}

test('7.1.19: the holder\'s connection closed for good while Momo stays, and a late row of the CEO\'s other PC, which took the call, still names the holder: no leg of it here, and that PC is told once', () => {
  const h = keptForMomo();
  const row = h.chats.messages(h.chat.id, { limit: 50 }).find((m) => callRecord(m)?.id === h.id)!;
  const left = () => h.chats.messages(h.chat.id, { limit: 50 }).filter((m) => m.meta.status?.details?.callId === h.id && m.meta.status.details.left === true).length;
  assert.equal(left(), 0);
  writeCallRow(h.s, row.id, (record) => {
    const { holderOut: _out, ...rest } = record;
    return { ...rest, pc: 'dev_tab', participant: 'device:dev_phone', name: 'Phone', joined: [...record.joined!, { participant: 'device:pc', name: PC.name, pc: 'dev_ceo', personId: h.mine.personId, stay: h.mine.stay }] };
  });
  assert.equal(h.log.live(h.chat.id, h.id, PC.key), false, 'its connection is closed');
  assert.equal(left(), 1, 'the PC that holds the call now takes it out');
});

test('7.1.19: the holder comes back into the call kept for Momo by a connection that is closed already: it is out again, the call stays', () => {
  const h = keptForMomo();
  h.log.start(h.chat.id, h.mine, AbortSignal.abort());
  assert.deepEqual([h.record(h.id).holderOut, h.log.live(h.chat.id, h.id, PC.key), h.record(h.id).endedAt], [true, false, undefined]);
  h.log.start(h.chat.id, h.mine);
  assert.deepEqual([h.record(h.id).holderOut, h.log.live(h.chat.id, h.id, PC.key)], [undefined, true], 'with an open one it is in');
});

test('Momo\'s seat: the join goes to the CEO\'s PC by the mesh (no note here), the call is listed with others, Join only', async () => {
  const h = setup('dev_momo', 'Momo', [pcRecord('dev_ceo', { joinedAs: 'employee' } as Partial<DeviceRecord>)]);
  const far: CallRecord = { id: 'call_ceo', participant: 'device:pc', name: 'office', pc: 'dev_ceo', person: 'Dominik', startedAt: h.clock.now(), lines: [] };
  const row = h.chats.send({ conversationId: h.chat.id, body: 'Call from office', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call from office' }, call: far } });
  const rings = new Rings({ services: () => h.s, log: h.log, timers: { set: () => 0, clear: () => undefined } });
  assert.deepEqual(rings.live().map((call) => [call.callId, call.others, call.device]), [['call_ceo', true, 'office']], 'a seat lists the running call it shares');
  assert.equal(h.log.joinDevice(h.chat.id, 'call_ceo', PC), 'dev_momo/device:pc');
  await h.tick();
  assert.deepEqual(h.sent.map((entry) => [entry.pc, entry.method, entry.params.op, (entry.params.device as { person?: string }).person]), [['dev_ceo', PEER_METHOD, 'note', 'Momo']]);
  assert.equal(h.chats.messages(h.chat.id, { limit: 50 }).filter((m) => m.meta.status?.details?.callId === 'call_ceo').length, 0, 'the CEO\'s PC writes the note');
  assert.deepEqual(callPeers(h.s, h.chat.id, 'call_ceo', 'pc', LIVE).peers, [], 'until the row lists this window');
  writeCallRow(h.s, row.id, (record) => ({ ...record, joined: [{ participant: 'device:pc', name: 'office', pc: 'dev_momo', person: 'Momo' }] })); // the CEO's write arrives
  assert.deepEqual(callPeers(h.s, h.chat.id, 'call_ceo', 'pc', LIVE).peers, [{ id: 'dev_ceo/device:pc', name: 'Dominik', audio: true }]);
  rings.stop();
});

test('a targeted seat returns pickup, hangup or decline to the caller without syncing system messages back', async (t) => {
  const ceo = setup('dev_ceo', 'Dominik', [pcRecord('dev_momo', { personId: 'per_momo' })]);
  const seat = setup('dev_momo', 'Momo', [pcRecord('dev_ceo', { joinedAs: 'employee' } as Partial<DeviceRecord>)]);
  const timers = { set: () => 0, clear: () => undefined };
  const rings = new Rings({ services: () => seat.s, log: seat.log, timers });
  t.after(() => rings.stop());
  const ring = (id: string) => {
    for (const h of [ceo, seat]) {
      const call: CallRecord = { id, participant: 'agent:ag_jonas', name: 'Jonas', pc: 'dev_ceo', startedAt: h.clock.now(), lines: [],
        ring: { by: 'ag_jonas', why: 'Review', until: h.clock.now() + 45_000, devices: ['dev_momo'], callerPc: 'dev_ceo' } };
      h.chats.send({ conversationId: h.chat.id, body: 'Call', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call' }, call } });
    }
  };
  const deliver = async (data: string) => {
    await seat.tick();
    const sent = seat.sent.shift()!;
    assert.equal(sent?.pc, 'dev_ceo');
    assert.equal(sent.params.data, data);
    servePeer(ceo.s, { ...sent.params, conversationId: ceo.chat.id }, 'dev_momo', LIVE);
  };
  const device = { ...PC, personId: ownerPersonId(seat.s), signs: true as const };
  ring('call_pickup');
  seat.log.attach(seat.chat.id, 'call_pickup', device);
  await deliver('running');
  assert.equal(ceo.record('call_pickup').pc, 'dev_momo');
  assert.equal(ceo.record('call_pickup').signs, 'dev_momo/device:pc', 'the caller knows that a recording is shown there');
  assert.ok(ceo.record('call_pickup').ring?.answeredAt !== undefined);
  seat.log.end('call_pickup', 'pc');
  await deliver('ended');
  assert.ok(ceo.record('call_pickup').endedAt !== undefined);
  ring('call_old');
  seat.log.attach(seat.chat.id, 'call_old', { ...PC, personId: device.personId });
  await deliver('running');
  assert.deepEqual([ceo.record('call_old').pc, ceo.record('call_old').signs], ['dev_momo', undefined], 'an app that says nothing does not count');
  seat.log.end('call_old', 'pc');
  await deliver('ended');
  ring('call_no');
  rings.decline('call_no', device);
  await deliver('declined');
  assert.ok(ceo.record('call_no').ring?.declined);
});

test('7.1.9: another person\'s PC holds the call: the hang-up told to it stands in the row, a late join of that stay from the phone owner\'s second PC does not count, and that PC lets its leg go', async () => {
  const phone = (pc: string) => ({ participant: 'device:dev_phone', name: 'Phone', pc, person: 'Momo', stay: 's1' });
  const ceo = setup('dev_ceo', 'Dominik', [pcRecord('dev_momo', { personId: 'per_momo' }), pcRecord('dev_tab', { personId: 'per_momo' })], true); // a room: its call goes on without Momo
  const id = ceo.log.start(ceo.chat.id, PC);
  const note = (pc: string, more: object) => servePeer(ceo.s, { op: 'note', conversationId: ceo.chat.id, callId: id, device: phone(pc), ...more }, pc, LIVE);
  note('dev_momo', { left: false });
  assert.equal(ceo.record(id).joined?.length, 1);
  note('dev_momo', { left: true, hungUp: true });
  note('dev_tab', { left: false });
  assert.deepEqual([ceo.record(id).joined ?? [], ceo.record(id).out], [[], ['s1']]);

  const tab = setup('dev_tab', 'Momo', [pcRecord('dev_ceo', { joinedAs: 'employee' } as Partial<DeviceRecord>)]);
  const row = tab.chats.send({ conversationId: tab.chat.id, body: 'Call from office', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call from office' }, call: { ...ceo.record(id), out: undefined } } });
  tab.log.joinDevice(tab.chat.id, id, { key: 'dev_phone', name: 'Phone', stay: 's1' });
  assert.equal(tab.log.live(tab.chat.id, id, 'dev_phone'), true);
  writeCallRow(tab.s, row.id, () => ceo.record(id)); // the CEO's write arrives
  assert.equal(tab.log.live(tab.chat.id, id, 'dev_phone'), false);
});
