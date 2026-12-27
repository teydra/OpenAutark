// The Tasks page's calls (src/ui/tasks/page-actions.ts): the input line's lines – one tasks.addLine with the raw text,
// the person's phrase choice and the files, the titles that failed given back –, the task's edits as one tasks.update
// each, and the calendar entry's add, change and delete.
// Owns: these assertions only. Never: a real runtime (rpc.call is a fake) or rendering.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_CHOICE } from '../../../src/shared/model/task-line.ts';
import type { Task } from '../../../src/shared/model/tasks.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';

const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
let refuse = '';
let nextFailed: string[] = [];
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  calls.push({ method, params });
  if (refuse && params.text === refuse) throw new Error('refused');
  const id = `task_${String(calls.length).padStart(8, '0')}`;
  const view = (n: number, title: string) => ({ id: `${id.slice(0, -1)}${n}`, kind: 'todo', title, notes: '', status: 'open', assigneeKind: 'human', createdBy: 'human', priority: 0, ledger: {}, sort: 0, rev: 2, createdAt: 1, updatedAt: 1, steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false });
  if (method !== 'tasks.addLine') return view(0, String(params.text ?? 'T'));
  const failed = nextFailed;
  nextFailed = [];
  return { tasks: String(params.text).split('\n').filter((title) => !failed.includes(title)).map((title, index) => view(index + 1, title)), failed };
};
const { addEntry, moveRow, removeRow, sendLine, rename, setTime } = await import('../../../src/ui/tasks/page-actions.ts');

const FILE = { fileId: 'f'.repeat(64), name: 'receipt.pdf', mime: 'application/pdf', size: 3 };
const todo = { id: 'task_edit0001', rev: 7 } as Task;
/** The PC's answer: without a queue to wait in, a line never answers 'waits'. */
const answered = async (sent: ReturnType<typeof sendLine>) => { const result = await sent; assert.ok(result && result !== 'waits'); return result; };

test('one tasks.addLine call for the whole text: raw text, the choice, the files – nobody named', async () => {
  calls.length = 0;
  const choice = { picked: 'morgen', dropped: new Set(['freitag']) };
  const sent = await answered(sendLine('Milch kaufen\nAnna anrufen morgen', choice, [FILE]));
  assert.deepEqual(sent.failed, []);
  assert.deepEqual(sent.tasks.map((task) => task.title), ['Milch kaufen', 'Anna anrufen morgen'], 'the tasks that stand (the field names who got them)');
  assert.deepEqual(calls.map((call) => call.method), ['tasks.addLine']);
  const [only] = calls.map((call) => call.params);
  assert.deepEqual([only.text, only.quest, only.attachments, only.picked, only.dropped],
    ['Milch kaufen\nAnna anrufen morgen', undefined, [{ fileId: FILE.fileId, name: 'receipt.pdf' }], 'morgen', ['freitag']]);
  assert.equal('target' in only || 'private' in only, false, 'who gets it is the runtime\'s to say');
  assert.match(String(only.clientId), /^up_/, 'one idempotency key for the send');
});

test('the titles that did not stand are given back; a call that failed whole gives undefined', async () => {
  calls.length = 0;
  nextFailed = ['Zwei'];
  assert.deepEqual((await answered(sendLine('Eins\nZwei\nDrei', NO_CHOICE))).failed, ['Zwei']);
  assert.equal('picked' in calls[0].params || 'dropped' in calls[0].params, false, 'no choice: nothing sent');
  refuse = 'Hin';
  assert.equal(await sendLine('Hin', NO_CHOICE), undefined);
  refuse = '';
});

test('the task\'s edits: a title with its rev, a time or none', async () => {
  calls.length = 0;
  await rename(todo, 'Steuer 2026');
  await setTime(todo, 99);
  await setTime(todo, null);
  assert.deepEqual(calls.map((call) => call.params), [
    { id: todo.id, rev: 7, patch: { title: 'Steuer 2026' } },
    { id: todo.id, patch: { at: 99 } },
    { id: todo.id, patch: { at: null } },
  ]);
  assert.ok(calls.every((call) => call.method === 'tasks.update'));
});

test('a calendar entry: added with its notes, changed on its rev, deleted', async () => {
  calls.length = 0;
  const row = { id: 'cev_0001', rev: 3 } as Parameters<typeof moveRow>[0];
  await addEntry({ title: 'Standup', notes: 'room 2', startAt: 10, endAt: 20, allDay: false, kind: 'event', company: true });
  await moveRow(row, 30, 40, { title: 'Daily' });
  await removeRow(row);
  assert.deepEqual(calls.map((call) => call.method), ['calendar.add', 'calendar.move', 'calendar.remove']);
  const { clientId, ...added } = calls[0].params;
  assert.match(String(clientId), /^up_/);
  assert.deepEqual(added, { text: 'Standup\nroom 2', startAt: 10, endAt: 20, kind: 'event', company: true });
  assert.deepEqual(calls[1].params, { id: 'cev_0001', startAt: 30, endAt: 40, rev: 3, title: 'Daily' });
});
