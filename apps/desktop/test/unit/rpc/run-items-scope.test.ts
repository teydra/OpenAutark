// runs.items for phones (C5; Einfach-Runde 2, owner 30.11.2026: "the rules simply apply to everyone"): every paired phone
// reads the items of every run, like the owner – in a chat, a hidden team room, an archived or removed chat, or without a
// chat (B-054 P10) – and holds the run stream runs:<agentId>; an unknown run is not found. A person of the organisation
// reads run details only through their own variant (people/rpc-work.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { newId } from '../../../src/shared/ids.ts';
import type { RunItem } from '../../../src/shared/model/runs.ts';
import { allowedScope } from '../../../src/runtime/rpc/table.ts';
import { mayReceive, maySubscribe } from '../../../src/runtime/rpc/scopes.ts';
import { OWNER, PHONE, TestClient, rpcFixture, s1Table } from './s1-helpers.ts';

function setup() {
  const f = rpcFixture();
  f.org.add(agent('ag_ava', 'Ava'));
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  /** A finished run with one tool call and its result (conversationId undefined = no chat). */
  const run = (conversationId: string | undefined, taskId?: string) => {
    const started = f.services.runs.start({ id: newId('run'), agentId: 'ag_ava', conversationId, ...(taskId ? { taskId } : {}), trigger: conversationId ? 'message' : 'event' });
    f.services.runs.item(started.id, { kind: 'tool_call', name: 'files.read', data: { callId: 'c1', args: { path: 'brief.md' } } });
    f.services.runs.item(started.id, { kind: 'tool_result', data: { callId: 'c1', ok: true, preview: 'Brief' } });
    f.services.runs.finish(started.id, { status: 'done' });
    return started.id;
  };
  return { ...f, chat, run, owner: new TestClient(f.server, OWNER), phone: new TestClient(f.server, PHONE) };
}

test('runs.items is open to every phone over plain LAN http too, never to a person of the organisation', () => {
  const rule = s1Table().get('runs.items')!.rule;
  assert.equal(rule.secure, undefined);
  assert.ok(allowedScope(rule, PHONE));
  assert.ok(!allowedScope(rule, { kind: 'person', personId: 'per_x', deviceId: 'd', tokenId: 't' }));
});

test('a phone reads the items of every run the owner reads; an unknown run is not found', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const inChat = f.run(f.chat.id);
  const items = await f.phone.call<RunItem[]>('runs.items', { runId: inChat });
  assert.deepEqual(items.map((entry) => entry.kind), ['tool_call', 'tool_result']);
  assert.equal(items[0].name, 'files.read');
  assert.deepEqual(await f.owner.call<RunItem[]>('runs.items', { runId: inChat }), items, 'the same items the owner sees');
  const room = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'ag_ava' });
  f.chats.update(room.id, { settings: { hiddenFromList: true } }, 'ag_ava');
  const gone = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  const goneRun = f.run(gone.id);
  f.chats.remove(gone.id);
  for (const runId of [f.run(room.id), goneRun, f.run(undefined), f.run(undefined, 'task_gone')]) {
    assert.equal((await f.phone.call<RunItem[]>('runs.items', { runId })).length, 2, runId);
  }
  assert.equal((await f.phone.request('runs.items', { runId: 'run_missing' })).error?.code, 'not_found');
  assert.equal((await f.phone.request('runs.items', {})).error?.code, 'bad_request');
});

test("every phone holds the run stream; the agent's activity on 'org' carries the live run too", () => {
  assert.ok(maySubscribe(PHONE, 'runs:ag_ava') && mayReceive(PHONE, 'runs:ag_ava', 'run.item'));
  assert.ok(maySubscribe(PHONE, 'org') && mayReceive(PHONE, 'org', 'agent.activity', { active: [] }));
});
