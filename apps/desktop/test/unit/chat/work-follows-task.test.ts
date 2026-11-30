// A reminder on a task wakes on that task – its turn runs in the task's room (rebuild tasks P2, 30.11.2026: a task lives in no
// chat; B-080's "in its task's chat while its owner is a member there" and moveTaskChat went with the chats), one without a
// task where it was set (schedules/fire.ts); and a colleague's line handed over from another PC is folded into the running
// turn like a local one – 'important' stays for people's lines (chat/delivery-route.ts deliverHandedOver).
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { deliverHandedOver } from '../../../src/runtime/chat/delivery-route.ts';
import { fireSchedule } from '../../../src/runtime/schedules/fire.ts';
import { agent, harness } from './harness.ts';

const H = 3_600_000;
/** A note once reads "I am awake again – … : <its words>" (schedules/fire.ts reminderNote): its words. */
const words = (note: unknown): string => String(note).split(': ').at(-1)!;

test('a reminder on a task wakes on the task, in no chat – a manager\'s on a report\'s task too; one without a task wakes where it was set; a gone task\'s where it was set', () => {
  const h = harness();
  h.org.add(agent('ag_konrad', 'Konrad'));
  h.org.add(agent('ag_lena', 'Lena', { mode: 'manager' }));
  const team = h.chats.create({ title: 'Kernteam', agentIds: ['ag_konrad', 'ag_lena'], createdBy: 'human' });
  const task = h.tasks.create({ conversationId: team.id, title: 'Send the proposals', assigneeKind: 'agent', assigneeId: 'ag_konrad', createdBy: 'ag_lena' });
  const at = h.clock.now() + H;
  const own = h.scheduler.create({ ownerId: 'ag_konrad', conversationId: team.id, taskId: task.id, kind: 'reminder', title: 'Look again', spec: { at }, payload: { note: 'Look again' } });
  const check = h.scheduler.create({ ownerId: 'ag_lena', conversationId: team.id, taskId: task.id, kind: 'reminder', title: 'Ask Konrad', spec: { at }, payload: { note: 'Ask Konrad' } });
  const free = h.scheduler.create({ ownerId: 'ag_konrad', conversationId: team.id, kind: 'reminder', title: 'Without a task', spec: { at }, payload: { note: 'Without a task' } });
  for (const schedule of [own, check, free]) fireSchedule(h.scheduler.get(schedule.id)!, h.clock.now(), h.services);
  const wakes = h.wakeRows().filter((row) => row.reason === 'schedule').map((row) => [row.agent_id, words(row.note), row.task_id, row.conversation_id]);
  assert.deepEqual(wakes, [
    ['ag_konrad', 'Look again', task.id, null],
    ['ag_konrad', 'Without a task', null, team.id],
    ['ag_lena', 'Ask Konrad', task.id, null],
  ]);
  const gone = h.tasks.create({ title: 'Old', assigneeKind: 'agent', assigneeId: 'ag_konrad', createdBy: 'ag_konrad' });
  const late = h.scheduler.create({ ownerId: 'ag_konrad', conversationId: team.id, taskId: gone.id, kind: 'reminder', title: 'Late', spec: { at }, payload: { note: 'Late' } });
  h.db.run('DELETE FROM tasks WHERE id = ?', [gone.id]);
  fireSchedule(h.scheduler.get(late.id)!, h.clock.now(), h.services);
  assert.equal(h.wakeRows().find((row) => words(row.note) === 'Late')!.conversation_id, team.id);
});
test('deliverHandedOver: a colleague\'s un-quiet line handed over from another PC is folded (steer); only a person\'s important line is urgent', () => {
  const h = harness();
  h.org.add(agent('ag_jonas', 'Jonas'));
  h.org.add(agent('ag_nora', 'Nora'));
  const pair = h.chats.create({ agentIds: ['ag_jonas', 'ag_nora'], humans: false, createdBy: 'ag_nora' });
  const calls: string[] = [];
  const s = {
    chats: h.chats, log: h.services.log,
    dispatcher: { urgent: async (agentId: string) => { calls.push(`urgent:${agentId}`); }, steer: async (agentId: string) => { calls.push(`steer:${agentId}`); return true; } },
  } as unknown as Pick<RuntimeServices, 'chats' | 'dispatcher' | 'log'>;
  const seen = () => h.chats.markRead(pair.id, 'ag_jonas', h.chats.messages(pair.id, { limit: 100 }).at(-1)!.seq);
  h.chats.send({ conversationId: pair.id, body: 'noted', authorId: 'ag_nora', silent: true });
  deliverHandedOver(s, 'ag_jonas', pair.id);
  assert.deepEqual(calls, [], 'a quiet line: the wake alone');
  h.chats.send({ conversationId: pair.id, body: 'Stop, YouTube refuses automated access.', authorId: 'ag_nora' });
  deliverHandedOver(s, 'ag_jonas', pair.id);
  assert.deepEqual(calls, ['steer:ag_jonas'], 'before B-080 only a person\'s line was folded');
  seen();
  h.chats.send({ conversationId: pair.id, body: 'Now!', authorId: 'ag_nora', priority: 'important' });
  deliverHandedOver(s, 'ag_jonas', pair.id);
  assert.deepEqual(calls, ['steer:ag_jonas', 'steer:ag_jonas'], 'a colleague\'s important line is folded, not urgent');
  seen();
  h.chats.send({ conversationId: pair.id, body: 'my own line', authorId: 'ag_jonas' });
  deliverHandedOver(s, 'ag_jonas', pair.id);
  assert.equal(calls.length, 2, 'the agent\'s own line: nothing');
});
