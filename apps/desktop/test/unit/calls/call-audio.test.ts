// Meetings 10.12.2026: one sound per person in a running call, read from the call row (shared/model/call-audio.ts) and moved
// only by an explicit handoff the PC holding the row writes. Synthetic people (Ava holds the row, Ben joins from his PC and
// handset), no devices, no audio. The same legs of one person must never both have the sound – not after a late, repeated or
// out-of-order note either.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { audioEpoch, audioLegs, grantAudio, pinAudio, settleAudio, soundLeg, type AudioRow } from '../../../src/shared/model/call-audio.ts';
import { callRecord, type CallRecord } from '../../../src/shared/model/call.ts';
import { outOf, type TalkingChat } from '../../../src/shared/voice/conversation-parts.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { callPeers, servePeer } from '../../../src/runtime/calls/call-peer.ts';
import { ownerPersonId, personOfPc } from '../../../src/runtime/calls/call-row.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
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
  giveUser(h.db, 'per_ben', 'human', 1); // Ben is a user of the company: his PC's record carries his user number
  repo.upsert(pcRecord('dev_ben', { personId: 'per_ben' }));
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Ava' } }) },
    devices: { online: () => true, call: async () => ({ ok: true }) },
  });
  const s = h.services as RuntimeServices;
  const log = new CallLog(() => s);
  const record = (callId: string): CallRecord => h.chats.messages(chat.id, { limit: 200 }).map((m) => callRecord(m)).find((call) => call?.id === callId)!;
  const sound = (callId: string) => [...audioLegs(record(callId))].sort();
  /** Ben's PC tells a join or a leave of one of his legs; `from`: the explicit handoff, asked when `from` (null: nobody) had his sound. */
  const ben = (callId: string, device: typeof BEN_PC, how: { left?: true; from?: string | null } = {}) =>
    servePeer(s, { op: 'note', conversationId: chat.id, callId, device, left: how.left === true, ...(how.from !== undefined ? { handoff: how.from === null ? {} : { from: how.from } } : {}) }, 'dev_ben', log);
  return { ...h, s, chat, log, record, sound, ben };
}

const ROW = { participant: 'device:pc', pc: 'dev_ava', personId: 'user:1' } as const;
const leg = (key: string, extra: Record<string, unknown> = {}) => ({ participant: `device:${key}`, name: key, pc: 'dev_ava', personId: 'user:1', ...extra });
const BEN = { personId: 'user:2', pc: 'dev_ben' };

test('model: one leg alone has its person\'s sound; the entry names the leg; a person with no entry has it on the holder; no holder and several legs: nobody', () => {
  assert.deepEqual([...audioLegs({ ...ROW })], ['dev_ava/device:pc'], 'the holder alone');
  assert.deepEqual([...audioLegs({ ...ROW, sound: { 'user:1': 'dev_ava/device:phone' }, joined: [leg('phone')] })], ['dev_ava/device:phone'], 'the entry');
  assert.deepEqual([...audioLegs({ ...ROW, sound: { 'user:1': 'dev_ava/device:gone' }, joined: [leg('phone')] })], ['dev_ava/device:pc'], 'an entry whose leg is not there: the holder');
  assert.deepEqual([...audioLegs({ ...ROW, joined: [leg('phone')] })], ['dev_ava/device:pc'], 'a row from before the field: the holder, as 3.1.182');
  assert.deepEqual([...audioLegs({ ...ROW, holderOut: true, joined: [leg('phone')] })], ['dev_ava/device:phone'], 'a leg alone');
  assert.deepEqual([...audioLegs({ ...ROW, holderOut: true, joined: [leg('phone'), leg('tablet')] })], [], 'two legs, no holder, no entry: nobody until a handoff');
  assert.deepEqual([...audioLegs({ ...ROW, joined: [leg('phone', BEN)] })].sort(), ['dev_ava/device:pc', 'dev_ben/device:phone'], 'each person has one');
  assert.equal(audioLegs({ ...ROW, personId: undefined, joined: [leg('phone', { personId: undefined })] }).size, 2, 'legs with no proven person are each their own: a name or label never groups them');
  assert.equal(soundLeg({ ...ROW, sound: { 'user:1': 'dev_ava/device:phone' }, joined: [leg('phone')] }, 'user:1'), 'dev_ava/device:phone');
  assert.equal(soundLeg({ ...ROW }, 'user:9'), undefined, 'nobody of that person is in');
});

