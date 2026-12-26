// Open on the in-window toast: a task, the viewer's chat or a notice's own page, never Team activity.
// Owns: these clicks with a stand-in history and chats.get. Never: OS notifications or a real window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { conversations, ensureConversation, loadAll, removeById, route, upsertChat } from '../../../src/ui/lib/store.ts';
import { putTask, replaceTasks } from '../../../src/ui/lib/task-map.ts';
import { pushToast, toasts, type Toast } from '../../../src/ui/lib/toasts.ts';
import { toastOpen } from '../../../src/ui/shell/toast-open.ts';

Object.assign(globalThis, { location: { hash: '' }, history: { pushState() {}, replaceState() {} } });

function chat(id: string, person?: string, leftAt?: number): ConversationSummary {
  const member = { conversationId: id, joinedAt: 1, role: 'member' as const, readSeq: 0 };
  return {
    id, title: '', titleNamed: false, settings: {}, pinned: false, createdBy: 'ag_a', lastSeq: 0, createdAt: 1, updatedAt: 1, unread: 0, openTasks: 0,
    members: [{ ...member, kind: 'agent', memberId: 'ag_a' },
      person ? { ...member, kind: 'human', memberId: person, leftAt } : { ...member, kind: 'agent', memberId: 'ag_b' }],
  };
}

function task(id: string, extra: Partial<TaskView> = {}): TaskView {
  return {
    id, kind: 'todo', title: id, notes: '', status: 'open', assigneeKind: 'agent', assigneeId: 'ag_a', createdBy: 'ag_a',
    priority: 0, ledger: {}, sort: 0, rev: 1, createdAt: 1, updatedAt: 1, steps: [], progress: { done: 0, total: 0 },
    conversationTitle: '', running: false, ...extra,
  };
}

function notice(target: Partial<Toast>) {
  toasts.value = [];
  pushToast({ title: 'News', ...target }, 0);
  return toastOpen(toasts.peek()[0]);
}

test('Open follows the viewer, not just any human or a chat this PC can read', async () => {
  conversations.value = [chat('mine', 'human'), chat('team'), chat('other', 'per_1'), chat('left', 'human', 2),
    { ...chat('co-ceo', 'human'), readOnly: true }, { ...chat('hidden', 'human'), settings: { hiddenFromList: true } }, { ...chat('feature'), task: true, shared: true }];
  for (const id of ['team', 'other', 'left', 'co-ceo', 'hidden', 'feature']) {
    assert.equal(notice({ conversationId: id }), undefined, id);
    assert.equal(notice({ route: '#/chat/' + id }), undefined, 'also as a route: ' + id);
  }
  assert.equal(notice({ route: '#/chat/%' }), undefined);
  await notice({ conversationId: 'mine', taskId: 'related' })!();
  assert.deepEqual(route.peek(), { view: 'chat', id: 'mine' });
  assert.equal(toasts.peek().length, 0);
  putTask(task('1.1.9'));
  conversations.value = [{ ...chat('1.1.9', 'human'), task: true }];
  await notice({ conversationId: '1.1.9' })!();
  assert.deepEqual(route.peek(), { view: 'tasks', task: '1.1.9' });
});

test('a chat turned agent-only after rendering: recheck on click; an explicit to-do still opens as itself', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  route.value = { view: 'chats' };
  conversations.value = [chat('room', 'human')];
  const click = notice({ conversationId: 'room' })!;
  conversations.value = [chat('room')];
  await click();
  assert.deepEqual(route.peek(), { view: 'chats' });
  replaceTasks([[task('1.1.7', { assigneeKind: 'human', assigneeId: undefined }),
    task('1.1.8', { assigneeKind: 'human', assigneeId: 'human' })]], false);
  await notice({ conversationId: 'room', taskId: '1.1.7' })!();
  assert.deepEqual(route.peek(), { view: 'tasks', task: '1.1.7' });
  await notice({ taskId: '1.1.8', route: '#/tasks' })!();
  assert.deepEqual(route.peek(), { view: 'tasks', task: '1.1.8' });
  await notice({ route: '#/settings/devices' })!();
  assert.deepEqual(route.peek(), { view: 'settings', section: 'devices' });
  await notice({ route: '#/tasks' })!();
  assert.deepEqual(route.peek(), { view: 'tasks' });
});

