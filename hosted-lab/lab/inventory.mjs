#!/usr/bin/env node
// Read-only inventory + diff of an Autark workforce.db (any schema). Conservative: it never writes to the database,
// never starts the app, makes no network calls. Evidence of DATA STATE only - it is not proof that the app starts.
//
//   node inventory.mjs snapshot <workforce.db> <snapshot.json> [--allow-wal]
//   node inventory.mjs diff <before.json> <after.json> <rules.json> <report-base>     (writes <base>.json and <base>.md)
//
// snapshot: opens the file with SQLite `immutable=1` + read-only (no -shm/-wal is created or touched). A non-empty
//   -wal next to the db is refused (its rows would be invisible) unless --allow-wal (then a normal read-only open that
//   may create -shm). Sha256 and size of db/-wal/-shm are taken before AND after and must be equal (exit 3 if not).
//   Row contents are stored as per-column hashes; real values only for the SAFE_COLS (ids, enums, numbers used as
//   state), so a snapshot of a real database contains no titles, messages or notes.
// diff exit codes: 0 = no unexpected change, 1 = unexpected change/loss, 2 = usage/tool error, 3 = snapshot not readable.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const SAFE_COLS = new Set(['id', 'status', 'kind', 'state', 'assignee_kind', 'assignee_id', 'parent_id', 'conversation_id', 'task_id', 'message_id',
  'seq', 'last_seq', 'read_seq', 'author_kind', 'owner_id', 'member_id', 'person_id', 'agent_id', 'space_id', 'date', 'ns', 'key', 'start_at',
  'end_at', 'all_day', 'active', 'at', 'minutes', 'archived_at', 'completed_at', 'created_at', 'updated_at', 'due_at', 'next_at', 'role',
  'group_id', 'run_id', 'file_id', 'reply_to', 'private', 'pinned', 'manager_id', 'source_id', 'set_by', 'rev', 'version']);
const SHADOW = /_fts_(data|idx|content|docsize|config)$/;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const h12 = (s) => sha(s).slice(0, 12);
const fileSha = (f) => (fs.existsSync(f) ? { size: fs.statSync(f).size, sha256: sha(fs.readFileSync(f)) } : null);
const enc = (v) => (v === null ? 'N' : Buffer.isBuffer(v) || v instanceof Uint8Array ? 'B:' + sha(v) : typeof v === 'bigint' ? 'I:' + v : typeof v === 'number' ? 'D:' + v : 'S:' + v);
const q = (n) => `"${String(n).replace(/"/g, '""')}"`;

function openRo(file, allowWal) {
  const wal = file + '-wal';
  const walSize = fs.existsSync(wal) ? fs.statSync(wal).size : 0;
  if (walSize > 0 && !allowWal) throw Object.assign(new Error(`${wal} is not empty (${walSize} bytes): rows in it would be missing from an immutable read. Copy the folder or use --allow-wal.`), { code: 3 });
  if (walSize > 0) return { db: new DatabaseSync(file, { readOnly: true }), mode: 'readonly-wal' };
  const uri = pathToFileURL(path.resolve(file)).href + '?immutable=1';
  return { db: new DatabaseSync(uri, { readOnly: true }), mode: 'immutable' };
}

