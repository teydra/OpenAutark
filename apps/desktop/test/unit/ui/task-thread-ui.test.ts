// Task rooms in the window (Quests round 20.11.2026; src/ui/chat/threads.ts, src/ui/lib/router.ts roomOpensTask): a task's
// room (its id is the task's; the runtime marks it `task` – rebuild tasks P1, never the id's form) is in no list – one
// isTaskRoom check keeps it out (here: the chat list's nesting and "Share in chat"; rebuild tasks P6: message threads are gone,
// a former one is a sub-chat, a row like any other); a chat route to it (from a search hit or a notification tap) opens the
// task once the store knows it is one; its unread lines are a dot on the task (hasThreadNews), read from the store's
// summary once the store holds the thread.
// 04.12.2026 (a task opens as the normal chat, DESIGN-2 §2): #/tasks/<id> shows the room as a chat (shell/views.ts
// TaskChat); a part opens its top task's room (store.ts roomOf); the chat on screen is
// shownConversationId (the chat route's, or the open task's room); the header's resting line is the task's state
// (waiting.ts roomLine); the room's actions are the task's (tasks/TaskFacts.tsx); a toast from the open room is seen already.
// Owns: these assertions. Never: renders (the window tests do).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { hasThreadNews, isTaskRoom } from '../../../src/ui/chat/threads.ts';
import { nestChats } from '../../../src/ui/chat/list-order.ts';
import { shareChats } from '../../../src/ui/workspace/share-tab.ts';
import { lastChatId, rememberLastChat } from '../../../src/ui/shell/navigation.ts';
import { parseRoute, roomOpensTask } from '../../../src/ui/lib/router.ts';
import { activeConversationId, conversations, roomOf, route, shownConversationId } from '../../../src/ui/lib/store.ts';
import { atToastTarget } from '../../../src/ui/lib/store-events.ts';
import { dropTask, putTask } from '../../../src/ui/lib/task-map.ts';
import { roomLine } from '../../../src/ui/tasks/waiting.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (file: string) => readFileSync(path.join(UI, file), 'utf8');

const TASK = '1.3.58'; // any id a task has – a short id too (nothing reads its form)

function chat(id: string, extra: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    id, title: id, titleNamed: true, createdBy: 'human', pinned: false, settings: {}, lastSeq: 1, createdAt: 1, updatedAt: 1, lastMessageAt: 1,
    members: [{ conversationId: id, memberId: 'human', kind: 'human', role: 'owner', readSeq: 0, joinedAt: 1 }],
    unread: 0, working: [], openTasks: 0, ...extra,
  } as ConversationSummary;
}

function view(id: string, extra: Partial<TaskView> = {}): TaskView {
  return {
    id, kind: 'todo', title: id, notes: '', status: 'open', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'human', priority: 0,
    sort: 0, rev: 1, createdAt: 1, updatedAt: 1, steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false, ...extra,
  } as TaskView;
}

test('a task\'s thread is in no list: not a row of the chat list, nowhere to share a page', () => {
  const room = chat('ch_room0001');
  const thread = chat(TASK, { task: true });
  assert.deepEqual(nestChats([thread, room]).map((node) => node.chat.id), [room.id]);
  assert.deepEqual(shareChats([room, thread]).map((entry) => entry.id), [room.id]);
});

test('a chat route to a task\'s thread opens the task (search hit, notification tap); any other chat stays a chat', () => {
  const at = parseRoute(`#/chat/${TASK}`);
  assert.deepEqual(at, { view: 'chat', id: TASK }, 'the address alone says nothing');
  assert.deepEqual(roomOpensTask(at, chat(TASK, { task: true })), { view: 'tasks', task: TASK }, 'the store knows it is a task\'s room: its task opens');
  assert.equal(roomOpensTask(at, undefined), undefined, 'not known yet: it stays until the summary says so');
  assert.equal(roomOpensTask(parseRoute('#/chat/ch_ab12cd34'), chat('ch_ab12cd34')), undefined);
  assert.equal(roomOpensTask({ view: 'tasks' }, chat(TASK, { task: true })), undefined);
});

test('the desktop remembers only my chat, and checks again on return after membership changed', (t) => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
  } });
  const before = route.peek(), original = conversations.peek();
  conversations.value = [];
  route.value = { view: 'chat', id: '1.1.1' };
  const stop = rememberLastChat();
  t.after(() => {
    stop();
    route.value = before;
    conversations.value = original;
    if (saved) Object.defineProperty(globalThis, 'localStorage', saved);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  assert.equal(lastChatId(), null, 'the route arrived before the chat');
  const mine = chat('1.1.1');
  const team = chat('team');
  team.members[0] = { ...team.members[0], memberId: 'ag_a', kind: 'agent' };
  const staff = chat('staff');
  staff.members[0].memberId = 'per_1';
  const notMine = [team, staff, chat('by-id', { readOnly: true }), chat('old', { archivedAt: 2 }), chat(TASK, { task: true })];
  conversations.value = [mine, ...notMine];
  assert.equal(lastChatId(), mine.id);
  for (const other of notMine) {
    route.value = { view: 'chat', id: other.id };
    assert.equal(lastChatId(), mine.id, 'visiting ' + other.id + ' keeps my previous chat');
  }
  route.value = { view: 'tasks' };
  const left = chat(mine.id);
  left.members[0].leftAt = 3;
  left.members.push({ ...team.members[0], conversationId: left.id });
  conversations.value = [left];
  assert.equal(lastChatId(), null, 'now an agent room');
  for (const other of notMine) {
    conversations.value = [{ ...other, id: left.id }];
    assert.equal(lastChatId(), null, 'an older window could have remembered ' + other.id);
  }
});

test('hasThreadNews: the store\'s summary of the thread says it once the store holds it', () => {
  conversations.value = [];
  assert.equal(hasThreadNews(TASK), false, 'nothing known: no dot');
  conversations.value = [chat(TASK, { unread: 2 })];
  assert.equal(hasThreadNews(TASK), true);
  conversations.value = [chat(TASK, { unread: 0 })];
  assert.equal(hasThreadNews(TASK), false, 'read: the dot goes');
  conversations.value = [];
});
