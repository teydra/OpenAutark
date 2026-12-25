// 7.1.16: who leaves with a hang-up when a person has two devices in a call and one of them sits in it quiet (quiet-out.ts).
// The one with their sound hangs up: the person has left, on every PC. A lost connection, a phone that only moved to another
// PC, a hang-up on the quiet one and a room leave the other device in. Synthetic people: Ava's PC holds the row, Ben's PC
// tells his devices by note, some devices of Ben and Ava are on her PC. No devices, no audio.
// Owns: these assertions only. Never: when a leave ends a call (call-meeting.test.ts) or whose sound it is (call-audio.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { audioLegs } from '../../../src/shared/model/call-audio.ts';
import { callDevices, callHolder, callRecord, type CallDevice, type CallRecord } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog, writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { servePeer } from '../../../src/runtime/calls/call-peer.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { agent, harness } from '../chat/harness.ts';

const AVA = { key: 'pc', name: 'office', personId: 'user:1' };
const BEN_WINDOW = { participant: 'device:pc', name: 'laptop', pc: 'dev_ben', person: 'Ben', personId: 'user:2', stay: 'ben-window' };
const BEN_PHONE = { participant: 'device:mobile', name: 'mobile', pc: 'dev_ben', person: 'Ben', personId: 'user:2', stay: 'ben-phone' };
/** Ben's devices that are linked to Ava's PC. */
const HERE_PHONE = { key: 'bphone', name: 'handset', personId: 'user:2', stay: 'here-phone' }, HERE_TABLET = { key: 'btablet', name: 'tablet', personId: 'user:2', stay: 'here-tablet' };
const AVA_LEG = 'dev_ava/device:pc', WINDOW = 'dev_ben/device:pc', MOBILE = 'dev_ben/device:mobile';
const pcRecord = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({ id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });

type Kind = 'two' | 'group' | 'room';

/** Ava's PC (`self`) holds the row in a chat of her and Ben, with Dee in a group; `holder`: her device there that called, else her window. */
function setup(t: { after: (fn: () => void) => void }, kind: Kind, holder: CallDevice = { ...AVA, stay: 'ava-window' }) {
  const h = harness();
  h.org.add(agent('ag_cleo', 'Cleo'));
  const chat = h.chats.create({ agentIds: ['ag_cleo'], createdBy: HUMAN_ID, lead: 'ag_cleo', ...(kind === 'room' ? { settings: { room: true as const } } : {}) });
  for (const id of kind === 'group' ? ['per_ben', 'per_dee'] : ['per_ben']) h.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, ?, 'human', 1)", [chat.id, id]);
  const repo = new DevicesRepo(h.db);
  repo.upsert(pcRecord('dev_ava', { self: true }));
  giveUser(h.db, 'per_ben', 'human', 1);
  repo.upsert(pcRecord('dev_ben', { personId: 'per_ben' }));
  Object.assign(h.services, { settings: { get: () => ({ profile: { name: 'Ava' } }) }, devices: { online: () => true, call: async () => ({ ok: true }) } });
  const s = h.services as RuntimeServices, log = new CallLog(() => s);
  t.after(() => log.stop());
  const callId = log.start(chat.id, holder);
  const row = () => h.chats.messages(chat.id, { limit: 200 }).find((message) => callRecord(message)?.id === callId)!;
  const record = (): CallRecord => callRecord(row())!;
  const note = (device: object, how: { left?: true; hungUp?: true; from?: string } = {}) =>
    servePeer(s, { op: 'note', conversationId: chat.id, callId, device, left: how.left === true, ...(how.hungUp ? { hungUp: true } : {}), ...(how.from ? { handoff: { from: how.from } } : {}) }, 'dev_ben', log);
  return {
    s, chat, log, callId, record, note,
    /** Who is in, the quiet ones marked, in the row's order. */
    legs: () => callDevices(record()).map((leg) => `${callHolder(leg)}${'quiet' in leg && leg.quiet ? ' quiet' : ''}`),
    sound: () => [...audioLegs(record())].sort(),
    /** One of my own other PCs says a join or leave in the chat. */
    mine: (details: object) => h.chats.send({ conversationId: chat.id, body: 'note', kind: 'status', silent: true, authorId: 'system', authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'note', details: { callId, ...details } } } }),
    /** Ben is in with his window, then took his sound to his phone: the window sits in the call quiet. */
    benOnPhone: () => { note(BEN_WINDOW); note(BEN_PHONE, { from: WINDOW }); },
    /** The same with his tablet and phone on this PC. */
    benHere: () => { log.attach(chat.id, callId, HERE_TABLET, { handoff: true }); log.attach(chat.id, callId, HERE_PHONE, { handoff: true }); },
  };
}

