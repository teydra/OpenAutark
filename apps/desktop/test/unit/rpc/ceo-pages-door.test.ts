// Two CEOs of one company, at the door of one PC: a page of <data>/pages stands in a CEO's window, so what it reads and hears
// of the other's own chat with an agent is what that window gets – its lines by its id for the first CEO, nothing for a later one.
// Owns: that rule over the pages' calls and events (rpc/page-client.ts showsPerson, rpc/actor.ts, rpc/own-events.ts, rpc/server.ts),
// through the real server. Never: which calls a page has at all (page-calls.test.ts) or the window's own (ceo-*-door.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAGE_SCOPE, showsPerson } from '../../../src/runtime/rpc/page-client.ts';
import type { RpcResponse } from '../../../src/shared/api/protocol.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { AgentActivity, Run } from '../../../src/shared/model/runs.ts';
import { type At, FIRST, MARA, OTTO, pc } from './ceo-pc.ts';
import { OWNER, PHONE, settle, type TestClient } from './s1-helpers.ts';

let nextId = 20_000;
/** One call of a page over this window's connection. */
function ask<T>(window: TestClient, method: string, params?: unknown): Promise<{ result?: T; code?: string }> {
  const id = nextId++;
  return new Promise((resolve) => {
    const off = window.raw.onFrame((frame) => {
      const response = frame as RpcResponse;
      if (response.id !== id || 'event' in response) return;
      off();
      resolve({ result: response.result as T, code: response.error?.code });
    });
    window.raw.send({ id, method, ...(params === undefined ? {} : { params }), page: true });
  });
}
const got = async <T>(window: TestClient, method: string, params?: unknown): Promise<T> => {
  const { result, code } = await ask<T>(window, method, params);
  assert.equal(code, undefined, method);
  return result as T;
};
/** What the pages of this window heard of one event. */
const heard = <T>(window: TestClient, name: string): T[] => window.events(name).filter((frame) => frame.page === true).map((frame) => frame.data as T);
/** Otto works in both chats, and Mara in none. */
function work(at: At): AgentActivity[] {
  const run = (runId: string, agentId: string, conversationId?: string): AgentActivity =>
    ({ agentId, runId, note: `step of ${runId}`, startedAt: 5, ...(conversationId ? { conversationId, chats: [conversationId] } : {}) }) as AgentActivity;
  return [run('run_mine', OTTO, at.mine.id), run('run_theirs', OTTO, at.theirs.id), run('run_free', MARA)];
}
/** The chat and the step of the turn in the other CEO's chat, where `active` tells them. */
const tells = (at: At, active: AgentActivity[]) => [at.theirs.id, 'step of run_theirs'].filter((word) => JSON.stringify(active).includes(word));

for (const user of [1, 2] as const) {
  test(`CEO ${user}: a page finds and lists nothing of the other CEO's chat; by its id only the first CEO's page reads it`, async (t) => {
    const at = pc(t, user);
    const [ours, others] = user === 1 ? ['walrus', 'zebra'] : ['zebra', 'walrus'];
    const found = async (text: string) => new Set((await got<{ message: Message }[]>(at.window, 'chats.search', { text })).map((hit) => hit.message.conversationId));
    assert.deepEqual([await found(ours), await found(others)], [new Set([at.mine.id]), new Set()]);
    assert.equal((await ask(at.window, 'messages.list', { conversationId: at.mine.id })).code, undefined);
    assert.equal((await ask(at.window, 'messages.list', { conversationId: at.theirs.id })).code, user === 1 ? undefined : 'not_found');
    for (const [id, conversationId] of [['run_mine', at.mine.id], ['run_theirs', at.theirs.id]] as const) {
      at.services.runs.start({ id, agentId: OTTO, trigger: 'message', conversationId });
    }
    assert.deepEqual((await got<Run[]>(at.window, 'agents.runs', { id: OTTO })).map((run) => run.id), ['run_mine']);
    at.dispatcher.active = work(at);
    const active = await got<AgentActivity[]>(at.window, 'agents.activity');
    assert.deepEqual(active.map((run) => run.runId), ['run_mine', 'run_theirs', 'run_free'], 'that the agent works is no secret');
    assert.deepEqual(tells(at, active), []);
  });

  test(`CEO ${user}: a page hears of the other CEO's chat what its window hears`, async (t) => {
    const at = pc(t, user);
    await got(at.window, 'events.subscribe', { topics: ['org', 'chats', `runs:${OTTO}`, `chat:${at.mine.id}`, `chat:${at.theirs.id}`] });
    for (const [id, conversationId] of [['run_mine', at.mine.id], ['run_theirs', at.theirs.id]] as const) {
      at.chats.send({ conversationId, authorId: OTTO, authorKind: 'agent', body: 'done' });
      at.services.runs.start({ id, agentId: OTTO, trigger: 'message', conversationId });
    }
    at.dispatcher.active = work(at);
    at.bus.emit('agent.activity', { active: at.dispatcher.active });
    await settle();
    const lines = heard<Message>(at.window, 'message.created').map((line) => line.conversationId).sort();
    assert.deepEqual(lines, user === 1 ? [at.mine.id, at.theirs.id].sort() : [at.mine.id]);
    assert.deepEqual([...new Set(heard<Run>(at.window, 'run.upserted').map((run) => run.id))], ['run_mine']);
    const last = heard<{ active: AgentActivity[] }>(at.window, 'agent.activity').at(-1)!.active;
    assert.deepEqual(last.map((run) => run.runId), ['run_mine', 'run_theirs', 'run_free']);
    assert.deepEqual(tells(at, last), []);
  });
}

test('with one CEO a page reads and hears every chat, as before', async (t) => {
  const at = pc(t, 1, [FIRST]);
  for (const word of ['walrus', 'zebra']) assert.ok((await got<unknown[]>(at.window, 'chats.search', { text: word })).length, word);
  await got(at.window, 'events.subscribe', { topics: ['org'] });
  at.dispatcher.active = work(at);
  at.bus.emit('agent.activity', { active: at.dispatcher.active });
  await settle();
  assert.deepEqual(tells(at, heard<{ active: AgentActivity[] }>(at.window, 'agent.activity').at(-1)!.active), [at.theirs.id, 'step of run_theirs']);
});

test('the person reads in their window, on their phone and in a page; an agent\'s session and the launch token are nobody\'s eyes', () => {
  assert.deepEqual([OWNER, PHONE, PAGE_SCOPE].map(showsPerson), [true, true, true]);
  assert.deepEqual([{ kind: 'owner', agentId: OTTO } as const, { kind: 'owner' } as const].map(showsPerson), [false, false]);
});
