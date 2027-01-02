// The status line's data and its connection line (ui/shell/notices.ts): providers are
// functions of signals, the order is priority then registration, one notice per id, at most two actions.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signal } from '@preact/signals';
import { NOTICE_PRIORITY, connectionNotice, orderNotices, registerNotice, visibleNotices } from '../../../src/ui/shell/notices.ts';
import type { Notice } from '../../../src/ui/shell/notices.ts';

const notice = (id: string, priority: number, extra: Partial<Notice> = {}): Notice => ({ id, tone: 'info', text: id, priority, ...extra });
const ids = (list: readonly Notice[]) => list.map((item) => item.id);

test('order: priority first, then the given order; one per id; empty text and extra actions dropped', () => {
  assert.deepEqual(ids(orderNotices([notice('a', 1), notice('b', 5), notice('c', 3)])), ['b', 'c', 'a']);
  assert.deepEqual(ids(orderNotices([notice('first', 2), notice('second', 2), notice('first', 9, { text: '' })])), ['first', 'second']);
  const run = () => undefined;
  const [many] = orderNotices([notice('m', 1, { actions: [{ label: 'A', run }, { label: 'B', run }, { label: 'C', run }] })]);
  assert.deepEqual(many.actions?.map((action) => action.label), ['A', 'B']);
});
