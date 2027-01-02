// Which chats a task surface may open and how a task opens and closes (src/ui/tasks/jump.ts – 04.12.2026, a task opens
// as the normal chat: openTask(id) is the one door): ordinary chats in the store open; the app-owned anchor chats – the task
// center's Inbox and the To-do chat – never do, also once a conversation.upserted event or a lookup has put them into the
// store, so their tasks open as the task instead. The open task is the route's #/tasks/<id> – opened from anywhere it is a
// history entry Back closes, a wide layout's switch to another task replaces it, closeTask returns to where the person came from (a chat,
// the page, a link), and only a cold start straight into a task falls back to the Tasks page in place. An open ask asked in
// a chat opens that chat at its line ("Can't do…" opens the task's own chat); an agent's part
// opens its task's room, a person's its own, at its line (jumpToMessage only names the line: MessageList pages to it).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary, SystemChat } from '../../../src/shared/model/chat.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { isMobile } from '../../../src/ui/lib/platform.ts';
import { parseRoute } from '../../../src/ui/lib/router.ts';
import { focusMessage } from '../../../src/ui/lib/shell-state.ts';
import { conversations, route } from '../../../src/ui/lib/store.ts';
import { dropTask, putTask, taskViews } from '../../../src/ui/lib/task-map.ts';
import { canOpenChat, closeTask, focusTask, jumpToMessage, openAskedIn, openTask } from '../../../src/ui/tasks/jump.ts';
import { autarkBack } from '../../../src/ui/pwa/back.ts';

function chat(id: string, system?: SystemChat): ConversationSummary {
  return {
    id, title: id, members: [], settings: system ? { hiddenFromList: true, system } : {}, createdAt: 0, unread: 0, working: [],
  } as unknown as ConversationSummary;
}

function view(id: string, extra: Partial<TaskView> = {}): TaskView {
  return {
    id, kind: 'todo', title: id, notes: '', status: 'open', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'human', priority: 0,
    sort: 0, rev: 1, createdAt: 1, updatedAt: 1, steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false, ...extra,
  } as TaskView;
}

/** Tom's open question to the person, asked in `conversationId` at line `messageId`. */
const ask = (id: string, conversationId: string, messageId: string) => view(id, {
  assigneeKind: 'human', assigneeId: undefined, createdBy: 'ag_tom', conversationId, messageId, widget: { type: 'choice', options: ['A', 'B'] } as TaskView['widget'],
});

const A = 'task_aaaaaaaa01';
const B = 'task_bbbbbbbb02';

// The router writes the hash in a window: a small history stand-in (entries with their state, push, replace, back with its
// popstate). `length` counts entries a page before ours left too, as a real window's does.
const entries: string[] = ['#/tasks'];
const states: unknown[] = [null];
let at = 0;
Object.assign(globalThis, {
  location: { get hash() { return entries[at]; } },
  history: {
    get length() { return entries.length + 1; },
    get state() { return states[at]; },
    pushState: (state: unknown, _title: string, hash: string) => { entries.splice(at + 1); states.splice(at + 1); entries.push(hash); states.push(state); at++; },
    replaceState: (state: unknown, _title: string, hash: string) => { entries[at] = hash; states[at] = state; },
    back: () => { if (at > 0) at--; route.value = parseRoute(entries[at]); },
  },
});

/** Starts from `hash` as the only entry of ours (a cold start or a link straight to it). */
function startAt(hash: string): void {
  entries.splice(0, entries.length, hash);
  states.splice(0, states.length, null);
  at = 0;
  route.value = parseRoute(hash);
  focusMessage.value = null;
}

const open = () => { const current = route.value; return current.view === 'tasks' ? current.task ?? null : null; };

