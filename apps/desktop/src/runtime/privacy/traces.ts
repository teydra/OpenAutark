// The traces of finished runs (run_items: every step an agent took) go once nobody reads them any more, a little at a time.
//  - A trace goes `lifecycle.retention.traceDays` (30) after its run ended; while the database uses more than SIZE_LIMIT the
//    oldest go sooner, from EARLY_DAYS on, and over HARD_LIMIT from HARD_DAYS on. 0 days keeps everything, whatever the size.
//    What the person sets while a pass runs holds from its next batch on.
//  - The newest runs of an agent's main thread stay however long it was quiet (context/items.ts, context/recent-actions.ts).
//    An open group's parts stay too; after a move even a closed group stays LAST_DAYS (splits/handover.ts).
//  - For good stay the run itself (summary, cost), its answer and its word to its origin (splits/results.ts,
//    knowledge/saved-runs.ts), what the agent kept or rewrote (agents/compact.ts) and an effect still pending or
//    unknown. Opens of a source stay LAST_DAYS after the run and after its task ends (knowledge/opened.ts counts them).
// run_items is not synced (devices/sync/tables.ts), so nothing here reaches another PC. The freed pages are used again; the
// file itself does not shrink (no VACUUM).
// Owns: that choice, and the mark up to which every run is through (kv 'privacy'/'traces'). Never: decides when it runs
// (compose/quiet-cleanup.ts), or touches a run that has not ended, a message, a note or a file.

