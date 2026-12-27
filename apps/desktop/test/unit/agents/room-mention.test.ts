// A colleague addressed with an opening "@Name," in a task's room (owner 26.12.2026: the agents' work on one feature in one chat instead of many
// 1:1s; runtime/agents/chat-line.ts bringNamed): before, a mention reached members only, so a line to a colleague who was not in
// the room yet reached nobody and its writer was not told. Now the colleague joins first and is woken with the task – only in
// a task's room, only the one named, and never the writer, the person or an archived agent.
// Owns: these assertions. Never: how mentions are found (shared/text/chat-names.ts) or who joins by writing (tasks/thread.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { lineTarget, postLine } from '../../../src/runtime/agents/chat-line.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { rpcFixture } from '../rpc/s1-helpers.ts';
import { agent } from '../chat/harness.ts';

/** A to-do of Tom's from the person; `write`: an agent's line to a chat or a task, as chat.send posts it. */
function office(t: { after: (fn: () => void) => void }) {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  for (const [id, name] of [['ag_tom', 'Tom'], ['ag_mara', 'Mara'], ['ag_sid', 'Sid'], ['ag_sid7', 'Sid 7']]) f.org.add(agent(id, name));
  f.org.add(agent('ag_old', 'Olga', { archivedAt: 1 }));
  const task = f.tasks.create({ title: 'Cut the launch video', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: HUMAN_ID });
  const write = async (agentId: string, to: string, body: string) => {
    const target = lineTarget(f.services, agentId, to);
    assert.ok('conversationId' in target, JSON.stringify(target));
    f.db.run('DELETE FROM wakes');
    return (await postLine(f.services, { agentId, runId: `run_${agentId}`, to, target, level: 'normal', body, files: [] })).message;
  };
  const agentsIn = (chat: string): string[] => f.chats.members(chat).filter((one) => one.kind === 'agent' && !one.leftAt).map((one) => one.memberId).sort();
  const woken = () => f.wakeRows().map((wake) => [wake.agent_id, wake.task_id]);
  return { f, task, write, agentsIn, woken };
}

test('@Mara in a task\'s room she is not in: she joins, the line names her, and she is woken with the task', async (t) => {
  const { task, write, agentsIn, woken } = office(t);
  await write('ag_tom', task.id, 'The first cut is there.');
  assert.deepEqual(agentsIn(task.id), ['ag_tom']);
  assert.deepEqual(woken(), [], 'a line that names nobody wakes nobody');
  const line = await write('ag_tom', task.id, '@Mara, please check the sound.');
  assert.deepEqual(agentsIn(task.id), ['ag_mara', 'ag_tom']);
  assert.deepEqual(line.mentions, ['ag_mara']);
  assert.deepEqual(woken(), [['ag_mara', task.id]]);
});

test('only the one named: "@Sid 7" is not Sid, also when Sid 7 writes it; the person and an archived agent bring no one', async (t) => {
  const { f, task, write, agentsIn } = office(t);
  for (const body of ['@Sid 7, note to myself.', '@CEO, ready.', 'Write to tom@mara.example.']) {
    await write('ag_sid7', task.id, body);
  }
  await assert.rejects(write('ag_sid7', task.id, '@Olga, are you there?'), /archived/);
  assert.deepEqual(agentsIn(task.id), ['ag_sid7', 'ag_tom']);
  const second = f.tasks.create({ title: 'Write the press text', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: HUMAN_ID });
  const line = await write('ag_tom', second.id, '@Sid 7, please read it.');
  assert.deepEqual([agentsIn(second.id), line.mentions], [['ag_sid7', 'ag_tom'], ['ag_sid7']]);
});

test('a part\'s line brings the colleague into the room of its whole task', async (t) => {
  const { f, task, write, agentsIn } = office(t);
  const part = f.tasks.create({ title: 'Mix the sound', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'ag_tom', parentId: task.id });
  const line = await write('ag_tom', part.id, '@Mara, which track?');
  assert.equal(line.conversationId, task.id);
  assert.deepEqual([agentsIn(task.id), line.mentions], [['ag_mara', 'ag_tom'], ['ag_mara']]);
});

test('a feature and its parts: two invitations and an answer stay together without creating any direct chats', async (t) => {
  const { f, write, agentsIn, woken } = office(t);
  const quest = f.tasks.create({ title: 'Produce the film', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'ag_tom' });
  const part = f.tasks.create({ title: 'Check the mix', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'ag_tom', parentId: quest.id });
  const before = f.chats.list({ includeHidden: true }).map((chat) => chat.id);
  const question = await write('ag_tom', part.id, '@Mara, can you check the sound?');
  assert.deepEqual(woken(), [['ag_mara', quest.id]]);
  const next = await write('ag_mara', quest.id, '@Sid 7, is this the right track?');
  assert.deepEqual(woken(), [['ag_sid7', quest.id]]);
  const answer = await write('ag_sid7', quest.id, '@Mara, yes.');
  assert.deepEqual(woken(), [['ag_mara', quest.id]]);
  assert.deepEqual([question, next, answer].map((line) => line.conversationId), [quest.id, quest.id, quest.id]);
  assert.deepEqual(agentsIn(quest.id), ['ag_mara', 'ag_sid7', 'ag_tom']);
  const summary = f.chats.summary(quest.id);
  assert.deepEqual([summary.shared, summary.displayTitle], [true, quest.title]);
  assert.deepEqual(f.chats.list({ includeHidden: true }).map((chat) => chat.id), before);
});