test('a call of two people: Ben hangs up on the phone with his sound, his quiet window goes with it, and the call is over', (t) => {
  const h = setup(t, 'two');
  h.benOnPhone();
  assert.deepEqual([h.legs(), h.sound()], [[AVA_LEG, `${WINDOW} quiet`, MOBILE], [AVA_LEG, MOBILE]]);
  h.note(BEN_PHONE, { left: true, hungUp: true });
  assert.ok(h.record().endedAt !== undefined);
});

test('a group goes on without him: both his devices are out, nobody has his sound, and the window\'s own PC reads that its stay is over', (t) => {
  const h = setup(t, 'group');
  h.benOnPhone();
  h.note(BEN_PHONE, { left: true, hungUp: true });
  assert.deepEqual([h.record().endedAt, h.legs(), h.sound()], [undefined, [AVA_LEG], [AVA_LEG]]);
  assert.deepEqual([...(h.record().out ?? [])].sort(), ['ben-phone', 'ben-window']);
  h.note(BEN_WINDOW);
  assert.deepEqual(h.legs(), [AVA_LEG], 'a late word of that stay brings nobody back');
  h.note({ ...BEN_WINDOW, stay: 'ben-again' });
  assert.deepEqual([h.legs(), h.sound()], [[AVA_LEG, WINDOW], [AVA_LEG, WINDOW]], 'he comes back by a new Join, with his sound');
});

test('in a room the window stays in and has his sound', (t) => {
  const h = setup(t, 'room');
  h.benOnPhone();
  h.note(BEN_PHONE, { left: true, hungUp: true });
  assert.deepEqual([h.legs(), h.sound()], [[AVA_LEG, WINDOW], [AVA_LEG, WINDOW]]);
});

test('no hang-up of the person: the phone lost its connection, or was the quiet one, or only went on by another way – the other device stays in and the call goes on', (t) => {
  const lost = setup(t, 'two');
  lost.benOnPhone();
  lost.note(BEN_PHONE, { left: true });
  assert.deepEqual([lost.record().endedAt, lost.legs(), lost.sound()], [undefined, [AVA_LEG, WINDOW], [AVA_LEG, WINDOW]], 'a lost connection');

  const quiet = setup(t, 'two');
  quiet.benOnPhone();
  quiet.note(BEN_WINDOW, { left: true, hungUp: true });
  assert.deepEqual([quiet.record().endedAt, quiet.legs(), quiet.sound()], [undefined, [AVA_LEG, MOBILE], [AVA_LEG, MOBILE]], 'the quiet window');

  const moved = setup(t, 'two');
  moved.benOnPhone();
  moved.note({ ...BEN_PHONE, next: 'ben-phone-2' }, { left: true, hungUp: true });
  assert.equal(moved.record().endedAt, undefined);
  assert.ok(moved.legs().includes(`${WINDOW} quiet`), `the phone went on: ${moved.legs().join(', ')}`);
});

test('7.1.19: Ava takes the call to a phone whose connection is closed by then: nobody hung up, the call of two goes on at her window', (t) => {
  const h = setup(t, 'two');
  h.note(BEN_WINDOW);
  h.log.attach(h.chat.id, h.callId, { key: 'aphone', name: 'phone', personId: 'user:1', stay: 'ava-phone' }, { handoff: true, signal: AbortSignal.abort() });
  assert.deepEqual([h.record().endedAt, [...h.legs()].sort(), h.sound()], [undefined, [AVA_LEG, WINDOW], [AVA_LEG, WINDOW]]);
});

