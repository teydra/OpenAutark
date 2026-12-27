// 7.1.31: a device whose connection closed for good is out of the call as one that was lost, which ends nothing for the others.
// Its person presses End afterwards, as the page still shows the call: that is a hang-up like any other. It ends a call of two
// for both people, whichever PC holds the call – the one the device is on, another one of its person, or the other person's.
// 7.1.32: with their sound on the lost device it takes along what a hang-up would have taken then, their other devices in the call.
// As much here is about the calls that must go on: another device of that person came in since or is on its way in from another PC,
// a group, a room, a device that is back in by a new stay, a device that never was in.
// Synthetic people: Ava's PC holds the call, Ben's PC is another person's and tells it by the mesh. No network, no real time.
// Owns: these assertions only. Never: a hang-up while the device is in (phone-hangup.test.ts, moved-hangup.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { callDevices, callHolder, callRecord, type CallRecord } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { servePeer } from '../../../src/runtime/calls/call-peer.ts';
import { deviceNote, ownerPersonId } from '../../../src/runtime/calls/call-row.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { agent, harness } from '../chat/harness.ts';
import { PHONE, settle, world } from './two-pcs.ts';

type Kind = 'two' | 'group' | 'room';
const TIMERS = { set: () => 0, clear: () => undefined } as never;
const pcRecord = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({ id, name: id.slice(4), kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });
const EMPLOYER = { joinedAs: 'employee' } as Partial<DeviceRecord>;

/** One PC with the chat of Ava, Ben and an agent – and Dee in a group – and the PCs it is linked to. `mesh.to`: where its words to another person's PC arrive. */
function place(t: TestContext, self: string, profile: string, linked: DeviceRecord[], kind: Kind) {
  const h = harness();
  h.org.add(agent('ag_cleo', 'Cleo'));
  const chat = h.chats.create({ agentIds: ['ag_cleo'], createdBy: HUMAN_ID, lead: 'ag_cleo', ...(kind === 'room' ? { settings: { room: true as const } } : {}) });
  for (const id of kind === 'group' ? ['per_ben', 'per_dee'] : ['per_ben']) h.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, ?, 'human', 1)", [chat.id, id]);
  const repo = new DevicesRepo(h.db);
  repo.upsert(pcRecord(self, { self: true }));
  for (const record of linked) {
    if (record.personId) giveUser(h.db, record.personId, 'human', 1);
    repo.upsert(record);
  }
  const mesh: { to: (params: Record<string, unknown>) => void } = { to: () => undefined }, warned: string[] = [];
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: profile, timezone: 'UTC' } }) },
    secrets: { redact: (text: string) => text },
    host: { ...h.services.host, notify: async () => true },
    log: { ...h.services.log, warn: (text: string) => { warned.push(text); } },
    devices: { self: () => repo.self(), online: () => true, list: () => repo.list(), call: async (_pc: string, _method: string, params: Record<string, unknown>) => { mesh.to(params); return { ok: true }; } },
  });
  const s = h.services as RuntimeServices, { log } = createCalls(s, { timers: TIMERS });
  t.after(() => stopCalls(s));
  const record = (callId: string): CallRecord => h.chats.messages(chat.id, { limit: 200 }).map((message) => callRecord(message)).find((call) => call?.id === callId)!;
  return { h, s, chat, log, record, mesh, warned };
}

const WINDOW = { key: 'pc', name: 'office', stay: 'ava-window' }, BEN = { key: 'pc', name: 'laptop', stay: 'ben-window' };
/** Ben's window as a PC tells of it. */
const BEN_NOTE = { participant: 'device:pc', name: 'laptop', pc: 'dev_ben', person: 'Ben', stay: BEN.stay };
const AVA_LEG = 'dev_ava/device:pc', BEN_LEG = 'dev_ben/device:pc';
/** Ben's phone, by his second PC. */
const MOBILE = { participant: 'device:mobile', name: 'mobile', pc: 'dev_ben2', person: 'Ben', stay: 'phone-1' }, DEE = { participant: 'device:mobile', name: 'Dee', pc: 'dev_dee', person: 'Dee', stay: 'dee-1' };
const TABLET = { ...MOBILE, participant: 'device:tablet', name: 'tablet', stay: 'tablet-1' }, MOBILE_LEG = 'dev_ben2/device:mobile', TABLET_LEG = 'dev_ben2/device:tablet', DEE_LEG = 'dev_dee/device:mobile';

