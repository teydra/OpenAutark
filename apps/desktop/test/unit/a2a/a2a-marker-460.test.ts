// A2A mark apart from the origin, Felix #460 (05.12.2026, review of 700dde6a): the write boundary (a2a/identity.ts settlePart) gave
// every task below a row with an A2A origin that origin – it REPLACED the task's own origin (source / label). Two things were lost:
// the chat the task was started from (`chat:<id>`: originChat, the person's readsTask / readableTasksSql) and the mail context
// (`app:<id>`, the filter tools/mail-scope.ts mailMarker / mailPartition reads – the in-memory origin even lost mailProvenance and
// mailScope). So the mark now lives apart: `ledger.a2aOf` (the row's JSON column, a2a/marks.ts), written in the SAME row as the task,
// read by the same one rule (db/a2a-schema.ts SOURCES: triggers, the open's trace search, the start's floor) – and the origin stays
// what the writer set. A request keeps its own origin `a2a:<key>`, that is its real one.
//  (1) the chat origin stays – originChat, readsTask and the SQL a person's lists read (people/access.ts) answer as for an ordinary task;
//  (2) the mail scope stays – mailMarker and mailPartition answer the same as for the same mail's task under an ordinary quest;
//  (3) the part marks 129 and raises the floor with its own row, also with no parent row (a part before its request, by the sync),
//      in both orders, after reopens, cut off (no row, no note, no marker) and with the marker refused.
// Writes go through the sync's own table writes (devices/sync/tables.ts TABLE), the sender's rows through its task service; reopen is a
// new connection on the file with the open's migrate; `old opens` is the 0.3.29 check (schema <= 128). All names are invented; no
// engine, no model, no real data.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { holdsA2aData } from '../../../src/runtime/db/a2a-schema.ts';
import { holdsA2a, raiseFloorAtStart } from '../../../src/runtime/a2a/floor.ts';
import { TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { TaskRepo, toTask } from '../../../src/runtime/tasks/repo.ts';
import { readsTask } from '../../../src/runtime/people/access.ts';
import { mailMarker, mailPartition } from '../../../src/runtime/tools/mail-scope.ts';
import { mailOriginKey, originChat, type Origin } from '../../../src/shared/model/origin.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import { harness } from '../chat/harness.ts';
import { peopleRig } from '../people/rig.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

type Row = Record<string, unknown>;
type Rig = ReturnType<typeof harness>;
const schemaOf = (db: Db) => Number(db.get<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema'`)?.value);
const OLD_SCHEMA = 128;
const oldOpens = (schema: number) => schema <= OLD_SCHEMA;
const KEY = 'a2a:key_erfunden';
const CHAT: Origin = { source: 'chat:ch_erfunden', label: 'Chat "Erfunden"' };
const MAIL: Origin = {
  source: 'app:mail1', label: 'New mail in office@erfunden.example',
  mailProvenance: { appId: 'mail1', messageIds: ['INBOX/1/2'] }, mailScope: { appId: 'mail1', messageIds: ['INBOX/1/2'] },
};

function pc() {
  const dir = mkdtempSync(path.join(tmpdir(), 'a2a-marker-460-'));
  const file = path.join(dir, 'workforce.db');
  const db = new Db(file);
  const p = {
    db, h: harness({ db }),
    reopen(): Db { p.db.close(); p.db = new Db(file); migrate(p.db); p.h = harness({ db: p.db }); return p.db; },
    cleanup() { try { p.db.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true }); },
  };
  return p;
}
const syncWrite = (h: Rig, row: Row) => h.db.tx(() => TABLE.get('tasks')!.write!({ ...row }, { s: h.services as never, first: false }, false));
function floorAtStart(db: Db): number[] {
  const raised: number[] = [];
  raiseFloorAtStart({ db, devices: { raiseFloor: (floor: number) => { raised.push(floor); return floor; } } as never });
  return raised;
}
const rowOf = (db: Db, id: string) => db.get<Row>('SELECT * FROM tasks WHERE id = ?', [id])!;
/** The mark of a stored row: the ledger's `a2aOf` (the one place, a2a/marks.ts PART_KEY). */
const markOf = (row: Row): unknown => { try { return (JSON.parse(String(row.ledger)) as Record<string, unknown>).a2aOf; } catch { return undefined; } };
const lineageRows = (db: Db) => db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM kv WHERE ns = 'a2a' AND key LIKE 'lineage:%'`)!.n;
const triggerNames = (db: Db) => db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'a2a_marker_%'`).map((row) => row.name).sort();
const INSERT_TASK = `INSERT INTO tasks (id, kind, title, notes, status, parent_id, assignee_kind, assignee_id, created_by, created_at, updated_at, source, source_label, ledger) VALUES (?, 'todo', 'Erfundene Teilaufgabe', '', 'open', ?, 'human', NULL, ?, ?, ?, ?, ?, ?)`;

