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

test('the chat on screen: the chat route\'s, or the open task\'s room – a part\'s is its top task\'s', () => {
  assert.equal(roomOf({ id: 'tk_top' }), 'tk_top');
  assert.equal(roomOf({ id: 'tk_part', parentId: 'tk_top' }), 'tk_top', 'one room per task');
  putTask(view('tk_top', { kind: 'quest' }));
  putTask(view('tk_part', { parentId: 'tk_top' }));
  route.value = { view: 'chat', id: 'ch_a' };
  assert.equal(shownConversationId.value, 'ch_a');
  route.value = { view: 'tasks', task: 'tk_part' };
  assert.equal(shownConversationId.value, 'tk_top', 'the part opens its task\'s room');
  assert.equal(activeConversationId.value, null, 'the chat route alone stays the chat route');
  route.value = { view: 'tasks', task: 'tk_unknown' };
  assert.equal(shownConversationId.value, 'tk_unknown', 'not loaded yet: its own id until the row says more');
  route.value = { view: 'tasks' };
  assert.equal(shownConversationId.value, null, 'the page: no chat');
  // A toast from the open task's room is seen already; one from another chat is not.
  assert.equal(atToastTarget({ conversationId: 'tk_top', taskId: 'tk_part' }, { view: 'tasks', task: 'tk_part' }, []), true);
  assert.equal(atToastTarget({ conversationId: 'ch_a' }, { view: 'tasks', task: 'tk_part' }, []), false);
  dropTask('tk_part');
  dropTask('tk_top');
  route.value = { view: 'tasks' };
});

test('the room\'s resting line is the task\'s state: the person\'s own "Yours" (from whom), else who has it and how it stands', () => {
  const nameOf = (id: string) => (id === 'ag_tom' ? 'Tom' : id);
  assert.equal(roomLine(view('a', { assigneeKind: 'human', assigneeId: undefined, createdBy: 'human' }), nameOf), 'Yours');
  assert.equal(roomLine(view('b', { assigneeKind: 'human', assigneeId: undefined, createdBy: 'ag_tom' }), nameOf), 'Yours · from Tom');
  assert.notEqual(roomLine(view('c', { assigneeKind: 'human', assigneeId: undefined, status: 'done', completedAt: 1 }), nameOf), 'Yours', 'finished: its state');
  assert.match(roomLine(view('d'), nameOf), /Tom/, 'an agent\'s: who has it');
  const face = read('lib/chat-face.tsx');
  assert.match(face, /const asking = task !== undefined && askFor\(task\.id\) !== undefined;/, 'the ask is read once');
  assert.match(face, /modelLimitLine\(task, .*, asking\)/, 'a pending ask wins over an old model-limit line');
  assert.match(face, /return task \? roomLine\(task, agentName, Date\.now\(\), dayZone\.value, heldTask\(task\), asking\) : membersLine\(chat\);/);
});

test('a phone that may not read chats is never left without a way on: every screen has Back or the tab bar', () => {
  const views = read('shell/views.ts');
  assert.match(views, /if \(current\.view === 'tasks'\) return !!current\.task && chatRouteAllowed\(\);/, 'a task link without chats is the Tasks page, not a pushed screen');
  assert.match(views, /case 'meeting': return \{ \.\.\.meetingBody\(current, true\), pushed, title: pushed \? '' : tabTitle\(\{ view: 'tasks' \}\) \};/, 'a meeting link without chats: the Tasks page with its title');
  const shell = read('shell/MobileShell.tsx');
  assert.match(shell, /const deep = view\.pushed \|\| !!view\.back \|\| terms;/, 'only a screen with Back, or the terms with their own Accept');
  assert.match(shell, /\{!deep && \(\s*<nav class="tab-bar"/, 'goes without the tab bar');
  assert.match(shell, /\{!view\.pushed && !terms && <TopRow /, 'and only a pushed screen brings its own top row');
});

test('#/tasks/<id> is the room as a chat; the chat itself has no right-click menu', () => {
  const views = read('shell/views.ts');
  assert.match(views, /default: return current\.task && chatRouteAllowed\(\) \? \{ key: 'tasks', body: h\(TasksPage, \{ task: current\.task \}\) \}/, 'the desktop: beside the list');
  assert.match(views, /return \{ key: `task:\$\{room\}`, body: h\(TaskChat, \{ key: room, taskId: id \}\) \};/, 'keyed by the room: a part of the same task opens in place');
  assert.match(views, /case 'tasks': return pushed && current\.task\s*\? \{ \.\.\.taskBody\(current\.task\), pushed, title: '' \}/, 'the phone: pushed, the chat\'s own row with Back');
  const header = read('chat/ChatHeader.tsx');
  for (const file of [header, read('chat/ChatRow.tsx'), read('chat/chat-actions.ts')]) assert.doesNotMatch(file, /[cC]ontextMenu/, 'no right-click menu on a chat (owner 17.12.2026)');
  const advanced = read('chat/details/Advanced.tsx');
  for (const [can, label] of [["archived ? 'chats.unarchive' : 'chats.archive'", 'Archive chat'], ["'chats.delete'", 'Delete chat']]) assert.ok(advanced.includes(`{!task && can(${can}) && `), `no "${label}" for a task's room`);
  assert.match(advanced, /const named = editable && !task && /, 'no Rename or image either');
  assert.match(header, /if \(chat\?\.task\) return backCell\(leaveTask\);/, 'Back on the desktop too');
});