/** Ava's PC holds the call and Ben's window is in by his own PC, which reads the call's row as Ava's PC writes it. */
async function apart(t: TestContext, kind: Kind = 'two') {
  const ava = place(t, 'dev_ava', 'Ava', [pcRecord('dev_ava2'), pcRecord('dev_ben', { personId: 'per_ben' }), pcRecord('dev_ben2', { personId: 'per_ben' }), ...(kind === 'group' ? [pcRecord('dev_dee', { personId: 'per_dee' })] : [])], kind);
  const ben = place(t, 'dev_ben', 'Ben', [pcRecord('dev_ava', EMPLOYER)], kind);
  const told: Array<Record<string, unknown>> = [];
  ben.mesh.to = (params) => { told.push(params); servePeer(ava.s, { ...params, conversationId: ava.chat.id }, 'dev_ben', ava.log); };
  const callId = ava.log.start(ava.chat.id, { ...WINDOW, personId: ownerPersonId(ava.s) });
  const row = ben.h.chats.send({ conversationId: ben.chat.id, body: 'Call from office', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call from office' }, call: ava.record(callId) } });
  /** What Ben's PC said arrives, and the row comes back to it. */
  const carry = async () => { await settle(); writeCallRow(ben.s, row.id, () => ava.record(callId)); await settle(); };
  const by = { ...BEN, personId: 'user:2' }; // his number on every PC of the company, so also in the row that comes from Ava's
  ben.log.joinDevice(ben.chat.id, callId, by);
  await carry();
  const h = {
    ava, ben, callId, told, by, carry,
    legs: () => callDevices(ava.record(callId)).map(callHolder),
    over: () => ava.record(callId).endedAt !== undefined,
    /** Another PC of Ben, or Dee's, tells Ava's PC of its device. */
    note: (device: { pc: string } & Record<string, unknown>, how: { left?: true; hungUp?: true; handoff?: { from: string } } = {}) => servePeer(ava.s, { op: 'note', conversationId: ava.chat.id, callId, device, left: how.left === true, ...(how.hungUp ? { hungUp: true } : {}), ...(how.handoff ? { handoff: how.handoff } : {}) }, device.pc, ava.log),
    lost: async () => { ben.log.end(callId, BEN.key, true); await carry(); },
    end: async (stay = BEN.stay, key = BEN.key) => { ben.log.hangUp(callId, key, stay, undefined, { ...by, key }); await carry(); },
    hangUps: () => told.filter((params) => params['hungUp'] === true).length,
  };
  assert.deepEqual(h.legs(), [AVA_LEG, BEN_LEG]);
  return h;
}

test('two people, two PCs: Ben\'s connection to his PC closed for good, then he presses End: the call is over for Ava too', async (t) => {
  const h = await apart(t);
  await h.lost();
  assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]], 'a lost connection ends nothing');
  await h.end();
  assert.deepEqual([h.over(), h.ava.record(h.callId).lost, h.ava.log.running()], [true, undefined, []], 'he hung up');
});

/** One PC holds the call for Ava's window and a handset of Ben, whose connection closed for good. */
function together(t: TestContext) {
  const ava = place(t, 'dev_ava', 'Ava', [pcRecord('dev_ben', { personId: 'per_ben' })], 'two');
  const holder = { ...WINDOW, personId: ownerPersonId(ava.s) }, handset = { key: 'handset', name: 'handset', personId: 'user:2', stay: 'ben-handset' };
  const callId = ava.log.start(ava.chat.id, holder);
  ava.log.attach(ava.chat.id, callId, handset);
  ava.log.end(callId, handset.key, true);
  assert.equal(ava.record(callId).endedAt, undefined);
  return { ava, callId, end: () => ava.log.hangUp(callId, handset.key, handset.stay, undefined, handset), over: () => ava.record(callId).endedAt !== undefined, lines: () => ava.h.chats.messages(ava.chat.id, { limit: 200 }).length };
}

