// A2A downgrade marker, Felix #452 (05.12.2026, delta review of e7bdc484): two cases the triggers of db/a2a-schema.ts got wrong
// when the data arrives by a linked PC's sync.
//  F1 (false positive) – an ordinary subtask whose parent is not here yet is stored with its parent noted in the A2A kv
//     (`lineage:<task>`, a2a/marks.ts). That note is bookkeeping for ANY synced task, so it must not raise the data file to 129:
//     a PC without A2A stays at 128 and 0.3.29 opens it – whatever the order the rows arrive in, and after a reopen.
//  F2 (false negative) – a former holder's flag (`permissions.a2aHeld`, a2a/marks.ts HELD_FLAG) arrives on an agent row that
//     carries no intake template, with no request and no kv here: the row alone is A2A data and raises 129 in its own statement.
// Real A2A stays marked: a request (source a2a:) and the kv that is not a pending parent. Trigger and open-time trace search are
// one rule (db/a2a-schema.ts), so each case is also run as a trace found at an open. Writes go through the sync's own table
// writes (devices/sync/tables.ts TABLE), reopen is a new connection on the file, `old opens` is the 0.3.29 check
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
import { TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import { agent, harness } from '../chat/harness.ts';

type Row = Record<string, unknown>;
type Rig = ReturnType<typeof harness>;
const schemaOf = (db: Db) => Number(db.get<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema'`)?.value);
const OLD_SCHEMA = 128;
const oldOpens = (schema: number) => schema <= OLD_SCHEMA;

/** A PC on a data file, so a reopen is a real one: a new connection, then the open's migrate (triggers put back, traces searched). */
function pc() {
  const dir = mkdtempSync(path.join(tmpdir(), 'a2a-marker-452-'));
  const file = path.join(dir, 'workforce.db');
  const db = new Db(file);
  const p = {
    db, h: harness({ db }),
    /** Closes the connection and opens the file again with the open's migrate; the services are rebuilt on the new connection. */
    reopen(): Db { p.db.close(); p.db = new Db(file); migrate(p.db); p.h = harness({ db: p.db }); return p.db; },
    cleanup() { try { p.db.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true }); },
  };
  return p;
}
/** What the sync writes for an incoming row (devices/sync/tables.ts – the code apply.ts runs). */
const syncWrite = (h: Rig, table: 'tasks' | 'agents', row: Row) => h.db.tx(() => TABLE.get(table)!.write!({ ...row }, { s: h.services as never, first: false }, false));

const TODO = (id: string, parent: string | null, createdBy: string, at: number) => [id, 'todo', 'Erfundene Teilaufgabe', '', 'open', parent, 'human', null, createdBy, at, at] as const;
const INSERT_TASK = `INSERT INTO tasks (id, kind, title, notes, status, parent_id, assignee_kind, assignee_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
/** The rows another PC sends: an ordinary quest with a subtask, and a foreign agent's request with a part. */
function senderRows() {
  const s = harness();
  const quest = s.tasks.create({ title: 'Ablage aufräumen', kind: 'quest', createdBy: 'human', assigneeKind: 'human' } as never) as { id: string };
  const request = s.tasks.create({ title: 'Erfundene Anfrage', assigneeKind: 'human', createdBy: SYSTEM_ID, origin: { source: 'a2a:key_erfunden', label: 'A2A agent Probe' } } as never) as { id: string };
  s.db.run(INSERT_TASK, [...TODO('tsk_teil_normal', quest.id, 'human', 5_000)]);
  s.db.run(INSERT_TASK, [...TODO('tsk_teil_anfrage', request.id, SYSTEM_ID, 5_001)]);
  const row = (id: string) => ({ ...s.db.get<Row>('SELECT * FROM tasks WHERE id = ?', [id])! });
  return { quest: row(quest.id), normal: row('tsk_teil_normal'), request: row(request.id), part: row('tsk_teil_anfrage') };
}
/** An agent row as a linked PC sends it: no template, `permissions` as given. */
function agentRow(id: string, permissions: string): Row {
  const s = harness();
  new AgentRepo(s.db).save(agent(id, 'Kim', { createdAt: 1 }));
  return { ...s.db.get<Row>('SELECT * FROM agents WHERE id = ?', [id])!, permissions };
}
const agentCount = (db: Db, id: string) => db.get<{ n: number }>('SELECT COUNT(*) AS n FROM agents WHERE id = ?', [id])!.n;
const lineageRows = (db: Db) => db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM kv WHERE ns = 'a2a' AND key LIKE 'lineage:%'`)!.n;

