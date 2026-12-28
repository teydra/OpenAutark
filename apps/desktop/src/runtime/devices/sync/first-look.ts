// A file line is not evidence that the first look finished: a watcher may have seen a save while the scan was
// still in the first folder. After a restart the files not seen yet must still start at zero, not outrank a real
// change elsewhere. Conversely a new file under a finished top is a change, even if a different top failed.
// Owns: progress of the first data file scan on this PC. Never: file contents, versions or peer positions.

import type { KvRepo } from '../../store/kv.ts';
import { entryKey } from '../../root/layout.ts';
import { unref } from '../basics.ts';
import { MAX_WAIT_MS } from '../../root/watcher.ts';
import path from 'node:path';
import { statIfHere, type Guard, type Seen } from '../files/index.ts';
import type { Changed } from './kinds/kind.ts';
import { FileClock } from './looks.ts';

type Stamp = { rel: string; at: number; changed: Changed; renamed?: boolean; gone?: boolean; resumed?: FileClock };
export type Notice = Stamp & { folder?: Stamp; retry?: true };

/** A full scan can reach this path before the watcher's own pass. Keep the time and
 * clock of its last named notification. Moving a whole folder can name only the
 * folder, leaving even the change times of the files inside untouched. */
export class FileNotices extends Map<string, Notice> {
  forPath(key: string): Stamp | undefined {
    if (!this.size) return;
    const exact = this.get(key);
    if (exact) return exact;
    for (let end = key.lastIndexOf('/'); end > 0; end = key.lastIndexOf('/', end - 1)) {
      const folder = this.get(key.slice(0, end))?.folder;
      if (folder) return folder;
    }
  }
}

/** A first hash must belong to the same save as its times. An editor can replace
 * the file after the first stat and before the stream opens, even for the same size. */
export async function stillHere(root: string, rel: string, entry: Seen): Promise<boolean> {
  const info = await statIfHere(path.join(root, ...rel.split('/')));
  return !!info?.isFile() && info.size === entry.size && info.mtimeMs === entry.mtime && info.ctimeMs === entry.ctime;
}

export type Local = Seen & { heard?: number; moved?: number; uncertain?: boolean };
export function savedAt(now: number, entry?: Local): number | undefined {
  if (!entry?.sha) return entry?.heard; // a removal only has a time if observed live
  // A copy or rename can keep an old mtime. A late notification is not itself a
  // later save. Neither a future date nor a queue can postpone a known change.
  const disk = Math.max(entry.mtime, entry.ctime ?? 0, entry.moved ?? 0);
  // A second edit can reach the disk before its own notification reaches us.
  if (entry.ctime && entry.ctime <= now && entry.ctime > (entry.heard ?? now)) return Math.floor(entry.ctime);
  return Math.floor(Math.min(now, entry.heard ?? now, disk));
}

const NS = 'sync.looked';
const NAMED = 'named/';
type DateOfSave = { at: number; renamed?: boolean; gone?: boolean; next: number; book?: string };
type Confirmation = { sha: string; next: number };
type Saved = DateOfSave & { rel: string; folder?: DateOfSave; confirm?: Confirmation };
type Pending = Confirmation & Seen & { rel: string };

export class FirstLook {
  private readonly kv: KvRepo;
  private readonly tops = new Set<string>();
  private complete = false;
  private since = Infinity;
  private clock?: () => FileClock;
  private book?: { clock: FileClock; key: string; last: number; first: number };
  private until = 0;
  private pending = new Map<string, Saved>();
  private notices?: FileNotices;
  private recent = new Map<string, Pending>();
  private previous = new Map<string, Pending>();
  private expiry?: ReturnType<typeof setTimeout>;
  /** From here on a watcher may discover something that won't be in the list already being noted. */
  listing = false;
  /** A never-hashed path could have been edited while the first scan was stopped. */
  interrupted = false;

  constructor(kv: KvRepo) { this.kv = kv; }

