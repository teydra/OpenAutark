// C38 (19.12.2026): a recorded call says so on every device (src/runtime/calls/call-row.ts recordingNote/applyNote, call-log.ts
// tellRecording, call-peer.ts, ring.ts live). The sign is one field of the call row, written by the PC holding the call: it is
// off until a device in the call starts a recording, one recording at a time, only the recording itself ends it, it goes with its
// device, and calls.live carries it – also to who looks later. From another person's PC it travels by the mesh.
// It runs only while everyone in the call can see it: a device whose app did not say that it draws the sign, or the seat in a
// Teams, Meet or Zoom meeting, keeps a start out and ends a recording that runs; agents and the Audio Port do not.
// Owns: these assertions only. Never: audio (recording.test.ts) or a real link.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { AUDIO_PORT_LEG, callRecord, OUTSIDE_LEG, type CallRecord } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { PEER_METHOD, servePeer } from '../../../src/runtime/calls/call-peer.ts';
import { Rings } from '../../../src/runtime/calls/ring.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { agent, harness } from '../chat/harness.ts';

const LIVE = { live: () => true };
const PC = { key: 'pc', name: 'office', signs: true as const };
const PHONE = { key: 'dev_phone', name: 'Pixel', signs: true as const };
/** Momo's Mac with an app from before the sign: its join says nothing about it. */
const OLD_MOMO = { participant: 'device:pc', name: 'MacBook', pc: 'dev_momo', person: 'Momo' };
const MOMO = { ...OLD_MOMO, signs: true };
const TIMERS = { set: () => 0, clear: () => undefined };
const pcRecord = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({ id, name: id.slice(4), kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra }) as DeviceRecord;

/** One PC (`self`) with a chat Momo is in; `sent` collects what goes over the mesh. */
function setup(self: string, profile: string, linked: DeviceRecord[]) {
  const h = harness();
  h.org.add(agent('ag_jonas', 'Jonas'));
  const chat = h.chats.create({ agentIds: ['ag_jonas'], createdBy: HUMAN_ID, lead: 'ag_jonas' });
  h.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, 'per_momo', 'human', 1)", [chat.id]);
  const repo = new DevicesRepo(h.db);
  repo.upsert(pcRecord(self, { self: true }));
  for (const record of linked) {
    if (record.personId) giveUser(h.db, record.personId, 'human', 1);
    repo.upsert(record);
  }
  const sent: Array<{ pc: string; method: string; params: Record<string, unknown> }> = [];
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: profile } }) },
    devices: { online: (id: string) => linked.some((record) => record.id === id), call: async (pc: string, method: string, params: Record<string, unknown>) => { sent.push({ pc, method, params }); return { ok: true }; } },
  });
  const s = h.services as RuntimeServices;
  const log = new CallLog(() => s);
  const record = (callId: string): CallRecord => h.chats.messages(chat.id, { limit: 200 }).map((m) => callRecord(m)).find((call) => call?.id === callId)!;
  /** calls.live as a device reads it that only looks now (a late joiner). */
  const live = () => new Rings({ services: () => s, log: new CallLog(() => s), timers: TIMERS }).live();
  const note = (callId: string, device: Record<string, unknown>, recording?: unknown, left = false) =>
    servePeer(s, { op: 'note', conversationId: chat.id, callId, device, left, ...(recording ? { recording } : {}) }, 'dev_momo', LIVE);
  return { ...h, s, chat, log, record, sent, live, note, tick: () => new Promise<void>((resolve) => setTimeout(resolve, 5)) };
}
const ceo = () => setup('dev_ceo', 'Dominik', [pcRecord('dev_momo', { personId: 'per_momo' })]);