/**
 * The rows the sending PC writes through its own task service: a foreign agent's request; below it a part started from another
 * chat, a part a mail started, a part made in the request's room and a part of the chat part; an ordinary quest with the same
 * mail's subtask (the control for the mail filter); and a part as code before the mark left it (a raw row, chat origin, no mark).
 */
function senderRows() {
  const s = harness();
  const create = (input: Record<string, unknown>) => s.tasks.create({ assigneeKind: 'human', createdBy: 'human', ...input } as never) as { id: string; origin?: Origin };
  const request = create({ title: 'Erfundene Anfrage', createdBy: SYSTEM_ID, origin: { source: KEY, label: 'A2A agent Probe' } });
  const chat = create({ title: 'Erfundener Teil aus einem anderen Chat', parentId: request.id, origin: CHAT });
  const mail = create({ title: 'Erfundener Teil aus einer Mail', parentId: request.id, origin: MAIL });
  const inRoom = create({ title: 'Erfundener Teil im Raum der Anfrage', parentId: request.id });
  const deep = create({ title: 'Erfundener Teil vom Teil', parentId: chat.id, origin: MAIL });
  const quest = create({ title: 'Ablage aufräumen', kind: 'quest' });
  const control = create({ title: 'Erfundene Mail-Teilaufgabe', parentId: quest.id, origin: MAIL });
  s.db.run(INSERT_TASK, ['tsk_teil_alt', request.id, 'human', 5_000, 5_000, CHAT.source, CHAT.label, '{}']);
  const row = (id: string) => ({ ...rowOf(s.db, id) });
  return {
    views: { chat, mail, control },
    request: row(request.id), chat: row(chat.id), mail: row(mail.id), inRoom: row(inRoom.id), deep: row(deep.id), quest: row(quest.id), control: row(control.id), old: row('tsk_teil_alt'),
  };
}
const PARTS = ['chat', 'mail', 'inRoom', 'deep'] as const;
const ownOrigin = { chat: CHAT.source, mail: MAIL.source, inRoom: KEY, deep: MAIL.source } as const; // the writer's origin: a room's part inherits its request's (tasks/create.ts), the others were started elsewhere

test('(1) the writing PC: a part keeps the origin its writer set; the A2A mark sits apart in the same row; the request keeps its own origin', () => {
  const rows = senderRows();
  assert.equal(rows.request.source, KEY, 'the request\'s real origin');
  assert.equal(markOf(rows.request), undefined, 'a request carries no part mark');
  for (const which of PARTS) {
    assert.equal(rows[which].source, ownOrigin[which], `${which}: its origin is what the writer set`);
    assert.equal(markOf(rows[which]), KEY, `${which}: the mark of the request above, in its own row`);
  }
  assert.equal(rows.chat.source_label, CHAT.label, 'label kept too');
  assert.equal(rows.mail.source_label, MAIL.label);
  assert.equal(rows.deep.parent_id, rows.request.id, 'the task service flattens a to-do under a to-do into the request\'s quest; it marks like the others');
  assert.equal(rows.control.source, MAIL.source, 'an ordinary subtask: its origin');
  assert.equal(markOf(rows.control), undefined, 'and no mark');
});

