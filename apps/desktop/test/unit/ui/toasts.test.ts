// The in-window toasts (src/ui/lib/toasts.ts): a toast expires after its time (6 s by default), one pushed with 0
// stays until it is dismissed, at most three at once (the oldest goes first); a runtime notification for a to-do or a
// blocker stays until Open or Dismiss (or until store-events drops it: its chat or the Tasks page open, its to-do finished),
// an important message goes after 20 s, a reply or a result expires.
// Owns: these assertions only. Never: the status line's markup (shell/StatusLine.tsx) or a real window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOTICE_ONLY_MS, dismissToast, dismissToastsWhere, pushToast, toastNotification, toasts } from '../../../src/ui/lib/toasts.ts';
import { atToastTarget, hearNotice, showStart } from '../../../src/ui/lib/store-events.ts';

const titles = () => toasts.value.map((toast) => toast.title);

test('a toast expires after its time; one pushed with 0 stays until dismissed; at most three at once', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  toasts.value = [];
  pushToast({ title: 'Copied', tone: 'info' }, 1500);
  pushToast({ title: 'Kept' }, 0);
  pushToast({ title: 'Default' });
  t.mock.timers.tick(1500);
  assert.deepEqual(titles(), ['Kept', 'Default']);
  t.mock.timers.tick(4500);
  assert.deepEqual(titles(), ['Kept'], 'the default time is 6 s');
  t.mock.timers.tick(30 * 24 * 60 * 60_000);
  assert.deepEqual(titles(), ['Kept'], 'no timer for 0');
  for (const title of ['a', 'b', 'c']) pushToast({ title }, 0);
  assert.deepEqual(titles(), ['a', 'b', 'c'], 'the oldest goes first');
  dismissToast(toasts.value[0].id);
  assert.deepEqual(titles(), ['b', 'c']);
});

test('a notification for a to-do or a blocker stays until Open or Dismiss; an important message goes after 20 s; a reply or a result expires', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  toasts.value = [];
  toastNotification({ kind: 'important', title: 'Max posted on X', body: 'The launch post is live', conversationId: 'ch_1' });
  toastNotification({ kind: 'reply', title: 'Max', body: 'Done.', conversationId: 'ch_1' });
  assert.deepEqual(titles(), ['Max posted on X', 'Max']);
  t.mock.timers.tick(6000);
  assert.deepEqual(toasts.value.map(({ title, body, conversationId }) => ({ title, body, conversationId })), [{ title: 'Max posted on X', body: 'The launch post is live', conversationId: 'ch_1' }], 'the reply expired');
  t.mock.timers.tick(NOTICE_ONLY_MS - 6000);
  assert.deepEqual(titles(), [], 'feedback F10: the important message went by itself (it stays unread in its chat)');
  toasts.value = [];
  for (const kind of ['todo', 'blocker', 'done'] as const) toastNotification({ kind, title: kind, body: '', taskId: 'task_1' });
  t.mock.timers.tick(60 * 60_000);
  assert.deepEqual(titles(), ['todo', 'blocker'], 'the result expired');
  assert.equal(toasts.value[0].taskId, 'task_1', 'Open goes to the to-do');
});

test('dismissToastsWhere drops only the toasts it picks (a chat opened, a to-do finished elsewhere)', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  toasts.value = [];
  toastNotification({ kind: 'important', title: 'In chat 1', body: '', conversationId: 'ch_1' });
  toastNotification({ kind: 'todo', title: 'To-do 1', body: '', taskId: 'task_1' });
  toastNotification({ kind: 'blocker', title: 'Blocker in chat 2', body: '', conversationId: 'ch_2', taskId: 'task_2' });
  const before = toasts.value;
  dismissToastsWhere((toast) => toast.conversationId === 'ch_3');
  assert.equal(toasts.value, before, 'none picked: the list is left as it is (no redraw)');
  dismissToastsWhere((toast) => toast.conversationId === 'ch_1');
  assert.deepEqual(titles(), ['To-do 1', 'Blocker in chat 2'], 'chat 1 opened');
  dismissToastsWhere((toast) => toast.taskId === 'task_1');
  assert.deepEqual(titles(), ['Blocker in chat 2'], 'to-do 1 answered on the phone');
  dismissToastsWhere((toast) => toast.taskId === 'task_2');
  assert.deepEqual(titles(), []);
});

const HOUR = 60 * 60_000;
/** What system.info says of a PC's start; `failed` names the version that did not install. */
const start = (version: string, at: number, text?: string, failed?: string, deviceId = 'dev_office') => ({
  deviceId, version, ...(text ? { notice: { id: `start:${at}`, text, at, ...(failed ? { failed: true as const, to: failed } : {}) } } : {}),
});
const FAILED = 'The update to 0.3.8 did not install · still on 0.3.6';

test('F25: a start notice saying an update did not install stays until Dismiss; "Updated to" goes by itself', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  toasts.value = [];
  showStart(start('0.3.6', HOUR, FAILED, '0.3.8'), HOUR);
  t.mock.timers.tick(HOUR);
  showStart(start('0.3.6', HOUR, FAILED, '0.3.8'), 9 * HOUR); // read again, long after: the same start still runs
  assert.deepEqual(toasts.value.map(({ title, tone }) => [title, tone]), [[FAILED, 'error']]);
  toasts.value = [];
  showStart(start('0.3.8', 2 * HOUR, 'Updated to 0.3.8 · 2 tasks continued'), 2 * HOUR);
  assert.deepEqual(titles(), ['Updated to 0.3.8 · 2 tasks continued']);
  t.mock.timers.tick(HOUR);
  assert.deepEqual(titles(), []);
});

