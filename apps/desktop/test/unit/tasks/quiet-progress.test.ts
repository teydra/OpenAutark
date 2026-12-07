// The Tasks page as the work surface, its runtime half (rebuild tasks P5, plan §2.4–2.6, 30.11.2026; task router
// 07.12.2026): a line that names nobody goes to "team" – stored at once, the router places it with its why –, its first
// log line the person's words with the files, the owner woken once, a resend answering the first; a time the person
// confirmed keeps it theirs, on their calendar; "Only me" keeps it the person's own to-do (their assistant sorts it,
// never hands it on); with no agent at all it stays theirs. Progress is quiet: an agent's line in a task's room without a level draws no one (no dot,
// no push), unless it asks (an ask block), names the person (@) or is marked push – a chat stays as it was.
// Owns: these assertions only. Never: real engines or the UI.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import { ChatOutbox } from '../../../src/runtime/agents/chat-out.ts';
import { defaultReceiver } from '../../../src/runtime/tasks/quick.ts';
import { threadNews } from '../../../src/runtime/tasks/thread.ts';
import { agent, center, company, scriptedDecisions } from '../task-center/fixture.ts';

const SHOT: Attachment = { fileId: 'b'.repeat(64), name: 'offer.png', mime: 'image/png', size: 512 };
const MIA = () => agent('ag_mia', 'Mia', { role: 'Assistant', mode: 'secretary', template: 'secretary', createdAt: 9 });

/** The router's pick: Mia, sure, with its why (tasks/give.ts pickOwner). */
const PICKS_MIA = scriptedDecisions((request) => ({ choice: request.options!.find((option) => option.startsWith('Mia –'))!, confidence: 0.9, reason: 'Mia – orders and shopping are hers.', by: 'test' }));

function world(withAssistant = true, withCompany = true) {
  const h = center({ decisions: PICKS_MIA });
  if (withCompany) company(h);
  if (withAssistant) h.org.add(MIA());
  const lines = (taskId: string) => h.chats.messages(taskId, { limit: 50 }).filter((line) => line.kind === 'text');
  const wakesOf = (agentId: string) => h.wakeRows().filter((row) => row.agent_id === agentId);
  return { ...h, lines, wakesOf };
}

test('a line that names nobody goes to the router: stored at once, placed with its why, its first log line the words with the files, the owner woken once', async () => {
  const h = world();
  assert.deepEqual(defaultReceiver(h.s), { kind: 'team', id: '' });
  const made = await h.quick('Order the 40 mm screws\nand check whether another shop is cheaper', { clientId: 'line-1', attachments: [SHOT] });
  assert.equal(made.task.title, 'Order the 40 mm screws');
  assert.equal(made.assistantId, undefined, 'no sorting wake: the router places it');
  const placed = (await h.s.tasks.placed(made.task.id))!;
  assert.deepEqual([placed.assigneeKind, placed.assigneeId, placed.ledger.routed?.why], ['agent', 'ag_mia', 'Mia – orders and shopping are hers.']);
  assert.deepEqual(h.lines(made.task.id).map((line) => [line.authorId, line.body, line.attachments.map((file) => file.name)]),
    [[HUMAN_ID, 'Order the 40 mm screws\nand check whether another shop is cheaper', ['offer.png']]]);
  assert.equal(h.wakesOf('ag_mia').filter((row) => row.task_id === made.task.id).length, 1, 'woken once – the first line wakes nobody');
  const again = await h.quick('Order the 40 mm screws\nand check whether another shop is cheaper', { clientId: 'line-1', attachments: [SHOT] });
  assert.equal(again.task.id, made.task.id, 'a resend answers the first');
  assert.equal(h.lines(made.task.id).length, 1, 'and writes no second line');
});

