// Calls v3 (08.12.2026; workspace GLOBAL-CALLS.md): the ways into a running call through the real RPC table. Joining is the
// default and never evicts the device holding the call; only the holder's own person moves it, and only when asked
// (takeover) – another person's takeover joins instead, and calls.live offers the move to the holder's person only. A group's
// call is its members'; a standalone room adds the person who comes in. The default company room holds a call of people
// with no agent in it: its hub entry opens, calls.live lists the person, and chat.call {room} joins it instead of "Nobody".
// The realtime and Audio Port paths join the same way (realtime-take.test.ts, audio-port.test.ts at their own seams).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { callRecord, type CallMember, type LiveCall } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { callHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { DEFAULT_ROOM_ID, ensureDefaultRoom, syncedRoomRow } from '../../../src/runtime/chat/default-room.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { callTools } from '../../../src/runtime/tools/builtin/call-tool.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, PHONE, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';
import { fakeVoice } from './voice-fake.ts';

function setup(t: { after: (fn: () => void) => void }) {
  const table = s1Table();
  calls(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  const alex = agent('ag_alex', 'Alex');
  f.org.add(alex);
  f.org.add(agent('ag_sam', 'Sam'));
  createCalls(f.services as RuntimeServices, { voice: fakeVoice(() => '').opener });
  t.after(() => stopCalls(f.services));
  const owner = new TestClient(f.server, OWNER);
  const phone = new TestClient(f.server, PHONE);
  const rowOf = (chatId: string, callId: string) => f.chats.messages(chatId, { limit: 50 }).find((m) => callRecord(m)?.id === callId)!;
  const record = (chatId: string, callId: string) => callRecord(rowOf(chatId, callId))!;
  const live = async (client: TestClient) => (await client.call<{ calls: LiveCall[] }>('calls.live')).calls;
  const chatCall = async (args: Record<string, unknown>, conversationId?: string) => {
    const tool = callTools.find((one) => one.name === 'chat.call')!;
    const ctx: ToolContext = { agent: alex, runId: 'run_1', mode: 'general', services: f.services as RuntimeServices, signal: new AbortController().signal, status: () => undefined, ...(conversationId ? { conversationId } : {}) };
    return (await tool.run(args, ctx)).structured as Record<string, any>;
  };
  return { f, owner, phone, rowOf, record, live, chatCall };
}

const human = (f: ReturnType<typeof setup>['f'], chatId: string) => f.chats.members(chatId).some((m) => m.memberId === HUMAN_ID && m.leftAt === undefined);

test('another person\'s takeover joins: the holder stays, calls.live offers them no move', async (t) => {
  const { f, owner, phone, rowOf, record, live } = setup(t);
  const chat = f.chats.create({ agentIds: ['ag_alex'], createdBy: HUMAN_ID });
  const { callId } = await phone.call<{ callId: string }>('calls.start', { conversationId: chat.id });
  // the call's holder is someone else (as a synced row of a colleague's PC would show it)
  writeCallRow(f.services as RuntimeServices, rowOf(chat.id, callId).id, (row) => ({ ...row, personId: 'user:9', person: 'Sam' }));
  assert.equal((await live(owner)).find((call) => call.callId === callId)?.move, undefined, 'not the holder\'s person: no move offered');
  const answer = await owner.call<{ callId: string; holder: string; joined?: boolean }>('calls.start', { conversationId: chat.id, callId, takeover: true });
  assert.equal(answer.callId, callId);
  assert.equal(record(chat.id, callId).participant, 'device:dev_phone', 'nobody is evicted');
  assert.deepEqual(record(chat.id, callId).joined?.map((leg) => leg.participant), ['device:pc'], 'the window joined beside the holder');
  assert.equal(record(chat.id, callId).personId, 'user:9');
});

test('the same person moves the call only when asked: a plain start joins, takeover moves it here', async (t) => {
  const { f, owner, phone, record, live } = setup(t);
  const chat = f.chats.create({ agentIds: ['ag_alex'], createdBy: HUMAN_ID });
  const { callId } = await phone.call<{ callId: string }>('calls.start', { conversationId: chat.id });
  await owner.call('calls.start', { conversationId: chat.id }); // no callId: the chat's running call, joined
  assert.equal(record(chat.id, callId).participant, 'device:dev_phone', 'joining evicts nobody');
  assert.deepEqual(record(chat.id, callId).joined?.map((leg) => leg.participant), ['device:pc']);
  assert.equal((await live(owner)).find((call) => call.callId === callId)?.move, true, 'the holder\'s person may move it');
  await owner.call('calls.start', { conversationId: chat.id, callId, takeover: true });
  assert.equal(record(chat.id, callId).participant, 'device:pc', 'moved here');
  assert.equal(record(chat.id, callId).endedAt, undefined);
  assert.equal((record(chat.id, callId).joined ?? []).some((leg) => leg.participant === 'device:pc'), false, 'the window is the holder now, not a second leg of itself');
});

test('a group\'s call is its members\': an outsider is refused, in calls.start and calls.realtimeOpen', async (t) => {
  const { f, owner } = setup(t);
  const group = f.chats.create({ agentIds: ['ag_alex', 'ag_sam'], createdBy: HUMAN_ID });
  f.chats.setMembers(group.id, { remove: [HUMAN_ID] }, 'ag_alex', { quiet: true });
  assert.equal(human(f, group.id), false);
  await assert.rejects(owner.call('calls.start', { conversationId: group.id }), /not a member of this group/);
  await assert.rejects(owner.call('calls.realtimeOpen', { conversationId: group.id }), /not a member of this group/);
  assert.equal(f.chats.messages(group.id, { limit: 50 }).some((m) => callRecord(m)), false, 'no call started');
  assert.equal(human(f, group.id), false, 'nobody added them');
});

test('a standalone room adds the person who comes in', async (t) => {
  const { f, owner, record } = setup(t);
  const room = f.chats.create({ agentIds: ['ag_alex'], createdBy: 'ag_alex', settings: { room: true } });
  f.chats.setMembers(room.id, { remove: [HUMAN_ID] }, 'ag_alex', { quiet: true });
  assert.equal(human(f, room.id), false);
  const { callId } = await owner.call<{ callId: string }>('calls.start', { conversationId: room.id });
  assert.equal(human(f, room.id), true, 'auto-added');
  assert.equal(record(room.id, callId).participant, 'device:pc');
});

test('the default company room: a call of people opens its hub, calls.live lists the person, chat.call {room} joins it', async (t) => {
  const { f, owner, phone, live, chatCall } = setup(t);
  ensureDefaultRoom(f.chats);
  assert.equal(f.chats.members(DEFAULT_ROOM_ID).some((m) => m.kind === 'agent'), false, 'no agent in it');
  const { callId } = await owner.call<{ callId: string }>('calls.start', { conversationId: DEFAULT_ROOM_ID });
  await phone.call('calls.start', { conversationId: DEFAULT_ROOM_ID });
  const entry = callHub(f.services)?.byChat(DEFAULT_ROOM_ID);
  assert.ok(entry, 'the hub holds a call with no agent');
  assert.equal(entry!.lead, '', 'no lead until an agent comes in');
  const roster = (await live(owner)).find((call) => call.callId === callId)?.members ?? [];
  assert.deepEqual(roster.map((m: CallMember) => m.kind), ['person', 'person'], 'one entry per leg: the window and the phone');
  assert.equal(roster.some((m) => m.kind === 'agent'), false);

  const joined = await chatCall({ room: DEFAULT_ROOM_ID, why: 'Joining' });
  assert.equal(joined.ok, true, 'not "Nobody is in"');
  assert.equal(joined.state, 'joined');
  assert.equal(joined.callId, callId);
  assert.equal(callHub(f.services)?.byChat(DEFAULT_ROOM_ID)?.lead, 'ag_alex', 'the first agent in leads');
  const after = (await live(owner)).find((call) => call.callId === callId)?.members ?? [];
  assert.deepEqual(after.filter((m) => m.kind === 'agent').map((m) => m.name), ['Alex']);
});

test('the default room stays: it cannot be removed or archived, and a synced row cannot make it something else', async (t) => {
  const { f } = setup(t);
  ensureDefaultRoom(f.chats);
  assert.throws(() => f.chats.remove(DEFAULT_ROOM_ID), /default/i);
  assert.throws(() => f.chats.archive(DEFAULT_ROOM_ID), /default/i);
  f.chats.update(DEFAULT_ROOM_ID, { settings: { room: false, defaultRoom: false } as never }, HUMAN_ID);
  assert.deepEqual([f.chats.get(DEFAULT_ROOM_ID)?.settings.room, f.chats.get(DEFAULT_ROOM_ID)?.settings.defaultRoom], [true, true]);
  // devices/sync/tables.ts writes every synced conversations row through syncedRoomRow
  const synced = syncedRoomRow({ id: DEFAULT_ROOM_ID, settings: JSON.stringify({ room: false }), archived_at: 5 });
  assert.deepEqual([JSON.parse(synced.settings as string), synced.archived_at], [{ room: true, defaultRoom: true }, null]);
  const other = syncedRoomRow({ id: 'ch_other', settings: JSON.stringify({ room: true, defaultRoom: true }), archived_at: 5 });
  assert.deepEqual([JSON.parse(other.settings as string), other.archived_at], [{ room: true }, 5], 'no other chat becomes the default room');
});
