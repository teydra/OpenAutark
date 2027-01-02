// 3.1.184: when a leave ends a call (leave-rule.ts) and who is seated in a meeting. A room is never over while a person is
// in; a chat of exactly two people ends with one hang-up (not with a lost connection); every other call ends with the last
// person. A room's member agents all listen from the first join, once, and calls.live lists them.
// Owns: these assertions only. Never: audio or a real link.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { AUDIO_PORT_LEG, callRecord, type CallRecord, type LiveCall } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { servePeer } from '../../../src/runtime/calls/call-peer.ts';
import { ownerPersonId } from '../../../src/runtime/calls/call-row.ts';
import { leaveEnds } from '../../../src/runtime/calls/leave-rule.ts';
import { callHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { callLogOf, createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { agent, harness } from '../chat/harness.ts';
import { OWNER, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';
import { fakeVoice } from './voice-fake.ts';
/** Every local leg counts as live (CallLog.live); S1's own test passes the real log. */
const LIVE = { live: () => true };

const PC = { key: 'pc', name: 'office' };
const MINE = { ...PC, personId: 'user:1' };
const pcRecord = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({ id, name: id.slice(4), kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });
/** Ben's PC as the note of his device names it. */
const BEN = { participant: 'device:pc', name: 'laptop', pc: 'dev_ben', person: 'Ben', personId: 'user:2' };

/** Ava's PC (`self`) with a chat of her and the people `others`; `sent` collects what goes over the mesh. */
function setup(others: string[], options: { room?: true; self?: string; linked?: DeviceRecord[] } = {}) {
  const h = harness();
  h.org.add(agent('ag_cleo', 'Cleo'));
  const chat = h.chats.create({ agentIds: ['ag_cleo'], createdBy: HUMAN_ID, lead: 'ag_cleo', ...(options.room ? { settings: { room: true as const } } : {}) });
  for (const id of others) h.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, ?, 'human', 1)", [chat.id, id]);
  const repo = new DevicesRepo(h.db);
  const linked = options.linked ?? [pcRecord('dev_ben', { personId: 'per_ben' })];
  repo.upsert(pcRecord(options.self ?? 'dev_ava', { self: true }));
  for (const record of linked) {
    if (record.personId) giveUser(h.db, record.personId, 'human', 1); // a linked person's PC carries that person's user number, so two people count as two
    repo.upsert(record);
  }
  const sent: Array<Record<string, unknown>> = [];
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Ava' } }) },
    devices: { online: (id: string) => linked.some((record) => record.id === id), call: async (_pc: string, _method: string, params: Record<string, unknown>) => { sent.push(params); return { ok: true }; } },
  });
  const s = h.services as RuntimeServices;
  const log = new CallLog(() => s);
  const record = (callId: string): CallRecord => h.chats.messages(chat.id, { limit: 200 }).map((m) => callRecord(m)).find((call) => call?.id === callId)!;
  const ben = (callId: string, left: boolean, hungUp?: true) => servePeer(s, { op: 'note', conversationId: chat.id, callId, device: BEN, left, ...(hungUp ? { hungUp } : {}) }, 'dev_ben', LIVE);
  const row = (status: Record<string, unknown>, call?: CallRecord) => h.chats.send({ conversationId: chat.id, body: 'note', kind: 'status', silent: true, authorId: 'system', authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'note', ...status }, ...(call ? { call } : {}) } });
  return { ...h, s, chat, log, record, ben, sent, row };
}

test('leaveEnds: a room never ends while a person is in; two people end with one hang-up; else the last person ends it', () => {
  const stillIn = [{ personId: 'user:2' }];
  assert.equal(leaveEnds({ stillIn, hungUp: 'user:1' }, { room: true, people: 2 }), false, 'a room, even of two');
  assert.equal(leaveEnds({ stillIn, hungUp: 'user:1' }, { room: false, people: 2 }), true, 'exactly two people');
  assert.equal(leaveEnds({ stillIn, hungUp: 'user:1' }, { room: false, people: 3 }), false, 'a group goes on');
  assert.equal(leaveEnds({ stillIn }, { room: false, people: 2 }), false, 'a lost connection is no hang-up');
  assert.equal(leaveEnds({ stillIn: [{ personId: 'user:1' }], hungUp: 'user:1' }, { room: false, people: 2 }), false, 'still in on another device');
  const port = { participant: `device:${AUDIO_PORT_LEG}` };
  for (const legs of [[port], [port, ...stillIn]]) assert.equal(leaveEnds({ stillIn: legs, hungUp: 'user:1' }, { room: false, people: 2 }), false, 'the Audio Port is still in');
  assert.equal(leaveEnds({ stillIn: [{ participant: 'device:pc' }], hungUp: 'user:1' }, { room: false, people: 2 }), true, 'a person\'s leg in an older row names nobody, and is no Audio Port');
  for (const room of [true, false]) assert.equal(leaveEnds({ stillIn: [] }, { room, people: 3 }), true, 'the last person left');
});

