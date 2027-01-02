// A phone shows its chats before its whole history is read (24.12.2026, the person: an app opened in flight mode shows a chat's
// last version at once). The store here is a map that answers like IndexedDB – keys in order, by part, a copy of each value –
// and can hold back the long reads: what stands on the page while they are held is what the person sees first.
// Owns: these assertions (ui/pwa/first-screen.ts, the start of ui/pwa/local-page.ts). Never: times (test/ui/phone-fast-start.test.mjs).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { PhoneUnits, type UnitBackend } from '../../../src/ui/pwa/units.ts';
import type { FeedPage, FeedRow } from '../../../src/shared/api/methods-receipts.ts';
import { LocalPage } from '../../../src/ui/pwa/local-page.ts';
import { readLocal, storeRead } from '../../../src/ui/lib/local-store.ts';
import { route } from '../../../src/ui/lib/router.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { allAgents, conversationMap, conversations, forgetChat, loadMessages, loadOlder, markRead, messages, messagesFor, putMessage } from '../../../src/ui/lib/store.ts';
import { dropTask, taskViews } from '../../../src/ui/lib/task-map.ts';
import { newId } from '../../../src/shared/ids.ts';
import type { Message } from '../../../src/shared/model/chat.ts';

const START = Date.UTC(2026, 10, 1);
const HISTORY = ['unit:messages/', 'unit:tasks/', 'unit:conversations/'];
const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** The phone's store. `hold` keeps the long reads waiting: 'before' they look (they see what is written meanwhile) or 'after' (they bring what was there). */
class Store implements UnitBackend {
  readonly data = new Map<string, unknown>();
  /** Rows handed out so far. */
  rows = 0;
  private holding: 'before' | 'after' | undefined;
  private gate = Promise.resolve();
  private looked: () => void = () => undefined;
  lookedUp = Promise.resolve();
  release: () => void = () => undefined;

  hold(when: 'before' | 'after' = 'before'): void {
    this.holding = when;
    this.lookedUp = new Promise((resolve) => { this.looked = resolve; });
    this.gate = new Promise((resolve) => { this.release = () => { this.holding = undefined; resolve(); }; });
  }

  async get(key: string): Promise<unknown> { this.rows += 1; return structuredClone(this.data.get(key)); }
  async set(key: string, value: unknown): Promise<void> { this.data.set(key, structuredClone(value)); }
  async delete(key: string): Promise<void> { this.data.delete(key); }
  async pick(keys: readonly string[]): Promise<unknown[]> { this.rows += keys.length; return keys.map((key) => structuredClone(this.data.get(key))); }
  async put(rows: ReadonlyArray<readonly [string, unknown]>): Promise<void> {
    for (const [key, value] of rows) if (value === undefined) this.data.delete(key); else this.data.set(key, structuredClone(value));
  }
  async entries(prefix: string, after?: string, count = Infinity): Promise<Array<[string, unknown]>> {
    const held = HISTORY.includes(prefix) ? this.holding : undefined;
    if (held === 'before') await this.gate;
    const keys = [...this.data.keys()].filter((key) => key.startsWith(prefix) && (after === undefined || key > after)).sort().slice(0, count);
    const found = keys.map((key): [string, unknown] => [key, structuredClone(this.data.get(key))]);
    this.rows += found.length;
    // The message read follows the tasks and chats. Hold only here for 'after', once all three have been looked up.
    if (held === 'after' && prefix === 'unit:messages/') { this.looked(); await this.gate; }
    return found;
  }
  keys(prefix: string): string[] { return [...this.data.keys()].filter((key) => key.startsWith(prefix)).sort(); }
}

const timeOf = (n: number) => START + n * 60_000;
/** A line's id as a PC makes it: its time, then what tells two of one tick apart (here its chat). */
const lineId = (chat: string, n: number) => newId('msg', timeOf(n)).slice(0, 13) + chat.replace('_', '').padStart(8, '0');