test('a task id or link is not a way into an agent room, even when it waits for the viewer', async () => {
  const id = '1.1.10';
  conversations.value = [{ ...chat(id), task: true, shared: true, archivedAt: 2 }, chat('mine', 'human')];
  replaceTasks([[task(id, { kind: 'quest', status: 'waiting', waitingOn: { on: 'who', who: 'human', why: 'Review', since: 2 } }),
    task('1.1.11', { assigneeKind: 'human', assigneeId: 'per_1', createdBy: 'human' })]], false);
  for (const target of [{ taskId: id }, { conversationId: id, taskId: id }, { route: '#/tasks/' + id }, { route: '#/tasks?task=' + id },
    { taskId: '1.1.11' }]) assert.equal(notice(target), undefined);
  await notice({ conversationId: 'mine', taskId: id })!();
  assert.deepEqual(route.peek(), { view: 'chat', id: 'mine' });
  await notice({ taskId: '1.1.12' })!();
  assert.deepEqual(route.peek(), { view: 'tasks' }, 'unknown task: never guess the thread');
});

test('a shared quest push carries both ids: losing membership removes Open and retires the captured click', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const id = '1.1.13';
  route.value = { view: 'chat', id: 'elsewhere' };
  replaceTasks([[task(id, { kind: 'quest' })]], false);
  conversations.value = [{ ...chat(id, 'human'), task: true, shared: true }];
  const click = notice({ conversationId: id, taskId: id })!;
  conversations.value = [{ ...chat(id), task: true, shared: true }];
  assert.equal(toastOpen(toasts.peek()[0]), undefined);
  await click();
  assert.deepEqual(route.peek(), { view: 'chat', id: 'elsewhere' });
});

test('a part still assigned to me cannot open a parent that became agent-only', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const parentId = '1.1.16', id = '1.1.17';
  replaceTasks([[task(parentId, { kind: 'quest' }), task(id, { parentId, assigneeKind: 'human', assigneeId: undefined })]], false);
  route.value = { view: 'chats' };
  for (const target of [{ conversationId: parentId, taskId: id }, { taskId: id }, { route: '#/tasks/' + id }]) {
    conversations.value = [{ ...chat(parentId, 'human'), task: true, shared: true }];
    const click = notice(target);
    assert.ok(click);
    conversations.value = [{ ...chat(parentId), task: true, shared: true }];
    assert.equal(toastOpen(toasts.peek()[0]), undefined);
    await click();
    assert.deepEqual(route.peek(), { view: 'chats' });
  }
});

test('an assigned part without a known parent room opens at its line; a reassignment checks the parent, not the old part thread', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const parentId = '1.1.14', id = '1.1.15';
  conversations.value = [{ ...chat(id, 'human'), task: true }];
  replaceTasks([[task(parentId, { kind: 'quest' }), task(id, { parentId, assigneeKind: 'human', assigneeId: undefined })]], false);
  await notice({ route: '#/tasks/' + id })!();
  assert.deepEqual(route.peek(), { view: 'tasks', task: id });
  route.value = { view: 'chats' };
  const click = notice({ taskId: id })!;
  putTask(task(id, { parentId, rev: 2 }));
  conversations.value = [{ ...chat(parentId), task: true }, { ...chat(id, 'human'), task: true }];
  await click();
  assert.deepEqual(route.peek(), { view: 'chats' });
  assert.equal(notice({ route: '#/tasks/' + id }), undefined);
  assert.equal(notice({ conversationId: id }), undefined);
  conversations.value = [{ ...chat(parentId, 'human'), task: true }];
  await notice({ taskId: id })!();
  assert.deepEqual(route.peek(), { view: 'tasks', task: id });
});

test('notice before the summary: check the fetched membership before navigating and respect a later choice', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  conversations.value = [];
  route.value = { view: 'chats' };
  t.mock.method(rpc, 'call', async (method: string, { id }: { id: string }) => {
    assert.equal(method, 'chats.get');
    return chat(id, id === 'team' ? undefined : 'human');
  });
  await notice({ conversationId: 'team' })!();
  assert.deepEqual(route.peek(), { view: 'chats' });
  await notice({ conversationId: 'mine' })!();
  assert.deepEqual(route.peek(), { view: 'chat', id: 'mine' });
  const pending = notice({ conversationId: 'later' })!();
  route.value = { view: 'settings' };
  await pending;
  assert.deepEqual(route.peek(), { view: 'settings' });
});

