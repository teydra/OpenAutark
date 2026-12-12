// Rebuild C step 1 (12.12.2026) – the cutover: a database in the old shape (schema 138, facts stored twice) is migrated and
// reopened, and behaves as before: the open ask's line still answers its row, the timed wait wakes at its time, the task that
// comes after another is released when that one ends (and one that also waits outside keeps waiting), the finished item stays
// finished with its result. A rewritten row is no fresh change for the sync, a second run changes nothing, and a row an older
// PC sends afterwards is read into the same one home.
// Owns: these assertions only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { run as oneHome } from '../../../src/runtime/db/migrations/140-one-home.ts';
import { TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { hashOf } from '../../../src/runtime/devices/sync/units.ts';
import { blockTodo } from '../../../src/runtime/tasks/block-todo.ts';
import { TaskWatcher } from '../../../src/runtime/tasks/watch.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent, harness } from '../chat/harness.ts';

const NOW = Date.UTC(2026, 9, 17, 9, 0, 0); // the harness's clock
const THEN = NOW - 86_400_000;
const UNTIL = NOW + 3_600_000;
const WIDGET = { type: 'choice', id: 'ask1', question: 'Which certificate should I buy?', options: ['Sectigo OV', 'DigiCert EV'] };

type Row = Record<string, string | number | null>;

function insert(db: Db, table: string, row: Row): void {
  const columns = Object.keys(row);
  db.run(`INSERT INTO ${table} (${columns.map((column) => `"${column}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, Object.values(row));
}

/** A task row as schema 138 stored it (depends_on a column, no requester). */
const task = (id: string, extra: Row = {}): Row => ({
  id, title: id, created_by: 'ag_tom', status: 'open', assignee_kind: 'agent', assignee_id: 'ag_tom', created_at: THEN, updated_at: THEN, ...extra,
});

/** What the sync compares of a stored task row (devices/sync/tables.ts). */
function compared(db: Db, id: string): string {
  const row = { ...db.get<Record<string, unknown>>('SELECT * FROM tasks WHERE id = ?', [id]) };
  delete row.updated_at;
  delete row.client_id;
  return hashOf(row);
}

function oldShape(file: string): void {
  const db = new Db(file);
  migrate(db, { until: 138 });
  insert(db, 'conversations', { id: 'ask1', title: 'ask1', created_by: 'ag_tom', last_seq: 1, created_at: THEN, updated_at: THEN });
  for (const [member, kind] of [['ag_tom', 'agent'], [HUMAN_ID, 'human']]) insert(db, 'members', { conversation_id: 'ask1', member_id: member, kind, joined_at: THEN });
  // An open ask: the widget on the row and a copy of it in the asker's line.
  insert(db, 'messages', { id: 'msg_ask', conversation_id: 'ask1', seq: 1, author_id: 'ag_tom', author_kind: 'agent', task_id: 'ask1', created_at: THEN, body: `I sign the build with it.\n\n\`\`\`ui\n${JSON.stringify(WIDGET)}\n\`\`\`` });
  insert(db, 'tasks', task('ask1', { title: WIDGET.question, assignee_kind: 'human', assignee_id: null, message_id: 'msg_ask', widget: JSON.stringify(WIDGET) }));
  // A timed wait.
  insert(db, 'tasks', task('wait1', { status: 'waiting', waiting_on: JSON.stringify({ on: 'outside', why: 'The store review', until: UNTIL }) }));
  // A task that comes after another, and one that also waits outside.
  insert(db, 'tasks', task('sign'));
  insert(db, 'tasks', task('publish', { status: 'waiting', depends_on: '["sign"]', waiting_on: JSON.stringify({ on: 'task', why: 'After: sign', ids: ['sign'] }) }));
  insert(db, 'tasks', task('announce', { status: 'waiting', depends_on: '["sign"]', waiting_on: JSON.stringify({ on: 'outside', why: 'The press date', until: NOW + 30 * 86_400_000 }) }));
  // A finished item with its result.
  insert(db, 'tasks', task('shipped', { status: 'done', completed_at: THEN, result: JSON.stringify({ summary: 'Shipped 0.3.22', evidence: [] }) }));
  // The other second copies: a timer's time only in its widget, a checklist an older PC changed only as lines, a task a person gave.
  insert(db, 'tasks', task('timer', { assignee_kind: 'human', assignee_id: null, widget: JSON.stringify({ type: 'timer', label: 'Stretch', at: new Date(UNTIL).toISOString() }) }));
  insert(db, 'tasks', task('steps', { ledger: JSON.stringify({ plan: ['✓ Build', 'Upload'] }) }));
  insert(db, 'tasks', task('given', { assigned_by: HUMAN_ID }));
  // Made by an agent on the person's line: a quest and its step, and an ask to the person.
  insert(db, 'tasks', task('quest1', { kind: 'quest', assigned_by: HUMAN_ID }));
  insert(db, 'tasks', task('step1', { parent_id: 'quest1', assigned_by: HUMAN_ID }));
  insert(db, 'tasks', task('askme', { assignee_kind: 'human', assignee_id: null, assigned_by: HUMAN_ID, widget: JSON.stringify(WIDGET) }));
  for (const id of ['ask1', 'publish', 'given', 'shipped']) insert(db, 'sync_units', { kind: 'tasks', key: id, v: '1', src: '', c: 0, at: 0, h: compared(db, id) });
  db.close();
}

function cutover(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'autark-onehome-'));
  const file = path.join(dir, 'data.db');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  oldShape(file);
  const migrating = new Db(file);
  migrate(migrating);
  migrating.close();
  const db = new Db(file); // a restart
  const h = harness({ db });
  t.after(() => db.close());
  h.org.add(agent('ag_tom', 'Tom'));
  Object.assign(h.org, { spaces: () => [] });
  let now = NOW;
  h.services.clock.now = () => now;
  return { ...h, at: (time: number) => { now = time; }, watcher: () => new TaskWatcher(h.services) };
}

