// A3 rule 4 (round 04.12.2026): one view-model for an ask wherever it stands away from its message (shared/model/ask-view.ts)
// – question and context for both kinds (a tool ask, a chat block's to-do), never cut; an ask from before the round reads
// its widget's why; the waiting card says the whole question and its context; a card that changed comes back with the
// current one.
// Owns: these assertions only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { askView } from '../../../src/shared/model/ask-view.ts';
import { CARD_CHANGED, changedCard, waitingCards } from '../../../src/shared/model/waiting-cards.ts';
import { todos } from '../../../src/runtime/agents/chat-out.ts';
import { center, company } from '../task-center/fixture.ts';

const NOTES = 'The Windows build needs a code-signing certificate; I buy the one you pick today and sign 0.3.22 with it.';

function setup() {
  const h = center();
  company(h);
  const names = { nameOf: (id: string) => h.org.get(id)?.name ?? id, titleOf: (id: string) => h.tasks.get(id)?.title };
  return { ...h, names };
}

test('a tool ask: the title is the question, the notes the context, who asks, the quest it is about, its block and its line', async () => {
  const h = setup();
  const quest = String((await h.call('ag_tom', 'tasks.add', { title: 'Release 0.3.22', quest: 'new' })).data?.taskId);
  const id = String((await h.call('ag_tom', 'tasks.add', { title: 'Which certificate should I buy for signing?', for: 'person', quest, notes: NOTES, ask: { type: 'choice', options: ['Sectigo OV', 'DigiCert EV'] } })).data?.taskId);
  const task = h.tasks.get(id)!;
  const view = askView(task, h.names);
  assert.equal(view.taskId, id);
  assert.equal(view.question, 'Which certificate should I buy for signing?');
  assert.equal(view.context, NOTES);
  assert.equal(view.from, 'Tom');
  assert.equal(view.fromId, 'ag_tom');
  assert.deepEqual(view.about, { id: quest, title: 'Release 0.3.22' });
  assert.equal(view.block?.type, 'choice');
  assert.equal(view.since, task.createdAt);
  assert.deepEqual(view.line, { conversationId: quest, messageId: task.messageId });
});

test('a chat block\'s to-do: its question whole (past the cut title) and the message\'s text with its why as context', () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_lea'], createdBy: HUMAN_ID });
  const question = `Shall I move the shop to the new host now, ${'with every product page, the checkout and the newsletter forms, '.repeat(2)}tonight?`;
  assert.ok(question.length > 120);
  const block = JSON.stringify({ type: 'choice', question, options: ['Yes', 'Later'], todo: true, why: 'The old host ends on Friday.' });
  todos(h.s, h.chats.send({ conversationId: chat.id, authorId: 'ag_lea', authorKind: 'agent', body: `The new host is paid and tested with a copy of the shop.\n\n\`\`\`ui\n${block}\n\`\`\`` }));
  const [todo] = h.tasks.todos();
  assert.ok(todo.title.endsWith('…'), 'the row\'s title is cut');
  const view = askView(todo, h.names);
  assert.equal(view.question, question, 'the view never cuts it');
  assert.equal(view.context, 'The old host ends on Friday.\n\nThe new host is paid and tested with a copy of the shop.');
  assert.equal(view.from, 'Lea');
  assert.equal(view.about, undefined);
  assert.equal(view.line?.conversationId, chat.id);
});

test('an ask from before the round: no notes – its widget\'s why is the context; a confirm\'s cut title reads its instructions whole', () => {
  const h = setup();
  const old = h.tasks.create({ title: 'Approve?', assigneeKind: 'human', createdBy: 'ag_tom', widget: { type: 'choice', question: 'May I post the launch video on Friday?', options: ['Yes', 'No'], why: 'The edit is final.' } as never });
  assert.deepEqual([askView(old, h.names).question, askView(old, h.names).context], ['May I post the launch video on Friday?', 'The edit is final.']);
  const instructions = `Log in to the bank portal and confirm the transfer to the printer, ${'then download the receipt and keep it, '.repeat(3)}done.`;
  const confirm = h.tasks.create({ title: `${instructions.slice(0, 119)}…`, assigneeKind: 'human', createdBy: 'ag_tom', widget: { type: 'confirm', instructions } as never });
  assert.equal(askView(confirm, h.names).question, instructions);
  assert.equal(askView(confirm, h.names).context, '');
});

test('the waiting card says the whole question and its context; a stale card comes back with the current one', async () => {
  const h = setup();
  const id = String((await h.call('ag_tom', 'tasks.add', { title: 'Which certificate should I buy for signing?', for: 'person', notes: NOTES, ask: { type: 'choice', options: ['Sectigo OV', 'DigiCert EV'] } })).data?.taskId);
  const waiter = h.tasks.create({ title: 'Sign the build', createdBy: 'ag_lea', assigneeId: 'ag_lea' });
  h.tasks.update(waiter.id, { status: 'waiting', waitingOn: { on: 'task', ids: [id], why: 'Waits for the certificate' } }, 'ag_lea');
  const all = () => h.tasks.list({ status: ['open', 'waiting'], includeSteps: true });
  const [card] = waitingCards(all(), h.clock.now());
  assert.equal(card.question, 'Which certificate should I buy for signing?');
  assert.equal(card.context, NOTES);
  // Meanwhile Lea's question changed: the old card's answer arrives with the card that stands now.
  h.tasks.update(waiter.id, { status: 'waiting', waitingOn: { on: 'who', who: HUMAN_ID, why: 'Lea: Is the signing stick plugged in? I sign tonight.' } }, 'ag_lea');
  let caught: unknown;
  try { h.tasks.answerCard({ ids: card.taskIds, choice: 'Sectigo OV' }, HUMAN_ID); } catch (error) { caught = error; }
  assert.equal((caught as Error)?.message, CARD_CHANGED);
  const current = changedCard(caught);
  assert.ok(current, 'the conflict carries the current card');
  assert.deepEqual(current!.taskIds, [waiter.id]);
  assert.equal(current!.question, 'Is the signing stick plugged in?');
  assert.equal(current!.context, 'I sign tonight.');
  assert.equal(h.tasks.get(id)?.status, 'open', 'nothing was answered');
  assert.equal(changedCard(new Error('other')), undefined);
});
