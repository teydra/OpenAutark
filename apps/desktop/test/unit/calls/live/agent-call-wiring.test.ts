// Where a person calls an agent (3.1.157): calls.start, calls.role and calls.invite tell one at work (calls/live/agent-call.ts).
// One that knocked asked itself, so letting it in asks nothing back.
// Owns: these assertions only. Never: what the agent's answer does (agent-call.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HandlerTable, type HandlerContext } from '../../../../src/runtime/rpc/table.ts';
import { register as start } from '../../../../src/runtime/rpc/handlers/calls.ts';
import { register as ring } from '../../../../src/runtime/rpc/handlers/calls-ring.ts';
import { createLive, setLive } from '../../../../src/runtime/calls/live/live-wiring.ts';
import { createCalls, stopCalls } from '../../../../src/runtime/calls/wiring.ts';
import type { ChatOpener } from '../../../../src/runtime/decision/engine-runner.ts';
import { liveSetup } from '../live-fixture.ts';

type Setup = ReturnType<typeof liveSetup>;

function door(s: Setup) {
  const table = new HandlerTable();
  start(table);
  ring(table);
  const ctx = { services: s.services, scope: { kind: 'owner', person: true }, signal: new AbortController().signal } as unknown as HandlerContext;
  return async (method: string, params: object) => { const got = await table.get(method)!.handler(params as never, ctx); await s.flush(); return got; };
}
const calls = (s: Setup) => s.executor.steered.filter((one) => one.text.startsWith('Call from ')).map((one) => one.agentId);

async function atWork() {
  const s = liveSetup();
  await s.turn(s.work);
  s.startCall('call_1', 'ag_ben');
  s.hub.setRole('call_1', 'ag_ava', 'out', 'person');
  return { s, ask: door(s) };
}

test('calls.role "in" calls an agent at work once; a second press asks nothing again', async () => {
  const { s, ask } = await atWork();
  await ask('calls.role', { callId: 'call_1', agentId: 'ag_ava', role: 'in' });
  assert.deepEqual(calls(s), ['ag_ava']);
  await ask('calls.role', { callId: 'call_1', agentId: 'ag_ava', role: 'in' });
  assert.deepEqual(calls(s), ['ag_ava']);
});

test('calls.role "listening" or "out" calls nobody', async () => {
  const { s, ask } = await atWork();
  await ask('calls.role', { callId: 'call_1', agentId: 'ag_ava', role: 'listening' });
  await ask('calls.role', { callId: 'call_1', agentId: 'ag_ava', role: 'out' });
  assert.deepEqual(calls(s), []);
});

test('one that knocked is let in without being asked back', async () => {
  const { s, ask } = await atWork();
  s.hub.setRole('call_1', 'ag_ava', 'knocking', 'agent:ag_ava', 'I built that');
  await ask('calls.role', { callId: 'call_1', agentId: 'ag_ava', role: 'in' });
  assert.deepEqual(calls(s), []);
});

test('calls.invite calls an agent at work, and not one that knocked', async () => {
  const { s, ask } = await atWork();
  await ask('calls.invite', { callId: 'call_1', agents: ['ag_ava'] });
  assert.deepEqual(calls(s), ['ag_ava']);
  s.hub.setRole('call_1', 'ag_ava', 'knocking', 'agent:ag_ava', 'I built that');
  await ask('calls.invite', { callId: 'call_1', agents: ['ag_ava'] });
  assert.deepEqual(calls(s), ['ag_ava']);
});

/** The same company with the real call log, so calls.start opens a real call. */
function realCalls(t: { after(fn: () => void): void }) {
  const s = liveSetup();
  const parts = createCalls(s.services);
  t.after(() => stopCalls(s.services));
  const silent = (() => ({ open: () => {}, say: async () => ({ text: '' }), close: () => {} })) as unknown as ChatOpener;
  const live = createLive(s.services, parts.log, s.timers, silent);
  setLive(s.services, live);
  const ins = (callId: string) => live.hub.state(callId)!.agents.filter((one) => one.role === 'in').map((one) => one.agentId).sort();
  return { s, ins, ask: door(s) as (method: string, params: object) => Promise<{ callId: string }> };
}

test('calls.start calls the agent of the chat when it is at work, and a free one not', async (t) => {
  const { s, ins, ask } = realCalls(t);
  await s.turn(s.work);
  const [mine, other] = ['ag_ava', 'ag_ben'].map((one) => s.chats.create({ agentIds: [one], createdBy: 'human' }).id);
  const { callId } = await ask('calls.start', { conversationId: mine });
  assert.deepEqual(ins(callId), ['ag_ava'], 'it is in from the first moment');
  assert.deepEqual(calls(s), ['ag_ava']);
  await ask('calls.start', { conversationId: other });
  assert.deepEqual(calls(s), ['ag_ava'], 'Ben runs no turn: he picks up at once');
});

test('a person who opens a room where two agents go on alone: both are in, the one at work reads who came', async (t) => {
  const { s, ins, ask } = realCalls(t);
  const room = s.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: 'human', title: 'Design room', settings: { room: true } }).id;
  s.chats.send({ conversationId: room, body: '@Ava which header?', authorId: 'ag_ben', authorKind: 'agent', mentions: ['ag_ava'] });
  await s.flush();
  const { callId } = await ask('calls.start', { conversationId: room });
  assert.deepEqual(ins(callId), ['ag_ava', 'ag_ben']);
  assert.deepEqual(calls(s), ['ag_ava'], 'Ava was woken by Ben\'s line and is at it');
});