test('ordinary chats open; the Inbox and the To-do chat never do, even when they are in the store', () => {
  conversations.value = [chat('ch_lea'), chat('ch_inbox', 'inbox'), chat('ch_todo', 'todo'), chat('ch_customize', 'customize')];
  assert.equal(canOpenChat('ch_lea'), true);
  assert.equal(canOpenChat('ch_customize'), true, 'the Customize chat is a chat the person works in');
  assert.equal(canOpenChat('ch_inbox'), false, 'the Inbox only holds intake records');
  assert.equal(canOpenChat('ch_todo'), false, 'the To-do chat only anchors the person\'s to-dos');
  assert.equal(canOpenChat('ch_unknown'), false, 'not in the store: not openable from here');
});

test('openTask: an ask in the Inbox opens as the task, not the hidden chat; closeTask shows the page', () => {
  conversations.value = [chat('ch_lea'), chat('ch_inbox', 'inbox')];
  putTask(ask(A, 'ch_inbox', 'msg_1'));
  startAt('#/tasks');
  openTask(A);
  assert.equal(open(), A);
  assert.equal(location.hash, `#/tasks/${A}`);
  assert.ok(!entries.some((hash) => hash.includes('ch_inbox')), 'never navigates to the Inbox');
  closeTask();
  assert.equal(location.hash, '#/tasks', 'closing shows the page');
  assert.equal(open(), null);
  dropTask(A);
});

test('on the page: a row opens #/tasks/<id> as a new entry (the day kept), another row replaces it, closeTask and Back close it', () => {
  startAt('#/tasks?date=2026-11-21');
  openTask(A);
  assert.deepEqual([...entries], ['#/tasks?date=2026-11-21', `#/tasks/${A}?date=2026-11-21`], 'the day stays');
  openTask(B);
  assert.deepEqual([...entries], ['#/tasks?date=2026-11-21', `#/tasks/${B}?date=2026-11-21`], 'a switch replaces the entry');
  closeTask();
  assert.equal(at, 0, 'closing went back to the page it was opened from');
  assert.equal(open(), null);
  openTask(A);
  (globalThis as unknown as { history: History }).history.back();
  assert.equal(open(), null, 'Back closes it the same way');
});

test('on a phone a task opened from another task returns there first, then to the original chat', (t) => {
  const prior = isMobile.peek();
  t.after(() => { isMobile.value = prior; });
  isMobile.value = true;
  startAt('#/chat/ch_lea');
  openTask(A);
  openTask(B);
  assert.equal(autarkBack(), true);
  assert.equal(open(), A);
  closeTask();
  assert.equal(location.hash, '#/chat/ch_lea');
});

test('Back from a task returns to where the person came from – a chat, a link, the side pane – also after a switch', () => {
  startAt('#/chat/ch_lea');
  openTask(B);
  assert.equal(location.hash, `#/tasks/${B}`);
  closeTask();
  assert.equal(location.hash, '#/chat/ch_lea', 'back in the chat it was opened from, not the Tasks page');
  assert.equal(open(), null);
  startAt('#/chat/ch_lea');
  openTask(A);
  openTask(B); // a chip in A's chat opens B: a replace
  closeTask();
  assert.equal(location.hash, '#/chat/ch_lea', 'a switch keeps where the first task was opened from');
  startAt('#/team/ag_tom');
  openTask(A); // the side pane's or a link's openTask
  closeTask();
  assert.equal(location.hash, '#/team/ag_tom');
});

test('the phone\'s Back (the Android app and the iPhone edge swipe call window.autarkBack) closes a task by the same rule', () => {
  startAt('#/chat/ch_lea');
  openTask(A);
  assert.equal(autarkBack(), true);
  assert.equal(location.hash, '#/chat/ch_lea', 'back in the chat, not pushed onto the Tasks page');
  startAt(`#/tasks/${A}`);
  assert.equal(autarkBack(), true);
  assert.deepEqual([...entries], ['#/tasks'], 'a cold start: the Tasks page in place');
  assert.equal(autarkBack(), false, 'on the Tasks page nothing is left: the app goes to the background');
});
