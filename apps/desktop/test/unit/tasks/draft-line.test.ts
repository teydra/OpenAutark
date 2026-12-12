// The draft line (tasks.addLine {draft: true}; runtime/tasks/draft.ts): what the phone's bubble is still writing stands as
// one task row from its first word to Send, the audio pieces as its files; hidden from lists without a status, wakes nobody.
// Owns: these assertions only. Never: the line rule (add-line.test.ts) or the sync (devices/sync-draft-line.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { fileUses } from '../../../src/runtime/files/references.ts';
import { LINE_TEXT_MAX, type AddLineResult } from '../../../src/shared/model/task-center.ts';
import { isInterruptedDraft, DRAFT_IDLE_MS, type TaskView } from '../../../src/shared/model/tasks.ts';
import { agent } from '../chat/harness.ts';
import { pid } from './draft-id.ts';
import { OWNER, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

function setup() {
  const f = rpcFixture({ table: createHandlerTable() });
  const owner = new TestClient(f.server, OWNER);
  const add = (params: Record<string, unknown>) => owner.call<AddLineResult>('tasks.addLine', params);
  const upload = async (name: string) => ({ fileId: (await owner.call<{ id: string }>('files.upload', { name, mime: 'audio/mp4', dataBase64: Buffer.from(`bytes of ${name}`).toString('base64') })).id, name });
  const rows = () => f.db.all<{ id: string; status: string }>('SELECT id, status FROM tasks');
  return { ...f, owner, add, upload, rows };
}

test('a draft is one hidden row: newer words replace older ones, a late older write and a write without words keep them, nobody is woken', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  f.org.add(agent('ag_ava', 'Ava'));
  const made = (await f.add({ draft: true, clientId: 'd1', taskId: pid('d1'), text: 'Call Anna', seq: 1, open: true, from: 'phone' })).tasks[0];
  assert.equal(made.status, 'draft');
  assert.equal(made.id, pid('d1'), 'the row lives under the id the phone made');
  await f.add({ draft: true, clientId: 'd1', taskId: made.id, text: 'Call Anna /18:00\nabout the fair', seq: 3 });
  await f.add({ draft: true, clientId: 'd1', taskId: made.id, text: 'Call', seq: 2 });
  await f.add({ draft: true, clientId: 'd1', taskId: made.id, pieces: 2, seq: 4 });
  const row = f.tasks.get(made.id, { drafts: true })!;
  assert.equal(row.notes, 'Call Anna /18:00\nabout the fair');
  assert.deepEqual(row.ledger.draft, { clientId: 'd1', seq: 4, pieces: 2, open: true });
  assert.equal(f.rows().length, 1);
  assert.equal(f.wakeRows().length, 0);
  assert.equal(row.conversationId, undefined);
  assert.ok(f.of('task.upserted').filter((task) => task.id === made.id && task.status === 'draft').length >= 4, 'the windows hear every write');
  assert.deepEqual(await f.owner.call<TaskView[]>('tasks.list', {}), []);
  assert.deepEqual(await f.owner.call<TaskView[]>('todos.list'), []);
  assert.deepEqual((await f.owner.call<TaskView[]>('tasks.list', { status: ['draft'] })).map((task) => task.id), [made.id]);
  assert.equal(isInterruptedDraft(row, row.updatedAt), false, 'its bubble is open and writing');
  assert.equal(isInterruptedDraft(row, row.updatedAt + DRAFT_IDLE_MS), true, 'its app was killed');
  await assert.rejects(f.add({ draft: true, clientId: 'd1', taskId: made.id, text: 'x'.repeat(LINE_TEXT_MAX + 1) }), /text/);
});

test('Send turns the draft row into the line: same id, its words, its 25 audio pieces plus the send\'s shot, one task – also sent again', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  f.org.add(agent('ag_ava', 'Ava'));
  const id = (await f.add({ draft: true, clientId: 'd2', taskId: pid('d2'), text: 'Fix the header', from: 'phone' })).tasks[0].id;
  for (let n = 1; n <= 25; n++) await f.add({ draft: true, clientId: 'd2', taskId: id, attachments: [await f.upload(`piece-${n}.m4a`)] });
  const shot = await f.upload('shot.jpg');
  const sent = await f.add({ clientId: 'd2', taskId: id, from: 'phone', attachments: [shot] }); // no words: the row's
  assert.deepEqual(sent.failed, []);
  assert.deepEqual(sent.tasks.map((task) => task.id), [id]);
  const row = f.tasks.get(id)!;
  assert.notEqual(row.status, 'draft');
  assert.equal(row.title, 'Fix the header');
  assert.equal(row.files!.length, 26, 'merged, nothing replaced');
  assert.notEqual(row.assigneeKind, 'human', 'it goes to the router like any line');
  const again = await f.add({ clientId: 'd2', taskId: id, from: 'phone' });
  const withWords = await f.add({ clientId: 'd2', taskId: id, text: 'Fix the header', from: 'phone' });
  assert.deepEqual([again.tasks[0].id, withWords.tasks[0].id, f.rows().length], [id, id, 1]);
  assert.deepEqual(again.failed, []);
  // The answer was lost: the phone sends the whole Send again, files and all.
  await f.add({ clientId: 'd2', taskId: id, text: 'Fix the header', from: 'phone', attachments: [shot] });
  assert.deepEqual([f.rows().length, f.tasks.get(id)!.files!.length], [1, 26], 'one line, no attachment twice');
});