test('a late personal summary cannot replace a newer Team row or open it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  route.value = { view: 'chats' };
  conversations.value = [];
  const answer = Promise.withResolvers<ConversationSummary>();
  t.mock.method(rpc, 'call', () => answer.promise);
  const pending = notice({ conversationId: 'room' })!();
  const lookup = ensureConversation('room');
  const team = upsertChat(chat('room'));
  answer.resolve(chat('room', 'human'));
  await pending;
  assert.equal(await lookup, team, 'other callers also get the live row');
  assert.equal(conversations.peek()[0], team);
  assert.deepEqual(route.peek(), { view: 'chats' });
});

test('removal while Open waits for a first summary wins, even if the id returns', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  route.value = { view: 'chats' };
  for (const reuse of ['none', 'before answer', 'after answer']) {
    conversations.value = [];
    const answer = Promise.withResolvers<ConversationSummary>();
    const call = t.mock.method(rpc, 'call', () => answer.promise);
    const pending = notice({ conversationId: 'gone' })!();
    if (reuse === 'after answer') {
      answer.resolve(chat('gone', 'human'));
      await answer.promise; // the store has filled the gap, Open has not yet resumed
    }
    removeById(conversations, 'gone');
    const replacement = reuse === 'none' ? undefined : upsertChat(chat('gone', 'human'));
    if (reuse !== 'after answer') answer.resolve(chat('gone', 'human'));
    await pending;
    assert.equal(conversations.peek()[0], replacement);
    assert.deepEqual(route.peek(), { view: 'chats' });
    call.mock.restore();
  }
});

test('a reconnect retires a pending get without sharing or clearing the next get for the same id', async (t) => {
  route.value = { view: 'chats' };
  conversations.value = [];
  const old = Promise.withResolvers<ConversationSummary>(), fresh = Promise.withResolvers<ConversationSummary>();
  let calls = 0;
  t.mock.method(rpc, 'call', (method: string) => {
    if (method === 'chats.get') return ++calls === 1 ? old.promise : fresh.promise;
    return Promise.resolve(method === 'ui.state' ? { drafts: {} } : method === 'settings.get' ? {} : []);
  });
  const pending = ensureConversation('1.1.2');
  await loadAll();
  const next = ensureConversation('1.1.2');
  assert.equal(calls, 2);
  old.resolve(chat('1.1.2', 'human'));
  assert.equal(await pending, undefined);
  assert.deepEqual(conversations.peek(), []);
  assert.equal(ensureConversation('1.1.2'), next);
  fresh.resolve(chat('1.1.2'));
  assert.deepEqual(await next, chat('1.1.2'));
});

test('a reconnect refresh cannot make a newer Team chat look personal to Open', async (t) => {
  route.value = { view: 'chat', id: 'room' };
  conversations.value = [chat('room', 'human')];
  const refresh = Promise.withResolvers<ConversationSummary>();
  let requested = false;
  t.mock.method(rpc, 'call', (method: string) => {
    if (method === 'chats.get') { requested = true; return refresh.promise; }
    return Promise.resolve(method === 'ui.state' ? { drafts: {} } : method === 'settings.get' ? {} : []);
  });
  await loadAll();
  assert.ok(requested);
  route.value = { view: 'chats' };
  upsertChat(chat('room'));
  refresh.resolve(chat('room', 'human'));
  await refresh.promise;
  assert.equal(notice({ conversationId: 'room' }), undefined);
});

test('a change of viewer retires a click and a lookup in progress', async (t) => {
  route.value = { view: 'chats' };
  conversations.value = [chat('mine', 'human')];
  const before = session.peek(), answer = Promise.withResolvers<ConversationSummary>();
  t.mock.method(rpc, 'call', () => answer.promise);
  const pending = notice({ conversationId: 'room' })!();
  pushToast({ title: 'News', conversationId: 'mine' }, 0);
  const stale = toastOpen(toasts.peek()[1])!;
  try {
    session.value = { kind: 'owner' } as NonNullable<typeof session.value>;
    await stale();
    answer.resolve(chat('room', 'human'));
    await pending;
    assert.deepEqual(route.peek(), { view: 'chats' });
    assert.deepEqual(conversations.peek(), [chat('mine', 'human')]);
  } finally { session.value = before; }
});
