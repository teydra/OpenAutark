// Feedback c0b0a7d6 (17.11.2026: three "Due: …" toasts stood far too long), Einfach-Runde 2 point 17 (30.11.2026): the
// runtime builds the one due notice (runtime/notify/due.ts) and the window's toast only replaces the toast under its tag and
// goes after its closeAfterMs; Open goes to the to-do for one, to its route (the Tasks page) for several; other to-do toasts
// keep their rule.
// Owns: these assertions only. Never: the status line's markup or a real window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toastNotification, toasts } from '../../../src/ui/lib/toasts.ts';
import { DueNotices } from '../../../src/runtime/notify/due.ts';

function ring(due: DueNotices, now: number, ...titles: string[]): void {
  for (const { notice } of due.notices(titles.map((title, at) => ({ who: 'human', title, body: 'Notes', taskId: `ta_${title.length}_${at}` })), now)) toastNotification(notice);
}

test('one due toast: replaced by the next, several say how many, Open to the to-do or the Tasks page, gone after 6 s', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  toasts.value = [];
  const due = new DueNotices();
  ring(due, 0, 'Call the bank');
  assert.equal(toasts.value.length, 1);
  assert.deepEqual([toasts.value[0].title, toasts.value[0].body, toasts.value[0].conversationId], ['Due: Call the bank', 'Notes', undefined]);
  assert.ok(toasts.value[0].taskId, 'one to-do: Open goes to it');
  t.mock.timers.tick(4_000);
  ring(due, 4_000, 'Send the invoice', 'Water the plants', 'Book the train');
  assert.equal(toasts.value.length, 1, 'never several stacked');
  assert.equal(toasts.value[0].title, '4 to-dos due');
  assert.equal(toasts.value[0].body, 'Call the bank · Send the invoice · Water the plants · Book the train');
  assert.deepEqual([toasts.value[0].taskId, toasts.value[0].route], [undefined, '#/tasks'], 'several: Open goes to the Tasks page');
  t.mock.timers.tick(5_999);
  assert.equal(toasts.value.length, 1);
  t.mock.timers.tick(1);
  assert.equal(toasts.value.length, 0, 'it goes by itself; the to-dos stay on the Tasks page');
  ring(due, 10_000, 'Next morning');
  assert.equal(toasts.value[0].title, 'Due: Next morning', 'a new group starts');
});

test('other to-do toasts keep their rule: they stay until Open or Dismiss', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  toasts.value = [];
  toastNotification({ kind: 'todo', title: 'Confirm the login', body: '', conversationId: 'ch_1', taskId: 'ta_9' });
  ring(new DueNotices(), 0, 'Call the bank');
  t.mock.timers.tick(60 * 60_000);
  assert.deepEqual(toasts.value.map((toast) => toast.title), ['Confirm the login']);
});
