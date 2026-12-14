// What a 0.3.57 PC needs of a task while protocol 4 still links fully (devices/floor.ts LINK_FLOOR = 4). That PC reads and
// writes: `depends_on` (the order, beside the wait's ids), `private`, a checklist as BOTH `ledger.plan` lines and
// `ledger.checklist` items, a timer's time in its widget (beside the row's `at`), an ask as a ```ui block in its asker's line
// (its chat draws the control from that line) beside the widget on the row, and a note on a waiting task as a row of
// `schedules` (its scheduler fires it, with its words). Rebuild C's one-home cutover (branch nora/c-one-home-cutover:
// requester, waiting_on.ids as the only order, no widget.at, no ledger.plan, the ask drawn from its row, a look held on
// the wait) changes each of them, so it lands with the change that raises the floor (A's protocol cutover), never before.
// These tests hold what that PC needs – from invented rows, through the same code a link uses (devices/sync/tables.ts) – and
// fail when a change drops one while the floor is 4. The change that raises the floor replaces this file with the new contract.
// Owns: these assertions only. Never: real devices, the network or a company database.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { LINK_FLOOR } from '../../../src/runtime/devices/floor.ts';
import { TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { uiBlocksOf } from '../../../src/shared/blocks/parse.ts';
import { readChecklist } from '../../../src/shared/model/task-plan.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import { agent, center } from '../task-center/fixture.ts';

const NOTES = 'The cardboard moon needs a hat. Pick one for the imaginary moon parade.';

type Row = Record<string, unknown>;

/** The task row as the link sends it: its columns (devices/sync/tables.ts tasks; the sync does not compare `updated_at` and `client_id`). */
const wire = (db: Db, id: string): Row => ({ ...db.get<Row>('SELECT * FROM tasks WHERE id = ?', [id]) });
const column = <T>(row: Row, name: string): T => JSON.parse(String(row[name])) as T;

function setup() {
  const h = center();
  h.org.add(agent('ag_fixture_a', 'Fixture A'));
  h.org.add(agent('ag_fixture_b', 'Fixture B'));
  return h;
}

test('while the floor is 4 the contract below stands; raising it is the time to replace this file', () => {
  assert.equal(LINK_FLOOR, 4, 'a PC on 0.3.57 links fully: change how a task is stored together with the change that raises the floor, and say how the old PC updates');
});

test('the order a task comes after is in `depends_on`, beside the ids of its wait', () => {
  const h = setup();
  const first = h.tasks.create({ title: 'Fold the paper star', assigneeId: 'ag_fixture_b', createdBy: HUMAN_ID });
  const second = h.tasks.create({ title: 'Hang the paper star', assigneeId: 'ag_fixture_a', createdBy: HUMAN_ID, dependsOn: [first.id] });
  const row = wire(h.db, second.id);
  assert.deepEqual(column<string[]>(row, 'depends_on'), [first.id]);
  assert.deepEqual(column<{ on: string; ids: string[] }>(row, 'waiting_on').ids, [first.id]);
});

test('a checklist is stored as lines and as items, in step, and a line a 0.3.57 PC ticked is read into the items', () => {
  const h = setup();
  const task = h.tasks.create({ title: 'Arrange the felt planets', assigneeId: 'ag_fixture_a', createdBy: HUMAN_ID });
  h.tasks.update(task.id, { checklist: [{ text: 'Count the felt planets', done: true }, { text: 'Arrange the felt planets', done: false }] }, 'ag_fixture_a');
  const ledger = column<{ plan: string[]; checklist: Array<{ id: string; text: string; done: boolean }> }>(wire(h.db, task.id), 'ledger');
  assert.deepEqual(ledger.plan, ['✓ Count the felt planets', 'Arrange the felt planets']);
  assert.deepEqual(ledger.checklist.map((item) => [item.text, item.done]), [['Count the felt planets', true], ['Arrange the felt planets', false]]);
  // The row comes back from the 0.3.57 PC with only its lines changed (it knows no items): the lines win.
  const back = { ...wire(h.db, task.id), ledger: JSON.stringify({ ...ledger, plan: ['✓ Count the felt planets', '✓ Arrange the felt planets'] }), rev: 7 };
  TABLE.get('tasks')!.write!(back, { s: h.services, first: false }, true);
  assert.deepEqual(readChecklist(h.tasks.get(task.id)!.ledger).map((item) => [item.id, item.done]), [[ledger.checklist[0].id, true], [ledger.checklist[1].id, true]]);
});

test('a timer keeps its time in its widget beside the row\'s `at`', async () => {
  const h = setup();
  const out = await h.call('ag_fixture_a', 'tasks.add', { title: 'Watch the paper rocket', for: 'person', ask: { type: 'timer', label: 'Watch the paper rocket', duration: 'PT10M' } });
  assert.equal(out.error, false, out.text);
  const row = wire(h.db, String(out.data?.taskId));
  const widget = column<{ type: string; at?: string }>(row, 'widget');
  assert.equal(widget.type, 'timer');
  assert.equal(typeof row.at, 'number');
  assert.equal(widget.at, new Date(row.at as number).toISOString(), 'what a 0.3.57 PC reads of the time');
});

test('an ask is the widget on its row AND a ```ui block, with the same id, in its asker\'s line – the chat of a 0.3.57 PC draws it from the line', async () => {
  const h = setup();
  const out = await h.call('ag_fixture_a', 'tasks.add', { title: 'Which hat should the cardboard moon wear?', for: 'person', notes: NOTES, ask: { type: 'choice', options: ['Striped paper hat', 'Spotted paper hat'] } });
  assert.equal(out.error, false, out.text);
  const row = wire(h.db, String(out.data?.taskId));
  const widget = column<{ id: string; type: string }>(row, 'widget');
  const line = h.chats.message(String(row.message_id))!;
  const blocks = uiBlocksOf(line.body);
  assert.equal(blocks.length, 1, 'the control is in the line\'s text');
  assert.equal(blocks[0].block.id, widget.id);
  assert.equal(blocks[0].block.type, 'choice');
  assert.ok(line.body.startsWith(NOTES));
});

test('a note on a waiting task is a row of `schedules` with its words, its time and its task – the wait itself holds none of it', async () => {
  const h = setup();
  const task = h.tasks.create({ title: 'Arrange the felt planets', assigneeId: 'ag_fixture_a', createdBy: HUMAN_ID });
  h.tasks.update(task.id, { status: 'waiting', waitingOn: { on: 'outside', why: 'The pretend moon parade' } }, 'ag_fixture_a');
  const before = column<{ note?: string }>(wire(h.db, task.id), 'waiting_on');
  const out = await h.call('ag_fixture_a', 'tasks.remind', { text: 'Count the paper moons.', at: '+2h', about: task.id });
  assert.equal(out.error, false, out.text);
  const note = h.scheduler.get(String(out.data?.noteId))!;
  assert.equal(note.kind, 'reminder');
  assert.equal(note.taskId, task.id);
  assert.equal(note.payload.note, 'Count the paper moons.');
  assert.ok(note.nextAt! > h.clock.now(), 'it fires at its time');
  assert.deepEqual(column<{ note?: string }>(wire(h.db, task.id), 'waiting_on'), before, 'the wait is as it was: the note did not move into it');
});

test('pausing and resuming a task that comes after an unfinished one keeps its order: it does not open before that one ends', () => {
  const h = setup();
  const first = h.tasks.create({ title: 'Fold the paper star', assigneeId: 'ag_fixture_b', createdBy: HUMAN_ID });
  const second = h.tasks.create({ title: 'Hang the paper star', assigneeId: 'ag_fixture_a', createdBy: HUMAN_ID, dependsOn: [first.id] });
  h.tasks.pause(second.id, HUMAN_ID);
  h.tasks.resume(second.id, HUMAN_ID);
  assert.deepEqual(column<string[]>(wire(h.db, second.id), 'depends_on'), [first.id], 'the order record is still there');
  h.tasks.finish(first.id, { status: 'done', summary: 'Folded' }, 'ag_fixture_b');
  assert.equal(h.tasks.get(second.id)!.status, 'open');
});

test('notes on a waiting task stay apart: each has its own id and time, none changes the wait\'s own deadline, a cancel ends only its own', async () => {
  const h = setup();
  const task = h.tasks.create({ title: 'Arrange the felt planets', assigneeId: 'ag_fixture_a', createdBy: HUMAN_ID });
  const until = h.clock.now() + 24 * 3_600_000;
  h.tasks.update(task.id, { status: 'waiting', waitingOn: { on: 'outside', why: 'The pretend moon parade', until } }, 'ag_fixture_a');
  const morning = await h.call('ag_fixture_a', 'tasks.remind', { text: 'Count the paper stars.', at: '+2h', about: task.id });
  const evening = await h.call('ag_fixture_a', 'tasks.remind', { text: 'Count the felt planets.', at: '+9h', about: task.id });
  const [a, b] = [String(morning.data?.noteId), String(evening.data?.noteId)];
  assert.notEqual(a, b);
  assert.equal(h.scheduler.get(a)!.payload.note, 'Count the paper stars.');
  assert.equal(h.scheduler.get(b)!.payload.note, 'Count the felt planets.');
  assert.ok(h.scheduler.get(a)!.nextAt! < h.scheduler.get(b)!.nextAt!, 'the morning one is first');
  assert.equal(column<{ until?: number; note?: string }>(wire(h.db, task.id), 'waiting_on').until, until, 'the wait keeps the time it was given');
  const cancelled = await h.call('ag_fixture_a', 'tasks.remind', { cancel: a });
  assert.equal(cancelled.error, false, cancelled.text);
  assert.ok(!h.scheduler.get(a)?.active, 'its own note ended');
  assert.equal(h.scheduler.get(b)!.active, true, 'the other one stays');
  assert.equal(column<{ until?: number }>(wire(h.db, task.id), 'waiting_on').until, until, 'and the wait is as it was');
});
test('`private` is a column the row carries (it keeps "Only me" on the PCs that read it)', () => {
  const h = setup();
  const task = h.tasks.create({ title: 'My list of paper stars', assigneeKind: 'human', createdBy: HUMAN_ID, private: true });
  assert.equal(wire(h.db, task.id).private, 1);
  assert.equal(h.tasks.get(task.id)!.private, true);
});

test('a row a 0.3.57 PC sends – its order, lines and timer in its own shape, no requester – is read and kept as sent', () => {
  const h = setup();
  const first = h.tasks.create({ title: 'Fold the paper star', assigneeId: 'ag_fixture_b', createdBy: HUMAN_ID });
  const when = new Date(h.clock.now() + 3_600_000).toISOString();
  const sent: Row = {
    id: 'task_old00001', title: 'Hang the paper star and remind', notes: '', kind: 'todo', status: 'waiting', assignee_kind: 'agent', assignee_id: 'ag_fixture_a', created_by: HUMAN_ID,
    priority: 0, sort: 0, rev: 1, created_at: h.clock.now() - 1_000, updated_at: h.clock.now() - 1_000, private: 0, files: '[]',
    depends_on: JSON.stringify([first.id]), waiting_on: JSON.stringify({ on: 'task', ids: [first.id], why: 'After: Fold the paper star', since: h.clock.now() - 1_000 }),
    ledger: JSON.stringify({ plan: ['✓ Fold the paper star', 'Arrange the felt planets'] }), widget: JSON.stringify({ type: 'timer', label: 'Remind me', at: when }),
  };
  TABLE.get('tasks')!.write!(sent, { s: h.services, first: false }, false);
  const task = h.tasks.get('task_old00001')!;
  assert.deepEqual(task.dependsOn, [first.id]);
  assert.deepEqual(task.waitingOn?.ids, [first.id]);
  assert.deepEqual(readChecklist(task.ledger).map((item) => [item.text, item.done]), [['Fold the paper star', true], ['Arrange the felt planets', false]]);
  assert.equal((task.widget as { at?: string }).at, when);
  h.tasks.finish(first.id, { status: 'done', summary: 'Folded' }, 'ag_fixture_b');
  assert.equal(h.tasks.get('task_old00001')!.status, 'open', 'its order is honoured: it opens when the one it comes after ends');
  const row = wire(h.db, 'task_old00001');
  assert.deepEqual(column<string[]>(row, 'depends_on'), [first.id], 'and the row goes back with the order it came with');
  assert.equal(column<{ at?: string }>(row, 'widget').at, when, 'and with the timer\'s time in its widget');
});
