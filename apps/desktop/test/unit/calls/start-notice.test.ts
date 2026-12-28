// The silent "Meeting started · Join" notice (src/runtime/calls/start-notice.ts) with the real chats and call log: one
// per start to each invited person, none to the starter, to a removed one, for a ring or for a room with everyone in
// it, none again when devices come in; a linked person's PC tells only its own person.
// Owns: these assertions only. Never: audio or a real device.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { NotificationInput, RuntimeServices } from '../../../src/runtime/contracts.ts';
import { NoticedMarks } from '../../../src/runtime/calendar/noticed.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { ownerPersonId } from '../../../src/runtime/calls/call-row.ts';
import { watchStarts } from '../../../src/runtime/calls/start-notice.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { grantRoom } from '../../../src/runtime/calls/topics/admission.ts';
import { peopleRig } from '../people/rig.ts';

const PC = { key: 'pc', name: 'laptop' };

async function rig() {
  const r = peopleRig();
  const s = r.services as RuntimeServices;
  Object.assign(s, { settings: { get: () => ({ profile: { name: 'Robin' } }) } });
  const anna = await r.join('Anna Berg');
  const ben = await r.join('Ben Vogt');
  const cara = await r.join('Cara Roos');
  const numbers = new Map([[anna.person.id, 2], [ben.person.id, 3], [cara.person.id, 4]]);
  Object.assign(s, { numbers: { self: () => undefined, users: () => [], userOf: (ref: string) => (numbers.has(ref) ? { n: numbers.get(ref) } : undefined) } });
  const own: Array<{ notice: NotificationInput; pcOnly: boolean }> = [];
  Object.assign(s, { notifications: { notify: (notice: NotificationInput, way: { pcOnly?: boolean } = {}) => { own.push({ notice, pcOnly: !!way.pcOnly }); } } });
  const sent: Array<NotificationInput & { personId: string }> = [];
  r.bus.on('person.notice', (notice) => sent.push(notice));
  // The notice waits a moment for Joins pressed at about the same time: `later` lets that moment pass.
  const due: Array<() => void> = [];
  const timers = { set: (run: () => void) => due.push(run), clear: () => {} };
  const later = () => { for (const run of due.splice(0)) run(); };
  const stop = watchStarts(s, timers);
  const log = new CallLog(() => s, timers);
  const meeting = async (access: 'restricted' | 'company', people: string[] = []) =>
    (await r.owner.call<ConversationSummary>('chats.create', { title: 'Board', access, agentIds: ['ag_research'], ...(people.length ? { people } : {}) })).id;
  /** Who was told: HUMAN_ID for this PC's own notice, else the person. */
  const told = () => { later(); return [...own.map(() => HUMAN_ID), ...sent.map((notice) => notice.personId)].sort(); };
  return { ...r, s, anna, ben, cara, own, sent, stop, log, meeting, told, later };
}

test('a start tells each invited person once and silently; not the starter, not a removed one, nothing again on a join', async () => {
  const f = await rig();
  const id = await f.meeting('restricted', [f.anna.person.id, f.ben.person.id, f.cara.person.id]);
  f.s.chats.setMembers(id, { remove: [f.cara.person.id] }, HUMAN_ID);
  const callId = f.log.start(id, { ...PC, personId: 'user:2' }); // Anna starts it
  assert.deepEqual(f.told(), [HUMAN_ID, f.ben.person.id].sort());
  for (const notice of [...f.sent, ...f.own.map((entry) => entry.notice)]) {
    assert.deepEqual([notice.title, notice.body, notice.silent, notice.route], ['Meeting started · Join', 'Board', true, `#/meeting/${id}`]);
    assert.equal(notice.tag, `call-start:${callId}`);
  }
  f.log.joinDevice(id, callId, { key: 'dev_ben', name: 'Pixel', personId: 'user:3' });
  f.log.joinDevice(id, callId, { key: 'dev_phone', name: 'Phone', personId: ownerPersonId(f.s) });
  assert.equal(f.told().length, 2);
  f.stop();
});

