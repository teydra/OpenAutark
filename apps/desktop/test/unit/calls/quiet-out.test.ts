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
});

test('my phone holds the call here, my tablet sits in it quiet, and the phone goes on through another PC: nobody hung up, the tablet stays in quiet; the phone hangs up there, and it has my sound', (t) => {
  for (const kind of ['two', 'group'] as const) {
    const h = setup(t, kind, { key: 'dev_phone', name: 'my phone', personId: 'user:1', stay: 'my-phone' }), tablet = 'dev_ava/device:tablet', again = 'dev_third/device:dev_phone';
    new DevicesRepo(h.s.db).upsert(pcRecord('dev_third'));
    h.note(BEN_WINDOW);
    h.log.attach(h.chat.id, h.callId, { key: 'tablet', name: 'tablet', personId: 'user:1', stay: 'my-tablet' }, { handoff: true });
    h.log.attach(h.chat.id, h.callId, { key: 'dev_phone', name: 'my phone', personId: 'user:1', stay: 'my-phone' }, { handoff: true });
    assert.ok(h.legs().includes(`${tablet} quiet`), h.legs().join(', '));
    const phone = { participant: 'device:dev_phone', name: 'my phone', pc: 'dev_third', personId: 'user:1' };
    h.mine({ device: { ...phone, stay: 'my-phone', next: 'my-phone-2' }, left: true, hungUp: true });
    assert.deepEqual([h.record().endedAt, h.legs().sort(), h.sound()], [undefined, [tablet, WINDOW, again].sort(), [WINDOW, again].sort()], kind); // it holds the call's place now, the sound went along with the phone
    assert.deepEqual([h.log.live(h.chat.id, h.callId, 'tablet'), h.log.soundElsewhere(h.chat.id, h.callId, { key: 'tablet', name: 'tablet', personId: 'user:1' })], [true, true], `${kind}: its leg here, without a microphone`);
    h.mine({ device: { ...phone, stay: 'my-phone-2' }, left: true, hungUp: true });
    assert.deepEqual([h.record().endedAt, h.legs().sort(), h.sound()], [undefined, [tablet, WINDOW].sort(), [tablet, WINDOW].sort()], `${kind}: the one that holds the call stays in`);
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
