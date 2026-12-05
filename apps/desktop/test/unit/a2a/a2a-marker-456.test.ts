// A2A downgrade marker and version floor, Felix #456 (05.12.2026, delta review of ae58fcd2): a part of a foreign agent's request
// must not read as an ordinary task for 0.3.29 even BEFORE its request has arrived on a PC, and the sync's bare `lineage:` note
// raises neither the schema marker nor the version floor.
//  - The part carries its proof itself: the PC that writes it (the write boundary, a2a/identity.ts settleRequestOwner → tasks/repo.ts
//    insert/save) gives every task below a row that carries A2A the request's key in the same row, so the
//    tasks trigger (db/a2a-schema.ts) marks 129 in the very statement the receiving PC's sync writes it with, and the start's
//    trace (a2a/floor.ts holdsA2a) raises the floor – whatever order the rows come in, and after a reopen.
//    #460 (Felix, review of 700dde6a): the key is the ledger's `a2aOf`, NOT the part's origin – 700dde6a overwrote `source` with
//    `a2a:<key>`, which lost a part's chat origin and its mail scope. These cases pinned that overwrite in three assertions
//    (`source` equals the key); they now say the origin stays and the mark sits apart. Everything else here is unchanged.
//  - An ordinary subtask whose parent comes later stays 128, the floor untouched; the `lineage:` note alone counts for neither.
//  - A part from a PC that wrote no origin on it (code before this rule) is the open limit: it reads as ordinary until its
//    request comes; the request marks with its own row then, and the adopted part gets the origin on its row.
// Writes go through the sync's own table writes (devices/sync/tables.ts TABLE), the sender's rows through its task service
// (the real write boundary); reopen is a new connection on the file with the open's migrate; `old opens` is the 0.3.29 check
// (schema <= 128, as in a2a-downgrade.test.ts). All names are invented; no engine, no model, no real data.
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
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { agent, harness } from '../chat/harness.ts';