test('F1 – an ordinary subtask whose parent arrives later stays at 128: before the parent, after it, after every reopen', () => {
  const rows = senderRows();
  const p = pc();
  try {
    syncWrite(p.h, 'tasks', rows.normal); // the subtask first: its parent is not here
    assert.equal(lineageRows(p.db), 1, 'the sync noted the parent it waits for (the bookkeeping this case is about)');
    assert.equal(schemaOf(p.db), OLD_SCHEMA, 'a waiting ordinary subtask is no A2A data');
    assert.equal(holdsA2aData(p.db), false, 'and the open-time trace search says the same');
    assert.equal(schemaOf(p.reopen()), OLD_SCHEMA, 'reopened: the trace search finds nothing to mark');
    assert.ok(oldOpens(schemaOf(p.db)), '0.3.29 opens it');

    syncWrite(p.h, 'tasks', rows.quest); // the parent arrives, the subtask is adopted
    assert.equal(lineageRows(p.db), 0, 'adopted: the note is gone');
    assert.equal(p.db.get<{ parent_id: string }>('SELECT parent_id FROM tasks WHERE id = ?', ['tsk_teil_normal'])?.parent_id, rows.quest.id);
    assert.equal(schemaOf(p.db), OLD_SCHEMA);
    assert.equal(schemaOf(p.reopen()), OLD_SCHEMA);
    assert.equal(holdsA2aData(p.db), false);
  } finally { p.cleanup(); }
});

test('F1 – the same trace found at an open: a note of a waiting parent in the file is no A2A data, a note that is none is', () => {
  const p = pc();
  try {
    p.db.run(`INSERT INTO kv (ns, key, value, updated_at) VALUES ('a2a', 'lineage:tsk_x', 'tsk_fehlt', 1)`);
    assert.equal(holdsA2aData(p.db), false);
    assert.equal(schemaOf(p.reopen()), OLD_SCHEMA);
    for (const key of ['intake', 'held:ag_x', 'lineagefremd', 'Lineage:tsk_y']) { // a lookalike is not the pending-parent note
      const q = pc();
      try {
        q.db.run(`INSERT INTO kv (ns, key, value, updated_at) VALUES ('a2a', ?, 'x', 1)`, [key]);
        assert.equal(schemaOf(q.db), 129, `kv a2a/${key} is A2A data and marks with its row`);
        assert.equal(holdsA2aData(q.db), true);
      } finally { q.cleanup(); }
    }
    p.db.run(`UPDATE kv SET key = 'held:tsk_x' WHERE key = 'lineage:tsk_x'`); // a note turned into A2A's own kv
    assert.equal(schemaOf(p.db), 129, 'an existing kv row renamed into A2A data marks too');
  } finally { p.cleanup(); }
});

test('F1 regression – real A2A lineage still marks: the request, a part of it, in either order, and after a reopen', () => {
  const rows = senderRows();
  for (const order of ['request first', 'part first']) {
    const p = pc();
    try {
      if (order === 'request first') { syncWrite(p.h, 'tasks', rows.request); syncWrite(p.h, 'tasks', rows.part); }
      else {
        syncWrite(p.h, 'tasks', rows.part); // a raw part row without the A2A origin (an older write; Felix #456/#460: a part written now carries the mark in its ledger, a2a-marker-456, -460) …
        assert.equal(lineageRows(p.db), 1);
        assert.equal(schemaOf(p.db), OLD_SCHEMA, '… is no A2A data by itself (the request marks in its own row when it arrives)');
        syncWrite(p.h, 'tasks', rows.request);
      }
      assert.equal(schemaOf(p.db), 129, `${order}: the request row marks with it`);
      assert.ok(!oldOpens(schemaOf(p.db)));
      assert.equal(schemaOf(p.reopen()), 129, `${order}: and it stays after a reopen`);
      assert.equal(p.db.get<{ parent_id: string }>('SELECT parent_id FROM tasks WHERE id = ?', ['tsk_teil_anfrage'])?.parent_id, rows.request.id, `${order}: the part hangs under the request`);
    } finally { p.cleanup(); }
  }
  const cut = pc(); // cut off in the middle: neither the request nor the marker
  try {
    assert.throws(() => cut.h.db.tx(() => { syncWrite(cut.h, 'tasks', rows.request); throw new Error('cut off'); }), /cut off/);
    assert.equal(cut.db.get('SELECT 1 FROM tasks WHERE source LIKE ?', ['a2a:%']), undefined);
    assert.equal(schemaOf(cut.db), OLD_SCHEMA);
  } finally { cut.cleanup(); }
});

