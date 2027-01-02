import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from './harness.ts';
import { chatTitleFor } from '../../../src/runtime/chat/titles.ts';
import { messageIdFor } from '../../../src/runtime/chat/message-repo.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_mara', 'Mara', { mode: 'manager' }));
  h.org.add(agent('ag_tom', 'Tom', { managerId: 'ag_mara' }));
  h.org.add(agent('ag_lea', 'Lea Sophie', { managerId: 'ag_mara' }));
  return h;
}

test('send: per-conversation monotonic seq, ordering across chats, events, preview, unread', () => {
  const h = setup();
  const a = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  const b = h.chats.create({ agentIds: ['ag_lea'], createdBy: 'human' });
  const seqs: number[] = [];
  for (let i = 0; i < 5; i++) {
    seqs.push(h.chats.send({ conversationId: a.id, body: `hi ${i}`, authorId: 'human' }).seq);
    h.chats.send({ conversationId: b.id, body: `other ${i}`, authorId: 'human' });
  }
  assert.deepEqual(seqs, [1, 2, 3, 4, 5]);
  assert.equal(h.chats.get(b.id)!.lastSeq, 5);
  // Agent replies → unread for the human; status lines and own messages do not count.
  h.clock.advance(1000);
  h.chats.send({ conversationId: a.id, body: 'Reply **one**\nsecond line', authorId: 'ag_tom' });
  h.chats.status(a.id, { type: 'note', text: 'Switched model' });
  const summary = h.chats.summary(a.id);
  assert.equal(summary.unread, 1);
  assert.equal(summary.last?.body, 'Reply **one**\nsecond line', 'the newest row whole, as messages.list returns it – no excerpt');
  assert.equal(summary.last?.authorId, 'ag_tom');
  h.chats.markRead(a.id, 'human', 7);
  assert.equal(h.chats.summary(a.id).unread, 0);
  // Human writing marks the chat read.
  h.chats.send({ conversationId: a.id, body: 'thanks', authorId: 'ag_tom' });
  h.chats.send({ conversationId: a.id, body: 'ok', authorId: 'human' });
  assert.equal(h.chats.summary(a.id).unread, 0);
  assert.ok(h.of('message.created').length >= 13);
});

test('send: the same clientId again returns the same message without new events', () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  const first = h.chats.send({ conversationId: chat.id, body: 'once', authorId: 'human', clientId: 'c1' });
  const created = h.of('message.created').length;
  const again = h.chats.send({ conversationId: chat.id, body: 'once', authorId: 'human', clientId: 'c1' });
  assert.equal(again.id, first.id);
  assert.equal(h.of('message.created').length, created);
  assert.equal(h.chats.messages(chat.id).length, 1);
  assert.equal(h.wakeRows().length, 1);
});

test('send: a message id that names another chat\'s or author\'s message is refused, never handed back', () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  const second = h.chats.create({ title: 'Other', agentIds: ['ag_tom'], createdBy: 'human' });
  const made = 'msg_0000000000zzzzzzzz';
  h.chats.send({ conversationId: chat.id, body: 'mine', authorId: 'human', clientId: made });
  assert.throws(() => h.chats.send({ conversationId: second.id, body: 'x', authorId: 'human', clientId: made }), /another message/);
  assert.throws(() => h.chats.send({ conversationId: chat.id, body: 'x', authorId: 'ag_tom', clientId: made }), /another message/);
  assert.equal(h.chats.messages(chat.id).length, 1);
});

test('send: non-member agents cannot post; human joins agent-only rooms when writing', () => {
  const h = setup();
  const room = h.chats.create({ title: 'Team', agentIds: ['ag_tom', 'ag_lea'], createdBy: 'ag_tom', humans: false });
  assert.throws(() => h.chats.send({ conversationId: room.id, body: 'x', authorId: 'ag_mara' }), /Only members/);
  assert.equal(h.chats.list().some(c => c.id === room.id), false, 'agent-only rooms are hidden by default');
  assert.equal(h.chats.list({ includeHidden: true }).some(c => c.id === room.id), true);
  h.chats.send({ conversationId: room.id, body: 'I am here', authorId: 'human' });
  assert.ok(h.chats.members(room.id).some(m => m.memberId === 'human'));
});