type Row = Record<string, unknown>;
type Rig = ReturnType<typeof harness>;
const schemaOf = (db: Db) => Number(db.get<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema'`)?.value);
const OLD_SCHEMA = 128;
const oldOpens = (schema: number) => schema <= OLD_SCHEMA;
const KEY = 'a2a:key_erfunden';

/** A PC on a data file, so a reopen is a real one: a new connection, then the open's migrate (triggers put back, traces searched). */
function pc() {
  const dir = mkdtempSync(path.join(tmpdir(), 'a2a-marker-456-'));
  const file = path.join(dir, 'workforce.db');
  const db = new Db(file);
  const p = {
    db, h: harness({ db }),
    reopen(): Db { p.db.close(); p.db = new Db(file); migrate(p.db); p.h = harness({ db: p.db }); return p.db; },
    cleanup() { try { p.db.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true }); },
  };
  return p;
}
/** What the sync writes for an incoming row (devices/sync/tables.ts – the code apply.ts runs). */
const syncWrite = (h: Rig, row: Row) => h.db.tx(() => TABLE.get('tasks')!.write!({ ...row }, { s: h.services as never, first: false }, false));
/** The floor a start would raise (main.ts raiseFloorAtStart), with a device service that records it. */
function floorAtStart(db: Db): number[] {
  const raised: number[] = [];
  raiseFloorAtStart({ db, devices: { raiseFloor: (floor: number) => { raised.push(floor); return floor; } } as never });
  return raised;
}
const rowOf = (db: Db, id: string) => db.get<Row>('SELECT * FROM tasks WHERE id = ?', [id]);
/** #460: the part's mark – the ledger's `a2aOf`, apart from its origin (a2a-marker-460.test.ts holds the cases of that split). */
const markOf = (row: Row | undefined): unknown => { try { return (JSON.parse(String(row?.ledger)) as Record<string, unknown>).a2aOf; } catch { return undefined; } };
const lineageRows = (db: Db) => db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM kv WHERE ns = 'a2a' AND key LIKE 'lineage:%'`)!.n;
const INSERT_TASK = `INSERT INTO tasks (id, kind, title, notes, status, parent_id, assignee_kind, assignee_id, created_by, created_at, updated_at, source, source_label) VALUES (?, 'todo', 'Erfundene Teilaufgabe', '', 'open', ?, 'human', NULL, ?, ?, ?, ?, ?)`;

/**
 * The rows the sending PC writes through its own task service: a foreign agent's request, a part of it started from another chat
 * (its origin would be that chat), a part made in the request's room, an ordinary quest with a subtask – and a part as code
 * before this rule left it (a raw row with a chat's origin).
 */
function senderRows() {
  const s = harness();
  const request = s.tasks.create({ title: 'Erfundene Anfrage', assigneeKind: 'human', createdBy: SYSTEM_ID, origin: { source: KEY, label: 'A2A agent Probe' } } as never) as { id: string };
  const fromChat = s.tasks.create({ title: 'Erfundener Teil aus einem anderen Chat', parentId: request.id, assigneeKind: 'human', createdBy: 'human', origin: { source: 'chat:ch_erfunden', label: 'Erfundener Chat' } } as never) as { id: string };
  const inRoom = s.tasks.create({ title: 'Erfundener Teil im Raum der Anfrage', parentId: request.id, assigneeKind: 'human', createdBy: 'human' } as never) as { id: string };
  const quest = s.tasks.create({ title: 'Ablage aufräumen', kind: 'quest', createdBy: 'human', assigneeKind: 'human' } as never) as { id: string };
  const normal = s.tasks.create({ title: 'Ordner sortieren', parentId: quest.id, assigneeKind: 'human', createdBy: 'human', origin: { source: 'chat:ch_erfunden', label: 'Erfundener Chat' } } as never) as { id: string };
  s.db.run(INSERT_TASK, ['tsk_teil_alt', request.id, 'human', 5_000, 5_000, 'chat:ch_erfunden', 'Erfundener Chat']);
  const row = (id: string) => ({ ...rowOf(s.db, id)! });
  return { request: row(request.id), fromChat: row(fromChat.id), inRoom: row(inRoom.id), quest: row(quest.id), normal: row(normal.id), old: row('tsk_teil_alt') };
}

test('the writing PC: every part of a request carries the request\'s key in its own row, also one started from another chat – which keeps that chat as its origin (#460)', () => {
  const rows = senderRows();
  assert.equal(rows.fromChat.parent_id, rows.request.id);
  assert.equal(rows.fromChat.source, 'chat:ch_erfunden', '#460: a part started from another chat keeps that chat as its origin …');
  assert.equal(markOf(rows.fromChat), KEY, '… and carries the A2A mark apart, in its ledger');
  assert.equal(markOf(rows.inRoom), KEY, 'a part made in the request\'s room carries it too');
  assert.equal(rows.normal.source, 'chat:ch_erfunden', 'an ordinary subtask keeps its own origin');
  assert.equal(markOf(rows.normal), undefined, 'and has no mark');
});

test('(a) a part with its proven origin before its request: 129 with the row, floor raised – and so after a reopen', () => {
  const rows = senderRows();
  for (const which of ['fromChat', 'inRoom'] as const) {
    const p = pc();
    try {
      syncWrite(p.h, rows[which]); // the part first: its request is not here
      assert.equal(lineageRows(p.db), 1, `${which}: the sync noted the parent it waits for`);
      assert.equal(rowOf(p.db, String(rows[which].id))?.parent_id ?? null, null, `${which}: stored top-level until the request comes`);
      assert.equal(schemaOf(p.db), 129, `${which}: the part's own row marks the file – 0.3.29 does not read it as an ordinary task`);
      assert.ok(!oldOpens(schemaOf(p.db)));
      assert.equal(holdsA2aData(p.db), true, `${which}: the open's trace search finds it`);
      assert.equal(holdsA2a({ db: p.db }), true, `${which}: the start's trace finds it`);
      assert.deepEqual(floorAtStart(p.db), [4], `${which}: the start raises the floor`);
      assert.equal(schemaOf(p.reopen()), 129, `${which}: reopened, still 129`);
      assert.deepEqual(floorAtStart(p.db), [4], `${which}: reopened, the floor still rises`);
    } finally { p.cleanup(); }
  }
});

test('(b) an ordinary subtask whose parent arrives later: 128, floor untouched – before, after, and after every reopen', () => {
  const rows = senderRows();
  const p = pc();
  try {
    syncWrite(p.h, rows.normal);
    assert.equal(lineageRows(p.db), 1, 'the bookkeeping note this case is about');
    assert.equal(schemaOf(p.db), OLD_SCHEMA);
    assert.equal(holdsA2a({ db: p.db }), false, 'the start finds no A2A trace');
    assert.deepEqual(floorAtStart(p.db), [], 'the floor is not raised');
    assert.equal(schemaOf(p.reopen()), OLD_SCHEMA);
    assert.deepEqual(floorAtStart(p.db), []);
    syncWrite(p.h, rows.quest);
    assert.equal(rowOf(p.db, String(rows.normal.id))?.parent_id, rows.quest.id, 'adopted');
    assert.equal(rowOf(p.db, String(rows.normal.id))?.source, 'chat:ch_erfunden', 'its origin is its own');
    assert.equal(schemaOf(p.db), OLD_SCHEMA);
    assert.equal(schemaOf(p.reopen()), OLD_SCHEMA);
    assert.deepEqual(floorAtStart(p.db), []);
    assert.ok(oldOpens(schemaOf(p.db)), '0.3.29 opens it');
  } finally { p.cleanup(); }
});

