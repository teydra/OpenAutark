// Meetings 10.12.2026: one sound per person in a running call, read from the call row (shared/model/call-audio.ts) and moved
// only by an explicit handoff the PC holding the row writes. Synthetic people (Ava holds the row, Ben joins from his PC and
// handset), no devices, no audio. The same legs of one person must never both have the sound – not after a late, repeated or
// out-of-order note either.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { audioEpoch, audioHeldBy, audioLegs, audioViewFresh, fenceAudio, grantAudio } from '../../../src/shared/model/call-audio.ts';
import { callRecord, type CallRecord } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { callPeers, servePeer } from '../../../src/runtime/calls/call-peer.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { agent, harness } from '../chat/harness.ts';

const AVA = { key: 'pc', name: 'office', personId: 'user:1' };
const AVA_PHONE = { key: 'phone', name: 'handset', personId: 'user:1' };
const AVA_TABLET = { key: 'tablet', name: 'tablet', personId: 'user:1' };
const BEN_PC = { participant: 'device:pc', name: 'laptop', pc: 'dev_ben', person: 'Ben', personId: 'user:2' };
const BEN_MOBILE = { participant: 'device:mobile', name: 'mobile', pc: 'dev_ben', person: 'Ben', personId: 'user:2' };
const id = (pc: string, key: string) => `${pc}/device:${key}`;
const pcRecord = (rid: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({ id: rid, name: rid, kind: 'pc', role: 'home', fingerprint: `fp_${rid}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });

/** Ava's PC (`self`) holds the row; Ben's PC is linked and tells his legs by note over the mesh. */
function setup(options: { room?: boolean } = { room: true }) {
  const h = harness();
  h.org.add(agent('ag_cleo', 'Cleo'));
  const chat = h.chats.create({ agentIds: ['ag_cleo'], createdBy: HUMAN_ID, lead: 'ag_cleo', ...(options.room ? { settings: { room: true as const } } : {}) });
  h.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, 'per_ben', 'human', 1)", [chat.id]);
  const repo = new DevicesRepo(h.db);
  repo.upsert(pcRecord('dev_ava', { self: true }));
  repo.upsert(pcRecord('dev_ben', { personId: 'per_ben' }));
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Ava' } }) },
    devices: { online: () => true, call: async () => ({ ok: true }) },
  });
  const s = h.services as RuntimeServices;
  const log = new CallLog(() => s);
  const record = (callId: string): CallRecord => h.chats.messages(chat.id, { limit: 200 }).map((m) => callRecord(m)).find((call) => call?.id === callId)!;
  const sound = (callId: string) => [...audioLegs(record(callId))].sort();
  /** Ben's PC tells a join (optionally the explicit handoff, asked against the epoch `seen`) or a leave of one of his legs. */
  const ben = (callId: string, device: typeof BEN_PC, how: { left?: true; seen?: number } = {}) =>
    servePeer(s, { op: 'note', conversationId: chat.id, callId, device, left: how.left === true, ...(how.seen !== undefined ? { handoff: { seen: how.seen } } : {}) }, 'dev_ben', log);
  return { ...h, s, chat, log, record, sound, ben };
}

const ROW = { participant: 'device:pc', pc: 'dev_ava', personId: 'user:1' } as const;
const leg = (key: string, audio?: number, extra: Record<string, unknown> = {}) => ({ participant: `device:${key}`, name: key, pc: 'dev_ava', personId: 'user:1', ...(audio !== undefined ? { audio } : {}), ...extra });

test('model: one leg alone has its person\'s sound; the newest stamp wins; a tie, a stamp the epoch has not reached or none give nobody', () => {
  assert.deepEqual([...audioLegs({ ...ROW, audioSeq: 1, audio: 1 })], ['dev_ava/device:pc'], 'the holder alone');
  assert.deepEqual([...audioLegs({ ...ROW, audioSeq: 2, audio: 1, joined: [leg('phone', 2)] })], ['dev_ava/device:phone'], 'the newest stamp');
  assert.deepEqual([...audioLegs({ ...ROW, audioSeq: 2, audio: 2, joined: [leg('phone', 2)] })], [], 'a tie: nobody until a handoff');
  assert.deepEqual([...audioLegs({ ...ROW, audioSeq: 2, audio: 1, joined: [leg('phone', 9)] })], [], 'a stamp ahead of the epoch: the row is not trusted');
  assert.deepEqual([...audioLegs({ ...ROW, audioSeq: 2, joined: [leg('phone'), leg('tablet')] })], [], 'two legs and no stamp: nobody');
  assert.deepEqual([...audioLegs({ ...ROW, audioSeq: 2, holderOut: true, audio: 1, joined: [leg('phone'), leg('tablet')] })], [], 'the holder left: its stamp is no leg\'s');
  assert.deepEqual([...audioLegs({ ...ROW, audioSeq: 3, audio: 1, joined: [leg('phone', 3, { personId: 'user:2', pc: 'dev_ben' })] })].sort(), ['dev_ava/device:pc', 'dev_ben/device:phone'], 'each person has one');
  assert.deepEqual([...audioLegs({ ...ROW, joined: [leg('phone')] })], ['dev_ava/device:pc'], 'a row from before the stamps: the holder, as 3.1.182');
  const unproven = { personId: undefined };
  assert.equal(audioLegs({ ...ROW, personId: undefined, audioSeq: 1, audio: 1, joined: [leg('phone', 1, unproven)] }).size, 2, 'legs with no proven person are each their own: a name or label never groups them');
  assert.equal(audioHeldBy(undefined, 'dev_ava/device:pc'), false, 'no row, no sound');
});

test('model: grantAudio moves the person\'s sound and its epoch, leaves other people alone, and is a no-op for the leg that has it', () => {
  const row = { ...ROW, audioSeq: 2, audio: 1, joined: [leg('phone'), leg('b', 2, { personId: 'user:2', pc: 'dev_ben' })] };
  const moved = grantAudio(row, 'dev_ava/device:phone');
  assert.deepEqual([...audioLegs(moved)].sort(), ['dev_ava/device:phone', 'dev_ben/device:b']);
  assert.equal(audioEpoch(moved), 3);
  assert.equal(moved.audio, undefined, 'the holder\'s stamp went');
  assert.equal(grantAudio(moved, 'dev_ava/device:phone'), moved, 'already it');
  assert.equal(grantAudio(moved, 'dev_ava/device:nobody'), moved, 'a leg that is not in the call gets nothing');
  const back = grantAudio(moved, 'dev_ava/device:pc');
  assert.deepEqual([...audioLegs(back)].sort(), ['dev_ava/device:pc', 'dev_ben/device:b']);
  assert.equal(audioEpoch(back), 4);
  assert.equal(back.joined?.find((one) => one.participant === 'device:b')?.audio, 2, 'Ben\'s stamp is untouched');
});

test('model: a view older than the epoch a device has seen is stale; a row write that changes who has a sound moves the epoch', () => {
  assert.equal(audioViewFresh(4, 3), false);
  assert.equal(audioViewFresh(4, 4), true);
  assert.equal(audioViewFresh(undefined, 0), true);
  const before = { ...ROW, audioSeq: 2, audio: 1, joined: [leg('phone', 2, { personId: 'user:2' }), leg('tablet', undefined, { personId: 'user:2' })] };
  assert.equal(audioEpoch(fenceAudio(before, { ...before, joined: [before.joined[0]] })), 2, 'a quiet leg left: nobody\'s sound changed');
  assert.equal(audioEpoch(fenceAudio(before, { ...before, joined: [before.joined[1]] })), 3, 'the sound leg left, the quiet one is alone: it has it now');
  const solo = { ...ROW, audioSeq: 2, holderOut: true as const, audio: 1, joined: [leg('phone'), leg('tablet', 2)] };
  const left = { ...solo, joined: [leg('phone')] };
  assert.equal(audioEpoch(fenceAudio(solo, left)), 3, 'the sound leg left and the other stays: it has it now, a new epoch');
  assert.equal(audioEpoch(fenceAudio({ ...ROW, audioSeq: undefined, joined: [leg('phone')] }, { ...ROW, audioSeq: undefined })), 0, 'a row with no epoch stays as it is');
});

test('row holder person: the first leg has the sound; a second leg that did not ask stays quiet; the explicit Join moves it and back', () => {
  const h = setup();
  const callId = h.log.start(h.chat.id, AVA);
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc']);
  assert.equal(h.record(callId).audioSeq, 1);
  h.log.joinDevice(h.chat.id, callId, AVA_PHONE); // the plain join (a reconnect, an automatic one)
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc'], 'a repeated join takes nothing');
  assert.equal(h.log.attach(h.chat.id, callId, AVA_TABLET, { handoff: false }).kind, 'join', 'a join that did not ask stays a leg');
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc']);
  assert.equal(h.record(callId).joined?.length, 2);
  const taken = h.log.attach(h.chat.id, callId, AVA_PHONE); // the explicit Join
  assert.equal(taken.kind, 'take');
  assert.deepEqual(h.sound(callId), ['dev_ava/device:phone'], 'the handset has it, the office PC and the tablet are quiet');
  assert.equal(h.record(callId).participant, 'device:phone');
  assert.equal(h.log.attach(h.chat.id, callId, AVA, { handoff: false }).kind, 'join', 'the office PC coming back without asking');
  assert.deepEqual(h.sound(callId), ['dev_ava/device:phone'], 'still the handset');
  h.log.attach(h.chat.id, callId, AVA);
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc']);
  assert.ok(audioEpoch(h.record(callId)) >= 3, 'every move moved the epoch');
});

test('non-holder person: Ben\'s first leg has the sound, a second leg and a late or repeated note take nothing, his explicit handoff moves it once', () => {
  const h = setup();
  const callId = h.log.start(h.chat.id, AVA);
  h.ben(callId, BEN_PC);
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:pc'], 'one sound per person');
  const afterFirst = audioEpoch(h.record(callId));
  h.ben(callId, BEN_MOBILE); // his handset joins: a plain second leg
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:pc'], 'not by join order');
  h.ben(callId, BEN_MOBILE); // the same note again
  assert.equal(audioEpoch(h.record(callId)), afterFirst, 'a repeated plain note changes nothing');
  const seen = audioEpoch(h.record(callId));
  h.ben(callId, BEN_MOBILE, { seen }); // the explicit handoff to the handset
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:mobile'], 'the handset has it, the laptop is quiet');
  assert.equal(h.record(callId).participant, 'device:pc', 'Ava still holds the row');
  assert.equal(h.record(callId).personId, 'user:1');
  const moved = audioEpoch(h.record(callId));
  h.ben(callId, BEN_PC, { seen }); // a late handoff asked against the old epoch (delivered after the move)
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:mobile'], 'the late note moves nothing back');
  assert.equal(audioEpoch(h.record(callId)), moved);
  h.ben(callId, BEN_MOBILE, { seen }); // the handset's own note again
  assert.equal(audioEpoch(h.record(callId)), moved, 'a repeated handoff is no new move');
  h.ben(callId, BEN_PC, { seen: moved }); // the laptop asks again against the current epoch
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:pc']);
  for (const step of [afterFirst, seen, moved]) assert.ok(step <= audioEpoch(h.record(callId)), 'the epoch only grows');
});

test('leaving: a quiet device leaves without moving the sound; the sound leg leaves and the one left has it, with two left nobody until a handoff', () => {
  const h = setup();
  const callId = h.log.start(h.chat.id, AVA);
  h.ben(callId, BEN_PC);
  h.ben(callId, BEN_MOBILE);
  const before = audioEpoch(h.record(callId));
  h.ben(callId, BEN_MOBILE, { left: true });
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:pc'], 'the quiet one left: the laptop stays in with the sound');
  assert.equal(audioEpoch(h.record(callId)), before);
  h.ben(callId, BEN_MOBILE);
  h.ben(callId, BEN_MOBILE, { seen: audioEpoch(h.record(callId)) });
  h.ben(callId, BEN_PC, { left: true });
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:mobile'], 'the sound leg left: the handset is alone');
  // three legs of Ben, the sound one leaves: two are left and nobody was asked
  const tablet = { ...BEN_PC, participant: 'device:tablet', name: 'tablet' };
  h.ben(callId, BEN_PC);
  h.ben(callId, tablet);
  const sound = audioEpoch(h.record(callId));
  h.ben(callId, BEN_MOBILE, { left: true });
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc'], 'two quiet legs of Ben, none asked: no sound for him');
  assert.ok(audioEpoch(h.record(callId)) > sound, 'and the epoch moved when his sound went');
  h.ben(callId, tablet, { seen: audioEpoch(h.record(callId)) });
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:tablet'], 'his handoff gives it');
});

test('room: the holder with the sound leaves and its one quiet device has it; a quiet holder\'s leave keeps the sound leg', () => {
  const h = setup();
  const callId = h.log.start(h.chat.id, AVA);
  h.log.joinDevice(h.chat.id, callId, AVA_PHONE);
  h.log.end(callId, 'pc');
  assert.equal(h.record(callId).participant, 'device:phone');
  assert.deepEqual(h.sound(callId), ['dev_ava/device:phone'], 'the one left has it');
  assert.equal(h.record(callId).audio, undefined, 'the leaving holder\'s stamp did not stay on the row');
  assert.equal(h.log.attach(h.chat.id, callId, AVA, { handoff: false }).kind, 'join'); // back in beside the handset, a quiet leg (did not ask)
  h.log.joinDevice(h.chat.id, callId, AVA_TABLET);
  assert.deepEqual(h.sound(callId), ['dev_ava/device:phone'], 'the tablet is quiet');
  h.log.end(callId, 'tablet');
  assert.deepEqual(h.sound(callId), ['dev_ava/device:phone'], 'the quiet one left: the sound stays');
  assert.equal(h.record(callId).endedAt, undefined);
});

test('room: the holder with the sound leaves, two quiet devices are left: nobody has it until the explicit Join', () => {
  const h = setup();
  const callId = h.log.start(h.chat.id, AVA);
  h.log.joinDevice(h.chat.id, callId, AVA_PHONE);
  h.log.joinDevice(h.chat.id, callId, AVA_TABLET);
  h.log.end(callId, 'pc');
  assert.deepEqual(h.sound(callId), [], 'no join order picks one');
  assert.equal(h.record(callId).endedAt, undefined, 'both stay in the meeting');
  h.log.attach(h.chat.id, callId, AVA_TABLET);
  assert.deepEqual(h.sound(callId), ['dev_ava/device:tablet']);
});

test('calls.peers: every joined device is a peer, and the row says whose audio is live – with the epoch, and false without a row or a seat', () => {
  const h = setup();
  const callId = h.log.start(h.chat.id, AVA);
  h.log.joinDevice(h.chat.id, callId, AVA_PHONE);
  h.ben(callId, BEN_PC);
  h.ben(callId, BEN_MOBILE);
  const office = callPeers(h.s, h.chat.id, callId, 'pc', h.log);
  assert.deepEqual([office.me, office.audio, office.epoch], ['dev_ava/device:pc', true, audioEpoch(h.record(callId))]);
  assert.deepEqual(office.peers.map((peer) => [peer.id, peer.audio]).sort(), [['dev_ava/device:phone', false], ['dev_ben/device:mobile', false], ['dev_ben/device:pc', true]], 'video peers all, audio only the sound legs');
  assert.equal(callPeers(h.s, h.chat.id, callId, 'phone', h.log).audio, false, 'the quiet handset');
  assert.equal(callPeers(h.s, h.chat.id, callId, 'ghost', h.log).audio, false, 'not in the call');
  assert.deepEqual(callPeers(h.s, h.chat.id, 'call_missing', 'pc', h.log), { me: 'dev_ava/device:pc', audio: false, epoch: 0, peers: [] }, 'no row: no sound');
  h.log.end(callId, 'pc'); // ended or left: the answer is false again
  assert.equal(callPeers(h.s, h.chat.id, callId, 'pc', h.log).audio, false);
});
