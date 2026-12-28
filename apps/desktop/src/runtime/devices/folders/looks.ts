// What to read on the next look (engine.ts). The watch is a hint: the regular whole look still catches anything missed.
// A changed path waits for two matching looks. While it waits the records don't know its new stamp yet, so the list of
// pending paths, together with the member's rows, names every file in the last list.
// Owns: watch hints, settling and merging lists. Never: reads or writes a file's contents, or decides a version.

import { MAX_FILES } from '../files/index.ts';
import { step } from './core.ts';
import { hidden, under, type Listing, type Source, type Touched } from './source.ts';
import type { MemberStore } from './store.ts';

const now = () => performance.now();
const BATCH = 1000;
const LIMIT = 5000;
type Mine = ReturnType<MemberStore['mine']>;
interface Change { stamp: string; due: number; wait: number }

export class Looks {
  private readonly touched = new Map<string, boolean>();
  private readonly asked = new Map<string, Change>();
  pending = new Map<string, Change>();
  at = Infinity;
  rested = 0;
  private readonly settle: number;
  private listedMs = 0;
  private usual = 0;
  private last = 0;
  private missed = false;
  private extra = 0;

  constructor(settle: number) { this.settle = settle; }

  get regular(): number { return 60 * Math.max(this.usual, this.missed ? 0 : this.extra); }

  /** One slow list may just be a phone changing networks. Keep the short rest for changes separate. */
  listed(ms: number): number {
    this.listedMs = ms;
    this.usual = Math.min(ms, 2 * this.usual + 100);
    return now() + 5 * this.usual;
  }

  /** With a working watch, two expensive whole looks justify pacing the regular check straight away.
   *  Count the records too, not hashing or repairs. Cap the new delay at half an hour; a slow listing itself can already give more. */
  compared(ms: number, watching: boolean): void {
    const cost = watching ? this.listedMs + ms : 0;
    this.extra = Math.min(this.last, cost, 30_000);
    this.last = cost;
  }

  reset(): void {
    this.extra = this.last = 0;
    this.missed = false;
    this.touched.clear();
    this.asked.clear();
    this.pending.clear();
    this.at = Infinity;
  }

  /** Overflow: a rename or an unknown path needs a whole look. Read echoes wait for the regular look. */
  touch(rel?: string, named = false): boolean {
    if (!rel) return false;
    if (this.touched.size >= LIMIT && !this.touched.has(rel)) {
      this.missed = true; // even a read echo could have been an edit: no extra rest before the next whole look
      return !named;
    }
    this.touched.set(rel, named || !!this.touched.get(rel));
    this.at = Math.min(this.at, now() + 500);
    return true;
  }

  /** Take the hints before asking: a change while the source answers belongs to the next look. */
  take(before?: Listing): Touched | undefined {
    this.at = Infinity;
    this.asked.clear();
    if (!before) { this.missed = false; this.touched.clear(); return undefined; }
    const paths = new Map<string, boolean>();
    const time = now();
    for (const [rel, one] of this.pending) {
      if (one.due > time) continue;
      paths.set(rel, one.stamp === 'gone');
      this.asked.set(rel, one);
      if (paths.size >= BATCH) break;
    }
    for (const [rel, named] of this.touched) {
      if (paths.size >= BATCH && !paths.has(rel)) break;
      paths.set(rel, named || !!paths.get(rel));
      this.touched.delete(rel);
    }
    return { paths, before };
  }

  schedule(): void {
    // No answer for a due path (for instance under an unread folder): don't loop.
    for (const [rel, one] of this.asked) if (one === this.pending.get(rel)) one.due = now() + 30_000;
    this.asked.clear();
    if (this.touched.size && this.at === Infinity) this.at = now();
    for (const one of this.pending.values()) this.at = Math.min(this.at, one.due);
  }

  /** A local change may unblock another member's version, or supply its content. */
  released(old: ReadonlyMap<string, Change>, store: MemberStore, wants: ReadonlySet<string>): boolean {
    if (!old.size) return false;
    const paths = [...old.keys()].filter((rel) => !this.pending.has(rel));
    if (!paths.length) return false;
    if (paths.length > BATCH) return true; // a whole tree changed: walk it in stretches
    for (const rows of store.batch(paths)) {
      const next = step(rows, store.me);
      const sha = rows.get(store.me)?.sha;
      if (next.do === 'take' || next.do === 'remove' || (sha && wants.has(sha))) return true;
    }
    return false;
  }

  /** A locked file gets another try, but not every couple of seconds for hours. */
  later(rel: string): void {
    const one = this.pending.get(rel)!;
    one.wait = Math.min(30_000, Math.max(this.settle, 2 * one.wait));
    one.due = now() + one.wait;
  }

  /** Fold a partial answer into the last list. What stopped waiting may now be placed, as may a path no longer hidden. */
  compare(before: Listing | undefined, list: Listing, mine: Mine, notes: ReadonlyMap<string, unknown>) {
    // A folder we could not open may have become readable without any hint. Only a whole look can clear that.
    if (list.unread.some((rel) => !list.problems.has(rel))) this.missed = true;
    const old = new Map<string, Change>();
    let changed = false;
    if (list.at) {
      const covered = new Set(list.at);
      const all = before!;
      const forget = (rel: string) => {
        all.files.delete(rel);
        const one = this.pending.get(rel);
        if (one) { old.set(rel, one); this.pending.delete(rel); }
      };
      // Only a folder can have unrecorded children. For ordinary file changes never walk all pending paths.
      if (list.at.some((rel) => !all.files.has(rel))) {
        for (const rel of this.pending.keys()) if (under(covered, rel)) forget(rel);
      }
      for (const rel of mine.keys()) forget(rel);
      for (const rel of covered) forget(rel);
      for (const [rel, file] of list.files) all.files.set(rel, file);
      if (all.files.size > MAX_FILES) throw new Error(`The folder holds more than ${MAX_FILES.toLocaleString('en')} files.`);
      const unread = all.unread.filter((rel) => !under(covered, rel));
      changed = unread.length !== all.unread.length || !!list.unread.length || !!list.problems.size;
      all.unread = unread.concat(list.unread);
      for (const rel of all.problems.keys()) if (under(covered, rel)) { all.problems.delete(rel); changed = true; }
      for (const [rel, why] of list.problems) all.problems.set(rel, why);
    }
    const prior = list.at ? old : this.pending;
    if (!list.at) this.pending = new Map();
    const ready: string[] = [];
    const differs = (rel: string, stamp: string) => {
      const last = prior.get(rel);
      const time = now();
      this.asked.delete(rel);
      if (stamp && last?.stamp === stamp) {
        this.pending.set(rel, last);
        if (time >= last.due) ready.push(rel);
      } else this.pending.set(rel, { stamp, due: time + this.settle, wait: 0 });
    };
    for (const [rel, entry] of list.files) {
      const own = mine.get(rel);
      if (!own?.sha || !entry.stamp || own.seen !== entry.stamp) differs(rel, entry.stamp);
    }
    for (const [rel, own] of mine) if (own.sha && !list.files.has(rel) && !hidden(list, rel) && !notes.has(rel)) differs(rel, 'gone');
    return { old, ready, changed };
  }
}

/** A watch can miss events. Before trusting a partial answer about deletions, check that something really remains. */
export async function remains(source: Source, before: Listing): Promise<boolean> {
  const first = before.files.keys().next().value;
  return !!first && !!(await source.list({ paths: new Map([[first, false]]), before }))?.files.has(first);
}
