// What the "Recording interrupted" card's buttons do (src/ui/tasks/draft-actions.ts, 12.12.2026): Continue on the PC fills the page's
// field and its send names the draft (tasks.addLine with the draft's clientId, no draft flag); on the phone it goes to the app;
// Delete asks first, then tasks.delete.
// Owns: these assertions. Never: a real runtime (rpc.call is a fake) or rendering.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { draftTask, piece } from './draft-fixtures.ts';

let refusal: string[] | undefined; // set: tasks.addLine comes back refusing these lines
const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  calls.push({ method, params });
  if (method === 'tasks.addLine' && refusal) return { tasks: [], failed: refusal };
  if (method === 'tasks.addLine') return { tasks: [{ id: 'task_draft0001', kind: 'todo', title: 'x', notes: '', status: 'open', assigneeKind: 'human', createdBy: 'human', priority: 0, ledger: {}, sort: 0, rev: 2, createdAt: 1, updatedAt: 1, steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false }], failed: [] };
  return undefined;
};
const { continueDraft, deleteDraft, sendDraft } = await import('../../../src/ui/tasks/draft-actions.ts');
const { sendLine } = await import('../../../src/ui/tasks/page-actions.ts');
const { NO_CHOICE } = await import('../../../src/shared/model/task-line.ts');
const { toasts } = await import('../../../src/ui/lib/toasts.ts');
const { lineOf, clearLine } = await import('../../../src/ui/tasks/page-state.ts');

/** What TaskInput.tsx submitLine does with the page's field: its text, files and the draft it holds go to sendLine; the field is cleared after. */
const submitLine = async (scope: 'main' | 'pane') => {
  const line = lineOf(scope);
  const sent = await sendLine(line.text.peek(), NO_CHOICE, line.files.peek(), undefined, line.continues.peek() ?? undefined);
  if (sent) clearLine(line);
  return Boolean(sent);
};

const PC = { can: () => false, send: () => { throw new Error('no phone'); } };

test('Continue on the PC: the field holds the draft\'s text and pieces; its send names the draft by task id, once, without a draft flag', async () => {
  clearLine(lineOf('main'));
  const task = draftTask({ notes: 'The whole saved text', files: [piece(1), piece(2)] });
  assert.equal(continueDraft(task, 'main', PC), 'pc');
  const line = lineOf('main');
  assert.equal(line.text.value, 'The whole saved text');
  assert.deepEqual(line.files.value.map((file) => file.fileId), [piece(1).fileId, piece(2).fileId]);
  line.text.value = 'The whole saved text, and one more word'; // the person adds to it
  calls.length = 0;
  assert.equal(await submitLine('main'), true);
  const [send] = calls;
  assert.equal(send.method, 'tasks.addLine');
  assert.deepEqual([send.params.taskId, send.params.clientId], ['task_draft0001', 'bub_1'], 'the SAME row becomes the line');
  assert.equal(send.params.text, 'The whole saved text, and one more word');
  assert.equal('draft' in send.params, false);
  assert.equal(send.params.attachments, undefined, 'the pieces are the row\'s already');
  assert.equal(line.continues.value, null, 'after the send everything is as before');
  assert.equal(line.text.value, '');
});

test('a normal line after that gets a fresh key again', async () => {
  const line = lineOf('main');
  line.text.value = 'Buy milk';
  calls.length = 0;
  await submitLine('main');
  assert.match(String(calls[0].params.clientId), /^up_/);
});

test('Continue does not overwrite a line the person is writing', () => {
  const line = lineOf('main');
  line.text.value = 'half a thought';
  assert.equal(continueDraft(draftTask(), 'main', PC), 'blocked');
  assert.equal(line.text.value, 'half a thought');
  clearLine(line);
});

test('Continue in the phone app goes to the app with the clientId and leaves the field alone; no port: the PC way', () => {
  const sent: unknown[] = [];
  assert.equal(continueDraft(draftTask(), 'main', { can: () => true, send: (draft) => (sent.push(draft), true) }), 'phone');
  assert.deepEqual(sent, [{ clientId: 'bub_1', taskId: 'task_draft0001' }]);
  assert.equal(lineOf('main').text.value, '');
  assert.equal(continueDraft(draftTask(), 'main', { can: () => true, send: () => false }), 'pc');
  clearLine(lineOf('main'));
});

test('Delete asks first (no: nothing called), then calls tasks.delete', async () => {
  calls.length = 0;
  assert.equal(await deleteDraft(draftTask(), async () => false), false);
  assert.deepEqual(calls, []);
  assert.equal(await deleteDraft(draftTask(), async () => true), true);
  assert.deepEqual(calls, [{ method: 'tasks.delete', params: { id: 'task_draft0001' } }]);
});

test('Send on the card: a refused Send shows its reason and returns false – the card and row stay', async () => {
  toasts.value = [];
  refusal = ['The text is too long'];
  try {
    assert.equal(await sendDraft(draftTask({ notes: 'The whole saved text' })), false);
  } finally { refusal = undefined; }
  assert.equal(toasts.value.length, 1);
  assert.equal(toasts.value[0]!.tone, 'error');
  assert.match(toasts.value[0]!.body ?? '', /too long/);
});

test('Send on the card: a sent draft returns true and shows no error', async () => {
  toasts.value = [];
  assert.equal(await sendDraft(draftTask({ notes: 'The whole saved text' })), true);
  assert.deepEqual(toasts.value, []);
});
