// bridge 0.3.31 (written 05.12.2026) – one-time structuring of old waits that are only free text. Before 0.3.21
// a wait written as "Wartet auf Felix: Pairing-Vergleich" stood as `on: 'outside'` – waitOf (tools/builtin/tasks.ts)
// reads only "<name>: …" as a person and a task id as a task – so nothing tied it to a person, a task or a date and it never
// woke anyone. This pass reads such a row once: ONE task id that exists and is still open → a wait on that task; ONE member
// named right after "wartet auf / waits on / waiting on / waiting for" (or as the head "Name: …") → a wait on that member;
// ONE complete ISO date with time and zone → its `until`. Everything that is not clear stays as it is and is marked for a
// check (ledger.waitCheck, shown by tasks.list and the task view): two members of that name or none, a person and a task,
// a task that is not here or is finished, the task's own id, a date without a time or zone. A `until` that already lies before
// the first run is marked "expired, not moved" – never moved; a date the pass takes from the text that is due by the time it
// runs (due right now included, at any run) is marked so too and counts as followed up, so the watcher wakes nobody for it.
// `why` and `since` stay byte-identical; `until`, `later` and `followedUp` are never overwritten; a row with `later` (the
// person's "Later") is not restructured.
// Local only (Felix 05.12.2026): neither migration nor rollback can write on a database with any other PC in its durable
// device records, even offline, half-paired or revoked. Revocation keeps the record (devices/mesh.ts); the old peer may still
// have unreceived edits and link again. Neither operation creates a sync stamp. A genuinely new peer linked after the pass
// receives the existing rows through ordinary sync; from then on, rolling them back is unsafe here too.
// Which rows (Konrad 05.12.2026): only outside waits with a recorded start strictly before the v0.3.21 release-preparation
// commit. There is no per-row app version or database upgrade marker. This cutoff is conservative across later upgrades.
// Missing until is not an age signal: TaskServiceImpl.update can set or replace an outside wait without until, before the
// watcher fills it. "Since" dates the wait, not necessarily its last wording; we cannot infer the version from it.
// It runs at every start before the task watcher (whose followUpPass would give a missing `until` first) and skips the row pass when there is nothing to do.
// The writes go around the task service on purpose – no notification, wake, line or card event; only the row (waiting_on,
// ledger, rev + 1, updated_at). The row as it was is kept in the kv namespace NS (this PC only, never synced);
// rollbackWaitBridge takes the pass back on every row whose wait is still the one it wrote – at a start with
// AUTARK_WAIT_BRIDGE_ROLLBACK=1 (compose/services.ts), also only without a linked PC – and the pass stays off afterwards.
// Delete this file with its call two releases after 0.3.31.
// Owns: the rules above, the marker's writing and the rollback. Never: writes through the task service, stamps a row for
// the sync, wakes anyone or touches a column besides waiting_on, ledger, rev and updated_at.

import { isDeepStrictEqual } from 'node:util';
import type { Db } from '../db/database.ts';
import { toJson } from '../db/database.ts';
import { HUMAN_ID, TASK_REF } from '../../shared/ids.ts';
import type { TaskLedger, TaskWait, WaitCheck } from '../../shared/model/tasks.ts';
import { KvRepo } from '../store/kv.ts';
import type { RuntimeServices } from '../contracts.ts';
import { dayZone } from '../day/clock.ts';

/** Earlier than the annotated v0.3.21 tag: the committer time of its release-preparation commit (2678f0e8). */
export const RELEASE_0321_AT = Date.parse('2026-11-26T21:50:33+01:00');

/** This PC's own store (kv is not synced): `first-run`, `off` (after a rollback) and one `row:<task id>` per changed row. */
export const NS = 'bridge.wait-text-1205';

/** The start's environment flag that takes the pass back (compose/services.ts). */
export const ROLLBACK_FLAG = 'AUTARK_WAIT_BRIDGE_ROLLBACK';

/**
 * Durable evidence of other PCs, including revoked rows (the mesh never deletes them). Count every non-self PC to fail
 * closed even when its recorded role changed. A read failure throws before either operation writes anything.
 */
function peerHistory(db: Db): number {
  return db.get<{ count: number }>("SELECT COUNT(*) AS count FROM devices WHERE kind = 'pc' AND self = 0")!.count;
}