test('one PC: a handset of Ben is linked to Ava\'s PC, which holds the call; it presses End after its connection closed for good: over', (t) => {
  const h = together(t);
  h.end();
  assert.equal(h.over(), true);
});

test('the device that called: its own PC keeps the call for the other person (holderOut), and End after the loss ends it', (t) => {
  const ava = place(t, 'dev_ava', 'Ava', [pcRecord('dev_ben', { personId: 'per_ben' })], 'two');
  const holder = { ...WINDOW, personId: ownerPersonId(ava.s) }, callId = ava.log.start(ava.chat.id, holder);
  servePeer(ava.s, { op: 'note', conversationId: ava.chat.id, callId, device: { ...MOBILE, pc: 'dev_ben' }, left: false }, 'dev_ben', ava.log);
  ava.log.end(callId, WINDOW.key, true);
  assert.deepEqual([ava.record(callId).holderOut, ava.record(callId).endedAt], [true, undefined]);
  ava.log.hangUp(callId, WINDOW.key, WINDOW.stay, undefined, holder);
  assert.ok(ava.record(callId).endedAt !== undefined);
});

for (const page of ['A', 'B'] as const) test(`one person's two PCs, A holds the call: the phone was in by ${page}, and its page there asks to end after the loss: over on both`, async (t) => {
  const w = await world(); t.after(w.stop);
  for (const on of [w.a, w.b]) on.h.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, 'per_ben', 'human', 1)", [w.chat.id]);
  const on = page === 'A' ? w.a : w.b, hand = { key: PHONE, name: 'Phone', personId: ownerPersonId(on.services), stay: 'hand' };
  const callId = w.a.log.start(w.chat.id, { key: 'handset', name: 'handset', personId: 'user:2', stay: 'ben-handset' }); // the other person's
  await settle();
  on.log.joinDevice(w.chat.id, callId, hand);
  await settle();
  assert.deepEqual(w.devices(w.a, callId), ['dev_a/device:handset', `dev_${page.toLowerCase()}/device:${PHONE}`]);
  on.log.end(callId, PHONE, true);
  await settle();
  assert.deepEqual([w.devices(w.a, callId), w.running(w.a)], [['dev_a/device:handset'], [callId]]);
  if (page === 'B') await w.phone.break(w.a);
  assert.equal(w.phone.page, on);
  await w.phone.call('calls.end', { callId, stay: hand.stay });
  await settle();
  assert.deepEqual([w.running(w.a), w.running(w.b)], [[], []]);
});

test('goes on: Ben pressed Join on his phone after the loss, by his second PC', async (t) => {
  const h = await apart(t);
  await h.lost();
  h.note(MOBILE);
  await h.carry();
  await h.end();
  assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, MOBILE_LEG]]);
  h.note(MOBILE, { left: true, hungUp: true });
  assert.equal(h.over(), true, 'and there he hangs up');
});

test('goes on: Ben pressed Join on his phone after the loss, and it is on its way in by the next PC; its hang-up there still ends the call', async (t) => {
  for (const comes of [true, false]) {
    const h = await apart(t);
    await h.lost();
    h.note(MOBILE);
    await h.carry();
    h.note({ ...MOBILE, next: 'phone-2' }, { left: true });
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]]);
    await h.end();
    assert.equal(h.over(), false, 'he is on his way in');
    const there = { ...MOBILE, pc: 'dev_ben', stay: 'phone-2' };
    if (comes) { h.note(there); assert.deepEqual(h.legs(), [AVA_LEG, 'dev_ben/device:mobile']); }
    h.note(there, { left: true, hungUp: true });
    assert.equal(h.over(), true, comes ? 'in and out again' : 'its join never came');
  }
});

test('goes on: in a group or a room the others stay, and a late End ends nothing', async (t) => {
  for (const kind of ['group', 'room'] as const) {
    const h = await apart(t, kind);
    await h.lost();
    await h.end();
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]], kind);
  }
});