test('the sign is off until a device starts recording, names who records, reaches a late look at calls.live, and goes with the stop', () => {
  const h = ceo();
  const id = h.log.start(h.chat.id, PC);
  assert.equal(h.record(id).recording, undefined, 'off by itself');
  assert.equal(h.live()[0]!.recording, undefined);
  h.log.tellRecording(h.chat.id, id, PC, { id: 'rec_1', startedAt: 1000 });
  const sign = { id: 'rec_1', by: 'dev_ceo/device:pc', name: 'Dominik', startedAt: 1000 };
  assert.deepEqual(h.record(id).recording, sign);
  assert.deepEqual(h.live()[0]!.recording, sign, 'who comes later sees it at once');
  assert.ok(h.record(id).lines.some((line) => line.text === 'Dominik is recording the meeting'), 'the call says it too');
  h.log.tellRecording(h.chat.id, id, PC, { id: 'rec_1' });
  assert.equal(h.record(id).recording, undefined);
  assert.equal(h.live()[0]!.recording, undefined);
  assert.ok(h.record(id).lines.some((line) => line.text === 'Dominik stopped recording'));
});

test('one recording at a time: the first stays, and only its own id from its own device ends it', () => {
  const h = ceo();
  const id = h.log.start(h.chat.id, PC);
  h.note(id, MOMO);
  h.log.tellRecording(h.chat.id, id, PC, { id: 'rec_1', startedAt: 1000 });
  h.note(id, MOMO, { id: 'rec_2', startedAt: 2000 });
  assert.equal(h.record(id).recording?.id, 'rec_1', 'a second one does not take its place');
  h.note(id, MOMO, { id: 'rec_2' });
  h.note(id, MOMO, { id: 'rec_1' });
  h.log.tellRecording(h.chat.id, id, PC, { id: 'rec_other' });
  assert.equal(h.record(id).recording?.id, 'rec_1', 'neither another id nor another device ends it');
});

test('another person\'s PC tells its recording by the mesh: only a device in the call, named by its person, and gone when it leaves', () => {
  const h = ceo();
  const id = h.log.start(h.chat.id, PC);
  assert.throws(() => h.note(id, MOMO, { id: 'rec_1', startedAt: 1000 }), /Only a device in the call records it/);
  assert.equal(h.record(id).joined, undefined, 'a recording note is no join');
  h.note(id, MOMO);
  h.note(id, MOMO, { id: 'rec_1', startedAt: 1000 });
  assert.deepEqual(h.record(id).recording, { id: 'rec_1', by: 'dev_momo/device:pc', name: 'Momo', startedAt: 1000 });
  h.note(id, MOMO, undefined, true);
  assert.equal(h.record(id).recording, undefined, 'a device that left records nothing');
});

test('a malformed recording in a note changes nothing', () => {
  const h = ceo();
  const id = h.log.start(h.chat.id, PC);
  h.note(id, MOMO);
  for (const bad of ['rec_1', { startedAt: 1 }, { id: '', startedAt: 1 }, { id: 7, startedAt: 1 }, { id: 'rec_1', startedAt: 'now' }]) h.note(id, MOMO, bad);
  assert.equal(h.record(id).recording, undefined);
});

test('on a member\'s PC the start goes to the PC holding the call, with no note of its own here', async () => {
  const h = setup('dev_momo', 'Momo', [pcRecord('dev_ceo', { personId: 'per_ceo' })]);
  const startedAt = h.clock.now();
  h.chats.send({ conversationId: h.chat.id, body: 'Call', kind: 'status', silent: true, authorId: 'system', authorKind: 'system', mentions: [],
    meta: { status: { type: 'note', text: 'Call' }, call: { id: 'call_ceo', participant: 'device:pc', name: 'office', pc: 'dev_ceo', startedAt, lines: [] } } as never });
  const before = h.chats.messages(h.chat.id, { limit: 50 }).length;
  h.log.tellRecording(h.chat.id, 'call_ceo', PC, { id: 'rec_1', startedAt: 1000 });
  await h.tick();
  assert.equal(h.sent.length, 1);
  assert.deepEqual([h.sent[0]!.pc, h.sent[0]!.method, h.sent[0]!.params.op, h.sent[0]!.params.recording], ['dev_ceo', PEER_METHOD, 'note', { id: 'rec_1', startedAt: 1000 }]);
  assert.equal(h.chats.messages(h.chat.id, { limit: 50 }).length, before);
});

