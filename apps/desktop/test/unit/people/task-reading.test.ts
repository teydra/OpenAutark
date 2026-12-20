// Rebuild tasks P3 (30.11.2026) – a colleague reads a task by being in it (people/access.ts mayReadTask, readsTask,
// readableTasksSql; plan docs/plans/tasks.md §5 P3), one rule each:
//  - as its party: its owner, its maker, its giver – also the person whose chat line started an agent's task (§2.7);
//  - by being in its room, or its quest's room (a part's): whole, the room shares its history; gone with leaving it;
//  - never through a chat: the chat it came from says nothing;
//  - Send to a colleague gives her the task as its owner – no 1:1, no card.
// Code and SQL read alike.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { mayReadTask, readsTask } from '../../../src/runtime/people/access.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { findDirect } from '../../../src/runtime/chat/direct.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { peopleRig, settle } from './rig.ts';

async function setup() {
  const r = peopleRig();
  const anna = (await r.join('Anna Berg')).person.id;
  const ben = (await r.join('Ben Vogt')).person.id;
  const s = r.services as RuntimeServices;
  /** What she reads, by the code rule and by the SQL rule – they must agree. */
  const reads = (person: string, task: TaskView) => {
    const sql = r.tasks.list({ readableByPerson: person, includeSteps: true, limit: 500 }).some((entry) => entry.id === task.id);
    const code = readsTask(r.db, person, r.tasks.get(task.id)!);
    assert.equal(sql, code, `code and SQL agree for ${task.title}`);
    return code;
  };
  return { r, s, anna, ben, reads };
}

test('P3: a colleague reads a task as its owner, maker or giver – nobody else does', async (t) => {
  const { r, anna, ben, reads } = await setup();
  t.after(() => r.cleanup());
  const owned = r.tasks.create({ title: 'Pick the colours', assigneeKind: 'human', assigneeId: anna, createdBy: 'ag_research' });
  const made = r.tasks.create({ title: 'Brief for the agency', assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: anna });
  const plain = r.tasks.create({ title: 'Order paper', assigneeKind: 'agent', assigneeId: 'ag_manager', createdBy: HUMAN_ID });
  await r.tasks.give(plain.id, 'ag_research', anna); // she gave it on, to an agent of her space
  for (const task of [owned, made, plain]) assert.equal(reads(anna, task), true, task.title);
  for (const task of [owned, made, plain]) assert.equal(reads(ben, task), false, task.title);
});

test('P3: a colleague reads a task and its parts by being in its room – whole, and no longer once she left', async (t) => {
  const { r, s, anna, reads } = await setup();
  t.after(() => r.cleanup());
  const quest = r.tasks.create({ kind: 'quest', title: 'Launch the shop', assigneeKind: 'agent', assigneeId: 'ag_manager', createdBy: HUMAN_ID });
  const part = r.tasks.create({ title: 'Write the texts', parentId: quest.id, assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: 'ag_manager' });
  assert.equal(reads(anna, quest), false);
  threadOf(s, quest.id, HUMAN_ID);
  r.chats.setMembers(quest.id, { add: [anna] }, HUMAN_ID);
  assert.equal(mayReadTask(r.db, anna, r.tasks.get(quest.id)!), true, 'a member of its room');
  assert.equal(reads(anna, quest), true);
  assert.equal(reads(anna, part), true, 'a part: through its quest\'s room');
  r.chats.setMembers(quest.id, { remove: [anna] }, HUMAN_ID);
  assert.equal(reads(anna, quest), false, 'gone with leaving it');
  assert.equal(reads(anna, part), false);
});

test('P3: the chat a task came from says nothing – its members do not read it', async (t) => {
  const { r, anna, reads } = await setup();
  t.after(() => r.cleanup());
  const group = r.chats.create({ agentIds: ['ag_research'], people: [anna], createdBy: HUMAN_ID, title: 'Shop' });
  const task = r.tasks.create({ conversationId: group.id, title: 'Price the mugs', assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: HUMAN_ID });
  assert.equal(task.origin?.source, `chat:${group.id}`);
  assert.equal(reads(anna, task), false, 'a member of the chat it came from');
});

test('P3: Send to a colleague gives her the task as its owner – no 1:1, no card; she reads it', async (t) => {
  const { r, s, anna, reads } = await setup();
  t.after(() => r.cleanup());
  const task = await (s.tasks as unknown as { createTo(fields: Record<string, unknown>, to: string): Promise<TaskView> }).createTo({ title: 'Check the invoice from Müller', notes: '', createdBy: HUMAN_ID, origin: { source: 'intake', label: 'Intake' } }, anna); // tasks.create's colleague path
  assert.deepEqual([task.assigneeKind, task.assigneeId, task.conversationId, task.messageId, task.origin?.source], ['human', anna, undefined, undefined, 'intake']);
  assert.equal(findDirect(s, HUMAN_ID, anna), undefined, 'no 1:1 is made for it');
  assert.equal(reads(anna, task), true);
});

test('P3 + §2.7: an agent starting a task from a colleague\'s chat line records her as its giver – she reads it and hears its end', async (t) => {
  const { r, s, anna, ben, reads } = await setup();
  t.after(() => r.cleanup());
  const group = r.chats.create({ agentIds: ['ag_research'], people: [anna, ben], createdBy: HUMAN_ID, title: 'Shop' });
  r.chats.send({ conversationId: group.id, authorId: anna, authorKind: 'human', body: 'Can someone price the mugs?', deliver: false });
  const ctx: ToolContext = {
    agent: r.org.get('ag_research')!, runId: 'run_r', conversationId: group.id, mode: 'general', services: s,
    signal: new AbortController().signal, status: () => {},
  };
  const out = await taskTools.find((tool) => tool.name === 'tasks.save')!.run({ title: 'Price the mugs', for: 'ag_manager', doneWhen: 'The mug prices are in the shop sheet.' } as never, ctx);
  const id = (JSON.parse(String((out.content[0] as { text: string }).text)) as { taskId: string }).taskId;
  const task = r.tasks.get(id)!;
  assert.deepEqual([task.assignedBy, task.conversationId, task.origin?.source], [anna, undefined, `chat:${group.id}`]);
  assert.equal(reads(anna, task), true, 'her line started it: she gave it');
  assert.equal(reads(ben, task), false, 'the other member of the chat does not');
  const notices: Array<{ personId: string; kind?: string; taskId?: string }> = [];
  r.bus.on('person.notice', (notice) => { notices.push(notice as never); });
  r.tasks.finish(id, { status: 'done', summary: 'Mugs at 4.80 €' }, 'ag_manager');
  await settle();
  assert.deepEqual(notices.filter((notice) => notice.taskId === id).map((notice) => [notice.personId, notice.kind]), [[anna, 'done']], 'she hears how it ended, once');
});
