// The agents' call tools and the person's call RPCs (Calls rebuilt, DESIGN 07.12.2026 §2.4, §2.6, §3.2; src/runtime/tools/
// builtin/call-invite.ts, call-leave.ts, rpc/handlers/calls-ring.ts) with a hub in memory:
//   (c) an agent in a running call pulls another agent in (by agent:<me>, with why); one already in is refused; an agent
//       not in the call that calls call.invite knocks instead;
//   call.leave steps back to the background or out, with a note; the person's calls.role lets a knocking agent in and
//   sends one to the background; calls.invite adds agents; calls.recent lists calls with who was in and the verdict.
// Owns: these assertions only. Never: P2's hub or a real voice.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../../src/shared/ids.ts';
import type { CallInviteResult, CallLiveState, RecentCall } from '../../../../src/shared/model/call-live.ts';
import type { RuntimeServices } from '../../../../src/runtime/contracts.ts';
import { writeCallRow } from '../../../../src/runtime/calls/call-row.ts';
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
  const parts = createCalls(f.services as RuntimeServices, { voice: fakeVoice(() => '').opener });
  t.after(() => stopCalls(f.services));
  const chat = f.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID, lead: 'ag_ava' });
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
  const knock = await f.run(invite, 'ag_theo', { callId, agents: ['Ben'], why: 'I wrote that chapter' }, 'ch_elsewhere');
  assert.deepEqual([knock.result?.knocked, knock.result?.added], [['Theo'], []], 'outside the call: I knock, I bring nobody');
  assert.equal(f.hub.role(callId, 'ag_theo'), 'knocking');
  const none = await f.run(invite, 'ag_theo', { why: 'x' }, 'ch_elsewhere');
  assert.match(none.error ?? '', /No call runs that I am part of/);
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

test('the person\'s calls.role and calls.invite: let a knocking agent in, send one to the background, add agents', async (t) => {
  const f = setup(t);
  const { callId } = await f.owner.call<{ callId: string }>('calls.start', { conversationId: f.chat.id });
  await f.run(invite, 'ag_theo', { callId, why: 'I wrote that chapter' }, 'ch_elsewhere');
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

test('calls.recent: the newest calls of every chat with who was in and the end verdict', async (t) => {
  const f = setup(t);
  const { callId } = await f.owner.call<{ callId: string }>('calls.start', { conversationId: f.chat.id });
  const row = f.chats.messages(f.chat.id, { limit: 20 }).find((message) => (message.meta as { call?: { id?: string } }).call?.id === callId)!;
  await f.owner.call('calls.end', { callId });
  // after the end: the real hub writes its own summary when the call ends, so the test's summary is written over it
  writeCallRow(f.services as RuntimeServices, row.id, (record) => ({ ...record, summary: { in: ['Ava', 'Ben'], listened: [], stops: [], verdicts: { Ava: 'moves the build to the server' } } }));
  const { calls: recent } = await f.owner.call<{ calls: RecentCall[] }>('calls.recent', { limit: 5 });
  assert.equal(recent.length, 1);
  assert.deepEqual([recent[0].callId, recent[0].conversationId, recent[0].agents, recent[0].outcome, recent[0].state], [callId, f.chat.id, ['Ava', 'Ben'], 'Ava: moves the build to the server', 'ended']);
});