type Row = Record<string, unknown>;
type Services = Pick<RuntimeServices, 'db' | 'clock'> & Partial<Pick<RuntimeServices, 'org' | 'settings' | 'log'>>;

export interface WaitBridgeReport {
  /** Rows looked at (waiting on outside, not marked yet, in scope). */
  checked: number;
  /** Rows now waiting on a person or a task. */
  structured: Array<{ id: string; on: 'who' | 'task' }>;
  /** Rows that got an `until` from their text. */
  dated: string[];
  /** Rows marked for a check, and rows marked as expired (a row can be in both lists). */
  review: string[];
  expired: string[];
  /** Every row written (rev + 1). */
  changed: string[];
  /** Set when the pass did not run because of other PCs in device history: how many. */
  peerHistory?: number;
}

// ---------------------------------------------------------------- reading the text

interface Member { id: string; name: string }
interface Hit { ids: string[] }

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
const words = (text: string): string[] => (text.toLocaleLowerCase('de').match(WORD) ?? []);

/** A complete date: ISO day, time with minutes and a zone (Z or an offset). */
const FULL_DATE = /(?<![\d-])(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,]\d{1,9})?)?\s?(Z|[+-]\d{2}(?::?\d{2})?)(?![\w])/g;
const ISO_DAY = /(?<![\d-])\d{4}-\d{2}-\d{2}(?![\d])/g;
const GERMAN_DAY = /(?<![\d.])(?:0?[1-9]|[12]\d|3[01])\.(?:0?[1-9]|1[0-2])\.(?:\d{4}|\d{2})?(?![\d])/g;

