// Which stored files (blobs) the memory tree names, for the blob clean-up (files/references.ts) and that of tool outputs
// (files/output-cleanup.ts): one kv row per memory file that holds a file id (a sha256). A question must not read the tree: at
// 100,000 files that would stop the app every time a file is cleaned up. When the rows are brought up to date, and when they can
// be trusted, is blob-record.ts.
// A missing row costs a file that is still needed. So reading says honestly when a note was left out, and the row of a note that
// is not at its place any more goes only after all others were read: it may lie in a renamed folder, and there it keeps its times.
// Owns: that row, finding the ids in a text and the pass. Never: deletes a blob or changes a memory file.

import { createHash } from 'node:crypto';
import { createReadStream, statSync, type BigIntStats } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';

/** The kv namespace (files/references.ts reads it as a use of kind 'knowledge'). */
export const MEMORY_BLOBS_NS = 'memory.blobs';
const SCANNED_KEY = 'memory.blobs-scanned';
// Markdown emphasis can touch either end of an id. Only a longer hexadecimal string rules it out.
const BLOB_ID = /(?<![a-f0-9])[a-f0-9]{64}(?![a-f0-9])/g;
const NOTE = /\.md$/i;
export const SMALL_FILE_BYTES = 4 * 1024 * 1024;
/** File times can be this much coarser than the clock. */
export const SLACK_MS = 10_000;
/** A note that changes while it is read is read again, so many times in all. */
const TRIES = 3;

export const memoryBlobIds = (text: string): string[] => [...new Set(text.match(BLOB_ID) ?? [])];

/** For the sync: the ids in the row of precisely the version going out. Undefined with none, an old or a stale row: the
 *  sender looks at the note itself. No row never says "no links" – the pass may not have come to this path yet, and a
 *  renamed folder's notes keep their times. The version is in base64, so the reference checks (which look for hex ids
 *  anywhere in this value) never take it for another stored file. */
export function indexedBlobs(db: Db, rel: string, sha: string): string[] | undefined {
  const row = db.get<{ value: string }>('SELECT value FROM kv WHERE ns = ? AND key = ?', [MEMORY_BLOBS_NS, rel]);
  const prefix = Buffer.from(sha, 'hex').toString('base64') + ' ';
  return row?.value.startsWith(prefix) ? row.value.slice(prefix.length).split(' ') : undefined;
}

/**
 * Finds ids in a note of any size. ASCII bytes read directly cover UTF-8. Read UTF-16 and UTF-32 in both byte orders:
 * just removing zero bytes turns e.g. a full-width space (U+3000) into the digit 0, hiding a link beside it.
 */
export class NoteIds {
  private readonly hash = createHash('sha256');
  private readonly ids = new Set<string>();
  private plain = '';
  private readonly wide = [2, 4].map(width => ({ width, tail: Buffer.alloc(0), little: '', big: '' }));

  add(bytes: Buffer): void {
    this.hash.update(bytes);
    this.plain = this.take(this.plain + bytes.toString('latin1'));

    // Only ASCII can form an id. Keep code units aligned across pieces. Without a zero in a complete
    // unit no hex digit is possible, but that piece might still end a previous run.
    for (const view of this.wide) {
      const { width, tail } = view;
      const data = tail.length ? Buffer.concat([tail, bytes]) : bytes;
      const end = data.length - data.length % width;
      view.tail = Buffer.from(data.subarray(end));
      if (!view.little && !view.big && !data.includes(0)) continue;
      const little = Buffer.alloc(end / width), big = Buffer.alloc(end / width);
      for (let i = 0; i < end; i += width) {
        const le = data.readUIntLE(i, width), be = data.readUIntBE(i, width);
        if (le < 128) little[i / width] = le;
        if (be < 128) big[i / width] = be;
      }
      view.little = this.take(view.little + little.toString('latin1'));
      view.big = this.take(view.big + big.toString('latin1'));
    }
  }

