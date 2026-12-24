// End-to-end (T02): retries follow the task's owner and the human's Cancel stops the work, over
// the real headless runtime (built app/runtime-cli.mjs) with the deterministic fake engine and
// real WebSocket RPC. An agent's task that a turn leaves open with nothing set to wake it brings its
// owner a reminder, a turn with trigger 'retry' (tasks/ownership.ts); the fake engine's echo changes
// nothing, so the reminders go on until Autark's brake pauses the task.
// Covers: after a reassignment the reminders follow the new owner, the previous owner starts no more
// turns on the task and the task's room notes the change (a handoff line); after the human cancels a
// task that is being worked on, nobody starts another turn on it.
// Tasks rebuild P2: a give moves no work into a 1:1 any more – a task never enters a chat.
// Run: npm run build && node --test test/e2e/runtime-task-owner.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { startRuntime } from './lib/runtime-client.mjs';

const QUIET_MS = 4000; // many reminders' time: a fake turn and the next reminder take well under a second

test('retries follow the owner; the human cancel stops the work', { timeout: 240_000 }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const { client } = runtime;
  await client.call('events.subscribe', { topics: ['chats', 'tasks', 'org', 'system'] });
  const agents = await client.call('agents.list');
  const manager = agents.find((agent) => agent.template === 'manager') ?? agents[0];
  assert.ok(manager, 'the first run seeds a manager');
  const rhea = await client.call('agents.create', { name: 'Rhea', managerId: manager.id });
  await client.call('events.subscribe', { topics: [`runs:${manager.id}`, `runs:${rhea.id}`] });

  /** Turns of an agent on the task that started after `since`. */
  const turnsOn = (taskId, agentId, since) => new Set(client.events
    .filter((frame) => frame.event === 'run.upserted' && frame.data.agentId === agentId && frame.data.taskId === taskId && (frame.data.startedAt ?? 0) > since)
    .map((frame) => frame.data.id)).size;

  const chat = await client.call('chats.create', { title: 'Hosting', agentIds: [manager.id] });
  await client.call('events.subscribe', { topics: [`chat:${chat.id}`] });
  // The task's room quotes this line, and an agent reads a quoted line's first 300 characters as news (context/render.ts):
  // the words come first, so the directive runs once, in the chat turn, and no turn on the task adds it again.
  const words = 'We may move the website to another host next year, and before anyone decides I want to see the choices side by side: '
    + 'what each one costs a month and a year, how much traffic and storage it includes, where its servers stand, how a move '
    + 'would work and how we could leave again. Nothing is urgent about it, so keep it as a task for later and do not start '
    + 'a move or sign up anywhere.';
  assert.ok(words.length > 300);
  await client.call('messages.send', { conversationId: chat.id, body: `${words} [[tool:tasks.save {"title":"Compare hosting offers"}]]` });
  const task = await client.waitFor('task.upserted', (item) => item.title === 'Compare hosting offers', 90_000);
  assert.equal(task.assigneeId, manager.id);
  const onTask = (agent, trigger) => (run) => run.agentId === agent.id && run.taskId === task.id && (!trigger || run.trigger === trigger);
  await client.waitFor('run.upserted', onTask(manager, 'retry'), 90_000); // its owner is being reminded of it

  await t.test('after a reassignment the reminders follow the new owner and the previous owner starts no more turns on the task', async () => {
    const before = Date.now() - 1;
    const reassigned = await client.call('tasks.give', { id: task.id, to: rhea.id });
    assert.equal(reassigned.assigneeId, rhea.id);
    assert.equal(reassigned.assignedBy, 'human', 'it records who gave it');
    // tasks rebuild P2: a task never enters a chat – no 1:1 is made for the work and nobody is seated in Hosting.
    assert.equal(reassigned.conversationId, undefined, 'the task lives in no chat');
    assert.equal(reassigned.origin?.source, `chat:${chat.id}`, 'Hosting stays its origin');
    assert.ok(!(await client.call('chats.get', { id: chat.id })).members.some((member) => member.memberId === rhea.id && !member.leftAt), 'Rhea is not seated in Hosting');
    const line = (await client.call('messages.list', { conversationId: task.id, limit: 100 })) // a task's lines are in its own room (P1, P4)
      .find((message) => message.meta?.status?.type === 'handoff' && message.meta.status.details?.taskId === task.id);
    assert.equal(line?.meta.status.details.to, rhea.id, 'its thread notes the new owner');
    const first = await client.waitFor('run.upserted', onTask(rhea), 90_000);
    assert.ok(first.startedAt, 'a run says when it started');
    await client.waitFor('run.upserted', (run) => onTask(rhea, 'retry')(run) && run.id !== first.id, 90_000);
    await sleep(QUIET_MS);
    assert.equal(turnsOn(task.id, manager.id, first.startedAt), 0, 'no duplicate work by the previous owner');
    assert.ok(turnsOn(task.id, rhea.id, before) >= 2, 'the new owner works on it and is reminded of it');
  });

  await t.test('after the human cancels the task nobody starts another turn on it', async () => {
    // The brake has paused the task by now. The person resumes it and cancels at once, so there is work to stop.
    const resumed = Date.now();
    await client.call('tasks.update', { id: task.id, patch: { status: 'open' } });
    await client.waitFor('run.upserted', (run) => onTask(rhea, 'task')(run) && run.startedAt >= resumed, 90_000);
    await client.call('tasks.finish', { id: task.id, status: 'dropped' });
    const at = Date.now();
    await sleep(QUIET_MS);
    assert.equal(turnsOn(task.id, rhea.id, at), 0);
    assert.equal(turnsOn(task.id, manager.id, at), 0);
    assert.equal((await client.call('tasks.get', { id: task.id })).status, 'dropped');
  });
});