/** The instant of a complete date, undefined when it names no real moment. */
function instantOf(match: RegExpMatchArray): number | undefined {
  const [, y, mo, d, h, mi, sec, zone] = match;
  const year = Number(y), month = Number(mo), day = Number(d);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return undefined;
  if (Number(h) > 23 || Number(mi) > 59 || Number(sec ?? 0) > 59) return undefined;
  const offset = zone === 'Z' ? 'Z' : `${zone.slice(0, 3)}:${zone.length > 3 ? zone.slice(-2) : '00'}`;
  const at = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${sec ?? '00'}${offset}`);
  return Number.isFinite(at) ? at : undefined;
}

interface Analysis {
  /** Task ids the text names that exist (open or finished), each once. */
  tasks: Array<{ id: string; finished: boolean }>;
  /** `task_…` ids the text names that are not here. */
  missing: string[];
  /** Every place a member is named (the owner alone does not count). */
  hits: Hit[];
  /** Who stands right after "wartet auf …" or as the head "Name: …" (their candidates), when anyone does. */
  direct?: string[];
  /** The complete dates (instants; undefined = not a real moment) and how many other date mentions there are. */
  full: Array<number | undefined>;
  partial: number;
}

/**
 * The members a run of words names at `from`: a full name of two or three words first; one word is everyone whose first name
 * it is – "Alex" with an "Alex" and an "Alex Schmidt" here names both (Felix 05.12.2026), so it stays for a check.
 */
function nameAt(tokens: readonly string[], from: number, directory: ReadonlyArray<{ id: string; full: string[] }>): { ids: string[]; length: number } | undefined {
  for (let length = Math.min(3, tokens.length - from); length >= 1; length--) {
    const run = tokens.slice(from, from + length);
    const found = length > 1
      ? directory.filter((entry) => entry.full.length === length && entry.full.every((word, index) => word === run[index]))
      : directory.filter((entry) => entry.full[0] === run[0]);
    if (found.length) return { ids: [...new Set(found.map((entry) => entry.id))], length };
  }
  return undefined;
}

function analyse(db: Db, why: string, directory: ReadonlyArray<{ id: string; full: string[] }>, ownerId: string | undefined, selfId: string): Analysis {
  const named = [...new Set(why.match(TASK_REF) ?? [])]; // shared/ids.ts: the one rule for a task id in text
  const tasks: Analysis['tasks'] = [];
  const missing: string[] = [];
  for (const id of named) {
    if (id === selfId) { missing.push(id); continue; } // its own id is never a dependency (Felix 05.12.2026): for a check
    const row = db.get<{ status: string }>('SELECT status FROM tasks WHERE id = ?', [id]);
    if (row) tasks.push({ id, finished: row.status === 'done' || row.status === 'dropped' });
    else if (id.startsWith('task_')) missing.push(id); // a stamp-like text ("2.1.332") that no task has stays plain text
  }
  const rest = why.replace(TASK_REF, ' ');
  const full = [...rest.matchAll(FULL_DATE)].map(instantOf);
  const withoutFull = rest.replace(FULL_DATE, ' ');
  const partial = (withoutFull.match(ISO_DAY)?.length ?? 0) + (withoutFull.match(GERMAN_DAY)?.length ?? 0);

  const tokens = words(rest);
  const hits: Hit[] = [];
  for (let index = 0; index < tokens.length;) {
    const found = nameAt(tokens, index, directory);
    if (!found) { index++; continue; }
    if (!found.ids.every((id) => id === ownerId)) hits.push({ ids: found.ids }); // the owner and nobody else: no reference
    index += found.length;
  }

  let direct: string[] | undefined;
  const at = tokens.findIndex((word, index) => ((['wartet', 'warte', 'warten', 'wartete'].includes(word) && tokens[index + 1] === 'auf') || (['waits', 'wait', 'waiting'].includes(word) && ['on', 'for'].includes(tokens[index + 1] ?? ''))));
  if (at >= 0) direct = nameAt(tokens, at + 2, directory)?.ids;
  if (!direct) {
    const head = /^([^:–\n]{1,60})\s*[:–]/.exec(rest.trim())?.[1]?.trim(); // the head waitOf reads
    const headWords = head ? words(head) : [];
    const whole = headWords.length ? nameAt(headWords, 0, directory) : undefined;
    if (whole && whole.length === headWords.length) direct = whole.ids;
  }
  return { tasks, missing, hits, ...(direct ? { direct } : {}), full, partial };
}

// ---------------------------------------------------------------- deciding one row

/** A wait's follow-up date; a stored null counts as none. */
const untilOf = (wait: Row): number | undefined => (typeof wait.until === 'number' ? wait.until : undefined);

interface Decision {
  wait: Row;
  check?: WaitCheck;
  kind: { structured?: 'who' | 'task'; dated?: true; review?: true; expired?: true };
}

/** What becomes of one row (undefined: nothing – it stays as it is, byte for byte). */
function decide(input: { wait: Row; since: number; ownerId: string | undefined; horizon: number; now: number; zone: string; analysis: Analysis }): Decision | undefined {
  const { wait, since, ownerId, horizon, now, zone, analysis: a } = input;
  const later = wait.later === true;
  const until = untilOf(wait);
  const timer = until !== undefined || later || wait.followedUp === true; // never overwritten, never read from the text
  const dates = a.full.length + a.partial;
  const clean = a.missing.length === 0 && a.partial === 0 && a.full.length === 0;

  let next: Row = wait;
  const kind: Decision['kind'] = {};
  if (!later) {
    const open = a.tasks.filter((task) => !task.finished);
    if (a.tasks.length === 1 && open.length === 1 && a.hits.length === 0 && clean) {
      next = { ...wait, on: 'task', ids: [open[0]!.id] };
      kind.structured = 'task';
    } else if (a.tasks.length === 0 && a.direct?.length === 1 && a.direct[0] !== ownerId && a.direct[0] !== 'team'
      && a.hits.every((hit) => hit.ids.length === 1 && hit.ids[0] === a.direct![0]) && clean) {
      next = { ...wait, on: 'who', who: a.direct[0] };
      kind.structured = 'who';
    } else if (!timer && a.tasks.length === 0 && a.missing.length === 0 && a.hits.length === 0 && a.partial === 0 && a.full.length === 1 && a.full[0] !== undefined) {
      // A date that is due by now – right now included, and at a later run too (a row first found then) – counts as followed
      // up: the watcher (which follows up at until <= now) must not wake anyone for it (C2, Felix 05.12.2026); the marker below
      // tells the person instead. followedUp was not set (no timer), so nothing is overwritten.
      next = { ...wait, until: a.full[0], ...(a.full[0] <= now ? { followedUp: true } : {}) };
      kind.dated = true;
    }
  }
  const unclear = !kind.structured && !kind.dated;
  const effective = typeof next.until === 'number' ? next.until : undefined;
  const check: WaitCheck = { v: 1, since };
  // A wait with a deadline already (backfilled or real) has its date explained; one that names nothing clear is for the person to read.
  if (unclear && !later && (until === undefined || dates === 0)) { check.review = true; kind.review = true; }
  // Expired: a deadline the row had that passed before the first run (one passing later is a normal follow-up), or the date
  // the pass took from the text and marked followed up above.
  const passed = kind.dated ? next.followedUp === true : effective !== undefined && effective < horizon;
  if (passed && effective !== undefined) { check.expired = { until: effective, zone }; kind.expired = true; }
  if (!kind.structured && !kind.dated && !check.review && !check.expired) return undefined;
  return { wait: next, ...(check.review || check.expired ? { check } : {}), kind };
}

// ---------------------------------------------------------------- the pass

function directoryOf(s: Services): Array<{ id: string; full: string[] }> {
  const entries: Member[] = [];
  try { for (const agent of s.org?.list() ?? []) entries.push({ id: agent.id, name: agent.name }); } catch { /* no org */ }
  try { for (const person of s.db.all<{ id: string; name: string }>(`SELECT id, name FROM people WHERE status <> 'revoked' AND id <> ?`, [HUMAN_ID])) entries.push({ id: person.id, name: person.name }); } catch { /* no people table */ }
  try { const profile = s.settings?.get().profile.name?.trim(); if (profile) entries.push({ id: HUMAN_ID, name: profile }); } catch { /* no settings */ }
  return entries.map((entry) => ({ id: entry.id, full: words(entry.name) })).filter((entry) => entry.full.length > 0);
}

/** Rollback stores only the two fields the pass can undo, plus the wait it wrote. */
interface Kept { waitingOn: string; ledger: string; wrote: Row }

/** The structuring pass over this database's old waits (see the header). Idempotent: a second run writes nothing. */
export function structureOldWaits(s: Services): WaitBridgeReport {
  const report: WaitBridgeReport = { checked: 0, structured: [], dated: [], review: [], expired: [], changed: [] };
  const kv = new KvRepo(s.db);
  if (kv.has(NS, 'off')) return report; // rolled back by hand: it stays undone
  const rows = s.db.all<Row>(
    `SELECT * FROM tasks WHERE status = 'waiting' AND waiting_on IS NOT NULL AND json_valid(waiting_on) AND json_valid(ledger)
       AND json_extract(waiting_on, '$.on') = 'outside' AND json_extract(ledger, '$.waitCheck') IS NULL
       AND typeof(json_extract(waiting_on, '$.since')) = 'integer' AND json_extract(waiting_on, '$.since') > 0
       AND json_extract(waiting_on, '$.since') < ? ORDER BY created_at, id`, [RELEASE_0321_AT]);
  if (!rows.length) return report;
  const peers = peerHistory(s.db);
  if (peers) {
    report.peerHistory = peers;
    s.log?.info('old waits left: PC pairing history', { rows: rows.length, peers });
    return report;
  }
  const now = s.clock.now();
  const zone = dayZone(s);
  const directory = directoryOf(s);
  s.db.tx(() => {
    const first = kv.get<number>(NS, 'first-run');
    const horizon = first ?? now; // a deadline that passes later is a normal wait: only what had passed at the first run is marked
    if (first === undefined) kv.set(NS, 'first-run', horizon, now);
    for (const row of rows) {
      const wait = JSON.parse(String(row.waiting_on)) as Row;
      const since = wait.since as number; // selected above: positive integer timestamp before the cutoff
      report.checked++;
      const id = String(row.id);
      const ownerId = row.assignee_kind === 'agent' ? String(row.assignee_id ?? '') : row.assignee_kind === 'human' ? String(row.assignee_id ?? HUMAN_ID) : undefined;
      const analysis = analyse(s.db, String(wait.why ?? ''), directory, ownerId || undefined, id);
      const decision = decide({ wait, since, ownerId: ownerId || undefined, horizon, now, zone, analysis });
      if (!decision) continue;
      const ledger = JSON.parse(String(row.ledger ?? '{}')) as TaskLedger;
      const nextLedger: TaskLedger = decision.check ? { ...ledger, waitCheck: decision.check } : ledger;
      const rev = Number(row.rev);
      const written = s.db.run(
        'UPDATE tasks SET waiting_on = ?, ledger = ?, rev = ?, updated_at = ? WHERE id = ? AND rev = ?',
        [toJson(decision.wait), toJson(nextLedger), rev + 1, Math.max(now, Number(row.updated_at)), id, rev]).changes;
      if (!written) continue;
      kv.set(NS, `row:${id}`, { waitingOn: String(row.waiting_on), ledger: String(row.ledger), wrote: decision.wait } satisfies Kept, now);
      report.changed.push(id);
      if (decision.kind.structured) report.structured.push({ id, on: decision.kind.structured });
      if (decision.kind.dated) report.dated.push(id);
      if (decision.kind.review) report.review.push(id);
      if (decision.kind.expired) report.expired.push(id);
    }
  });
  if (report.changed.length) {
    s.log?.info('old waits structured', { checked: report.checked, structured: report.structured.length, dated: report.dated.length, review: report.review.length, expired: report.expired.length });
  }
  return report;
}

// ---------------------------------------------------------------- rollback

export interface WaitBridgeRollback {
  restored: string[];
  /** Rows whose wait was set anew since (or that are gone) – left as they are. */
  left: Array<{ id: string; reason: 'changed since' | 'gone' }>;
  /** Set when nothing was taken back because of other PCs in device history: how many. */
  peerHistory?: number;
}

const idsOf = (wait: Row) => JSON.stringify(Array.isArray(wait.ids) ? wait.ids : []);
/** Whether `wait` is still the wait the pass wrote (a machine's follow-up date or "sent" aside). */
const stillWritten = (wait: Row, wrote: Row) =>
  wait.on === wrote.on && wait.why === wrote.why && wait.since === wrote.since && wait.who === wrote.who && idsOf(wait) === idsOf(wrote);

/**
 * Takes the pass back on every row it wrote whose wait is still the one it wrote:
 * - restores only the wait and its check marker, never unrelated fields, even if the revision is unchanged;
 * - keeps later edits to the ledger and follow-up fields that the pass did not write in their current form;
 * - leaves a wait set anew (status, person, task, text) and reports it.
 * Only rev and updated_at move on (rev + 1, never back: a writer holding the pass's rev must not match a restored row).
 * Only before any PC link, like the pass: if pairing history exists, it leaves everything as is, including the saved fields.
 * After a successful rollback the pass stays off on this PC. Run at a start with AUTARK_WAIT_BRIDGE_ROLLBACK=1.
 */
export function rollbackWaitBridge(db: Db, now: number = Date.now()): WaitBridgeRollback {
  const kv = new KvRepo(db);
  const out: WaitBridgeRollback = { restored: [], left: [] };
  const peers = peerHistory(db);
  if (peers) return { ...out, peerHistory: peers };
  db.tx(() => {
    for (const { key, value } of kv.list<Kept>(NS, 'row:')) {
      const id = key.slice('row:'.length);
      const current = db.get<Row>('SELECT * FROM tasks WHERE id = ?', [id]);
      if (!current) { out.left.push({ id, reason: 'gone' }); kv.delete(NS, key); continue; }
      let wait: Row | undefined;
      try { wait = current.status === 'waiting' ? JSON.parse(String(current.waiting_on)) as Row : undefined; } catch { wait = undefined; }
      if (!wait || !stillWritten(wait, value.wrote)) { out.left.push({ id, reason: 'changed since' }); continue; }
      const before = JSON.parse(value.waitingOn) as Row;
      const back: Row = { ...before };
      for (const field of ['until', 'followedUp', 'later']) {
        if (wait[field] === value.wrote[field]) continue;
        if (wait[field] === undefined) delete back[field]; else back[field] = wait[field];
      }
      const currentLedger = String(current.ledger ?? '{}');
      const { waitCheck: marker, ...rest } = JSON.parse(currentLedger) as TaskLedger;
      const ledger = !marker ? currentLedger : isDeepStrictEqual(rest, JSON.parse(value.ledger)) ? value.ledger : toJson(rest);
      const rev = Number(current.rev);
      const wrote = db.run(
        'UPDATE tasks SET waiting_on = ?, ledger = ?, rev = ?, updated_at = ? WHERE id = ? AND rev = ?',
        [isDeepStrictEqual(back, before) ? value.waitingOn : toJson(back), ledger, rev + 1, Math.max(now, Number(current.updated_at) + 1), id, rev]).changes;
      if (!wrote) { out.left.push({ id, reason: 'changed since' }); continue; }
      kv.delete(NS, key);
      out.restored.push(id);
    }
    kv.set(NS, 'off', { at: now }, now);
  });
  return out;
}