  /** Takes the ids of `text`. What stands at its very end may go on in the next piece: that run of letters comes back (65: too long for an id). */
  private take(text: string, last = false): string {
    for (const found of text.matchAll(BLOB_ID)) if (last || found.index + found[0].length < text.length) this.ids.add(found[0]);
    let from = text.length;
    while (from > 0 && text.length - from < 65 && /[a-f0-9]/.test(text[from - 1]!)) from--;
    return text.slice(from);
  }

  /** For the sync: only the ids of the advertised bytes, after the last piece. */
  verified(sha: string): string[] | undefined {
    if (this.hash.digest('hex') !== sha) return undefined;
    this.finish();
    return [...this.ids];
  }

  private finish(): void {
    this.take(this.plain, true);
    for (const view of this.wide) {
      this.take(view.little, true);
      this.take(view.big, true);
    }
  }

  /** The row of the note `rel` after its last piece; a note that names nothing has none. */
  record(db: Db, rel: string, now: number): void {
    this.finish();
    if (!this.ids.size) { db.run('DELETE FROM kv WHERE ns = ? AND key = ?', [MEMORY_BLOBS_NS, rel]); return; }
    db.run('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(ns, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
      [MEMORY_BLOBS_NS, rel, `${this.hash.digest('base64')} ${[...this.ids].join(' ')}`, now]);
  }
}

/** Records which blobs the file `rel` names now (`text` undefined: the file is gone). */
export function noteBlobs(db: Db, rel: string, text: string | Buffer | undefined, now: number): void {
  const found = new NoteIds();
  if (text) found.add(typeof text === 'string' ? Buffer.from(text) : text);
  found.record(db, rel, now);
}

/** The recorded note at `rel`, or else one below it. */
export function recordedAt(db: Db, rel: string): string | undefined {
  return db.get<{ key: string }>('SELECT key FROM kv WHERE ns = ? AND (key = ? OR (key >= ? AND key < ?)) ORDER BY key LIMIT 1',
    [MEMORY_BLOBS_NS, rel, `${rel}/`, `${rel}0`])?.key;
}

/** The row of a note that is not at its place goes; asked anew in the same step. */
export function dropGone(db: Db, root: string, rel: string, now: number): void {
  if (!look(placeOf(root, rel))) noteBlobs(db, rel, undefined, now);
}

export const isNote = (rel: string): boolean => NOTE.test(rel);
export const placeOf = (root: string, rel: string): string => path.join(root, ...rel.split('/').filter(Boolean));
/** A folder keeps this when it is renamed or moved, so at another path it is seen to be new there; one made anew has another. */
export const folderId = (info: BigIntStats): string => `${info.dev}:${info.ino}:${info.birthtimeNs}`;

const missing = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');

/** What stands there; undefined: nothing. Throws when that cannot be said. */
export function look(file: string): BigIntStats | undefined {
  try { return statSync(file, { bigint: true }); } catch (error) { if (missing(error)) return undefined; throw error; }
}