test('a quote, example, incidental name or second address does not invite people to read the thread', async (t) => {
  const { task, write, agentsIn } = office(t);
  await write('ag_tom', task.id, 'Yesterday: "@Mara, can you check?"');
  await write('ag_tom', task.id, 'Example:\n@Mara: what do you think?');
  await write('ag_tom', task.id, '@Mara would know.');
  await write('ag_tom', task.id, '@ Mara, check this.');
  assert.deepEqual(agentsIn(task.id), ['ag_tom']);
  const line = await write('ag_tom', task.id, '@mara: the notes say "@Sid 7, check the timing."');
  assert.deepEqual([agentsIn(task.id), line.mentions], [['ag_mara', 'ag_tom'], ['ag_mara']]);
});

for (const name of ['Mara: QA', 'Mara, QA', 'Robin: QA']) {
  test(`an address to ${name} invites and wakes only the full name`, async (t) => {
    const { f, task, write, agentsIn, woken } = office(t);
    f.org.add(agent('ag_qa', name));
    await write('ag_tom', task.id, `@${name} is the reviewer.`);
    assert.deepEqual(agentsIn(task.id), ['ag_tom']);
    const line = await write('ag_tom', task.id, `@${name}, review this.`);
    assert.deepEqual(agentsIn(task.id), ['ag_qa', 'ag_tom']);
    assert.deepEqual(line.mentions, ['ag_qa']);
    assert.deepEqual(woken(), [['ag_qa', task.id]]);
  });
}

test('an archived full name never invites or wakes its active prefix, even if already in the room', async (t) => {
  const { f, task, write, agentsIn, woken } = office(t);
  f.org.add(agent('ag_qa', 'Mara: QA', { archivedAt: 1 }));
  f.org.add(agent('ag_mix', 'Mara, Mix', { archivedAt: 1 }));
  f.org.add(agent('ag_prev', 'Mara', { archivedAt: 1 }));
  await assert.rejects(write('ag_tom', task.id, '@Mara: QA, review this.'), /archived/);
  assert.deepEqual(agentsIn(task.id), ['ag_tom']);
  await write('ag_tom', task.id, '@Mara, please check the sound.');
  assert.deepEqual(agentsIn(task.id), ['ag_mara', 'ag_tom'], 'a reused name still reaches the active colleague');
  await assert.rejects(write('ag_tom', task.id, '@Mara, Mix: check this.'), /archived/);
  assert.deepEqual(woken(), []);
});

test('a replaced colleague still in the room does not take the mention or wake of the active namesake', async (t) => {
  const { f, task, write, agentsIn, woken } = office(t);
  await write('ag_tom', task.id, '@Mara, first cut.');
  f.org.add(agent('ag_mara', 'Mara', { archivedAt: 1 }));
  f.org.add(agent('ag_new', 'Mára'));
  const line = await write('ag_tom', task.id, '@Mara, next cut.');
  assert.deepEqual(agentsIn(task.id), ['ag_mara', 'ag_new', 'ag_tom']);
  assert.deepEqual(line.mentions, ['ag_new']);
  assert.deepEqual(f.chats.mentionsOf(task.id, 'ag_tom', line.body), ['ag_new']);
  assert.deepEqual(woken(), [['ag_new', task.id]]);
});

test('an ambiguous address invites neither namesake and is not posted', async (t) => {
  const { f, task, write, agentsIn } = office(t);
  f.org.add(agent('ag_other', 'M\u00e1ra'));
  await write('ag_tom', task.id, 'First cut.');
  await assert.rejects(write('ag_tom', task.id, '@Mara, check it.'), /More than one colleague/);
  assert.deepEqual(agentsIn(task.id), ['ag_tom']);
  assert.equal(f.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND kind = 'text'", [task.id])?.n, 1);
});

test('two of that name and one of them is in the room: the line goes to that one and invites nobody', async (t) => {
  const { f, task, write, agentsIn, woken } = office(t);
  await write('ag_tom', task.id, '@Mara, first cut.');
  f.org.add(agent('ag_other', 'M\u00e1ra'));
  const line = await write('ag_tom', task.id, '@Mara, check it.');
  assert.deepEqual(agentsIn(task.id), ['ag_mara', 'ag_tom']);
  assert.deepEqual([line.mentions, woken()], [['ag_mara'], [['ag_mara', task.id]]]);
  await assert.rejects(write('ag_mara', task.id, '@Mara, your turn.'), /More than one colleague/, 'the one here writes it herself: the other is meant, or nobody');
});

test('no false confirmation when joining fails: the request never goes out', async (t) => {
  const { f, task, write, agentsIn } = office(t);
  await write('ag_tom', task.id, 'First cut.');
  t.mock.method(f.services.chats, 'setMembers', () => { throw new Error('Cannot add a member'); });
  await assert.rejects(write('ag_tom', task.id, '@Mara, check it.'), /Cannot add a member/);
  assert.deepEqual(agentsIn(task.id), ['ag_tom']);
  assert.equal(f.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND kind = 'text'", [task.id])?.n, 1);
});

test('a chat that is no task\'s room keeps its members: a name there brings nobody in', async (t) => {
  const { f, write, agentsIn, woken } = office(t);
  const chat = f.chats.create({ title: 'Launch', agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  const line = await write('ag_tom', chat.id, '@Mara, check this.');
  assert.deepEqual([agentsIn(chat.id), line.mentions, woken()], [['ag_tom'], [], []]);
});
