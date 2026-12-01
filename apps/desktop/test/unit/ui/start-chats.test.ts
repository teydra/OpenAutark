// FCMX0UP4 change 1 (30.11.2026, "the last messages must be right there on the phone"): an online cold start of the phone
// asks the newest 20 lines of the 10 chats the person is likeliest to open right after session.info, before the other
// snapshots, and holds them in memory only (lib/store.ts loadStartChats, which chats: lib/start-chats.ts). The last opened
// chat (wf.lastChat, kept anyway) comes first, then the latest activity of the chat list – the saved copy's at once, the
// PC's list as soon as it answers. One ask per chat; a failed or slow one never holds the start up.
// Owns: these assertions only (rpc is a fake). Never: a real socket or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';

const kept = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => { kept.set(key, value); },
  removeItem: (key: string) => { kept.delete(key); },
} });

const { rpc, RpcError } = await import('../../../src/ui/lib/rpc.ts');
const { catchUp, conversations, loadAll, loadError, loaded, messages, route } = await import('../../../src/ui/lib/store.ts');
const { session } = await import('../../../src/ui/lib/session.ts');
const { startChats } = await import('../../../src/ui/lib/start-chats.ts');
const startIds = (...args: Parameters<typeof startChats>): string[] => startChats(...args).map((chat) => chat.id);

const summary = (id: string, at: number, extra: Partial<ConversationSummary> = {}) => ({
  id, title: id, titleNamed: true, createdBy: 'human', pinned: false, settings: {}, lastSeq: 3, lastMessageAt: at, createdAt: 1, updatedAt: at,
  members: [{ conversationId: id, memberId: 'human', kind: 'human', role: 'owner', joinedAt: 1, readSeq: 0 }],
  unread: 0, working: [], openTasks: 0, ...extra,
}) as unknown as ConversationSummary;
const line = (chat: string, seq: number) => ({
  id: `${chat}_${seq}`, conversationId: chat, seq, authorId: 'ag_tom', authorKind: 'agent', kind: 'text', body: `#${seq}`, attachments: [], mentions: [],
  priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: seq,
}) as Message;

const PHONE = { kind: 'device', capabilities: ['todo', 'chat', 'tasks'], secure: true,
  allowedMethods: ['messages.list', 'chats.list', 'todos.list', 'tasks.list', 'agents.activity'] };

interface Sent { method: string; params: { conversationId?: string; limit?: number } }
type Answer = (params: Sent['params']) => unknown;

/** The PC: answers by method; every ask is noted in the order it left the page. */
function pc(overrides: Record<string, Answer> = {}): Sent[] {
  const sent: Sent[] = [];
  const answers: Record<string, Answer> = {
    'session.info': () => PHONE, 'settings.get': () => ({}), 'chats.list': () => [], 'agents.list': () => [], 'agents.activity': () => [],
    'todos.list': () => [], 'tasks.list': () => [], 'ui.state': () => ({ drafts: {} }), 'system.info': () => ({}),
    'messages.list': (params) => [1, 2, 3].map((seq) => line(String(params.conversationId), seq)),
    ...overrides,
  };
  (rpc as unknown as { call: unknown }).call = async (method: string, params: Sent['params'] = {}) => {
    sent.push({ method, params });
    return answers[method]?.(params) ?? [];
  };
  rpc.status.value = 'open';
  return sent;
}

/** The state of a page that has just started: nothing held; `copy` is the saved copy's chat list. */
function coldStart(copy: ConversationSummary[] = []): void {
  messages.clear();
  conversations.value = copy;
  route.value = { view: 'chats' };
  session.value = null;
  loaded.value = false;
  loadError.value = null;
  kept.clear();
  // A page that holds a saved copy was started for this account (FCMX0UP4 C: no mark = unknown origin, its memory is wiped first).
  if (copy.length > 0) kept.set('wf.account', 'owner');
}

const asks = (sent: Sent[]): string[] => sent.filter((entry) => entry.method === 'messages.list').map((entry) => String(entry.params.conversationId));
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const gate = () => { let open!: () => void; const wait = new Promise<void>((resolve) => { open = resolve; }); return { open, wait }; };
/** Twelve chats, the 12th the latest. A test takes its own ids: what a page has caught up it keeps (a start is a new page). */
const twelve = (id = 'cv') => Array.from({ length: 12 }, (_, index) => summary(`${id}_${index + 1}`, index + 1));

test('startChats: the last opened chat first, then the latest activity – 10 chats of the list, none that is open, empty, a thread or hidden', () => {
  const chats = [
    ...twelve(),
    summary('cv_open', 99), summary('cv_empty', 98, { lastSeq: 0 }), summary('cv_thread', 97, { settings: { anchorId: 'msg_1' } }),
    summary('cv_team', 96, { members: [] }), summary('cv_archived', 95, { archivedAt: 5 }),
  ];
  assert.deepEqual(startIds(chats, { last: 'cv_2', open: 'cv_open' }),
    ['cv_2', 'cv_12', 'cv_11', 'cv_10', 'cv_9', 'cv_8', 'cv_7', 'cv_6', 'cv_5', 'cv_4']);
  assert.deepEqual(startIds(chats.slice(0, 2), { last: 'cv_gone', open: null }), ['cv_2', 'cv_1'], 'a last chat the list does not have is not asked for');
});

