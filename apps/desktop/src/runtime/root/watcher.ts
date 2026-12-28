// The one watcher on the open data folder (B-044 Phase 1, contract §5): change detection by operating-system events, never by polling. Where the system watches a
// whole tree with one native handle (Windows, macOS) that is ONE recursive fs.watch on <data>. Elsewhere
// Node would walk the tree and watch every file in it – Chromium's caches, blobs, CLI homes, browser profiles – so
// there it is one watch on <data> itself (its entries) plus a tree watch per owned folder (on Linux one handle per
// directory, not per file), armed when the folder appears. An event goes by its first path segment to the owner registered for that entry (register →
// unregister; agents → AgentCore, settings.json → the settings store …). Events of app-managed entries (layout.ts
// EXCLUDED – they can have no owner), of entries without an owner (Chromium's caches, the database journal), of
// temporary files of atomic writes (*.tmp) and of rejected copies (<name>.rejected.<ext>) are dropped at once.
// Events gather per path for DEBOUNCE_MS (one unref'd timer per path, re-armed by each event, at the latest
// MAX_WAIT_MS after the first); then the owner hears the path once. A path the app wrote itself (TextDoc →
// wrote(); marks.ts: size + content hash) that still holds exactly that content is no outside edit and is not
// handed over. An event without a file name (the system lost track – its buffer overflowed) tells every owner
// "unknown – check everything". A tap (devices/sync) hears every handed-over path, the app's own writes too.
// nudge() queues an owner's own finding (a turn-time stat) into the same debounce, so an editor's save in
// progress is never taken over half-way. After an error the watcher closes and says so; ensure() – called by
// the owners on their next use and by every own write, never by a timer – arms it again at most every
// REARM_MS (creating <data> again when it was removed), and every owner then hears "unknown" once.
// Owns: the watch handles, the owners and the debounce. Never: reads an owner's files beyond the hash of a
// marked path, decides what a change means (the owners do), or polls.

