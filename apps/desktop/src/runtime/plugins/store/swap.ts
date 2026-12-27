// How a version comes to its place in <data>/plugins, so that a crash at any moment leaves the plugin of before or the new one,
// whole, with the record that belongs to it. A folder only ever comes or goes by getting another name on the same disk, which
// the disk does at once or not at all, and what is about to happen is written down first:
//   install: note, side folder -> <name>, record, note off
//   update:  note, <name> -> .replaced-<hex>/<name>, side folder -> <name>, record, note off, the old folder to the Recycle Bin
// At the next start, before any plugin's program runs, a note that is still there says what to do: when the new folder has its
// place, its record is written; when an update stopped with the place empty, the old folder goes back into it.
// Owns: these moves, the notes and that repair. Never: judges what is in a folder, or deletes one for good.

import { randomBytes } from 'node:crypto';
import { renameSync, rmdirSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { KvRepo } from '../../store/kv.ts';
import { binFolder, moveFolder, settle } from '../copy.ts';
import { STORE_NS } from './list.ts';
import { folderNames, markOfFolder, type Mark, type StoreRecord, type StoreRecords } from './record.ts';

const NOTE = 'swap:';
const OLD = 'old:';

/** What a move is about to do. `ino`: the side folder's; `name` and `away` only for an update. */
interface Note { ino: string; record: Omit<StoreRecord, keyof Mark>; name?: string; away?: string; prior?: string[] }

export interface PlacerDeps {
  plugins: string;
  kv: Pick<KvRepo, 'get' | 'set' | 'delete' | 'list'>;
  records: StoreRecords;
  now(): number;
  trash(): ((path: string) => Promise<void>) | undefined;
  warn?(message: string, details: Record<string, unknown>): void;
  /** Tests: called before each step with its name; what it throws ends the run there, as a crash would. */
  step?(name: string): void;
}

export class Placer {
  private readonly deps: PlacerDeps;

  constructor(deps: PlacerDeps) { this.deps = deps; }

  /** Gives a side folder its place as a new plugin; the name it got. */
  async install(side: string, name: string, record: Note['record']): Promise<string> {
    const ino = this.inoOf(side);
    // Even when the earlier folder was deleted by hand, a pending note may name this very side folder.
    // Keep the earlier notes until the move succeeds. After it, only this install may say whose copy it is.
    const prior = this.deps.kv.list<Note>(STORE_NS, NOTE).filter(({ value }) => value.record.id === record.id).map(({ key }) => key);
    const note = this.note({ ino, record, prior });
    try {
      this.deps.step?.('move');
      const got = await settle(side, this.deps.plugins, name);
      this.deps.step?.('record');
      this.write(got, record);
      for (const key of prior) this.off(key); // old: stays for binOld()
      this.off(note);
      return got;
    } catch (error) {
      if (!(error instanceof Crash) && markOfFolder(side)?.ino === ino) this.off(note); // it never moved
      throw error;
    }
  }

  /** Puts a side folder in the place of the plugin `name`. When it fails, the plugin of before is back in its place. */
  async replace(side: string, name: string, record: Note['record']): Promise<void> {
    const { plugins } = this.deps;
    const place = path.join(plugins, name);
    const away = `.replaced-${randomBytes(6).toString('hex')}`;
    const note = this.note({ ino: this.inoOf(side), record, name, away });
    try {
      await mkdir(path.join(plugins, away));
      this.deps.step?.('away');
      await moveFolder(place, path.join(plugins, away, name));
      this.deps.step?.('move');
      await moveFolder(side, place);
      this.deps.step?.('record');
      this.write(name, record);
      this.off(note);
    } catch (error) {
      if (!(error instanceof Crash)) {
        const old = path.join(plugins, away, name);
        try {
          if (markOfFolder(old) && !markOfFolder(place)) { this.deps.step?.('back'); await moveFolder(old, place); } // it waits, repair() does not
        } catch { /* repair() tries once more, and else its note stays */ }
        this.repair({ key: note });
      }
      throw error;
    }
    this.deps.step?.('bin');
    await this.binOld();
  }

  /**
   * Ends what an earlier run began, at once and without a wait, since the programs start right after. A folder that something
   * holds just now keeps its note for the next time. `only`: this one note or plugin, while other moves may be under way.
   */
  repair(only?: { key: string } | { id: string }): boolean {
    let ended = false;
    const notes = this.deps.kv.list<Note>(STORE_NS, NOTE);
    // A later install names all earlier notes of this plugin. Try it first, regardless of the order of the random keys.
    const skip = new Set<string>();
    for (const { key, value } of notes.sort((a, b) => (b.value.prior?.length ?? 0) - (a.value.prior?.length ?? 0))) {
      if (skip.has(key) || (only && ('key' in only ? key !== only.key : value.record.id !== only.id))) continue;
      const prior = value.prior ?? [];
      try {
        if (this.repaired(value)) for (const old of prior) { skip.add(old); this.off(old); }
        this.off(key);
        ended = true;
      } catch (error) {
        for (const old of prior) skip.add(old); // nothing earlier may speak for it until we know which folder moved
        this.deps.warn?.('an install of the plugin store could not be ended', { error: String(error) });
      }
    }
    return ended;
  }

  /** The plugins whose folder still waits to get back into its place: `name` is that place. They are gone from there, not removed. */
  asides(): Array<{ id: string; name: string }> {
    return this.deps.kv.list<Note>(STORE_NS, NOTE).flatMap(({ value: { record, name, away } }) => (
      name !== undefined && away !== undefined && markOfFolder(path.join(this.deps.plugins, away, name)) ? [{ id: record.id, name }] : []));
  }

  aside(id: string): boolean { return this.asides().some((one) => one.id === id); }

  /** Puts it back now, unless something still holds it: then true, and nothing may take its place. Only this plugin's notes: others may be on the move. */
  held(id: string): boolean {
    if (this.aside(id)) this.repair({ id });
    return this.aside(id);
  }

  /** True when the new folder reached its place. Otherwise earlier moves still count. Throws while a folder is held. */
  private repaired(note: Note): boolean {
    const { plugins } = this.deps;
    const got = folderNames(plugins).find((name) => !name.startsWith('.') && markOfFolder(path.join(plugins, name))?.ino === note.ino);
    if (got !== undefined) { this.write(got, note.record); return true; } // it has its place; its record may be missing
    if (note.name === undefined || note.away === undefined) return false;
    const old = path.join(plugins, note.away, note.name);
    if (!markOfFolder(old)) { this.empty(note.away); return false; }
    if (!markOfFolder(path.join(plugins, note.name))) { this.deps.step?.('back'); renameSync(old, path.join(plugins, note.name)); this.empty(note.away); }
    return false; // a folder somebody put into the place stays there, and the old one goes to the Recycle Bin
  }

  /** The folders of before that no plugin is any more. One that something holds stays and is tried again later. */
  async binOld(): Promise<void> {
    const { plugins, kv, trash } = this.deps;
    for (const { key, value } of kv.list<{ name: string }>(STORE_NS, OLD)) {
      const away = key.slice(OLD.length);
      const old = path.join(plugins, away, value.name);
      try {
        if (kv.list<Note>(STORE_NS, NOTE).some((note) => note.value.away === away)) continue; // still needed
        if (markOfFolder(old)) await binFolder(old, trash(), path.join(plugins, '.removed'));
        this.empty(away);
        kv.delete(STORE_NS, key);
      } catch (error) {
        this.deps.warn?.('the folder of a plugin\'s earlier version is still there', { folder: old, error: String(error) });
      }
    }
  }

  private inoOf(side: string): string {
    const mark = markOfFolder(side);
    if (!mark) throw new Error('the side folder is gone');
    return mark.ino;
  }

  private note(note: Note): string {
    const key = NOTE + randomBytes(6).toString('hex');
    if (note.away !== undefined) this.deps.kv.set(STORE_NS, OLD + note.away, { name: note.name }, this.deps.now());
    this.deps.kv.set(STORE_NS, key, note, this.deps.now());
    return key;
  }

  private off(key: string): void { this.deps.kv.delete(STORE_NS, key); }

  /** Read after the move: Windows may give a folder the birth time of the one that had its name a moment ago. */
  private write(name: string, record: Note['record']): void {
    const mark = markOfFolder(path.join(this.deps.plugins, name));
    if (mark) this.deps.records.put(name, { ...record, ...mark });
  }

  private empty(away: string): void { try { rmdirSync(path.join(this.deps.plugins, away)); } catch { /* not empty, or gone */ } }
}

/** Tests: the end of the run. */
export class Crash extends Error {}