import { setImmediate as pause } from 'node:timers/promises';
import type { Clock, Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { Settings } from '../../shared/model/system.ts';
import { retentionOf } from '../../shared/model/lifecycle.ts';

import { ANSWER_ITEM } from '../agents/publishing.ts';
import type { Fold } from '../agents/compact.ts';
import { CONTEXT_RUNS } from '../context/items.ts';
import { DAY_MS } from '../knowledge/age.ts';
import { OPEN_GROUPS } from '../splits/core.ts';
import { MOVED_TEXT } from '../splits/handover.ts';
import { TOLD_ITEM } from '../splits/results.ts';
import { KvRepo } from '../store/kv.ts';
import { RUN_OF_AGENT } from '../store/runs.ts';

/** Bytes the database may use before the oldest traces go sooner. */
const SIZE_LIMIT = 1_000_000_000;
const EARLY_DAYS = 7;
/** And more than this: a team that writes 500 MB a day (measured) fills several GB within those seven days. */
const HARD_LIMIT = 2_000_000_000;
const HARD_DAYS = 3;
const LAST_DAYS = 90;
// Other work gets its turn between any two of these pieces, so each stays short (measured at 850 MB on a busy PC: a batch some
// 2 ms, a write-back 12). Left to itself SQLite writes its log back every 1,000 pages, and one batch in five then took up to a second.
/** Rows per statement. */
const BATCH = 15;
/** Statements after which the log is written back. */
const WRITE_BACK = 2;
/** Runs read at once. */
const PAGE = 100;
/** Folds read at once. */
const FOLDS = 40;
/** A quiet agent may block the permanent mark indefinitely. Cache the first passes beyond it, not every run since then. */
const REMEMBER = 2048;

const NS = 'privacy';
const MARK = 'traces';
const RESUME = 'traces.resume';

// context.restore reads the original even after a rewrite. Earlier folds sometimes name the result instead of the call.
const namedItems = (fold?: Fold) => [...fold?.keep ?? [], ...Object.keys(fold?.rewritten ?? {})];

export interface TraceCleanupDeps {
  db: Db;
  clock: Clock;
  log?: Logger;
  settings: () => Pick<Settings, 'lifecycle'>;
  /** Checked in each delete transaction. True allows all, false none; a reader can allow just a prefix and adjust it after removal. */
  ready?: () => boolean | { through: number; removed(at: number): number };
  sizeLimit?: number;
  hardLimit?: number;
}

/** `most`: all but what stays LAST_DAYS; `all`: that too. */
type Reach = 'most' | 'all';
interface RunRow { at: number; id: string; agent_id: string; split_id: string | null; status: string; ended_at: number | null }
/** A run that ended before `due` goes by its age, one before `last` whole. */
interface Limits { due: number; last: number }
/** The items an agent kept or rewrote, and up to which note in trace_folds that is complete. */
interface Kept { ids: Set<string>; at: number }

/** One step of the quiet cleanup: `run` starts nothing new once the clock reads `until` or `going` says no, and answers how many rows went. */
export function traceCleanup(d: TraceCleanupDeps): { name: string; run(until: number, going?: () => boolean): Promise<number> } {
  const { db } = d;
  const kv = new KvRepo(db);
  const limit = d.sizeLimit ?? SIZE_LIMIT;
  const hardLimit = d.hardLimit ?? HARD_LIMIT;
  // Runs this start has been through, so that the next hour does not look into them again.
  const through = new Map<string, Reach>();

  const pragma = (name: string) => Number(Object.values(db.get(`PRAGMA ${name}`) ?? { none: 0 })[0]);
  const used = () => (pragma('page_count') - pragma('freelist_count')) * pragma('page_size');

  /** A part whose group may still go on; one without its group counts as such. */
  const goesOn = (splitId: string, beyondMoveWindow: boolean): boolean => {
    const group = db.get<{ status: string; moved: number }>(
      `SELECT g.status, EXISTS (SELECT 1 FROM splits o WHERE o.group_id = g.id AND o.status = 'stopped' AND o.error = ?) AS moved
         FROM splits s JOIN split_groups g ON g.id = s.group_id WHERE s.id = ?`, [MOVED_TEXT, splitId]);
    return !group || (!beyondMoveWindow && Boolean(group.moved)) || (OPEN_GROUPS as readonly string[]).includes(group.status);
  };

  // ProvenSources (knowledge/opened.ts, PROVEN_SPAN) counts from task completion, not the end of this run.
  // Even an unverified task enters the average. Keep an open task's evidence until that window has run too.
  const taskNeedsOpens = (runId: string, now: number) => db.get(
    `SELECT 1 FROM run_items i JOIN runs r ON r.id = i.run_id
       LEFT JOIN splits s ON s.id = r.split_id LEFT JOIN split_groups g ON g.id = s.group_id
       JOIN tasks t ON t.id = COALESCE(r.task_id, g.task_id)
      WHERE i.run_id = ? AND i.kind = 'tool_call' AND i.name = 'knowledge.open'
        AND (t.status NOT IN ('done', 'dropped') OR t.completed_at > ?) LIMIT 1`, [runId, now - LAST_DAYS * DAY_MS]);

  /** The runs an agent's context is built from, as store/runs.ts listByAgent orders them. */
  const newestOf = (agentId: string) => new Set(db.all<{ id: string }>(
    `SELECT id FROM runs WHERE ${RUN_OF_AGENT} AND split_id IS NULL ORDER BY started_at DESC, rowid DESC LIMIT ?`, [agentId, CONTEXT_RUNS]).map((row) => row.id));

  // An agent keeps something in any of its threads while a pass waits, also in one whose fold is read already. TEMP triggers note
  // each fold written meanwhile (this connection is the only one that writes them), so a batch reads again just those.
  const deaf = 'DROP TRIGGER IF EXISTS temp.trace_folds_ins; DROP TRIGGER IF EXISTS temp.trace_folds_upd; DROP TABLE IF EXISTS temp.trace_folds;';
  let hearing = false;
  const hear = () => {
    if (hearing) return;
    hearing = true;
    db.exec(`${deaf} CREATE TEMP TABLE trace_folds (key TEXT);
      CREATE TEMP TRIGGER trace_folds_ins AFTER INSERT ON main.kv WHEN NEW.ns = 'fold' BEGIN INSERT INTO trace_folds (key) VALUES (NEW.key); END;
      CREATE TEMP TRIGGER trace_folds_upd AFTER UPDATE ON main.kv WHEN NEW.ns = 'fold' BEGIN INSERT INTO trace_folds (key) VALUES (NEW.key); END;`);
  };
  const unhear = () => {
    if (!hearing) return;
    hearing = false;
    try { db.exec(deaf); } catch { /* a closed database took them along; any other rest goes when the next pass begins to hear */ }
  };

  /** Adds what the agent kept or rewrote since `kept` was read, in whichever thread. */
  const keptSince = (agentId: string, kept: Kept) => {
    for (const { at, key } of db.all<{ at: number; key: string }>(
      'SELECT max(rowid) AS at, key FROM temp.trace_folds WHERE rowid > ? GROUP BY key', [kept.at])) {
      if (at > kept.at) kept.at = at;
      if (key.startsWith(`${agentId}|`)) for (const id of namedItems(kv.get<Fold>('fold', key))) kept.ids.add(id);
    }
  };

  /** What the agent kept or rewrote in any of its threads. */
  const keptOf = async (agentId: string, stopped: () => boolean): Promise<Kept | undefined> => {
    hear();
    const ids = new Set<string>();
    const at = db.get<{ at: number }>('SELECT coalesce(max(rowid), 0) AS at FROM temp.trace_folds')!.at;
    for (let after = `${agentId}|`; ;) {
      const folds = db.all<{ key: string; value: string }>(
        `SELECT key, value FROM kv WHERE ns = 'fold' AND key > ? AND key < ? ORDER BY key LIMIT ?`,
        [after, `${agentId}}`, FOLDS]); // '}' follows '|'
      for (const fold of folds) for (const id of namedItems(JSON.parse(fold.value) as Fold)) ids.add(id);
      if (folds.length < FOLDS) return { ids, at };
      after = folds[folds.length - 1].key;
      await pause();
      if (stopped()) return undefined; // a partial list cannot protect a call named on a later page
    }
  };

  /** Deletes up to BATCH rows of a run that may go; how many went. */
  const clear = (run: RunRow, reach: Reach, kept: Kept, now: number) => db.tx(() => {
    const ready = d.ready?.();
    if (ready === false) return undefined;
    const fence = typeof ready === 'object' ? ready : undefined;
    keptSince(run.agent_id, kept);
    const ids = JSON.stringify([...kept.ids]);
    // A kept call needs its result, and the other way round.
    const calls = kept.ids.size ? db.all<{ id: string; call: string | null }>(
      `SELECT id, data ->> '$.callId' AS call FROM run_items INDEXED BY run_items_run WHERE run_id = ? AND id IN (SELECT value FROM json_each(?))`, [run.id, ids]) : [];
    const stay = calls.length ? ` AND id NOT IN (SELECT value FROM json_each(?)) AND coalesce(data ->> '$.callId', '') NOT IN (SELECT value FROM json_each(?))` : '';
    const names = calls.length ? [ids, JSON.stringify(calls.flatMap((row) => row.call || []))] : [];
    // Chosen first, then each deleted by its number. In one statement (rowid IN …) SQLite reads the whole table for every batch
    // while its statistics, renewed only when the database closes, still call the table tiny.
    const chosen = db.all<{ at: number }>(
      `SELECT rowid AS at FROM run_items WHERE run_id = ? ${fence ? 'AND rowid <= ?' : ''}
          AND NOT (kind = 'note' AND name IS NOT NULL AND name IN (?, ?))
          ${reach === 'most' ? `AND NOT (kind = 'tool_call' AND name IS NOT NULL AND name = 'knowledge.open')` : ''}
          AND coalesce(effect_status, 'none') NOT IN ('pending', 'unknown')${stay} ORDER BY seq LIMIT ?`,
      [run.id, ...(fence ? [fence.through] : []), ANSWER_ITEM, TOLD_ITEM, ...names, BATCH]);
    let went = 0;
    for (const { at } of chosen) went += db.run('DELETE FROM run_items WHERE rowid = ?', [at]).changes;
    return { went, through: went ? fence?.removed(now) : fence?.through };
  });

  /** What the settings say at this moment; nothing when the person keeps every trace. */
  const limitsAt = (now: number): Limits | undefined => {
    const { traceDays } = retentionOf(d.settings());
    return traceDays > 0 ? { due: now - traceDays * DAY_MS, last: now - Math.max(LAST_DAYS, traceDays) * DAY_MS } : undefined;
  };

  const pass = async (until: number, going?: () => boolean): Promise<number> => {
    const now = d.clock.now();
    const first = limitsAt(now);
    if (!first || going?.() === false || d.ready?.() === false) return 0;
    let limits = first;
    const stopped = () => d.clock.now() >= until || going?.() === false;
    const early = now - EARLY_DAYS * DAY_MS;
    const earliest = now - HARD_DAYS * DAY_MS;
    const full = (endedAt: number) => used() > (endedAt < early ? limit : hardLimit);
    const agents = new Map<string, { newest: Set<string>; kept?: Kept }>();
    const agentOf = (id: string) => {
      if (!agents.has(id)) agents.set(id, { newest: newestOf(id) });
      return agents.get(id)!;
    };
    // `sized`: rows of it went in this round only for the size; it goes whole, also when the database is under the limit by now.
    const reachOf = (run: RunRow, sized: boolean): Reach | undefined => {
      const before = through.get(run.id);
      if (before === 'all' || run.ended_at === null || run.status === 'queued' || run.status === 'running') return undefined;
      const all = run.ended_at < limits.last;
      if (!all && (before || !(run.ended_at < limits.due || (run.ended_at < earliest && (sized || full(run.ended_at)))))) return undefined;
      if (run.split_id ? goesOn(run.split_id, all) : agentOf(run.agent_id).newest.has(run.id)) return undefined;
      return all ? 'all' : 'most';
    };

    const mark = kv.get<string>(NS, MARK);
    // The permanent mark stops at the first protected run. A separate bookmark lasts only until we reach the end:
    // even a long stretch of quiet agents must not use up every pass before we reach later work.
    const resume = kv.get<string>(NS, RESUME);
    const position = (id?: string) => id ? db.get<{ at: number }>('SELECT rowid AS at FROM runs WHERE id = ?', [id])?.at : undefined;
    const saved = position(resume);
    let at = saved ?? position(mark) ?? 0;
    let done = mark;
    let unbroken = saved === undefined;
    let previous = resume;
    let next: string | undefined;
    let runs = 0;
    let rows = 0;
    let batches = 0;
    walk: for (;;) {
      // Oldest first: runs are added in the order they start.
      const page = db.all<RunRow>('SELECT rowid AS at, id, agent_id, split_id, status, ended_at FROM runs WHERE rowid > ? ORDER BY rowid LIMIT ?', [at, PAGE]);
      for (const run of page) {
        const before = rows;
        let completed = through.get(run.id);
        for (let sized = false; ;) {
          if (stopped()) {
            if (!unbroken) next = previous;
            break walk;
          }
          if (!reachOf(run, sized)) break;
          const agent = agentOf(run.agent_id);
          if (!agent.kept) {
            const kept = await keptOf(run.agent_id, stopped);
            if (!kept || stopped()) {
              if (!unbroken) next = previous;
              break walk;
            }
            agent.kept = kept;
          }
          // Nothing waits from here to the delete, so what holds now holds for the whole batch. During any wait before it the
          // person may have set another time or switched this off, a moved group may have resumed, or the run gone on.
          const set = limitsAt(now);
          if (!set) {
            if (!unbroken) next = previous;
            break walk;
          }
          limits = set;
          Object.assign(run, db.get('SELECT status, ended_at FROM runs WHERE id = ?', [run.id]));
          let reach = reachOf(run, sized);
          if (!reach) break;
          if (reach === 'all' && taskNeedsOpens(run.id, now)) {
            if (completed === 'most') break;
            reach = 'most'; // revisit when the task's own window ends
          }
          const batch = clear(run, reach, agent.kept, now);
          if (!batch) {
            if (!unbroken) next = previous;
            break walk;
          }
          const { went, through: boundary } = batch;
          rows += went;
          sized = run.ended_at! >= limits.due;
          await pause();
          if (went && ++batches % WRITE_BACK === 0 && !stopped()) {
            db.get('PRAGMA wal_checkpoint(PASSIVE)');
            await pause();
          }
          if (went < BATCH) {
            // No bookmark or cache entry for a run with unread rows, including one appended during the last wait.
            if (boundary !== undefined && stopped()) {
              if (!unbroken) next = previous;
              break walk;
            }
            if (boundary === undefined || !db.get('SELECT 1 FROM run_items WHERE run_id = ? AND rowid > ? LIMIT 1', [run.id, boundary])) completed = reach;
            break;
          }
        }
        previous = run.id;
        if (rows > before) runs++;
        // A run that ended without a time never gets old: it holds nothing up.
        const never = run.ended_at === null && run.status !== 'queued' && run.status !== 'running';
        unbroken &&= never || completed === 'all';
        if (!unbroken) {
          // Do not evict the front on every pass: RESUME reaches later work even if it did not fit in the cache.
          if (completed && (through.size < REMEMBER || through.has(run.id))) through.set(run.id, completed);
          continue;
        }
        done = run.id;
        through.delete(run.id); // the mark says it from here on
      }
      if (page.length < PAGE) break;
      at = page[page.length - 1].at;
      await pause();
      if (stopped()) {
        if (!unbroken) next = previous;
        break;
      }
    }
    if (done !== mark) kv.set(NS, MARK, done, now);
    if (next !== resume) {
      if (next) kv.set(NS, RESUME, next, now);
      else kv.delete(NS, RESUME);
    }
    if (rows) d.log?.info('old traces removed', { runs, rows });
    return rows;
  };

  return {
    name: 'old traces',
    async run(until, going) {
      try { return await pass(until, going); } finally { unhear(); }
    },
  };
}
