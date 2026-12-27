// The files a phone holds of its chats: a picture, voice message or file that was shown, played, opened or sent here once is
// read from this phone from then on, also without a connection and after the app was stopped (the owner, 24.12.2026: what the
// phone needs "must be stored on the phone"). Only in a phone app (onPhoneLink); a PC's window and a browser keep nothing here.
// A file id is the sha256 of its bytes, so a kept file is never out of date. Its bytes, its few facts and its name are three
// rows (kept-file-rows.ts), written in one transaction; a start reads only the facts.
// Limits, from what a very busy PC of a company really held in a week (24.12.2026): pictures 2.6 MB a day, voice 86 MB a day,
// a single recording up to 13 MB. So 256 MB for pictures (about three months) and 512 MB for everything else (about six days
// of ALL voice messages; 256 MB would be three) – two shares, so voice never pushes a picture out. Each is at most a tenth of what
// the storage grants this company's page, a single file at most 32 MB (longer videos come from the PC each time).
// Cleaning is never a sweep: a few files at a time when the page is idle, the longest not opened first, and what nobody
// opened for 90 days goes too. The time of the last use is one small row, written at most once an hour per file.
// Owns: these rows, their limits, forgetting them when this device was removed. Never: loads from a PC (lib/files.ts), knows
// which chat line names what (file-lines.ts tells it), touches another row – unsent recordings, drafts and the outbox are not
// its rows – or fails a caller: storage that is blocked, full or silent keeps nothing and shows what was loaded all the same.
// What exists only on this phone goes before them: a full disk that refuses it takes the room here at once (makeRoom).

import type { FileRef } from '../../shared/model/system.ts';
import { serialQueue } from '../../shared/serial.ts';
import { idbEntries, idbForget, idbGet, idbPut, idbSet, isFull, onFullDisk } from './idb.ts';
import { AHEAD, BYTES, FACTS, keysOf, readable, REF, SILENT, usable, within, type Ahead, type Facts } from './kept-file-rows.ts';
import { onPhoneLink } from './phone-link.ts';

const MB = 1024 * 1024;

export const PICTURES_SHARE = 256 * MB;
export const OTHERS_SHARE = 512 * MB;
/** A share is at most this part of what the storage grants (navigator.storage.estimate). */
const GRANT_PART = 0.1;
/** Taken as the grant where the browser names none. */
const GRANT_UNKNOWN = 1024 * MB;
/** A bigger file is not kept, nor one that alone would fill a quarter of its share. */
export const KEPT_FILE_MAX = 32 * MB;
export const UNUSED_MS = 90 * 24 * 60 * 60 * 1000;
/** A file's last use is written again at most this often. */
const USED_EVERY_MS = 60 * 60 * 1000;
/** At most this many files go in one idle moment. */
export const TIDY_FILES = 8;
/** Files waiting to be written, together: storage that stands still must not fill the memory. */
const WAITING_MAX = 64 * MB;
/** Room made beyond what was asked for: the next few lines fit too. */
const SPARE_ROOM = 8 * MB;
/** The longest a refused recording or line waits for room, and saveAhead for its write: a slow storage gets its time, one that stands still holds nothing up. */
const ROOM_WAIT_MS = 10_000;

export interface FileStoreParts {
  /** Runs a job when the page has nothing better to do. */
  idle(job: () => void): void;
  /** What the storage grants this page, in bytes (undefined: it does not say). */
  grant(): Promise<number | undefined>;
  now(): number;
}

const pageParts: FileStoreParts = {
  idle: (job) => { if (typeof requestIdleCallback === 'function') requestIdleCallback(job, { timeout: 10_000 }); else setTimeout(job, 1_000); },
  grant: async () => (await navigator.storage?.estimate?.())?.quota,
  now: () => Date.now(),
};

