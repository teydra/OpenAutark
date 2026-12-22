// Tasks are chats (22.12.2026, 2.1.103): what an agent asks of a person is its message in the task's chat also without a
// choice or a form, and the person's button is their own message there that wakes the agent like a typed one – once, also
// with a double tap or on two devices. Before, a plain to-do had no line, and its Done only ended the row ("Done: …").
// Owns: these assertions only. Asks with a widget: ask-line.test.ts, answer-line.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { isStamp } from '../../../src/shared/stamp.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { blockTodo } from '../../../src/runtime/tasks/block-todo.ts';
import { postLine } from '../../../src/runtime/agents/chat-line.ts';
import { postAsk } from '../../../src/runtime/tasks/human.ts';
import { TaskOwnership } from '../../../src/runtime/tasks/ownership.ts';
import { agent, harness } from '../chat/harness.ts';
import { SEED, clock, company as numbered } from '../numbers/rig.ts';
import { TODO_ONLY, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';
import { center, company } from '../task-center/fixture.ts';

const NOTES = 'The bags run out on Thursday.\n\nThe number is on the old invoice, ask for Mr Weber.';

function tool() {
  const h = center();
  company(h);
  const make = async (args: Record<string, unknown> = {}) => {
    const out = await h.call('ag_tom', 'tasks.save', { title: 'Call the printer', for: 'person', notes: NOTES, ...args });
    assert.equal(out.error, false, out.text);
    return h.tasks.get(String(out.data?.taskId))!;
  };
  return { ...h, make };
}

function desk(t: { after: (fn: () => void) => void }) {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  f.org.add(agent('ag_ava', 'Ava'));
  const make = (extra: Record<string, unknown> = {}) => {
    const task = f.tasks.create({ title: 'Call the printer', notes: NOTES, assigneeKind: 'human', createdBy: 'ag_ava', ...extra } as never);
    postAsk(f.services as never, task.id, 'ag_ava');
    f.db.run('DELETE FROM wakes');
    return f.tasks.get(task.id)!;
  };
  const answers = (room: string) => f.chats.messages(room).filter((line) => line.kind === 'answer');
  const wakes = () => f.wakeRows().filter((wake) => wake.agent_id === 'ag_ava');
  return { f, make, answers, wakes, pc: new TestClient(f.server, TODO_ONLY), phone: new TestClient(f.server, TODO_ONLY) };
}

test('a plain to-do stands as its agent\'s message in its chat – silent, because its own notice rings', async () => {
  const h = tool();
  const task = await h.make();
  const line = h.chats.message(task.messageId!)!;
  assert.equal(line.conversationId, task.id);
  assert.equal(line.authorId, 'ag_tom');
  assert.equal(line.body, `**Call the printer**\n\n${NOTES}`);
  assert.equal(line.silent, true);
});

test('an ask of a numbered task (2.1.2, as every company has them) has its line too, and its block names the task', () => {
  const db = numbered(SEED);
  const f = harness({ db });
  createNumbers({ db, clock, stampIds: true });
  f.org.add(agent('ag_ava', 'Ava'));
  const task = f.tasks.create({ title: 'Which paper?', notes: NOTES, assigneeKind: 'human', createdBy: 'ag_ava', widget: { type: 'choice', question: 'Which paper?', options: ['Matt', 'Gloss'] } } as never);
  assert.ok(isStamp(task.id), task.id);
  const line = postAsk(f.services as never, task.id, 'ag_ava');
  assert.ok(line, 'the ask stands in its chat');
  assert.equal(f.tasks.get(task.id)!.messageId, line.id);
  assert.equal(blockTodo(f.services as never, line.id, 0)?.id, task.id);
});

test('as a part it stands in its quest\'s chat, with no "Part:" line beside it; one\'s own to-do and an agent\'s have none', async () => {
  const h = tool();
  const quest = String((await h.call('ag_tom', 'tasks.save', { title: 'Paper bags', quest: 'new' })).data?.taskId);
  const part = await h.make({ quest });
  assert.equal(h.chats.message(part.messageId!)!.conversationId, quest);
  assert.ok(!h.chats.messages(quest).some((line) => /^Part: /.test(String(line.meta.status?.text))));
  assert.equal((await h.make({ for: 'Lea', title: 'Order the paper', doneWhen: 'It is ordered' })).messageId, undefined);
});

test('a to-do an agent hands on to the person later gets the line then', async () => {
  const h = tool();
  const own = await h.make({ for: 'me' });
  assert.equal(own.messageId, undefined);
  const out = await h.call('ag_tom', 'tasks.save', { id: own.id, for: 'person' });
  assert.equal(out.error, false, out.text);
  assert.equal(h.chats.message(h.tasks.get(own.id)!.messageId!)!.authorId, 'ag_tom');
});

test('an agent\'s new words for it stand in its line too, over the same buttons; a person\'s rename leaves the agent\'s words', async () => {
  const h = tool();
  const plain = await h.make();
  const ask = await h.make({ title: 'Which paper?', ask: { type: 'choice', question: 'Which paper?', options: ['Matt', 'Gloss'] } });
  const body = (id: string) => h.chats.message(h.tasks.get(id)!.messageId!)!.body;
  const block = body(ask.id).slice(body(ask.id).indexOf('```ui'));
  for (const { id } of [plain, ask]) {
    const out = await h.call('ag_tom', 'tasks.save', { id, notes: 'They answer until 5 pm.' });
    assert.equal(out.error, false, out.text);
  }
  assert.equal(body(plain.id), '**Call the printer**\n\nThey answer until 5 pm.');
  assert.equal(body(ask.id), `They answer until 5 pm.\n\n${block}`);
  h.tasks.update(plain.id, { title: 'Printer!' }, HUMAN_ID);
  assert.equal(body(plain.id), '**Call the printer**\n\nThey answer until 5 pm.');
});

test('a line an agent wrote itself keeps its words, also when it asks again with the block of the to-do and changes the notes later', async () => {
  const h = tool();
  const ask = await h.make({ title: 'Which paper?', ask: { type: 'choice', question: 'Which paper?', options: ['Matt', 'Gloss'] } });
  const first = ask.messageId!;
  const block = h.chats.message(first)!.body.slice(h.chats.message(first)!.body.indexOf('```ui'));
  const words = `I asked the printer: gloss costs 40 € more and takes until Friday.\n\n${block}`;
  const { message } = await postLine(h.s, { agentId: 'ag_tom', runId: 'run_tom', to: ask.id, target: { conversationId: ask.id, taskRoom: true }, level: 'normal', body: words, files: [] });
  assert.equal(h.tasks.get(ask.id)!.messageId, message.id, 'the to-do is asked in the newer line');
  const out = await h.call('ag_tom', 'tasks.save', { id: ask.id, title: 'Which paper for the bags?', notes: 'They answer until 5 pm.' });
  assert.equal(out.error, false, out.text);
  assert.equal(h.chats.message(message.id)!.body, words);
  assert.equal(h.chats.message(message.id)!.editedAt, undefined);
});

test('Done is the person\'s message in the chat and wakes the agent as one; a double tap and a second device change nothing', async (t) => {
  const { f, make, answers, wakes, pc, phone } = desk(t);
  const task = make();
  await Promise.all([
    pc.call('tasks.finish', { id: task.id, clientId: 'tap-1' }), pc.call('tasks.finish', { id: task.id, clientId: 'tap-2' }),
    phone.call('tasks.finish', { id: task.id, clientId: 'tap-3' }),
  ]);
  assert.equal(f.tasks.get(task.id)!.status, 'done');
  const [line, ...more] = answers(task.id);
  assert.equal(more.length, 0, 'one message');
  assert.equal(line.authorId, HUMAN_ID);
  assert.equal(line.replyTo, task.messageId);
  assert.ok(!f.chats.messages(task.id).some((row) => /^Done: /.test(String(row.meta.status?.text))), 'no status line that says it again');
  assert.deepEqual(wakes().map((wake) => [wake.reason, wake.conversation_id]), [['message', task.id]], 'one wake, as for a typed line');
});

test('a to-do its agent ended itself is over: a late Done, however often, says nothing in the chat and wakes nobody', async (t) => {
  const { f, make, answers, wakes, pc, phone } = desk(t);
  const choice = { type: 'choice', question: 'Which paper?', options: ['Matt', 'Gloss'] };
  for (const [extra, status] of [[{}, 'done'], [{}, 'dropped'], [{ widget: choice }, 'done']] as const) {
    const task = make(extra);
    f.tasks.finish(task.id, { status, summary: 'I reached them myself' }, 'ag_ava');
    f.db.run('DELETE FROM wakes');
    const lines = f.chats.messages(task.id).length;
    for (const [client, clientId] of [[pc, 'late-1'], [pc, 'late-2'], [phone, 'late-3']] as const) {
      const view = await client.call<TaskView>('tasks.finish', { id: task.id, clientId: `${task.id}-${clientId}`, ...(task.widget ? { answer: { choice: 'Matt' } } : {}) });
      assert.equal(view.status, status);
      assert.match(view.result!.summary, /I reached them myself$/, 'the tap gets what stands');
    }
    if (task.widget) await pc.call('blocks.answer', { messageId: task.messageId!, blockIndex: 0, answer: { choice: 'Gloss' }, clientId: `${task.id}-late-4` });
    assert.equal(answers(task.id).length, 0, `${status}: no line of the person`);
    assert.equal(f.chats.messages(task.id).length, lines);
    assert.deepEqual(wakes(), []);
  }
});

test('a repeating to-do: one tap is one round, the next day\'s Done is the next', async (t) => {
  const { f, make, answers, wakes, pc, phone } = desk(t);
  const task = make({ at: f.clock.now() - 60_000, repeat: 'daily' });
  await pc.call('tasks.finish', { id: task.id, clientId: 'tap-1' });
  await phone.call('tasks.finish', { id: task.id, clientId: 'tap-2' });
  assert.equal(f.tasks.get(task.id)!.ledger.doneCount, 1);
  assert.equal(answers(task.id).length, 1);
  assert.equal(wakes().length, 1, 'the first round wakes its agent');
  f.db.run('DELETE FROM wakes');
  f.clock.advance(24 * 3_600_000);
  await pc.call('tasks.finish', { id: task.id, clientId: 'tap-3' });
  assert.equal(f.tasks.get(task.id)!.ledger.doneCount, 2);
  assert.equal(answers(task.id).length, 2);
  assert.deepEqual(wakes(), [], 'a daily tick needs no word from the agent (skill tasks/asking-the-person says so)');
});

test('"Can\'t do" works on it too: the reason is the person\'s message and wakes the agent', async (t) => {
  const { make, answers, wakes, phone } = desk(t);
  const task = make();
  const view = await phone.call<TaskView>('todos.decline', { id: task.id, reason: 'They closed for Christmas' });
  assert.equal(view.status, 'dropped');
  assert.deepEqual(answers(task.id).map((line) => line.body), ["I can't do this: They closed for Christmas"]);
  assert.equal(wakes().length, 1);
});

test('a colleague\'s part for the person ends: the quest\'s owner hears it beside the asker – one agent that is both hears it once', async (t) => {
  const { f, make, pc } = desk(t);
  f.org.add(agent('ag_mia', 'Mia'));
  const woken = () => f.wakeRows().map((wake) => [wake.agent_id, wake.reason]).sort();
  const part = (owner: string) => {
    const quest = f.tasks.create({ title: 'Bags for the shop', assigneeKind: 'agent', assigneeId: owner, createdBy: HUMAN_ID } as never);
    f.tasks.create({ title: 'Compare the prices', parentId: quest.id, assigneeKind: 'agent', assigneeId: owner, createdBy: owner } as never);
    return { quest, todo: make({ parentId: quest.id }) };
  };
  const done = part('ag_mia');
  await pc.call('tasks.finish', { id: done.todo.id, clientId: 'tap-1' });
  assert.deepEqual(woken(), [['ag_ava', 'message'], ['ag_mia', 'child']]);
  const heard = f.wakeRows().find((wake) => wake.agent_id === 'ag_mia')!;
  assert.equal(heard.task_id, done.quest.id);
  assert.match(String(heard.note), /"Call the printer", a to-do of my quest "Bags for the shop"\.[\s\S]*Still open: "Compare the prices"/);

  const declined = part('ag_mia');
  await pc.call('todos.decline', { id: declined.todo.id, reason: 'They closed for Christmas' });
  assert.deepEqual(woken(), [['ag_ava', 'message'], ['ag_mia', 'child']]);
  assert.match(String(f.wakeRows().find((wake) => wake.agent_id === 'ag_mia')!.note), /They closed for Christmas/);

  const own = part('ag_ava');
  await pc.call('tasks.finish', { id: own.todo.id, clientId: 'tap-2' });
  assert.deepEqual(woken(), [['ag_ava', 'message']], 'its owner asked itself: the person\'s line is the one word');
});

test('the person\'s own to-do ends as before: no message, nobody woken', async (t) => {
  const { f, answers, wakes, pc } = desk(t);
  const own = f.tasks.create({ title: 'Buy flour', assigneeKind: 'human', createdBy: HUMAN_ID });
  f.db.run('DELETE FROM wakes');
  await pc.call('tasks.finish', { id: own.id });
  assert.equal(f.tasks.get(own.id)!.status, 'done');
  assert.equal(answers(own.id).length + wakes().length, 0);
});

test('at start an open plain to-do from before gets its line, silent and once; a finished one stays as it is', () => {
  const h = tool();
  const plain = { notes: NOTES, assigneeKind: 'human', createdBy: 'ag_tom' } as const;
  const open = h.tasks.create({ ...plain, title: 'Call the printer' });
  const over = h.tasks.create({ ...plain, title: 'Water the plants' });
  h.tasks.finish(over.id, { status: 'done', summary: 'Done' }, HUMAN_ID);
  const ownership = new TaskOwnership(h.s);
  ownership.recover();
  ownership.recover();
  const line = h.chats.message(h.tasks.get(open.id)!.messageId!)!;
  assert.equal(line.silent, true);
  assert.equal(h.chats.messages(open.id).filter((row) => row.authorId === 'ag_tom').length, 1);
  assert.equal(h.tasks.get(over.id)!.messageId, undefined);
});

test('at start the line an old to-do gets rings nobody and reaches no agent, whatever names its words hold', () => {
  const h = tool();
  const quest = h.tasks.create({ title: 'Paper bags', assigneeKind: 'agent', assigneeId: 'ag_lea', createdBy: 'ag_tom' });
  const old = { assigneeKind: 'human', createdBy: 'ag_tom', parentId: quest.id } as const;
  const plain = h.tasks.create({ ...old, title: 'Call @Lea', notes: '@You please: @Lea has the number.' });
  const ask = h.tasks.create({ ...old, title: 'Which paper?', notes: '@CEO, @Lea waits for it.', widget: { type: 'choice', question: 'Which paper?', options: ['Matt', 'Gloss'] } } as never);
  h.db.run('DELETE FROM wakes');
  h.notified.length = 0;
  new TaskOwnership(h.s).recover();
  for (const { id } of [plain, ask]) {
    const line = h.chats.message(h.tasks.get(id)!.messageId!)!;
    assert.equal(line.conversationId, quest.id);
    assert.equal(line.silent, true, line.body);
  }
  assert.deepEqual(h.notified, []);
  assert.deepEqual(h.wakeRows().filter((wake) => wake.reason === 'message'), []);
  assert.equal(h.db.all('SELECT * FROM pending_deliveries').length, 0, 'nothing left to deliver at the next start');
});