/** Every file below `root`, relative with forward slashes; hidden entries left out. The event loop stays free. */
export async function* treeFiles(root: string, folder = ''): AsyncGenerator<string> {
  const entries = await readdir(path.join(root, ...folder.split('/').filter(Boolean)), { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const rel = folder ? `${folder}/${entry.name}` : entry.name;
    if (entry.isDirectory()) yield* treeFiles(root, rel);
    else if (entry.isFile()) yield rel;
  }
}

/** What a reading fills in and asks on its way. */
export interface Reading {
  /** Gets each folder that was read: its folderId. */
  folders?: Map<string, string>;
  /** Gets the recorded notes that are not at their place (their rows stay); without it the pass drops these rows at its end. */
  gone?: Set<string>;
  /** False: stop before the next step. */
  going?: () => boolean;
  log?: Logger;
}

const newest = (info: BigIntStats): number => Math.max(Number(info.mtimeMs), Number(info.ctimeMs));

/**
 * The notes changed since the last complete pass (the first pass: all of them) get their row. True when nothing was left out; only
 * then the next pass starts from this one's time. When a recorded note is not at its place, all notes are read. Never throws.
 */
export async function scanChanged(db: Db, root: string, now: number, reading: Reading = {}): Promise<boolean> {
  const { going, log } = reading;
  try {
    const last = Number(db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', [SCANNED_KEY])?.value ?? 0);
    const gone: string[] = [];
    let whole = true;
    for (const { key } of db.all<{ key: string }>('SELECT key FROM kv WHERE ns = ?', [MEMORY_BLOBS_NS])) {
      if (going?.() === false) return false;
      try { await stat(placeOf(root, key)); } catch (error) {
        if (missing(error)) gone.push(key);
        else { whole = false; leftOut(log, key, error); }
      }
    }
    const since = gone.length || last > now ? 0 : last - SLACK_MS; // a clock that was set back says nothing
    if (!(await readNotes(db, root, [''], now, reading, since)) || !whole) return false;
    if (gone.length && !look(root)) return false; // the whole memory is away: that says nothing about its notes
    for (const [at, key] of gone.entries()) {
      if (reading.gone) reading.gone.add(key);
      else dropGone(db, root, key, now);
      if (at % 100 === 99) await new Promise<void>((resolve) => { setImmediate(resolve); });
    }
    db.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [SCANNED_KEY, String(now)]);
    return true;
  } catch (error) {
    if (going?.() !== false) log?.warn('memory: the stored files that notes name were not all recorded', { error: String(error) });
    return false; // the next pass looks again
  }
}

/**
 * Reads the notes at and below `places`: all of them, or those changed since `since`. Whatever its times say, a folder that came
 * to its place since then is read whole: its notes keep their times, but its own change time and the folder around it are new.
 * True when nothing was left out; the row of a note that could not be read stays as it is. Never throws.
 */
export async function readNotes(db: Db, root: string, places: string[], now: number, reading: Reading = {}, since = 0): Promise<boolean> {
  let whole = true;
  const open = places.map((rel) => ({ rel, all: since <= 0, around: true }));
  for (let next = open.pop(); next; next = open.pop()) {
    if (reading.going?.() === false) return false;
    const { rel, all, around } = next;
    try {
      const file = placeOf(root, rel);
      const info = await stat(file, { bigint: true });
      const changed = newest(info) >= since;
      if (!info.isDirectory()) {
        if (isNote(rel) && (all || changed) && !(await readNote(db, file, rel, info, now, reading))) return false;
        continue;
      }
      const entries = await readdir(file, { withFileTypes: true });
      reading.folders?.set(rel, folderId(info));
      for (const entry of entries) {
        if (entry.name.startsWith('.') || !(entry.isDirectory() || (entry.isFile() && isNote(entry.name)))) continue;
        open.push({ rel: rel ? `${rel}/${entry.name}` : entry.name, all: all || (around && changed), around: changed });
      }
    } catch (error) {
      if (missing(error)) continue; // went since it was listed or reported
      whole = false;
      leftOut(reading.log, rel, error);
    }
  }
  return whole;
}

/** False: told to stop. The row is written in the same step in which the note is seen to be still the one that was read, so it never replaces that of a newer text. */
async function readNote(db: Db, file: string, rel: string, info: BigIntStats, now: number, reading: Reading): Promise<boolean> {
  for (let before = info, tries = 1; ; tries++) {
    const found = new NoteIds();
    for await (const piece of Number(before.size) > SMALL_FILE_BYTES ? createReadStream(file) : [await readFile(file)]) found.add(piece as Buffer);
    if (reading.going?.() === false) return false;
    const after = look(file);
    if (!after) return true; // went meanwhile
    if (after.ino === before.ino && after.size === before.size && after.mtimeNs === before.mtimeNs && after.ctimeNs === before.ctimeNs) {
      found.record(db, rel, now);
      return true;
    }
    if (tries === TRIES) throw new Error('it changes while it is read');
    before = after;
  }
}

function leftOut(log: Logger | undefined, rel: string, error: unknown): void {
  log?.info('memory: a note could not be read; old tool outputs wait until it can', { file: rel, error: String(error) });
}