const lineRow = (chat: string, n: number, body = `line ${n} of ${chat}`) => ({
  id: lineId(chat, n), conversation_id: chat, author_id: 'ag_mara', author_kind: 'agent', kind: 'text', body, reply_to: null, run_id: null, task_id: null,
  attachments: '[]', mentions: '[]', priority: 'normal', state: 'final', silent: 0, meta: '{}', created_at: timeOf(n), edited_at: null,
});
const chatRow = (id: string) => ({
  id, title: `Chat ${id}`, title_named: 1, space_id: null, created_by: 'human', pinned: 0, settings: '{}', created_at: START, updated_at: START, archived_at: null,
  members: ['human', 'ag_mara'].map((member) => ({ member_id: member, kind: member === 'human' ? 'human' : 'agent', role: 'member', read_id: null, joined_at: START, left_at: null })),
});
const taskRow = (id: string, chat: string) => ({
  id, kind: 'todo', title: `Task ${id}`, notes: '', status: 'open', assignee_kind: 'human', assignee_id: null, created_by: 'human', priority: 1, ledger: '{}', sort: 1, rev: 1,
  created_at: START, updated_at: START, conversation_id: chat, completed_at: null, depends_on: '[]', files: '[]',
});

/** `chats` chats of `lines` lines each, read up to the last but two, and `tasks` open tasks. */
function fill(store: Store, { chats = 3, lines = 100, tasks = 2 } = {}): void {
  const unit = (kind: string, id: string, s: unknown) => store.data.set(`unit:${kind}/${id}`, { l: 1, at: START, by: 'dev_a', s });
  unit('agents', 'ag_mara', { id: 'ag_mara', name: 'Mara', role: 'Works', avatar: '{"kind":"initials","value":"MA","color":1}', mode: 'decide', skills: '[]', status: 'active', created_at: START, updated_at: START });
  for (let c = 0; c < chats; c += 1) {
    unit('conversations', `ch_${c}`, chatRow(`ch_${c}`));
    for (let n = 0; n < lines; n += 1) unit('messages', lineId(`ch_${c}`, n), lineRow(`ch_${c}`, n));
    unit('reads', `ch_${c}`, { reads: [['human', lineId(`ch_${c}`, lines - 3)]] });
  }
  for (let n = 0; n < tasks; n += 1) unit('tasks', `tsk_${n}`, taskRow(`tsk_${n}`, 'ch_0'));
}

function blank(): void {
  for (const id of [...messages.keys()]) forgetChat(id);
  conversations.value = [];
  allAgents.value = [];
  for (const id of [...taskViews.peek().keys()]) dropTask(id);
  session.value = null;
}

/** A phone app on `store`, showing `chat`; its PC says what `feed` holds, every call to it is recorded and fails. */
function phone(t: TestContext, store: Store, chat?: string) {
  const calls: string[] = [];
  const feed: FeedRow[] = [];
  const pages: LocalPage[] = [];
  readLocal(true);
  if (chat) route.value = { view: 'chat', id: chat };
  t.mock.method(rpc, 'call', async (method: string) => { calls.push(method); throw new Error('no call here'); });
  t.after(() => { store.release(); for (const page of pages) page.stop(); readLocal(false); route.value = { view: 'tasks' }; blank(); });
  /** The app is started anew on the same store. `stands`: whether the first screen came within a moment; `readFirst`: the rows read until then. */
  const open = () => {
    for (const page of pages) page.stop();
    blank();
    const page = new LocalPage(new PhoneUnits(store, async ({ after }): Promise<FeedPage> => ({ rows: feed.slice(after), next: feed.length, more: false, epoch: 'pc' })));
    pages.push(page);
    let shown: () => void = () => undefined;
    const from = store.rows;
    let rows = 0;
    const there = new Promise<boolean>((resolve) => { shown = () => { rows = store.rows - from; resolve(true); }; });
    const whole = page.start({ shown });
    return { page, whole, stands: () => Promise.race([there, pause(500).then(() => false)]), readFirst: () => rows };
  };
  /** One start and the way out of the app: what the next start finds. */
  const usedBefore = async () => { const { page, whole } = open(); await whole; await page.leave(); };
  const says = async (page: LocalPage, ...rows: Array<[k: string, id: string, s: Record<string, unknown> | null]>) => {
    for (const [k, id, s] of rows) feed.push({ k, id, s, l: 10 + feed.length, at: START, by: 'dev_a' });
    await page.units.pull();
  };
  return { calls, open, usedBefore, says };
}

const bodies = (chat: string) => messagesFor(chat).peek().map((line) => line.body);
const ids = (chat: string) => messagesFor(chat).peek().map((line) => line.id);
const chatOf = (id: string) => conversationMap.peek().get(id);

