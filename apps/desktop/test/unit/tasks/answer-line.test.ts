// B-076 (owner 05.11.2026: "das ist nicht eine Entscheidung, das ist einfach nur der Button-Klick"): a click on an ask
// block is the person's own line. In the chat it appears once – their message with the picked option's text in full,
// a reply to the asking message, no "Done: <question>" line beside it; the agent that asked is woken once, as for a
// typed line (on the open task the to-do is a step of), and reads that line like any other – no [ui-answer] tag or
// note, no "[task …]" of the to-do, no second word about the step. A block without a to-do ("todo": false) reads
// the same; a form answers in "Label: value" lines.
// Owns: these assertions only. Never: real engines, timers or the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMessages } from '../../../src/runtime/context/render.ts';
import { uiBlocksOf } from '../../../src/shared/blocks/parse.ts';
import { answerText, bringsWork } from '../../../src/shared/blocks/answer-text.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent, harness } from '../chat/harness.ts';

/** A3 rule 3 (04.12.2026): an ask that becomes a to-do says what it is about. */
const WHY = 'Danach richte ich die Werkzeuge für deine Arbeit ein.';
const LONG = 'Voller Zugriff: ich öffne, installiere und richte auf diesem PC alles ein, was die Arbeit braucht';

function setup() {
  const h = harness();
  h.org.add(agent('ag_konrad', 'Konrad'));
  const chat = h.chats.create({ title: 'Start', agentIds: ['ag_konrad'], createdBy: HUMAN_ID });
  /** Konrad posts `body` (on `taskId`) and its ask blocks become to-dos. */
  const ask = (body: string, taskId?: string) => {
    const message = h.chats.send({ conversationId: chat.id, body, authorId: 'ag_konrad', authorKind: 'agent', ...(taskId ? { taskId } : {}) });
    const blocks = uiBlocksOf(body);
    const todos = h.tasks.ingestBlocks(message, blocks.map((item) => item.block), blocks.map((item) => item.index));
    return { message, todos };
  };
  const render = (afterSeq: number) => renderMessages({ services: h.services, agentId: 'ag_konrad', humanName: 'Alex', zone: 'UTC', now: h.clock.now() },
    h.chats.messages(chat.id, { afterSeq }), { images: false }).lines.join('\n');
  return { ...h, chat, ask, render };
}

test('a click on a choice: the person\'s line in full as a reply, no "Done:" line, one wake on the task, read like a typed line', () => {
  const h = setup();
  const work = h.tasks.create({ conversationId: h.chat.id, title: 'Set up this PC', assigneeKind: 'agent', assigneeId: 'ag_konrad', createdBy: HUMAN_ID });
  const block = JSON.stringify({ type: 'choice', important: true, id: 'zugang', question: 'Wie weit darf ich auf diesem PC gehen?', options: [LONG, 'Nur lesen'], why: WHY });
  const { message, todos: [todo] } = h.ask(`Hallo, eine Frage:\n\`\`\`ui\n${block}\n\`\`\``, work.id);
  assert.equal(todo.parentId, work.id, 'the to-do is a step of the open task');
  h.db.run('DELETE FROM wakes');

  h.tasks.answer({ messageId: message.id, blockIndex: 0, answer: { choice: LONG }, by: HUMAN_ID });
  const after = h.chats.messages(h.chat.id, { afterSeq: message.seq });
  assert.deepEqual(after.map((item) => [item.kind, item.authorId, item.body, item.replyTo]), [['answer', HUMAN_ID, LONG, message.id]], 'one line, nothing beside it');
  assert.equal(after[0].meta.answer?.summary, LONG, 'the block\'s receipt has the text too, uncut');
  assert.equal(h.tasks.get(todo.id)?.status, 'done', 'the to-do behind the ask completes quietly');

  const wakes = h.wakeRows().filter((row) => row.agent_id === 'ag_konrad');
  assert.deepEqual(wakes.map((row) => [row.reason, row.conversation_id, row.task_id, row.note]), [['message', h.chat.id, work.id, null]], 'once, as for a typed line');

  const seen = h.render(message.seq);
  // Review fix: the line names the ask it answers (two asks in one message stay apart).
  assert.match(seen, /^\[[^\]]+ · Alex \(CEO\) · [^\]]+\] \(answer to my ask "Wie weit darf ich auf diesem PC gehen\?"\)\nVoller Zugriff: ich öffne, installiere und richte auf diesem PC alles ein, was die Arbeit braucht$/);
  assert.doesNotMatch(seen, /ui-answer|Chose|\[task |Done:/);
});