test('model: grantAudio names the leg and leaves other people alone; pinAudio writes the sound a person has by the fallback down', () => {
  const row = { ...ROW, sound: { 'user:2': 'dev_ben/device:b' }, joined: [leg('phone'), leg('b', BEN)] };
  const moved = grantAudio(row, 'dev_ava/device:phone');
  assert.deepEqual([...audioLegs(moved)].sort(), ['dev_ava/device:phone', 'dev_ben/device:b']);
  assert.equal(grantAudio(moved, 'dev_ava/device:phone'), moved, 'already it');
  assert.equal(grantAudio(moved, 'dev_ava/device:nobody'), moved, 'a leg that is not in the call gets nothing');
  assert.equal((grantAudio({ ...ROW, personId: undefined, joined: [leg('x', { personId: undefined })] }, 'dev_ava/device:x') as { sound?: unknown }).sound, undefined, 'a leg with no person has no entry');
  assert.deepEqual(grantAudio(moved, 'dev_ava/device:pc').sound, { 'user:1': 'dev_ava/device:pc', 'user:2': 'dev_ben/device:b' });
  assert.deepEqual(pinAudio<AudioRow>({ ...ROW, joined: [leg('phone')] }, 'user:1').sound, { 'user:1': 'dev_ava/device:pc' });
  const pinned = pinAudio<AudioRow>({ ...ROW, sound: { 'user:1': 'dev_ava/device:pc' } }, 'user:1');
  assert.equal(pinAudio(pinned, 'user:1'), pinned, 'written already');
});

test('model: a write settles the sound – a leaving sound leg gives it to the person\'s newest remaining leg, a holder change touches nothing, the epoch moves with who has one', () => {
  const before = { ...ROW, audioSeq: 2, sound: { 'user:2': 'dev_ben/device:a' }, joined: [leg('a', BEN), leg('b', BEN), leg('c', BEN)] };
  const quiet = settleAudio(before, { ...before, joined: [before.joined[0], before.joined[2]] });
  assert.equal(audioEpoch(quiet), 2, 'a quiet leg left: nobody\'s sound changed');
  const left = settleAudio(before, { ...before, joined: [before.joined[1], before.joined[2]] });
  assert.equal(left.sound?.['user:2'], 'dev_ben/device:c', 'the sound leg left, two stay: the newest has it, in the same write');
  assert.equal(audioEpoch(left), 3);
  const last = settleAudio(left, { ...left, joined: [] });
  assert.equal(last.sound, undefined, 'the last leg of a person takes its entry along');
  const ben = { participant: 'device:a', pc: 'dev_ben', personId: 'user:2', audioSeq: 2, sound: { 'user:2': 'dev_ben/device:b' }, joined: [leg('b', BEN), leg('c', BEN)] };
  const handOn = { ...ben, participant: 'device:b', joined: [leg('a', BEN), leg('c', BEN)] };
  assert.equal(settleAudio(ben, handOn), handOn, 'the holder changed (the sound leg is the holder now): the same legs, nothing moves');
  const away = { ...ROW, sound: { 'user:1': 'dev_ava/device:pc' }, joined: [leg('b'), leg('c')] };
  assert.equal(settleAudio<AudioRow>(away, { ...ROW, participant: 'device:c', joined: [leg('b')] }).sound?.['user:1'], 'dev_ava/device:c', 'the holder left and the row went to its person\'s next device: it has the sound, not the newest');
  const kept = { ...ROW, participant: 'device:pc', sound: { 'user:2': 'dev_ben/device:a' }, joined: [leg('a', BEN), leg('b', BEN), leg('c', BEN)] };
  assert.equal(settleAudio(kept, { ...kept, joined: [kept.joined[1], kept.joined[2]] }).sound?.['user:2'], 'dev_ben/device:c', 'another person\'s legs: the newest');
  assert.equal(audioEpoch(settleAudio<AudioRow>({ ...ROW }, { ...ROW, joined: [leg('x', BEN)] })), 1, 'another person\'s leg comes in with its sound: a new epoch');
  const same = { ...ROW };
  assert.equal(settleAudio(same, same), same);
});

