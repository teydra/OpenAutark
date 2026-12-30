// Who this person's friends are, as this PC keeps it (29.12.2026): one file per My ID beside its notes, in a folder of its own.
//   friends.json   the rows, up to where each chat was seen, and what each device was last heard to have
//   <hash>.jsonl   the chat of one friend (lines.ts)
//   outbox.json    what waits for a device (post.ts)
// Every company of this PC is a process of its own: all of them read here, only the one that speaks for My ID writes.
// - The folder names its My ID (`me`). Another one's is set aside whole, chats included, so two persons' friends never mix.
// - A row is checked the same way whether another device sent it or the disk gives it back: signatures, notes, the name.
// - A file that cannot be read just now is never written over; one that is damaged goes aside, not away.
// Owns: this file, which rows hold, how two of them become one. Never: who may send a row (said.ts), what a device still has to
// hear (owed.ts).

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FriendNote } from '../../../shared/link/find/messages.ts';
import { noteHolds } from '../../../shared/link/typed/proof.ts';
import { MAX_FRIENDS, type FriendRow } from '../../../shared/model/friends.ts';
import { entryOk, idOf, isKey, joined, MAX_ENTRIES, restored, standingOf, type Entries } from '../../../shared/person/index.ts';
import type { Logger } from '../../contracts.ts';
import { plain } from '../notes.ts';
import { verify } from '../own.ts';

export interface Book {
  /** By the friend's root key, removed ones too: their `n` must outlive them. */
  friends: ReadonlyMap<string, FriendRow>;
  /** By friend: the last line of theirs that was seen on this device. */
  seen: Readonly<Record<string, string>>;
  /** By device: what it was last heard to have (owed.ts). */
  told: Readonly<Record<string, Readonly<Record<string, string>>>>;
}
export interface Change { friends: Map<string, FriendRow>; seen: Record<string, string>; told: Record<string, Record<string, string>> }

/** Removed ones count here as well. */
const MAX_ROWS = 1_000;
const MAX_BYTES = 64 * 1024 * 1024;
const EMPTY: Book = { friends: new Map(), seen: {}, told: {} };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
export const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 32);

/** The list of the person `id`, each signature checked; undefined when it is none of theirs. */
export function listOf(value: unknown, id: string): Entries | undefined {
  if (!Array.isArray(value) || !value.length || value.length > MAX_ENTRIES) return undefined;
  const entries = value.map((entry) => entryOk(entry, verify));
  if (!entries.every((entry) => entry !== undefined)) return undefined;
  const list = restored(entries);
  return list && standingOf(list).root === id ? list : undefined;
}

/** A note by any device that was ever in the signer's list: one that is out by now signed it while it was in. */
function noteOf(value: unknown, me: string, them: string, ever: (key: string) => boolean): FriendNote | undefined {
  if (!isRecord(value) || typeof value.by !== 'string' || typeof value.signed !== 'string') return undefined;
  const note = { me: value.me, them: value.them, by: value.by, signed: value.signed } as FriendNote;
  return noteHolds(note, me, them, note.by, verify) && ever(note.by) ? note : undefined;
}

/** A row about a friend of `me`, checked; undefined when it does not hold. `ever`: whether a key was ever a device of `me`. */
export function rowOf(value: unknown, me: string, ever: (key: string) => boolean): FriendRow | undefined {
  if (!isRecord(value)) return undefined;
  const { id, n, at } = value;
  const name = plain(value.name);
  if (!isKey(id) || id === me || !Number.isSafeInteger(n) || (n as number) < 1 || !name || typeof at !== 'number' || !Number.isFinite(at)) return undefined;
  const list = listOf(value.list, id);
  if (!list) return undefined;
  const theirs = noteOf(value.theirs, id, me, (key) => standingOf(list).ever.has(key));
  const mine = noteOf(value.mine, me, id, ever);
  return { id, n: n as number, name, at, ...(value.gone === true ? { gone: true as const } : {}), ...(theirs ? { theirs } : {}), ...(mine ? { mine } : {}), list };
}

/** Of two notes that both hold always the same one, so that two devices do not pass theirs back and forth. */
const oneNote = (x?: FriendNote, y?: FriendNote): FriendNote | undefined => (x && y ? (x.signed >= y.signed ? x : y) : x ?? y);

/** Two rows about one friend as one, the same from whichever side it is seen. */
export function rowsJoined(a: FriendRow, b: FriendRow): FriendRow {
  const list = joined(a.list, b.list);
  if (a.n !== b.n) return { ...(a.n > b.n ? a : b), list };
  const later = a.at !== b.at ? (a.at > b.at ? a : b) : a.name >= b.name ? a : b;
  const theirs = oneNote(a.theirs, b.theirs);
  const mine = oneNote(a.mine, b.mine);
  return {
    id: later.id, n: later.n, name: later.name, at: later.at,
    ...(a.gone || b.gone ? { gone: true as const } : {}), ...(theirs ? { theirs } : {}), ...(mine ? { mine } : {}), list,
  };
}

/** The same for two lists with the same entries, whatever their order. */
export const listDigest = (list: Entries): string => hashOf(list.map(idOf).sort().join('\n'));
export const rowDigest = (row: FriendRow): string =>
  hashOf(JSON.stringify([row.id, row.n, row.name, row.at, row.gone === true, row.theirs?.signed ?? '', row.mine?.signed ?? '', listDigest(row.list)]));