test('the owner starting it is not told, the others are', async () => {
  const f = await rig();
  const id = await f.meeting('restricted', [f.anna.person.id]);
  f.log.start(id, { ...PC, personId: ownerPersonId(f.s) });
  assert.deepEqual(f.told(), [f.anna.person.id]);
  f.stop();
});

test('a person who was in hears nothing after leaving, while others stay in the call', async () => {
  const f = await rig();
  const id = await f.meeting('restricted', [f.anna.person.id]);
  const call = { id: 'call_left', participant: 'device:pc', name: 'laptop', personId: ownerPersonId(f.s), startedAt: f.clock.now(), lines: [] };
  const row = f.s.chats.send({ conversationId: id, body: 'Call', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call' }, call } });
  // The owner left, Anna holds it now.
  f.s.bus.emit('message.updated', { ...row, meta: { ...row.meta, call: { ...call, participant: 'device:dev_anna', name: 'Pixel', personId: 'user:2' } } });
  f.later();
  assert.deepEqual(f.own, []);
  f.stop();
});

test('no notice for a room with everyone in it, a plain chat, a ring or an old call', async () => {
  const f = await rig();
  const room = await f.meeting('company');
  f.s.chats.update(room, { settings: { everyone: true } }, HUMAN_ID);
  f.log.start(room, { ...PC, personId: 'user:2' });
  const chat = await f.owner.call<ConversationSummary>('chats.create', { title: 'Talk', agentIds: ['ag_research'] });
  f.log.start(chat.id, { ...PC, personId: 'user:2' });
  const id = await f.meeting('restricted', [f.anna.person.id]);
  const row = (callId: string, startedAt: number, extra: object) => f.s.chats.send({ conversationId: id, body: 'Call', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [],
    meta: { status: { type: 'note', text: 'Call' }, call: { id: callId, participant: 'device:x', name: 'x', startedAt, lines: [], ...extra } } });
  row('call_ring', f.clock.now(), { ring: { by: 'ag_research', until: f.clock.now() + 30_000 } });
  row('call_old', f.clock.now() - 3_600_000, {});
  assert.deepEqual(f.told(), []);
  f.stop();
});

test('a row that only reserves the call tells nobody; the first device that comes in starts it', async () => {
  const f = await rig();
  const id = await f.meeting('restricted', [f.anna.person.id]);
  const call = { id: 'call_reserved', participant: 'device:meeting', name: 'Meeting', holderOut: true, personId: 'user:2', startedAt: f.clock.now(), lines: [] };
  const row = f.s.chats.send({ conversationId: id, body: 'Call', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call' }, call } });
  assert.deepEqual(f.told(), []);
  f.s.bus.emit('message.updated', { ...row, meta: { ...row.meta, call: { ...call, joined: [{ participant: 'device:dev_anna', name: 'Pixel', personId: 'user:2' }] } } });
  assert.deepEqual(f.told(), [HUMAN_ID], 'Anna is in, the owner is told');
  f.stop();
});

test('whoever comes in at about the same moment hears nothing', async () => {
  const f = await rig();
  const id = await f.meeting('restricted', [f.anna.person.id, f.ben.person.id]);
  const callId = f.log.start(id, { ...PC, personId: 'user:2' });
  assert.deepEqual([f.sent.length, f.own.length], [0, 0], 'nothing before that moment has passed');
  grantRoom(f.s, id, callId, 'person', ownerPersonId(f.s)); // as the door does for an invited person
  f.log.joinDevice(id, callId, { key: 'dev_phone', name: 'Phone', personId: ownerPersonId(f.s) });
  assert.deepEqual(f.told(), [f.ben.person.id], 'the owner was on the way in, Ben was not');
  f.stop();
});

test('a quick join and leave, and a member removed while the notice waits, get no notice', async () => {
  const f = await rig();
  const id = await f.meeting('restricted', [f.anna.person.id, f.ben.person.id, f.cara.person.id]);
  const callId = f.log.start(id, { ...PC, personId: ownerPersonId(f.s) });
  grantRoom(f.s, id, callId, 'person', 'user:2');
  f.log.joinDevice(id, callId, { key: 'dev_anna', name: 'Phone', personId: 'user:2' });
  f.log.hangUp(callId, 'dev_anna');
  f.s.chats.setMembers(id, { remove: [f.cara.person.id] }, HUMAN_ID);
  assert.deepEqual(f.told(), [f.ben.person.id]);
  f.stop();
});

test('a linked person\'s PC tells only its own person, on this PC only', async () => {
  const f = await rig();
  const id = await f.meeting('restricted', [f.anna.person.id]);
  new KvRepo(f.db).set('sync.origin', `conversations/${id}`, 'dev_company', f.clock.now()); // as a synced company chat
  // The synced numbers still call the first CEO "human": that CEO starting it does not silence this PC's person.
  Object.assign(f.s, { numbers: { self: () => undefined, users: () => [], userOf: (ref: string) => (ref === HUMAN_ID ? { n: 1 } : undefined) } });
  // The company PC starts such a meeting (meeting-start.ts); its row comes here with the sync.
  f.s.chats.send({ conversationId: id, body: 'Call', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [],
    meta: { status: { type: 'note', text: 'Call' }, call: { id: 'call_company', participant: 'device:x', name: 'x', personId: 'user:1', startedAt: f.clock.now(), lines: [] } } });
  f.later();
  assert.deepEqual(f.own.map((entry) => entry.pcOnly), [true]);
  assert.equal(f.sent.length, 0);
  f.stop();
});

test('the other members hear it from this PC although its person was told on another PC of theirs', async () => {
  const f = await rig();
  const id = await f.meeting('restricted', [f.anna.person.id]);
  new NoticedMarks(f.db).markKey('call-start/call_elsewhere', f.clock.now()); // came with the sync
  f.s.chats.send({ conversationId: id, body: 'Call', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [],
    meta: { status: { type: 'note', text: 'Call' }, call: { id: 'call_elsewhere', participant: 'device:x', name: 'x', personId: 'user:9', startedAt: f.clock.now(), lines: [] } } });
  assert.deepEqual(f.told(), [f.anna.person.id]);
  f.stop();
});

test('on another CEO\'s PC the notice here is that CEO\'s, never the first owner\'s', async () => {
  const f = await rig();
  const users = [{ n: 1, kind: 'human', role: 'ceo', status: 'active', ref: HUMAN_ID }, { n: 2, kind: 'human', role: 'ceo', status: 'active', ref: f.anna.person.id }, { n: 3, kind: 'human', role: 'member', status: 'active', ref: f.ben.person.id }];
  const without = await f.meeting('restricted', [f.ben.person.id]);
  const withAnna = await f.meeting('restricted', [f.anna.person.id]);
  Object.assign(f.s, { numbers: { self: () => ({ user: 2 }), users: () => users, userOf: (ref: string) => users.find((user) => user.ref === ref) } });
  // Ben's PC holds this one: Anna's PC could not start it (the call's door), it only hears of the row.
  f.s.chats.send({ conversationId: without, body: 'Call', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [],
    meta: { status: { type: 'note', text: 'Call' }, call: { id: 'call_bens', participant: 'device:x', name: 'x', personId: 'user:3', startedAt: f.clock.now(), lines: [] } } });
  f.later();
  assert.deepEqual(f.own, [], 'Anna is not in it');
  f.log.start(withAnna, { ...PC, key: 'pc2', personId: 'user:3' });
  f.later();
  assert.equal(f.own.length, 1);
  assert.equal(f.sent.filter((notice) => notice.personId === f.anna.person.id).length, 0, 'not twice');
  f.stop();
});