// What a task watches (its `when`: a page, a folder, mail, a phone's notifications, a URL) is one wait of the engine. The task
// keeps the setting (ledger.watch – the prompt, the task's page and its owner's change read it there); the wait's row keeps what
// was last seen of it, so both follow one truth and nobody has to take two things off. Its id is the task and the moment the
// watch was set: set anew, it is another wait with a first look of its own.
// A row is made on the PC its owner works on (devices/sync/home.ts) and goes when the task ends or the watch is taken off. What a
// watch had seen before the engine kept it (kv 'watch', until 2.1.140) moves into its row, so a change meanwhile is still told.
// Owns: which tasks watch something, and their rows. Never: looks at a source (eye.ts) or tells anyone (service.ts).

import type { RuntimeServices } from '../../contracts.ts';
import type { TaskWatch, WatchSource } from '../../../shared/model/tasks.ts';
import { firesHere } from '../../devices/sync/home.ts';
import { KvRepo } from '../../store/kv.ts';
import { dropWait, keepWait, waits, type Wait } from '../record.ts';

export type Kind = 'page' | 'folder' | 'mail' | 'notification' | 'hook';
export type Watched<K extends Kind> = Extract<WatchSource, Record<K, unknown>>;
/** The wait of a task that watches something of one kind. */
export type WaitOn<K extends Kind> = Wait & { taskId: string; on: Watched<K> };

export const isOn = <K extends Kind>(wait: Wait, kind: K): wait is WaitOn<K> => wait.on !== undefined && kind in wait.on;

export const PAGE_EVERY_MS = 15 * 60_000;
const MINUTE_MS = 60_000;
/** How often Autark looks by itself; mail and a URL's call come by themselves. */
const everyOf = (on: WatchSource): number | undefined => ('page' in on ? PAGE_EVERY_MS : 'folder' in on || 'notification' in on ? MINUTE_MS : undefined);

interface Running { id: string; owner: string; watch: TaskWatch }

/** The unfinished agent tasks that watch something, or the one named. */
function running(s: Pick<RuntimeServices, 'db'>, id?: string): Running[] {
  const rows = s.db.all<{ id: string; owner: string; watch: string }>(`SELECT id, assignee_id AS owner, json_extract(ledger, '$.watch') AS watch FROM tasks
    WHERE status IN ('open', 'waiting') AND assignee_kind = 'agent' AND assignee_id IS NOT NULL AND json_valid(ledger)
      AND json_extract(ledger, '$.watch') IS NOT NULL${id === undefined ? '' : ' AND id = ?'}`, id === undefined ? [] : [id]);
  return rows.flatMap((row) => {
    try { const watch = JSON.parse(row.watch) as TaskWatch; return watch.on ? [{ ...row, watch }] : []; } catch { return []; }
  });
}

/** Brings the rows in line with the tasks, all or the one named. Returns the waits whose look at work is no longer theirs. */
export function followTasks(s: RuntimeServices, id?: string): string[] {
  const over: string[] = [];
  s.db.tx(() => {
    const now = s.clock.now();
    const kept = new Map(waits(s.db).flatMap((wait) => (wait.on && (id === undefined || wait.taskId === id) ? [[wait.id, wait] as const] : [])));
    const found = running(s, id);
    for (const { id: taskId, owner, watch } of found) {
      const key = `${taskId}:${watch.since}`;
      const row = kept.get(key);
      kept.delete(key);
      if (row?.agentId === owner) continue;
      if (row) { // handed on: the new owner goes on from what was seen, and has heard of no failure yet
        const { fails: _fails, toldAt: _toldAt, ...rest } = row;
        keepWait(s.db, { ...rest, agentId: owner }, now);
        over.push(key);
      } else if (here(s, owner)) {
        const value = seenBefore(new KvRepo(s.db), key, watch.on);
        keepWait(s.db, { id: key, agentId: owner, taskId, mode: 'general', note: '', on: watch.on, everyMs: everyOf(watch.on), again: true, made: now, ...(value === undefined ? {} : { value }) }, now);
      }
    }
    for (const key of kept.keys()) { dropWait(s.db, key); over.push(key); }
    if (id === undefined) forgetBefore(new KvRepo(s.db), new Set(found.map((one) => `${one.id}:${one.watch.since}`)));
  });
  return over;
}

const here = (s: RuntimeServices, agentId: string): boolean => { try { return firesHere(s, agentId); } catch { return false; } };

// ---- what a watch had seen before the engine kept it ------------------------------------------------------------------

const BEFORE_NS = 'watch';

/** Taken out of its old place: `page:<key>`, `folder:<key>`, and for notifications one per phone, `notice:<key>:<phone>`. */
function seenBefore(kv: KvRepo, key: string, on: WatchSource): string | undefined {
  if ('notification' in on) {
    const from = `notice:${key}:`;
    const phones = kv.list<{ since: number }>(BEFORE_NS, from).map((row) => [row.key.slice(from.length), row.value.since] as const);
    for (const [phone] of phones) kv.delete(BEFORE_NS, `${from}${phone}`);
    return phones.length ? JSON.stringify(Object.fromEntries(phones)) : undefined;
  }
  const old = 'page' in on ? `page:${key}` : 'folder' in on ? `folder:${key}` : undefined;
  const value = old && kv.get<unknown>(BEFORE_NS, old);
  if (!old || value === undefined) return undefined;
  kv.delete(BEFORE_NS, old);
  return JSON.stringify(value);
}

/** What is left there of watches that are over; one that runs on another PC now keeps its own. */
function forgetBefore(kv: KvRepo, runs: ReadonlySet<string>): void {
  for (const { key } of kv.list(BEFORE_NS)) {
    const [, taskId, since] = key.split(':');
    if (!runs.has(`${taskId}:${since}`)) kv.delete(BEFORE_NS, key);
  }
}
