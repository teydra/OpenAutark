// Task rooms in the window (Quests round 20.11.2026; src/ui/chat/threads.ts, src/ui/lib/router.ts roomOpensTask): a task's
// room (its id is the task's; the runtime marks it `task` – rebuild tasks P1, never the id's form) is in no list – one
// isTaskRoom check keeps it out (here: the chat list's nesting and "Share in chat"; rebuild tasks P6: message threads are gone,
// a former one is a sub-chat, a row like any other); a
// chat route to it (from a search hit or a notification tap) opens the task once the store knows it is one; its unread lines are a dot on the task (hasThreadNews), read from the store's
// summary once the store holds the thread.
// Owns: these assertions. Never: renders (TaskThread.tsx is placed and checked with the new Tasks page).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { hasThreadNews, isTaskRoom } from '../../../src/ui/chat/threads.ts';
import { nestChats } from '../../../src/ui/chat/list-order.ts';
import { shareChats } from '../../../src/ui/workspace/share-tab.ts';
import { parseRoute, roomOpensTask } from '../../../src/ui/lib/router.ts';
import { conversations } from '../../../src/ui/lib/store.ts';

const TASK = '1.3.58'; // any id a task has – a short id too (nothing reads its form)

function chat(id: string, extra: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    id, title: id, titleNamed: true, createdBy: 'human', pinned: false, settings: {}, lastSeq: 1, createdAt: 1, updatedAt: 1, lastMessageAt: 1,
    members: [{ conversationId: id, memberId: 'human', kind: 'human', role: 'owner', readSeq: 0, joinedAt: 1 }],
    unread: 0, working: [], openTasks: 0, ...extra,
  } as ConversationSummary;
}

test('isTaskRoom: a task\'s room – never a plain chat or a sub-chat', () => {
  assert.equal(isTaskRoom(chat(TASK, { task: true })), true);
  assert.equal(isTaskRoom(chat('task_ab12cd34')), false, 'an id that only looks like a task\'s is a chat');
  assert.equal(isTaskRoom(chat('ch_ab12cd34')), false);
  assert.equal(isTaskRoom(chat('ch_ab12cd34', { settings: { parentId: 'ch_zz12cd34' } })), false, 'a sub-chat (a former thread too) is a row');
});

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

test('hasThreadNews: the store\'s summary of the thread says it once the store holds it', () => {
  conversations.value = [];
  assert.equal(hasThreadNews(TASK), false, 'nothing known: no dot');
  conversations.value = [chat(TASK, { unread: 2 })];
  assert.equal(hasThreadNews(TASK), true);
  conversations.value = [chat(TASK, { unread: 0 })];
  assert.equal(hasThreadNews(TASK), false, 'read: the dot goes');
  conversations.value = [];
});
