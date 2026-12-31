// The tasks that have not reached the PC are one list: this page's own, and the line left on the PC from before. Each says
// whether it goes by itself or waits for a tap.
// Owns: these assertions only. Never: the queue and the tap (line-own-entries.test.ts, line-handover.test.ts) or the rows' markup.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { PendingLine } from '../../../src/ui/tasks/line-delivery.ts';
import { lineOf, waitingLines } from '../../../src/ui/tasks/page-state.ts';
import { unsentTasks } from '../../../src/ui/tasks/unsent-tasks.ts';

const own = (id: string, at: number, more: Partial<PendingLine> = {}): PendingLine =>
  ({ id, at, text: id, attachments: [], picked: null, dropped: [], sound: { files: [] }, ...more });
const file = (fileId: string) => ({ fileId, name: `${fileId}.wav`, mime: 'audio/wav', size: 1 });
const rows = () => unsentTasks.value.map((task) => [task.id, task.goes, task.onPc, task.files]);

beforeEach(() => {
  waitingLines.value = [];
  lineOf('main').onPc.value = undefined;
});

test('oldest first; one goes by itself unless the PC refused it or it was put aside; its files with their names, each once', () => {
  waitingLines.value = [own('later', 30), own('refused', 10, { refused: true, attachments: [file('a')], sound: { files: [file('a'), file('b')] } })];
  assert.deepEqual(rows(), [['refused', false, undefined, ['a.wav', 'b.wav']], ['later', true, undefined, []]]);
});

test('the line left on the PC from before waits for a tap, and is not a second row beside its entry here', () => {
  lineOf('main').onPc.value = { store: 's', rev: 6, text: 'Ask Ben', attachments: [file('a')] };
  waitingLines.value = [own('b', 10)];
  assert.deepEqual(rows(), [['line-s-6', false, true, ['a.wav']], ['b', true, undefined, []]]);
  waitingLines.value = [own('line-s-6', 0, { refused: true })];
  assert.deepEqual(rows(), [['line-s-6', false, undefined, []]]);
});
