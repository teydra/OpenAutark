// Task status lines in the task's own thread (tasks/lifecycle.ts changed, tasks/thread.ts, chat/delivery-route.ts, KI-Runde
// 17.11.2026, Quests 20.11.2026): a wait whose reason changed replaces the task's last wait line instead of adding one; a task stays waiting when the one it waits on
// writes, a person or a colleague – its owner is woken with it and moves it. The colleague's hand-back by status ends the wait.
// Owns: these assertions only. Never: engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';

const waitOn = (who: string, why: string) => ({ status: 'waiting' as const, waitingOn: { on: 'who' as const, who, why } });

function setup() {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  h.org.add(agent('ag_bob', 'Bob'));
  const direct = findOrCreateDirect(h.services, 'human', 'ag_ava', { createdBy: 'human' });
  const task = h.tasks.create({ conversationId: direct, title: 'Social media start', assigneeId: 'ag_ava', createdBy: 'human' });
  const lines = () => (h.chats.get(task.id) ? h.chats.messages(task.id, { limit: 100 }) : []).filter((message) => message.kind === 'status' && message.meta.status?.details?.taskId === task.id).map((message) => message.body);
  return { h, direct, task, lines };
}

test('a line of the person a task waits on wakes its owner with the task and leaves it waiting', () => {
  const { h, direct, task, lines } = setup();
  h.tasks.update(task.id, waitOn('human', 'Which account?'), 'ag_ava');
  h.chats.send({ conversationId: direct, authorId: 'human', authorKind: 'human', body: 'The company one' });
  assert.equal(h.tasks.get(task.id)!.status, 'waiting', 'the owner moves it, not the person\'s line');
  assert.ok(h.wakeRows().some((row) => row.agent_id === 'ag_ava' && row.task_id === task.id), 'the owner is woken with the task');
  assert.equal(lines().length, 1, 'no "Open again" line');
});

test('two agents waiting on each other: once the loop guard pauses their back-and-forth, a line wakes nobody with a task', () => {
  const { h } = setup();
  const room = findOrCreateDirect(h.services, 'ag_ava', 'ag_bob', { createdBy: 'ag_ava' });
  const mine = h.tasks.create({ conversationId: room, title: 'Publish', assigneeId: 'ag_ava', createdBy: 'ag_ava' });
  const theirs = h.tasks.create({ conversationId: room, title: 'Draft', assigneeId: 'ag_bob', createdBy: 'ag_bob' });
  h.tasks.update(mine.id, waitOn('ag_bob', 'Bob: the draft'), 'ag_ava');
  h.tasks.update(theirs.id, waitOn('ag_ava', 'Ava: one question'), 'ag_bob');
  const woke: boolean[] = [];
  for (let i = 0; i < 12; i++) {
    h.db.run('DELETE FROM wakes');
    const [from, waiter, task] = i % 2 ? ['ag_ava', 'ag_bob', theirs] : ['ag_bob', 'ag_ava', mine];
    h.chats.send({ conversationId: room, authorId: from, authorKind: 'agent', body: `Still on it (${i}).` });
    woke.push(h.wakeRows().some((row) => row.agent_id === waiter && row.task_id === task.id));
  }
  assert.equal(woke[0], true, 'the first line wakes the one waiting on its writer, with the task');
  assert.deepEqual(woke.slice(-3), [false, false, false], 'after the pause no line wakes anyone with a task');
  assert.equal(h.tasks.get(mine.id)!.status, 'waiting');
  assert.equal(h.tasks.get(theirs.id)!.status, 'waiting');
});

test('the agent a wait names is woken at once with the task (feedback FCMWNRKJ, 20.11.); the person, the owner and a repeat are not', () => {
  const { h, task } = setup();
  const bobWakes = () => h.wakeRows().filter((row) => row.agent_id === 'ag_bob' && /waits on me/.test(String(row.note)));
  h.tasks.update(task.id, waitOn('ag_bob', 'Bob signs the build'), 'ag_ava');
  assert.equal(bobWakes().length, 1, 'Bob hears that Ava waits on him');
  assert.match(String(bobWakes()[0]!.note), /Ava waits on me for "Social media start" \(task_\w+\): Bob signs the build/);
  assert.equal(bobWakes()[0]!.task_id ?? null, null, "never inside Ava's task – Bob is in neither its chat nor its parent");
  h.tasks.update(task.id, { title: 'Social media start (renamed)' }, 'ag_ava');
  assert.equal(bobWakes().length, 1, 'an unrelated change does not wake him again');
  h.tasks.update(task.id, waitOn('human', 'Which account?'), 'ag_ava');
  assert.ok(!h.wakeRows().some((row) => row.agent_id === 'human'), 'a wait on the person wakes no agent');
});

test('the colleague a wait names hands it back to the owner: the wait ends and the owner is woken (task_1rv87q8g, Demo Workshop 24.11.2026)', () => {
  const { h, task, lines } = setup();
  const avaWakes = () => h.wakeRows().filter((row) => row.agent_id === 'ag_ava' && row.task_id === task.id);
  h.tasks.update(task.id, waitOn('ag_bob', 'Bob: fixes for review round 1'), 'ag_ava');
  h.db.run('DELETE FROM wakes'); // Ava's wake for the new task ran
  const before = avaWakes().length;
  h.tasks.update(task.id, waitOn('ag_ava', 'Ava: round 2 review / explicit OK'), 'ag_bob'); // what the Developer did
  const fresh = h.tasks.get(task.id)!;
  assert.equal(fresh.status, 'open', 'a wait on the owner itself is no wait');
  assert.equal(fresh.waitingOn, undefined);
  assert.equal(avaWakes().length, before + 1, 'the owner is woken with the task');
  assert.match(String(avaWakes().at(-1)!.note), /Bob ended my wait on them/);
  assert.equal(lines().at(-1), 'Open again: Social media start');
});