test('a 1:1 of two people: my hang-up ends it for both', () => {
  const h = setup(['per_ben']);
  const id = h.log.start(h.chat.id, MINE);
  h.ben(id, false);
  h.log.end(id, PC.key);
  assert.ok(h.record(id).endedAt !== undefined);
});

test('a 1:1 of two people: the other\'s hang-up ends it for both, their lost connection does not', () => {
  const h = setup(['per_ben']);
  const id = h.log.start(h.chat.id, MINE);
  h.ben(id, false);
  h.ben(id, true);
  assert.equal(h.record(id).endedAt, undefined, 'a lost connection');
  h.ben(id, false);
  h.ben(id, true, true);
  assert.ok(h.record(id).endedAt !== undefined, 'their hang-up');
});

test('a 1:1 of two people with the Audio Port or the voice\'s seat in an outside meeting in it: a hang-up takes only that person out, wherever it is pressed; with that leg gone it ends the call for both', () => {
  const PORT = { key: AUDIO_PORT_LEG, name: 'Teams' }, port = `device:${AUDIO_PORT_LEG}`;
  const holds = (): { h: ReturnType<typeof setup>; id: string } => { const h = setup(['per_ben']); return { h, id: h.log.start(h.chat.id, PORT) }; };
  const now = ({ h, id }: ReturnType<typeof holds>) => [h.record(id).endedAt, h.record(id).participant, (h.record(id).joined ?? []).map((leg) => leg.name)];

  const mine = holds();
  mine.h.log.joinDevice(mine.h.chat.id, mine.id, MINE);
  mine.h.log.end(mine.id, PC.key);
  assert.deepEqual(now(mine), [undefined, port, []], 'my window beside it, on its PC');

  const theirs = holds();
  theirs.h.ben(theirs.id, false);
  theirs.h.ben(theirs.id, true, true);
  assert.deepEqual(now(theirs), [undefined, port, []], 'Ben, on his PC');

  const beside = setup(['per_ben']), id = beside.log.start(beside.chat.id, MINE);
  beside.log.joinDevice(beside.chat.id, id, PORT);
  beside.log.end(id, PC.key);
  assert.deepEqual(now({ h: beside, id }), [undefined, port, []], 'my window held the call');

  const all = holds();
  all.h.log.joinDevice(all.h.chat.id, all.id, MINE);
  all.h.ben(all.id, false);
  all.h.log.end(all.id, PC.key);
  assert.deepEqual(now(all), [undefined, port, ['laptop']], 'Ben and the meeting go on without me');

  const over = holds();
  over.h.log.joinDevice(over.h.chat.id, over.id, MINE);
  over.h.ben(over.id, false);
  over.h.log.end(over.id, PORT.key);
  assert.deepEqual(now(over), [undefined, 'device:pc', ['laptop']], 'the meeting is over, the two talk on');
  over.h.log.end(over.id, PC.key);
  assert.ok(over.h.record(over.id).endedAt !== undefined, 'then my hang-up ends it for both');
});

test('a group of three people goes on until the last person leaves', () => {
  const h = setup(['per_ben', 'per_dee']);
  const id = h.log.start(h.chat.id, MINE);
  h.ben(id, false);
  h.log.end(id, PC.key);
  assert.deepEqual([h.record(id).endedAt, h.record(id).holderOut], [undefined, true], 'my hang-up: Ben stays in');
  h.ben(id, true, true);
  assert.ok(h.record(id).endedAt !== undefined, 'the last one out');
});

test('a room of two people: leaving never ends it for the other; the last one out ends the row, the next join starts a new one', () => {
  const h = setup(['per_ben'], { room: true });
  const first = h.log.start(h.chat.id, MINE);
  h.ben(first, false);
  h.log.end(first, PC.key);
  assert.equal(h.record(first).endedAt, undefined, 'my hang-up');
  assert.equal(h.log.start(h.chat.id, MINE), first, 'back into the same meeting');
  h.ben(first, true, true);
  assert.equal(h.record(first).endedAt, undefined, 'their hang-up');
  h.log.end(first, PC.key);
  assert.ok(h.record(first).endedAt !== undefined, 'nobody is in');
  const next = h.log.start(h.chat.id, MINE);
  assert.notEqual(next, first);
  assert.equal(h.record(next).endedAt, undefined);
});

test('room holder leave keeps the quiet device in the meeting', () => {
  const h = setup([], { room: true });
  const id = h.log.start(h.chat.id, MINE);
  h.log.joinDevice(h.chat.id, id, { key: 'quiet', name: 'quiet', personId: 'user:1' });
  h.log.end(id, PC.key);
  assert.equal(h.record(id).endedAt, undefined);
  assert.equal(h.record(id).participant, 'device:quiet');
});