test('(1) chat origin: the part started from a chat keeps it – originChat and what a CEO may read answer as for an ordinary task', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const anna = await r.join('Anna Berg', { title: 'Co-founder' });
  await r.owner.call('people.save', { id: anna.person.id, role: 'ceo' });
  const ben = await r.join('Ben Vogt');
  const create = (input: Record<string, unknown>) => r.tasks.create({ assigneeKind: 'human', createdBy: 'human', ...input } as never) as { id: string; origin?: Origin; title: string };
  const request = create({ title: 'Erfundene Anfrage', createdBy: SYSTEM_ID, origin: { source: KEY, label: 'A2A agent Probe' } });
  const privateChat = r.chats.create({ agentIds: ['ag_research'], createdBy: 'human', title: 'Taxes' }); // the owner's own chat with one agent: stays his
  const company = r.chats.create({ agentIds: ['ag_research', 'ag_manager'], createdBy: 'human', title: 'Launch' }); // a company chat: a CEO reads it
  const makePart = (title: string, conversationId: string | undefined, parentId: string | undefined) => create({ title, assigneeId: ben.person.id, ...(parentId ? { parentId } : {}), ...(conversationId ? { conversationId } : {}) });
  r.clock.advance(1_000);
  const secret = makePart('Privater Teil', privateChat.id, request.id);
  const open = makePart('Offener Teil', company.id, request.id);
  const plainSecret = makePart('Privates Einzelstück', privateChat.id, undefined);
  const repo = new TaskRepo(r.db);
  assert.equal(readsTask(r.db, anna.person.id, repo.get(plainSecret.id)!), false, 'control: an ordinary task of the owner\'s own chat stays his');
  assert.equal(readsTask(r.db, anna.person.id, repo.get(secret.id)!), false, 'a part of a request started from the owner\'s own chat stays his as well');
  assert.equal(readsTask(r.db, anna.person.id, repo.get(open.id)!), true, 'one started from a company chat is read by the CEO');
  const listed = repo.list({ includeSteps: true, readableByPerson: anna.person.id }).map((task) => task.title);
  assert.ok(!listed.includes('Privater Teil') && !listed.includes('Privates Einzelstück'), 'the SQL a person\'s lists run says the same');
  assert.ok(listed.includes('Offener Teil'));
  for (const [label, part] of [['private', secret], ['company', open]] as const) {
    const stored = repo.get(part.id)!;
    assert.equal(originChat(stored.origin), (label === 'private' ? privateChat : company).id, `${label}: the part is still "started from chat"`);
    assert.equal(stored.parentId, request.id);
  }
  assert.equal(r.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM tasks WHERE id = ? AND source LIKE 'a2a:%'`, [secret.id])!.n, 0, 'its origin column is no A2A origin');
});

test('(2) mail scope: a part a mail started is filtered as the same mail\'s task under an ordinary quest – in memory, stored and reopened', () => {
  const p = pc();
  try {
    const rows = senderRows();
    const { views } = rows;
    assert.ok(mailMarker(views.control.origin), 'control: the mail task is a mail run');
    assert.ok(mailMarker(views.mail.origin), 'the part a mail started: still a mail run (its origin as the writer sees it)');
    assert.equal(mailOriginKey(views.mail.origin), mailOriginKey(views.control.origin), 'with the same mailbox identity (provenance and scope)');
    assert.equal(mailPartition(views.mail.origin), mailPartition(views.control.origin));
    assert.ok(views.mail.origin?.mailProvenance && views.mail.origin?.mailScope, 'mailProvenance and mailScope are not replaced');
    const stored = (row: Row) => toTask(row).origin;
    assert.ok(mailMarker(stored(rows.mail)), 'stored: the `app:` source still marks it');
    assert.equal(mailPartition(stored(rows.mail)), mailPartition(stored(rows.control)), 'stored: the same wake group as the control');
    assert.ok(mailMarker(stored(rows.deep)), 'a part of a part, started by a mail, too');
    // …and across a PC: written by the sync, then reopened
    for (const which of ['control', 'mail'] as const) { if (which === 'mail') syncWrite(p.h, rows.mail); else syncWrite(p.h, rows.control); }
    for (const round of ['written', 'reopened']) {
      assert.ok(mailMarker(toTask(rowOf(p.db, String(rows.mail.id))).origin), `${round}: mail scope kept on the receiving PC`);
      assert.equal(mailPartition(toTask(rowOf(p.db, String(rows.mail.id))).origin), mailPartition(toTask(rowOf(p.db, String(rows.control.id))).origin), `${round}: same wake group`);
      p.reopen();
    }
  } finally { p.cleanup(); }
});

test('(3) a part before its request (no parent row): 129 with its own row, floor raised, its origin kept – also after a reopen', () => {
  const rows = senderRows();
  for (const which of PARTS) {
    const p = pc();
    try {
      syncWrite(p.h, rows[which]); // the part first: its request is not here
      assert.equal(lineageRows(p.db), 1, `${which}: the sync noted the parent it waits for`);
      const row = rowOf(p.db, String(rows[which].id));
      assert.equal(row.parent_id ?? null, null, `${which}: stored top-level until the request comes`);
      assert.equal(row.source, ownOrigin[which], `${which}: its origin is untouched`);
      assert.equal(markOf(row), KEY, `${which}: the mark came with the row`);
      assert.equal(schemaOf(p.db), 129, `${which}: the row alone marks the file`);
      assert.ok(!oldOpens(schemaOf(p.db)));
      assert.equal(holdsA2aData(p.db), true);
      assert.equal(holdsA2a({ db: p.db }), true);
      assert.deepEqual(floorAtStart(p.db), [4], `${which}: the start raises the floor`);
      assert.equal(schemaOf(p.reopen()), 129, `${which}: reopened, still 129`);
      assert.deepEqual(floorAtStart(p.db), [4]);
      assert.equal(markOf(rowOf(p.db, String(rows[which].id))), KEY, `${which}: and still marked`);
    } finally { p.cleanup(); }
  }
});

test('(3) both orders through reopens: the part hangs under its request, keeps its origin and its mark; cut off leaves neither row nor marker', () => {
  const rows = senderRows();
  for (const order of ['request first', 'part first'] as const) {
    for (const which of ['chat', 'mail'] as const) {
      const p = pc();
      try {
        const first = order === 'request first' ? rows.request : rows[which];
        const second = order === 'request first' ? rows[which] : rows.request;
        syncWrite(p.h, first);
        assert.equal(schemaOf(p.db), 129, `${order}/${which}: marked with the first row`);
        assert.equal(schemaOf(p.reopen()), 129);
        syncWrite(p.h, second);
        const part = rowOf(p.db, String(rows[which].id));
        assert.equal(part.parent_id, rows.request.id, `${order}/${which}: under its request`);
        assert.equal(part.source, ownOrigin[which], `${order}/${which}: origin kept`);
        assert.equal(markOf(part), KEY, `${order}/${which}: mark kept`);
        assert.equal(rowOf(p.db, String(rows.request.id)).source, KEY, 'the request keeps its own origin');
        assert.equal(lineageRows(p.db), 0, 'no note left');
        assert.equal(schemaOf(p.reopen()), 129);
        assert.deepEqual(floorAtStart(p.db), [4]);
      } finally { p.cleanup(); }
    }
  }
  const cut = pc();
  try {
    assert.throws(() => cut.h.db.tx(() => { syncWrite(cut.h, rows.chat); throw new Error('cut off'); }), /cut off/);
    assert.equal(cut.db.get('SELECT 1 FROM tasks WHERE id = ?', [String(rows.chat.id)]), undefined, 'cut off: no part');
    assert.equal(lineageRows(cut.db), 0, 'cut off: no note');
    assert.equal(schemaOf(cut.db), OLD_SCHEMA, 'cut off: no marker');
    assert.deepEqual(floorAtStart(cut.db), []);
  } finally { cut.cleanup(); }
  const refused = pc();
  try {
    refused.db.exec(`CREATE TRIGGER marker_refused BEFORE UPDATE ON meta BEGIN SELECT RAISE(ABORT, 'marker refused'); END`);
    assert.throws(() => syncWrite(refused.h, rows.mail), /marker refused/);
    assert.equal(refused.db.get('SELECT 1 FROM tasks WHERE id = ?', [String(rows.mail.id)]), undefined, 'no marker – no part');
    assert.equal(lineageRows(refused.db), 0, 'no marker – no note');
  } finally { refused.cleanup(); }
});

test('the mark of a part whose parent row is not here counts for the part below it (one rule over the whole chain)', () => {
  const rows = senderRows();
  const p = pc();
  try {
    syncWrite(p.h, rows.chat); // marked, request not here: stored top-level with a note
    const child = { ...toTask(rows.deep), id: 'tsk_enkel', parentId: String(rows.chat.id), origin: { ...MAIL }, ledger: {} }; // written below the part itself (the repo is the write boundary)
    new TaskRepo(p.db, p.h.services as never).insert(child);
    const row = rowOf(p.db, 'tsk_enkel');
    assert.equal(row.parent_id, rows.chat.id);
    assert.equal(row.source, MAIL.source, 'its origin is its own');
    assert.equal(markOf(row), KEY, 'the key of the request above comes through the marked part');
    assert.equal(schemaOf(p.reopen()), 129);
  } finally { p.cleanup(); }
});

test('the open limit: a part a PC without the mark wrote reads as ordinary until its request comes; a later edit from such a PC does not take the mark off', () => {
  const rows = senderRows();
  assert.equal(markOf(rows.old), undefined, 'the raw row of code before this rule');
  const p = pc();
  try {
    syncWrite(p.h, rows.old);
    assert.equal(schemaOf(p.db), OLD_SCHEMA, 'nothing on the row says A2A (the limit named in docs/A2A.md)');
    syncWrite(p.h, rows.request);
    assert.equal(schemaOf(p.db), 129, 'the request marks with its own row');
    const adopted = rowOf(p.db, 'tsk_teil_alt');
    assert.equal(adopted.parent_id, rows.request.id);
    assert.equal(adopted.source, CHAT.source, 'adopted under the request: its origin stays');
    assert.equal(markOf(adopted), KEY, 'and it carries the mark from now on (and sends it on)');
    // a PC without the mark edits the part and sends the row back with the ledger it knows – no mark in it
    const stripped = { ...adopted, ledger: '{"movedAt":1}', updated_at: Number(adopted.updated_at) + 1, parent_id: null };
    syncWrite(p.h, stripped);
    assert.equal(markOf(rowOf(p.db, 'tsk_teil_alt')), KEY, 'the mark is never taken off by a row that comes without it');
    assert.equal(rowOf(p.db, 'tsk_teil_alt').parent_id, rows.request.id);
    assert.equal(schemaOf(p.reopen()), 129);
  } finally { p.cleanup(); }
});

test('the rule is one: look-alike ledgers never mark, a real mark does – by insert and by update; the 10 triggers stay, 0.3.29 opens an ordinary file', () => {
  const p = pc();
  try {
    assert.equal(triggerNames(p.db).length, 10, 'five ways, one trigger each for an insert and an update – the tasks pair now also reads the ledger');
    const quest = p.h.tasks.create({ title: 'Ablage aufräumen', kind: 'quest', createdBy: 'human', assigneeKind: 'human' } as never) as { id: string };
    p.h.tasks.create({ title: 'Ordner sortieren', parentId: quest.id, createdBy: 'human', assigneeKind: 'human', origin: MAIL } as never);
    const lookalikes = ['{"a2aOf":"chat:ch_x"}', '{"a2aOf":1}', '{"a2aOf":["a2a:key_x"]}', '{"a2aOf":null}', '{"x":"\\"a2aOf\\":\\"a2a:key_x\\""}', '["a2aOf","a2a:key_x"]', 'a2aOf a2a:key_x', '{"a2aOf":"A2A:key_x"}', '{"a2aOf":"x a2a:key_x"}'];
    lookalikes.forEach((ledger, index) => p.db.run(INSERT_TASK, [`tsk_aehnlich_${index}`, null, 'human', 1, 1, null, null, ledger]));
    assert.equal(schemaOf(p.db), OLD_SCHEMA, 'no look-alike marks');
    assert.equal(holdsA2aData(p.db), false);
    assert.equal(schemaOf(p.reopen()), OLD_SCHEMA, 'reopened: an ordinary file stays 128');
    assert.ok(oldOpens(schemaOf(p.db)), '0.3.29 opens it');
    p.db.run(`UPDATE tasks SET ledger = '{"a2aOf":"a2a:key_x"}' WHERE id = 'tsk_aehnlich_0'`);
    assert.equal(schemaOf(p.db), 129, 'a ledger turned into a mark marks in its own statement (update trigger)');
    p.db.run(`UPDATE meta SET value = '128' WHERE key = 'schema'`);
    p.db.run(`DELETE FROM tasks WHERE id = 'tsk_aehnlich_0'`);
    assert.equal(schemaOf(p.db), OLD_SCHEMA);
    p.db.run(INSERT_TASK, ['tsk_marke', null, 'human', 1, 1, null, null, '{"a2aOf":"a2a:key_x"}']);
    assert.equal(schemaOf(p.db), 129, 'a row inserted with the mark marks in its own statement (insert trigger)');
    assert.equal(triggerNames(p.db).length, 10, 'still ten');
  } finally { p.cleanup(); }
});

test('a data file opened by 700dde6a keeps its old tasks triggers by name – the open replaces them, and its trace search finds a part that only the ledger marks', () => {
  const p = pc();
  try {
    const current = triggerNames(p.db);
    assert.equal(current.length, 10);
    const RAISE = `UPDATE meta SET value = '129' WHERE key = 'schema' AND CAST(value AS INTEGER) < 129`;
    p.db.exec(`DROP TRIGGER a2a_marker_request_insert`);
    p.db.exec(`DROP TRIGGER a2a_marker_request_update`);
    p.db.exec(`CREATE TRIGGER a2a_marker_request_insert AFTER INSERT ON tasks WHEN NEW.source LIKE 'a2a:%' BEGIN ${RAISE}; END`); // as 700dde6a wrote them
    p.db.exec(`CREATE TRIGGER a2a_marker_request_update AFTER UPDATE OF source ON tasks WHEN NEW.source LIKE 'a2a:%' BEGIN ${RAISE}; END`);
    p.db.run(INSERT_TASK, ['tsk_marke', null, 'human', 1, 1, CHAT.source, CHAT.label, '{"a2aOf":"a2a:key_x"}']);
    assert.equal(schemaOf(p.db), OLD_SCHEMA, 'the old trigger does not see the ledger – why the open must replace it');
    p.reopen();
    assert.equal(schemaOf(p.db), 129, 'the open\'s trace search found the part');
    assert.deepEqual(triggerNames(p.db), current, 'the open put the new pair in its place: same names, ten');
    p.db.run(`UPDATE meta SET value = '128' WHERE key = 'schema'`);
    p.db.run(INSERT_TASK, ['tsk_marke_zwei', null, 'human', 1, 1, null, null, '{"a2aOf":"a2a:key_y"}']);
    assert.equal(schemaOf(p.db), 129, 'and the new trigger marks by its own');
    const again = triggerNames(p.db);
    p.reopen();
    assert.deepEqual(triggerNames(p.db), again, 'a second open changes nothing');
  } finally { p.cleanup(); }
});
