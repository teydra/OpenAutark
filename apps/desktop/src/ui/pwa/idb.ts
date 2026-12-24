// Tiny IndexedDB key/value store shared by the PWA page, the desktop window and the service worker.
// Owns: the 'workforce-pwa' database with one 'kv' object store – this device's one store (in a phone app the units of
// its window, units.ts: 'unit:<kind>/<key>' and 'units.seen', which the page reads – local-page.ts; device-copy.ts: the app
// snapshot 'offline' and, in a browser, each chat's newest lines 'chat-lines:<id>') and the page's one
// outbox (lib/outbox.ts: chat lines, feedback reports, dictation pieces not yet on a PC) keep their own keys in it, the
// profile pictures shown here theirs ('picture:<file id>', kept-pictures.ts), in a phone app the files of its chats theirs
// ('file:<file id>', 'file-facts:<file id>', 'file-ref:<file id>', 'file-ahead', kept-files.ts) – and
// (F07) the record widget's unsent takes ('take:<draftKey>', at most TAKE_MAX_BYTES each, swept once older than
// TAKE_MAX_AGE_MS).
// Never: stores tokens or the vault's secrets (the device token lives in localStorage 'wf.token' only; a chat line that
// waits for a PC is kept as the person wrote it, a pasted key included, until a PC has it), or
// keeps a take after it was sent, retaken or discarded.

import { serialQueue } from '../../shared/serial.ts';

const DB_NAME = 'workforce-pwa';
const STORE = 'kv';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

/** One readwrite transaction; resolves when it committed. */
async function write(change: (store: IDBObjectStore) => void): Promise<void> {
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      change(tx.objectStore(STORE));
      tx.oncomplete = () => resolve();
      // The request says what went wrong: the transaction itself names no reason before it ends.
      tx.onerror = (event) => reject((event.target as IDBRequest | null)?.error ?? tx.error);
      tx.onabort = () => reject(tx.error); // e.g. the quota is full
    });
  } finally {
    db.close();
  }
}

/** A write that failed for want of room. Some databases name no reason then, so none counts as full too. */
export const isFull = (error: unknown): boolean => !error || (error as { name?: string }).name === 'QuotaExceededError';

let makeRoom: (bytes: number) => Promise<boolean> = async () => false;
/** Who gives room on a full disk (kept-files.ts: files a PC can give again); its answer false: nothing could go. */
export function onFullDisk(give: (bytes: number) => Promise<boolean>): void { makeRoom = give; }

/** write() for what exists only on this device: on a full disk room is made for `bytes` and it is tried once more. */
async function writeOnly(bytes: number, change: (store: IDBObjectStore) => void): Promise<void> {
  try {
    await write(change);
  } catch (error) {
    if (!isFull(error) || !(await makeRoom(bytes))) throw error;
    await write(change);
  }
}

export function idbSet(key: string, value: unknown): Promise<void> {
  return write((store) => { store.put(value, key); });
}

/** idbSet for what exists only on this device: an unsent recording, a line or piece that waits for a PC. */
export function idbSetOnly(key: string, value: unknown): Promise<void> {
  return writeOnly(soundIn(value), (store) => { store.put(value, key); });
}

/** The bytes of sound in such a value: a recording or piece (`blob`), or what a waiting chat line was dictated with (`held`). */
function soundIn(value: unknown): number {
  const { blob, held } = (value ?? {}) as { blob?: unknown; held?: object };
  return [blob, ...Object.values(held ?? {})].reduce<number>((sum, part) => sum + (part instanceof Blob ? part.size : 0), 0);
}

export function idbDelete(key: string): Promise<void> {
  return write((store) => { store.delete(key); });
}

/** Several rows in one transaction: all of them are kept, or none (a disk that fills up between two leaves no half). */
export function idbSetAll(rows: ReadonlyArray<readonly [key: string, value: unknown]>): Promise<void> {
  return write((store) => {
    // A value the store cannot take throws here at once: without the abort the rows before it would stay.
    try { for (const [key, value] of rows) store.put(value, key); } catch (error) { store.transaction.abort(); throw error; }
  });
}