test('goes on: everybody else is out of the group but Dee, who is on her way from one PC to the next', async (t) => {
  const h = await apart(t, 'group');
  h.note(DEE);
  await h.carry();
  await h.lost();
  h.ava.log.hangUp(h.callId, WINDOW.key, WINDOW.stay);
  h.note({ ...DEE, next: 'dee-2' }, { left: true });
  assert.deepEqual([h.over(), h.legs()], [false, []]);
  await h.end();
  assert.equal(h.over(), false);
  h.note({ ...DEE, stay: 'dee-2' });
  assert.deepEqual([h.over(), h.legs()], [false, ['dev_dee/device:mobile']]);
});

test('goes on: Ben is back in by a new stay, and the page first ends the one before it', async (t) => {
  const h = await apart(t);
  await h.lost();
  h.ben.log.joinDevice(h.ben.chat.id, h.callId, { ...h.by, stay: 'ben-again' });
  await h.carry();
  await h.end();
  assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, BEN_LEG]], 'the stay before it is over already');
  await h.end('ben-again');
  assert.equal(h.over(), true);
});

test('goes on: a device of Ben that never was in the call asks to end it', async (t) => {
  const h = await apart(t);
  await h.end('never', 'tablet');
  assert.deepEqual([h.over(), h.legs(), h.hangUps()], [false, [AVA_LEG, BEN_LEG], 0]);
});

test('goes on: the holder hears of the loss once more, from one more PC', async (t) => {
  const h = await apart(t);
  await h.lost();
  h.note(BEN_NOTE, { left: true });
  await h.carry();
  assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]], 'nobody pressed End');
});

test('goes on: the late End is of a stay the page has left for the next one, whose join is still to come', async (t) => {
  const h = await apart(t);
  await h.lost();
  h.note({ ...BEN_NOTE, next: 'ben-again' }, { left: true, hungUp: true });
  await h.carry();
  assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]]);
  h.note({ ...BEN_NOTE, stay: 'ben-again' });
  await h.carry();
  assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, BEN_LEG]]);
});

test('goes on: Ben hung up his window while his phone was in; that End comes once more after the phone lost its connection', async (t) => {
  const h = await apart(t);
  await h.lost();
  h.note(MOBILE);
  await h.carry();
  await h.end();
  h.note(MOBILE, { left: true });
  await h.carry();
  assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]]);
  h.note(BEN_NOTE, { left: true, hungUp: true });
  await h.carry();
  assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]], 'it was asked already, when his phone was in');
});

test('goes on: a device on its way in that names no person may be Ben\'s own', async (t) => {
  const h = await apart(t), { person: _person, ...nameless } = MOBILE;
  const say = async (device: Parameters<typeof deviceNote>[2], left: boolean) => { h.ava.h.chats.send(deviceNote(h.ava.chat.id, h.callId, device, left)); await h.carry(); };
  await say(nameless, false);
  await h.lost();
  await say({ ...nameless, next: 'phone-2' }, true);
  assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]]);
  await h.end();
  assert.equal(h.over(), false, 'he may still be in with it');
});

test('Ava hung up before Ben presses End: nothing more is told of a call that is over', (t) => {
  const h = together(t);
  h.ava.log.hangUp(h.callId, WINDOW.key, WINDOW.stay);
  assert.equal(h.over(), true);
  const lines = h.lines();
  h.end();
  assert.equal(h.lines(), lines);
});

test('Ava is in at her window, her phone is on its way from one PC to the next, and Ben presses End after the loss: over for her too', async (t) => {
  const h = await apart(t), phone = { participant: 'device:mobile', name: 'mobile', pc: 'dev_ava2', person: 'Ava', stay: 'ava-1' };
  h.note(phone);
  await h.carry();
  assert.deepEqual(h.legs().includes('dev_ava2/device:mobile'), true);
  await h.lost();
  h.note({ ...phone, next: 'ava-2' }, { left: true });
  await h.carry();
  assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]]);
  await h.end();
  assert.equal(h.over(), true, 'the one on its way is not his');
});

test('End twice: the holder hears it once', async (t) => {
  const h = await apart(t, 'group');
  await h.lost();
  await h.end();
  await h.end();
  assert.deepEqual([h.hangUps(), h.over()], [1, false]);
});

