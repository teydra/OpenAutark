// A3 (round 04.12.2026) – asks: one record, one line in a room. tasks.add {ask} posts the asker's line (question and notes,
// meta.ask naming the to-do) into the to-do's room and anchors the to-do to it; the widget stays on the row (Rebuild C), so
// the answer goes to the row, stands as the person's line there and wakes the asker as a line does; an older PC's fenced
// line still answers its row; an old message-less ask answers into its own room; an ask without what and why is refused by
// the tool and as a chat block.
// Owns: these assertions only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { ASK_NEEDS } from '../../../src/shared/blocks/catalog.ts';
import { repairNotesOf } from '../../../src/runtime/agents/repair-notes.ts';
import { uiBlocksOf } from '../../../src/shared/blocks/parse.ts';
import { blockTodo } from '../../../src/runtime/tasks/block-todo.ts';
import { todos } from '../../../src/runtime/agents/chat-out.ts';
import { TaskWatcher } from '../../../src/runtime/tasks/watch.ts';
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

test('a tool ask stands as its asker\'s line in its own room: question and notes, naming the to-do; the to-do points to it', async () => {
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
  assert.equal(line.body, `Which certificate should I buy for signing?\n\n${NOTES}`);
  assert.equal(line.meta.ask, id, 'the room draws the row\'s widget under it');
  assert.equal(uiBlocksOf(line.body).length, 0, 'no copy of the widget in the line');
  assert.equal(task.widget?.type, 'choice');
});

test('the line carries no block, so ingesting it makes nothing – one to-do, its notes whole', async () => {
  const h = setup();
  const id = String((await h.ask({ ask: { type: 'choice', options: ['Sectigo OV', 'DigiCert EV'], important: true } })).data?.taskId);
  const line = h.chats.message(h.tasks.get(id)!.messageId!)!;
  const count = () => h.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE assignee_kind = 'human'")!.n;
  todos(h.s, line);
  assert.equal(count(), 1);
  assert.equal(h.tasks.get(id)!.notes, NOTES, 'its notes stay whole (no cut to the chat block\'s 1,000 characters)');
  h.tasks.answer({ taskId: id, answer: { choice: 'Sectigo OV' }, by: HUMAN_ID });
  todos(h.s, line);
  assert.equal(count(), 1, 'an answered ask is not made again');
});