test('the first screen stands while the history is still being read: the list with its previews, and the open chat\'s newest lines', async (t) => {
  const store = new Store();
  fill(store);
  const { open, usedBefore, calls } = phone(t, store, 'ch_1');
  await usedBefore();

  store.hold();
  const { whole, stands } = open();
  assert.equal(await stands(), true, 'nothing long is waited for');
  assert.deepEqual(conversations.peek().map((chat) => chat.id).sort(), ['ch_0', 'ch_1', 'ch_2']);
  assert.equal(chatOf('ch_2')?.title, 'Chat ch_2');
  assert.equal(chatOf('ch_2')?.last?.body, 'line 99 of ch_2', 'the row\'s preview');
  assert.equal(chatOf('ch_2')?.unread, 2);
  assert.equal(taskViews.peek().get('tsk_0')?.title, 'Task tsk_0');
  assert.equal(allAgents.peek()[0]?.name, 'Mara');
  assert.deepEqual(bodies('ch_1'), Array.from({ length: 40 }, (_, n) => `line ${n + 60} of ch_1`), 'the chat on screen: its newest 40 lines');

  const before = messagesFor('ch_1').peek().at(-1);
  store.release();
  assert.equal(await whole, 3);
  assert.equal(messagesFor('ch_1').peek().length, 100, 'the history is there');
  assert.equal(messagesFor('ch_1').peek().at(-1), before, 'a line already on screen stays the same object: it is not drawn again');
  assert.deepEqual([chatOf('ch_1')?.unread, chatOf('ch_1')?.last], [2, undefined], 'the summary made of the rows takes the place of the first one');
  assert.deepEqual(calls, []);
});

test('a reused number cannot join a stale preview or index to the next chat, including a split feed', async (t) => {
  const store = new Store(), id = 'ch_0';
  const chat = (ref: string) => ({ ...chatRow(id), chat_ref: ref, title: ref });
  const line = (n: number, ref: string) => ({ ...lineRow(id, n, ref), chat_ref: ref });
  const saved = (kind: string, key: string, s: object) => store.data.set('unit:' + kind + '/' + key, { l: 1, at: START, by: 'dev_a', s });
  saved('conversations', id, chat('first'));
  saved('messages', lineId(id, 1), line(1, 'first'));
  const { open, usedBefore, says, calls } = phone(t, store, id);
  await usedBefore();
  assert.deepEqual(bodies(id), ['first']);

  // The app died after a conversation unit changed but before either shortcut was saved.
  saved('conversations', id, chat('second'));
  store.hold();
  const { page, stands, whole } = open();
  assert.equal(await stands(), true);
  assert.equal(chatOf(id)?.chatRef, 'second');
  assert.equal(chatOf(id)?.last, undefined);
  assert.deepEqual(bodies(id), []);
  store.release();
  await whole;
  assert.deepEqual(bodies(id), [], 'not even after reading the whole history');

  await says(page, ['messages', lineId(id, 2), line(2, 'second')]);
  await page.dropOld(id, timeOf(4), 'first');
  await page.dropOld(id, timeOf(4));
  assert.deepEqual(bodies(id), ['second'], 'neither stale nor unbound cleanup crosses a number change');
  await says(page, ['messages', lineId(id, 3), line(3, 'third')]);
  assert.deepEqual(bodies(id), ['second'], 'the next line arrived before its parent');
  await says(page, ['conversations', id, chat('third')]);
  assert.deepEqual(bodies(id), ['third']);
  await says(page, ['conversations', id, chat('second')]);
  assert.deepEqual(bodies(id), ['second'], 'a sampled parent wins again without another message event');
  await says(page, ['messages', lineId(id, 3), null], ['conversations', id, chat('third')]);
  assert.deepEqual(bodies(id), [], 'a deleted waiting line stays gone');
  assert.deepEqual(calls, []);
});

test('a chat tapped while the history is still being read shows its newest lines', async (t) => {
  const store = new Store();
  fill(store, { chats: 30 });
  const { open, usedBefore, calls } = phone(t, store);
  await usedBefore();
  store.hold();
  const { whole, stands } = open();
  assert.equal(await stands(), true);
  for (const id of ['ch_0', 'ch_17', 'ch_29']) {
    assert.equal(await Promise.race([loadMessages(id).then(() => true), pause(500).then(() => false)]), true, `${id} opens`);
    assert.equal(bodies(id).at(-1), `line 99 of ${id}`);
  }
  // Scrolling up in it waits for the phone's own older lines, never for a PC.
  const older = loadOlder('ch_17');
  store.release();
  await whole;
  assert.equal(await older, 60, 'the list\'s window grows by a page');
  assert.equal(bodies('ch_17').length, 100);
  assert.deepEqual(calls, []);
});