test('"Only me" stays the person\'s own to-do (their assistant sorts it); a chosen receiver gets it; no assistant: it stays theirs', async () => {
  const h = world();
  const own = await h.quick('Water the plants', { private: true });
  assert.equal(own.task.assigneeKind, 'human');
  assert.equal(own.task.private, true);
  assert.equal(own.assistantId, 'ag_mia', 'the assistant sorts it, never hands it on');
  assert.deepEqual(h.lines(own.task.id).map((line) => line.body), ['Water the plants'], 'its first log line too');
  const sent = await h.quick('Cut the trailer', { target: { kind: 'agent', id: 'ag_tom' } });
  assert.equal(sent.task.assigneeId, 'ag_tom');
  const me = await h.quick('Call the bank', { target: { kind: 'me', id: HUMAN_ID }, private: false });
  assert.equal(me.task.assigneeKind, 'human', '"Me" is the person\'s own');
  const at = h.clock.now() + 3_600_000;
  const timed = await h.quick('Call the tax advisor', { at, minutes: 30 });
  assert.deepEqual([timed.task.assigneeKind, timed.task.at, timed.task.private, timed.assistantId], ['human', at, undefined, 'ag_mia'],
    'a time the person confirmed keeps the line theirs, on their calendar – their assistant sorts it (and may hand it on)');
  assert.deepEqual(defaultReceiver(world(false).s), { kind: 'team', id: '' }, 'no assistant: the router places it all the same');
  const alone = world(false, false);
  assert.equal(defaultReceiver(alone.s), undefined);
  const kept = await alone.quick('Book the venue');
  assert.equal(kept.task.assigneeKind, 'human', 'nobody to give it to: nothing is lost');
});

test('progress in a task\'s room is quiet: no level draws no one; an ask, an @mention of the person or push still reach them; a chat stays as it was', async () => {
  const h = world();
  h.services.runs = { item: () => undefined, updateItem: () => undefined } as never;
  const task = h.tasks.create({ title: 'Compare screw prices', assigneeKind: 'agent', assigneeId: 'ag_mia', createdBy: HUMAN_ID });
  const chat = h.chats.create({ title: 'Mia', agentIds: ['ag_mia'], createdBy: HUMAN_ID });
  const out = new ChatOutbox(h.services, { agentId: 'ag_mia', runId: 'run_quiet' });
  const ask = '```ui\n{"type":"confirm","instructions":"May I order at Schraubenland?"}\n```';
  out.segment([
    `<chat to="${task.id}">Two shops checked, a third follows.</chat>`,
    `<chat to="${task.id}">${ask}</chat>`,
    `<chat to="${task.id}">@CEO the cheapest is 4.20 € per 100.</chat>`,
    `<chat to="${task.id}" push>The supplier changed the price.</chat>`,
    `<chat to="${chat.id}">A line in a chat.</chat>`,
  ].join('\n'), true);
  await out.done();
  const mine = (id: string) => h.chats.messages(id, { limit: 50 }).filter((line) => line.authorId === 'ag_mia').map((line) => [line.body.slice(0, 14), line.silent, line.priority]);
  assert.deepEqual(mine(task.id), [
    ['Two shops chec', true, 'normal'],
    ['```ui\n{"type":', false, 'normal'],
    ['@CEO the cheap', false, 'normal'],
    ['The supplier c', false, 'important'],
  ]);
  assert.deepEqual(mine(chat.id), [['A line in a ch', false, 'normal']], 'a chat line keeps its level');
  const quietOnly = h.tasks.create({ title: 'Sort the receipts', assigneeKind: 'agent', assigneeId: 'ag_mia', createdBy: HUMAN_ID });
  const next = new ChatOutbox(h.services, { agentId: 'ag_mia', runId: 'run_quiet_2' });
  next.segment(`<chat to="${quietOnly.id}">Half of them sorted.</chat>`, true);
  await next.done();
  assert.ok(!threadNews(h.services, HUMAN_ID).includes(quietOnly.id), 'a quiet progress line puts no dot on the task');
  assert.ok(threadNews(h.services, HUMAN_ID).includes(task.id), 'an ask, a mention or push does');
});