test('a phone in the call that leaves does not take the PC\'s recording with it', () => {
  const h = ceo();
  const id = h.log.start(h.chat.id, PC);
  h.log.start(h.chat.id, PHONE);
  h.log.tellRecording(h.chat.id, id, PC, { id: 'rec_1', startedAt: 1000 });
  h.log.end(id, PHONE.key);
  assert.equal(h.record(id).recording?.id, 'rec_1');
});

test('while someone is in whose app draws no sign, no start is noted; once that app says it draws it, one is', () => {
  const h = ceo();
  const id = h.log.start(h.chat.id, PC);
  h.note(id, OLD_MOMO);
  h.log.tellRecording(h.chat.id, id, PC, { id: 'rec_1', startedAt: 1000 });
  assert.equal(h.record(id).recording, undefined, 'Momo would not see it');
  h.note(id, { ...OLD_MOMO, signs: 'yes' });
  h.log.tellRecording(h.chat.id, id, PC, { id: 'rec_1', startedAt: 1000 });
  assert.equal(h.record(id).recording, undefined, 'only a plain true counts');
  h.note(id, MOMO);
  h.log.tellRecording(h.chat.id, id, PC, { id: 'rec_2', startedAt: 2000 });
  assert.equal(h.record(id).recording?.id, 'rec_2', 'updated and back on the same leg');
});

test('someone who comes in with an app that draws no sign ends the recording, and stays in the call', () => {
  const h = ceo();
  const id = h.log.start(h.chat.id, PC);
  h.log.tellRecording(h.chat.id, id, PC, { id: 'rec_1', startedAt: 1000 });
  h.note(id, OLD_MOMO);
  assert.deepEqual([h.record(id).recording, h.record(id).joined?.map((leg) => leg.name)], [undefined, ['MacBook']]);
  assert.equal(h.live()[0]!.recording, undefined);
});

test('the person at the PC holding the call counts as well; a leg that comes back with an older app ends the recording', () => {
  const h = ceo();
  const id = h.log.start(h.chat.id, { key: PC.key, name: PC.name });
  h.note(id, MOMO);
  h.note(id, MOMO, { id: 'rec_1', startedAt: 1000 });
  assert.equal(h.record(id).recording, undefined, 'the holder would not see it');
  h.log.showsRecording(PC);
  h.note(id, MOMO, { id: 'rec_1', startedAt: 1000 });
  assert.equal(h.record(id).recording?.name, 'Momo');
  h.note(id, OLD_MOMO);
  assert.equal(h.record(id).recording, undefined);
});

test('a seat in a Teams, Meet or Zoom meeting keeps a start out, and ends a recording when it comes in', () => {
  const h = ceo();
  const id = h.log.start(h.chat.id, PC);
  h.log.tellRecording(h.chat.id, id, PC, { id: 'rec_1', startedAt: 1000 });
  h.log.joinDevice(h.chat.id, id, { key: OUTSIDE_LEG, name: 'Google Meet' });
  assert.equal(h.record(id).recording, undefined, 'ended as the meeting was linked');
  h.log.tellRecording(h.chat.id, id, PC, { id: 'rec_2', startedAt: 2000 });
  assert.equal(h.record(id).recording, undefined, 'not started while it is linked');
  h.log.end(id, OUTSIDE_LEG);
  h.log.tellRecording(h.chat.id, id, PC, { id: 'rec_3', startedAt: 3000 });
  assert.equal(h.record(id).recording?.id, 'rec_3', 'the link is gone');
});

test('agents and the Audio Port keep no recording out and end none', () => {
  const h = ceo();
  const id = h.log.start(h.chat.id, PC);
  h.log.join(h.chat.id, id, 'ag_jonas');
  h.log.tellRecording(h.chat.id, id, PC, { id: 'rec_1', startedAt: 1000 });
  assert.equal(h.record(id).recording?.id, 'rec_1');
  h.log.joinDevice(h.chat.id, id, { key: AUDIO_PORT_LEG, name: 'Audio Port' });
  assert.equal(h.record(id).recording?.id, 'rec_1');
});