test('23.12.2026: a later start takes the failed line away: by its own notice, and without one (or an old one) once the PC runs another version', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const failed = () => { toasts.value = []; showStart(start('0.3.6', HOUR, FAILED, '0.3.8'), HOUR); assert.deepEqual(titles(), [FAILED]); };
  failed();
  showStart(start('0.3.8', 2 * HOUR, 'Updated to 0.3.8 · 2 tasks continued'), 2 * HOUR);
  assert.deepEqual(titles(), ['Updated to 0.3.8 · 2 tasks continued'], 'only the good one is left');
  failed();
  showStart(start('0.3.8', 2 * HOUR), 2 * HOUR);
  assert.deepEqual(titles(), [], 'a start without a notice');
  failed();
  showStart(start('0.3.8', 2 * HOUR, 'Updated to 0.3.8 · 2 tasks continued'), 20 * HOUR);
  assert.deepEqual(titles(), [], 'a notice too old to show');
  failed();
  showStart(start('0.3.6', 2 * HOUR), 2 * HOUR);
  assert.deepEqual(titles(), [FAILED], 'still true: it stays');
});

test('23.12.2026: another PC\'s start, and any other toast, leave the failed line alone', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  toasts.value = [];
  showStart(start('0.3.6', HOUR, FAILED, '0.3.8'), HOUR);
  showStart(start('0.3.8', 2 * HOUR, 'Updated to 0.3.8 · 0 tasks continued', undefined, 'dev_home'), 2 * HOUR);
  toastNotification({ kind: 'todo', title: '3 to-dos due', body: '', tag: 'due' });
  assert.deepEqual(titles(), [FAILED, 'Updated to 0.3.8 · 0 tasks continued', '3 to-dos due']);
});

test('feedback F09/F10: important notices go by themselves after a while, with or without a chat; a to-do with a chat stays', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  toasts.value = [];
  toastNotification({ kind: 'important', title: 'office-pc is now linked', body: 'Remove it in Settings › Devices.' });
  toastNotification({ kind: 'important', title: 'Max posted on X', body: '', conversationId: 'ch_1' });
  toastNotification({ kind: 'todo', title: 'Confirm the login', body: '', conversationId: 'ch_1', taskId: 'task_1' });
  t.mock.timers.tick(6000);
  assert.deepEqual(titles(), ['office-pc is now linked', 'Max posted on X', 'Confirm the login'], 'longer than a reply');
  t.mock.timers.tick(NOTICE_ONLY_MS - 6000);
  assert.deepEqual(titles(), ['Confirm the login'], 'both important notices went, the to-do stays');
});

test('store-events: a toast is seen already where its Open leads – its chat, or the Tasks page (#/tasks) for a to-do outside a chat or on the For-you list', () => {
  const todo = { taskId: 'task_1' };
  assert.equal(atToastTarget({ conversationId: 'ch_a' }, { view: 'chat', id: 'ch_a' }, []), true);
  assert.equal(atToastTarget({ conversationId: 'ch_a' }, { view: 'chat', id: 'ch_b' }, []), false);
  assert.equal(atToastTarget(todo, { view: 'tasks' }, []), true);
  assert.equal(atToastTarget(todo, { view: 'team' }, []), false);
  const start = { conversationId: 'ch_a', tag: 'call-start:ch_c' };
  assert.equal(atToastTarget(start, { view: 'meeting', chat: 'ch_a' }, []), true, 'its meeting screen has the Join');
  assert.equal(atToastTarget(start, { view: 'meeting', chat: 'ch_b' }, []), false);
  assert.equal(atToastTarget({ conversationId: 'ch_a' }, { view: 'meeting', chat: 'ch_a' }, []), false, 'a chat line is not seen on the meeting screen');
  assert.equal(atToastTarget({ taskId: 'task_1', conversationId: 'ch_a' }, { view: 'tasks' }, []), false, 'a chat\'s to-do not on the list is seen in its chat');
  assert.equal(atToastTarget({ taskId: 'task_1', conversationId: 'ch_a' }, { view: 'tasks' }, [{ id: 'task_1' }]), true, 'its row on For you');
  assert.equal(atToastTarget({ conversationId: 'ch_a' }, { view: 'tasks' }, []), false, 'a chat message is seen in its chat');
});

test('11.1.30: a notice taken back by its tag closes that toast alone; one without a tag closes none', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  toasts.value = [];
  for (const tag of ['task:one', 'task:two']) toastNotification({ kind: 'important', title: tag, body: '', tag, closeAfterMs: 5 * 60_000 });
  t.mock.timers.tick(4 * 60_000);
  assert.deepEqual(titles(), ['task:one', 'task:two'], 'they stand as long as the notice says');
  const back = { kind: 'info', title: '', body: '', toast: false, clear: true } as const;
  hearNotice({ ...back, taskId: 'two' });
  assert.deepEqual(titles(), ['task:one', 'task:two'], 'a chat or to-do read elsewhere: the toasts have rules of their own');
  hearNotice({ ...back, tag: 'task:one' });
  assert.deepEqual(titles(), ['task:two']);
  t.mock.timers.tick(60_000);
  assert.deepEqual(titles(), []);
});
