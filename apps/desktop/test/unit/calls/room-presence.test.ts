// Read-only meeting presence on one PC, using the real calls wiring and RPC legs.
// Owns: turn binding, live seats, membership changes and disconnect grace.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { callDevices } from '../../../src/shared/model/call.ts';
import { DROP_GRACE_MS } from '../../../src/shared/model/call-share.ts';
import { callHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { roomRoster } from '../../../src/runtime/calls/topics/roster.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { callPresenceTools } from '../../../src/runtime/tools/builtin/call-presence.ts';
import { localAgentTurn, type ToolContext } from '../../../src/runtime/tools/types.ts';
import { agent, FakeTimers } from '../chat/harness.ts';
import { OWNER, PHONE, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';

const tool = callPresenceTools.find(t => t.name === 'call.presence')!;
const ada = agent('ag_ada', 'Ada');
const bell = agent('ag_bell', 'Bell');
const kim = agent('ag_kim', 'Kim');
const robin = agent('ag_robin', 'Robin');
const ownerPerson = { id: 'pc:here', kind: 'person', name: 'Jo' };
const seat = ({ id, name }: typeof ada) => ({ id, kind: 'agent', name });

function setup(t: TestContext) {
  const table = s1Table();
  calls(table);
  const f = rpcFixture({ table });
  f.services.settings.update({ profile: { name: ownerPerson.name } });
  for (const a of [ada, bell, kim, robin]) f.org.add(a);
  const timers = new FakeTimers();
  const { log } = createCalls(f.services, { timers });
  t.after(() => { f.cleanup(); stopCalls(f.services); });
  const owner = new TestClient(f.server, OWNER);
  const phone = () => new TestClient(f.server, PHONE);
  const start = async (conversationId: string, client = owner) =>
    (await client.call<{ callId: string }>('calls.start', { conversationId })).callId;
  const turn = (viewer = ada): ToolContext => ({
    ...localAgentTurn(f.services, viewer, 'run_presence'), services: f.services,
    mode: 'general', signal: new AbortController().signal, status: () => undefined,
  });
  const read = async (viewer = ada) => {
    const result = await tool.run({}, turn(viewer));
    assert.notEqual(result.isError, true);
    return result.structured as {
      rooms: { conversationId: string; callId: string; people: { id: string; kind: string; name: string }[] }[];
    };
  };
  return { f, log, timers, owner, phone, start, turn, read, hub: callHub(f.services)! };
}

test('call.presence reads occupied seats, not chat membership, history, or ordinary calls', async t => {
  const { f, hub, start, read } = setup(t);
  const room = f.chats.create({ createdBy: HUMAN_ID, agentIds: [ada.id, bell.id, kim.id, robin.id], settings: { room: true } });
  const callId = await start(room.id);
  hub.setRole(callId, ada.id, 'out', 'person');
  hub.setRole(callId, bell.id, 'in', 'person');
  hub.setRole(callId, kim.id, 'listening', 'person');
  hub.setRole(callId, robin.id, 'knocking', 'person');
  const group = f.chats.create({ createdBy: HUMAN_ID, agentIds: [ada.id, bell.id] });
  await start(group.id);

  const first = await read(ada);
  assert.equal(first.rooms.length, 1);
  assert.deepEqual({
    ...first.rooms[0], people: [...first.rooms[0].people].sort((a, b) => a.id.localeCompare(b.id)),
  }, {
    conversationId: room.id, callId, people: [seat(bell), seat(kim), ownerPerson],
  }, 'only the room and call ids and occupants are returned');

  hub.setRole(callId, bell.id, 'out', 'person');
  assert.deepEqual((await read(ada)).rooms[0]?.people.map(p => p.id).sort(), [kim.id, ownerPerson.id]);
  assert.equal(hub.state(callId)?.agents.find(a => a.agentId === ada.id)?.role, 'out', 'the read did not join');
});

test('call.presence filters restricted rooms even if the viewer still has a live seat', async t => {
  const { f, hub, start, read } = setup(t);
  const room = f.chats.create({ createdBy: HUMAN_ID, agentIds: [ada.id, bell.id], lead: bell.id, settings: { meeting: 'restricted', roomEntry: 'open' } });
  const callId = await start(room.id);
  hub.setRole(callId, ada.id, 'listening', 'person');
  assert.deepEqual(await read(robin), { rooms: [] }, 'an outsider sees no room or call id');
  assert.equal((await read(ada)).rooms[0]?.callId, callId, 'an invited agent can read it');
  // Model sync updating the membership row before the live hub hears the event.
  f.services.db.run('UPDATE members SET left_at=2 WHERE conversation_id=? AND member_id=?', [room.id, ada.id]);
  assert.equal(f.chats.members(room.id).some(m => m.memberId === ada.id && m.leftAt === undefined), false);
  assert.equal(hub.state(callId)?.agents.find(a => a.agentId === ada.id)?.role, 'listening');
  assert.deepEqual(await read(ada), { rooms: [] });
  const visible = (await read(bell)).rooms;
  assert.equal(visible[0]?.callId, callId);
  assert.equal(visible[0]?.people.some(p => p.id === ada.id), false, 'a no-longer-eligible seat is not shown to others either');
});

test('a meeting with its own outside link answers the door only, never presence', async t => {
  const { f, hub, start, read } = setup(t);
  const room = f.chats.create({ createdBy: HUMAN_ID, agentIds: [ada.id], settings: { meeting: 'restricted', roomEntry: 'ask', outsideLink: 'https://meet.google.com/abc-defg-hij' } });
  const callId = await start(room.id);
  hub.setRole(callId, ada.id, 'listening', 'person');
  assert.deepEqual(roomRoster(f.services, room.id), [], 'nothing for matching or presence');
  assert.deepEqual(await read(ada), { rooms: [] });
  assert.deepEqual(roomRoster(f.services, room.id, undefined, { admission: true }).map(c => c.id).sort(), [ada.id, ownerPerson.id]);
  assert.deepEqual(roomRoster(f.services, room.id, robin.id, { admission: true }), [], 'not invited');
});

test('call.presence requires the verified local agent turn', async t => {
  const { f, start, turn, read } = setup(t);
  const room = f.chats.create({ createdBy: HUMAN_ID, agentIds: [], settings: { room: true } });
  await start(room.id);
  assert.equal((await read()).rooms.length, 1);
  const local = turn();
  const { agent, runId, services, mode, signal, status } = local;
  for (const denied of [
    { agent, runId, services, mode, signal, status },
    { ...local, fromPc: 'dev_peer' },
    { ...local, fromCompany: 'Other company' },
  ]) {
    const result = await tool.run({}, denied);
    assert.equal(result.isError, true);
    assert.equal(result.structured, undefined);
  }
});

test('call.presence counts the same person once when both PC and phone legs are live', async t => {
  const { f, log, owner, phone, start, read } = setup(t);
  const room = f.chats.create({ createdBy: HUMAN_ID, agentIds: [], settings: { room: true } });
  const callId = await start(room.id, phone());
  await owner.call('calls.start', { conversationId: room.id, callId });
  assert.deepEqual(callDevices(log.record(room.id, callId)!).map(leg => leg.participant).sort(), ['device:dev_phone', 'device:pc']);
  assert.equal(log.live(room.id, callId, 'pc'), true);
  assert.equal(log.live(room.id, callId, 'dev_phone'), true);
  assert.deepEqual(await read(), { rooms: [{ conversationId: room.id, callId, people: [ownerPerson] }] });
});

test('call.presence drops a disconnected phone after the call grace, not at a silent redial', async t => {
  const { f, log, timers, phone, start, read } = setup(t);
  const room = f.chats.create({ createdBy: HUMAN_ID, agentIds: [], settings: { room: true } });
  const link = phone();
  const callId = await start(room.id, link);
  const expected = { rooms: [{ conversationId: room.id, callId, people: [ownerPerson] }] };
  assert.deepEqual(await read(), expected);
  link.detach();
  assert.ok(timers.pending.some(timer => timer.ms === DROP_GRACE_MS));
  assert.deepEqual(await read(), expected, 'the call still holds this leg during grace');

  const again = phone();
  assert.equal(timers.pending.some(timer => timer.ms === DROP_GRACE_MS), false);
  assert.deepEqual(await read(), expected, 'the phone did not have to send another Join');
  again.detach();
  const grace = timers.pending.find(timer => timer.ms === DROP_GRACE_MS);
  assert.ok(grace);
  f.clock.advance(DROP_GRACE_MS);
  timers.clear(grace.id);
  grace.fn();
  assert.ok(log.record(room.id, callId)?.endedAt !== undefined);
  assert.deepEqual(await read(), { rooms: [] });
});