test('row holder person: the first leg has the sound; a second leg that did not ask stays quiet; the explicit Join moves it and back', () => {
  const h = setup();
  const callId = h.log.start(h.chat.id, AVA);
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc']);
  h.log.joinDevice(h.chat.id, callId, AVA_PHONE); // the plain join (a reconnect, an automatic one)
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc'], 'a plain join takes nothing');
  assert.equal(h.log.attach(h.chat.id, callId, AVA_TABLET, { handoff: false }).kind, 'join', 'a join that did not ask stays a leg');
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc']);
  assert.equal(h.record(callId).joined?.length, 2);
  const taken = h.log.attach(h.chat.id, callId, AVA_PHONE, { handoff: true }); // the explicit Join
  assert.equal(taken.kind, 'take');
  assert.deepEqual(h.sound(callId), ['dev_ava/device:phone'], 'the handset has it, the office PC and the tablet are quiet');
  assert.equal(h.record(callId).participant, 'device:phone');
  assert.equal(h.log.attach(h.chat.id, callId, AVA, { handoff: false }).kind, 'join', 'the office PC coming back without asking');
  assert.deepEqual(h.sound(callId), ['dev_ava/device:phone'], 'still the handset');
  h.log.attach(h.chat.id, callId, AVA, { handoff: true });
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc']);
  assert.ok(audioEpoch(h.record(callId)) >= 2, 'every move moved the epoch');
});

test('MUST 1: an implicit join – a speech line, the audio port, a reconnect – of a second device never brings the person\'s sound; only handoff true does', () => {
  const h = setup();
  const callId = h.log.start(h.chat.id, AVA);
  const benPc = { key: 'bpc', name: 'bench', personId: 'user:2' }, benPhone = { key: 'bphone', name: 'handset', personId: 'user:2' };
  h.log.start(h.chat.id, benPc); // Ben's first device comes into Ava's running call: it has his sound
  assert.deepEqual(h.sound(callId), ['dev_ava/device:bpc', 'dev_ava/device:pc']);
  assert.equal(h.log.start(h.chat.id, benPhone), callId, 'a speech line from his handset (messages.ts) joins the call');
  assert.equal(h.record(callId).joined?.some((one) => one.participant === 'device:bphone'), true, 'it is in');
  assert.deepEqual(h.sound(callId), ['dev_ava/device:bpc', 'dev_ava/device:pc'], 'and has no sound');
  const benTablet = { key: 'btablet', name: 'tablet', personId: 'user:2' };
  h.log.attach(h.chat.id, callId, benTablet, {}); // the audio port and the realtime session pass no option
  assert.deepEqual(h.sound(callId), ['dev_ava/device:bpc', 'dev_ava/device:pc']);
  h.log.attach(h.chat.id, callId, benPhone, { handoff: true }); // the page's Join
  assert.deepEqual(h.sound(callId), ['dev_ava/device:bphone', 'dev_ava/device:pc'], 'the explicit Join moves it');
  assert.equal(h.log.start(h.chat.id, benTablet, undefined, undefined, { handoff: false }), callId);
  assert.deepEqual(h.sound(callId), ['dev_ava/device:bphone', 'dev_ava/device:pc'], 'calls.start with handoff false changes nothing');
});