for (const when of ['before', 'after'] as const) {
  test(`lines that come, change and go while the history is read (${when} it was looked up) are there once, as they are now`, async (t) => {
    const store = new Store();
    fill(store);
    const { open, usedBefore, says } = phone(t, store, 'ch_1');
    await usedBefore();
    store.hold(when);
    const { page, whole, stands } = open();
    assert.equal(await stands(), true);
    if (when === 'after') await store.lookedUp;
    await says(page,
      ['messages', lineId('ch_1', 100), lineRow('ch_1', 100, 'came in the middle')],
      ['messages', lineId('ch_1', 98), lineRow('ch_1', 98, 'edited in the middle')],
      ['messages', lineId('ch_1', 97), null],
      ['messages', lineId('ch_2', 5), null],
      ['conversations', 'ch_9', chatRow('ch_9')],
      ['messages', lineId('ch_9', 1), lineRow('ch_9', 1, 'a new chat')]);
    store.release();
    await whole;
    await pause(0);
    assert.deepEqual(bodies('ch_1').slice(-4), ['line 96 of ch_1', 'edited in the middle', 'line 99 of ch_1', 'came in the middle']);
    assert.equal(new Set(ids('ch_1')).size, 100, 'one more, one less');
    assert.equal(ids('ch_1').length, 100, 'none twice');
    assert.equal(chatOf('ch_1')?.unread, 3, 'the two unread ones and the new one');
    assert.equal(ids('ch_2').includes(lineId('ch_2', 5)), false);
    assert.deepEqual(bodies('ch_9'), ['a new chat']);

    // And the next start knows it.
    await page.leave();
    store.hold();
    assert.equal(await open().stands(), true);
    assert.deepEqual(bodies('ch_1').slice(-2), ['line 99 of ch_1', 'came in the middle']);
    assert.equal(chatOf('ch_9')?.last?.body, 'a new chat');
  });
}

test('a removal after the lookup updates the list as well as the lines, also at the next start', async (t) => {
  const store = new Store();
  fill(store);
  const { open, usedBefore, says } = phone(t, store, 'ch_1');
  await usedBefore();
  store.hold('after');
  const { page, whole } = open();
  await store.lookedUp;
  await says(page,
    ['messages', lineId('ch_1', 99), null],
    ['messages', lineId('ch_1', 98), lineRow('ch_1', 98, 'now the newest')]);
  store.release();
  await whole;
  assert.equal(bodies('ch_1').at(-1), 'now the newest');
  assert.equal(chatOf('ch_1')?.unread, 1, 'only the edited line is still unread');
  assert.equal(chatOf('ch_1')?.lastMessageAt, timeOf(98));
  await page.leave();
  store.hold();
  assert.equal(await open().stands(), true);
  assert.equal(chatOf('ch_1')?.last?.body, 'now the newest');
  assert.equal(chatOf('ch_1')?.unread, 1);
});

test('a chat read here while the history is read stays read; when the PC refuses it, it is unread again', async (t) => {
  const store = new Store();
  fill(store);
  const { open, usedBefore } = phone(t, store, 'ch_1');
  await usedBefore();
  store.hold();
  const { whole, stands } = open();
  assert.equal(await stands(), true);
  const answer = Promise.withResolvers<never>();
  t.mock.method(rpc, 'call', () => answer.promise);
  const marked = markRead('ch_1').then(() => 'taken', () => 'refused');
  assert.equal(chatOf('ch_1')?.unread, 0);
  store.release();
  await whole;
  assert.equal(chatOf('ch_1')?.unread, 0, 'the history does not bring the count back');
  answer.reject(new Error('no connection'));
  assert.equal(await marked, 'refused');
  await pause(0);
  assert.equal(chatOf('ch_1')?.unread, 2);
});

test('a line on its way stays through the start', async (t) => {
  const store = new Store();
  fill(store);
  const { open, usedBefore } = phone(t, store, 'ch_1');
  await usedBefore();
  store.hold();
  const { whole, stands } = open();
  assert.equal(await stands(), true);
  putMessage({ ...messagesFor('ch_1').peek().at(-1)!, id: 'msg_mine', authorId: 'human', authorKind: 'human', body: 'on its way', state: 'sending', createdAt: timeOf(200) } as Message, true);
  store.release();
  await whole;
  assert.deepEqual(bodies('ch_1').slice(-2), ['line 99 of ch_1', 'on its way']);
  assert.equal(ids('ch_1').length, 101);
});

