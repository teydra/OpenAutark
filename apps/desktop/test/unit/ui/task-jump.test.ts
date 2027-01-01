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

test('an open ask asked in a chat opens the task\'s own chat – never the chat it was asked in (its whole history)', () => {
  conversations.value = [chat('ch_lea')];
  putTask(ask(A, 'ch_lea', 'msg_7'));
  startAt('#/tasks');
  openTask(A);
  focusTask(taskViews.peek().get(A)!);
  assert.equal(location.hash, `#/tasks/${A}`);
  assert.equal(focusMessage.value, null, 'no line of the other chat is named');
  dropTask(A);
});

test('an ask in a quest opens its own room at its line; jumpToMessage only names the line when that chat is on screen', () => {
  putTask(view('tk_top', { kind: 'quest' }));
  putTask(view('tk_part', { parentId: 'tk_top', assigneeKind: 'human', assigneeId: undefined, createdBy: 'ag_tom', messageId: 'msg_part', widget: { type: 'choice', options: ['A', 'B'] } as TaskView['widget'] })); // a tool ask: its line in its own room, no chat named
  startAt('#/tasks');
  openTask('tk_part');
  assert.equal(location.hash, '#/tasks/tk_part');
  const line = { conversationId: 'tk_part', messageId: 'msg_part' };
  focusTask(taskViews.peek().get('tk_part')!); // what the opened task's chat does (TaskChat), whatever led to it
  assert.deepEqual(focusMessage.value, line, 'its line in the room');
  focusMessage.value = null;
  openTask('tk_part');
  assert.deepEqual(focusMessage.value, line, 'on screen already: back to its line');
  focusMessage.value = { conversationId: 'tk_part', messageId: 'msg_hit' };
  focusTask(taskViews.peek().get('tk_part')!);
  assert.equal(focusMessage.value.messageId, 'msg_hit', 'a jump to another line there goes first');
  focusMessage.value = null;
  jumpToMessage('tk_part', 'msg_other');
  assert.equal(location.hash, '#/tasks/tk_part', 'the room is on screen: no navigation');
  assert.deepEqual(focusMessage.value, { conversationId: 'tk_part', messageId: 'msg_other' });
  jumpToMessage('ch_lea', 'msg_9');
  assert.equal(location.hash, '#/chat/ch_lea', 'another chat opens');
  dropTask('tk_part');
  dropTask('tk_top');
});

test('22.12.2026: a person\'s part without a line of its own opens its own room at the start, where it is drawn; an agent\'s part names no place', () => {
  putTask(view('tk_top', { kind: 'quest' }));
  putTask(view('tk_part', { parentId: 'tk_top', assigneeKind: 'human', assigneeId: undefined, notes: 'Ten are enough.' }));
  putTask(view('tk_agents', { parentId: 'tk_top' }));
  startAt('#/tasks');
  openTask('tk_part');
  focusTask(taskViews.peek().get('tk_part')!);
  assert.equal(focusMessage.value, null);
  focusTask(taskViews.peek().get('tk_agents')!);
  assert.equal(focusMessage.value, null);
  for (const id of ['tk_agents', 'tk_part', 'tk_top']) dropTask(id);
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

test('a cold start straight into a task (a notification, a link from outside): closeTask shows the Tasks page in place', () => {
  startAt(`#/tasks/${A}`);
  assert.equal(open(), A);
  closeTask();
  assert.deepEqual([...entries], ['#/tasks'], 'nothing of ours behind it: the page replaces the task');
  closeTask(); // nothing open: nothing happens
  assert.deepEqual([...entries], ['#/tasks']);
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

test('openAskedIn: an answered permission ask opens the room that asked; every other to-do stays where it is', () => {
  conversations.value = [chat('ch_lea'), chat('ch_inbox', 'inbox')];
  const permission = (askedIn?: string) => view(A, { assigneeKind: 'human', assigneeId: undefined, createdBy: 'system', ledger: askedIn ? { askedIn } : {} });

  putTask(permission('ch_lea'));
  startAt(`#/tasks/${A}`);
  openAskedIn(A);
  assert.equal(location.hash, '#/chat/ch_lea', 'from the task to the chat where the answer arrives');
  openAskedIn(A);
  assert.equal(entries.length, 2, 'already there: no second entry');

  putTask(view(B));
  putTask(permission(B));
  startAt(`#/tasks/${A}`);
  openAskedIn(A);
  assert.equal(open(), B, 'asked from a task: that task opens');

  for (const askedIn of [undefined, 'ch_inbox', 'ch_gone']) {
    putTask(permission(askedIn));
    startAt(`#/tasks/${A}`);
    openAskedIn(A);
    assert.equal(location.hash, `#/tasks/${A}`, `stays for ${askedIn}`);
  }
  dropTask(A);
  dropTask(B);
});