test('MUST 1: a take nobody asked for joins quietly – a speech line, a reconnect or an option-less attach of the holder\'s own person never moves the sound', () => {
  const h = setup();
  const callId = h.log.start(h.chat.id, AVA);
  assert.equal(h.log.start(h.chat.id, AVA_PHONE), callId, 'a speech line from her handset (messages.ts passes nothing)');
  assert.equal(h.record(callId).joined?.some((one) => one.participant === 'device:phone'), true, 'the handset is in the call');
  assert.equal(h.record(callId).participant, 'device:pc', 'the office PC still holds it');
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc'], 'and has the sound');
  h.log.attach(h.chat.id, callId, AVA_PHONE, { handoff: true }); // the explicit Join moves it to the handset
  assert.deepEqual(h.sound(callId), ['dev_ava/device:phone']);
  assert.equal(h.log.attach(h.chat.id, callId, AVA, {}).kind, 'join', 'the office PC reconnecting asks for nothing');
  assert.equal(h.log.attach(h.chat.id, callId, AVA_PHONE, {}).kind, 'join', 'nor does the handset that holds it');
  assert.equal(h.log.start(h.chat.id, AVA), callId, 'nor a speech line from the office PC');
  assert.deepEqual(h.sound(callId), ['dev_ava/device:phone'], 'the sound stays on the handset');
  assert.equal(h.record(callId).participant, 'device:phone');
});

test('MUST 2: the person id a PC\'s note gets is the one that PC\'s own calls use – on both sides one rule, never the note\'s', () => {
  const h = setup();
  const callId = h.log.start(h.chat.id, AVA);
  const ben = harness();
  const there = new DevicesRepo(ben.db);
  giveUser(ben.db, 'per_ben', 'human', 1);
  there.upsert(pcRecord('dev_ben', { self: true, personId: 'per_ben' }));
  const named = ownerPersonId(ben.services as RuntimeServices);
  assert.match(named, /^user:\d+$/, 'what Ben\'s own PC names him');
  assert.notEqual(named, ownerPersonId(h.services as RuntimeServices), 'not Ava');
  h.ben(callId, BEN_PC);
  assert.equal(h.record(callId).joined?.find((one) => one.participant === 'device:pc' && one.pc === 'dev_ben')?.personId, named, 'his leg is named as his own PC names it, not by the link\'s member id');
  assert.equal(personOfPc({ id: 'dev_x' }), 'pc:dev_x', 'a PC with no user number is its own person');
  assert.equal(personOfPc({ id: 'dev_x', user: 3 }), 'user:3');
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
  h.ben(callId, BEN_MOBILE, { from: 'dev_ben/device:pc' }); // the explicit handoff to the handset
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:mobile'], 'the handset has it, the laptop is quiet');
  assert.equal(h.record(callId).participant, 'device:pc', 'Ava still holds the row');
  assert.equal(h.record(callId).personId, 'user:1');
  const moved = audioEpoch(h.record(callId));
  h.ben(callId, BEN_PC, { from: 'dev_ben/device:pc' }); // a late handoff asked when the laptop had it (delivered after the move)
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:mobile'], 'the late note moves nothing back');
  h.ben(callId, BEN_MOBILE, { from: 'dev_ben/device:pc' }); // the handset's own note again
  assert.equal(audioEpoch(h.record(callId)), moved, 'a repeated handoff is no new move');
  h.ben(callId, BEN_PC, { from: 'dev_ben/device:mobile' }); // the laptop asks again, seeing where it is now
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:pc']);
  for (const step of [afterFirst, moved]) assert.ok(step <= audioEpoch(h.record(callId)), 'the epoch only grows');
});