  /** Decide once before the watcher starts. Without a mark (upgrade), a baseline or a peer's line suggests
   * a past scan. A positive local line alone may just be an early watcher. Never infer again on restart. */
  begin(previous: () => boolean, at: number, clock: () => FileClock, hadLines: boolean): void {
    this.since = at;
    this.clock = clock;
    const marked = this.kv.has(NS, 'file');
    if (!marked) {
      this.kv.delete(NS, 'tops');
      this.kv.set(NS, 'file', previous(), at);
    }
    this.complete = this.kv.get<boolean>(NS, 'file') === true;
    this.interrupted = !this.complete && (marked || hadLines);
    if (!this.complete) for (const top of this.kv.get<string[]>(NS, 'tops') ?? []) this.tops.add(top);
  }

  /** Keep one bounded history per scan, not per named path. An exchange may
   * come between a save and the notice; only the hash pass knows the disk time. */
  private history(clock: FileClock, at: number): string | undefined {
    const pages = clock.advances;
    const last = pages.at(-1)?.next;
    if (!last) return;
    // Once the live window moves on, older names must still find their original pages.
    const first = pages[0]!.at;
    if (this.book?.clock !== clock || this.book.first !== first) {
      const id = (this.kv.get<number>(NS, 'clock/id') ?? 0) + 1;
      this.kv.set(NS, 'clock/id', id, at);
      this.book = { clock, key: 'clock/' + id, last: 0, first };
    }
    if (this.book.last !== last) {
      this.kv.set(NS, this.book.key, pages, at); // KvRepo serializes now, not a reference to the live array
      this.book.last = last;
    }
    return this.book.key;
  }

  /** A named save can precede both the first hash and a shutdown. After listing,
   * the watcher's debounce can still hold a notice from this scan. Only confirm
   * a candidate if the same file is still there, not just its manifest. */
  remember(key: string, { rel, at, renamed, folder }: Notice, guard: () => Guard): Pending | undefined {
    const candidate = this.named('data:' + rel);
    if (!this.clock || (this.complete && at > this.until && !candidate && !this.pending.has(key))) return;
    const info = guard().atNotice(rel);
    const gone = info === 'gone';
    const seen = candidate && info && info !== 'gone' && info.size === candidate.size &&
      info.mtime === candidate.mtime && info.ctime === candidate.ctime ? candidate : undefined;
    const clock = this.clock();
    const date = { at, renamed, gone, next: clock.next, book: this.history(clock, at) };
    const previous = this.pending.get(key);
    const confirm = seen ? { sha: seen.sha, next: seen.next } : gone ? undefined : previous?.confirm;
    const saved = { ...date, rel, confirm, folder: renamed === false ? folder && previous?.folder : date };
    this.kv.set(NS, NAMED + key, saved, at);
    this.pending.set(key, saved);
    return seen;
  }

  resume(notices: FileNotices, changed: Changed): void {
    this.notices = notices;
    const clocks = new Map<string, FileClock>();
    const restore = ({ next, book }: DateOfSave) => {
      if (!book) return new FileClock(next);
      let clock = clocks.get(book);
      if (!clock) {
        clock = new FileClock(next);
        for (const page of this.kv.get<FileClock['advances']>(NS, book) ?? []) clock.saw(page.at, page.next);
        clocks.set(book, clock);
      }
      return clock;
    };
    for (const { value } of this.kv.list<Saved>(NS, NAMED)) {
      const { rel, folder } = value;
      const key = entryKey(rel);
      this.pending.set(key, value);
      const stamp = (date: DateOfSave) => ({ rel, at: date.at, renamed: date.renamed, gone: date.gone, changed, resumed: restore(date) });
      notices.set(key, { ...stamp(value), folder: folder && stamp(folder) });
    }
  }

  /** A resumed notice can date only the state we saw then. A folder still
   * present at rename is no evidence for a child's later offline removal. */
  matching(notice: Stamp | undefined, gone: boolean): Stamp | undefined {
    return notice?.resumed && !!notice.gone !== gone ? undefined : notice;
  }

  /** A pending notice dates the earlier save, not a second edit made while
   * closed or during the next scan. Compare at the notice's millisecond precision. */
  priorClock(notice: Stamp | undefined, entry: Local, now: number): number | undefined {
    if (!notice?.resumed) return;
    const at = savedAt(now, entry);
    if (at !== undefined && at > notice.at) return;
    return notice.resumed.forSave(at);
  }