/** Deletes these rows in one transaction. */
export function idbDeleteAll(keys: readonly string[]): Promise<void> {
  return write((store) => { for (const key of keys) store.delete(key); });
}

/** Deletes every row under `prefix` without reading one (idbSweep reads each value, for files too much). */
export function idbClear(prefix: string): Promise<void> {
  return write((store) => { store.delete(IDBKeyRange.bound(prefix, `${prefix}\uffff`)); });
}

/**
 * Every entry under `prefix` as [key, value]. getAll/getAllKeys read the whole range in one step: a cursor pass needs one
 * round trip per row, which on a phone with thousands of stored chat lines is what keeps the chat empty at start (16.12.2026).
 */
export async function idbEntries(prefix: string): Promise<Array<[string, unknown]>> {
  const db = await open();
  try {
    return await new Promise<Array<[string, unknown]>>((resolve, reject) => {
      const range = IDBKeyRange.bound(prefix, `${prefix}￿`);
      const store = db.transaction(STORE, 'readonly').objectStore(STORE);
      const keys = store.getAllKeys(range);
      const values = store.getAll(range);
      values.onsuccess = () => resolve(keys.result.map((key, index) => [String(key), values.result[index]]));
      values.onerror = () => reject(values.error);
      keys.onerror = () => reject(keys.error);
    });
  } finally {
    db.close();
  }
}

/** Deletes the entries under `prefix` that `drop` picks (one cursor pass). */
export function idbSweep(prefix: string, drop: (value: unknown) => boolean): Promise<void> {
  return write((store) => {
    const req = store.openCursor(IDBKeyRange.bound(prefix, `${prefix}￿`));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      if (drop(cursor.value)) cursor.delete();
      cursor.continue();
    };
  });
}

// ------------------------------------------------------------------ unsent takes (F07)

/** A record widget's take that was not sent yet ("Resume unsent recording"). */
export interface StoredTake {
  blob: Blob;
  mime: string;
  seconds: number;
  /** When it was recorded (epoch ms). */
  at: number;
}

const TAKE_PREFIX = 'take:';
/**
 * Unsent takes hold the person's voice or face: one older than a week is deleted by the next
 * sweep – on every save and load of a take and at every start of the app (shell/Shell.tsx, sweepTakes).
 */
export const TAKE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** A larger take is not copied into the store (it stays in memory only): no multi-GB copies. */
export const TAKE_MAX_BYTES = 500 * 1024 * 1024;

export function isStaleTake(value: unknown, now: number): boolean {
  const at = (value as { at?: unknown } | null)?.at;
  return typeof at !== 'number' || now - at > TAKE_MAX_AGE_MS;
}

// Take writes run one after another, so a quick Retake or Send never races the save before it.
const serial = serialQueue();

const sweepStale = () => idbSweep(TAKE_PREFIX, (value) => isStaleTake(value, Date.now()));

/**
 * Keeps a take under its widget's draft key; storage that is blocked or full keeps nothing. A
 * take above TAKE_MAX_BYTES is not kept and clears the key, so no older take stands in for it.
 */
export function saveTake(key: string, take: StoredTake): Promise<void> {
  if (take.blob.size > TAKE_MAX_BYTES) return dropTake(key);
  return serial(async () => {
    await idbSetOnly(TAKE_PREFIX + key, take);
    await sweepStale();
  }).catch(() => undefined);
}

export function loadTake(key: string): Promise<StoredTake | undefined> {
  return serial(async () => {
    await sweepStale();
    const value = await idbGet<StoredTake>(TAKE_PREFIX + key);
    return value && value.blob instanceof Blob && value.blob.size > 0 ? value : undefined;
  }).catch(() => undefined);
}

/** Deletes the takes older than a week, also those whose widget never mounts again. */
export function sweepTakes(): Promise<void> {
  return serial(sweepStale).catch(() => undefined);
}

export function dropTake(key: string): Promise<void> {
  return serial(() => idbDelete(TAKE_PREFIX + key)).catch(() => undefined);
}