export function snapshot(file, allowWal = false) {
  const before = { db: fileSha(file), wal: fileSha(file + '-wal'), shm: fileSha(file + '-shm') };
  const { db, mode } = openRo(file, allowWal);
  try {
    const one = (s, p = []) => db.prepare(s).get(...p);
    const all = (s, p = []) => db.prepare(s).all(...p);
    const meta = Object.fromEntries(all('SELECT key, value FROM meta').map((r) => [r.key, r.value]));
    const fk = all('PRAGMA foreign_key_check');
    const tables = {};
    for (const t of all(`SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)) {
      if (SHADOW.test(t.name)) continue;
      const virtual = /^\s*CREATE VIRTUAL TABLE/i.test(t.sql ?? '');
      const info = all(`PRAGMA table_info(${q(t.name)})`);
      const cols = info.map((c) => c.name);
      const pk = info.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name);
      const entry = { columns: cols, pk, virtual, count: one(`SELECT count(*) n FROM ${q(t.name)}`).n, rows: {} };
      if (!virtual) {
        const sel = `SELECT ${pk.length ? '' : 'rowid AS "__rowid", '}* FROM ${q(t.name)}`;
        for (const r of db.prepare(sel).iterate()) {
          const key = pk.length ? pk.map((c) => enc(r[c])).join('\u0001') : 'rowid:' + r.__rowid;
          const hashes = {}; const vals = {};
          for (const c of cols) { hashes[c] = h12(enc(r[c])); if (SAFE_COLS.has(c) && !(typeof r[c] === 'string' && r[c].length > 80) && !Buffer.isBuffer(r[c])) vals[c] = r[c]; }
          entry.rows[key] = { h: h12(cols.map((c) => hashes[c]).join('|')), c: hashes, v: vals };
        }
      }
      tables[t.name] = entry;
    }
    const logical = logicalChecks(db, tables);
    const after = { db: fileSha(file), wal: fileSha(file + '-wal'), shm: fileSha(file + '-shm') };
    const untouched = JSON.stringify(before) === JSON.stringify(after);
    return {
      tool: 'inventory.mjs snapshot v1', openMode: mode, file: path.resolve(file), takenAt: new Date().toISOString(),
      files: { before, after, untouched },
      schema: Number(meta.schema ?? 0), userVersion: one('PRAGMA user_version').user_version, journalMode: one('PRAGMA journal_mode').journal_mode,
      integrity: one('PRAGMA integrity_check').integrity_check, fkViolations: fk.length, fkSample: fk.slice(0, 20),
      logical, tables,
    };
  } finally { db.close(); }
}

// Cross-table checks without a declared FK; each is skipped when its tables/columns do not exist (older/newer schema).
function logicalChecks(db, tables) {
  const has = (t, ...c) => tables[t] && c.every((x) => tables[t].columns.includes(x));
  const out = {}; const n = (s) => db.prepare(s).all().length;
  const chk = (name, ok, sql) => { if (ok) out[name] = n(sql); };
  chk('messages.seqGaps', has('messages', 'conversation_id', 'seq'), `SELECT 1 FROM messages GROUP BY conversation_id HAVING MAX(seq) <> COUNT(*) OR MIN(seq) <> 1`);
  chk('conversations.lastSeqMismatch', has('conversations', 'last_seq') && has('messages', 'seq'), `SELECT c.id FROM conversations c WHERE c.last_seq <> COALESCE((SELECT MAX(seq) FROM messages WHERE conversation_id=c.id),0)`);
  chk('messages.danglingReplyTo', has('messages', 'reply_to'), `SELECT id FROM messages WHERE reply_to IS NOT NULL AND reply_to NOT IN (SELECT id FROM messages)`);
  chk('messages.danglingTask', has('messages', 'task_id') && has('tasks', 'id'), `SELECT id FROM messages WHERE task_id IS NOT NULL AND task_id NOT IN (SELECT id FROM tasks)`);
  chk('tasks.danglingMessage', has('tasks', 'message_id') && has('messages', 'id'), `SELECT id FROM tasks WHERE message_id IS NOT NULL AND message_id NOT IN (SELECT id FROM messages)`);
  chk('tasks.danglingParent', has('tasks', 'parent_id'), `SELECT id FROM tasks WHERE parent_id IS NOT NULL AND parent_id NOT IN (SELECT id FROM tasks)`);
  chk('tasks.danglingAgentAssignee', has('tasks', 'assignee_kind', 'assignee_id') && has('agents', 'id'), `SELECT id FROM tasks WHERE assignee_kind='agent' AND assignee_id NOT IN (SELECT id FROM agents)`);
  chk('runs.danglingRefs', has('runs', 'agent_id', 'task_id', 'conversation_id'), `SELECT id FROM runs WHERE agent_id NOT IN (SELECT id FROM agents) OR (conversation_id IS NOT NULL AND conversation_id NOT IN (SELECT id FROM conversations)) OR (task_id IS NOT NULL AND task_id NOT IN (SELECT id FROM tasks))`);
  chk('wakes.danglingRefs', has('wakes', 'agent_id', 'task_id'), `SELECT id FROM wakes WHERE agent_id NOT IN (SELECT id FROM agents) OR (task_id IS NOT NULL AND task_id NOT IN (SELECT id FROM tasks))`);
  chk('calendar_events.danglingTask', has('calendar_events', 'task_id'), `SELECT id FROM calendar_events WHERE task_id IS NOT NULL AND task_id NOT IN (SELECT id FROM tasks)`);
  chk('schedules.danglingRefs', has('schedules', 'task_id', 'conversation_id'), `SELECT id FROM schedules WHERE (task_id IS NOT NULL AND task_id NOT IN (SELECT id FROM tasks)) OR (conversation_id IS NOT NULL AND conversation_id NOT IN (SELECT id FROM conversations))`);
  chk('members.danglingAgent', has('members', 'kind', 'member_id') && has('agents', 'id'), `SELECT 1 FROM members WHERE kind='agent' AND member_id NOT IN (SELECT id FROM agents)`);
  chk('tasks_fts.rowsMissing', has('tasks_fts') && has('tasks', 'id'), `SELECT id FROM tasks WHERE rowid NOT IN (SELECT rowid FROM tasks_fts)`);
  return out;
}

// ---------------------------------------------------------------- diff
const disp = (k) => k.replace(/\u0001/g, '|').replace(/(^|\|)[SDIB]:/g, '$1');
const matchWhere = (w, vals) => {
  if (w.any) return w.any.some((x) => matchWhere(x, vals));
  if (w.all) return w.all.every((x) => matchWhere(x, vals));
  const v = vals[w.col];
  if ('eq' in w) return v === w.eq;
  if ('ne' in w) return v !== undefined && v !== w.ne; // unknown (value not stored) never matches: stays unexpected
  if ('in' in w) return w.in.includes(v);
  if ('startsWith' in w) return typeof v === 'string' && v.startsWith(w.startsWith);
  if ('notnull' in w) return w.notnull ? v !== null && v !== undefined : v === null;
  return false;
};

export function diff(A, B, rules) {
  const rep = { from: A.schema, to: B.schema, rules: rules.name, tables: {}, unexpected: [], allowed: [], notes: [] };
  const bad = (m) => rep.unexpected.push(m); const ok = (m) => rep.allowed.push(m);
  if (A.integrity !== 'ok') bad(`before: integrity_check = ${A.integrity}`);
  if (B.integrity !== 'ok') bad(`after: integrity_check = ${B.integrity}`);
  if (B.fkViolations > (rules.maxFkViolationsAfter ?? A.fkViolations)) bad(`foreign_key_check: ${A.fkViolations} before, ${B.fkViolations} after (more than allowed)`);
  for (const [k, v] of Object.entries(B.logical)) if (v > (A.logical[k] ?? 0)) bad(`logical check ${k}: ${A.logical[k] ?? 0} before, ${v} after`);
  if (!A.files.untouched || !B.files.untouched) bad('a snapshot changed the file it read (files.before != files.after)');
  const tAllowDrop = new Set(rules.tablesMayDisappear ?? []); const tAllowAdd = new Set(rules.tablesMayAppear ?? []);
  for (const t of Object.keys(A.tables)) if (!(t in B.tables)) (tAllowDrop.has(t) ? ok : bad)(`table ${t} gone (${A.tables[t].count} rows)${tAllowDrop.has(t) ? ' - allowed by rules' : ''}`);
  for (const t of Object.keys(B.tables)) if (!(t in A.tables)) (tAllowAdd.has(t) ? ok : (m) => rep.notes.push(m))(`table ${t} new (${B.tables[t].count} rows)`);
  for (const t of Object.keys(A.tables)) {
    if (!(t in B.tables)) continue;
    const a = A.tables[t], b = B.tables[t];
    const r = (rep.tables[t] = { before: a.count, after: b.count, unchanged: 0, changed: 0, removed: 0, added: 0, removedAllowed: 0, changedAllowed: 0, columnsGone: [], columnsNew: [], problems: [] });
    const cGone = a.columns.filter((c) => !b.columns.includes(c)); const cNew = b.columns.filter((c) => !a.columns.includes(c));
    const okGone = new Set(rules.columnsMayDisappear?.[t] ?? []);
    r.columnsGone = cGone; r.columnsNew = cNew;
    for (const c of cGone) if (!okGone.has(c)) { r.problems.push(`column ${c} gone`); bad(`${t}: column ${c} gone`); }
    if (a.virtual) { // derived index tables: count only
      if (a.count !== b.count) { const m = `${t}: ${a.count} -> ${b.count} index rows (derived table)`; (rules.derivedMayChange ?? []).includes(t) ? ok(m) : bad(m); }
      continue;
    }
    if (JSON.stringify(a.pk) !== JSON.stringify(b.pk)) { r.problems.push(`primary key ${a.pk} -> ${b.pk}`); bad(`${t}: primary key changed ${a.pk} -> ${b.pk}`); }
    const rowRules = rules.rowsMayDisappear?.[t]; const chgRules = rules.columnsMayChange?.[t] ?? {};
    const removedKeys = [], addedKeys = [], changedKeys = [];
    for (const [k, ra] of Object.entries(a.rows)) {
      const rb = b.rows[k];
      if (!rb) {
        if (rowRules && matchWhere(rowRules, ra.v)) { r.removedAllowed++; } else { r.removed++; removedKeys.push(k); }
        continue;
      }
      const common = a.columns.filter((c) => b.columns.includes(c));
      const diffCols = common.filter((c) => ra.c[c] !== rb.c[c]);
      if (!diffCols.length) { r.unchanged++; continue; }
      const bad2 = diffCols.filter((c) => !(c in chgRules) || (chgRules[c].when && !matchWhere(chgRules[c].when, ra.v)));
      if (bad2.length) { r.changed++; changedKeys.push([k, bad2]); } else r.changedAllowed++;
    }
    for (const k of Object.keys(b.rows)) if (!(k in a.rows)) { r.added++; addedKeys.push(k); }
    if (r.removed) bad(`${t}: ${r.removed} row(s) lost, e.g. ${removedKeys.slice(0, 5).map((x) => disp(x)).join(', ')}`);
    if (r.changed) bad(`${t}: ${r.changed} row(s) changed in columns not allowed, e.g. ${changedKeys.slice(0, 5).map(([k, c]) => `${disp(k)}[${c.join(',')}]`).join('; ')}`);
    if (r.added && !(rules.rowsMayAppear ?? []).includes(t)) rep.notes.push(`${t}: ${r.added} row(s) added (${addedKeys.slice(0, 5).map((x) => disp(x)).join(', ')}) - not in rules.rowsMayAppear, review`);
    if (r.removedAllowed) ok(`${t}: ${r.removedAllowed} row(s) removed as allowed by rule`);
    if (r.changedAllowed) ok(`${t}: ${r.changedAllowed} row(s) changed only in allowed columns`);
    // expected removals that did NOT happen are reported too (rule predicts, data disagrees)
    r.expectedRemovalsMissing = rowRules ? Object.values(a.rows).filter((x) => matchWhere(rowRules, x.v)).length - r.removedAllowed : 0;
    if (r.expectedRemovalsMissing) rep.notes.push(`${t}: ${r.expectedRemovalsMissing} row(s) matched the removal rule but are still present`);
  }
  rep.verdict = rep.unexpected.length ? 'UNEXPECTED_CHANGES' : 'NO_UNEXPECTED_CHANGES';
  rep.disclaimer = 'Data-state comparison of two read-only snapshots. It does not show that the app starts, shows the data or runs its bridges.';
  return rep;
}

function markdown(rep, A, B) {
  const L = [`# Inventory diff schema ${rep.from} -> ${rep.to} (${rep.rules})`, '', `**Verdict: ${rep.verdict}** - ${rep.disclaimer}`, '',
    `before: ${A.file} (sha256 db ${A.files.before.db?.sha256?.slice(0, 16)}, integrity ${A.integrity}, FK violations ${A.fkViolations})`,
    `after:  ${B.file} (sha256 db ${B.files.before.db?.sha256?.slice(0, 16)}, integrity ${B.integrity}, FK violations ${B.fkViolations})`, '',
    '| table | before | after | unchanged | changed (allowed) | removed (allowed) | UNEXPECTED changed | UNEXPECTED removed | added |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|'];
  for (const [t, r] of Object.entries(rep.tables)) L.push(`| ${t} | ${r.before} | ${r.after} | ${r.unchanged} | ${r.changedAllowed} | ${r.removedAllowed} | ${r.changed} | ${r.removed} | ${r.added} |`);
  L.push('', '## Unexpected', ...(rep.unexpected.length ? rep.unexpected.map((x) => `- ${x}`) : ['- none']), '', '## Allowed by rules', ...rep.allowed.map((x) => `- ${x}`), '', '## Notes (review)', ...(rep.notes.length ? rep.notes.map((x) => `- ${x}`) : ['- none']));
  return L.join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [cmd, ...a] = process.argv.slice(2);
  try {
    if (cmd === 'snapshot' && a.length >= 2) {
      const s = snapshot(a[0], a.includes('--allow-wal'));
      fs.writeFileSync(a[1], JSON.stringify(s));
      console.log(JSON.stringify({ out: a[1], schema: s.schema, integrity: s.integrity, fkViolations: s.fkViolations, openMode: s.openMode, untouched: s.files.untouched, dbSha256: s.files.before.db.sha256, logical: s.logical, counts: Object.fromEntries(Object.entries(s.tables).map(([t, e]) => [t, e.count])) }));
      process.exit(s.files.untouched ? 0 : 3);
    } else if (cmd === 'diff' && a.length >= 4) {
      const A = JSON.parse(fs.readFileSync(a[0], 'utf8')), B = JSON.parse(fs.readFileSync(a[1], 'utf8')), rules = JSON.parse(fs.readFileSync(a[2], 'utf8'));
      const rep = diff(A, B, rules);
      fs.writeFileSync(a[3] + '.json', JSON.stringify(rep, null, 1)); fs.writeFileSync(a[3] + '.md', markdown(rep, A, B));
      console.log(rep.verdict, `unexpected=${rep.unexpected.length} allowed=${rep.allowed.length} notes=${rep.notes.length}`);
      process.exit(rep.unexpected.length ? 1 : 0);
    } else { console.error('usage: snapshot <db> <out.json> [--allow-wal] | diff <before.json> <after.json> <rules.json> <report-base>'); process.exit(2); }
  } catch (e) { console.error(String(e.message)); process.exit(e.code === 3 ? 3 : 2); }
}