  /** A watcher pass may only see a directory, or no file at all. Consume
   * just the notices this pass covered. A failed first write needs its notice
   * for the next full scan in this same process, too. */
  endPass(notices: FileNotices, pass: Map<string, Notice | undefined>, failed: boolean): void {
    for (const [rel, notice] of pass) {
      const key = entryKey(rel);
      if (!notice || notices.get(key) !== notice) continue;
      if (failed && this.pending.has(key)) notice.retry = true;
      else {
        this.forget(key);
        notices.delete(key);
      }
    }
  }

  /** In the transaction that records the corresponding change. */
  forget(key: string): void {
    if (!this.pending.has(key)) return;
    this.kv.delete(NS, NAMED + key);
    this.pending.delete(key);
    if (!this.pending.size && this.complete) this.clearClocks();
  }

  private clearClocks(): void {
    this.kv.deletePrefix(NS, 'clock/');
    this.book = undefined;
  }

  /** A directory can move without changing any timestamp on the files below. */
  moved(notice: Stamp | undefined, key: string): boolean {
    return !!notice?.renamed && entryKey(notice.rel) !== key && this.pending.has(entryKey(notice.rel));
  }

  /** Even after an interrupted confirmation, only promote the hash the notice named. */
  confirmation(key: string, sha: string): number | undefined {
    const saved = this.pending.get(key)?.confirm;
    return saved?.sha === sha ? saved.next : undefined;
  }

  /** A pending save or removal can have the same manifest as an incoming file. */
  checking(id: string): boolean {
    if (!this.pending.size) return false;
    const key = entryKey(id.slice('data:'.length));
    return this.pending.has(key) || this.moved(this.notices?.forPath(key), key);
  }

  /** The watcher's debounce can outlast the first hash or even the listing. Only a hash
   * first seen here with a disk change during this watch can still be confirmed as a save. */
  candidate(id: string, rel: string, entry: Seen, at: number): void {
    const disk = Math.floor(Math.max(entry.mtime, entry.ctime ?? 0));
    if (disk < this.since || disk > at || !this.clock) return;
    const next = this.clock().forSave(disk);
    this.recent.set(entryKey(id), { ...entry, rel, next });
    if (!this.expiry) this.age();
  }

  /** One timer, even on a large import. Each hash waits one to two watcher deadlines. */
  private age(): void {
    this.expiry = unref(setTimeout(() => {
      this.expiry = undefined;
      this.previous = this.recent;
      this.recent = new Map();
      if (this.previous.size) this.age();
    }, MAX_WAIT_MS));
  }

  named(id: string): Pending | undefined {
    const key = entryKey(id);
    const seen = this.recent.get(key) ?? this.previous.get(key);
    this.recent.delete(key);
    this.previous.delete(key);
    return seen;
  }

  /** Don't let a deferred version (even the same bytes) win before the watcher can confirm this save. */
  beforePull(id: string, sha: unknown): void {
    if (!sha || !(this.recent.size || this.previous.size)) return;
    const key = entryKey(id);
    if ((this.recent.get(key) ?? this.previous.get(key))?.sha === sha) throw new Error('waiting for the first file notice');
  }

  covered(rel: string): boolean {
    if (this.complete) return true;
    for (const top of this.tops) if (rel === top || rel.startsWith(`${top}/`)) return true;
    return false;
  }

  finished(top: string, at: number): void {
    if (this.complete || this.tops.has(top)) return;
    this.kv.set(NS, 'tops', [...this.tops, top], at);
    this.tops.add(top);
  }

  /** Only after both a complete walk and the last successful line. An empty first look counts too. */
  noted(at: number): void {
    if (this.complete && !this.pending.size) return;
    // A fresh notice may concern a folder we have already passed. Only its
    // own queued pass, not this listing, can retire that notice.
    for (const key of this.pending.keys()) {
      const notice = this.notices?.get(key);
      if (notice && !notice.resumed && !notice.retry) continue;
      this.notices?.delete(key);
      this.forget(key);
    }
    if (!this.complete) {
      if (!this.pending.size) this.clearClocks();
      this.kv.set(NS, 'file', true, at);
      this.complete = true;
      this.until = at + MAX_WAIT_MS;
    }
  }
}
