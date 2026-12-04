// Diagnostic only (never a gate): what changed between the synthetic profile database and the database after the app ran,
// as COUNTS per table (plus the kv namespaces, with counts, that were added or changed). Prints no row contents and no kv keys or values.
// Usage: node delta.mjs <before.db> <after.db>   (both are copies; they are opened read-write so a WAL can be recovered)
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const [beforeFile, afterFile] = process.argv.slice(2);
if (!beforeFile || !afterFile) { console.error('usage: node delta.mjs <before.db> <after.db>'); process.exit(2); }
const before = new DatabaseSync(beforeFile);
const after = new DatabaseSync(afterFile);
const q = (name) => `"${name.replace(/"/g, '""')}"`;
const tables = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%' AND name NOT LIKE '%\\_fts\\_%' ESCAPE '\\' ORDER BY name").all().map((r) => r.name);
const columns = (db, table) => db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map((r) => r.name);
const canon = (row) => JSON.stringify(row, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v instanceof Uint8Array ? `hex:${Buffer.from(v).toString('hex')}` : v));
const hashes = (db, table, cols) => {
  const out = new Map();
  for (const row of db.prepare(`SELECT ${cols.map(q).join(', ')} FROM ${q(table)}`).all()) {
    const key = createHash('sha256').update(canon({ ...row })).digest('hex');
    out.set(key, (out.get(key) ?? 0) + 1);
  }
  return out;
};

const afterTables = new Set(tables(after));
const lines = [];
let changedTables = 0;
for (const table of tables(before)) {
  if (!afterTables.has(table)) { lines.push(`${table}: table gone`); changedTables++; continue; }
  const cols = columns(before, table).filter((c) => columns(after, table).includes(c));
  const a = hashes(before, table, cols);
  const b = hashes(after, table, cols);
  const nBefore = [...a.values()].reduce((x, y) => x + y, 0);
  const nAfter = [...b.values()].reduce((x, y) => x + y, 0);
  let gone = 0; let added = 0;
  for (const [k, n] of a) gone += Math.max(0, n - (b.get(k) ?? 0));
  for (const [k, n] of b) added += Math.max(0, n - (a.get(k) ?? 0));
  if (gone || added || nBefore !== nAfter) { changedTables++; lines.push(`${table}: rows ${nBefore} -> ${nAfter}, before-rows no longer identical ${gone}, new-or-changed rows ${added} (over ${cols.length} shared columns)`); }
}
const kvKeys = (db) => new Map(db.prepare('SELECT ns, key, value FROM kv').all().map((r) => [`${r.ns}/${r.key}`, canon(r.value)]));
const kvA = kvKeys(before); const kvB = kvKeys(after);
const kvAdded = [...kvB.keys()].filter((k) => !kvA.has(k));
const kvChanged = [...kvB.keys()].filter((k) => kvA.has(k) && kvA.get(k) !== kvB.get(k));
const kvGone = [...kvA.keys()].filter((k) => !kvB.has(k));
// Only namespaces with counts are printed ("ns(2)"), never keys or values; a namespace that is not a plain name is counted as "other".
const byNamespace = (keys) => {
  const counts = new Map();
  for (const key of keys) { const ns = key.split('/')[0]; const name = /^[A-Za-z0-9_.-]{1,40}$/.test(ns) ? ns : 'other'; counts.set(name, (counts.get(name) ?? 0) + 1); }
  return [...counts].sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, 40).map(([ns, n]) => `${ns}(${n})`).join(', ');
};
console.log(`tables with differences: ${changedTables}`);
for (const line of lines) console.log(line);
console.log(`kv added (${kvAdded.length}): ${byNamespace(kvAdded)}`);
console.log(`kv changed (${kvChanged.length}): ${byNamespace(kvChanged)}`);
console.log(`kv gone (${kvGone.length}): ${byNamespace(kvGone)}`);
before.close(); after.close();