test('his devices on the PC that holds the call: the phone hangs up, the quiet tablet is let go here too; a lost connection and a room keep it', (t) => {
  for (const [kind, dropped, stays] of [['group', false, false], ['group', true, true], ['room', false, true]] as const) {
    const h = setup(t, kind), what = `${kind}${dropped ? ', dropped' : ''}`;
    h.benHere();
    assert.deepEqual(h.legs(), [AVA_LEG, 'dev_ava/device:btablet quiet', 'dev_ava/device:bphone'], what);
    h.log.end(h.callId, 'bphone', dropped);
    assert.deepEqual(h.legs(), stays ? [AVA_LEG, 'dev_ava/device:btablet'] : [AVA_LEG], what);
    assert.equal(h.log.live(h.chat.id, h.callId, 'btablet'), stays, `${what}: its leg here`);
    assert.equal(h.record().endedAt, undefined, what);
  }
});

test('hung up on the quiet tablet there: only the tablet leaves', (t) => {
  const h = setup(t, 'group');
  h.benHere();
  h.log.end(h.callId, 'btablet');
  assert.deepEqual([h.legs(), h.sound()], [[AVA_LEG, 'dev_ava/device:bphone'], ['dev_ava/device:bphone', AVA_LEG].sort()]);
  assert.equal(h.log.live(h.chat.id, h.callId, 'bphone'), true);
});

test('my phone on my other PC has my sound and hangs up by its note: my quiet tablet on the PC that holds the call is let go', (t) => {
  const h = setup(t, 'group');
  const phone = { participant: 'device:mine', name: 'my phone', pc: 'dev_second', personId: 'user:1', stay: 'my-phone' }, tablet = 'dev_ava/device:tablet';
  h.note(BEN_WINDOW);
  h.log.attach(h.chat.id, h.callId, { key: 'tablet', name: 'tablet', personId: 'user:1', stay: 'my-tablet' }, { handoff: false });
  h.mine({ device: phone, handoff: { from: AVA_LEG } });
  assert.deepEqual(h.sound(), [WINDOW, 'dev_second/device:mine'].sort());
  h.mine({ device: phone, left: true, hungUp: true });
  assert.equal(h.legs().includes(tablet), false, h.legs().join(', '));
  assert.equal(h.log.live(h.chat.id, h.callId, 'tablet'), false, 'its leg here');
  assert.ok(h.legs().includes(WINDOW), 'Ben talks on');
});

/** My phone has my sound through my second PC, my tablet sits quiet in the call on the PC that holds it; my third PC is there too. */
function myPhoneAndTablet(t: { after: (fn: () => void) => void }) {
  const h = setup(t, 'group'), repo = new DevicesRepo(h.s.db);
  for (const id of ['dev_second', 'dev_third']) repo.upsert(pcRecord(id));
  const phone = { participant: 'device:mine', name: 'my phone', pc: 'dev_second', personId: 'user:1', stay: 'my-phone' };
  h.note(BEN_WINDOW);
  h.log.attach(h.chat.id, h.callId, { key: 'tablet', name: 'tablet', personId: 'user:1', stay: 'my-tablet' }, { handoff: false });
  h.mine({ device: phone, handoff: { from: AVA_LEG } });
  assert.deepEqual(h.sound(), [WINDOW, 'dev_second/device:mine'].sort());
  return { h, phone, tablet: 'dev_ava/device:tablet', again: 'dev_third/device:mine' };
}

test('my phone hung up and is in again through another PC by a new stay before its hang-up is told: that leg stays in, the quiet tablet goes', (t) => {
  const { h, phone, tablet, again } = myPhoneAndTablet(t);
  // its Join asked against an older row there, which still had my sound on the window: the sound stays with the first stay
  h.mine({ device: { ...phone, pc: 'dev_third', stay: 'my-phone-2' }, handoff: { from: AVA_LEG } });
  assert.deepEqual(h.sound(), [WINDOW, 'dev_second/device:mine'].sort());
  h.mine({ device: phone, left: true, hungUp: true });
  assert.equal(h.legs().some((leg) => leg.startsWith(tablet)), false, h.legs().join(', '));
  assert.ok(h.legs().includes(again), h.legs().join(', '));
  assert.equal(h.record().endedAt, undefined);
});

