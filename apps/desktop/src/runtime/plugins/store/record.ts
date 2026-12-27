// Where a plugin came from: one record per folder the store made. It counts only while the folder is that one: the disk's own
// number of it and its birth time, or, where these are others (copied back, another disk), every file of the version unchanged.
// A folder somebody else made under the name is a plugin without a store. When the store takes a plugin out, that stands here
// too, and so does the person's click that switched it on again. One that is off keeps its record while a single file of the
// version is unchanged: a copy with a changed file must not run again by that, and a click switches on what was wrongly meant.
// Owns: these records and whose folder it is. Never: moves a folder, or decides what a plugin that was taken out may still do.

import { lstatSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { KvRepo } from '../../store/kv.ts';
import { isMissing } from '../folder.ts';
import type { StoreFile } from './files-list.ts';
import { changedOf } from './folder-files.ts';
import { STORE_NS, type StoreEntry, type TakenOut } from './list.ts';

const RECORD = 'record:';

/** The disk's number of a folder and its birth time. The number stays with the folder when it gets another name. */
export interface Mark { ino: string; born: number }

export interface StoreRecord extends Mark, Pick<StoreEntry, 'id' | 'repo' | 'path' | 'commit' | 'hash' | 'since' | 'dashboard' | 'program' | 'internet'> {
  files: StoreFile[];
  /** When this version was installed, and by whom: 'person', an agent's id, or 'order' from another PC. */
  at: number;
  by: string;
  /** The order that first brought the plugin here (plugins/orders/rules.ts); none when it was installed on this PC. */
  came?: { orderer: string; on: 'device' | 'user' | 'company' };
  out?: TakenOut;
  /** The person switched it on again, knowing this about it. */
  again?: TakenOut & { at: number };
  stars?: number;
}

export function markOfFolder(folder: string): Mark | undefined {
  try {
    const info = lstatSync(folder, { bigint: true });
    return info.isDirectory() ? { ino: String(info.ino), born: Number(info.birthtimeMs) } : undefined;
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

const sameOut = (a: TakenOut, b: TakenOut): boolean => a.why === b.why && a.since === b.since;

export class StoreRecords {
  private readonly plugins: string;
  private readonly kv: Pick<KvRepo, 'get' | 'set' | 'delete' | 'list'>;
  private readonly now: () => number;

  constructor(plugins: string, kv: Pick<KvRepo, 'get' | 'set' | 'delete' | 'list'>, now: () => number) {
    this.plugins = plugins;
    this.kv = kv;
    this.now = now;
  }

  /** What stands about the folder `name`, whoever's it is now; for a name nothing is known of, once the renamed ones are followed. */
  get(name: string): StoreRecord | undefined {
    const read = (): StoreRecord | undefined => this.kv.get<StoreRecord>(STORE_NS, RECORD + name);
    const known = read();
    if (known) return known;
    this.follow();
    return read();
  }
  put(name: string, record: StoreRecord): void { this.kv.set(STORE_NS, RECORD + name, record, this.now()); }
  drop(name: string): void { this.kv.delete(STORE_NS, RECORD + name); }

  all(): Array<{ name: string; record: StoreRecord }> {
    return this.kv.list<StoreRecord>(STORE_NS, RECORD).map(({ key, value }) => ({ name: key.slice(RECORD.length), record: value }));
  }

  /** The record of the plugin that lies there. One of a folder that is gone stays, for whoever brings it back; a stranger's ends it. */
  async here(name: string): Promise<StoreRecord | undefined> {
    const record = this.get(name);
    const folder = path.join(this.plugins, name);
    const mark = record && markOfFolder(folder);
    if (!record || !mark) return undefined;
    if (mark.ino === record.ino && mark.born === record.born) return record;
    const changed = (await changedOf(folder, record.files)).length;
    const now = this.get(name);
    if (now?.hash !== record.hash) return this.here(name); // installed or removed meanwhile
    if (this.isOff(now) ? changed === record.files.length : changed > 0) { this.drop(name); return undefined; }
    const adopted = { ...now, ...mark }; // `now`: it may have been taken out while its files were read
    this.put(name, adopted);
    return adopted;
  }

  /** Whether the plugin `id` lies there at this moment, by the disk's number and the birth time alone. */
  holds(name: string, id: string): boolean {
    const record = this.get(name);
    const mark = markOfFolder(path.join(this.plugins, name));
    return record?.id === id && mark?.ino === record.ino && mark.born === record.born;
  }

  /** Follows a folder that got another name: it is still the one the store made. */
  follow(): void {
    const lost = this.all().filter(({ name }) => !markOfFolder(path.join(this.plugins, name)));
    if (!lost.length) return;
    for (const name of folderNames(this.plugins)) {
      const mark = markOfFolder(path.join(this.plugins, name));
      const found = lost.find(({ record }) => record.ino === mark?.ino && record.born === mark.born);
      if (!found || name.startsWith('.')) continue;
      this.put(name, found.record);
      this.drop(found.name);
    }
  }

  /** The folder with the plugin `id` of the store. */
  async folderOf(id: string): Promise<{ name: string; record: StoreRecord } | undefined> {
    this.follow();
    for (const { name, record } of this.all()) {
      if (record.id !== id) continue;
      const here = await this.here(name);
      if (here) return { name, record: here };
    }
    return undefined;
  }

  /** It was taken out, and the person has not switched it on again since. */
  isOff(record: StoreRecord | undefined): boolean {
    return record?.out !== undefined && !(record.again && sameOut(record.again, record.out));
  }

  /** Writes down what is taken out by now; the folders this is news for. What no longer stands there switches nothing on. */
  takeOut(of: (id: string) => TakenOut | undefined): string[] {
    const news: string[] = [];
    for (const { name, record } of this.all()) {
      const out = of(record.id);
      if (!out || (record.out && sameOut(record.out, out))) continue;
      this.put(name, { ...record, out });
      news.push(name);
    }
    return news;
  }

  switchOn(name: string, record: StoreRecord): void {
    if (record.out) this.put(name, { ...record, again: { ...record.out, at: this.now() } });
  }
}

export function folderNames(plugins: string): string[] {
  try {
    return readdirSync(plugins, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}
