// Keeps the record of the stored files that notes name (memory-blobs.ts) in step with the memory tree, and says whether it can be
// trusted: whoever deletes a file because no note names it must know that every note was read (files/output-cleanup.ts).
// It can (`known`) once a complete pass of this app start has ended that began while the system already reported changes, all that
// was reported since is read, and nothing is on its way. In doubt the answer is no; another pass starts and the next question looks.
// A reported note is read again; so is a folder that is new at its place, with all notes in it: the system names only the folder when
// it is renamed or moved here, and its notes keep their times. When one went, or the system lost track, the whole tree is looked
// through. Reading goes on beside everything else, one after another; the row of a note that went is dropped last.
// Owns: when the tree is read. Never: lets a question wait, says what a row holds, or changes a note.

import { readFileSync } from 'node:fs';
import type { Clock, Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { RootEvent, RootWatcher } from '../root/watcher.ts';
import { dropGone, folderId, isNote, look, noteBlobs, placeOf, readNotes, recordedAt, scanChanged, type Reading } from './memory-blobs.ts';

export type MemoryWatcher = Pick<RootWatcher, 'register' | 'ensure' | 'watches' | 'quiet'>;

interface BlobRecordDeps {
  db: Db;
  clock: Pick<Clock, 'now'>;
  log?: Logger;
  /** The memory folder, and its name in the data folder. */
  root: () => string;
  entry: string;
}

/** So many rows of notes that went are dropped in one step. */
const AT_ONCE = 100;

const pause = () => new Promise<void>((resolve) => { setImmediate(resolve); });

export class BlobRecord {
  private readonly d: BlobRecordDeps;
  private started = false;
  private watcher: MemoryWatcher | undefined;
  private unwatch: (() => void) | undefined;
  /** Each folder by its path, as it was read last (folderId). */
  private readonly folders = new Map<string, string>();
  /** To be read: the whole tree, these notes and folders. */
  private all = false;
  private readonly places = new Set<string>();
  /** Recorded notes that are not at their place. */
  private readonly gone = new Set<string>();
  /** A complete pass has ended, and all that was reported since could be read. */
  private whole = false;
  private reading: Promise<void> | undefined;

  constructor(deps: BlobRecordDeps) { this.d = deps; }

  /** Reads what changed while the app was closed and follows the tree from now on; resolves when that is read. */
  start(watcher?: MemoryWatcher): Promise<void> {
    if (!this.started) {
      this.started = true;
      this.watcher = watcher;
      this.unwatch = watcher?.register(this.d.entry, (event) => this.changed(event));
    }
    this.all = true;
    return this.read();
  }

  stop(): void {
    this.started = this.whole = false;
    this.unwatch?.();
    this.unwatch = this.watcher = undefined;
  }

  /** Resolves when the reading under way has ended. */
  settled(): Promise<void> {
    return this.reading ?? Promise.resolve();
  }

  /** Whether every note now on the disk is recorded. Holds for this step only: whoever deletes asks in the same one. */
  known(): boolean {
    const { watcher } = this;
    const { entry } = this.d;
    if (!this.started || !watcher) return false;
    watcher.ensure();
    if (this.reading || !watcher.watches(entry) || !watcher.quiet(entry)) return false;
    if (this.whole) { this.dropSome(); return true; }
    this.all = true; // something could not be read, or the system did not report changes yet
    void this.read();
    return false;
  }

  /** The app itself wrote, moved or removed the note `rel`: its row follows in the same step. Never stops a memory write. */
  wrote(rel: string): void {
    const { db, clock, log, root } = this.d;
    try {
      const file = placeOf(root(), rel);
      noteBlobs(db, rel, look(file) ? readFileSync(file) : undefined, clock.now());
    } catch (error) {
      log?.warn('memory: the stored files of a note were not recorded', { file: rel, error: String(error) });
      this.places.add(rel); // the row it had stays until then
      if (this.started) void this.read();
    }
  }

  /** The watcher reports a change in the tree (no part = the tree itself; no parts = anything may have changed). */
  private changed(event: RootEvent): void {
    if (event.parts?.some((part) => part.startsWith('.'))) return;
    if (event.parts) this.sort(event.parts.join('/'));
    else this.all = true;
    void this.read();
  }

  /** What a report asks for: nothing here waits, reads a note or drops a row. */
  private sort(rel: string): void {
    let info: ReturnType<typeof look>;
    try { info = look(placeOf(this.d.root(), rel)); } catch { this.places.add(rel); return; }
    if (info?.isDirectory()) {
      if (this.folders.get(rel) !== folderId(info)) this.places.add(rel); // else something in it changed, and that has its own report
      return;
    }
    if (this.folders.has(rel)) this.all = true; // a folder went: its notes may lie anywhere now
    if (info) { if (isNote(rel)) this.places.add(rel); return; }
    const recorded = recordedAt(this.d.db, rel);
    if (recorded === rel) this.gone.add(rel);
    else if (recorded !== undefined) this.all = true;
  }

  private read(): Promise<void> {
    return this.reading ??= this.readOn();
  }

  private async readOn(): Promise<void> {
    await pause(); // whatever else is reported now joins in
    const { db, clock, log, root, entry } = this.d;
    try {
      while (this.started) {
        const reading: Reading = { folders: this.folders, going: () => this.started, log };
        if (this.all) {
          this.all = this.whole = false;
          this.folders.clear();
          const heard = this.watcher?.watches(entry) === true;
          this.whole = await scanChanged(db, root(), clock.now(), heard ? { ...reading, gone: this.gone } : reading) && heard;
        } else if (this.places.size) {
          const places = [...this.places];
          this.places.clear();
          if (!(await readNotes(db, root(), places, clock.now(), reading))) this.whole = false;
        } else if (this.dropSome()) await pause();
        else break;
      }
    } finally {
      this.reading = undefined; // in the same step in which nothing was left to read
    }
  }

  /** Drops rows of notes that went, once all that was reported is read: the same note may have come to another place. True: more are left. */
  private dropSome(): boolean {
    if (!this.gone.size || !this.whole || this.watcher?.quiet(this.d.entry) !== true) return false;
    for (const rel of [...this.gone].slice(0, AT_ONCE)) {
      this.gone.delete(rel);
      try { dropGone(this.d.db, this.d.root(), rel, this.d.clock.now()); } catch { /* the row stays: it only keeps more */ }
    }
    return this.gone.size > 0;
  }
}