test('review fixes: two asks in one message are told apart; a typed secret never shows; a person who left the chat still reaches the agent', () => {
  const h = setup();
  const one = JSON.stringify({ type: 'choice', important: true, id: 'zugang', question: 'Wie weit darf ich gehen?', options: ['Ganz', 'Wenig'], why: WHY });
  const two = JSON.stringify({ type: 'choice', important: true, id: 'zuerst', question: 'Was mache ich zuerst?', options: ['Buch', 'Website'], why: WHY });
  const { message } = h.ask(`Zwei Fragen:\n\`\`\`ui\n${one}\n\`\`\`\n\`\`\`ui\n${two}\n\`\`\``);
  h.tasks.answer({ messageId: message.id, blockIndex: 1, answer: { choice: 'Buch' }, by: HUMAN_ID });
  const seen = h.render(message.seq);
  assert.match(seen, /\(answer to my ask "Was mache ich zuerst\?"\)\nBuch/, seen);
  assert.doesNotMatch(seen, /Wie weit darf ich gehen/, 'the other ask is not quoted');

  // An answer with no asking message (a to-do on a task) still names its ask.
  const loose = h.chats.send({ conversationId: h.chat.id, body: 'Approved', kind: 'answer', authorId: HUMAN_ID, authorKind: 'human', meta: { answer: { blockKey: 'task_x', summary: 'Approved', question: 'Domain kaufen?' } } });
  assert.match(h.render(loose.seq - 1), /\(answer to the ask "Domain kaufen\?"\)\nApproved/);

  const form = { type: 'form', fields: [{ name: 'key', label: 'API key', kind: 'secret' }] };
  assert.equal(answerText(form, { values: { key: 'sk-live-typed' } }), 'API key: saved', 'the optimistic receipt never prints a typed secret');

  const gone = h.ask(`Noch eine:\n\`\`\`ui\n${JSON.stringify({ type: 'choice', important: true, id: 'spaeter', question: 'Heute oder morgen?', options: ['Heute', 'Morgen'], why: WHY })}\n\`\`\``);
  h.db.run('DELETE FROM wakes');
  const send = h.chats.send.bind(h.chats);
  h.chats.send = () => { throw new Error('not a member'); };
  try { h.tasks.answer({ messageId: gone.message.id, blockIndex: 0, answer: { choice: 'Morgen' }, by: HUMAN_ID }); } finally { h.chats.send = send; }
  const wakes = h.wakeRows().filter((row) => row.agent_id === 'ag_konrad');
  assert.equal(wakes.length, 1, 'woken once');
  assert.equal(wakes[0].reason, 'answer');
  assert.match(String(wakes[0].note), /Reply to my to-do "Heute oder morgen\?":\nMorgen/);
});