test('room quiet device leave keeps the holder in the meeting', () => {
  const h = setup([], { room: true });
  const id = h.log.start(h.chat.id, MINE);
  h.log.joinDevice(h.chat.id, id, { key: 'quiet', name: 'quiet', personId: 'user:1' });
  h.log.end(id, 'quiet');
  assert.equal(h.record(id).endedAt, undefined);
  assert.equal(h.record(id).participant, 'device:pc');
  assert.equal(h.record(id).joined?.length ?? 0, 0);
});

test('the other person\'s PC says in its note whether the device hung up', async () => {
  const h = setup(['per_owner'], { self: 'dev_ben', linked: [pcRecord('dev_ava', { joinedAs: 'employee' } as Partial<DeviceRecord>)] });
  h.row({}, { id: 'call_ava', participant: 'device:pc', name: 'office', pc: 'dev_ava', person: 'Ava', startedAt: h.clock.now(), lines: [] });
  h.log.joinDevice(h.chat.id, 'call_ava', MINE);
  h.log.end('call_ava', PC.key, true);
  h.log.joinDevice(h.chat.id, 'call_ava', MINE);
  h.log.end('call_ava', PC.key);
  await new Promise<void>((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(h.sent.filter((params) => params.left === true).map((params) => params.hungUp), [undefined, true]);
});

test('my hang-up takes my quiet leg on another PC of mine along', () => {
  const h = setup(['per_ben', 'per_dee']);
  const id = h.log.start(h.chat.id, MINE);
  h.row({ details: { callId: id, device: { participant: 'device:pc', name: 'second', pc: 'dev_second', personId: 'user:1' } } });
  h.ben(id, false);
  h.log.end(id, PC.key);
  assert.deepEqual(h.record(id).joined?.map((leg) => leg.pc), ['dev_ben']);
});

test('7.1.13: a device whose start failed leaves as one that dropped out: a 1:1 of two people goes on, with nobody left it ends', () => {
  const h = setup(['per_ben']);
  const id = h.log.start(h.chat.id, { ...MINE, stay: 'first' });
  h.ben(id, false);
  h.log.dropStart(id, PC.key, 'older');
  assert.equal(h.record(id).holderOut, undefined, 'a stay that is over already takes no newer one along');
  h.log.dropStart(id, PC.key, 'first');
  assert.deepEqual([h.record(id).endedAt, h.record(id).holderOut], [undefined, true], 'Ben talks on');
  const one = setup([]);
  const alone = one.log.start(one.chat.id, MINE);
  one.log.dropStart(alone, PC.key);
  assert.ok(one.record(alone).endedAt !== undefined, 'nobody is in');
});

test('7.1.13: a failed start told once more ends no call that others talk on in, also while their PC is out of reach', () => {
  const linked = [pcRecord('dev_ben', { personId: 'per_ben' })];
  const h = setup(['per_ben'], { linked });
  const id = h.log.start(h.chat.id, { ...MINE, stay: 'first' });
  h.ben(id, false);
  h.log.dropStart(id, PC.key, 'first');
  linked.length = 0; // Ben's PC is away for a moment
  h.log.dropStart(id, PC.key, 'first');
  assert.deepEqual([h.record(id).endedAt, h.record(id).holderOut], [undefined, true], 'Ben talks on');
});

for (const there of [false, true]) test(`7.1.19: my window's link was lost and it is only the call's place; it is over when I am in on my second device ${there ? 'on my other PC' : 'here'}: that one holds the call and is in, so Ben's hang-up ends it for nobody but him`, () => {
  const h = setup(['per_ben'], { room: true, linked: [pcRecord('dev_ben', { personId: 'per_ben' }), pcRecord('dev_second')] });
  const id = h.log.start(h.chat.id, { ...MINE, stay: 'first' });
  h.ben(id, false);
  h.log.end(id, PC.key, true);
  assert.equal(h.record(id).holderOut, true, 'Ben talks on, the call stays here');
  const second = there ? { participant: 'device:pc', name: 'second', pc: 'dev_second', personId: 'user:1' } : { key: 'second', name: 'second', personId: 'user:1', stay: 'other' };
  if (there) h.row({ details: { callId: id, device: second } }); else h.log.joinDevice(h.chat.id, id, second as typeof MINE);
  h.log.hangUp(id, PC.key, 'first'); // the window's hang-up, kept until its link was back
  const { participant, pc, holderOut, endedAt } = h.record(id);
  assert.deepEqual([participant, pc, holderOut, endedAt], there ? ['device:pc', 'dev_second', undefined, undefined] : ['device:second', 'dev_ava', undefined, undefined]);
  if (there) return; // that PC writes the call from now on
  assert.equal(h.log.live(h.chat.id, id, 'second'), true, 'its sound finds its way');
  h.ben(id, true, true);
  assert.equal(h.record(id).endedAt, undefined, 'I am still in');
});

test('7.1.13: such a leave from a call another PC holds: its note says no hang-up', async () => {
  const h = setup(['per_owner'], { self: 'dev_ben', linked: [pcRecord('dev_ava', { joinedAs: 'employee' } as Partial<DeviceRecord>)] });
  h.row({}, { id: 'call_ava', participant: 'device:pc', name: 'office', pc: 'dev_ava', person: 'Ava', startedAt: h.clock.now(), lines: [] });
  h.log.joinDevice(h.chat.id, 'call_ava', MINE);
  h.log.dropStart('call_ava', PC.key);
  await new Promise<void>((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(h.sent.filter((params) => params.left === true).map((params) => params.hungUp), [undefined]);
});

test('7.1.13: a failed start of a device that is in nowhere is refused, unless it names a stay: that one is over already', () => {
  const h = setup(['per_ben']);
  const id = h.log.start(h.chat.id, { ...MINE, stay: 'first' });
  assert.throws(() => h.log.dropStart(id, 'tablet'), { code: 'forbidden' });
  h.log.dropStart(id, 'tablet', 'gone');
  assert.deepEqual([h.record(id).endedAt, h.record(id).holderOut], [undefined, undefined], 'the call of the other device goes on');
});

/** A runtime with calls and the agents Cleo (lead) and Dax in one chat. */
function runtime(t: { after(fn: () => void): void }, room: boolean) {
  const table = s1Table();
  calls(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  f.org.add(agent('ag_cleo', 'Cleo'));
  f.org.add(agent('ag_dax', 'Dax'));
  createCalls(f.services as RuntimeServices);
  t.after(() => stopCalls(f.services));
  const chat = f.chats.create({ agentIds: ['ag_cleo', 'ag_dax'], createdBy: HUMAN_ID, lead: 'ag_cleo', ...(room ? { settings: { room: true as const } } : {}) });
  const owner = new TestClient(f.server, OWNER);
  const hub = () => callHub(f.services as RuntimeServices)!;
  const roles = (callId: string) => hub().state(callId)!.agents.map((one) => [one.name, one.role]);
  const members = async () => (await owner.call<{ calls: LiveCall[] }>('calls.live', {})).calls[0]!.members!.filter((one) => one.kind === 'agent').map((one) => one.name).sort();
  return { ...f, chat, owner, roles, members, hub };
}

test('a room opens with no agent in it; one brought in is listed, and a later join changes no seat', async (t) => {
  const r = runtime(t, true);
  const { callId } = await r.owner.call<{ callId: string }>('calls.start', { conversationId: r.chat.id });
  assert.deepEqual(r.roles(callId), [['Cleo', 'out'], ['Dax', 'out']]);
  assert.deepEqual([await r.members(), r.hub().state(callId)!.lead], [[], '']);
  r.hub().setRole(callId, 'ag_dax', 'in', 'person');
  assert.equal(r.hub().state(callId)!.lead, 'ag_dax', 'the first one in leads');
  callLogOf(r.services)!.attach(r.chat.id, callId, { key: 'phone', name: 'phone' });
  assert.deepEqual(r.roles(callId), [['Cleo', 'out'], ['Dax', 'in']], 'who is in stays in');
  assert.deepEqual(await r.members(), ['Dax']);
});

test('outside a room nothing changes: the lead is in, the others listen and are not listed', async (t) => {
  const r = runtime(t, false);
  const { callId } = await r.owner.call<{ callId: string }>('calls.start', { conversationId: r.chat.id });
  assert.deepEqual(r.roles(callId), [['Cleo', 'in'], ['Dax', 'listening']]);
  assert.deepEqual(await r.members(), ['Cleo']);
});

test('7.1.13: calls.end with `dropped` from a page: the other device of the person talks on, where a hang-up ends the call', async (t) => {
  const goesOn = async (over: { dropped?: true }) => {
    const r = runtime(t, false);
    const { callId } = await r.owner.call<{ callId: string }>('calls.start', { conversationId: r.chat.id });
    callLogOf(r.services)!.joinDevice(r.chat.id, callId, { key: 'phone', name: 'phone', personId: ownerPersonId(r.services as RuntimeServices) });
    await r.owner.call('calls.end', { callId, ...over });
    return (await r.owner.call<{ calls: LiveCall[] }>('calls.live', {})).calls.map((one) => one.callId === callId);
  };
  assert.deepEqual([await goesOn({}), await goesOn({ dropped: true })], [[], [true]]);
});