for (const [where, from] of [['before he was in', null], ['while his laptop had the sound', 'dev_ben/device:pc']] as const) {
  test(`7.1.19: Ben presses Join on his handset and then on his tablet, both ${where}: the later press has the sound, the handset goes quiet`, () => {
    const h = setup(), tablet = { ...BEN_MOBILE, participant: 'device:tablet', name: 'tablet' };
    const callId = h.log.start(h.chat.id, AVA), legs = () => (h.record(callId).joined ?? []).filter((one) => one.quiet).map((one) => one.participant);
    if (from) h.ben(callId, BEN_PC);
    h.clock.set(h.clock.now() + 1000);
    h.ben(callId, BEN_MOBILE, { from });
    assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:mobile']);
    const page: TalkingChat = { holder: 'dev_ben/device:mobile', joined: true } as TalkingChat;
    assert.equal(outOf(page, h.record(callId)), false, 'the handset talks');
    h.clock.set(h.clock.now() + 1000);
    h.ben(callId, tablet, { from }); // it had not heard of the handset's press
    assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:tablet']);
    assert.deepEqual(legs(), [...(from ? ['device:pc'] : []), 'device:mobile']);
    assert.equal(outOf(page, h.record(callId)), true, 'the handset\'s page ends its voice');
  });
}

test('7.1.19: the earlier of two such presses comes here last: it takes nothing from the later one, and neither does a plain join', () => {
  const h = setup(), callId = h.log.start(h.chat.id, AVA), start = h.clock.now();
  h.ben(callId, BEN_PC);
  h.clock.set(start + 2000);
  h.ben(callId, BEN_MOBILE, { from: 'dev_ben/device:pc' });
  h.clock.set(start + 1000);
  h.ben(callId, { ...BEN_MOBILE, participant: 'device:tablet', name: 'tablet' }, { from: 'dev_ben/device:pc' });
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:mobile'], 'made a second before the handset\'s');
  h.clock.set(start + 3000);
  h.ben(callId, BEN_PC);
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:mobile']);
});

test('7.1.19: Ben\'s phone is in the call by two PCs and he presses Join on his laptop: the phone is quiet on both, so its page goes quiet wherever it sits', () => {
  const h = setup(), callId = h.log.start(h.chat.id, AVA);
  h.log.joinDevice(h.chat.id, callId, { key: 'mobile', name: 'mobile', personId: 'user:2' }); // through this PC
  h.ben(callId, BEN_MOBILE); // and through his own
  const page = { holder: 'dev_ben/device:mobile', joined: true, sounds: true } as TalkingChat;
  assert.equal(outOf(page, h.record(callId)), false);
  h.ben(callId, BEN_PC, { from: 'dev_ava/device:mobile' });
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:pc']);
  assert.deepEqual((h.record(callId).joined ?? []).map((one) => [one.participant, one.quiet]), [['device:mobile', true], ['device:mobile', true], ['device:pc', undefined]]);
  assert.equal(outOf(page, h.record(callId)), true);
});

test('MUST 2: a note carries no person – a PC\'s note naming the holder\'s personId joins as that PC\'s person and leaves the holder\'s sound where it is', () => {
  const h = setup();
  const callId = h.log.start(h.chat.id, AVA);
  h.log.joinDevice(h.chat.id, callId, AVA_PHONE);
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc']);
  const forged = { ...BEN_MOBILE, personId: 'user:1', person: 'Ava' };
  h.ben(callId, forged, { from: 'dev_ava/device:pc' }); // an explicit handoff, as if it were Ava's
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:mobile'], 'Ava\'s sound stayed on her office PC; the leg is Ben\'s first, with his own');
  assert.equal(h.record(callId).joined?.find((one) => one.participant === 'device:mobile')?.personId, personOfPc(new DevicesRepo(h.db).get('dev_ben')!), 'the person comes from that PC\'s record, never from the note');
});

test('MUST 3: a handoff is checked against the leg that had this person\'s sound – another person joining or leaving meanwhile does not decline it', () => {
  const h = setup();
  const callId = h.log.start(h.chat.id, AVA);
  h.ben(callId, BEN_PC);
  h.ben(callId, BEN_MOBILE);
  const e = audioEpoch(h.record(callId)); // Ben's handset asks while the laptop has it: the row is at epoch e
  h.log.attach(h.chat.id, callId, AVA_PHONE, { handoff: true }); // Ava moves her own sound meanwhile (her explicit Join): the row's epoch moves, Ben's sound does not
  assert.ok(audioEpoch(h.record(callId)) > e);
  h.ben(callId, BEN_MOBILE, { from: 'dev_ben/device:pc' }); // his note arrives
  assert.deepEqual(h.sound(callId), ['dev_ava/device:phone', 'dev_ben/device:mobile'], 'Ben has it on the handset');
});

