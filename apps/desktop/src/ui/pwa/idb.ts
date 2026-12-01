// Tiny IndexedDB key/value store shared by the PWA page, the desktop window and the service worker.
// Owns: the 'workforce-pwa' database with one 'kv' object store: offline snapshots and (F07) the
// record widget's unsent takes ('take:<draftKey>', at most TAKE_MAX_BYTES each, swept once older
// than TAKE_MAX_AGE_MS).
// Never: stores tokens or secrets (the device token lives in localStorage 'wf.token' only), or
// keeps a take after it was sent, retaken or discarded.

import { platform } from '../lib/platform.ts';
import { memoryOnly, offlineStorageReady } from './wipe-marker.ts';

let wiping = false;
let epoch = 0;
export function setPageWipe(active: boolean): void { wiping = active; if (active) epoch++; }
const steady = (): boolean => !wiping && !/(?:^#|&)(?:token|pair)=/.test(typeof location === 'undefined' ? '' : location.hash);
export function pageStoreReady(): boolean {
  if (platform === 'desktop') return true;
  try { return steady() && offlineStorageReady(localStorage); } catch { return false; }
}
/** A line may go or wait here: kept on this device – or, where the PC names no account, in this page's memory only. */
export function pageSendReady(): boolean {
  if (pageStoreReady()) return true;
  try { return steady() && memoryOnly(localStorage); } catch { return false; }
}

const DB_NAME = 'workforce-pwa';
const STORE = 'kv';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    let abandoned = false;
    const fail = (error: unknown) => {
      clearTimeout(timer);
      abandoned = true;
      reject(error);
    };
    const timer = setTimeout(() => fail(new Error('Opening the offline store timed out')), 4000);
    req.onblocked = () => fail(new Error('Opening the offline store is blocked'));
    req.onupgradeneeded = () => {
      if (abandoned) { req.transaction?.abort(); return; }
      req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => {
      clearTimeout(timer);
      const db = req.result;
      if (abandoned) { db.close(); return; }
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => fail(req.error);
  });
}

export async function idbGet<T>(key: string): Promise<T | undefined> {
  if (!pageStoreReady()) return undefined;
  const before = epoch;
  const db = await open();
  try {
    if (epoch !== before || !pageStoreReady()) return undefined;
    const value = await new Promise<T | undefined>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error);
    });
    return epoch === before && pageStoreReady() ? value : undefined;
  } finally {
    db.close();
  }
}

/** One readwrite transaction; resolves when it committed. */
async function write(change: (store: IDBObjectStore) => void, clearing = false): Promise<void> {
  if (!clearing && !pageStoreReady()) return;
  const before = epoch;
  const db = await open();
  try {
    if (!clearing && (epoch !== before || !pageStoreReady())) return;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      change(tx.objectStore(STORE));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error); // e.g. the quota is full
    });
  } finally {
    db.close();
  }
}

export function idbSet(key: string, value: unknown): Promise<void> {
  return write((store) => { store.put(value, key); });
}

export function idbDelete(key: string): Promise<void> {
  return write((store) => { store.delete(key); });
}

/** FCMX0UP4 C: every entry of the store – the copy, the outbox ('chat-out:*'), unsent takes, the For-you snapshot. */
export function idbClear(): Promise<void> {
  // A page without IndexedDB holds nothing here: clearing is done. Present but failing (blocked, timed out) still rejects.
  if (typeof indexedDB === 'undefined') return Promise.resolve();
  return write((store) => { store.clear(); }, true);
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

/** Key of the last "For you" list snapshot ({ at, items: TaskView[] }). */
export const TODO_SNAPSHOT_KEY = 'todos';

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
 * sweep – on every save and load of a take and whenever a For-you list mounts (sweepTakes).
 */
export const TAKE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** A larger take is not copied into the store (it stays in memory only): no multi-GB copies. */
export const TAKE_MAX_BYTES = 500 * 1024 * 1024;

export function isStaleTake(value: unknown, now: number): boolean {
  const at = (value as { at?: unknown } | null)?.at;
  return typeof at !== 'number' || now - at > TAKE_MAX_AGE_MS;
}

// Take writes run one after another, so a quick Retake or Send never races the save before it.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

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