test('cold start with the saved copy: the newest 20 lines are asked right after session.info, before the snapshots, and are held while those still load', async () => {
  coldStart(twelve());
  kept.set('wf.lastChat', 'cv_1');
  const todos = gate();
  const sent = pc({ 'chats.list': () => twelve(), 'todos.list': () => todos.wait.then(() => []) });
  const load = loadAll();
  await flush();
  await flush();
  const methods = sent.map((entry) => entry.method);
  const expected = ['cv_1', 'cv_12', 'cv_11', 'cv_10', 'cv_9', 'cv_8', 'cv_7', 'cv_6', 'cv_5', 'cv_4'];
  assert.deepEqual(methods.slice(0, 11), ['session.info', ...expected.map(() => 'messages.list')], 'ahead of everything else');
  assert.deepEqual(asks(sent), expected, 'the fresh list names the same chats: no second ask');
  assert.ok(sent.filter((entry) => entry.method === 'messages.list').every((entry) => entry.params.limit === 20));
  assert.equal(loaded.value, false, 'the snapshots are still on their way');
  assert.deepEqual(messages.get('cv_12')?.value.map((message) => message.seq), [1, 2, 3], 'and the lines are already there');
  todos.open();
  await load;
  await flush();
  assert.equal(loaded.value, true);
  assert.equal(asks(sent).length, 10, 'the catch-up after the load asks none of them again');
});

test('cold start without a saved copy: asked as soon as the chat list answers, applied before the other snapshots', async () => {
  coldStart();
  const todos = gate();
  const sent = pc({ 'chats.list': () => twelve('new'), 'todos.list': () => todos.wait.then(() => []) });
  const load = loadAll();
  await flush();
  await flush();
  assert.equal(asks(sent).length, 10);
  assert.equal(asks(sent)[0], 'new_12');
  assert.equal(loaded.value, false);
  assert.deepEqual(messages.get('new_3')?.value.map((message) => message.seq), [1, 2, 3]);
  todos.open();
  await load;
  assert.equal(asks(sent).length, 10);
});

test('an old saved copy: a chat that is new at the top of the PC’s list is asked too, the others only once', async () => {
  coldStart([summary('cv_old', 1)]);
  const sent = pc({ 'chats.list': () => [summary('cv_new', 2), summary('cv_old', 1)] });
  await loadAll();
  await flush();
  assert.deepEqual(asks(sent), ['cv_old', 'cv_new']);
});

test('slow lines never hold the start up, and a summary meanwhile does not ask the same chat a second time', async () => {
  coldStart([summary('cv_slow', 1)]);
  const slow = gate();
  const sent = pc({ 'chats.list': () => [summary('cv_slow', 1)], 'messages.list': (params) => slow.wait.then(() => [1, 2, 3].map((seq) => line(String(params.conversationId), seq))) });
  await loadAll(); // resolves although the lines never answered so far
  assert.equal(loaded.value, true);
  assert.deepEqual(asks(sent), ['cv_slow']);
  catchUp(summary('cv_slow', 3)); // conversation.upserted while the ask runs
  assert.deepEqual(asks(sent), ['cv_slow']);
  slow.open();
  await flush();
  assert.deepEqual(messages.get('cv_slow')?.value.map((message) => message.seq), [1, 2, 3]);
});

test('a failing ask for the lines never fails the start: loaded, no error', async () => {
  coldStart([summary('cv_a', 1)]);
  const sent = pc({ 'chats.list': () => [summary('cv_a', 1)], 'messages.list': () => { throw new RpcError({ code: 'internal', message: 'Something went wrong.' }); } });
  await loadAll();
  await flush();
  assert.deepEqual(asks(sent), ['cv_a'], 'asked once: the fresh list does not repeat the failed ask');
  assert.equal(loaded.value, true);
  assert.equal(loadError.value, null);
  assert.equal(messages.has('cv_a'), false);
});

test('a connection that may not read messages is not asked, and the open chat is left to its own load', async () => {
  coldStart(twelve());
  const refused = pc({ 'session.info': () => ({ ...PHONE, capabilities: ['todo'], allowedMethods: ['todos.list'] }) });
  await loadAll();
  assert.deepEqual(asks(refused), []);

  coldStart([summary('cv_open', 2), summary('cv_other', 1)]);
  route.value = { view: 'chat', id: 'cv_open' };
  const sent = pc({ 'chats.list': () => [summary('cv_open', 2), summary('cv_other', 1)] });
  await loadAll();
  assert.deepEqual(asks(sent), ['cv_other']);
  route.value = { view: 'home' };
});