test('leaving: a quiet device leaves without moving the sound; the sound leg leaves and the person\'s newest remaining leg has it', () => {
  const h = setup();
  const callId = h.log.start(h.chat.id, AVA);
  h.ben(callId, BEN_PC);
  h.ben(callId, BEN_MOBILE);
  const before = audioEpoch(h.record(callId));
  h.ben(callId, BEN_MOBILE, { left: true });
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:pc'], 'the quiet one left: the laptop stays in with the sound');
  assert.equal(audioEpoch(h.record(callId)), before);
  h.ben(callId, BEN_MOBILE);
  h.ben(callId, BEN_MOBILE, { from: 'dev_ben/device:pc' });
  h.ben(callId, BEN_PC, { left: true });
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:mobile'], 'the sound leg left: the handset is alone');
  const tablet = { ...BEN_PC, participant: 'device:tablet', name: 'tablet' };
  h.ben(callId, BEN_PC);
  h.ben(callId, tablet);
  const sound = audioEpoch(h.record(callId));
  h.ben(callId, BEN_MOBILE, { left: true });
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:tablet'], 'the handset had it: the newest of the two left has it, in the same write');
  assert.ok(audioEpoch(h.record(callId)) > sound, 'and the epoch moved when his sound moved');
  h.ben(callId, BEN_PC, { from: 'dev_ben/device:tablet' });
  assert.deepEqual(h.sound(callId), ['dev_ava/device:pc', 'dev_ben/device:pc'], 'his handoff moves it on');
});

test('7.1.16 model: a quiet leg that gets the sound because its person\'s sound leg is gone is quiet no more; every other quiet leg stays quiet', () => {
  const quiet = { quiet: true as const }, cleo = { personId: 'user:3', pc: 'dev_ben' };
  const before = { ...ROW, audioSeq: 4, sound: { 'user:2': 'dev_ben/device:a', 'user:3': 'dev_ben/device:x' }, joined: [leg('a', BEN), leg('b', { ...BEN, ...quiet }), leg('c', { ...BEN, ...quiet }), leg('x', cleo), leg('y', { ...cleo, ...quiet })] };
  const after = settleAudio(before, { ...before, joined: before.joined.slice(1) });
  assert.deepEqual(after.sound, { 'user:2': 'dev_ben/device:c', 'user:3': 'dev_ben/device:x' });
  assert.deepEqual(after.joined.map((one) => [one.participant, 'quiet' in one]), [['device:b', true], ['device:c', false], ['device:x', false], ['device:y', true]]);
  assert.equal(audioEpoch(after), 5);
});