test('the person\'s answer is their line in that room, a reply to the ask, and wakes the asker as a line does (reason message)', async () => {
  const h = setup();
  const id = String((await h.ask()).data?.taskId);
  const ask = h.tasks.get(id)!;
  h.db.run('DELETE FROM wakes');
  const done = h.tasks.answer({ taskId: id, answer: { choice: 'Sectigo OV' }, by: HUMAN_ID });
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

test('an older PC\'s fenced ask line still answers the row it names', () => {
  const h = setup();
  const old = h.tasks.create({ title: 'Plug in the signing stick?', assigneeKind: 'human', createdBy: 'ag_tom', widget: { type: 'choice', id: 'stick', question: 'Plug in the signing stick?', options: ['Yes', 'No'] } as never });
  const room = h.chats.create({ agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  const line = h.chats.send({ conversationId: room.id, authorId: 'ag_tom', authorKind: 'agent', body: ui('{"type":"choice","id":"stick","question":"Plug in the signing stick?","options":["Yes","No"]}') });
  h.db.run('UPDATE tasks SET message_id = ? WHERE id = ?', [line.id, old.id]);
  assert.equal(blockTodo(h.s, line.id, 0)?.id, old.id, 'the block names its row');
  assert.equal(h.tasks.answer({ messageId: line.id, blockIndex: 0, answer: { choice: 'Yes' }, by: HUMAN_ID })?.status, 'done');
  assert.equal(h.tasks.get(old.id)!.result?.answer !== undefined, true, 'the answer is on the row');
});

test('a part\'s ask stands in its quest\'s room', async () => {
  const h = setup();
  const quest = String((await h.call('ag_tom', 'tasks.add', { title: 'Release 0.3.22', quest: 'new' })).data?.taskId);
  const id = String((await h.ask({ quest })).data?.taskId);
  const task = h.tasks.get(id)!;
  assert.equal(task.parentId, quest);
  const line = h.chats.message(task.messageId!)!;
  assert.equal(line.conversationId, quest, 'one log per task: the quest\'s room');
  assert.equal(line.taskId, id, 'the line names the part');
  assert.ok(!h.chats.messages(quest, { limit: 50 }).some((row) => row.kind === 'status' && /^Part: /.test(String(row.meta.status?.text))), 'no "Part:" line beside the asker\'s own');
});

test('an ask whose line could not be posted (no recover yet) answers into its own room and wakes its asker there', () => {
  const h = setup();
  const old = h.tasks.create({ title: 'Plug in the signing stick?', assigneeKind: 'human', createdBy: 'ag_tom', widget: { type: 'choice', question: 'Plug in the signing stick?', options: ['Yes', 'No'] } as never });
  assert.equal(old.messageId, undefined);
  h.db.run('DELETE FROM wakes');
  h.tasks.answer({ taskId: old.id, answer: { choice: 'Yes' }, by: HUMAN_ID });
  const lines = h.chats.messages(old.id, { limit: 50 }).filter((line) => line.kind === 'answer');
  assert.equal(lines.length, 1, 'the person\'s line stands in the to-do\'s room');
  assert.equal(lines[0].authorId, HUMAN_ID);
  const wake = h.wakeRows().find((row) => row.agent_id === 'ag_tom');
  assert.equal(wake?.reason, 'message');
  assert.equal(wake?.conversation_id, old.id);
});

test('recover (Q4): an open ask of an agent without a line gets it – quiet, anchored, once; a person\'s own to-do gets none', () => {
  const h = setup();
  const widget = { type: 'choice', question: 'Plug in the signing stick?', options: ['Yes', 'No'] } as never;
  const old = h.tasks.create({ title: 'Plug in the signing stick?', notes: 'The build waits for it.', assigneeKind: 'human', createdBy: 'ag_tom', widget });
  const mine = h.tasks.create({ title: 'Buy milk', assigneeKind: 'human', createdBy: HUMAN_ID });
  assert.equal(old.messageId, undefined);
  const watcher = new TaskWatcher(h.s);
  watcher.recover();
  const task = h.tasks.get(old.id)!;
  assert.ok(task.messageId, 'the ask has its line now');
  const line = h.chats.message(task.messageId!)!;
  assert.equal(line.conversationId, old.id, 'in its own room');
  assert.equal(line.authorId, 'ag_tom');
  assert.equal(line.silent, true, 'quiet: no push for an old ask');
  assert.equal(line.meta.ask, old.id);
  assert.equal(h.tasks.get(mine.id)!.messageId, undefined, 'the person\'s own to-do has no asker');
  const count = () => h.chats.messages(old.id, { limit: 50 }).length;
  const before = count();
  watcher.recover();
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

test('a chat block that would become a to-do without what and why is no to-do, and the repair note says what it lacks', () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  const bare = ui('{"type":"choice","id":"ship","question":"Ship it?","options":["Yes","No"],"todo":true}');
  const notes = repairNotesOf(`Done.\n\n${bare}`);
  assert.equal(notes.length, 1);
  assert.ok(notes[0].startsWith('[ui-error block "ship" (1st block): '), notes[0]);
  assert.ok(notes[0].includes(ASK_NEEDS));
  const line = h.chats.send({ conversationId: chat.id, authorId: 'ag_tom', authorKind: 'agent', body: `Done.\n\n${bare}` });
  todos(h.s, line);
  assert.equal(h.tasks.todos().length, 0, 'no to-do without its question and context');
  // With them: the to-do keeps its why and the message's text around it as notes.
  const body = `The release build is signed and uploaded; the store review takes a day.\n\n${ui('{"type":"choice","question":"Shall I publish 0.3.22 to the store now?","options":["Yes","No"],"todo":true,"why":"The beta testers found nothing."}')}`;
  assert.deepEqual(repairNotesOf(body), []);
  todos(h.s, h.chats.send({ conversationId: chat.id, authorId: 'ag_tom', authorKind: 'agent', body }));
  const [todo] = h.tasks.todos();
  assert.equal(todo?.title, 'Shall I publish 0.3.22 to the store now?');
  assert.equal(todo?.notes, 'The beta testers found nothing.\n\nThe release build is signed and uploaded; the store review takes a day.');
  // A quick reply (no to-do) needs nothing; inside a <chat> block the text around it is that block's own.
  assert.deepEqual(repairNotesOf(ui('{"type":"choice","question":"Tea?","options":["Yes","No"]}')), []);
  const chatBlock = `A long text outside the chat block about many other things that are not the ask.\n<chat to="${chat.id}">\n${ui('{"type":"choice","question":"Shall I publish 0.3.22 now?","options":["Yes","No"],"todo":true}')}\n</chat>`;
  assert.equal(repairNotesOf(chatBlock).length, 1, 'the text outside the block is not its context');
});

test('a <chat> tag written as code is prose for the repair notes too – the one grammar of chat-out.ts chatBlocks', () => {
  const ask = ui('{"type":"choice","question":"Shall I publish 0.3.22 now?","options":["Yes","No"],"todo":true}');
  const why = 'The release build is signed and uploaded; the store review takes a day.';
  // The ask stands in my text, so the text around it is its context – the tag shown as code opens no block.
  assert.deepEqual(repairNotesOf(`${why}\n\nA line to a chat begins with \`<chat to="ch_1">\`.\n\n${ask}`), []);
  assert.deepEqual(repairNotesOf(`${why}\n\n> \`\`\`\n> <chat to="ch_1">\n> \`\`\`\n\n${ask}`), [], 'a fence in a quote is code too');
  // A closing tag shown as code ends no block: the ask is still the block's, with the block's text as its context.
  assert.deepEqual(repairNotesOf(`<chat to="ch_1">\n${why}\n\nSuch a line ends with \`</chat>\`.\n\n${ask}\n</chat>`), []);
});