test('my phone went on through another PC, which tells the end of its earlier stay: nobody hung up, so the quiet tablet stays in', (t) => {
  const { h, phone, tablet, again } = myPhoneAndTablet(t);
  h.mine({ device: { ...phone, pc: 'dev_third', next: 'my-phone-2' }, left: true, hungUp: true });
  assert.equal(h.legs().some((leg) => leg.startsWith('dev_second/')), false, h.legs().join(', '));
  assert.ok(h.legs().some((leg) => leg.startsWith(again)), h.legs().join(', '));
  assert.ok(h.legs().some((leg) => leg.startsWith(tablet)), h.legs().join(', '));
  assert.equal(h.log.live(h.chat.id, h.callId, 'tablet'), true, 'its leg here');
  assert.deepEqual(h.sound(), [WINDOW, again].sort(), 'my sound went along with the phone, not to my window that holds the call');
});

const MY_TABLET = { key: 'tablet', name: 'tablet', personId: 'user:1', stay: 'my-tablet' }, MY_PHONE = { key: 'dev_phone', name: 'my phone', personId: 'user:1', stay: 'my-phone' };
const TABLET = 'dev_ava/device:tablet', ON_THIRD = 'dev_third/device:dev_phone', ON_SECOND = 'dev_second/device:dev_phone';
/** My phone as my third PC tells of it. */
const PHONE_THERE = { participant: 'device:dev_phone', name: 'my phone', pc: 'dev_third', personId: 'user:1' };

test('7.1.19: my phone holds the call here and is in it by my third PC too: Join on my tablet makes the phone quiet on both, so its page goes quiet wherever it sits', (t) => {
  const h = setup(t, 'group', MY_PHONE), repo = new DevicesRepo(h.s.db);
  repo.upsert(pcRecord('dev_third'));
  h.mine({ device: PHONE_THERE });
  h.log.attach(h.chat.id, h.callId, MY_TABLET, { handoff: true });
  assert.deepEqual([h.legs(), h.sound()], [[TABLET, `${ON_THIRD} quiet`, 'dev_ava/device:dev_phone quiet'], [TABLET]]);
});

/** My phone holds the call on this PC with my sound, my tablet sits in it quiet, Ben's window is in too. */
function phoneHolds(t: { after: (fn: () => void) => void }, kind: Kind) {
  const h = setup(t, kind, MY_PHONE), repo = new DevicesRepo(h.s.db);
  for (const id of ['dev_second', 'dev_third']) repo.upsert(pcRecord(id));
  h.note(BEN_WINDOW);
  h.log.attach(h.chat.id, h.callId, MY_TABLET, { handoff: true });
  h.log.attach(h.chat.id, h.callId, MY_PHONE, { handoff: true });
  assert.ok(h.legs().includes(`${TABLET} quiet`), h.legs().join(', '));
  return h;
}

/** Then the phone went on through my third PC: my quiet tablet holds the call here, my sound is on the phone. */
function tabletHolds(t: { after: (fn: () => void) => void }, kind: Kind) {
  const h = phoneHolds(t, kind);
  h.mine({ device: { ...PHONE_THERE, stay: 'my-phone', next: 'my-phone-2' }, left: true, hungUp: true });
  assert.deepEqual([h.record().endedAt, callHolder(h.record()), h.legs().sort(), h.sound()], [undefined, TABLET, [TABLET, WINDOW, ON_THIRD].sort(), [WINDOW, ON_THIRD].sort()], kind);
  return h;
}

test('my phone holds the call here, my tablet sits in it quiet, and the phone goes on through another PC: nobody hung up, the tablet stays in without a microphone', (t) => {
  for (const kind of ['two', 'group'] as const) {
    const h = tabletHolds(t, kind);
    assert.deepEqual([h.log.live(h.chat.id, h.callId, 'tablet'), h.log.soundElsewhere(h.chat.id, h.callId, MY_TABLET)], [true, true], kind);
  }
});

