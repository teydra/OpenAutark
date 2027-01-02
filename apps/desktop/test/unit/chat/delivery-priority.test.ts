// Tests for priority in chat delivery (T10: src/runtime/chat/delivery.ts, loop-guard.ts
// ImportantBrake): a person's important message reaches every other agent of the chat at once (wake plus urgent, idle ones
// too), whoever is mentioned; an agent's push line only the agents it names with @ (CEO 14.12.2026); the brake:
// the 6th important message of one agent in one chat within 10 minutes counts as normal (no wake
// without mention, no urgent, notified as a reply) with exactly one status line, per author and
// chat, until the window has room again; the owner is never braked; a person of the organisation
// (F-52, 'per_…') is braked with the same limits over all their chats together; the loop guard still applies.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { ImportantBrake } from '../../../src/runtime/chat/loop-guard.ts';
import { agent, harness } from './harness.ts';

const T0 = Date.UTC(2026, 9, 17, 9, 0, 0);
const MIN = 60_000;

/** Tom (lead), Mara and Lin in a group with the person. */
function team(options: Parameters<typeof harness>[0] = {}) {
  const h = harness(options);
  for (const [id, name] of [['ag_tom', 'Tom'], ['ag_mara', 'Mara'], ['ag_lin', 'Lin']]) h.org.add(agent(id, name));
  const chat = h.chats.create({ agentIds: ['ag_tom', 'ag_mara', 'ag_lin'], createdBy: HUMAN_ID, lead: 'ag_tom' });
  const post = (authorId: string, body: string, extra: Record<string, unknown> = {}) => h.chats.send({ conversationId: chat.id, authorId, body, ...extra });
  const woken = () => h.wakeRows().map((row) => row.agent_id).sort();
  const clear = () => { h.db.run('DELETE FROM wakes'); h.urgent.length = 0; };
  const runs = (...items: Array<[string, string]>) => {
    for (const [agentId, conversationId] of items) h.running.push({ agentId, runId: `run_${agentId}`, conversationId, note: '', startedAt: T0 });
  };
  return { ...h, chat, post, woken, clear, runs };
}

/** The manager Mia and her report Tom in their 1:1 (the person follows it). */
function pair() {
  const h = harness();
  h.org.add(agent('ag_mia', 'Mia'));
  h.org.add(agent('ag_tom', 'Tom', { managerId: 'ag_mia' }));
  const chat = h.chats.create({ agentIds: ['ag_mia', 'ag_tom'], createdBy: HUMAN_ID, lead: 'ag_mia' });
  const post = (authorId: string, body: string, extra: Record<string, unknown> = {}) => h.chats.send({ conversationId: chat.id, authorId, body, ...extra });
  const statusLines = () => h.chats.messages(chat.id).filter((message) => message.kind === 'status').map((message) => message.body);
  return { ...h, chat, post, statusLines };
}

test("the person's important message wakes and steers every agent of the chat – idle ones too, never twice; a normal one steers nobody", () => {
  const t = team();
  const other = t.chats.create({ agentIds: ['ag_lin'], createdBy: HUMAN_ID });
  t.clear();
  t.runs(['ag_mara', t.chat.id], ['ag_lin', other.id]);
  t.post(HUMAN_ID, 'Stop, the client cancelled!', { priority: 'important' });
  assert.deepEqual(t.woken(), ['ag_lin', 'ag_mara', 'ag_tom']);
  assert.deepEqual(t.urgent.map((item) => item.agentId).sort(), ['ag_lin', 'ag_mara', 'ag_tom']);
  t.clear();
  t.post(HUMAN_ID, 'Just so you know: the meeting is at 3.');
  assert.equal(t.urgent.length, 0, 'a normal message steers nobody');
  t.post(HUMAN_ID, '@Mara stop the upload', { priority: 'important' });
  assert.deepEqual(t.urgent.map((item) => item.agentId).sort(), ['ag_lin', 'ag_mara', 'ag_tom'], 'a mention does not narrow an important line');
});

test('important brake: the 6th important message of one agent in a chat within 10 minutes counts as normal, with one status line', () => {
  const p = pair();
  for (let i = 0; i < 5; i++) { p.post('ag_mia', `@Tom now ${i}`, { priority: 'important' }); p.clock.advance(MIN); }
  assert.equal(p.urgent.length, 5);
  assert.deepEqual(p.notified.map((item) => item.kind), ['important', 'important', 'important', 'important', 'important']);
  p.db.run('DELETE FROM wakes');
  p.post('ag_mia', '@Tom now 5', { priority: 'important' });
  assert.equal(p.urgent.length, 5, 'no steering');
  assert.deepEqual(p.wakeRows().map((row) => row.agent_id), ['ag_tom'], 'treated as a normal line: the report, no steering');
  assert.equal(p.notified.at(-1)?.kind, 'reply', 'the person is notified as for a normal reply');
  assert.deepEqual(p.statusLines(), ['Important messages from Mia count as normal for now: more than 5 in 10 minutes']);
  p.post('ag_mia', '@Tom now 6', { priority: 'important' });
  assert.deepEqual(p.wakeRows().map((row) => row.agent_id), ['ag_tom'], 'a mention still wakes like a normal message');
  assert.equal(p.urgent.length, 5);
  assert.equal(p.statusLines().length, 1, 'the line is said once');

  p.post('ag_tom', '@Mia need the new key now.', { priority: 'important' });
  assert.deepEqual(p.urgent.at(-1), { agentId: 'ag_mia', conversationId: p.chat.id }, 'another author is not braked');
  const other = p.chats.create({ agentIds: ['ag_mia', 'ag_tom'], createdBy: HUMAN_ID, lead: 'ag_mia' });
  p.chats.send({ conversationId: other.id, authorId: 'ag_mia', body: '@Tom here: stop.', priority: 'important' });
  assert.deepEqual(p.urgent.at(-1), { agentId: 'ag_tom', conversationId: other.id }, 'nor the same author in another chat');

  p.clock.advance(10 * MIN); // the window has room again
  const before = p.urgent.length;
  p.post('ag_mia', '@Tom stop again', { priority: 'important' });
  assert.equal(p.urgent.length, before + 1, 'important again');
});

test('the owner is never braked; the loop guard still pauses important agent messages', () => {
  const p = pair();
  for (let i = 0; i < 8; i++) p.post(HUMAN_ID, `@Tom stop ${i}`, { priority: 'important' });
  assert.equal(p.urgent.filter((item) => item.agentId === 'ag_tom').length, 8);
  assert.deepEqual(p.statusLines(), []);

  const t = team({ maxPerMinute: 2 });
  t.clear();
  t.post('ag_mara', '@Lin a');
  t.post('ag_lin', '@Mara b');
  t.post('ag_mara', 'Everyone stop!', { priority: 'important' }); // third agent message in a minute: rate pause
  assert.deepEqual(t.urgent, []);
  assert.ok(t.chats.messages(t.chat.id).some((message) => message.kind === 'status' && message.body.includes('message rate limit')));
});