let parts = pageParts;
let rows = new Map<string, Facts>();
/** What files.get said since this start, for files that are kept a moment later. */
const refs = new Map<string, FileRef>();
/** Videos and the light copy that is played for them. */
const copies = new Map<string, string>();
/** Bytes on their way to the disk: read from here until they are there. */
const writing = new Map<string, Blob>();
/** Reads of kept files that run now: who asks for the same file at the same moment shares one. */
const looks = new Map<string, Promise<Blob | undefined>>();
const listeners = new Set<(id: string) => void>();
let serial = serialQueue();
let reading: Promise<boolean> | undefined;
let known = false;
/** The facts did not come in time: nobody waits for them again; they count once they are there. */
let slow = false;
let limits: Promise<{ pictures: number; others: number }> | undefined;
/** Bytes that have to go although no share is full: the disk was. */
let owed = 0;
/** Files go for refused writes now: one that is refused meanwhile adds what it needs, and waits for the same end. */
let clearing: Promise<void> | undefined;
let cleared = 0; // raised each time kept files were taken off the disk
let tidying = false;
let era = 0; // raised by forgetFiles: what was under way then keeps nothing

const isPicture = (mime: string): boolean => mime.startsWith('image/');

/** Reads the facts once per start. False: not a phone app, or the storage did not answer – then nothing is read or kept. */
export async function filesReady(): Promise<boolean> {
  if (!onPhoneLink()) return false;
  if (known || slow) return known;
  const from = era;
  reading ??= idbEntries(FACTS).then((all) => {
    if (from !== era) return known;
    slow = false;
    for (const [key, value] of all) if (usable(value)) {
      const id = key.slice(FACTS.length);
      rows.set(id, value);
      if (value.of && !copies.has(value.of)) copies.set(value.of, id);
    }
    known = true;
    tidySoon();
    return true;
  }, () => { if (from === era) { reading = undefined; slow = false; } return false; });
  const answer = await within(reading);
  if (answer === SILENT && from === era) slow = !known;
  return answer === true;
}

/** True when this phone holds the file (as far as the facts are read: await filesReady() first). */
export const holdsFile = (id: string): boolean => rows.has(id);

/** A view gives up on slow storage, but background reconciliation needs its real answer. */
export const factsRead = async (): Promise<boolean> => (await filesReady()) || !!(await reading);
export const holdsLate = async (id: string): Promise<boolean> => (await factsRead()) && rows.has(id);

