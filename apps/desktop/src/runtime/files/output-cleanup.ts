// Removes the stored full texts of old tool answers (16.1.16, 24.12.2026); until now they stayed for ever.
// A full copy made for the journal can go. Giving out a path or a card keeps a copy (keepSharedOutput).
// Only a file marked from the moment a tool stored it can go (files/tool-outputs.ts), never an older file or one somebody stored
// on purpose. Of the marked ones go those written more than KEEP_MS ago. Stay:
// - any that something names: a message, a task, a note, a split, a setting, a running turn … (files/named.ts);
// - any file in the media library, even without a chat or description: an answer does not get such a row;
// - one whose journal row may still need it: the row has no shortened copy of its own, its turn is not over, it belongs to a part
//   of a group that is still open or was cut by a move (splits/handover.ts resumes those), it is among the newest turns the
//   agent's context is built from, or the agent kept or rewrote the call when it compacted: it was told that the original stays
//   (what it only hid may go). A row that is gone needs nothing, so its file goes with the next round;
// - one no row was ever seen of (a part of a mixed answer stands in its row's text only), for UNSEEN_MS.
// All of it is asked right before each file goes, in the same step in which the removal starts.
// With 0 days for the steps of old work (lifecycle.retention.traceDays) the person keeps everything: no full text goes either, from
// that moment on, also in the middle of a round. A setting that cannot be read counts as 0. The journal is read and its rows are
// marked all the same, so a later change back starts from complete knowledge.
// Nothing goes before the journal was read once to its end: only then it is known which rows name a file. Nor while a note may name
// one that is not recorded yet (knowledge/blob-record.ts): then the round ends, and the next one goes on. Other devices are not
// told (`forget`): what they hold is theirs to clean, and thousands of lines a day would say nothing they need.
// Owns: which outputs go and when. Never: starts by itself, or deletes a file another way than Blobs.remove.

import type { Clock, Logger } from '../contracts.ts';
import { json, type Db } from '../db/database.ts';
import { SPLIT_TERMINAL } from '../../shared/model/splits.ts';
import { OPEN_GROUPS } from '../splits/core.ts';
import { MOVED_TEXT } from '../splits/handover.ts';
import { RUN_OF_AGENT } from '../store/runs.ts';
import { NamedFiles, stepSize } from './named.ts';
import type { OutputRemoval } from './output-retirement.ts';
import { KEEP_MS, outputsKnown, readJournal } from './tool-outputs.ts';

const DAY = 24 * 60 * 60 * 1000;
/** How long one stays that no journal row was seen of. */
export const UNSEEN_MS = 30 * DAY;
/** One that had to stay, or could not be removed, is looked at again after this time. */
export const AGAIN_MS = DAY;
/** The newest turns of an agent whose outputs its context may open (context/items.ts CONTEXT_RUNS). */
export const NEWEST_RUNS = 60;
/** The most files one round takes on. */
const MOST = 5000;
/** So many removals run side by side: most of one is waiting for the disk. */
const AT_ONCE = 8;
/** After about this long everything else gets its turn. */
const STEP_MS = 25;
/** The most folds read at once, and the most calls looked up while a file waits for its answer. */
const FOLDS = 200;
const LOOKS = 200;

export interface OutputCleanupDeps {
  db: Db;
  clock: Pick<Clock, 'now'>;
  log?: Logger;
  files: { remove(id: string, output: OutputRemoval): Promise<boolean> };
  /** <data>/settings.json: a setting may name a file. */
  settingsFile: string;
  /** The file goes on this device only: no other one hears of it (devices/sync/feed.ts forget). */
  forget: (fileId: string) => void;
  /** Whether every stored file that a note names is recorded, asked in the step in which one goes. While it is not, none goes. */
  notesKnown: () => boolean;
  /** The person keeps everything, or what they chose cannot be read now. Asked in the step in which a file goes; an error is a yes. */
  keepsAll: () => boolean;
}

