// The sync carries a message, never a forever-live person. Two in-memory PCs,
// real logs, live hubs and mesh handlers. No microphone, provider or socket.
// Owns: permission and freshness at both ends of a delayed read.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { callRecord } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { ownerPersonId, writeCallRow } from '../../../src/runtime/calls/call-row.ts';
import { callHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { linkOf, rowPerson } from '../../../src/runtime/devices/sync/home.ts';
import { confirmedPresence } from '../../../src/runtime/calls/topics/presence.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { DEFAULT_PERSON_SCOPES } from '../../../src/shared/model/people.ts';
import { markOrigin } from '../../../src/runtime/devices/sync/employee.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { PeopleRepo } from '../../../src/runtime/people/repo.ts';
import { setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { readRow, TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { callAskTools } from '../../../src/runtime/tools/builtin/call-ask.ts';
import { callPresenceTools } from '../../../src/runtime/tools/builtin/call-presence.ts';
import { localAgentTurn, type ToolContext } from '../../../src/runtime/tools/types.ts';
import { agent, FakeTimers, harness } from '../chat/harness.ts';

const room = 'ch_supper', viewer = 'ag_anne', other = 'ag_jan';
type Handler = (params: unknown, from: string) => Promise<unknown>;

const staff = 'per_employee1';

function pc(t: TestContext, id: string, restricted: boolean, employee: boolean) {
  const h = harness();
  h.org.add(agent(viewer, 'Anne'));
  h.org.add(agent(other, 'Jan'));
  const repo = new DevicesRepo(h.db);
  const now = h.clock.now();
  if (employee) {
    giveUser(h.db, HUMAN_ID, 'human', now);
    giveUser(h.db, staff, 'human', now);
    if (id === 'dev_a') new PeopleRepo(h.db).save({ id: staff, name: 'Kim', title: 'Cook', role: 'member',
      owner: false, status: 'active', scopes: DEFAULT_PERSON_SCOPES, avatar: { kind: 'initials', value: 'K' },
      createdAt: now, updatedAt: now });
  }
  for (const key of ['dev_a', 'dev_b']) repo.upsert({
    id: key, name: key, kind: 'pc', role: 'home', fingerprint: 'fp_' + key,
    addresses: [], caps: {}, status: 'online', self: key === id,
    ...(employee && key === 'dev_b' ? { personId: staff } : {}),
    ...(employee && key === 'dev_a' && id === 'dev_b' ? { joinedAs: 'employee' as const } : {}),
  });
  const handlers = new Map<string, Handler>();
  const devices = {
    online: (_pc: string) => true, list: () => repo.list(), self: () => repo.self(),
    register: (name: string, handler: Handler) => handlers.set(name, handler),
    call: async (_pc: string, _name: string, _params: unknown): Promise<unknown> => null,
  };
  Object.assign(h.services, { devices, settings: { get: () => ({ profile: { name: 'Kim', timezone: 'UTC' } }) } });
  h.chats.create({ id: room, title: 'Supper', agentIds: [viewer, other], createdBy: HUMAN_ID,
    ...(employee && id === 'dev_a' ? { people: [staff] } : {}),
    settings: restricted ? { meeting: 'restricted' } : { room: true } });
  const s = h.services as RuntimeServices;
  const { log } = createCalls(s, { timers: new FakeTimers() });
  t.after(() => stopCalls(s));
  const withdraw = () => h.db.run('UPDATE members SET left_at=2 WHERE conversation_id=? AND member_id=?', [room, viewer]);
  return { s, id, log, handlers, devices, withdraw, repo };
}

function pair(t: TestContext, restricted = false, employee = false) {
  const a = pc(t, 'dev_a', restricted, employee), b = pc(t, 'dev_b', restricted, employee);
  // The same meeting, not two rooms that happen to have the same number.
  b.s.db.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', [a.s.chats.get(room)!.chatRef!, room]);
  const callId = a.log.start(room, { key: 'pc', name: 'not the person', personId: ownerPersonId(a.s) });
  const hub = callHub(a.s)!;
  hub.setRole(callId, other, 'listening', 'person');
  // One snapshot; further changes will NOT sync to B.
  const table = TABLE.get('messages')!;
  const row = a.s.chats.messages(room, { limit: 50 }).find(m => callRecord(m)?.id === callId)!;
  const ctx = { s: b.s, first: false };
  table.write!(readRow(a.s, table, row.id, a.id)!, ctx, false);
  table.emit!(row.id, ctx, false);
  let queries = 0;
  b.devices.call = async (target, method, params) => {
    queries++;
    assert.equal(target, a.id);
    assert.equal(method, 'calls.presence');
    return a.handlers.get(method)!(params, b.id);
  };
  return { a, b, hub, callId, rowId: row.id, queries: () => queries, read: () => confirmedPresence(b.s, viewer) };
}

test('the holding PC confirms its person and AI, not their last synced picture', async t => {
  const { a, b, read, hub, callId } = pair(t);
  const [live] = await read();
  assert.equal(live?.conversationId, room);
  assert.equal(live.callId, callId);
  assert.deepEqual(live.people.filter(p => p.kind === 'person'), [{ id: 'user:1', name: 'Kim', kind: 'person' }]);
  assert.ok(live.people.some(p => p.id === other));
  hub.setRole(callId, other, 'out', 'person');
  assert.equal((await read())[0].people.some(p => p.id === other), false);
  b.devices.online = () => false;
  assert.deepEqual(await read(), []);
  b.devices.online = () => true;
  assert.equal((await read()).length, 1);
  a.log.end(callId);
  assert.deepEqual(await read(), [], 'the holder is online but the call is not');
});

test('a private meeting needs permission on both sides, also after a slow answer', async t => {
  const { b, read, queries } = pair(t, true);
  assert.equal((await read()).length, 1);
  const send = b.devices.call;
  b.devices.call = async (...args) => { const result = await send(...args); b.withdraw(); return result; };
  assert.deepEqual(await read(), []);
  assert.equal(queries(), 2);
  assert.deepEqual(await read(), []);
  assert.equal(queries(), 2, 'not even a query after withdrawal');
  const second = pair(t, true);
  second.a.withdraw();
  assert.deepEqual(await second.read(), [], 'withdrawal reached the holder first');
  assert.equal(second.queries(), 1);
});

test('no presence from an outdated peer, stopped lookup or a link removed during the read', async t => {
  const { a, b, read } = pair(t);
  const send = b.devices.call;
  b.devices.call = async () => { throw Error('method not available'); };
  assert.deepEqual(await read(), []);
  const stop = new AbortController();
  b.devices.call = async (...args) => { const result = await send(...args); stop.abort(); return result; };
  assert.deepEqual(await confirmedPresence(b.s, viewer, stop.signal), []);
  b.devices.call = async (...args) => { const result = await send(...args); b.repo.patch(a.id, { status: 'revoked', revokedAt: 12 }); return result; };
  assert.deepEqual(await read(), []);
});

function withGuest(t: TestContext, employee = false) {
  const { a, b, callId, rowId } = pair(t, false, employee);
  const personId = ownerPersonId(b.s);
  b.devices.call = async () => ({ ok: true }); // deliberately hold back the leave note
  b.log.joinDevice(room, callId, { key: 'pc', name: 'office', personId });
  const guest = { participant: 'device:pc', name: 'office', pc: b.id, personId };
  for (const { s } of [a, b]) assert.ok(writeCallRow(s, rowId, record => ({ ...record, joined: [guest] })));
  a.devices.call = async (_pc, method, params) => b.handlers.get(method)!(params, a.id);
  const probe = (conversationId: string) => b.handlers.get('calls.presence')!({ conversationId, callId, viewer }, a.id);
  const present = async () => (await confirmedPresence(a.s, viewer))[0].people.filter(p => p.kind === 'person');
  return { a, b, callId, probe, present };
}

test('two linked PCs confirm one person; a guest leave beats a stale row', async t => {
  const { b, callId, probe, present } = withGuest(t);
  assert.deepEqual(await probe(room), { here: true });
  assert.deepEqual(await present(), [{ id: 'user:1', name: 'Kim', kind: 'person' }]);
  const otherRoom = b.s.chats.create({ createdBy: HUMAN_ID, agentIds: [viewer], settings: { room: true } });
  assert.equal(await probe(otherRoom.id), null, 'a real seat in a different chat is not proof');
  b.log.end(callId, 'pc');
  assert.equal(b.log.record(room, callId)?.joined?.length, 1, 'row still says guest');
  assert.equal(await probe(room), null);
  assert.equal((await present()).length, 1, 'the other PC stayed in the call');
});

test('employee confirms only the shared room; namesakes count separately and expire independently', async t => {
  const { a, b, callId, probe, present } = withGuest(t, true);
  assert.equal(await probe(room), null, 'even a known employer cannot read a personal room');
  assert.equal((await present()).length, 1);
  markOrigin(b.s.db, { t: 'conversations', id: room }, a.id, b.s.clock.now());
  assert.equal(linkOf(b.repo.get(a.id))?.kind, 'employer');
  assert.equal(rowPerson(b.s.db, a.id), undefined, 'the employer PC is not numbered locally until sync');
  assert.equal(ownerPersonId(b.s), 'user:2');
  assert.equal(b.log.live(room, callId, 'pc'), true);
  assert.deepEqual(await probe(room), { here: true });
  assert.deepEqual(await present(), [
    { id: 'user:1', name: 'Kim', kind: 'person' },
    { id: 'user:2', name: 'Kim', kind: 'person' },
  ]);
  assert.deepEqual(await confirmedPresence(b.s, viewer), [], 'seat-local agents cannot discover employer meetings');
  b.log.end(callId, 'pc');
  assert.deepEqual(await present(), [{ id: 'user:1', name: 'Kim', kind: 'person' }]);
});

type Rooms = Awaited<ReturnType<typeof confirmedPresence>>;
type Pcs = Pick<ReturnType<typeof pair>, 'a' | 'b' | 'callId'>;

/** The company moved `viewer` to its member's PC B: A's record names B; B's row names no PC and carries the company's mark. */
function moved(t: TestContext, restricted = false, { a, b, callId }: Pcs = pair(t, restricted, true)) {
  Object.assign(a.s.org.get(viewer)!, { deviceId: b.id });
  markOrigin(b.s.db, { t: 'agents', id: viewer }, a.id, b.s.clock.now());
  Object.assign(b.s, { secrets: { redact: (text: string) => text } });
  const asked: { target: string; method: string; timeoutMs?: number }[] = [];
  const send = async (target: string, method: string, params: unknown, _signal?: AbortSignal, timeoutMs?: number): Promise<unknown> => {
    asked.push({ target, method, timeoutMs });
    const handler = a.handlers.get(method);
    if (!handler) throw Error('method not available');
    return handler(params, b.id);
  };
  b.devices.call = send;
  const turn = (): ToolContext => ({
    ...localAgentTurn(b.s, b.s.org.get(viewer)!, 'run_presence'), services: b.s,
    mode: 'general', signal: new AbortController().signal, status: () => undefined,
  });
  const read = async () => {
    const result = await callPresenceTools[0].run({}, turn());
    assert.notEqual(result.isError, true);
    return (result.structured as { rooms: Rooms }).rooms;
  };
  const probe = async (agentId: unknown, from = b.id) => await a.handlers.get('calls.agentPresence')!({ agentId }, from) as Rooms;
  return { a, b, callId, asked, send, turn, read, probe };
}

test('a company agent on a member\'s PC sees the company\'s open meeting, never the member\'s own', async t => {
  const { a, b, callId, asked, read } = moved(t);
  const own = b.s.chats.create({ createdBy: HUMAN_ID, agentIds: [viewer], settings: { room: true } });
  b.log.start(own.id, { key: 'pc', name: 'home', personId: ownerPersonId(b.s) });
  const rooms = await read();
  assert.deepEqual(rooms.map(r => [r.conversationId, r.callId]), [[room, callId]]);
  assert.deepEqual(rooms, await confirmedPresence(a.s, viewer), 'the same answer as on the company\'s own PC');
  assert.ok(rooms[0].people.some(p => p.id === 'user:1') && rooms[0].people.some(p => p.id === other));
  assert.deepEqual(asked.map(q => q.target), [a.id]);
  assert.ok(asked[0].timeoutMs! > 3_000, 'longer than the company\'s own questions to other PCs');
  a.log.end(callId);
  assert.deepEqual(await read(), [], 'nothing is kept');
});

test('the company\'s answer includes a member in the call on the very PC that asks', async t => {
  const guest = withGuest(t, true);
  markOrigin(guest.b.s.db, { t: 'conversations', id: room }, guest.a.id, guest.b.s.clock.now());
  const [live] = await moved(t, false, guest).read();
  assert.deepEqual(live?.people.filter(p => p.kind === 'person').map(p => p.id), ['user:1', 'user:2']);
});

test('a moved agent sees a private meeting only while the company has it in there, and at work', async t => {
  const { a, b, read } = moved(t, true);
  assert.equal((await read()).length, 1);
  b.withdraw();
  assert.equal((await read()).length, 1, 'the company\'s member list counts, not the copy here');
  const anne = a.s.org.get(viewer)!;
  for (const state of [{ status: 'paused' }, { archivedAt: 5 }]) {
    const before = { status: anne.status, archivedAt: anne.archivedAt };
    Object.assign(anne, state);
    assert.deepEqual(await read(), [], JSON.stringify(state));
    Object.assign(anne, before);
  }
  assert.equal((await read()).length, 1);
  a.withdraw();
  assert.deepEqual(await read(), []);
});

test('a private meeting the member is not invited to never reaches their PC, also when the agent is in it', async t => {
  const { a, read, probe } = moved(t, true);
  const invite = (leftAt: number | null) => a.s.db.run('UPDATE members SET left_at=? WHERE conversation_id=? AND member_id=?', [leftAt, room, staff]);
  assert.equal((await read()).length, 1, 'member and agent are both invited');
  invite(2);
  assert.deepEqual(await probe(viewer), [], 'the company\'s PC does not even send it');
  assert.deepEqual(await read(), []);
  assert.equal((await confirmedPresence(a.s, viewer)).length, 1, 'on the company\'s own PC the agent still sees it');
  invite(null);
  assert.equal((await read()).length, 1);
});

test('only the PC the company moved the agent to gets an answer', async t => {
  const { a, b, probe } = moved(t);
  assert.equal((await probe(viewer)).length, 1);
  a.repo.upsert({ id: 'dev_c', name: 'dev_c', kind: 'pc', role: 'home', fingerprint: 'fp_c',
    addresses: [], caps: {}, status: 'online', self: false, personId: staff });
  assert.deepEqual(await probe(viewer, 'dev_c'), [], 'another PC of a member');
  assert.deepEqual(await probe(viewer, 'dev_nobody'), []);
  for (const id of [other, 'ag_unknown', '', 7, undefined]) assert.deepEqual(await probe(id), [], `not on that PC: ${id}`);
  a.devices.online = () => false;
  assert.deepEqual(await probe(viewer), []);
  a.devices.online = () => true;
  const people = new PeopleRepo(a.s.db), kim = people.get(staff)!;
  people.save({ ...kim, status: 'revoked' });
  assert.deepEqual(await probe(viewer), [], 'the member lost access');
  people.save(kim);
  Object.assign(a.s.org.get(viewer)!, { deviceId: undefined });
  assert.deepEqual(await probe(viewer), [], 'the company took the agent back');
  Object.assign(a.s.org.get(viewer)!, { deviceId: b.id });
  assert.equal((await probe(viewer)).length, 1);
  a.repo.patch(b.id, { status: 'revoked', revokedAt: 12 });
  assert.deepEqual(await probe(viewer), []);
});

test('a moved agent hears nothing without the company, from an odd answer, or after a removal', async t => {
  const { a, b, asked, send, read } = moved(t);
  const good = await read();
  assert.equal(good.length, 1);
  for (const odd of [null, {}, [null], [{ ...good[0], callId: 3 }], [{ ...good[0], people: [{ id: 'x', kind: 'robot', name: 'X' }] }], Array(201).fill(good[0])]) {
    b.devices.call = async () => odd;
    assert.deepEqual(await read(), []);
  }
  b.devices.call = async () => [{ ...good[0], secret: 'x' }];
  assert.deepEqual(await read(), good, 'only the known fields');
  b.devices.call = async () => { throw Error('method not available'); };
  assert.deepEqual(await read(), [], 'an older version there');
  b.devices.call = send;
  b.devices.online = () => false;
  assert.deepEqual(await read(), []);
  b.devices.online = () => true;
  Object.assign(b.s.org.get(viewer)!, { deviceId: a.id });
  assert.deepEqual(await read(), [], 'it does not run here');
  Object.assign(b.s.org.get(viewer)!, { deviceId: undefined });
  assert.equal(asked.length, 1, 'not even a question');
  const self = b.repo.self()!, key = 'key_b';
  b.repo.upsert({ ...self, publicKey: key });
  b.devices.call = async (...args) => {
    const result = await send(...args);
    setRemovedHere(b.s.db, { key, at: 9, by: a.id }, 9);
    return result;
  };
  assert.deepEqual(await read(), [], 'removed during the read');
  assert.equal(asked.length, 2);
  assert.deepEqual(await read(), []);
  assert.equal(asked.length, 2, 'and not asked again');
});

test('a link to the company revoked during the read ends the view', async t => {
  const { a, b, send, read } = moved(t);
  assert.equal((await read()).length, 1);
  b.devices.call = async (...args) => { const result = await send(...args); b.repo.patch(a.id, { status: 'revoked', revokedAt: 12 }); return result; };
  assert.deepEqual(await read(), []);
});

test('asking in that meeting stays unavailable from the member\'s PC', async t => {
  const { callId, asked, turn } = moved(t);
  const result = await callAskTools[0].run({ room, callId, personId: 'user:1', question: 'Tea?' }, turn());
  assert.deepEqual(result.structured, { state: 'unavailable' });
  assert.equal(asked.length, 0);
});
