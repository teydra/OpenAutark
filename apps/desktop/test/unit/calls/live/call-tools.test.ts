// The agents' call tools and the person's call RPCs (Calls rebuilt, DESIGN 07.12.2026 §2.4, §2.6, §3.2; src/runtime/tools/
// builtin/call-invite.ts, call-leave.ts, rpc/handlers/calls-ring.ts) with a hub in memory:
//   (c) an agent in a running call pulls another agent in (by agent:<me>, with why); one already in is refused; an agent
//       not in the call that calls call.invite knocks instead;
//   who may come in is one rule (calls-chat.ts mayJoin): a 1:1 stays two, a group takes members (the person's tap adds
//       one first), "Calls" takes anyone – for call.invite, calls.invite, calls.role and the voice's bring_in;
//   call.leave steps back to the background or out, with a note; the person's calls.role lets a knocking agent in and
//   sends one to the background; calls.invite adds agents; calls.recent lists calls with who was in and the verdict.
// Owns: these assertions only. Never: P2's hub or a real voice.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../../src/shared/ids.ts';
import type { CallInviteResult, CallLiveState, RecentCall } from '../../../../src/shared/model/call-live.ts';
import type { RuntimeServices } from '../../../../src/runtime/contracts.ts';
import { writeCallRow } from '../../../../src/runtime/calls/call-row.ts';
import { callsChat, mayJoin } from '../../../../src/runtime/calls/live/calls-chat.ts';
import { briefText, voiceBrief } from '../../../../src/runtime/calls/live/voice-context.ts';
import type { CallLive } from '../../../../src/runtime/calls/live/hub.ts';
import { voiceTool, type VoiceToolParts } from '../../../../src/runtime/calls/live/voice-tools.ts';
import { findOrCreateDirect } from '../../../../src/runtime/chat/direct.ts';
import type { LiveEntry } from '../../../../src/runtime/calls/live/hub.ts';
import { useCallHub } from '../../../../src/runtime/calls/live/hub-of.ts';
import { createCalls, stopCalls } from '../../../../src/runtime/calls/wiring.ts';
import { register as calls } from '../../../../src/runtime/rpc/handlers/calls.ts';
import { register as callsRing } from '../../../../src/runtime/rpc/handlers/calls-ring.ts';
import { callInviteTools } from '../../../../src/runtime/tools/builtin/call-invite.ts';
import { callLeaveTools } from '../../../../src/runtime/tools/builtin/call-leave.ts';
import type { ToolContext } from '../../../../src/runtime/tools/types.ts';
import { agent } from '../../chat/harness.ts';
import { OWNER, TestClient, rpcFixture, s1Table } from '../../rpc/s1-helpers.ts';
import { fakeVoice } from '../voice-fake.ts';
import { FakeHub } from './fake-hub.ts';

const invite = callInviteTools.find((one) => one.name === 'call.invite')!;
const leave = callLeaveTools.find((one) => one.name === 'call.leave')!;