test('3.1.32: a form filled in after its agent ended the ask still reaches the agent; a late click adds no line and wakes nobody', () => {
  const h = setup();
  const form = { type: 'form', important: true, id: 'firma', title: 'Wie heißt die Firma, für die ich arbeite?', why: WHY, fields: [{ name: 'name', label: 'Firmenname' }, { name: 'news', label: 'Newsletter', kind: 'toggle' }] };
  const pick = { type: 'choice', important: true, id: 'zugang', question: 'Wie weit darf ich gehen?', options: ['Ganz', 'Wenig'], why: WHY };
  const { message, todos } = h.ask(`Zwei Dinge:\n${[form, pick].map((block) => `\`\`\`ui\n${JSON.stringify(block)}\n\`\`\``).join('\n')}`);
  for (const todo of todos) h.tasks.finish(todo.id, { status: 'done', summary: 'Steht auf der Website' }, 'ag_konrad');
  const since = h.chats.messages(h.chat.id, { limit: 50 }).at(-1)!.seq;
  const lines = () => h.chats.messages(h.chat.id, { afterSeq: since }).map((item) => [item.kind, item.authorId, item.body, item.replyTo]);
  const wakes = () => h.wakeRows().filter((row) => row.agent_id === 'ag_konrad').map((row) => row.reason);
  h.db.run('DELETE FROM wakes');

  h.tasks.answer({ messageId: message.id, blockIndex: 1, answer: { choice: 'Ganz' }, by: HUMAN_ID });
  h.tasks.answer({ messageId: message.id, blockIndex: 0, answer: { values: { name: ' ', news: false } }, by: HUMAN_ID });
  assert.deepEqual([lines(), wakes()], [[], []], 'a click and an empty form');

  const stands = h.tasks.answer({ messageId: message.id, blockIndex: 0, answer: { values: { name: 'Teydra', news: false } }, by: HUMAN_ID });
  assert.equal(stands?.result?.summary, 'Steht auf der Website', 'the to-do stays as its agent ended it');
  assert.deepEqual(lines(), [['answer', HUMAN_ID, 'Firmenname: Teydra\nNewsletter: no', message.id]]);
  assert.deepEqual(wakes(), ['message']);
});

test('3.1.32: what counts as made by the person: typed words, files, a filled form, an app\'s data; not a click', () => {
  const made: Array<[string, unknown]> = [['choice', { choice: 'A', note: 'but not today' }], ['choice', { other: 'Neither' }], ['record', { file: 'f1' }], ['upload', { files: ['f1'] }], ['form', { values: { n: 0 } }], ['app', { done: true, score: 3 }]];
  const clicks: Array<[string, unknown]> = [['choice', { choice: 'A' }], ['confirm', { done: true }], ['confirm', undefined], ['checklist', { checked: ['a'] }], ['upload', { files: [] }], ['form', { values: { n: '' } }], ['app', { done: true }], ['app', { done: true, manual: true, note: 'Marked done by hand (not finished in the app)' }]];
  for (const [type, answer] of made) assert.equal(bringsWork({ type }, answer), true, `${type} ${JSON.stringify(answer)}`);
  for (const [type, answer] of clicks) assert.equal(bringsWork({ type }, answer), false, `${type} ${JSON.stringify(answer)}`);
});

test('a block without a to-do ("todo": false) and a form read as the person\'s line too', () => {
  const h = setup();
  const inline = JSON.stringify({ type: 'choice', question: 'Welches Buch zuerst?', todo: false, options: [{ label: 'Buch „Vom Modell zum Produkt“', value: 'modell' }, { label: 'Kurs', value: 'kurs' }] });
  const form = JSON.stringify({ type: 'form', important: true, id: 'firma', title: 'Wie heißt die Firma, für die ich arbeite?', why: WHY, fields: [{ name: 'name', label: 'Firmenname' }, { name: 'seats', label: 'Plätze', kind: 'number' }, { name: 'news', label: 'Newsletter', kind: 'toggle' }] });
  const { message, todos } = h.ask(`Zwei Dinge:\n\`\`\`ui\n${inline}\n\`\`\`\n\`\`\`ui\n${form}\n\`\`\``);
  assert.equal(todos.length, 1, 'only the form is a to-do');
  h.tasks.answer({ messageId: message.id, blockIndex: 0, answer: { choice: 'modell' }, by: HUMAN_ID });
  h.tasks.answer({ messageId: message.id, blockIndex: 1, answer: { values: { name: 'Teydra', seats: 3, news: true } }, by: HUMAN_ID });
  const lines = h.chats.messages(h.chat.id, { afterSeq: message.seq });
  assert.deepEqual(lines.map((item) => [item.kind, item.body]), [
    ['answer', 'Buch „Vom Modell zum Produkt“'],
    ['answer', 'Firmenname: Teydra\nPlätze: 3\nNewsletter: yes'],
  ]);
  assert.deepEqual(h.wakeRows().filter((row) => row.agent_id === 'ag_konrad' && row.reason !== 'task').map((row) => [row.reason, row.note]), [['message', null]], 'two lines of one chat: one wake');
});