test('my quiet tablet holds the call and I hang up on the phone with my sound: the tablet leaves too – a call of two is over, a group goes on without me, a room keeps the tablet', (t) => {
  type Setup = ReturnType<typeof setup>;
  const ways: Record<string, (h: Setup) => void> = {
    'told by the PC the phone is on': (h) => { h.mine({ device: { ...PHONE_THERE, stay: 'my-phone-2' }, left: true, hungUp: true }); },
    'pressed on this PC': (h) => { h.log.attach(h.chat.id, h.callId, { ...MY_PHONE, stay: 'my-phone-2' }); h.log.hangUp(h.callId, 'dev_phone'); },
  };
  for (const [way, hangUp] of Object.entries(ways)) {
    const two = tabletHolds(t, 'two');
    hangUp(two);
    assert.ok(two.record().endedAt !== undefined, `two, ${way}: ${two.legs().join(', ')}`);

    const group = tabletHolds(t, 'group');
    hangUp(group);
    assert.deepEqual([group.record().endedAt, group.legs(), group.sound(), group.log.live(group.chat.id, group.callId, 'tablet')], [undefined, [WINDOW], [WINDOW], false], `group, ${way}`);
    assert.ok(group.record().out?.includes('my-tablet'), `group, ${way}: its page reads that it is out`);
    group.note(BEN_WINDOW, { left: true, hungUp: true });
    assert.ok(group.record().endedAt !== undefined, `group, ${way}: the last one out ends it`);

    const room = tabletHolds(t, 'room');
    hangUp(room);
    assert.deepEqual([room.record().endedAt, room.legs().sort(), room.sound()], [undefined, [TABLET, WINDOW].sort(), [TABLET, WINDOW].sort()], `room, ${way}`);
  }
});

test('my quiet tablet holds the call and nobody hangs up: the phone lost its connection, or went on once more – the tablet stays in', (t) => {
  const lost = tabletHolds(t, 'two');
  lost.mine({ device: { ...PHONE_THERE, stay: 'my-phone-2' }, left: true });
  assert.deepEqual([lost.record().endedAt, lost.legs().sort(), lost.sound()], [undefined, [TABLET, WINDOW].sort(), [TABLET, WINDOW].sort()]);

  const moved = tabletHolds(t, 'two');
  moved.mine({ device: { ...PHONE_THERE, pc: 'dev_second', stay: 'my-phone-2', next: 'my-phone-3' }, left: true, hungUp: true });
  assert.deepEqual([moved.record().endedAt, moved.legs().sort(), moved.sound()], [undefined, [TABLET, WINDOW, ON_SECOND].sort(), [WINDOW, ON_SECOND].sort()]);
});

test('my quiet tablet holds the call, my phone hung up and is in again by a new stay before that is told: the tablet leaves, the phone holds the call', (t) => {
  for (const kind of ['two', 'group'] as const) {
    const h = tabletHolds(t, kind);
    h.mine({ device: { ...PHONE_THERE, pc: 'dev_second', stay: 'my-phone-3' } });
    h.mine({ device: { ...PHONE_THERE, stay: 'my-phone-2' }, left: true, hungUp: true });
    assert.deepEqual([h.record().endedAt, callHolder(h.record()), h.legs().sort(), h.sound()], [undefined, ON_SECOND, [ON_SECOND, WINDOW].sort(), [ON_SECOND, WINDOW].sort()], kind);
  }
});

test('the hang-up of the phone comes here before the word that it had gone on: the quiet tablet leaves all the same', (t) => {
  for (const kind of ['two', 'group'] as const) {
    const h = phoneHolds(t, kind);
    h.mine({ device: { ...PHONE_THERE, stay: 'my-phone-2' }, left: true, hungUp: true });
    h.mine({ device: { ...PHONE_THERE, stay: 'my-phone', next: 'my-phone-2' }, left: true, hungUp: true });
    if (kind === 'two') assert.ok(h.record().endedAt !== undefined, h.legs().join(', '));
    else assert.deepEqual([h.record().endedAt, h.legs(), h.sound()], [undefined, [WINDOW], [WINDOW]]);
  }
});