interface Item { run_id: string; call: unknown; own: number | null; agent_id: string | null; status: string | null; split_id: string | null }
/** What one agent kept: `calls` as run and call id, `open` the item ids not looked up yet, `after` the last fold read until all are (`read`). */
interface Kept { after: string; size: number; read: boolean; open: string[]; calls: Set<string> }

const pause = () => new Promise<void>((resolve) => { setImmediate(resolve); });

/** The step for the quiet clean-up: `run` starts nothing new after `until` or when `going` says no, and says how many files went. */
export function outputCleanup(deps: OutputCleanupDeps): { name: string; run(until: number, going?: () => boolean): Promise<number> } {
  const cleanup = new OutputCleanup(deps);
  return { name: 'tool outputs', run: (until, going) => cleanup.run(until, going) };
}

class OutputCleanup {
  private readonly d: OutputCleanupDeps;
  /**
   * Stays open between two rounds only until its reading is finished and was of use for at least one file: so a slow PC goes on where
   * it stopped and always gets further. Else it is closed with the round, because each write of the app pays for it.
   */
  private named: NamedFiles | undefined;
  /** What each agent kept when it compacted. Large texts, so they are read once; `named` hears of each fold written from then on. */
  private readonly folds = new Map<string, Kept>();
  /** The agent whose folds are not all known yet, if only that kept the last file asked about. */
  private unread: string | undefined;

  constructor(deps: OutputCleanupDeps) { this.d = deps; }

  async run(until: number, going?: () => boolean): Promise<number> {
    const { db, clock, log } = this.d;
    const late = () => going?.() === false || clock.now() >= until;
    if (going?.() === false || !(await readJournal(db, clock, until, pause, going)) || late()) return 0;
    const stopped = () => late() || this.keepsAll();
    const stay: string[] = [];
    const pending = new Set<Promise<void>>();
    let gone = 0, bytes = 0, failed = 0, over = true;
    const remove = async (id: string, size: number): Promise<void> => {
      let claimed = false, unknown = false;
      const removed = await this.d.files.remove(id, {
        unused: () => {
          unknown = this.keepsAll() || !this.d.notesKnown();
          if (unknown) return false;
          this.named!.look(); // the store waited for the disk; a setting can have changed too
          claimed = this.needed(id);
          return !claimed;
        },
        forget: () => this.d.forget(id),
      }).catch(() => false);
      if (removed) { gone++; bytes += size; }
      else if (!unknown) { if (!claimed) failed++; stay.push(id); } // else the next round asks again
    };
    try {
      const due = await this.due(stopped);
      if (!due.length || stopped() || !this.d.notesKnown()) return 0;
      const named = this.named ??= new NamedFiles(db, this.d.settingsFile, (table, values) => { if (table === 'kv' && values[0] === 'fold') this.written(String(values[1]), values[2]); });
      over = await named.read(clock, until, pause, () => going?.() !== false && !this.keepsAll());
      if (!over || stopped()) { over = false; return 0; }
      // A completed turn could have appended a result after the first reading, before the run_items
      // triggers stood. Catch up once more; from now on the triggers see even a single new use.
      if (!outputsKnown(db) && !(await readJournal(db, clock, until, pause, going))) { over = false; return 0; }
      let since = 0;
      /** After every wait: what changed meanwhile without a trigger is looked at anew. */
      const goOn = (): void => { named.look(); since = performance.now(); };
      goOn();
      for (const [at, id] of due.entries()) {
        if (stopped() || !this.d.notesKnown()) { over = at > 0; break; }
        let needed = this.needed(id), known = true;
        while (needed && this.unread && (known = await this.readKept(this.unread, stopped))) { goOn(); needed = this.needed(id); }
        if (!known) { over = at > 0; break; }
        if (needed) stay.push(id);
        else {
          const size = db.get<{ size: number }>('SELECT size FROM files WHERE id = ?', [id])?.size ?? 0;
          const removal = remove(id, size).finally(() => { pending.delete(removal); });
          pending.add(removal);
          if (pending.size >= AT_ONCE) { await Promise.race(pending); if (stopped()) break; goOn(); }
        }
        if (performance.now() - since > STEP_MS) { this.later(stay); await pause(); if (stopped()) break; goOn(); }
      }
      await Promise.all(pending);
      return gone;
    } finally {
      await Promise.allSettled(pending);
      if (gone) log?.info('old tool outputs removed', { files: gone, mb: Math.round(bytes / 1e6) });
      if (failed) log?.warn('old tool outputs not removed', { files: failed });
      try { this.later(stay); } finally { if (over || this.keepsAll()) await this.close(); }
    }
  }