/** Each file kept from now on is named to `listener` once it is on the disk. Returns the way out. */
export function onFileKept(listener: (id: string) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * The file as this phone keeps it, or undefined: it is not here, its bytes are lost, or the storage is slow – then `late`
 * hears the file when it comes after all. Asking for it is a use: it keeps the file from going.
 */
export async function keptFile(id: string, late?: (blob: Blob) => void): Promise<Blob | undefined> {
  if (!onPhoneLink()) return undefined;
  const ready = await filesReady();
  const asked = look(id);
  const found = ready ? await within(asked) : SILENT;
  if (found !== SILENT) return found;
  if (looks.get(id) === asked) looks.delete(id); // whoever asks from now on tries anew
  if (late) void asked.then((blob) => { if (blob) late(blob); });
  return undefined;
}

function look(id: string): Promise<Blob | undefined> {
  let running = looks.get(id);
  if (!running) {
    running = find(id).catch(() => undefined).finally(() => { if (looks.get(id) === running) looks.delete(id); });
    looks.set(id, running);
  }
  return running;
}

/** Reads a kept file, however long the storage takes. */
async function find(id: string): Promise<Blob | undefined> {
  if (!known && !(await reading)) return undefined;
  const row = rows.get(id);
  if (!row) return undefined;
  const underWay = writing.get(id);
  if (underWay) return underWay;
  const found = await idbGet<unknown>(BYTES + id);
  if (rows.get(id) !== row) return undefined;
  const blob = found instanceof Blob && found.size === row.bytes ? await readable(found) : undefined;
  if (rows.get(id) !== row) return undefined;
  // The row can outlive its bytes (a phone that cleared part of the storage): then the file is loaded and kept anew.
  if (!blob) { void dropFiles([id]); return undefined; }
  used(id, row);
  return blob;
}

function used(id: string, row: Facts): void {
  const now = parts.now();
  if (now - row.at < USED_EVERY_MS) return;
  row.at = now;
  saveFacts(id, row);
}

/** Writes the small row again, unless the file went meanwhile. */
function saveFacts(id: string, row: Facts): void {
  void serial(async () => { if (rows.get(id) === row) await idbSet(FACTS + id, row); }).catch(() => undefined);
}

/** False: this phone keeps no file of this size, so nobody loads one only for that. A disk that is full shows at the write. */
export const wouldKeep = async (bytes: number, mime: string): Promise<boolean> => (await filesReady()) && bytes <= Math.min(KEPT_FILE_MAX, (await shares())[isPicture(mime) ? 'pictures' : 'others'] / 4);

/** Keeps a file that was loaded, or sent from this phone. Never throws; the same file twice is written once. */
export async function keepFile(id: string, blob: Blob, more: { ref?: FileRef } = {}): Promise<void> {
  const from = era;
  if (!blob.size || !(await filesReady()) || from !== era) return;
  if (more.ref) rememberRef(more.ref);
  const had = rows.get(id);
  if (had?.bytes === blob.size) { used(id, had); return; }
  if (!(await wouldKeep(blob.size, blob.type)) || from !== era || rows.get(id) !== had) return;
  let waiting = blob.size;
  for (const other of writing.values()) waiting += other.size;
  if (waiting > WAITING_MAX) return;
  const of = [...copies].find(([, copy]) => copy === id)?.[0];
  const row: Facts = { bytes: blob.size, picture: isPicture(blob.type), at: parts.now(), ...(had?.lines ? { lines: had.lines } : {}), ...(of ? { of } : {}) };
  rows.set(id, row);
  writing.set(id, blob);
  let kept = false;
  await serial(async () => {
    if (rows.get(id) !== row) return; // it went while it waited
    const ref = refs.get(row.of ?? id);
    try {
      await idbPut([[BYTES + id, blob], [FACTS + id, row], ...(ref ? [[REF + id, ref] as const] : [])]);
      kept = true;
    } catch (error) {
      if (rows.get(id) === row) { if (had) rows.set(id, had); else rows.delete(id); }
      // A full disk: some of the longest not opened go when the page is idle, and the next file finds room.
      if (isFull(error)) { owed = Math.max(owed, blob.size * 2); limits = undefined; }
    }
  });
  if (writing.get(id) === blob) writing.delete(id);
  if (kept && rows.get(id) === row) for (const listener of [...listeners]) listener(id);
  tidySoon();
}

/** What files.get says of a file: kept beside the bytes, so the file opens under its name without a connection. */
export function rememberRef(ref: FileRef): void {
  if (!onPhoneLink()) return;
  const same = JSON.stringify(refs.get(ref.id)) === JSON.stringify(ref);
  refs.delete(ref.id);
  refs.set(ref.id, ref);
  if (refs.size > 200) refs.delete(refs.keys().next().value!);
  if (!same) saveRef(ref, false);
}

/** What a chat line says of a file: it stands in only where files.get was never asked. */
export function rememberFromLine(ref: FileRef): void {
  if (!refs.has(ref.id)) saveRef(ref, true);
}

function saveRef(ref: FileRef, onlyNew: boolean): void {
  for (const id of keptFor(ref.id)) {
    const row = rows.get(id)!;
    if ((row.of ?? id) !== ref.id) continue;
    void serial(async () => {
      if (rows.get(id) !== row || (onlyNew && await idbGet(REF + id))) return;
      await idbSet(REF + id, ref);
    }).catch(() => undefined);
  }
}

/** What files.get or a chat line said of a file this phone holds, itself or as its light copy. When it returns nothing, `late`
 *  hears the storage's own answer as soon as there is one: the file's facts, or undefined – nothing is kept of it. */
export async function keptRef(id: string, late: (ref: FileRef | undefined) => void = () => undefined): Promise<FileRef | undefined> {
  const ready = await filesReady();
  const asked = findRef(id).catch(() => undefined);
  const found = ready ? await within(asked) : SILENT;
  if (found && found !== SILENT) return found;
  void asked.then(late);
  return undefined;
}

async function findRef(id: string): Promise<FileRef | undefined> {
  if (!known && !(await reading)) return undefined;
  for (const held of keptFor(id)) {
    const ref = refs.get(id) ?? await idbGet<FileRef>(REF + held);
    if (ref?.id === id) return ref;
  }
  return undefined;
}

/** `copy` is what is played for this video: kept, it stands for the video – without a connection, and when its chat line goes. */
export function rememberCopy(copy: string, video: string): void {
  if (!onPhoneLink() || copy === video) return;
  copies.set(video, copy);
  const row = rows.get(copy);
  if (!row || row.of) return;
  row.of = video;
  saveFacts(copy, row);
  const ref = refs.get(video);
  if (ref) saveRef(ref, false);
}

/** The kept files that stand for the file a chat line names: itself and, for a video, its light copy. */
export function keptFor(id: string): string[] {
  const copy = copies.get(id);
  return [id, ...(copy ? [copy] : [])].filter((held) => rows.has(held));
}
/** The file a chat line names for this kept one. */
export const namedAs = (id: string): string => rows.get(id)?.of ?? id;

/** These files leave this phone (a PC says they may not be read here, or their last line is gone). */
export async function dropFiles(ids: readonly string[]): Promise<boolean> {
  const mine = ids.filter((id) => rows.has(id));
  for (const id of ids) { rows.delete(id); refs.delete(id); }
  if (!mine.length) return true;
  return serial(async () => {
    // One that was kept anew while this waited stays.
    const gone = mine.filter((id) => !rows.has(id));
    await idbForget(gone.flatMap(keysOf));
    if (gone.length) cleared++;
    return true;
  }).catch(() => false);
}

// ------------------------------------------------------------------ the lines that name a file

/** A chat line names these files: they go when no line names them any more. */
export function fileNamed(id: string, lines: ReadonlyArray<readonly [line: string, chat: string]>): boolean {
  const row = rows.get(id);
  if (!row || lines.every(([line, chat]) => row.lines?.[line] === chat)) return false;
  row.lines = { ...row.lines, ...Object.fromEntries(lines) };
  saveFacts(id, row);
  return true;
}

/** The kept files no line was named for yet. */
export const filesWithoutLines = (): string[] => [...rows].filter(([, row]) => !row.lines).map(([id]) => id);

/** After factsRead: the links to check against a completed pull, including ones from an interrupted earlier start. */
export function* heldLines(): Generator<[string, string]> {
  for (const row of rows.values()) if (row.lines) yield* Object.entries(row.lines);
}

/** Lines or whole chats are gone, or a line names other files now (`gone`): a file no other line names leaves this phone. */
export async function linesGone(gone: (line: string, chat: string, file: string) => boolean): Promise<void> {
  if (!known && !(await factsRead())) return;
  const drop: string[] = [];
  for (const [id, row] of rows) {
    const lines = Object.entries(row.lines ?? {});
    const left = lines.filter(([line, chat]) => !gone(line, chat, row.of ?? id));
    if (left.length === lines.length) continue;
    if (!left.length) { drop.push(id); continue; }
    row.lines = Object.fromEntries(left);
    saveFacts(id, row);
  }
  await dropFiles(drop);
}

// ------------------------------------------------------------------ room

function shares(): Promise<{ pictures: number; others: number }> {
  limits ??= within(parts.grant()).then((grant) => {
    const most = (typeof grant === 'number' && grant > 0 ? grant : GRANT_UNKNOWN) * GRANT_PART;
    return { pictures: Math.min(PICTURES_SHARE, most), others: Math.min(OTHERS_SHARE, most) };
  });
  return limits;
}

/** Room for pictures nobody asked for yet: what is free without another one going. */
export async function pictureRoom(): Promise<number> {
  if (!(await filesReady())) return 0;
  const share = (await shares()).pictures;
  let held = 0;
  for (const row of rows.values()) if (row.picture) held += row.bytes;
  return Math.max(0, share - held);
}

/** The files that should go now, the longest not opened first; at most TIDY_FILES. */
async function overdue(): Promise<string[]> {
  const share = await shares();
  const now = parts.now();
  const oldest = [...rows].filter(([id]) => !writing.has(id)).sort((a, b) => a[1].at - b[1].at);
  const over = { pictures: -share.pictures, others: -share.others };
  for (const row of rows.values()) over[row.picture ? 'pictures' : 'others'] += row.bytes;
  const out = new Set<string>();
  const take = (picture: boolean, wanted: (row: Facts) => boolean) => {
    for (const [id, row] of oldest) {
      if (out.size >= TIDY_FILES) return;
      if (row.picture !== picture || out.has(id) || !wanted(row)) continue;
      out.add(id);
      over[picture ? 'pictures' : 'others'] -= row.bytes;
      owed = Math.max(0, owed - row.bytes);
    }
  };
  // The big ones first when the disk is full: a voice message costs as much as fifty pictures.
  take(false, (row) => over.others > 0 || owed > 0 || now - row.at > UNUSED_MS);
  take(true, (row) => over.pictures > 0 || owed > 0 || now - row.at > UNUSED_MS);
  if (out.size < TIDY_FILES) owed = 0; // all that could go does: what is kept next is not made to pay for it
  return [...out];
}

/** Cleans a little in the next idle moment, and goes on in the one after as long as something is over. */
function tidySoon(): void {
  if (tidying) return;
  tidying = true;
  const from = era;
  parts.idle(() => {
    void overdue()
      .then(async (ids) => (from === era && ids.length ? (await dropFiles(ids)) && ids.length === TIDY_FILES : false))
      .catch(() => false)
      .then((more) => { tidying = false; if (more) tidySoon(); });
  });
}

/**
 * A full disk refused something that exists only on this phone (idb.ts): as much as that needs goes now, not in an idle moment.
 * True when files went since then, whoever took them. Their number would not say it: a new one may have come meanwhile.
 */
async function makeRoom(bytes: number): Promise<boolean> {
  const before = cleared;
  await within(clearFor(bytes), ROOM_WAIT_MS);
  return cleared !== before;
}

async function clearFor(bytes: number): Promise<void> {
  if (!(await factsRead())) return;
  owed = clearing ? owed + bytes : Math.max(owed, bytes + SPARE_ROOM);
  limits = undefined; // what the storage grants may be less now
  await (clearing ??= clearOwed());
  await serial(async () => undefined); // what the idle cleaning, or room for another write, took meanwhile is off the disk too
}
async function clearOwed(): Promise<void> {
  try {
    let ids: string[];
    do ids = await overdue(); while (ids.length && (await dropFiles(ids)) && owed > 0);
  } finally { clearing = undefined; }
}
onFullDisk(makeRoom);

// ------------------------------------------------------------------ what was fetched ahead

/** A new start does not reset the count. Throw on storage failure rather than overwrite the real count. */
export async function savedAhead(): Promise<Ahead | undefined> {
  const found = await idbGet<Partial<Ahead>>(AHEAD);
  return found && [found.since, found.files, found.bytes].every(Number.isFinite) ? (found as Ahead) : undefined;
}

/** Throws when the storage does not take it (a full disk) or gives no answer for ROOM_WAIT_MS: the queue then goes on. */
export async function saveAhead(count: Ahead): Promise<void> {
  const from = era;
  await serial(async () => { if (from === era && (await within(idbSet(AHEAD, { ...count }), ROOM_WAIT_MS)) === SILENT) throw new Error('the storage does not answer'); });
}

/** Everything goes (this device was removed from its company). */
export async function forgetFiles(allowed?: () => boolean): Promise<void> {
  era++;
  rows.clear();
  refs.clear();
  copies.clear();
  writing.clear();
  owed = 0;
  known = true;
  slow = false;
  const clear = () => idbForget([], [BYTES, FACTS, REF, AHEAD], allowed);
  await clear().catch(() => undefined);
  await serial(clear); // a write that was already under way
}

/** Tests only: a new start of the app, on the same storage. */
export function restartFileStore(next: Partial<FileStoreParts> = {}): void {
  era++;
  parts = { ...pageParts, ...next };
  rows = new Map();
  for (const store of [refs, copies, writing, looks, listeners]) store.clear();
  serial = serialQueue();
  reading = undefined;
  known = false;
  slow = false;
  limits = undefined;
  owed = 0;
  clearing = undefined;
  tidying = false;
}
