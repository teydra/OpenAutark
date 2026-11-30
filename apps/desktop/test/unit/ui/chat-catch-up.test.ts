// Owner 27.11.2026: "I see the first characters of an agent's new message in the list, but the chat opens without it and
// it takes very long". The page hears message events only for the open chat (chat:<id>), the list's preview comes with
// the chat's summary – so a chat of the list whose summary says it has a line this page does not hold asks for its
// newest lines at once (lib/store.ts catchUp), and the chat opens with that line; the open's load then fills in behind
// what is shown without blanking it (takeNewest). Owner 28.11.2026: the same for the open chat – "the list shows the start
// of my message from the phone, the open chat does not": its line event was lost (a reconnect), the summary came. Chats
// of the main list and the open chat, one ask per chat at a time, again when the summary moved on meanwhile, not again
// for a lastSeq an ask already covered.
// Owns: these assertions only (rpc is a fake). Never: a real socket or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';

const asked: Array<{ conversationId: string; limit?: number }> = [];
let answer: (params: { conversationId: string; limit?: number }) => Message[] = () => [];
let hold: Promise<void> = Promise.resolve();
(rpc as unknown as { onOpen: unknown }).onOpen = () => () => undefined;
(rpc as unknown as { call: unknown }).call = async (method: string, params: { conversationId: string; limit?: number }) => {
  if (method !== 'messages.list') return { ok: true };
  asked.push(params);
  const page = answer(params); // what the PC holds when the ask arrives
  await hold;
  return page;
};
rpc.status.value = 'open';
const { catchUp, conversations, messagesFor, route, takeNewest } = await import('../../../src/ui/lib/store.ts');

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const line = (chat: string, seq: number, body = `#${seq}`) => ({
  id: `${chat}_${seq}`, conversationId: chat, seq, authorId: 'ag_tom', authorKind: 'agent', kind: 'text', body, attachments: [], mentions: [],
  priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: seq,
}) as Message;
const summary = (id: string, lastSeq: number, extra: Partial<ConversationSummary> = {}) => ({
  id, title: id, titleNamed: true, createdBy: 'human', pinned: false, settings: {}, lastSeq, createdAt: 1, updatedAt: 1,
  members: [{ conversationId: id, memberId: 'human', kind: 'human', role: 'owner', joinedAt: 1, readSeq: 0 }],
  unread: 1, working: [], openTasks: 0, lastPreview: { authorId: 'ag_tom', text: `#${lastSeq}`, at: lastSeq }, ...extra,
}) as unknown as ConversationSummary;

test('a chat whose preview shows a line this page does not hold: its newest lines are asked at once and are there before it opens', async () => {
  asked.length = 0;
  answer = ({ conversationId }) => [line(conversationId, 4), line(conversationId, 5, 'Here is the plan')];
  const chat = summary('cv_a', 5);
  conversations.value = [chat];
  catchUp(chat);
  catchUp(chat); // a second summary while the first ask runs: one ask
  assert.deepEqual(asked, [{ conversationId: 'cv_a', limit: 20 }]);
  await flush();
  const held = messagesFor('cv_a').value;
  assert.equal(held[held.length - 1].body, 'Here is the plan', 'the chat holds the line its preview shows');
  catchUp(chat);
  assert.equal(asked.length, 1, 'nothing new: no ask');
});

test('the summary moved on while the ask ran: it is asked again once; a chat outside the main list or a closed socket is not asked', async () => {
  asked.length = 0;
  let release!: () => void;
  hold = new Promise((resolve) => { release = resolve; });
  answer = ({ conversationId }) => [line(conversationId, 1)];
  const chat = summary('cv_b', 1);
  conversations.value = [chat];
  catchUp(chat);
  conversations.value = [summary('cv_b', 2)]; // one more line came meanwhile
  answer = ({ conversationId }) => [line(conversationId, 1), line(conversationId, 2)];
  release();
  await flush();
  await flush();
  assert.equal(asked.length, 2, 'asked again for the line that came meanwhile');
  await flush();
  assert.deepEqual(messagesFor('cv_b').value.map((message) => message.seq), [1, 2]);
  hold = Promise.resolve();

  catchUp(summary('cv_team', 3, { members: [] })); // an agents' room: not in the person's list
  rpc.status.value = 'closed';
  catchUp(summary('cv_c', 3)); // the next open socket catches up (loadAll)
  rpc.status.value = 'open';
  assert.equal(asked.length, 2);
});

test('the open load fills in behind: shown lines never blank, older loaded pages stay, a page that does not join replaces', () => {
  const list = messagesFor('cv_d');
  list.value = [1, 2, 3, 4, 5].map((seq) => line('cv_d', seq));
  takeNewest('cv_d', [4, 5, 6].map((seq) => line('cv_d', seq, seq === 5 ? 'edited' : `#${seq}`)), 3);
  assert.deepEqual(list.value.map((message) => message.seq), [1, 2, 3, 4, 5, 6], 'the older held lines stay, the new one joins');
  assert.equal(list.value[4].body, 'edited', 'the page wins for what it covers');

  takeNewest('cv_d', [20, 21, 22].map((seq) => line('cv_d', seq)), 3);
  assert.deepEqual(list.value.map((message) => message.seq), [20, 21, 22], 'more new lines than a page holds: the page replaces the gap');

  takeNewest('cv_d', [21, 22].map((seq) => line('cv_d', seq)), 3);
  assert.deepEqual(list.value.map((message) => message.seq), [21, 22], 'a short page is the whole chat (line 20 was deleted)');

  list.value = [21, 22, 23].map((seq) => line('cv_d', seq)); // 23 came by its event while the load was on its way
  takeNewest('cv_d', [20, 21, 22].map((seq) => line('cv_d', seq)), 3);
  assert.deepEqual(list.value.map((message) => message.seq), [20, 21, 22, 23], 'a line newer than the page stays');
});

test('the open chat whose line event was lost: the summary that came anyway brings the line in, once', async () => {
  asked.length = 0;
  route.value = { view: 'chat', id: 'cv_open' };
  messagesFor('cv_open').value = [1, 2].map((seq) => line('cv_open', seq));
  answer = ({ conversationId }) => [1, 2, 3].map((seq) => line(conversationId, seq, seq === 3 ? 'sent from the phone' : `#${seq}`));
  const chat = summary('cv_open', 3, { members: [] }); // the open chat counts even outside the main list
  conversations.value = [chat];
  catchUp(chat);
  await flush();
  assert.deepEqual(asked, [{ conversationId: 'cv_open', limit: 20 }]);
  assert.deepEqual(messagesFor('cv_open').value.map((message) => message.body), ['#1', '#2', 'sent from the phone']);

  answer = ({ conversationId }) => [line(conversationId, 1)]; // line 2 and 3 deleted meanwhile, lastSeq stays 4 …
  messagesFor('cv_open').value = [line('cv_open', 1)];
  catchUp(summary('cv_open', 4));
  await flush();
  catchUp(summary('cv_open', 4)); // … so the next summaries (an agent working) ask no more
  catchUp(summary('cv_open', 4));
  assert.equal(asked.length, 2, 'one ask for lastSeq 4, not one per summary');
  route.value = { view: 'home' };
});