test('a piece that arrives after Send still lands on the line; the words stay as sent', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const id = (await f.add({ draft: true, clientId: 'd3', taskId: pid('d3'), text: 'Water the plants' })).tasks[0].id;
  await f.add({ clientId: 'd3', taskId: id });
  const late = await f.upload('late.m4a');
  const answer = await f.add({ draft: true, clientId: 'd3', taskId: id, text: 'other words', attachments: [late] });
  assert.equal(answer.tasks[0].id, id);
  assert.equal(answer.tasks[0].status, 'open', 'the answer says the line is sent');
  assert.deepEqual(answer.tasks[0].files!.map((file) => file.name), ['late.m4a'], 'and lists the file it stored: the phone releases its copy only then');
  assert.deepEqual(f.tasks.get(id)!.files!.map((file) => file.name), ['late.m4a']);
  assert.equal(f.tasks.get(id)!.title, 'Water the plants');
  assert.equal(f.rows().length, 1);
});

test('a draft\'s audio piece counts as used before and after Send; deleting a draft removes the row and wakes nobody', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const piece = await f.upload('piece.m4a');
  const id = (await f.add({ draft: true, clientId: 'd4', taskId: pid('d4'), text: 'a note', attachments: [piece] })).tasks[0].id;
  const used = () => fileUses(f.db, piece.fileId).other.includes('task');
  assert.ok(used());
  await f.add({ clientId: 'd4', taskId: id });
  assert.ok(used());
  const other = (await f.add({ draft: true, clientId: 'd5', taskId: pid('d5'), text: 'gone' })).tasks[0].id;
  const wakes = f.wakeRows().length;
  await f.owner.call('tasks.delete', { id: other });
  assert.equal(f.rows().some((row) => row.id === other), false);
  assert.equal(f.wakeRows().length, wakes);
});

test('a draft write needs the id the phone made: another shape, or a real task\'s id, is refused', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  await assert.rejects(f.add({ draft: true, clientId: 'x1', text: 'no id' }), /task id the phone made/);
  await assert.rejects(f.add({ draft: true, clientId: 'x1', taskId: 'task_short', text: 'short id' }), /task id the phone made/);
  await assert.rejects(f.add({ draft: true, clientId: 'x1', taskId: pid('x1').toUpperCase(), text: 'upper case' }), /task id the phone made/);
  const real = f.tasks.create({ title: 'a real task', assigneeKind: 'human', createdBy: 'human' });
  await assert.rejects(f.add({ draft: true, clientId: 'x2', taskId: real.id, text: 'takes over a task' }), /task id the phone made/);
  assert.equal(f.rows().length, 1, 'no row was made');
});

test('a Send that fails on its second line is no Send: the draft stays whole, no line is made, nobody is woken, the windows hear the draft again', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  f.org.add(agent('ag_ava', 'Ava'));
  const id = (await f.add({ draft: true, clientId: 's1', taskId: pid('s1'), text: 'first line\nsecond line', seq: 2, attachments: [await f.upload('p.m4a')] })).tasks[0].id;
  const real = f.tasks.create.bind(f.tasks);
  let made = 0;
  (f.tasks as { create: typeof f.tasks.create }).create = (...args) => { if (++made === 2) throw new Error('second line failed'); return real(...args); };
  const wakes = f.wakeRows().length;
  await assert.rejects(f.add({ clientId: 's1', taskId: id, from: 'phone' }), /Something went wrong/);
  (f.tasks as { create: typeof f.tasks.create }).create = real;
  const row = f.tasks.get(id, { drafts: true })!;
  assert.deepEqual([row.status, row.notes, row.files!.length, f.rows().length, f.wakeRows().length], ['draft', 'first line\nsecond line', 1, 1, wakes]);
  assert.equal(f.of('task.upserted').filter((task) => task.id === id).at(-1)!.status, 'draft', 'the window shows the draft, not the half-made line');
  const sent = await f.add({ clientId: 's1', taskId: id, from: 'phone' }); // the phone sends again: now it stands
  assert.equal(sent.tasks.length, 2);
  assert.deepEqual([sent.tasks[0].id, f.rows().length], [id, 2]);
});

test('a Send that carries more files answers with every stored file; a retried Send adds nothing twice and keeps the words', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  f.org.add(agent('ag_ava', 'Ava'));
  const first = await f.upload('first.m4a');
  const id = (await f.add({ draft: true, clientId: 's2', taskId: pid('s2'), text: 'Call Anna', attachments: [first] })).tasks[0].id;
  const shot = await f.upload('shot.jpg');
  await f.add({ clientId: 's2', taskId: id, from: 'phone' });
  const answer = await f.add({ clientId: 's2', taskId: id, text: 'changed words', from: 'phone', attachments: [shot, first] });
  assert.deepEqual(answer.tasks[0].files!.map((file) => file.name), ['first.m4a', 'shot.jpg']);
  assert.equal(answer.tasks[0].title, 'Call Anna', 'a retried Send never rewrites the line');
  assert.equal(f.rows().length, 1);
});