test('F2 – a former holder\'s agent row from the sync (permissions.a2aHeld, no intake template, no request, no kv) marks 129 with the row: new row, changed row, reopened', () => {
  const held = agentRow('ag_ehemalig', '{"a2aHeld":1}');
  assert.equal(held.template ?? null, null, 'the row carries no intake template');
  const p = pc();
  try {
    assert.equal(p.db.get(`SELECT 1 FROM tasks WHERE source LIKE 'a2a:%'`), undefined, 'no request here');
    assert.equal(p.db.get(`SELECT 1 FROM kv WHERE ns = 'a2a'`), undefined, 'no local kv here');
    assert.equal(schemaOf(p.db), OLD_SCHEMA);
    syncWrite(p.h, 'agents', held);
    assert.equal(agentCount(p.db, 'ag_ehemalig'), 1);
    assert.equal(schemaOf(p.db), 129, 'the agent row and the marker are one write');
    assert.ok(!oldOpens(schemaOf(p.db)));
    assert.equal(holdsA2aData(p.db), true);
    assert.equal(schemaOf(p.reopen()), 129, 'reopened: still marked');
  } finally { p.cleanup(); }

  const q = pc(); // the agent is here as an ordinary one; the flag arrives with a later version of the row
  try {
    syncWrite(q.h, 'agents', agentRow('ag_spaeter', '{}'));
    assert.equal(schemaOf(q.db), OLD_SCHEMA, 'an ordinary agent row first');
    syncWrite(q.h, 'agents', { ...agentRow('ag_spaeter', '{"a2aHeld":1,"andere":"x"}') });
    assert.equal(schemaOf(q.db), 129, 'the update that sets the flag marks');
    assert.equal(schemaOf(q.reopen()), 129);
  } finally { q.cleanup(); }

  const trace = pc(); // the trace search at an open follows the same rule
  try {
    const row = agentRow('ag_spur', '{"a2aHeld":1}');
    trace.db.exec(`DROP TRIGGER a2a_marker_held_insert`); // (a file written by a build without the trigger)
    trace.db.exec(`DROP TRIGGER a2a_marker_held_update`);
    syncWrite(trace.h, 'agents', row);
    assert.equal(schemaOf(trace.db), OLD_SCHEMA, 'without the triggers the row alone marks nothing …');
    assert.equal(holdsA2aData(trace.db), true, '… but the trace search finds it');
    assert.equal(schemaOf(trace.reopen()), 129, '… and the open marks it');
  } finally { trace.cleanup(); }
});

test('F2 – cut off in the middle, the agent row and the marker both stand or neither; a marker that cannot be written writes no row', () => {
  const held = agentRow('ag_abbruch', '{"a2aHeld":1}');
  const p = pc();
  try {
    assert.throws(() => p.h.db.tx(() => { syncWrite(p.h, 'agents', held); throw new Error('cut off'); }), /cut off/);
    assert.equal(agentCount(p.db, 'ag_abbruch'), 0, 'cut off: no agent row');
    assert.equal(schemaOf(p.db), OLD_SCHEMA, 'cut off: no marker');
    syncWrite(p.h, 'agents', held);
    assert.equal(agentCount(p.db, 'ag_abbruch'), 1);
    assert.equal(schemaOf(p.db), 129, 'both');
  } finally { p.cleanup(); }
  const refused = pc();
  try {
    refused.db.exec(`CREATE TRIGGER marker_refused BEFORE UPDATE ON meta BEGIN SELECT RAISE(ABORT, 'marker refused'); END`);
    assert.throws(() => syncWrite(refused.h, 'agents', held), /marker refused/);
    assert.equal(agentCount(refused.db, 'ag_abbruch'), 0, 'no marker – no agent row');
    assert.equal(schemaOf(refused.db), OLD_SCHEMA);
  } finally { refused.cleanup(); }
});