  private keepsAll(): boolean {
    try { return this.d.keepsAll(); } catch { return true; }
  }

  private async close(): Promise<void> {
    const named = this.named;
    this.named = undefined;
    this.folds.clear();
    try { await named?.close(pause); } catch { /* the database is closed: its triggers went with it */ }
  }

  private later(ids: string[]): void {
    const { db, clock } = this.d;
    if (ids.length) db.tx(() => { for (const id of ids.splice(0)) db.run('UPDATE tool_outputs SET again = ? WHERE file_id = ?', [clock.now() + AGAIN_MS, id]); });
  }

  /**
   * The outputs old enough to be asked about, the oldest first: their journal rows lie side by side in the database, so asking
   * reads few places of it. An `again` further ahead than it can be was written by a clock since set back.
   */
  private async due(stopped: () => boolean): Promise<string[]> {
    const { db, clock } = this.d;
    const now = clock.now();
    const ids = new Set<string>();
    for (let after = { at: 1, id: '' }; ids.size < MOST;) {
      const rows = db.all<{ id: string; at: number; again: number }>(
        `SELECT file_id AS id, at, again FROM tool_outputs INDEXED BY tool_outputs_at
         WHERE (at, file_id) > (?, ?) AND at <= ? ORDER BY at, file_id LIMIT 1000`, [after.at, after.id, now - KEEP_MS]);
      for (const row of rows) {
        if (row.again <= now || row.again > now + AGAIN_MS) ids.add(row.id);
        if (ids.size === MOST) break;
      }
      if (rows.length < 1000) break;
      after = rows.at(-1)!;
      await pause();
      if (stopped()) return [];
    }
    return [...ids];
  }

  /** Whether anything still needs the file. Asked anew: since the list was made somebody may have stored, sent or named it. */
  private needed(id: string): boolean {
    this.unread = undefined;
    const { db, clock } = this.d;
    const now = clock.now();
    const pairs = db.all<{ item_id: string; at: number }>('SELECT item_id, at FROM tool_outputs WHERE file_id = ?', [id]);
    if (!pairs.length || pairs.some((pair) => pair.at === 0 || pair.at > now - KEEP_MS)) return true;
    const rows = pairs.filter((pair) => pair.item_id !== '');
    if (!rows.length && pairs.some((pair) => pair.at > now - UNSEEN_MS)) return true;
    if (this.named!.has(id)) return true;
    if (db.get('SELECT 1 FROM media WHERE file_id = ?', [id])) return true;
    return rows.some((pair) => this.rowNeeds(pair.item_id));
  }