test('members: add/remove posts quiet status lines; lead is reassigned when removed', () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.chats.setMembers(chat.id, { add: ['ag_mara', 'ag_lea'] }, 'human');
  let lines = h.chats.messages(chat.id).filter(m => m.kind === 'status');
  assert.deepEqual(lines.map(l => l.body), ['Added Mara', 'Added Lea Sophie']);
  assert.ok(lines.every(l => l.silent));
  assert.equal(h.chats.summary(chat.id).unread, 0);
  assert.equal(h.chats.lead(chat.id), 'ag_tom');
  h.chats.setMembers(chat.id, { remove: ['ag_tom'] }, 'human');
  assert.equal(h.chats.lead(chat.id), 'ag_mara');
  lines = h.chats.messages(chat.id).filter(m => m.kind === 'status');
  assert.equal(lines.at(-1)!.body, 'Removed Tom');
  // Re-adding works and keeps history authors.
  h.chats.setMembers(chat.id, { add: ['ag_tom'], lead: 'ag_tom' }, 'human');
  assert.equal(h.chats.lead(chat.id), 'ag_tom');
});

test('chats.send: an agent who left a chat posts nothing there – the rule of its run answers and <chat to> blocks', () => {
  const h = setup();
  const chat = h.chats.create({ title: 'Launch', agentIds: ['ag_tom', 'ag_mara'], createdBy: 'human' });
  h.chats.send({ conversationId: chat.id, body: 'Still here', authorId: 'ag_tom', authorKind: 'agent' });
  h.chats.setMembers(chat.id, { remove: ['ag_tom'] }, 'ag_tom');
  assert.throws(() => h.chats.send({ conversationId: chat.id, body: 'After leaving', authorId: 'ag_tom', authorKind: 'agent' }), /Only members can post/);
  assert.throws(() => h.chats.postAgentMessage(chat.id, 'ag_tom', 'run_1', { body: 'After leaving' }), /Only members can post/);
  assert.equal(h.chats.messages(chat.id).filter((m) => m.authorId === 'ag_tom' && m.kind === 'text').length, 1);
});

test('search: German folding (ß/umlauts/case), bm25 order, snippet from the original text', () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.chats.send({ conversationId: chat.id, body: 'Die Straße zum Büro ist gesperrt, bitte Umweg über die Brücke nehmen.', authorId: 'human' });
  h.chats.send({ conversationId: chat.id, body: 'Ganz anderes Thema', authorId: 'ag_tom' });
  const hits = h.chats.search('strasse buro');
  assert.equal(hits.length, 1);
  assert.match(hits[0].snippet, /Straße zum Büro/);
  assert.equal(h.chats.search('BRÜCK').length, 1, 'prefix + case + diacritics');
  assert.equal(h.chats.search('"; DROP TABLE messages; --').length, 0, 'operators are neutralized');
  assert.equal(h.chats.search('thema', { memberId: 'ag_lea' }).length, 0);
  const edited = h.chats.messages(chat.id)[1];
  h.chats.edit(edited.id, 'Neues Thema Kaffee', 'ag_tom');
  assert.equal(h.chats.search('kaffee').length, 1);
  h.chats.removeMessage(edited.id, 'human');
  assert.equal(h.chats.search('kaffee').length, 0);
});

test('drafts, pin, archive, remove, list search', () => {
  const h = setup();
  const chat = h.chats.create({ title: 'Büro Umzug', agentIds: ['ag_tom'], createdBy: 'human' });
  h.chats.saveDraft(chat.id, 'half typed');
  assert.equal(h.chats.draft(chat.id)?.text, 'half typed');
  assert.equal(h.chats.summary(chat.id).draft, 'half typed');
  h.chats.saveDraft(chat.id, '');
  assert.equal(h.chats.draft(chat.id), undefined);
  assert.equal(h.chats.list({ search: 'buro' }).length, 1);
  assert.equal(h.chats.list({ search: 'tom' }).length, 1, 'member names are searchable');
  assert.equal(h.chats.list({ search: 'nothing' }).length, 0);
  h.chats.archive(chat.id);
  assert.equal(h.chats.list().length, 0);
  h.chats.remove(chat.id);
  assert.equal(h.chats.get(chat.id), undefined);
  assert.equal(h.of('conversation.removed').length, 1);
});
