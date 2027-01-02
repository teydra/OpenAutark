// Where a person calls an agent (3.1.157): calls.start, calls.role and calls.invite tell one at work (calls/live/agent-call.ts).
// One that knocked asked itself, so letting it in asks nothing back.
// Owns: these assertions only. Never: what the agent's answer does (agent-call.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HandlerTable, type HandlerContext } from '../../../../src/runtime/rpc/table.ts';
import { register as ring } from '../../../../src/runtime/rpc/handlers/calls-ring.ts';
import { liveSetup } from '../live-fixture.ts';

type Setup = ReturnType<typeof liveSetup>;

function door(s: Setup) {
  const table = new HandlerTable();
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
