// One source for what a chat shows (Einfach-Runde 29.11.2026, src/ui/lib/store.ts): the summary's newest line (`last`, whole)
// is put into that chat's line list – by an event (upsertChat) and by the connection's load (loadAll) – and every preview is
// read from the list (newestLine → rowPreview): the conversations signal keeps no copy of the line. A list this device already
// holds is caught up only where its newest line is missing; a line on its way (state 'sending') stands after the stored lines,
// survives the PC's page and this device's copy, and is replaced by the PC's row with its id.
// Owns: these assertions only. Never: a real socket or runtime (rpc.call is a fake).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effect } from '@preact/signals';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { rowPreview } from '../../../src/ui/chat/row-preview.ts';
import {
  conversationMap, conversations, dropMessage, loadAll, loadMessages, messages, messagesFor, newestLine, putMessage, restoreList, route, upsertChat,
} from '../../../src/ui/lib/store.ts';

const line = (conversationId: string, id: string, seq: number, extra: Partial<Message> = {}): Message => ({
  id, conversationId, seq, authorId: 'ag_mira', authorKind: 'agent', kind: 'text', body: id, attachments: [], mentions: [],
  priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: 1000 + seq, ...extra,
});
const sending = (conversationId: string, id: string, body: string): Message =>
  line(conversationId, id, 0, { authorId: 'human', authorKind: 'human', body, state: 'sending' });
const ids = (conversationId: string) => messagesFor(conversationId).peek().map((message) => message.id);
const summary = (id: string, last?: Message): ConversationSummary => ({
  id, title: id, members: [{ memberId: 'human', kind: 'human' }, { memberId: 'ag_mira', kind: 'agent' }], settings: {}, createdAt: 0, unread: 0, working: [],
  ...(last ? { last } : {}),
} as unknown as ConversationSummary);
const nameOf = (id: string) => (id === 'ag_mira' ? 'Mira' : undefined);

test('a summary\'s last lands in the chat\'s list, the row keeps no copy, and the preview is read from the list', () => {
  conversations.value = [];
  const kept = upsertChat(summary('ch_src', line('ch_src', 'm1', 1, { body: 'Draft is ready' })));
  assert.equal('last' in kept, false, 'the returned row has no line');
  assert.equal('last' in conversationMap.value.get('ch_src')!, false, 'no second copy of the line in the conversations signal');
  assert.deepEqual(ids('ch_src'), ['m1'], 'the line is the list\'s');
  assert.equal(rowPreview(conversationMap.value.get('ch_src')!, nameOf), 'Draft is ready');

  putMessage(line('ch_src', 'm2', 2, { body: 'newer line' }), true); // an event
  assert.equal(rowPreview(conversationMap.value.get('ch_src')!, nameOf), 'newer line', 'a line that came since is the preview');
  putMessage(line('ch_src', 'm3', 3, { body: 'quiet', silent: true }));
  assert.equal(newestLine('ch_src')?.id, 'm2', 'a silent line is no preview');
  dropMessage('ch_src', 'm2');
  assert.equal(rowPreview(conversationMap.value.get('ch_src')!, nameOf), 'Draft is ready', 'the newest line removed: the one before is the preview');

  upsertChat(summary('ch_src', line('ch_src', 'm1', 1, { body: 'edited' })));
  assert.equal(messagesFor('ch_src').peek().find((message) => message.id === 'm1')?.body, 'edited', 'a changed last replaces the line, not doubles it');
  assert.equal(newestLine('ch_none'), undefined, 'a chat without a list has no preview');
});

test('a silent message is the preview only while no number counts a line before it', () => {
  conversations.value = [];
  const kept = upsertChat({
    ...summary('ch_note', line('ch_note', 'm1', 1, { body: 'Which logo shall I take?' })),
    note: line('ch_note', 'm2', 2, { body: 'The photos are cut to size. The rest comes later.', silent: true, meta: { level: 'quiet' } }),
  });
  assert.equal('note' in kept || 'last' in kept, false, 'no row keeps a copy of a line');
  assert.deepEqual(ids('ch_note'), ['m1', 'm2']);
  assert.equal(newestLine('ch_note')?.id, 'm1', 'time and place stay with the line before the note');
  const shown = (more: Partial<ConversationSummary>) => rowPreview({ ...conversationMap.value.get('ch_note')!, ...more }, nameOf);
  assert.equal(shown({ unread: 0 }), 'The photos are cut to size.');
  assert.equal(shown({ unread: 1 }), 'Which logo shall I take?', 'the number\'s own line stands beside it');
  assert.equal(shown({ unread: 1, finished: true }), 'The photos are cut to size.', 'the green sign counts nothing');
});