test('a failure while applying the early changes does not leave any view waiting or stop later changes', async (t) => {
  const store = new Store();
  fill(store);
  const { open, usedBefore, says } = phone(t, store, 'ch_1');
  await usedBefore();
  store.hold('after');
  const { page, whole, stands } = open();
  assert.equal(await stands(), true);
  await store.lookedUp;
  await says(page, ['tasks', 'tsk_9', taskRow('tsk_9', 'ch_0')]);
  const apply = t.mock.method(page, 'apply', () => { throw new Error('one failed step'); }, { times: 1 });
  store.release();
  assert.equal(await whole, 3);
  assert.equal(apply.mock.callCount(), 1);
  assert.equal(storeRead.peek(), true, 'no view waits any longer');
  await says(page, ['messages', lineId('ch_1', 100), lineRow('ch_1', 100, 'came later')]);
  assert.equal(chatOf('ch_1')?.unread, 3, 'later changes still reach the list');
  await page.leave();
  store.hold();
  assert.equal(await open().stands(), true);
  assert.equal(bodies('ch_1').at(-1), 'came later', 'and the next start\'s first screen');
});

test('a first screen of another version, or a broken one, counts as none; a broken entry costs only itself', async (t) => {
  const store = new Store();
  fill(store);
  const { open, usedBefore } = phone(t, store, 'ch_1');
  await usedBefore();
  const list = store.data.get('first:list') as { v: number; chats: Array<{ id: string }>; todos: unknown[] };
  const lines = store.data.get('first:chat/ch_1') as { v: number; ids: string[] };
  const entries = { ...list, chats: [null, { id: 5, members: [] }, { id: 'ch_0' }, ...list.chats.filter((chat) => chat.id === 'ch_2')], todos: [null, ...list.todos] };
  for (const [what, badList, badLines, chats, newest, todo] of [
    ['another version', { ...list, v: 99 }, { ...lines, v: 99 }, ['ch_1'], 0, false],
    ['broken', { ...list, chats: 'x' }, { ...lines, ids: 'x' }, ['ch_1'], 0, false],
    ['broken entries', entries, lines, ['ch_1', 'ch_2'], 40, true],
  ] as const) {
    store.data.set('first:list', badList);
    store.data.set('first:chat/ch_1', badLines);
    store.hold();
    const { page, whole, stands } = open();
    assert.equal(await stands(), true);
    assert.deepEqual(conversations.peek().map((chat) => chat.id).sort(), chats, `${what}: the chats (the one on screen comes from its own row)`);
    assert.equal(bodies('ch_1').length, newest, `${what}: the lines`);
    assert.equal(taskViews.peek().has('tsk_0'), todo, `${what}: the tasks`);
    store.release();
    assert.equal(await whole, 3);
    assert.equal(bodies('ch_1').length, 100);
    await page.leave();
    assert.equal((store.data.get('first:list') as typeof list).v, list.v, 'the next start has a good one');
    assert.deepEqual(store.data.get('first:chat/ch_1'), lines);
  }
});

test('what went away while the phone was off leaves the page with the store', async (t) => {
  const store = new Store();
  fill(store);
  const { open, usedBefore } = phone(t, store, 'ch_1');
  await usedBefore();
  store.data.set('unit:conversations/ch_2', { l: 9, at: START, by: 'dev_a', s: null });
  store.data.set('unit:tasks/tsk_1', { l: 9, at: START, by: 'dev_a', s: null });
  store.data.set(`unit:messages/${lineId('ch_1', 99)}`, { l: 9, at: START, by: 'dev_a', s: null });
  const { page, whole } = open();
  await whole;
  assert.equal(chatOf('ch_2'), undefined);
  assert.equal(taskViews.peek().has('tsk_1'), false);
  assert.equal(bodies('ch_1').at(-1), 'line 98 of ch_1');
  await page.leave();
  assert.deepEqual(store.keys('first:'), ['first:chat/ch_0', 'first:chat/ch_1', 'first:list']);
});

test('a removed device keeps nothing of the first screen, also when it is removed in the middle of a start', async (t) => {
  const store = new Store();
  fill(store);
  const { open, usedBefore, says } = phone(t, store, 'ch_1');
  await usedBefore();
  store.hold();
  const { page, whole, stands } = open();
  assert.equal(await stands(), true);
  store.release();
  await page.forget();
  await whole;
  assert.deepEqual([...store.data.keys()], []);
  await says(page, ['messages', lineId('ch_1', 100), lineRow('ch_1', 100)]);
  await page.leave();
  assert.deepEqual(store.keys('first:'), []);
});