test('a start that failed: the word to the PC that has the phone cannot be stored: this PC goes on and says so in its log', (t) => {
  const ava = place(t, 'dev_ava', 'Ava', [pcRecord('dev_ava2')], 'two');
  const callId = ava.log.start(ava.chat.id, { ...WINDOW, personId: ownerPersonId(ava.s) });
  servePeer(ava.s, { op: 'note', conversationId: ava.chat.id, callId, device: { ...MOBILE, pc: 'dev_ava2', person: 'Ava' }, left: false }, 'dev_ava2', ava.log);
  const send = ava.h.chats.send.bind(ava.h.chats);
  ava.h.chats.send = () => { throw new Error('disk full'); };
  ava.log.dropStart(callId, 'mobile', MOBILE.stay);
  ava.h.chats.send = send;
  assert.deepEqual([ava.warned, ava.log.running().length], [['call join note not stored'], 1]);
});

for (const lost of [false, true]) test(`Ben has the sound on his window and is in with his phone too; ${lost ? 'the window loses its connection, then he presses End' : 'he presses End'} there: over for both`, async (t) => {
  const h = await apart(t);
  h.note(MOBILE);
  await h.carry();
  if (lost) await h.lost();
  assert.deepEqual([h.over(), h.legs()], [false, lost ? [AVA_LEG, MOBILE_LEG] : [AVA_LEG, BEN_LEG, MOBILE_LEG]], 'he may talk on with the phone');
  await h.end();
  assert.equal(h.over(), true);
});

test('his phone was in quiet before the loss and goes on by another PC: his End on the window takes it along, on its way or there already', async (t) => {
  for (const comes of [true, false]) {
    const h = await apart(t);
    h.note(MOBILE);
    await h.carry();
    await h.lost();
    h.note({ ...MOBILE, next: 'phone-2' }, { left: true });
    if (comes) h.note({ ...MOBILE, pc: 'dev_ben', stay: 'phone-2' });
    assert.equal(h.over(), false, 'he may talk on with the phone');
    await h.end();
    assert.equal(h.over(), true, comes ? 'there already' : 'on its way');
  }
});

test('in a group his End after the loss takes along what he was in with then; what he joined with since stays, and so do the others', async (t) => {
  const h = await apart(t, 'group'), now = [AVA_LEG, DEE_LEG, TABLET_LEG];
  h.note(MOBILE); h.note(DEE);
  await h.carry();
  await h.lost();
  h.note(TABLET);
  await h.carry();
  await h.end();
  assert.deepEqual([h.over(), h.legs()], [false, now]);
  h.note(MOBILE);
  assert.deepEqual(h.legs(), now, 'a late line of that stay brings no device back');
});

test('both devices are on Ben\'s PC and his phone took the sound: End after its loss takes the quiet window along, and his PC lets it go', async (t) => {
  const h = await apart(t, 'group'), live = () => h.ben.log.live(h.ben.chat.id, h.callId, BEN.key);
  h.ben.log.joinDevice(h.ben.chat.id, h.callId, { ...h.by, key: 'mobile', name: 'mobile', stay: 'ben-phone' }, undefined, true);
  await h.carry();
  h.ben.log.end(h.callId, 'mobile', true);
  await h.carry();
  assert.deepEqual([h.legs(), live()], [[AVA_LEG, BEN_LEG], true]);
  await h.end('ben-phone', 'mobile');
  assert.deepEqual([h.over(), h.legs(), live()], [false, [AVA_LEG], false]);
});

for (const first of ['window', 'phone'] as const) test(`Ava's PC holds the call for her window and her phone, her ${first} called: the phone has her sound and is lost, and End on it ends the call`, (t) => {
  const ava = place(t, 'dev_ava', 'Ava', [pcRecord('dev_ben', { personId: 'per_ben' })], 'two'), personId = ownerPersonId(ava.s);
  const pair = [{ ...WINDOW, personId }, { key: 'mobile', name: 'mobile', personId, stay: 'ava-phone' }], phone = pair[1]!;
  const [caller, other] = first === 'window' ? pair : [...pair].reverse(), callId = ava.log.start(ava.chat.id, caller!);
  ava.log.attach(ava.chat.id, callId, other!, { handoff: first === 'window' });
  servePeer(ava.s, { op: 'note', conversationId: ava.chat.id, callId, device: BEN_NOTE, left: false }, 'dev_ben', ava.log);
  ava.log.end(callId, phone.key, true);
  assert.deepEqual([callDevices(ava.record(callId)).map(callHolder), ava.record(callId).endedAt], [[AVA_LEG, BEN_LEG], undefined]);
  ava.log.hangUp(callId, phone.key, phone.stay, undefined, phone);
  assert.ok(ava.record(callId).endedAt !== undefined);
});