test('a row whose chat gets its first line later hears of it (the preview is reactive for a chat without a list)', () => {
  conversations.value = [summary('ch_late')];
  let seen: string | undefined;
  // newestLine reads the list through signals: a reader that ran before the list existed runs again
  const stop = effect(() => { seen = newestLine('ch_late')?.body; });
  assert.equal(seen, undefined);
  upsertChat(summary('ch_late', line('ch_late', 'm1', 1, { body: 'first' })));
  assert.equal(seen, 'first');
  stop();
});

test('a line on its way stands after the stored lines, is the preview, survives the PC\'s page and the device\'s copy, and the PC\'s row replaces it', async () => {
  (rpc as unknown as { call: unknown }).call = async () => [line('ch_way', 'm1', 5)];
  await loadMessages('ch_way'); // the list is the PC's of this connection: a line that comes asks for no page
  putMessage(sending('ch_way', 'msg_mine', 'on my way'), true);
  assert.deepEqual(ids('ch_way'), ['m1', 'msg_mine']);
  assert.equal(messagesFor('ch_way').peek()[1].seq, 5, 'at the newest stored seq: no reader of the newest seq sees it');
  assert.equal(newestLine('ch_way')?.body, 'on my way');
  putMessage(line('ch_way', 'm2', 6)); // another line arrives meanwhile
  assert.deepEqual(ids('ch_way'), ['m1', 'm2', 'msg_mine'], 'it stays last');

  (rpc as unknown as { call: unknown }).call = async () => [line('ch_way', 'm1', 5), line('ch_way', 'm2', 6), line('ch_way', 'm3', 7)];
  await loadMessages('ch_way');
  assert.deepEqual(ids('ch_way'), ['m1', 'm2', 'm3', 'msg_mine'], 'the PC\'s page does not take the line away');
  assert.equal(messagesFor('ch_way').peek().at(-1)!.seq, 7);

  (rpc as unknown as { call: unknown }).call = async () => [line('ch_way', 'm3', 7), { ...line('ch_way', 'msg_mine', 8), authorId: 'human', authorKind: 'human', body: 'stored' }];
  await loadMessages('ch_way');
  assert.deepEqual(ids('ch_way'), ['m3', 'msg_mine'], 'a page that holds the line\'s id is its row: one line');
  assert.equal(messagesFor('ch_way').peek()[1].state, 'final');

  putMessage(sending('ch_copy', 'msg_only', 'before the copy came'), true); // the outbox's line is put back first, the device's copy comes second
  assert.equal(messagesFor('ch_copy').peek()[0].seq, 0);
  restoreList('ch_copy', [line('ch_copy', 'c1', 3), line('ch_copy', 'c2', 4)]);
  assert.deepEqual(ids('ch_copy'), ['c1', 'c2', 'msg_only'], 'the copy fills the list and keeps the line after it');
  assert.equal(messages.has('ch_none'), false);
});

test('loadAll puts each chat\'s last into its list, and asks for a page only where the list lacks the newest line', async () => {
  conversations.value = [];
  route.value = { view: 'tasks' };
  messagesFor('ch_have').value = [line('ch_have', 'h1', 1), line('ch_have', 'h2', 2)]; // a list this device holds, newest line included
  messagesFor('ch_behind').value = [line('ch_behind', 'b1', 1)]; // a list from an earlier connection, missing the newest line
  const asked: string[] = [];
  (rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
    if (method === 'chats.list') {
      return [summary('ch_have', line('ch_have', 'h2', 2)), summary('ch_behind', line('ch_behind', 'b9', 9)), summary('ch_new', line('ch_new', 'n1', 1))];
    }
    if (method === 'messages.list') { asked.push(String(params.conversationId)); return [line('ch_behind', 'b1', 1), line('ch_behind', 'b9', 9)]; }
    if (method === 'settings.get') return {};
    if (method === 'ui.state') return { drafts: {} };
    return [];
  };
  await loadAll();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(conversations.value.map((chat) => 'last' in chat), [false, false, false], 'no row keeps a line');
  assert.deepEqual(ids('ch_new'), ['n1'], 'a chat with no list gets one from its last');
  assert.deepEqual(ids('ch_have'), ['h1', 'h2']);
  assert.deepEqual(ids('ch_behind'), ['b1', 'b9']);
  assert.deepEqual(asked, ['ch_behind'], 'only the list that lacked the newest line asked for its page');
  assert.equal(newestLine('ch_new')?.body, 'n1');
});