import { existsSync, lstatSync, mkdirSync, readdirSync, watch as fsWatch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import type { Clock, Logger } from '../contracts.ts';
import { entryKey, isExcluded, splitRel } from './layout.ts';
import { OwnMarks } from './marks.ts';
import { isRejectedName, type OwnWrites } from './text-doc.ts';

export const DEBOUNCE_MS = 300;
export const MAX_WAIT_MS = 5000;
/** A watcher stopped by an error is armed again on the next use, at most this often. */
export const REARM_MS = 60_000;
/** Systems whose fs.watch watches a whole tree with one native handle. */
const NATIVE_RECURSIVE: ReadonlySet<NodeJS.Platform> = new Set(['win32', 'darwin']);

export type WatchFn = (target: string, options: { recursive: boolean; persistent: boolean }, listener: (event: string, name: string | Buffer | null) => void) => FSWatcher;

/** What an owner hears about its entry. */
export interface RootEvent {
  /** The path below the entry ([] = the entry itself: created, removed, renamed, a file entry changed); absent = unknown, check everything. */
  parts?: readonly string[];
}

/** Only a rename of a directory can date the files that moved with it. Ordinary edits can report the parent too. */
type Tap = (name: string, parts: readonly string[] | undefined, renamed: boolean) => void;

type RootOwner = (event: RootEvent) => void;

interface RootWatcherOptions {
  /** The data folder. */
  root: string;
  clock: Clock;
  log?: Logger;
  /** Tests inject a fake; false = no operating-system watch (nudges still go through the debounce). */
  watch?: WatchFn | false;
  debounceMs?: number;
  maxWaitMs?: number;
  rearmMs?: number;
  /** For the case rule of entry names (tests); default process.platform. */
  platform?: NodeJS.Platform;
  /** true: ONE recursive watch on <data>; false: <data> itself plus one tree watch per owned folder. Default: true where the system watches a tree natively (Windows, macOS). */
  recursive?: boolean;
}

interface Pending { key: string; segment: string; parts?: string[]; forced: boolean; renamed: boolean; timer?: NodeJS.Timeout; deadline?: NodeJS.Timeout }
interface Owner { name: string; run: RootOwner }

export class RootWatcher implements OwnWrites {
  readonly root: string;
  private readonly options: RootWatcherOptions;
  private readonly platform: NodeJS.Platform;
  private readonly recursive: boolean;
  private watcher?: FSWatcher;
  /** Without one recursive watch on <data>: one tree watch per owned folder (by entry key). */
  private readonly folders = new Map<string, Pick<FSWatcher, 'close'>>();
  private started = false;
  private retryAt = 0;
  private readonly owners = new Map<string, Owner>();
  private readonly pending = new Map<string, Pending>();
  private readonly marks = new OwnMarks();
  private readonly taps = new Set<Tap>();

  constructor(options: RootWatcherOptions) {
    this.options = options;
    this.root = path.resolve(options.root);
    this.platform = options.platform ?? process.platform;
    this.recursive = options.recursive ?? NATIVE_RECURSIVE.has(this.platform);
  }

  /** Makes `run` the owner of the entry `name` of <data> (one owner per entry); returns the unregister function. */
  register(name: string, run: RootOwner): () => void {
    if (!name || name === '.' || name === '..' || /[\\/]/.test(name)) throw new Error(`Not an entry of the data folder: ${name}`);
    if (isExcluded(name, this.platform)) throw new Error(`An app-managed entry is never watched: ${name}`);
    const key = entryKey(name, this.platform);
    if (this.owners.has(key)) throw new Error(`The data folder entry ${name} already has an owner.`);
    const owner: Owner = { name, run };
    this.owners.set(key, owner);
    this.armFolder(key);
    return () => {
      if (this.owners.get(key) !== owner) return;
      this.owners.delete(key);
      this.closeFolder(key);
      for (const entry of [...this.pending.values()]) if (entry.segment === key) this.drop(entry);
    };
  }

  /** Hears every path an owner hears – also the app's own writes – after the debounce (devices/sync/kinds/files.ts); returns the off switch. */
  tap(listener: Tap): () => void {
    this.taps.add(listener);
    return () => { this.taps.delete(listener); };
  }

  /** Starts watching; false when the system refuses (the owners' start-up checks still apply; ensure() tries again). */
  start(): boolean {
    this.started = true;
    if (this.watcher) return true;
    if (this.options.watch === false) return false;
    if (this.arm()) return true;
    this.retryAt = this.now() + (this.options.rearmMs ?? REARM_MS);
    return false;
  }

  /** True while the operating system reports changes. */
  get active(): boolean {
    return this.watcher !== undefined;
  }

  /** True while the system reports every change in this entry (of one that is not there: its coming). */
  watches(name: string): boolean {
    if (!this.watcher) return false;
    return this.recursive || this.folders.has(entryKey(name, this.platform)) || !existsSync(path.join(this.root, name));
  }

  /** True when nothing reported for this entry is still on its way to its owner. */
  quiet(name: string): boolean {
    const key = entryKey(name, this.platform);
    for (const entry of this.pending.values()) if (entry.segment === key) return false;
    return true;
  }

  /** Arms a watcher an error stopped again (on the owners' next use, at most every REARM_MS); every owner then checks once. */
  ensure(): void {
    if (!this.started || this.watcher || this.options.watch === false || this.now() < this.retryAt) return;
    this.retryAt = this.now() + (this.options.rearmMs ?? REARM_MS);
    try { mkdirSync(this.root, { recursive: true, mode: 0o700 }); } catch { return; }
    if (!this.arm()) return;
    this.options.log?.info('data folder watcher armed again');
    this.unknown(); // debounced, never inside the caller's work
  }

  /** Queues an owner's finding into the debounce (parts below its entry; absent = check everything). Never dropped as an own write. */
  nudge(name: string, parts?: readonly string[]): void {
    const key = entryKey(name, this.platform);
    if (this.owners.has(key)) this.queue(key, parts ? [...parts] : undefined, true);
  }

  /** OwnWrites: the app wrote `content` to `file` (null: removed it). Events that find exactly that are not handed over. */
  wrote(file: string, content: string | null): void {
    const rel = this.relKey(file);
    if (rel === undefined) return;
    this.marks.set(rel, content);
    this.ensure();
  }

  /** Hands over everything queued now (of one entry, or all) – tests, shutdown. */
  flush(name?: string): void {
    const key = name === undefined ? undefined : entryKey(name, this.platform);
    for (const entry of [...this.pending.values()]) if (key === undefined || entry.segment === key) this.fire(entry.key);
  }

  /** Closes the watcher and drops what is queued (the owners stay registered; nothing is armed again until start()). */
  stop(): void {
    this.started = false;
    for (const entry of this.pending.values()) clear(entry);
    this.pending.clear();
    this.marks.clear();
    this.close();
  }

  // ---------------------------------------------------------------- internals

  private arm(): boolean {
    try {
      this.watcher = this.open(this.root, this.recursive, (handle) => this.watcher === handle, (name, renamed) => this.event(name, renamed));
    } catch (error) {
      this.options.log?.warn('data folder not watched', { error: String(error) });
      return false;
    }
    for (const key of this.owners.keys()) this.armFolder(key);
    return true;
  }

  /** The watch on <data> names the entry itself when it comes, goes or is replaced. */
  private armFolder(key: string): void {
    const owner = this.owners.get(key);
    if (this.recursive || !this.watcher || !owner || this.folders.has(key)) return;
    const dir = path.join(this.root, owner.name);
    try {
      if (this.platform === 'linux' || this.platform === 'android') {
        const tree = this.watchTree(dir, owner.name);
        if (tree) this.folders.set(key, tree);
      } else if (lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
        this.folders.set(key, this.open(dir, true, (handle) => this.folders.get(key) === handle, (name, renamed) => this.event(name === null ? null : `${owner.name}/${name}`, renamed)));
      }
    } catch (error) {
      this.options.log?.warn('data folder entry not watched', { entry: owner.name, error: String(error) });
    }
  }

  /** Linux: Node's recursive walk can see the same name after a swap, report
   * nothing and keep watching the old directory. Take the parent's actual
   * rename instead, and follow the new subtree even when its name stayed. */
  private watchTree(dir: string, rel: string): Pick<FSWatcher, 'close'> | undefined {
    const children = new Map<string, Pick<FSWatcher, 'close'>>();
    let handle: FSWatcher | undefined;
    const close = () => {
      const current = handle;
      handle = undefined;
      current?.close();
      for (const child of children.values()) child.close();
      children.clear();
    };
    const follow = (name: string) => {
      children.get(name)?.close();
      children.delete(name);
      const child = this.watchTree(path.join(dir, name), `${rel}/${name}`);
      if (child) children.set(name, child);
    };
    try {
      const here = lstatSync(dir, { throwIfNoEntry: false });
      if (!here?.isDirectory()) return; // no file handles, no links
      handle = this.open(dir, false, (h) => handle === h, (name, renamed) => {
        if (!name) { this.unknown(); return; }
        try {
          if (renamed) {
            // A moved directory can also name itself on its old handle.
            const now = lstatSync(dir, { throwIfNoEntry: false });
            if (now?.ino !== here.ino || now.dev !== here.dev) return;
            follow(name);
          }
          this.event(`${rel}/${name}`, renamed);
        } catch (error) { this.failed(error); }
      });
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) follow(entry.name);
      }
      return { close };
    } catch (error) {
      close();
      // Its parent is already watching for the replacement.
      if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return;
      throw error;
    }
  }

  /** One watch handle: it reports, and its error closes the watcher, only while `live` says it is the current one. */
  private open(target: string, recursive: boolean, live: (handle: FSWatcher) => boolean, report: (name: string | null, renamed: boolean) => void): FSWatcher {
    const watch = this.options.watch || (fsWatch as unknown as WatchFn);
    // Events while the handle is being created (Node's own walk naming what is there already) are no changes.
    let handle: FSWatcher | undefined;
    handle = watch(target, { recursive, persistent: false }, (event, name) => {
      if (handle && live(handle)) report(name === null || name === undefined ? null : String(name), event === 'rename');
    });
    const opened = handle;
    opened.on('error', (error) => { if (live(opened)) this.failed(error); });
    return opened;
  }

  private failed(error: unknown): void {
    this.options.log?.warn('data folder watcher stopped', { error: String(error) });
    this.close();
    this.retryAt = this.now() + (this.options.rearmMs ?? REARM_MS);
  }

  private close(): void {
    for (const key of [...this.folders.keys()]) this.closeFolder(key);
    try { this.watcher?.close(); } catch { /* already closed */ }
    this.watcher = undefined;
  }

  private closeFolder(key: string): void {
    const handle = this.folders.get(key);
    if (!handle) return;
    this.folders.delete(key);
    try { handle.close(); } catch { /* already closed */ }
  }

  private event(name: string | null, renamed: boolean): void {
    if (name === null) { this.unknown(); return; }
    const [first = '', ...parts] = splitRel(name);
    const key = entryKey(first, this.platform);
    if (!this.owners.has(key)) return; // no owner: app-managed, Chromium's, or nobody's yet
    if (!parts.length && !this.recursive) { this.closeFolder(key); this.armFolder(key); } // the entry came, went or was replaced
    const last = parts[parts.length - 1] ?? first;
    if (last.endsWith('.tmp') || isRejectedName(last)) return; // an atomic write in progress, a kept copy
    this.queue(key, parts, false, renamed);
  }

  /** Every owner: check everything (no file name, or armed again). */
  private unknown(): void {
    for (const key of this.owners.keys()) this.queue(key, undefined, false);
  }

  private queue(segment: string, parts: string[] | undefined, forced: boolean, renamed = false): void {
    const key = parts === undefined ? `${segment}\u0000` : entryKey([segment, ...parts].join('/'), this.platform);
    let entry = this.pending.get(key);
    if (!entry) {
      entry = { key, segment, parts, forced, renamed };
      this.pending.set(key, entry);
      entry.deadline = unref(setTimeout(() => this.fire(key), this.options.maxWaitMs ?? MAX_WAIT_MS));
    }
    entry.forced ||= forced;
    entry.renamed ||= renamed; // a later change or nudge in this debounce must not hide a move
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = unref(setTimeout(() => this.fire(key), this.options.debounceMs ?? DEBOUNCE_MS));
  }

  private fire(key: string): void {
    const entry = this.pending.get(key);
    if (!entry) return;
    this.drop(entry);
    const owner = this.owners.get(entry.segment);
    if (!owner) return;
    for (const tap of this.taps) { try { tap(owner.name, entry.parts, entry.renamed); } catch { /* a tap never stops an owner */ } }
    if (entry.parts && !entry.forced && this.marks.holds(entry.key, path.join(this.root, owner.name, ...entry.parts))) return;
    try {
      owner.run(entry.parts ? { parts: entry.parts } : {});
    } catch (error) {
      this.options.log?.warn('data folder change not applied', { entry: owner.name, error: String(error) });
    }
  }

  private drop(entry: Pending): void {
    this.pending.delete(entry.key);
    clear(entry);
  }

  private relKey(file: string): string | undefined {
    const rel = path.relative(this.root, path.resolve(file));
    if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return undefined;
    return entryKey(splitRel(rel).join('/'), this.platform);
  }

  private now(): number {
    return this.options.clock.now();
  }
}

function clear(entry: Pending): void {
  if (entry.timer) clearTimeout(entry.timer);
  if (entry.deadline) clearTimeout(entry.deadline);
}

function unref(timer: NodeJS.Timeout): NodeJS.Timeout {
  (timer as { unref?: () => void }).unref?.();
  return timer;
}
