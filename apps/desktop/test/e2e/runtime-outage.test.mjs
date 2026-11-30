// End-to-end (T04): an outage neither stalls nor blocks a task, and its end resumes the task at
// once – over the real headless runtime (built app/runtime-cli.mjs) with the deterministic fake
// engine and real WebSocket RPC.
// Covers (Einfach-Runde 2 point 3, one gate, one wait – agents/dispatch-gate.ts): with the only (demo) account disabled,
// no task turn starts at all – the dispatcher claims nothing while no account can run a turn; the task stays open and its
// chat hears nothing of it (owner 30.11.2026: the runtime handles a used-up subscription, not the chats); enabling the
// account again (account.upserted / models.updated) hands the held agent back, and its next turn runs on the fake engine.
// Run: npm run build && node --test test/e2e/runtime-outage.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { startRuntime } from './lib/runtime-client.mjs';

test('an outage pauses a task without blocking it; the end of the outage resumes it', { timeout: 240_000 }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const { client } = runtime;
  await client.call('events.subscribe', { topics: ['chats', 'tasks', 'org', 'system'] });
  const agents = await client.call('agents.list');
  const manager = agents.find((agent) => agent.template === 'manager') ?? agents[0];
  assert.ok(manager, 'the first run seeds a manager');
  const [demo] = await client.call('accounts.list');
  assert.ok(demo, 'demo mode seeds one fake-engine account');

  await client.call('accounts.update', { id: demo.id, enabled: false });
  const chat = await client.call('chats.create', { title: 'Outage', agentIds: [manager.id] });
  await client.call('events.subscribe', { topics: [`chat:${chat.id}`, `runs:${manager.id}`] });
  const task = await client.call('tasks.create', { conversationId: chat.id, title: 'Summarize the launch notes', to: manager.id });

  await sleep(5_000);
  assert.equal((await client.call('tasks.get', { id: task.id })).status, 'open', 'not paused or ended by the outage');
  const turns = client.events.filter((frame) => frame.event === 'run.upserted' && frame.data.taskId === task.id);
  assert.deepEqual(turns, [], 'no turn while no account can run one – not even a failing one');
  const lines = client.events.filter((frame) => frame.event === 'message.created' && frame.data.conversationId === chat.id && (frame.data.state === 'failed' || frame.data.meta?.status?.details?.outage));
  assert.deepEqual(lines, [], 'no failed bubble, no Paused line');

  const enabledAt = Date.now();
  await client.call('accounts.update', { id: demo.id, enabled: true });
  const resumed = await client.waitFor('run.upserted', (run) => run.taskId === task.id && run.status === 'done' && (run.startedAt ?? 0) >= enabledAt, 50_000);
  assert.ok(Date.now() - enabledAt < 50_000, 'handed back by the event, not by a timer');
  assert.equal(resumed.agentId, manager.id);
  assert.equal((await client.call('tasks.get', { id: task.id })).status, 'open');
  // The fake engine only echoes, so the task would keep continuing (paced); stop it here.
  await client.call('tasks.finish', { id: task.id, status: 'dropped' });
});
