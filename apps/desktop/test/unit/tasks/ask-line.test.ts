// A3 (round 04.12.2026) – asks: one record, one line in a room. tasks.add {ask} posts the asker's line (notes, then the ```ui
// block with an id) into the to-do's room and anchors the to-do to it, so the one chat-block path serves it: blockTodo finds
// it, a re-ingest of the line keeps one to-do, the answer is the person's line there and wakes the asker as a line does; an
// old message-less ask answers into its own room; an ask without what and why is refused by the tool and as a chat block.
// Owns: these assertions only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { ASK_NEEDS } from '../../../src/shared/blocks/catalog.ts';
import { repairNotesOf } from '../../../src/runtime/agents/repair-notes.ts';
import { uiBlocksOf } from '../../../src/shared/blocks/parse.ts';
import { blockTodo } from '../../../src/runtime/tasks/block-todo.ts';
import { todos } from '../../../src/runtime/agents/chat-line.ts';
import { TaskOwnership } from '../../../src/runtime/tasks/ownership.ts';
import { center, company } from '../task-center/fixture.ts';

const NOTES = 'The Windows build needs a code-signing certificate; I buy the one you pick today and sign 0.3.22 with it.';
const ui = (json: string) => `\`\`\`ui\n${json}\n\`\`\``;

function setup() {
  const h = center();
  company(h);
  const ask = (args: Record<string, unknown> = {}) => h.call('ag_tom', 'tasks.add', {
    title: 'Which certificate should I buy for signing?', for: 'person', notes: NOTES,
    ask: { type: 'choice', options: ['Sectigo OV', 'DigiCert EV'] }, ...args,
  });
  return { ...h, ask };
}

test('a tool ask stands as its asker\'s line in its own room: notes, then the block with the to-do\'s id; the to-do points to it', async () => {
  const h = setup();
  const out = await h.ask();
  assert.equal(out.error, false, out.text);
  const id = String(out.data?.taskId);
  const task = h.tasks.get(id)!;
  assert.equal(out.data?.room, id, 'a lone ask: its own room');
  assert.ok(task.messageId);
  assert.equal(task.conversationId, undefined, 'its line names the room – a task never lives in a chat');
  assert.equal(task.notes, NOTES, 'the row holds the whole ask');
  const line = h.chats.message(task.messageId!)!;
  assert.equal(line.conversationId, id);
  assert.equal(line.authorId, 'ag_tom');
  assert.equal(line.silent, false, 'a normal line, not quiet');
  assert.ok(line.body.startsWith(NOTES), line.body);
  const blocks = uiBlocksOf(line.body);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].index, 0);
  assert.equal(blocks[0].block.id, id, 'the block\'s id is the to-do\'s own');
  assert.equal(blocks[0].block.question, 'Which certificate should I buy for signing?');
  assert.equal(task.widget?.id, id);
  assert.equal(blockTodo(h.s, line.id, 0)?.id, id, 'the chat-block lookup finds it');
});

test('the person\'s answer is their line in that room, a reply to the ask, and wakes the asker as a line does (reason message)', async () => {
  const h = setup();
  const id = String((await h.ask()).data?.taskId);
  const ask = h.tasks.get(id)!;
  h.db.run('DELETE FROM wakes');
  const done = h.tasks.answer({ messageId: ask.messageId!, blockIndex: 0, answer: { choice: 'Sectigo OV' }, by: HUMAN_ID });
  assert.equal(done?.status, 'done');
  const answers = h.chats.messages(id, { limit: 50 }).filter((line) => line.kind === 'answer');
  assert.equal(answers.length, 1);
  assert.equal(answers[0].authorId, HUMAN_ID);
  assert.equal(answers[0].replyTo, ask.messageId);
  assert.match(answers[0].body, /Sectigo OV/);
  const wakes = h.wakeRows().filter((row) => row.agent_id === 'ag_tom');
  assert.equal(wakes.length, 1, JSON.stringify(h.wakeRows()));
  assert.equal(wakes[0].reason, 'message');
  assert.equal(wakes[0].conversation_id, id);
});

test('recover (Q4): an open ask of an agent without a line gets it – quiet, anchored, once; a person\'s own to-do gets none', () => {
  const h = setup();
  const widget = { type: 'choice', question: 'Plug in the signing stick?', options: ['Yes', 'No'] } as never;
  const old = h.tasks.create({ title: 'Plug in the signing stick?', notes: 'The build waits for it.', assigneeKind: 'human', createdBy: 'ag_tom', widget });
  const mine = h.tasks.create({ title: 'Buy milk', assigneeKind: 'human', createdBy: HUMAN_ID });
  assert.equal(old.messageId, undefined);
  const ownership = new TaskOwnership(h.s);
  ownership.recover();
  const task = h.tasks.get(old.id)!;
  assert.ok(task.messageId, 'the ask has its line now');
  const line = h.chats.message(task.messageId!)!;
  assert.equal(line.conversationId, old.id, 'in its own room');
  assert.equal(line.authorId, 'ag_tom');
  assert.equal(line.silent, true, 'quiet: no push for an old ask');
  assert.equal(blockTodo(h.s, line.id, 0)?.id, old.id);
  assert.equal(h.tasks.get(mine.id)!.messageId, undefined, 'the person\'s own to-do has no asker');
  const count = () => h.chats.messages(old.id, { limit: 50 }).length;
  const before = count();
  ownership.recover();
  assert.equal(count(), before, 'once: a second start posts nothing');
  assert.equal(h.tasks.get(old.id)!.messageId, task.messageId);
});

test('an ask without what and why is refused at the tool – a timer asks nothing and is exempt', async () => {
  const h = setup();
  const bare = await h.call('ag_tom', 'tasks.add', { title: 'Ship it?', for: 'person', notes: NOTES, ask: { type: 'choice', options: ['Yes', 'No'] } });
  assert.equal(bare.error, true);
  assert.equal(bare.text, ASK_NEEDS);
  const noContext = await h.call('ag_tom', 'tasks.add', { title: 'Which certificate should I buy for signing?', for: 'person', ask: { type: 'choice', options: ['A', 'B'] } });
  assert.equal(noContext.error, true);
  assert.equal(noContext.text, ASK_NEEDS);
  const why = await h.call('ag_tom', 'tasks.add', { title: 'Which certificate should I buy for signing?', for: 'person', ask: { type: 'choice', options: ['A', 'B'], why: NOTES } });
  assert.equal(why.error, false, 'the block\'s why is context too');
  const timer = await h.call('ag_tom', 'tasks.add', { title: 'Stretch', for: 'person', ask: { type: 'timer', label: 'Stretch', duration: 'PT10M' } });
  assert.equal(timer.error, false, timer.text);
  assert.equal(h.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE title = 'Ship it?'")!.n, 0, 'nothing was made');
});