function setup(t: { after(fn: () => void): void }) {
  const table = s1Table();
  calls(table);
  callsRing(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  const team = ['Ava', 'Ben', 'Mia', 'Theo'].map((name) => f.org.add(agent(`ag_${name.toLowerCase()}`, name)));
  const hub = new FakeHub(() => f.clock.now());
  for (const one of team) hub.names.set(one.id, one.name);
  useCallHub(f.services, hub);
  const parts = createCalls(f.services as RuntimeServices);
  t.after(() => stopCalls(f.services));
  const chat = f.chats.create({ agentIds: ['ag_ava', 'ag_ben', 'ag_mia'], createdBy: HUMAN_ID, lead: 'ag_ava' }); // Theo is not in it
  parts.log.onStart((conversationId, callId) => hub.open({ callId, conversationId, lead: 'ag_ava', agents: [{ id: 'ag_ava', name: 'Ava' }, { id: 'ag_ben', name: 'Ben' }] }));
  const run = async (tool: typeof invite, agentId: string, args: Record<string, unknown>, conversationId: string = chat.id) => {
    const ctx: ToolContext = { agent: f.org.get(agentId)!, runId: 'run_1', mode: 'general', services: f.services, signal: new AbortController().signal, status: () => undefined, conversationId };
    const out = await tool.run(args, ctx);
    return { error: out.isError ? (out.content[0] as { text: string }).text : undefined, result: out.structured as Record<string, any> | undefined };
  };
  const owner = new TestClient(f.server, OWNER);
  return { ...f, hub, chat, run, owner, parts };
}

test('proof (c): an agent in a running call pulls another agent in; one already in is refused; an agent outside knocks', async (t) => {
  const f = setup(t);
  const { callId } = await f.owner.call<{ callId: string }>('calls.start', { conversationId: f.chat.id });
  assert.deepEqual(f.hub.inAgents(callId), ['ag_ava']);
  const pulled = await f.run(invite, 'ag_ava', { agents: ['Mia', 'ag_ben'], why: 'Mia knows the server logs' });
  assert.deepEqual(pulled.result, { ok: true, added: ['Mia', 'Ben'], knocked: [], ringing: [], refused: [] });
  assert.deepEqual(f.hub.inAgents(callId), ['ag_ava', 'ag_ben', 'ag_mia']);
  assert.deepEqual(f.hub.roles.filter((one) => one.agentId === 'ag_mia'), [{ callId, agentId: 'ag_mia', role: 'in', by: 'agent:ag_ava', why: 'Mia knows the server logs' }], 'who brought it and why');
  const again = await f.run(invite, 'ag_ava', { agents: ['Mia', 'Nobody'], why: 'again' });
  assert.deepEqual(again.result?.refused, [{ name: 'Mia', why: 'already in the call' }, { name: 'Nobody', why: 'no active agent by this id or name' }]);
  const knock = await f.run(invite, 'ag_theo', { call: callId, agents: ['Ben'], why: 'I wrote that chapter' }, 'ch_elsewhere');
  assert.deepEqual([knock.result?.knocked, knock.result?.added], [['Theo'], []], 'outside the call: I knock, I bring nobody');
  assert.equal(f.hub.role(callId, 'ag_theo'), 'knocking');
  const none = await f.run(invite, 'ag_theo', { why: 'x' }, 'ch_elsewhere');
  assert.match(none.error ?? '', /No call runs that I am part of/);
});

test('call.invite rings a colleague of the chat by id, full name or a unique first name; two of one name, one outside the chat, an agent are refused', async (t) => {
  const f = setup(t);
  const people = [['per_lisa0000000', 'Lisa Berg'], ['per_lisa1111111', 'Lisa Moor'], ['per_jana0000000', 'Jana Holm'], ['per_omar0000000', 'Omar Said']];
  for (const [id, name] of people) f.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, ?, 'active', 0, 0)`, [id, name]);
  const room = f.chats.create({ agentIds: ['ag_ava', 'ag_ben'], people: ['per_lisa0000000', 'per_lisa1111111', 'per_jana0000000'], createdBy: HUMAN_ID, lead: 'ag_ava' }); // Omar is not in it
  const { callId } = await f.owner.call<{ callId: string }>('calls.start', { conversationId: room.id });
  const rung = await f.run(invite, 'ag_ava', { people: ['per_lisa0000000', 'lisa MOOR', 'Jana'], why: 'the invoice' }, room.id);
  assert.deepEqual(rung.result?.ringing.map((one: { person: string }) => one.person), ['per_lisa0000000', 'per_lisa1111111', 'per_jana0000000'], 'by id, by full name (case ignored), by first name');
  assert.deepEqual(rung.result?.refused, []);
  assert.deepEqual(f.hub.state(callId)!.people.map((one) => [one.id, one.state]).sort(), [['per_jana0000000', 'ringing'], ['per_lisa0000000', 'ringing'], ['per_lisa1111111', 'ringing']]);
  const refused = await f.run(invite, 'ag_ava', { people: ['Lisa', 'Omar', 'per_omar0000000', 'Mia', 'Nobody'], why: 'the invoice' }, room.id);
  assert.deepEqual(refused.result?.ringing, [], 'nobody rung by a guess');
  const why = Object.fromEntries((refused.result?.refused as Array<{ name: string; why: string }>).map((one) => [one.name, one.why]));
  assert.match(why.Lisa, /fits Lisa Berg \(per_lisa0000000\), Lisa Moor \(per_lisa1111111\): name one by id/, 'two of one name: who matched, no pick');
  assert.match(why.Omar, /not a person in this call's chat/, 'a call is as private as its chat');
  assert.match(why.per_omar0000000, /not a person in this call's chat/);
  assert.match(why.Mia, /an agent, not a person/);
  assert.match(why.Nobody, /Nobody is called "Nobody"/);
  assert.equal(f.hub.state(callId)!.people.some((one) => one.id === 'per_omar0000000'), false);
});

test('call.leave: an agent steps back to the background or out, with its note; one not in the call cannot', async (t) => {
  const f = setup(t);
  const { callId } = await f.owner.call<{ callId: string }>('calls.start', { conversationId: f.chat.id });
  await f.run(invite, 'ag_ava', { agents: ['Ben'], why: 'deploy' });
  const back = await f.run(leave, 'ag_ben', { to: 'listening', note: 'I am off to fix the build' });
  assert.deepEqual(back.result, { ok: true, role: 'listening' });
  assert.deepEqual(f.hub.roles.at(-1), { callId, agentId: 'ag_ben', role: 'listening', by: 'agent:ag_ben', why: 'I am off to fix the build' });
  const out = await f.run(leave, 'ag_ava', { to: 'out' });
  assert.deepEqual(out.result, { ok: true, role: 'out' }, 'the lead may leave too');
  const not = await f.run(leave, 'ag_mia', { to: 'out' });
  assert.match(not.error ?? '', /not in this call/);
});

test('2.1.211: the only agent goes out – a call with one person is over and its row says who hung up; a meeting goes on', async (t) => {
  const f = setup(t);
  for (const room of [false, true]) {
    const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID, lead: 'ag_ava', ...(room ? { settings: { room: true as const } } : {}) });
    const { callId } = await f.owner.call<{ callId: string }>('calls.start', { conversationId: chat.id });
    f.hub.open({ callId, conversationId: chat.id, lead: 'ag_ava', agents: [{ id: 'ag_ava', name: 'Ava' }] }); // setup opens every call with Ben too
    await f.run(leave, 'ag_ava', { to: 'listening' }, chat.id);
    assert.equal(f.parts.log.record(chat.id, callId)?.endedAt, undefined, 'in the background it is still there');
    await f.run(leave, 'ag_ava', { to: 'out' }, chat.id);
    const record = f.parts.log.record(chat.id, callId);
    assert.deepEqual([record?.endedAt !== undefined, record?.hungUp], room ? [false, undefined] : [true, 'ag_ava'], room ? 'a meeting' : 'a call of two');
  }
});

test('the person\'s calls.role and calls.invite: let a knocking agent in, send one to the background, add agents', async (t) => {
  const f = setup(t);
  const { callId } = await f.owner.call<{ callId: string }>('calls.start', { conversationId: f.chat.id });
  await f.run(invite, 'ag_theo', { call: callId, why: 'I wrote that chapter' }, 'ch_elsewhere');
  const letIn = await f.owner.call<CallLiveState>('calls.role', { callId, agentId: 'ag_theo', role: 'in' });
  assert.equal(letIn.agents.find((one) => one.agentId === 'ag_theo')?.role, 'in');
  assert.deepEqual(f.hub.roles.at(-1), { callId, agentId: 'ag_theo', role: 'in', by: 'person' });
  await f.owner.call('calls.role', { callId, agentId: 'ag_theo', role: 'listening' });
  assert.equal(f.hub.role(callId, 'ag_theo'), 'listening');
  await assert.rejects(f.owner.call('calls.role', { callId, agentId: 'ag_nobody', role: 'in' }), /No such agent/);
  await assert.rejects(f.owner.call('calls.role', { callId: 'call_gone', agentId: 'ag_theo', role: 'in' }), /not running/);
  const added = await f.owner.call<CallInviteResult>('calls.invite', { callId, agents: ['ag_mia', 'ag_ava', 'ag_nobody'], people: ['per_stranger'] });
  assert.deepEqual(added.added, ['Mia']);
  assert.deepEqual(added.refused.map((one) => one.name), ['Ava', 'ag_nobody', 'per_stranger'], 'already in, unknown, not a person of the chat');
  assert.equal(f.hub.roles.at(-1)?.by, 'person');
});

test('calls.invite names whom it refuses, not their id', async (t) => {
  const f = setup(t);
  const { callId } = await f.owner.call<{ callId: string }>('calls.start', { conversationId: f.chat.id });
  f.org.add(agent('ag_olga', 'Olga', { archivedAt: 1 }));
  const known = new Map([['per_aaaaaaaaaa', 'Dana']]); // a colleague of the company who is not in this chat
  (f.services as unknown as { people: { nameOf(id: string): string | undefined } }).people = { nameOf: (id) => known.get(id) };
  const out = await f.owner.call<CallInviteResult>('calls.invite', { callId, agents: ['ag_olga'], people: ['per_aaaaaaaaaa', 'per_bbbbbbbbbb'] });
  assert.deepEqual(out.refused.map((one) => one.name), ['Olga', 'Dana', 'per_bbbbbbbbbb'], 'an id nobody knows stays as it is');
  assert.match(out.refused[1].why, /not a person in this call's chat/);
});

test('calls.recent: the newest calls of every chat with who was in and the end verdict', async (t) => {
  const f = setup(t);
  const { callId } = await f.owner.call<{ callId: string }>('calls.start', { conversationId: f.chat.id });
  const row = f.chats.messages(f.chat.id, { limit: 20 }).find((message) => (message.meta as { call?: { id?: string } }).call?.id === callId)!;
  // 3.1.91: the Calls page opens the chat at the call's item and names the devices of a running call; the person called (no ring)
  const { calls: running } = await f.owner.call<{ calls: RecentCall[] }>('calls.recent', { limit: 5 });
  assert.deepEqual([running[0].state, running[0].itemId, typeof running[0].devices, running[0].ring], ['running', row.id, 'string', undefined]);
  await f.owner.call('calls.end', { callId });
  // after the end: the real hub writes its own summary when the call ends, so the test's summary is written over it
  writeCallRow(f.services as RuntimeServices, row.id, (record) => ({ ...record, summary: { in: ['Ava', 'Ben'], listened: [], stops: [], verdicts: { Ava: 'moves the build to the server' } } }));
  const { calls: recent } = await f.owner.call<{ calls: RecentCall[] }>('calls.recent', { limit: 5 });
  assert.equal(recent.length, 1);
  assert.deepEqual([recent[0].callId, recent[0].conversationId, recent[0].agents, recent[0].outcome, recent[0].state], [callId, f.chat.id, ['Ava', 'Ben'], 'Ava: moves the build to the server', 'ended']);
  assert.deepEqual([recent[0].itemId, recent[0].devices], [row.id, undefined], 'an ended call names no devices');
});

const members = (f: ReturnType<typeof setup>, conversationId: string) => f.chats.members(conversationId).filter((one) => one.leftAt === undefined).map((one) => one.memberId).sort();

/** The voice's bring_in on a call of the fake hub. */
function bringIn(f: ReturnType<typeof setup>, callId: string, agent: string) {
  const hub = { services: () => f.services, nameOf: (_entry: unknown, id: string) => f.org.get(id)?.name ?? id, setRole: f.hub.setRole.bind(f.hub) };
  return voiceTool({ hub } as unknown as VoiceToolParts, { state: f.hub.state(callId)! } as LiveEntry, 'bring_in', { agent });
}

test('who may join a group\'s call: its members; an agent cannot bring in another, the person\'s tap adds the member first', async (t) => {
  const f = setup(t);
  const { callId } = await f.owner.call<{ callId: string }>('calls.start', { conversationId: f.chat.id });
  const refused = await f.run(invite, 'ag_ava', { agents: ['Theo'], why: 'he knows' });
  assert.deepEqual([refused.result?.added, refused.result?.refused], [[], [{ name: 'Theo', why: 'not in this chat – ask the person to add it' }]]);
  assert.equal(f.hub.role(callId, 'ag_theo'), undefined);
  await f.run(invite, 'ag_theo', { call: callId, why: 'I wrote that' }, 'ch_elsewhere');
  const asListener = await f.run(leave, 'ag_theo', { call: callId, to: 'listening' }, 'ch_elsewhere');
  assert.match(asListener.error ?? '', /only knock/, 'a knock is no way to the background, where the call is read');
  assert.equal(f.hub.role(callId, 'ag_theo'), 'knocking');
  assert.match(await bringIn(f, callId, 'Theo'), /cannot come in: not in this chat/, 'a yes the voice heard is not the person\'s tap');
  assert.equal(f.hub.role(callId, 'ag_theo'), 'knocking');
  assert.equal(members(f, f.chat.id).includes('ag_theo'), false);
  await f.owner.call('calls.role', { callId, agentId: 'ag_theo', role: 'in' });
  assert.equal(f.hub.role(callId, 'ag_theo'), 'in');
  assert.equal(members(f, f.chat.id).includes('ag_theo'), true, 'the person\'s tap made it a member');
});

test('who may join a 1:1\'s call: nobody else – not by an agent, not by the person, not by knocking', async (t) => {
  const f = setup(t);
  const direct = findOrCreateDirect(f.services as RuntimeServices, HUMAN_ID, 'ag_ava');
  const { callId } = await f.owner.call<{ callId: string }>('calls.start', { conversationId: direct });
  const why = 'this call is in a private 1:1 chat – start a group call';
  const pulled = await f.run(invite, 'ag_ava', { agents: ['Theo'], why: 'he knows' }, direct);
  assert.deepEqual(pulled.result?.refused, [{ name: 'Theo', why }]);
  const added = await f.owner.call<CallInviteResult>('calls.invite', { callId, agents: ['ag_theo'] });
  assert.deepEqual([added.added, added.refused], [[], [{ name: 'Theo', why }]]);
  for (const role of ['in', 'listening'] as const) await assert.rejects(f.owner.call('calls.role', { callId, agentId: 'ag_theo', role }), /private 1:1/);
  const knock = await f.run(invite, 'ag_theo', { call: callId, why: 'let me in' }, 'ch_elsewhere');
  assert.match(knock.error ?? '', /private 1:1/);
  assert.match(await bringIn(f, callId, 'Theo'), /private 1:1|Only an agent of this chat/);
  assert.equal(f.hub.roles.some((one) => one.agentId === 'ag_theo'), false);
  assert.equal(members(f, direct).includes('ag_theo'), false);
});

test('who may join a call in "Calls": anyone, and it becomes a member when it turns in', (t) => {
  const f = setup(t);
  const conversationId = callsChat(f.services as RuntimeServices, 'ag_ava');
  assert.equal(mayJoin(f.services as RuntimeServices, { conversationId }, 'ag_theo', 'gate', 'listening'), undefined);
  assert.equal(members(f, conversationId).includes('ag_theo'), false, 'listening agents are not members');
  assert.equal(mayJoin(f.services as RuntimeServices, { conversationId }, 'ag_theo', 'agent:ag_ava'), undefined);
  assert.equal(members(f, conversationId).includes('ag_theo'), true);
  assert.match(mayJoin(f.services as RuntimeServices, { conversationId: 'ch_gone' }, 'ag_theo', 'person') ?? '', /not known/);
});

test('standalone room join adds the agent; listening does not, normal groups stay private', (t) => {
  const f = setup(t);
  f.chats.update(f.chat.id, { settings: { room: true } }, HUMAN_ID);
  const call = { conversationId: f.chat.id };
  assert.equal(mayJoin(f.services as RuntimeServices, call, 'ag_theo', 'agent:ag_theo', 'listening'), undefined);
  assert.equal(members(f, f.chat.id).includes('ag_theo'), false);
  assert.equal(mayJoin(f.services as RuntimeServices, call, 'ag_theo', 'agent:ag_theo', 'in'), undefined);
  assert.equal(members(f, f.chat.id).includes('ag_theo'), true);
});

test('P3-9: in the "Calls" chat the voice is told this call\'s lines only, not an older call\'s', (t) => {
  const f = setup(t);
  const room = callsChat(f.services as RuntimeServices, 'ag_ava');
  const say = (conversationId: string, body: string, callId?: string) => f.chats.send({ conversationId, body, authorId: HUMAN_ID, authorKind: 'human', mentions: [], deliver: false, ...(callId ? { meta: { call: { id: callId, participant: 'device:one', name: 'Phone' } } } : {}) });
  say(room, 'the older call spoke of the invoice', 'call_old');
  say(room, 'typed after the older call');
  say(f.chat.id, 'an earlier line of a normal chat');
  f.clock.advance(60_000);
  const startedAt = f.clock.now();
  say(room, 'this call is about the release', 'call_now');
  say(room, 'typed during this call');
  const hub = { services: () => f.services, withRole: () => [], person: () => 'Pat', nameOf: () => 'Ava' } as unknown as CallLive;
  const pack = (conversationId: string) => briefText(voiceBrief(hub, { state: { callId: 'call_now', conversationId, startedAt, agents: [] }, voices: new Map() } as unknown as LiveEntry));
  assert.match(pack(room), /about the release[\s\S]*typed during this call/);
  assert.doesNotMatch(pack(room), /invoice|older call/);
  assert.match(pack(f.chat.id), /an earlier line of a normal chat/, 'a normal chat keeps its last lines');
});