test('the PC that held the call handed it to my quiet tablet on this PC: my hang-up on the phone, on a third PC, takes the tablet along here', (t) => {
  for (const kind of ['two', 'group'] as const) {
    const h = setup(t, kind), callId = 'call_mine', repo = new DevicesRepo(h.s.db);
    for (const id of ['dev_second', 'dev_third']) repo.upsert(pcRecord(id));
    h.log.stop(); // this PC holds nothing from here on
    const row = h.s.chats.send({ conversationId: h.chat.id, body: 'Call from my phone', kind: 'status', silent: true, authorId: 'system', authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call from my phone' }, call: { id: callId, participant: 'device:dev_phone', name: 'my phone', pc: 'dev_second', personId: 'user:1', startedAt: h.record().startedAt, lines: [] } } });
    const log = new CallLog(() => h.s), now = (): CallRecord => callRecord(h.s.chats.message(row.id)!)!;
    t.after(() => log.stop());
    log.attach(h.chat.id, callId, MY_TABLET, { handoff: false });
    const { stay: _stay, ...window } = BEN_WINDOW;
    writeCallRow(h.s, row.id, (record) => ({ ...record, participant: 'device:tablet', name: 'tablet', pc: 'dev_ava', joined: [window, PHONE_THERE], sound: { 'user:1': ON_THIRD }, stays: { [TABLET]: 'my-tablet', [WINDOW]: 'ben-window', [ON_THIRD]: 'my-phone-2' } }));
    assert.equal(log.holder(callId), TABLET, 'this PC writes the call now');
    h.mine({ callId, device: { ...PHONE_THERE, stay: 'my-phone-2' }, left: true, hungUp: true });
    if (kind === 'two') assert.ok(now().endedAt !== undefined, callDevices(now()).map(callHolder).join(', '));
    else assert.deepEqual([now().endedAt, callDevices(now()).map(callHolder), log.live(h.chat.id, callId, 'tablet')], [undefined, [WINDOW], false]);
  }
});

// Today every device of a PC joins as that PC's person (rpc/handlers/calls.ts callDevice): the rule reads the person of a leg, not its PC.
test('two people on one PC: in a call of two the hang-up of the one beside the holder ends it, a lost connection does not; a group and a room go on', (t) => {
  for (const [kind, dropped, ends] of [['two', false, true], ['two', true, false], ['group', false, false], ['room', false, false]] as const) {
    const h = setup(t, kind), what = `${kind}${dropped ? ', dropped' : ''}`;
    h.log.attach(h.chat.id, h.callId, HERE_PHONE, { handoff: true });
    assert.deepEqual(h.legs(), [AVA_LEG, 'dev_ava/device:bphone'], what);
    h.log.end(h.callId, 'bphone', dropped);
    assert.deepEqual([h.record().endedAt !== undefined, h.legs()], [ends, [AVA_LEG]], what);
  }
});

test('my windows on two PCs, each with a stay of its own: my hang-up on the one with my sound takes the quiet one along', (t) => {
  const h = setup(t, 'group');
  h.mine({ device: { participant: 'device:pc', name: 'second', pc: 'dev_second', personId: 'user:1', stay: 'second-window' } });
  h.note(BEN_WINDOW);
  h.log.end(h.callId, 'pc');
  assert.deepEqual([h.record().endedAt, h.record().joined?.map(callHolder)], [undefined, [WINDOW]]);
  assert.ok(h.record().out?.includes('second-window'), 'its own PC reads that it is out');
});

test('Ava hangs up, Ben talks on from the same PC: the device with his sound holds the call, not his quiet one that came first', (t) => {
  const h = setup(t, 'group');
  h.benHere();
  h.log.end(h.callId, 'pc');
  assert.deepEqual([h.record().endedAt, h.legs()], [undefined, ['dev_ava/device:bphone', 'dev_ava/device:btablet quiet']]);
  assert.deepEqual(h.sound(), ['dev_ava/device:bphone']);
});

test('the PC of a quiet device, where another PC holds the call: the row that says its stay is over lets its leg go there', (t) => {
  const h = setup(t, 'group');
  h.log.stop(); // this PC holds nothing from here on
  const row = h.s.chats.send({ conversationId: h.chat.id, body: 'Call from Ben', kind: 'status', silent: true, authorId: 'system', authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call from Ben' }, call: { id: 'call_ben', participant: 'device:pc', name: 'laptop', pc: 'dev_ben', person: 'Ben', personId: 'user:2', startedAt: h.record().startedAt, lines: [] } } });
  const log = new CallLog(() => h.s);
  t.after(() => log.stop());
  log.attach(h.chat.id, 'call_ben', { key: 'tablet', name: 'tablet', personId: 'user:1', stay: 'my-tablet' }, { handoff: false });
  assert.equal(log.live(h.chat.id, 'call_ben', 'tablet'), true);
  writeCallRow(h.s, row.id, (record) => ({ ...record, out: ['my-tablet'] }));
  assert.equal(log.live(h.chat.id, 'call_ben', 'tablet'), false);
});
