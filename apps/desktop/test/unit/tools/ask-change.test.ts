// 30.12.2026 (3.1.84): an agent changes the question on an open to-do, takes it off, and takes a to-do out of the person's
// list and back (tools/builtin/tasks-ask.ts, tasks/human.ts renewAsk). Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { myLists } from '../../../src/shared/model/person-lists.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { agent, harness } from '../chat/harness.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_ida', 'Ida'));
  h.org.add(agent('ag_jonas', 'Jonas'));
  h.services.runs = { item: () => undefined } as never;
  (h.services as RuntimeServices).settings = new SettingsStore({ db: h.db, bus: h.bus, clock: h.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  const chat = h.chats.create({ agentIds: ['ag_ida', 'ag_jonas'], createdBy: HUMAN_ID });
  const save = async (agentId: string, args: Record<string, unknown>) => {
    const ctx: ToolContext = { agent: h.org.get(agentId)!, runId: 'run_1', conversationId: chat.id, mode: 'general', services: h.services as RuntimeServices, signal: new AbortController().signal, status: () => {} };
    const out = await taskTools.find((tool) => tool.name === 'tasks.save')!.run(args as never, ctx);
    return { error: out.isError === true, text: String((out.content[0] as { text?: string }).text) };
  };
  const ask = async () => {
    const made = await save('ag_ida', { title: 'Which logo goes on the site?', for: 'person', notes: 'The site goes online on Monday and needs one logo.', ask: { type: 'choice', options: ['Round', 'Plain'] } });
    assert.equal(made.error, false, made.text);
    return (JSON.parse(made.text) as { taskId: string }).taskId;
  };
  const listed = (id: string) => myLists([h.tasks.get(id)!], [], h.clock.now(), 0, h.clock.now() + 86_400_000).todo.length === 1;
  return { ...h, save, ask, listed };
}

test('a new question stands in the same line and its answer closes the to-do; {} leaves the words without one', async () => {
  const h = setup();
  const id = await h.ask();
  const before = h.tasks.get(id)!;
  const changed = await h.save('ag_ida', { id, notes: 'The printer needs it today, so one is enough.', ask: { type: 'choice', options: ['Round', 'Square'] } });
  assert.equal(changed.error, false, changed.text);
  const task = h.tasks.get(id)!;
  assert.deepEqual([task.title, task.messageId], [before.title, before.messageId], 'title and line stay the same ones');
  assert.notEqual(task.widget?.id, before.widget?.id, 'a question of its own');
  assert.match(h.chats.message(task.messageId!)!.body, /printer needs it today[\s\S]*Square/);

  await h.save('ag_ida', { id, ask: {} });
  assert.equal(h.tasks.get(id)!.widget, undefined);
  assert.doesNotMatch(h.chats.message(task.messageId!)!.body, /```ui/);

  await h.save('ag_ida', { id, ask: { type: 'confirm' } });
  await h.tasks.answer({ taskId: id, answer: { confirmed: true, asked: h.tasks.get(id)!.widget!.id }, by: HUMAN_ID });
  assert.equal(h.tasks.get(id)!.status, 'done');
  assert.match((await h.save('ag_ida', { id, ask: { type: 'confirm' } })).text, /is closed/);
});

test('a yes to the old question never answers the new one: the to-do stays open and its agent reads which one was meant', async () => {
  const h = setup();
  const made = await h.save('ag_ida', { title: 'Send the draft?', for: 'person', notes: 'The draft for the printer is ready.', ask: { type: 'choice', options: ['Yes', 'No'] } });
  const id = (JSON.parse(made.text) as { taskId: string }).taskId;
  const old = h.tasks.get(id)!;
  assert.equal((await h.save('ag_ida', { id, ask: { type: 'choice', question: 'Delete the draft?', options: ['Yes', 'No'] } })).error, false);
  const answers = () => h.chats.messages(old.messageId ? h.chats.message(old.messageId)!.conversationId : '', { limit: 50 }).filter((line) => line.kind === 'answer');

  await h.tasks.answer({ taskId: id, answer: { choice: 'Yes', asked: old.widget!.id }, by: HUMAN_ID, clientId: 'one' });
  assert.equal(h.tasks.get(id)!.status, 'open');
  assert.deepEqual(answers().map((line) => [line.body, line.meta.answer?.question]), [['Yes', 'Send the draft?']]);

  await h.tasks.answer({ taskId: id, answer: { choice: 'Yes' }, by: HUMAN_ID }); // a phone app from before, or its notice's button
  assert.equal(h.tasks.get(id)!.status, 'open');
  assert.equal(answers()[1]!.body, 'Yes');
  assert.match(answers()[1]!.meta.answer!.question!, /unclear which.*"Send the draft\?" or "Delete the draft\?"/);

  await h.tasks.answer({ taskId: id, answer: { choice: 'No', asked: h.tasks.get(id)!.widget!.id }, by: HUMAN_ID, clientId: 'two' });
  assert.deepEqual([h.tasks.get(id)!.status, h.tasks.get(id)!.result?.answer], ['done', { choice: 'No' }]);
});

test('another agent\'s question is that agent\'s own line; the first one keeps its words without its question', async () => {
  const h = setup();
  const id = await h.ask();
  const first = h.tasks.get(id)!.messageId!;
  const changed = await h.save('ag_jonas', { id, ask: { type: 'choice', options: ['Blue', 'Red'] } });
  assert.equal(changed.error, false, changed.text);
  const now = h.tasks.get(id)!.messageId!;
  assert.notEqual(now, first);
  assert.equal(h.chats.message(now)!.authorId, 'ag_jonas');
  assert.match(h.chats.message(now)!.body, /Blue/);
  assert.match(h.chats.message(first)!.body, /goes online on Monday/);
  assert.doesNotMatch(h.chats.message(first)!.body, /```ui/);
});

test('out of the list and back: by shown, by a new question; what the person noted themselves stays', async () => {
  const h = setup();
  const id = await h.ask();
  assert.equal(h.listed(id), true);
  assert.match((await h.save('ag_ida', { id, shown: false })).text, /open question stands in their list/);
  assert.equal((await h.save('ag_ida', { id, shown: false, ask: {} })).error, false);
  assert.deepEqual([h.listed(id), h.tasks.get(id)!.status], [false, 'open']);
  await h.save('ag_ida', { id, notes: 'The printer waits, nothing to do for you.' });
  assert.equal(h.listed(id), false, 'new words alone leave it out');
  await h.save('ag_ida', { id, ask: { type: 'confirm' } });
  assert.equal(h.listed(id), true);
  await h.save('ag_ida', { id, shown: false, ask: {} });
  assert.equal(h.listed(id), false);
  await h.save('ag_ida', { id, shown: true });
  assert.equal(h.listed(id), true);

  const own = h.tasks.create({ title: 'Buy flour', assigneeKind: 'human', createdBy: HUMAN_ID });
  assert.match((await h.save('ag_ida', { id: own.id, shown: false })).text, /noted themselves/);
  const work = h.tasks.create({ title: 'Sort the photos', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: HUMAN_ID });
  assert.match((await h.save('ag_ida', { id: work.id, shown: false })).text, /a person's to-do/);
});