test('F2 – ordinary agents stay at 128: empty permissions, other keys, the flag at 0 or as text, no object, no JSON – new and changed, reopened', () => {
  const p = pc();
  try {
    const cases: Array<[string, string]> = [
      ['empty object', '{}'], ['other key', '{"canDelete":true}'], ['flag 0', '{"a2aHeld":0}'], ['flag true', '{"a2aHeld":true}'],
      ['flag as text', '{"a2aHeld":"1"}'], ['nested', '{"x":{"a2aHeld":1}}'], ['array', '[{"a2aHeld":1}]'], ['a number', '1'], ['no JSON', 'a2aHeld'],
    ];
    cases.forEach(([label, permissions], index) => {
      const id = `ag_normal_${index}`;
      syncWrite(p.h, 'agents', agentRow(id, permissions));
      assert.equal(agentCount(p.db, id), 1, label);
      syncWrite(p.h, 'agents', agentRow(id, permissions)); // and a change of the row
      assert.equal(schemaOf(p.db), OLD_SCHEMA, `${label}: no marker`);
    });
    assert.equal(holdsA2aData(p.db), false, 'and the trace search finds nothing');
    assert.equal(schemaOf(p.reopen()), OLD_SCHEMA, 'reopened: still 128');
    assert.ok(oldOpens(schemaOf(p.db)));
  } finally { p.cleanup(); }
});



test('a data file opened by e7bdc484 keeps its old triggers by name – the open replaces them, and the new rule holds from then on', () => {
  const p = pc();
  try {
    const names = () => p.db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'a2a_marker_%'`).map((row) => row.name).sort();
    const current = names();
    assert.equal(current.length, 10, 'one for an insert and one for an update on each of the five ways');
    for (const name of current) p.db.exec(`DROP TRIGGER ${name}`);
    const RAISE = `UPDATE meta SET value = '129' WHERE key = 'schema' AND CAST(value AS INTEGER) < 129`;
    for (const [table, column, test, sample] of [['tokens', 'kind', `NEW.kind = 'a2a'`, 'key'], ['tasks', 'source', `NEW.source LIKE 'a2a:%'`, 'request'], ['agents', 'template', `NEW.template = 'a2a-intake'`, 'intake'], ['kv', 'ns', `NEW.ns = 'a2a'`, 'kv']]) { // as e7bdc484 wrote them
      p.db.exec(`CREATE TRIGGER a2a_marker_${sample}_insert AFTER INSERT ON ${table} WHEN ${test} BEGIN ${RAISE}; END`);
      p.db.exec(`CREATE TRIGGER a2a_marker_${sample}_update AFTER UPDATE OF ${column} ON ${table} WHEN ${test} BEGIN ${RAISE}; END`);
    }
    p.db.run(`INSERT INTO kv (ns, key, value, updated_at) VALUES ('a2a', 'lineage:tsk_alt', 'tsk_fehlt', 1)`);
    assert.equal(schemaOf(p.db), 129, 'the old rule marked a waiting ordinary subtask (the false positive)');
    p.db.run(`UPDATE meta SET value = '128' WHERE key = 'schema'`);
    p.db.run(`DELETE FROM kv WHERE ns = 'a2a'`);
    p.reopen();
    assert.deepEqual(names(), current, 'the open put the missing ones in and replaced the old ones');
    p.db.run(`INSERT INTO kv (ns, key, value, updated_at) VALUES ('a2a', 'lineage:tsk_neu', 'tsk_fehlt', 1)`);
    assert.equal(schemaOf(p.db), OLD_SCHEMA, 'a waiting subtask no longer marks');
    syncWrite(p.h, 'agents', agentRow('ag_alt', '{"a2aHeld":1}'));
    assert.equal(schemaOf(p.db), 129, 'and the former holder\'s row marks');
    const again = names();
    p.reopen();
    assert.deepEqual(names(), again, 'a second open changes nothing');
  } finally { p.cleanup(); }
});
