// The one explicit, synthetic precondition of the turn-free package start: the person's stored "all agent work stopped" latch.
//
// Why: with the reviewed seed, the packaged runtime cannot start without an agent turn. The migrated profile holds an overdue
// reminder of the agent ag_ida (sch_agent, next due 2026-11-25); the scheduler fires it before 'ready', the dispatcher pumps the wake
// and the fake engine runs a turn, which writes a new engine_sessions row. No command-line flag or environment variable stops that;
// the product's own durable switch is kv work/stop (agents/work-stop.ts: WorkStop.restore() halts the dispatcher before it starts).
// The product itself stores exactly this row when the person presses Stop (WorkStop.stop(): {stopped, at, stoppedRuns}); the local
// test s103/test-stop-latch.mjs proves that the row below equals what the product's own code writes.
//
// Scope this gives (and does not give): the package starts with agent work stopped. It proves what the upgrade and the start-up
// services do to the stored data while no turn runs. It does not prove anything about an agent turn on this data.
//
// Usage:  node stop-latch.mjs apply <profile dir>      (the profile dir holds workforce.db; run after the pinned baseline check and
//                                                      the paired identity preparation, before the profile is copied to the data folder)
// apply opens the database, dumps every table as typed rows (integers BigInt, REAL IEEE bytes, text, blob), inserts the single latch
// row, dumps again and fails unless: every table but kv is byte-identical, kv gained exactly the latch row and kept every other row
// typed-identical, integrity is ok and the journal mode is unchanged. It prints fixed facts only, never a value.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export const LATCH_NS = 'work';
export const LATCH_KEY = 'stop';
/** The synthetic stop time: the seed's own T (2026-11-18 11:06:40 UTC). The product only reads it as a number. */
export const LATCH_AT = 1795000000000;
/** Byte-exact what WorkStop.stop() stores for a stop without a named device and no running turn. */
export const LATCH_VALUE = JSON.stringify({ stopped: true, at: LATCH_AT, stoppedRuns: 0 });

/** The row as readState() types it (integers BigInt), for the comparator. */
export const LATCH_ROW = Object.freeze({ ns: LATCH_NS, key: LATCH_KEY, value: LATCH_VALUE, updated_at: BigInt(LATCH_AT) });

const q = (name) => `"${name.replace(/"/g, '""')}"`;
const typed = (v) => {
  if (typeof v === 'bigint') return ['i', v.toString()];
  if (typeof v === 'number') { const b = Buffer.alloc(8); b.writeDoubleBE(v); return ['r', b.toString('hex')]; }
  if (typeof v === 'string') return ['t', Buffer.from(v, 'utf8').toString('hex')];
  if (v === null) return ['n'];
  if (v instanceof Uint8Array) return ['b', Buffer.from(v).toString('hex')];
  throw new Error('unexpected value type');
};
const rowKey = (row, cols) => JSON.stringify(cols.map((c) => typed(row[c])));
const sha = (s) => createHash('sha256').update(s).digest('hex');

/** Typed content of every ordinary table (virtual tables and their shadow tables are rows of ordinary ones): name → sorted row keys. */
export function dumpTyped(db) {
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name").all().map((r) => r.name);
  const out = {};
  for (const name of names) {
    const cols = db.prepare('SELECT name FROM pragma_table_info(?)').all(name).map((r) => r.name);
    const stmt = db.prepare(`SELECT ${cols.map(q).join(', ')} FROM ${q(name)}`);
    stmt.setReadBigInts(true);
    out[name] = stmt.all().map((r) => rowKey(r, cols)).sort();
  }
  return out;
}
export const tableHashes = (dump) => Object.fromEntries(Object.entries(dump).map(([t, rows]) => [t, sha(rows.join('\n'))]));

/** Inserts the latch row after proving the profile is the unmodified prepared one; throws a fixed-text Error on any deviation. */
export function applyLatch(file) {
  if (!existsSync(file)) throw new Error('profile database missing');
  const db = new DatabaseSync(file);
  try {
    const journal = db.prepare('PRAGMA journal_mode').get().journal_mode;
    const schema = Number(db.prepare("SELECT value FROM meta WHERE key = 'schema'").get()?.value);
    if (schema !== 103) throw new Error('profile is not schema 103');
    const kvCols = db.prepare("SELECT name FROM pragma_table_info('kv')").all().map((r) => r.name).join(',');
    if (kvCols !== 'ns,key,value,updated_at') throw new Error('kv table has an unexpected shape');
    if (db.prepare('SELECT 1 FROM kv WHERE ns = ? AND key = ?').get(LATCH_NS, LATCH_KEY)) throw new Error('latch row already present');
    const before = dumpTyped(db);
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?)').run(LATCH_NS, LATCH_KEY, LATCH_VALUE, LATCH_AT);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    const after = dumpTyped(db);
    if (JSON.stringify(Object.keys(before)) !== JSON.stringify(Object.keys(after))) throw new Error('table list changed');
    const beforeHash = tableHashes(before), afterHash = tableHashes(after);
    const changed = Object.keys(before).filter((t) => beforeHash[t] !== afterHash[t]);
    if (changed.length !== 1 || changed[0] !== 'kv') throw new Error('a table other than kv changed');
    const latchKey = rowKey({ ns: LATCH_NS, key: LATCH_KEY, value: LATCH_VALUE, updated_at: BigInt(LATCH_AT) }, ['ns', 'key', 'value', 'updated_at']);
    const expectedKv = [...before.kv, latchKey].sort();
    if (JSON.stringify(after.kv) !== JSON.stringify(expectedKv)) throw new Error('kv is not the prior rows plus exactly the latch row');
    const integrity = db.prepare('PRAGMA integrity_check').all().map((r) => r.integrity_check);
    if (integrity.length !== 1 || integrity[0] !== 'ok') throw new Error('integrity check failed');
    if (db.prepare('PRAGMA journal_mode').get().journal_mode !== journal) throw new Error('journal mode changed');
    return { tables: Object.keys(before).length, kvBefore: before.kv.length, kvAfter: after.kv.length };
  } finally { db.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [verb, profile] = process.argv.slice(2);
  if (verb !== 'apply' || !profile) { console.error('usage: node stop-latch.mjs apply <profile dir>'); process.exit(2); }
  try {
    const r = applyLatch(path.join(profile, 'workforce.db'));
    console.log(`stop latch applied: kv ${r.kvBefore} -> ${r.kvAfter} rows (the one exact latch row), ${r.tables - 1} other tables byte-identical typed, integrity ok`);
  } catch (e) { console.error(`stop latch refused: ${String(e.message).slice(0, 120)}`); process.exit(1); }
}
