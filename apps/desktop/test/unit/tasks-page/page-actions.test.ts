// The Tasks page's calls (src/ui/tasks/page-actions.ts; review R2.4–R2.8, R2.13): the input line's lines – one
// one tasks.addLine (the one task door, Einfach-Runde 29.11.2026) with the raw text, the person's phrase choice,
// whom it goes to ("Send to…"), "Only me" and the files, the titles that failed given back –, and the task's edits as one tasks.update each: a new title (with the
// rev, so a concurrent change is never overwritten), a time or none, into a quest or out of it, Important.
// 04.12.2026: the field names no task to add a part to (a part is added in the task's chat).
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
  return { tasks: String(params.text).split('\n').filter((title) => !failed.includes(title)).map((title, index) => view(index + 1, title)), assistantId: 'ag_paula', failed };
};
const { sendLine, moveToQuest, rename, setImportant, setTime, told } = await import('../../../src/ui/tasks/page-actions.ts');

const FILE = { fileId: 'f'.repeat(64), name: 'receipt.pdf', mime: 'application/pdf', size: 3 };
const todo = { id: 'task_edit0001', rev: 7 } as Task;

test('one tasks.addLine call for the whole text: raw text, the choice, the slot, whom it goes to, Only me, the files; the assistant told once', async () => {
  calls.length = 0;
  const choice = { picked: 'morgen', dropped: new Set(['freitag']) };
  const sent = await sendLine('Milch kaufen\nAnna anrufen morgen', choice, { target: { kind: 'agent', id: 'ag_mira' }, private: false, files: [FILE] }, 5);
  assert.deepEqual(sent?.failed, []);
  assert.deepEqual(sent?.tasks.map((task) => task.title), ['Milch kaufen', 'Anna anrufen morgen'], 'the tasks that stand (the field names who got them)');
  assert.deepEqual(calls.map((call) => call.method), ['tasks.addLine']);
  const [only] = calls.map((call) => call.params);
  assert.deepEqual([only.text, only.quest, only.target, only.private, only.attachments, only.slotAt, only.picked, only.dropped],
    ['Milch kaufen\nAnna anrufen morgen', undefined, { kind: 'agent', id: 'ag_mira' }, false, [{ fileId: FILE.fileId, name: 'receipt.pdf' }], 5, 'morgen', ['freitag']]);
  assert.match(String(only.clientId), /^up_/, 'one idempotency key for the send');
  assert.deepEqual(told.value?.ids, ['task_00000001', 'task_00000002']);
});

test('the titles that did not stand are given back; a call that failed whole gives undefined', async () => {
  calls.length = 0;
  nextFailed = ['Zwei'];
  assert.deepEqual((await sendLine('Eins\nZwei\nDrei', NO_CHOICE))?.failed, ['Zwei']);
  assert.equal('private' in calls[0].params, false, 'Only me unsaid: the runtime\'s default');
  assert.equal('picked' in calls[0].params || 'dropped' in calls[0].params || 'slotAt' in calls[0].params, false, 'no choice, no slot: nothing sent');
  refuse = 'Hin';
  assert.equal(await sendLine('Hin', NO_CHOICE), undefined);
  refuse = '';
});

test('the detail\'s edits: title with its rev, a time or none, into a quest or out, Important', async () => {
  calls.length = 0;
  await rename(todo, 'Steuer 2026');
  await setTime(todo, { at: 99, minutes: null });
  await setTime(todo, { at: null, minutes: null });
  await moveToQuest(todo, 'task_quest0001');
  await moveToQuest(todo, null);
  await setImportant(todo, true);
  assert.deepEqual(calls.map((call) => call.params), [
    { id: todo.id, rev: 7, patch: { title: 'Steuer 2026' } },
    { id: todo.id, patch: { at: 99, minutes: null } },
    { id: todo.id, patch: { at: null, minutes: null } },
    { id: todo.id, patch: { parentId: 'task_quest0001' } },
    { id: todo.id, patch: { parentId: null } },
    { id: todo.id, patch: { priority: 1 } },
  ]);
  assert.ok(calls.every((call) => call.method === 'tasks.update'));
});