test('7.1.16: a joined device with its person\'s sound whose start failed (dropStart) is out exactly as one whose connection closed: the sound goes to their quiet device, and with the last one it is free', () => {
  const benPhone = { key: 'bphone', name: 'handset', personId: 'user:2' }, benTablet = { key: 'btablet', name: 'tablet', personId: 'user:2' };
  const gone = (how: 'dropStart' | 'closed') => {
    const h = setup();
    h.log.stop(); // one log on this PC: the one with the played time
    const waits: Array<() => void> = [];
    const log = new CallLog(() => h.s, { set: (fn: () => void) => waits.push(fn), clear: () => undefined });
    const phone = new AbortController(), tablet = new AbortController();
    const leave = (key: string, link: AbortController) => { if (how === 'dropStart') log.dropStart(callId, key); else { link.abort(); for (const over of waits.splice(0)) over(); } };
    const callId = log.start(h.chat.id, AVA);
    log.attach(h.chat.id, callId, benPhone, { handoff: true, signal: phone.signal });
    log.attach(h.chat.id, callId, benTablet, { handoff: true, signal: tablet.signal });
    log.attach(h.chat.id, callId, benPhone, { handoff: true, signal: phone.signal });
    const legs = () => (h.record(callId).joined ?? []).map((one) => `${one.participant}${one.quiet ? ' quiet' : ''}`);
    const seen = [[h.sound(callId), legs()]];
    leave('bphone', phone);
    seen.push([h.sound(callId), legs()]);
    leave('btablet', tablet);
    seen.push([h.sound(callId), legs(), Object.keys(h.record(callId).sound ?? {}).filter((person) => person !== 'user:1')]);
    assert.equal(h.record(callId).endedAt, undefined, 'the other person talks on');
    log.stop();
    return seen;
  };
  const dropped = gone('dropStart');
  assert.deepEqual(dropped, [
    [['dev_ava/device:bphone', 'dev_ava/device:pc'], ['device:bphone', 'device:btablet quiet']],
    [['dev_ava/device:btablet', 'dev_ava/device:pc'], ['device:btablet']],
    [['dev_ava/device:pc'], [], []],
  ]);
  assert.deepEqual(gone('closed'), dropped);
});

test('7.1.16: a device on another PC that leaves with its person\'s sound: their quiet device there gets it and is quiet no more', () => {
  const h = setup();
  const callId = h.log.start(h.chat.id, AVA);
  h.ben(callId, BEN_PC);
  h.ben(callId, BEN_MOBILE);
  h.ben(callId, BEN_MOBILE, { from: 'dev_ben/device:pc' });
  const quiet = () => (h.record(callId).joined ?? []).filter((one) => one.quiet).map((one) => one.participant);
  assert.deepEqual(quiet(), ['device:pc']);
  h.ben(callId, BEN_MOBILE, { left: true });
  assert.deepEqual([h.sound(callId), quiet()], [['dev_ava/device:pc', 'dev_ben/device:pc'], []]);
});

test('room: the holder with the sound leaves and its one quiet device has it; a quiet holder\'s leave keeps the sound leg', () => {
  const h = setup();
  const callId = h.log.start(h.chat.id, AVA);
  h.log.joinDevice(h.chat.id, callId, AVA_PHONE);
  h.log.end(callId, 'pc');
  assert.equal(h.record(callId).participant, 'device:phone');
  assert.deepEqual(h.sound(callId), ['dev_ava/device:phone'], 'the one left has it');
  assert.equal(h.log.attach(h.chat.id, callId, AVA, { handoff: false }).kind, 'join'); // back in beside the handset, a quiet leg (did not ask)
  h.log.joinDevice(h.chat.id, callId, AVA_TABLET);
  assert.deepEqual(h.sound(callId), ['dev_ava/device:phone'], 'the tablet is quiet');
  h.log.end(callId, 'tablet');
  assert.deepEqual(h.sound(callId), ['dev_ava/device:phone'], 'the quiet one left: the sound stays');
  assert.equal(h.record(callId).endedAt, undefined);
});

test('room: the holder with the sound leaves, two quiet devices are left: the one that holds the row has the sound too', () => {
  const h = setup();
  const callId = h.log.start(h.chat.id, AVA);
  h.log.joinDevice(h.chat.id, callId, AVA_PHONE);
  h.log.joinDevice(h.chat.id, callId, AVA_TABLET);
  h.log.end(callId, 'pc');
  assert.equal(h.record(callId).participant, 'device:phone');
  assert.deepEqual(h.sound(callId), ['dev_ava/device:phone'], 'holder and sound never split: the agent\'s voice and the hush go by the holder');
  assert.equal(h.record(callId).endedAt, undefined, 'both stay in the meeting');
  h.log.attach(h.chat.id, callId, AVA_TABLET, { handoff: true });
  assert.deepEqual(h.sound(callId), ['dev_ava/device:tablet'], 'the explicit Join moves it');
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