  private rowNeeds(itemId: string): boolean {
    const { db } = this.d;
    const item = db.get<Item>(
      `SELECT i.run_id, json_extract(i.data, '$.callId') AS call, r.agent_id, r.status, r.split_id,
         (json_type(i.data, '$.output') IN ('object', 'array') OR length(json_extract(i.data, '$.output')) > 0 OR length(json_extract(i.data, '$.preview')) > 0) AS own
       FROM run_items i LEFT JOIN runs r ON r.id = i.run_id WHERE i.id = ?`, [itemId]);
    if (!item) return false;
    if (!item.own || item.status === 'queued' || item.status === 'running') return true;
    if (!item.agent_id) return false;
    if (item.split_id) {
      if (this.goesOn(item.split_id)) return true;
    } else if (db.get(
      `SELECT 1 FROM (SELECT id FROM runs WHERE ${RUN_OF_AGENT} AND split_id IS NULL ORDER BY started_at DESC, rowid DESC LIMIT ${NEWEST_RUNS}) WHERE id = ?`, [item.agent_id, item.run_id])) return true;
    const kept = this.folds.get(item.agent_id);
    if (kept?.read) this.lookUp(kept);
    if (!kept?.read || kept.open.length) { this.unread = item.agent_id; return true; } // not known yet: it stays until it is
    return kept.calls.has(`${item.run_id}|${String(item.call)}`);
  }

  /** A part that is not over, or whose group may still go on; one without its group counts as such. */
  private goesOn(splitId: string): boolean {
    const part = this.d.db.get<{ status: string; whole: string; moved: number }>(
      `SELECT s.status, g.status AS whole, EXISTS (SELECT 1 FROM splits o WHERE o.group_id = g.id AND o.status = 'stopped' AND o.error = ?) AS moved
         FROM splits s JOIN split_groups g ON g.id = s.group_id WHERE s.id = ?`, [MOVED_TEXT, splitId]);
    return !part || Boolean(part.moved) || (OPEN_GROUPS as readonly string[]).includes(part.whole) || !(SPLIT_TERMINAL as readonly string[]).includes(part.status);
  }

  /**
   * Reads on in the calls the agent kept or rewrote when it compacted: context.restore promises it their originals. False when it had
   * to stop before the end; the next call goes on from there.
   */
  private async readKept(agentId: string, stopped: () => boolean): Promise<boolean> {
    const { db } = this.d;
    let kept = this.folds.get(agentId);
    if (!kept) this.folds.set(agentId, kept = { after: `${agentId}|`, size: 10, read: false, open: [], calls: new Set() });
    for (;;) {
      const started = performance.now();
      if (!kept.read) {
        const folds = db.all<{ key: string; value: string }>(
          "SELECT key, value FROM kv WHERE ns = 'fold' AND key > ? AND key < ? ORDER BY key LIMIT ?", [kept.after, `${agentId}}`, kept.size]); // '}' follows '|'
        for (const fold of folds) this.open(kept, fold.value);
        kept.read = folds.length < kept.size;
        kept.after = folds.at(-1)?.key ?? kept.after;
        kept.size = stepSize(kept.size, performance.now() - started, FOLDS);
      }
      while (kept.open.length && performance.now() - started < STEP_MS) this.lookUp(kept);
      if (kept.read && !kept.open.length) return true;
      await pause();
      if (stopped()) return false;
    }
  }

  /** A fold written since: also one of a page that was read before. What it no longer names stays known for this round. */
  private written(key: string, value: unknown): void {
    const kept = this.folds.get(key.slice(0, key.indexOf('|')));
    if (kept) this.open(kept, String(value)); // else nothing is read yet, and then this one is read too
  }

  /** Fold.keep and Fold.rewritten (agents/compact.ts) name the call rows, in earlier versions the results. */
  private open(kept: Kept, value: string): void {
    const { keep, rewritten } = json<{ keep?: unknown[]; rewritten?: Record<string, unknown> }>(value, {});
    for (const id of [...keep ?? [], ...Object.keys(rewritten ?? {})]) if (typeof id === 'string') kept.open.push(id);
  }

  /** Looks up the next few: a call and its result both hold the call's id. */
  private lookUp(kept: Kept): void {
    for (const id of kept.open.splice(0, LOOKS)) {
      const row = this.d.db.get<{ run_id: string; call: unknown }>("SELECT run_id, json_extract(data, '$.callId') AS call FROM run_items WHERE id = ?", [id]);
      if (row) kept.calls.add(`${row.run_id}|${String(row.call)}`);
    }
  }
}
