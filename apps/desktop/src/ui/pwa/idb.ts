// Tiny IndexedDB key/value store shared by the PWA page, the desktop window and the service worker.
// Owns: the 'workforce-pwa' database with one 'kv' object store – this device's one store (in a phone app the units of
// its window, units.ts: 'unit:<kind>/<key>' and 'units.pos', and its first screen, first-screen.ts: 'first:list' and
// 'first:chat/<id>', which the page reads – local-page.ts; device-copy.ts: the app
// snapshot 'offline' and, in a browser, each chat's newest lines 'chat-lines:<id>') and the page's one
// outbox (lib/outbox.ts: chat lines, feedback reports, dictation pieces not yet on a PC) keep their own keys in it, the
// profile pictures shown here theirs ('picture:<file id>', kept-pictures.ts) – and
// (F07) the record widget's unsent takes ('take:<draftKey>', at most TAKE_MAX_BYTES each, swept once older than
// TAKE_MAX_AGE_MS).
// Never: stores tokens or the vault's secrets (the device token lives in localStorage 'wf.token' only; a chat line that
// waits for a PC is kept as the person wrote it, a pasted key included, until a PC has it), or
// keeps a take after it was sent, retaken or discarded.

import { serialQueue } from '../../shared/serial.ts';

const DB_NAME = 'workforce-pwa';
const STORE = 'kv';

/**
 * The one connection, kept open (24.12.2026, a fast start on the phone: a connection of its own for every call was the bigger part
 * of a small read), with the factory it came from. It goes when another page needs the database (a newer version, a removal),
 * when the system drops it (a phone app in the background) and after anything that failed on it: the next call opens a new one.
 */
let kept: { from: IDBFactory; db: Promise<IDBDatabase> } | undefined;

function open(): Promise<IDBDatabase> {
  const from = indexedDB;
  if (kept?.from === from) return kept.db;
  const mine = {
    from,
    db: new Promise<IDBDatabase>((resolve, reject) => {
      const req = from.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { gone(); db.close(); };
        db.onclose = gone;
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    }),
  };
  const gone = () => { if (kept === mine) kept = undefined; };
  kept = mine;
  mine.db.catch(gone);
  return mine.db;
}

/**
 * A phone that suspends the app may cut its connection without a word (WebKit), and a write begun on it would be lost: none
 * outlives a change between on screen and away. What runs on it still ends (close waits for it); the next call opens a new one.
 */
function letGo(): void {
  const was = kept;
  kept = undefined;
  was?.db.then((db) => db.close(), () => undefined);
}
if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', letGo);

/**
 * One transaction. A connection that turned out to be gone is replaced once: a read is simply asked again; a write only when it had
 * not begun – one that broke off is its caller's to repeat, else it could land over a newer one.
 */
async function transact<T>(mode: IDBTransactionMode, work: (tx: IDBTransaction, done: (value: T) => void, failed: (error: unknown) => void) => void): Promise<T> {
  for (let again = false; ; again = true) {
    const used = open();
    const db = await used;
    let begun = false;
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        begun = true;
        work(tx, resolve, reject);
      });
    } catch (error) {
      if (kept?.db === used) kept = undefined;
      db.close();
      if (again || (begun && mode === 'readwrite')) throw error;
    }
  }
}

export function idbGet<T>(key: string): Promise<T | undefined> {
  return transact<T | undefined>('readonly', (tx, done, failed) => {
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => done(req.result as T | undefined);
    req.onerror = () => failed(req.error);
  });
}

/** The values of several keys, in their order (undefined: none), from one transaction. */
export function idbPick(keys: readonly string[]): Promise<unknown[]> {
  if (!keys.length) return Promise.resolve([]);
  return transact<unknown[]>('readonly', (tx, done, failed) => {
    const store = tx.objectStore(STORE);
    const values: unknown[] = new Array(keys.length);
    let left = keys.length;
    keys.forEach((key, index) => {
      const req = store.get(key);
      req.onsuccess = () => { values[index] = req.result; left -= 1; if (!left) done(values); };
      req.onerror = () => failed(req.error);
    });
  });
}

/** One readwrite transaction; resolves when it committed. */
function write(change: (store: IDBObjectStore) => void): Promise<void> {
  return transact<void>('readwrite', (tx, done, failed) => {
    change(tx.objectStore(STORE));
    tx.oncomplete = () => done();
    tx.onerror = () => failed(tx.error);
    tx.onabort = () => failed(tx.error); // e.g. the quota is full
  });
}

export function idbSet(key: string, value: unknown): Promise<void> {
  return write((store) => { store.put(value, key); });
}

/** Several rows in one transaction: all of them or none (undefined: the row goes). */
export function idbPut(rows: ReadonlyArray<readonly [string, unknown]>): Promise<void> {
  if (!rows.length) return Promise.resolve();
  return write((store) => { for (const [key, value] of rows) if (value === undefined) store.delete(key); else store.put(value, key); });
}

export function idbDelete(key: string): Promise<void> {
  return write((store) => { store.delete(key); });
}

/**
 * Every entry under `prefix` as [key, value]. getAll/getAllKeys read the whole range in one step: a cursor pass needs one
 * round trip per row, which on a phone with thousands of stored chat lines is what keeps the chat empty at start (16.12.2026).
 * `count`: at most that many, in the order of their keys, from the one that follows `after` – a big range in parts, so that a tap
 * never waits for all of it.
 */
export function idbEntries(prefix: string, after?: string, count?: number): Promise<Array<[string, unknown]>> {
  return transact<Array<[string, unknown]>>('readonly', (tx, done, failed) => {
    const range = IDBKeyRange.bound(after ?? prefix, `${prefix}\uffff`, after !== undefined);
    const store = tx.objectStore(STORE);
    const keys = store.getAllKeys(range, count);
    const values = store.getAll(range, count);
    values.onsuccess = () => done(keys.result.map((key, index) => [String(key), values.result[index]]));
    values.onerror = () => failed(values.error);
    keys.onerror = () => failed(keys.error);
  });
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

/** These rows and every one under these prefixes go in one transaction: all of them or none (pairing.ts). */
export function idbForget(keys: readonly string[], prefixes: readonly string[]): Promise<void> {
  return write((store) => {
    for (const key of keys) store.delete(key);
    for (const prefix of prefixes) store.delete(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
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
    await idbSet(TAKE_PREFIX + key, take);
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
