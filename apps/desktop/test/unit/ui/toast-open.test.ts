// Open on the in-window toast: a task, the viewer's chat or a notice's own page, never Team activity. The same
// question for a click on a notice of Windows.
// Owns: these clicks with a stand-in history and chats.get. Never: that Windows shows a notice, or a real window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import type { NavigateRequest } from '../../../src/shared/api/desktop.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { conversations, ensureConversation, loadAll, removeById, route, upsertChat } from '../../../src/ui/lib/store.ts';
import { putTask, replaceTasks } from '../../../src/ui/lib/task-map.ts';
import { pushToast, toasts, type Toast } from '../../../src/ui/lib/toasts.ts';
import { noticeOpens, openMeetingNotice, toastOpen } from '../../../src/ui/shell/toast-open.ts';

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
  for (const id of ['team', 'other', 'left', 'co-ceo', 'feature']) {
    assert.equal(notice({ conversationId: id }), undefined, id);
    assert.equal(notice({ route: '#/chat/' + id }), undefined, 'also as a route: ' + id);
  }
  assert.equal(notice({ route: '#/chat/%' }), undefined);
  await notice({ conversationId: 'mine', taskId: 'related' })!();
  assert.deepEqual(route.peek(), { view: 'chat', id: 'mine' });
  assert.equal(toasts.peek().length, 0);
  await notice({ conversationId: 'hidden' })!();
  assert.deepEqual(route.peek(), { view: 'chat', id: 'hidden' }, 'hidden from the list, but still my chat');
  putTask(task('1.1.9'));
  conversations.value = [{ ...chat('1.1.9', 'human'), task: true }];
  await notice({ conversationId: '1.1.9' })!();
  assert.deepEqual(route.peek(), { view: 'tasks', task: '1.1.9' });
});

/** boot/desktop.ts draws panels (no node import): its openTarget alone, over the real noticeOpens; what it did, in order. */
async function openTarget(request: NavigateRequest): Promise<unknown[]> {
  const source = readFileSync(new URL('../../../src/ui/boot/desktop.ts', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const body = /export async function openTarget\(request: NavigateRequest\): Promise<void> \{([\s\S]*?)\n\}/.exec(source)![1]!;
  const did: unknown[] = [];
  const call = { set value(id: unknown) { did.push({ call: id }); } };
  const around = {
    noticeOpens, navigate: (to: unknown) => did.push(to), openTask: (id: string) => did.push({ task: id }), pushToast: (toast: Toast) => did.push(toast.title),
    tasks: { value: [] }, todos: { value: [] }, rpc: { call: async () => undefined }, fetchTask: async () => undefined,
    showMyIdRequest() {}, callRequest: call, focusMessage: { value: null },
  };
  const run = Function(...Object.keys(around), `${stripTypeScriptTypes(`async function run(request) {${body}\n}`)}\nreturn run;`)(...Object.values(around));
  await run(request);
  return did;
}

test('the click on a notice of Windows: my chat opens, a chat of agents only does not; its to-do or my list comes instead', async () => {
  conversations.value = [chat('mine', 'human'), chat('team'), { ...chat('1.1.12'), task: true }];
  assert.deepEqual(await openTarget({ conversationId: 'mine' }), [{ view: 'chat', id: 'mine' }]);
  assert.deepEqual(await openTarget({ conversationId: '1.1.12' }), [{ view: 'chat', id: '1.1.12' }], 'a task\'s room: the router opens the task');
  assert.deepEqual(await openTarget({ conversationId: 'team' }), [{ view: 'chats' }, 'This chat is no longer available to open here']);
  assert.deepEqual(await openTarget({ conversationId: 'team', taskId: '1.1.9' }), [{ task: '1.1.9' }]);
  assert.deepEqual(await openTarget({ conversationId: '1.1.12', call: true, chatRef: 'ref_1' }), [{ view: 'chat', id: '1.1.12' }, { call: { conversationId: '1.1.12', chatRef: 'ref_1' } }]);
  assert.deepEqual(await openTarget({ conversationId: 'team', call: true }), [{ view: 'chat', id: 'team' }, { call: { conversationId: 'team' } }], 'the floating bar\'s Call stays as it was');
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

test('a part still assigned to me opens its own chat, also once its parent became agent-only', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const parentId = '1.1.16', id = '1.1.17';
  replaceTasks([[task(parentId, { kind: 'quest' }), task(id, { parentId, assigneeKind: 'human', assigneeId: undefined })]], false);
  route.value = { view: 'chats' };
  for (const target of [{ conversationId: parentId, taskId: id }, { taskId: id }, { route: '#/tasks/' + id }]) {
    route.value = { view: 'chats' };
    conversations.value = [{ ...chat(parentId, 'human'), task: true, shared: true }];
    const click = notice(target);
    assert.ok(click);
    conversations.value = [{ ...chat(parentId), task: true, shared: true }];
    await click();
    assert.deepEqual(route.peek(), { view: 'tasks', task: id });
  }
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

test('a meeting reminder opens the meeting: a company meeting for everyone, an invite-only one only while invited', async (t) => {
  const restricted = { meeting: 'restricted' as const };
  conversations.value = [{ ...chat('company'), settings: { room: true } }, { ...chat('invited', 'human'), settings: restricted },
    { ...chat('explicit', 'per_2'), settings: restricted }, { ...chat('gone', 'human', 2), settings: restricted }];
  const get = t.mock.method(rpc, 'call', async (method: string, { id }: { id: string }) => {
    assert.equal(method, 'chats.get');
    return conversations.peek().find((c) => c.id === id);
  });
  for (const id of ['company', 'invited', 'explicit']) {
    await notice({ route: '#/meeting/' + id })!();
    assert.deepEqual(route.peek(), { view: 'meeting', chat: id });
    route.value = { view: 'chats' };
    await openMeetingNotice(id);
    assert.deepEqual(route.peek(), { view: 'meeting', chat: id }, 'also from a notice of Windows');
  }
  assert.equal(notice({ route: '#/meeting/gone' }), undefined);
  get.mock.mockImplementation(async () => { throw new Error('not found'); });
  await notice({ route: '#/meeting/explicit' })!();
  assert.deepEqual(route.peek(), { view: 'calls' }, 'the cached seat does not decide after withdrawal');
  route.value = { view: 'chats' };
  await openMeetingNotice('gone');
  assert.deepEqual(route.peek(), { view: 'calls' }, 'a withdrawn invitation leads to no meeting');
});