export class FriendBook {
  readonly folder: string;
  readonly #file: string;
  readonly #log: Pick<Logger, 'warn'>;
  readonly #ever: (key: string) => boolean;
  #last: { stamp: string; me: string; book: Book } | undefined;

  /** `ever`: whether a key was ever a device of this person. */
  constructor(folder: string, { log, ever }: { log: Pick<Logger, 'warn'>; ever: (key: string) => boolean }) {
    this.folder = folder;
    this.#file = path.join(folder, 'friends.json');
    this.#log = log;
    this.#ever = ever;
  }

  /** The friends of `me`. Nobody, when the folder is another My ID's; what stood there last, when it cannot be read just now. */
  read(me: string): Book {
    try { return this.#load(me) ?? EMPTY; } catch { return this.#last?.me === me ? this.#last.book : EMPTY; }
  }

  /** Before a process that speaks for `me` writes: the folder is there and is this person's. False: friends stay closed. */
  ready(me: string): boolean {
    try {
      const whose = this.#whose();
      if (whose !== undefined && whose !== me) this.#aside(this.folder, 'the friends of another My ID');
      fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
      if (this.#whose() === undefined) this.#write(me, EMPTY);
      return this.#load(me) !== undefined;
    } catch (error) {
      this.#log.warn('My ID: friends cannot be kept here now', { code: codeOf(error) });
      return false;
    }
  }

  /** Only the process that speaks, after `ready`. Throws when it could not be written; then nothing changed. */
  change(me: string, work: (book: Change) => void): Book {
    const now = this.#load(me);
    if (!now) throw new Error('The friends of this My ID are not here.');
    const next: Change = { friends: new Map(now.friends), seen: { ...now.seen }, told: Object.fromEntries(Object.entries(now.told).map(([key, has]) => [key, { ...has }])) };
    work(next);
    if (next.friends.size > MAX_ROWS) throw new Error('No more friends fit here.');
    this.#write(me, next);
    return next;
  }

  /** Undefined: no file yet, or another My ID's. Throws when it cannot be read just now. */
  #load(me: string): Book | undefined {
    let stamp: string;
    try { stamp = stampOf(fs.statSync(this.#file)); } catch (error) { if (codeOf(error) === 'ENOENT') return undefined; throw error; }
    if (this.#last?.stamp === stamp && this.#last.me === me) return this.#last.book;
    const value = JSON.parse(fs.readFileSync(this.#file, 'utf8')) as unknown;
    if (!isRecord(value) || value.v !== 1 || value.me !== me) return undefined;
    const friends = new Map<string, FriendRow>();
    for (const one of Array.isArray(value.friends) ? value.friends.slice(0, MAX_ROWS) : []) {
      const row = rowOf(one, me, this.#ever);
      if (row) friends.set(row.id, row);
    }
    const told = Object.fromEntries(Object.entries(isRecord(value.told) ? value.told : {}).map(([key, has]) => [key, texts(has)]));
    const book: Book = { friends, seen: texts(value.seen), told };
    this.#last = { stamp, me, book };
    return book;
  }

  /** The My ID of this folder. A damaged file goes aside here, where only the one that writes comes by. */
  #whose(): string | undefined {
    let text: string;
    try {
      if (fs.statSync(this.#file).size > MAX_BYTES) { this.#aside(this.#file, 'a list of friends that is too large'); return undefined; }
      text = fs.readFileSync(this.#file, 'utf8');
    } catch (error) { if (codeOf(error) === 'ENOENT') return undefined; throw error; }
    let value: unknown;
    try { value = JSON.parse(text) as unknown; } catch { /* damaged */ }
    if (isRecord(value) && value.v === 1 && typeof value.me === 'string') return value.me;
    if (isRecord(value) && typeof value.v === 'number' && value.v > 1) throw new Error('A newer version wrote this list of friends.'); // it stays as it is
    this.#aside(this.#file, 'a damaged list of friends');
    return undefined;
  }

  #aside(from: string, what: string): void {
    let to = `${from}.old`;
    for (let i = 2; fs.existsSync(to); i++) to = `${from}.old-${i}`;
    fs.renameSync(from, to);
    this.#last = undefined;
    this.#log.warn(`My ID: ${what} was set aside`);
  }

  #write(me: string, book: Book): void {
    const part = `${this.#file}.${process.pid}`;
    try {
      fs.writeFileSync(part, JSON.stringify({ v: 1, me, friends: [...book.friends.values()], seen: book.seen, told: book.told }), { mode: 0o600 });
      fs.renameSync(part, this.#file);
    } catch (error) {
      try { fs.rmSync(part, { force: true }); } catch { /* the next write takes its name again */ }
      throw error;
    }
    this.#last = { stamp: stampOf(fs.statSync(this.#file)), me, book };
  }
}

/** The friends the screen shows: those not removed. */
export const present = (book: Book): FriendRow[] => [...book.friends.values()].filter((row) => !row.gone);
export const hasRoom = (book: Book): boolean => present(book).length < MAX_FRIENDS && book.friends.size < MAX_ROWS;

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | undefined)?.code;
const stampOf = ({ mtimeMs, size, ino }: fs.Stats): string => `${mtimeMs}:${size}:${ino}`;
const texts = (value: unknown): Record<string, string> =>
  Object.fromEntries(Object.entries(isRecord(value) ? value : {}).filter((one): one is [string, string] => typeof one[1] === 'string'));
