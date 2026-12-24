// Tiny IndexedDB key/value store shared by the PWA page, the desktop window and the service worker.
// Owns: the 'workforce-pwa' database with one 'kv' object store – this device's one store (in a phone app the units of
// its window, units.ts: 'unit:<kind>/<key>' and 'units.seen', which the page reads – local-page.ts; device-copy.ts: the app
// snapshot 'offline' and, in a browser, each chat's newest lines 'chat-lines:<id>') and the page's one
// outbox (lib/outbox.ts: chat lines, feedback reports, dictation pieces not yet on a PC) keep their own keys in it, the
// profile pictures shown here theirs ('picture:<file id>', kept-pictures.ts) – and
// (F07) the record widget's unsent takes ('take:<draftKey>', at most TAKE_MAX_BYTES each).
// Never: stores tokens or the vault's secrets (the device token lives in localStorage 'wf.token' only; a chat line that
// waits for a PC is kept as the person wrote it, a pasted key included, until a PC has it), or
// keeps a take after it was sent, retaken or discarded – or deletes one before (24.12.2026): it is the only copy.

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

/**
 * Every row here is a take nobody sent yet: what was sent, retaken or discarded is dropped at once. So no age and no size
 * deletes one (24.12.2026: takes older than a week used to go, and with them the only copy of a recording).
 */
const TAKE_PREFIX = 'take:';
/** A larger take is not copied into the store (it stays in memory only): no multi-GB copies. */
export const TAKE_MAX_BYTES = 500 * 1024 * 1024;

// Take writes run one after another, so a quick Retake or Send never races the save before it.
const serial = serialQueue();

/** Takes this device could not store, with the reason in words: they wait in memory until sent, dropped or stored. */
const unkept = new Map<string, { take: StoredTake; why: string }>();

function whyNot(error: unknown): string {
  return (error as { name?: unknown } | null)?.name === 'QuotaExceededError'
    ? 'This device has no room left for this recording, so it stays only until Autark closes.'
    : 'This device could not save this recording, so it stays only until Autark closes.';
}

/** Why the take under `key` is not stored on this device, for the person; null when it is, or when there is none. */
export function whyUnkept(key: string): string | null {
  return unkept.get(key)?.why ?? null;
}

/**
 * Keeps a take under its widget's draft key. One above TAKE_MAX_BYTES, or one that a full or blocked storage refuses,
 * waits in memory instead (whyUnkept says so); what was stored under the key before stays as it was.
 */
export function saveTake(key: string, take: StoredTake): Promise<void> {
  return serial(async () => {
    if (take.blob.size > TAKE_MAX_BYTES) {
      unkept.set(key, { take, why: 'This recording is too large to save on this device, so it stays only until Autark closes.' });
      return;
    }
    try {
      await idbSet(TAKE_PREFIX + key, take);
      unkept.delete(key);
    } catch (error) {
      unkept.set(key, { take, why: whyNot(error) });
    }
  });
}

export function loadTake(key: string): Promise<StoredTake | undefined> {
  return serial(async () => {
    const value = unkept.get(key)?.take ?? await idbGet<StoredTake>(TAKE_PREFIX + key);
    return value && value.blob.size > 0 ? value : undefined;
  }).catch(() => undefined);
}

/** The take was sent, retaken or discarded: only then it goes. */
export function dropTake(key: string): Promise<void> {
  unkept.delete(key); // at once: the next take must not show this one's reason
  return serial(async () => {
    unkept.delete(key); // a save that waited before this one
    await idbDelete(TAKE_PREFIX + key);
  }).catch(() => undefined);
}