test('(c) the lineage: note alone raises neither the schema nor the floor; the A2A kv that is no such note does both', () => {
  const p = pc();
  try {
    p.db.run(`INSERT INTO kv (ns, key, value, updated_at) VALUES ('a2a', 'lineage:tsk_x', 'tsk_fehlt', 1)`);
    assert.equal(schemaOf(p.db), OLD_SCHEMA);
    assert.equal(holdsA2a({ db: p.db }), false, 'floor.ts holdsA2a: a pending-parent note is no trace of A2A');
    assert.deepEqual(floorAtStart(p.db), []);
    assert.equal(schemaOf(p.reopen()), OLD_SCHEMA);
    assert.deepEqual(floorAtStart(p.db), [], 'reopened: still no floor');
  } finally { p.cleanup(); }
  for (const key of ['intake', 'held:ag_x', 'lineagefremd', 'Lineage:tsk_y']) {
    const q = pc();
    try {
      q.db.run(`INSERT INTO kv (ns, key, value, updated_at) VALUES ('a2a', ?, 'x', 1)`, [key]);
      assert.equal(schemaOf(q.db), 129, `kv a2a/${key} marks`);
      assert.equal(holdsA2a({ db: q.db }), true, `kv a2a/${key} raises the floor`);
    } finally { q.cleanup(); }
  }
  const held = pc(); // a former holder's flag on an agent row is A2A data for the floor as for the marker (one rule)
  try {
    new AgentRepo(held.db).save(agent('ag_ehemalig', 'Kim', { createdAt: 1 }));
    held.db.run(`UPDATE agents SET permissions = '{"a2aHeld":1}' WHERE id = 'ag_ehemalig'`);
    assert.equal(schemaOf(held.db), 129);
    assert.equal(holdsA2a({ db: held.db }), true, 'the floor follows the same rule as the marker');
  } finally { held.cleanup(); }
});

test('(d, e) both orders stay consistent through reopens; cut off in the middle leaves neither row, note nor marker', () => {
  const rows = senderRows();
  for (const order of ['request first', 'part first'] as const) {
    const p = pc();
    try {
      const first = order === 'request first' ? rows.request : rows.fromChat;
      const second = order === 'request first' ? rows.fromChat : rows.request;
      syncWrite(p.h, first);
      assert.equal(schemaOf(p.db), 129, `${order}: marked with the first row`);
      assert.equal(schemaOf(p.reopen()), 129, `${order}: reopened between the two`);
      syncWrite(p.h, second);
      const part = rowOf(p.db, String(rows.fromChat.id))!;
      assert.equal(part.parent_id, rows.request.id, `${order}: the part hangs under its request`);
      assert.equal(part.source, 'chat:ch_erfunden', `${order}: its origin stays (#460)`);
      assert.equal(markOf(part), KEY, `${order}: and carries the mark`);
      assert.equal(lineageRows(p.db), 0, `${order}: no note left`);
      assert.equal(schemaOf(p.db), 129);
      assert.equal(schemaOf(p.reopen()), 129, `${order}: reopened after both`);
      assert.deepEqual(floorAtStart(p.db), [4]);
    } finally { p.cleanup(); }
  }
  const cut = pc();
  try {
    assert.throws(() => cut.h.db.tx(() => { syncWrite(cut.h, rows.fromChat); throw new Error('cut off'); }), /cut off/);
    assert.equal(rowOf(cut.db, String(rows.fromChat.id)), undefined, 'cut off: no part');
    assert.equal(lineageRows(cut.db), 0, 'cut off: no note');
    assert.equal(schemaOf(cut.db), OLD_SCHEMA, 'cut off: no marker');
    assert.deepEqual(floorAtStart(cut.db), []);
  } finally { cut.cleanup(); }
  const refused = pc();
  try {
    refused.db.exec(`CREATE TRIGGER marker_refused BEFORE UPDATE ON meta BEGIN SELECT RAISE(ABORT, 'marker refused'); END`);
    assert.throws(() => syncWrite(refused.h, rows.fromChat), /marker refused/);
    assert.equal(rowOf(refused.db, String(rows.fromChat.id)), undefined, 'no marker – no part');
    assert.equal(lineageRows(refused.db), 0, 'no marker – no note');
  } finally { refused.cleanup(); }
});

test('the open limit: a part an older write left without the origin reads as ordinary until its request comes; then the request marks and the adopted part gets the origin', () => {
  const rows = senderRows();
  assert.equal(rows.old.source, 'chat:ch_erfunden', 'the raw row of code before this rule');
  const p = pc();
  try {
    syncWrite(p.h, rows.old);
    assert.equal(schemaOf(p.db), OLD_SCHEMA, 'nothing on the row says A2A (the limit named in docs/A2A.md)');
    syncWrite(p.h, rows.request);
    assert.equal(schemaOf(p.db), 129, 'the request marks with its own row');
    const part = rowOf(p.db, 'tsk_teil_alt')!;
    assert.equal(part.parent_id, rows.request.id);
    assert.equal(part.source, 'chat:ch_erfunden', 'adopted under the request, its origin stays (#460) …');
    assert.equal(markOf(part), KEY, '… and the part carries the mark from now on (and sends it on)');
    assert.equal(schemaOf(p.reopen()), 129);
  } finally { p.cleanup(); }
});
