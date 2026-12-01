// Warm trim is optional. Run its wide SQLite reads on a separate read-only connection; the main
// runtime keeps ownership of originals, blob paths, rendering/redaction and any writes.
// Owns: the read-only worker read of a warm trim (view, chat lines, changes and their journal rows in one snapshot), the
// one-read-at-a-time gate per Db, its timeout, and the write fence (trimFence) that invalidates a snapshot after any write.
// Never: writes, renders or redacts, reads blobs, or blocks a turn – a busy, stale or failed read only defers the trim.

import { Worker } from 'node:worker_threads';
import type { Db } from '../../db/database.ts';
import { CODE_EXEC, CODE_WAIT } from '../../engines/code-mode.ts';
import { JOURNAL_SQL, type JournalRows } from './originals.ts';
import { REPLAY_SQL, type LedgerRow, type ReplayChange } from './store.ts';

interface TrimRows {
  view: LedgerRow[];
  lines: LedgerRow[];
  changed: ReplayChange[];
  journal: JournalRows;
}

// A small Node program rather than a second bundle: the desktop runtime and the CLI ship separate
// entry points, and both use precisely the same bound, parameterized SQL as the synchronous reader.
const SOURCE = `
const { parentPort, workerData: { path, sql, journalSql, args, scripts } } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(path, { readOnly: true, timeout: 5000 });
try {
  db.exec('BEGIN');
  const view = db.prepare(sql.view).all(...args, ...scripts);
  const lines = db.prepare(sql.lines).all(...args);
  const changed = db.prepare(sql.changed).all(...args, 0);
  const ids = new Set();
  const tools = new Set();
  for (const { state, kind, nested, ref } of view) {
    if ((state === 'hidden' && (kind !== 'tool' || Number(nested))) || !ref?.startsWith('item:')) continue;
    const id = ref.slice(5);
    ids.add(id);
    if (kind === 'tool' || kind === 'file' || kind === 'skill') tools.add(id);
  }
  const items = ids.size ? db.prepare(journalSql.items).all(JSON.stringify([...ids])) : [];
  const wanted = [];
  for (const row of items) {
    if (!tools.has(row.id)) continue;
    let callId;
    try { callId = JSON.parse(row.data)?.callId; } catch {}
    if (typeof callId === 'string' && callId) wanted.push([row.run_id, callId]);
  }
  const calls = wanted.length ? db.prepare(journalSql.calls).all(JSON.stringify(wanted)) : [];
  db.exec('COMMIT');
  parentPort.postMessage({ view, lines, changed, journal: { items, calls } });
} finally { db.close(); }
`;

// One large read at a time avoids multiplying the WAL readers and cloned rows when several agents
// wake together. Skipped warm trims will be considered again on a later turn.
const busy = new WeakSet<Db>();
const READ_TIMEOUT_MS = 30_000;

export function readTrimRows(db: Db, path: string, agentId: string, thread: string): Promise<TrimRows | undefined> {
  if (busy.has(db)) return Promise.resolve(undefined);
  busy.add(db);
  return new Promise<TrimRows>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(SOURCE, { eval: true, name: 'ledger-trim', workerData: { path, sql: REPLAY_SQL, journalSql: JOURNAL_SQL, args: [agentId, thread], scripts: [CODE_EXEC, CODE_WAIT] } });
    } catch (error) {
      busy.delete(db);
      reject(error);
      return;
    }
    let result: TrimRows | undefined;
    const timer = setTimeout(() => {
      reject(new Error('ledger trim read timed out'));
      void worker.terminate().catch(() => undefined);
    }, READ_TIMEOUT_MS);
    worker.once('message', (rows: TrimRows) => { result = rows; });
    worker.on('error', reject);
    worker.once('exit', (code) => {
      busy.delete(db);
      clearTimeout(timer);
      if (code === 0 && result) resolve(result);
      else reject(new Error(`ledger trim reader exited (${code})`));
    });
  });
}

/** The writer sees its own writes via total_changes; data_version detects other connections' commits.
 * A concurrent unrelated write may defer a warm trim, but a concurrent Forget must never replay it. */
export function trimFence(db: Db): () => boolean {
  const count = db.get<{ n: number }>('SELECT total_changes() AS n')?.n;
  const version = db.get<{ data_version: number }>('PRAGMA data_version')?.data_version;
  return () => db.get<{ n: number }>('SELECT total_changes() AS n')?.n === count
    && db.get<{ data_version: number }>('PRAGMA data_version')?.data_version === version;
}