test('after the cutover each fact stands once', (t) => {
  const h = cutover(t);
  const columns = h.db.all<{ name: string }>('PRAGMA table_info(tasks)').map((column) => column.name);
  assert.ok(columns.includes('requester'));
  assert.ok(!columns.includes('depends_on'));
  assert.deepEqual(h.tasks.get('publish')!.waitingOn, { on: 'task', why: 'After: sign', ids: ['sign'] });
  assert.deepEqual(h.tasks.get('announce')!.waitingOn?.ids, ['sign'], 'an outside wait keeps what it comes after beside it');
  assert.equal(h.tasks.get('timer')!.at, UNTIL);
  assert.ok(!('at' in (h.tasks.get('timer')!.widget as object)));
  assert.deepEqual(h.tasks.get('steps')!.ledger.checklist?.map((item) => [item.text, item.done]), [['Build', true], ['Upload', false]]);
  assert.equal(h.tasks.get('given')!.requester, HUMAN_ID, 'the person who gave it asked for it');
  assert.equal(h.tasks.get('ask1')!.requester, 'ag_tom');
  assert.equal(h.tasks.get('quest1')!.requester, HUMAN_ID, 'what the person asked for');
  assert.equal(h.tasks.get('step1')!.requester, 'ag_tom', 'a step of it is the agent\'s own');
  assert.equal(h.tasks.get('askme')!.requester, 'ag_tom', 'an ask to the person is the agent\'s');
  assert.equal(h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tasks WHERE requester IS NULL')!.n, 0);
  for (const id of ['ask1', 'publish', 'given', 'shipped']) {
    assert.equal(h.db.get<{ h: string }>("SELECT h FROM sync_units WHERE kind = 'tasks' AND key = ?", [id])!.h, compared(h.db, id), `${id}: the new shape is no fresh change`);
  }
  const rows = () => JSON.stringify(h.db.all('SELECT * FROM tasks ORDER BY id'));
  const before = rows();
  oneHome(h.db);
  assert.equal(rows(), before, 'a second run changes nothing');
});

test('the open ask: its old line still finds the row, and the answer lands there', (t) => {
  const h = cutover(t);
  const row = blockTodo(h.services, 'msg_ask', 0);
  assert.equal(row?.id, 'ask1', 'blocks.state names the row the line is drawn from');
  assert.equal(row?.widget?.type, 'choice');
  h.tasks.answer({ taskId: row!.id, answer: { choice: 'DigiCert EV' }, by: HUMAN_ID });
  const done = h.tasks.get('ask1')!;
  assert.equal(done.status, 'done');
  assert.deepEqual(done.result?.answer, { choice: 'DigiCert EV' });
  assert.equal(h.chats.messages('ask1', { limit: 10 }).filter((line) => line.kind === 'answer').length, 1);
  assert.ok(h.wakeRows().some((wake) => wake.agent_id === 'ag_tom'), 'the asker hears of it');
});

test('the timed wait wakes at its time, and the finished item stays finished with its result', (t) => {
  const h = cutover(t);
  const woken = () => h.wakeRows().filter((wake) => wake.task_id === 'wait1' || String(wake.note).includes('wait1'));
  h.watcher().recover();
  assert.equal(woken().length, 0, 'not before its time');
  h.at(UNTIL);
  h.watcher().recover();
  assert.equal(woken().length, 1);
  const shipped = h.tasks.get('shipped')!;
  assert.equal(shipped.status, 'done');
  assert.equal(shipped.result?.summary, 'Shipped 0.3.22');
  assert.equal(shipped.completedAt, THEN);
});

test('the task that comes after another is released when that one ends; the outside wait stays', (t) => {
  const h = cutover(t);
  h.tasks.finish('sign', { status: 'done', summary: 'Signed' }, 'ag_tom');
  assert.equal(h.tasks.get('publish')!.status, 'open');
  assert.ok(h.wakeRows().some((wake) => wake.task_id === 'publish'));
  assert.equal(h.tasks.get('announce')!.status, 'waiting');
  assert.equal(h.tasks.get('announce')!.waitingOn?.on, 'outside');
});

test('a row an older PC sends afterwards is read into the same one home', (t) => {
  const h = cutover(t);
  TABLE.get('tasks')!.write!(task('late', {
    status: 'waiting', depends_on: '["sign"]', assigned_by: HUMAN_ID, waiting_on: JSON.stringify({ on: 'outside', why: 'A date' }),
    widget: JSON.stringify({ type: 'timer', label: 'Later', at: new Date(UNTIL).toISOString() }), ledger: JSON.stringify({ plan: ['Check'] }),
    notes: '', kind: 'todo', priority: 0, sort: 0, rev: 1, files: '[]', private: 0,
  }), { s: h.services, first: false }, false);
  const late = h.tasks.get('late')!;
  assert.deepEqual(late.waitingOn?.ids, ['sign']);
  assert.equal(late.at, UNTIL);
  assert.ok(!('at' in (late.widget as object)));
  assert.deepEqual(late.ledger.checklist?.map((item) => item.text), ['Check']);
  assert.equal(late.requester, HUMAN_ID);
});
