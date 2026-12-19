// Unattended runs (16.12.2026): a run nobody started leaves no line and no dot when nothing happened, a decision rings
// once with its buttons, and a finished task's one line says 'Verified' only when a check passed and none failed.
// Owns: these assertions only. Never: real engines, phones or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { Notifications } from '../../../src/runtime/notify/service.ts';
import { threadNews } from '../../../src/runtime/tasks/thread.ts';
import type { NotificationInput, RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { setup } from '../agents/fixture.ts';
import { agent } from '../chat/harness.ts';
import { rpcFixture } from '../rpc/s1-helpers.ts';
import { runToday } from '../tools/today.ts';

test('a scheduled run that found nothing leaves one quiet line in the task, no chat line, no unread mark, no notice', async () => {
  const h = setup();
  const task = h.tasks.create({ title: 'Watch the build', notes: '', assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: HUMAN_ID });
  const run = async (text: string) => {
    const request = h.request({ reason: 'schedule', conversationId: undefined, taskId: task.id, notes: [{ text: 'Look again', at: 1, reason: 'schedule' }] });
    const plan = (await planTurn(h.services, request))!;
    finishTurn(h.services, plan, { ...h.routed(), lastSeq: 0 }, request, h.attempt({ text, stop: 'done' }));
  };
  await run('Checked, nothing new.');
  const room = h.chats.messages(task.id, { limit: 50 });
  assert.deepEqual(room.filter((message) => message.kind === 'text'), []);
  assert.equal(room.at(-1)?.body, 'Ran · nothing new');
  assert.equal(room.at(-1)?.silent, true);
  assert.deepEqual(threadNews(h.services, HUMAN_ID), []);
  assert.deepEqual(h.notified, []);
});

/** An ask or a finished task through the real tools. */
function tools() {
  const h = rpcFixture();
  h.org.add(agent('ag_ida', 'Ida', { role: 'QA' }));
  const ctx: ToolContext = { agent: h.org.get('ag_ida')!, runId: 'run_1', mode: 'general', services: h.services as RuntimeServices, signal: new AbortController().signal, status: () => {} };
  const call = async (name: string, args: Record<string, unknown>) => {
    const out = await runToday(taskTools, name, args as Record<string, unknown>, ctx);
    const text = String((out.content[0] as { text?: string }).text);
    assert.notEqual(out.isError, true, text);
    return text;
  };
  return { ...h, call };
}

test('a decision rings once, with its answers as buttons – even where replies push too', async (t) => {
  const h = tools();
  t.after(h.cleanup);
  await h.call('tasks.add', { title: 'Which build goes out today?', for: 'person', notes: 'I ship the build you pick and tell the testers.', ask: { type: 'choice', options: ['0.3.60', '0.3.61'] } });
  const shown: NotificationInput[] = [];
  const pushed: NotificationInput[] = [];
  const notify = new Notifications({
    bus: { emit: (_event: string, note: NotificationInput) => { shown.push(note); } } as never,
    host: { notify: async () => true },
    settings: { get: () => ({ notifications: { enabled: true, sound: true, pushFor: ['todo', 'reply'] }, profile: { timezone: 'UTC' } }) } as never,
    clock: h.clock, log: { warn: () => {} } as never,
  });
  notify.addChannel((note) => { pushed.push(note); });
  assert.deepEqual(h.notified.map((note) => note.kind), ['todo', 'reply'], 'the to-do and its line in the room');
  for (const note of h.notified) notify.notify(note);
  assert.equal(pushed.length, 1);
  assert.equal(shown.length, 1, 'one on the bus too: a second would replace the buttons on the phone');
  assert.deepEqual(pushed[0].buttons, ['0.3.60', '0.3.61']);
});

test('a finished task reads Verified only with a passed check and no failed one; its line links the proof', async (t) => {
  const h = tools();
  t.after(h.cleanup);
  const finish = async (title: string, evidence: Array<Record<string, unknown>>) => {
    const task = h.tasks.create({ title, notes: '', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: HUMAN_ID });
    await h.call('tasks.update', { id: task.id, status: 'done', result: 'Bubble opens on the S9 · 0.3.61', evidence });
    const line = h.chats.messages(task.id, { limit: 50 }).find((message) => message.meta.status?.type === 'task_done')!;
    return { verification: h.tasks.get(task.id)!.result!.verification, line: line.body, proof: line.meta.status!.details!.proof as { label: string; ref: string } | undefined };
  };
  const pass = { kind: 'check', label: 'device check', ref: 'https://ci/1', passed: true };
  const fail = { kind: 'check', label: 'unit tests', ref: 'https://ci/2', passed: false };
  const good = await finish('One', [pass]);
  assert.deepEqual([good.verification, good.line, good.proof], ['verified', 'Verified · Bubble opens on the S9 · 0.3.61', { label: 'device check', ref: 'https://ci/1' }]);
  const bad = await finish('Two', [pass, fail]);
  assert.deepEqual([bad.verification, bad.line, bad.proof?.label], ['claimed_by_agent', 'Check failed · Bubble opens on the S9 · 0.3.61', 'unit tests']);
  assert.equal((await finish('Three', [{ ...pass, ref: undefined }])).verification, 'claimed_by_agent', 'no output to open: not verified');
  assert.match((await finish('Four', [{ kind: 'note', label: 'looked at it' }])).line, /^Done · /);
});