test('one PC, a group: Ben\'s handset and tablet are linked to Ava\'s PC; End after the loss of the handset lets the tablet go too', (t) => {
  const ava = place(t, 'dev_ava', 'Ava', [pcRecord('dev_ben', { personId: 'per_ben' })], 'group'), callId = ava.log.start(ava.chat.id, { ...WINDOW, personId: ownerPersonId(ava.s) });
  const device = (key: string) => ({ key, name: key, personId: 'user:2', stay: `ben-${key}` }), handset = device('handset'), tablet = device('tablet');
  for (const one of [handset, tablet]) ava.log.attach(ava.chat.id, callId, one);
  ava.log.end(callId, handset.key, true);
  assert.equal(ava.log.live(ava.chat.id, callId, tablet.key), true);
  ava.log.hangUp(callId, handset.key, handset.stay, undefined, handset);
  assert.deepEqual([callDevices(ava.record(callId)).map(callHolder), ava.log.live(ava.chat.id, callId, tablet.key), ava.record(callId).endedAt], [[AVA_LEG], false, undefined]);
});

for (const others of [['pc'], ['pc', 'tablet']]) test(`a person alone with an agent: the phone called on A and was lost, B holds the call for ${others.join(' and ')}: End on the phone ends it`, async (t) => {
  const w = await world(); t.after(w.stop);
  const callId = w.a.log.start(w.chat.id, { key: PHONE, name: 'Phone', personId: ownerPersonId(w.a.services), stay: 'hand' });
  await settle();
  for (const key of others) { w.b.log.joinDevice(w.chat.id, callId, { key, name: key, personId: ownerPersonId(w.b.services), stay: `b-${key}` }); await settle(); }
  w.a.log.end(callId, PHONE, true);
  await settle();
  assert.deepEqual([w.devices(w.b, callId), w.running(w.b)], [others.map((key) => `dev_b/device:${key}`), [callId]], 'he may talk on there');
  await w.phone.call('calls.end', { callId, stay: 'hand' });
  await settle();
  assert.deepEqual([w.running(w.a), w.running(w.b)], [[], []]);
});

test('Ben\'s PC started anew, so his window was lost there: End takes his phone along', async (t) => {
  const h = await apart(t);
  h.note(MOBILE);
  await h.carry();
  stopCalls(h.ben.s);
  h.ben.log = createCalls(h.ben.s, { timers: TIMERS }).log;
  h.ben.log.endLeftOpen();
  await h.carry();
  assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, MOBILE_LEG]]);
  await h.end();
  assert.equal(h.over(), true);
});

test('goes on: Ben talks on his phone, and the quiet window is the one that is lost', async (t) => {
  const h = await apart(t);
  h.note(MOBILE, { handoff: { from: BEN_LEG } });
  await h.carry();
  await h.lost();
  await h.end();
  assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, MOBILE_LEG]]);
});

test('goes on: in a room every device leaves alone, and a late End takes nobody along', async (t) => {
  const h = await apart(t, 'room');
  h.note(MOBILE);
  await h.carry();
  await h.lost();
  await h.end();
  assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, MOBILE_LEG]]);
});

test('goes on: a late End that names stays of other people takes his own device alone', async (t) => {
  const h = await apart(t, 'group');
  h.note(MOBILE); h.note(DEE);
  await h.carry();
  await h.lost();
  h.note({ ...BEN_NOTE, along: [WINDOW.stay, DEE.stay, MOBILE.stay] }, { left: true, hungUp: true });
  await h.carry();
  assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, DEE_LEG]]);
});
