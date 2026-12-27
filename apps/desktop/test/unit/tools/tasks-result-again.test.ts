// 3.1.46 (22.12.2026): tasks.save answered ok to a new result on a to-do that was closed already, and dropped it, with and without a
// status beside it. Now the agent who closed it replaces its own result; where it may not, or where a result has no close to go with,
// the call says that nothing changed and what to do. What a person answered or ended stays as it is.
// Owns: these assertions. Never: a real chat or agent.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { agent, harness } from '../chat/harness.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_ida', 'Ida'));
  h.org.add(agent('ag_jonas', 'Jonas'));
  h.services.runs = { item: () => undefined } as never;
  (h.services as RuntimeServices).settings = new SettingsStore({ db: h.db, bus: h.bus, clock: h.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  const chat = h.chats.create({ agentIds: ['ag_ida'], createdBy: HUMAN_ID });
  const ctx = (taskId: string): ToolContext => ({
    agent: h.org.get('ag_ida')!, runId: 'run_1', conversationId: chat.id, mode: 'general', taskId,
    services: h.services as RuntimeServices, signal: new AbortController().signal, status: () => {},
  });
  const run = async (name: string, args: Record<string, unknown>, context: ToolContext) => {
    const out = await taskTools.find((tool) => tool.name === name)!.run(args as never, context);
    const text = String((out.content[0] as { text?: string }).text);
    return { error: out.isError === true, text, data: (out.isError ? {} : JSON.parse(text)) as Record<string, unknown> };
  };
  return { ...h, chat, ctx, run };
}

/** A to-do of Ida's that she closed herself. */
async function closed(status: 'done' | 'dropped' = 'done', more: Record<string, unknown> = {}) {
  const h = setup();
  const task = h.tasks.create({ conversationId: h.chat.id, title: 'Merge the pull request', assigneeId: 'ag_ida', createdBy: HUMAN_ID });
  const end = await h.run('tasks.save', { id: task.id, status, result: 'Pushed, not merged yet', quiet: true, ...more }, h.ctx(task.id));
  assert.equal(end.error, false, end.text);
  const lines = () => h.db.all<{ body: string }>('SELECT body FROM messages WHERE task_id = ? ORDER BY seq', [task.id]).map((row) => row.body);
  return { ...h, id: task.id, result: () => h.tasks.get(task.id)!.result!, save: (args: Record<string, unknown>) => h.run('tasks.save', { id: task.id, ...args }, h.ctx(task.id)), lines };
}

test('a new result on a to-do I closed replaces the old one, with the status beside it or alone, and the answer says so', async () => {
  for (const status of [undefined, 'done'] as const) {
    const h = await closed();
    const before = h.tasks.get(h.id)!;
    const out = await h.save({ result: 'Merged as #412', quiet: true, ...(status ? { status } : {}) });
    assert.equal(out.error, false, out.text);
    assert.equal(h.result().summary, 'Merged as #412');
    assert.match(String(out.data.result), /new result stands in place of the old one/);
    const now = h.tasks.get(h.id)!;
    assert.deepEqual([now.status, now.completedAt, now.result!.quiet], ['done', before.completedAt, true], 'it ended when and how it ended');
    const lines = h.lines();
    const same = await h.save({ result: 'Merged as #412', ...(status ? { status } : {}) });
    assert.deepEqual([same.error, same.data.result, h.tasks.get(h.id)!.rev], [false, undefined, now.rev], 'the same again changes nothing');
    assert.deepEqual(h.lines(), lines);
  }
});

test('a check of the old result vouches for no new one; a new check does; what is not named stays', async () => {
  const h = await closed('done', { evidence: [{ label: 'CI', ref: 'run 1', passed: true }], alsoHandled: ['Fixed the lint'] });
  assert.equal(h.result().verification, 'verified');
  await h.save({ result: 'Merged as #412' });
  assert.deepEqual([h.result().verification, h.result().alsoHandled, h.result().evidence.length], ['claimed_by_agent', ['Fixed the lint'], 1]);
  await h.save({ evidence: [{ label: 'CI on main', ref: 'run 2', passed: true }] });
  assert.deepEqual([h.result().summary, h.result().verification, h.result().evidence[0]!.label], ['Merged as #412', 'verified', 'CI on main']);
});

test('how it ended stays: done is not made dropped, and the call says how the result is replaced', async () => {
  const h = await closed();
  const out = await h.save({ status: 'dropped', result: 'Not needed' });
  assert.equal(out.error, true);
  assert.match(out.text, /^Nothing was changed: .* is already done, and how it ended stays\. Its result I replace with result alone/);
  assert.deepEqual([h.tasks.get(h.id)!.status, h.result().summary], ['done', 'Pushed, not merged yet']);
});

test('3.1.77: an agent does not open its closed to-do again, with a result beside it or without; the call says who does and how the result is replaced', async () => {
  const h = await closed();
  const out = await h.save({ status: 'open', result: 'Not merged after all' });
  assert.equal(out.error, true);
  assert.match(out.text, /^Nothing was changed: .* is already done\. Only a person opens it again; more work is a new to-do\. Its result I replace with result alone, without status\.$/);
  assert.deepEqual([h.tasks.get(h.id)!.status, h.result().summary], ['done', 'Pushed, not merged yet']);
  await assert.rejects(async () => { await h.save({ status: 'open' }); }, /new work is a new task/);
  h.tasks.update(h.id, { status: 'open' }, HUMAN_ID);
  assert.equal(h.tasks.get(h.id)!.status, 'open');
});

test('what a person or a colleague ended, and an answer, stays; the call says that nothing changed', async () => {
  const h = setup();
  const byPerson = h.tasks.create({ conversationId: h.chat.id, title: 'Write the notes', assigneeId: 'ag_ida', createdBy: HUMAN_ID });
  h.tasks.finish(byPerson.id, { status: 'done', summary: 'I wrote them myself' }, HUMAN_ID);
  const byJonas = h.tasks.create({ conversationId: h.chat.id, title: 'Set up the credits', assigneeId: 'ag_ida', createdBy: HUMAN_ID });
  h.tasks.finish(byJonas.id, { status: 'dropped', summary: 'Not needed' }, 'ag_jonas');
  const ask = h.tasks.create({ conversationId: h.chat.id, title: 'Which colour?', assigneeKind: 'human', assigneeId: HUMAN_ID, createdBy: 'ag_ida' });
  h.tasks.finish(ask.id, { status: 'done', summary: 'Red', answer: { choice: 'red' } }, HUMAN_ID);
  for (const [id, said] of [[byPerson.id, /already done by .*that result stays/], [byJonas.id, /already dropped by Jonas.*that result stays/], [ask.id, /its result is the answer that was given/]] as const) {
    const before = h.tasks.get(id)!;
    const out = await h.run('tasks.save', { id, result: 'Mine' }, h.ctx(id));
    assert.equal(out.error, true);
    assert.match(out.text, /^Nothing was changed: .*What I have to add goes into its chat or into a new to-do\.$/);
    assert.match(out.text, said);
    assert.deepEqual([h.tasks.get(id)!.result, h.tasks.get(id)!.rev], [before.result, before.rev]);
  }
});

test('a result on an open to-do without a close is refused before anything changes', async () => {
  const h = setup();
  const task = h.tasks.create({ conversationId: h.chat.id, title: 'Merge the pull request', assigneeId: 'ag_ida', createdBy: HUMAN_ID });
  const out = await h.run('tasks.save', { id: task.id, notes: 'New notes', result: 'Merged' }, h.ctx(task.id));
  assert.equal(out.error, true);
  assert.match(out.text, /^Nothing was changed: result, evidence and alsoHandled go with the close, status done or dropped\.$/);
  assert.deepEqual([h.tasks.get(task.id)!.status, h.tasks.get(task.id)!.rev], ['open', task.rev]);
});
