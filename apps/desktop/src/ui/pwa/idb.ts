// Tiny IndexedDB key/value store shared by the PWA page, the desktop window and the service worker.
// Owns: the 'workforce-pwa' database with one 'kv' object store – this device's one store (in a phone app the units of
// its window, units.ts: 'unit:<kind>/<key>' and 'units.seen', which the page reads – local-page.ts; device-copy.ts: the app
// snapshot 'offline-scoped' and, in a browser, each chat's newest lines 'chat-lines:<id>') and the page's one
// outbox (lib/outbox.ts: chat lines, feedback reports, dictation pieces not yet on a PC) keep their own keys in it, the
// profile pictures shown here theirs ('picture:<file id>', kept-pictures.ts) – and
// (F07) the record widget's unsent takes ('take:<draftKey>', at most TAKE_MAX_BYTES each; 'take-older:<draftKey>|<at>:<id>' one
// that a newer take of the same draft found there).
// Never: stores tokens or the vault's secrets (the device token lives in localStorage 'wf.token' only; a chat line that
// waits for a PC is kept as the person wrote it, a pasted key included, until a PC has it), or
// keeps a take after it was sent, retaken or discarded – or deletes one before (24.12.2026): it is the only copy.

import { newId } from '../../shared/ids.ts';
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

/** The time orders takes. It identifies one only on older devices' rows that have no id. */
export interface TakeRef {
  id?: string;
  at: number;
}

/** A record widget's take that was not sent yet ("Resume unsent recording"). */
export interface StoredTake extends TakeRef {
  blob: Blob;
  mime: string;
  seconds: number;
}

/** One id per capture, before either storage or playback sees it. Two windows can stop in the same millisecond. */
export function newTake(blob: Blob, mime: string, seconds: number, at = Date.now()) {
  return { blob, mime, seconds, at, id: newId('rec', at) };
}

export function sameTake(a: TakeRef, b: TakeRef): boolean {
  return a.id === b.id && (a.id !== undefined || a.at === b.at);
}

/**
 * Every row here is a take nobody sent yet: what was sent, retaken or discarded is dropped at once. So no age and no size
 * deletes one (24.12.2026: takes older than a week used to go, and with them the only copy of a recording).
 */
const TAKE_PREFIX = 'take:';
/** An unsent take a newer one of the same draft found under its key (a look that failed, a second window): offered next. */
const OLDER_PREFIX = 'take-older:';
const olderKey = (key: string, take: TakeRef) => `${OLDER_PREFIX}${key}|${take.at}${take.id ? ':' + take.id : ''}`;
/** A larger take is not copied into the store (it stays in memory only): no multi-GB copies. */
export const TAKE_MAX_BYTES = 500 * 1024 * 1024;

// Take writes run one after another, so a quick Retake or Send never races the save before it.
const serial = serialQueue();

/** Takes this device could not store, each with the reason in words: they wait in memory until sent, dropped or stored. */
const unkept = new Map<string, Array<{ take: StoredTake; why: string }>>();
function forgetUnkept(key: string, take: TakeRef): void {
  const left = (unkept.get(key) ?? []).filter((entry) => !sameTake(entry.take, take));
  if (left.length) unkept.set(key, left); else unkept.delete(key);
}
function wait(key: string, take: StoredTake, why: string): string {
  forgetUnkept(key, take);
  unkept.set(key, [...(unkept.get(key) ?? []), { take, why }]);
  return why;
}

function whyNot(error: unknown): string {
  return (error as { name?: unknown } | null)?.name === 'QuotaExceededError'
    ? 'This device has no room left for this recording, so it stays only until Autark closes.'
    : 'This device could not save this recording, so it stays only until Autark closes.';
}

/** Why this take is not stored on this device, for the person; null when it is, or when there is none. */
export function whyUnkept(key: string, take: TakeRef): string | null {
  return unkept.get(key)?.find((entry) => sameTake(entry.take, take))?.why ?? null;
}

/**
 * Keeps a take under its widget's draft key. One above TAKE_MAX_BYTES, or one that a full or blocked storage refuses,
 * waits in memory instead: the answer is why, in words (null: stored). Another take under the key was never sent: it steps
 * aside, or stays. Retake replaces only the named take, in the same transaction: until it commits the original stays.
 */
export function saveTake(key: string, take: ReturnType<typeof newTake>, replaces?: TakeRef): Promise<string | null> {
  return serial(async () => {
    if (!take.blob.size) return null;
    if (take.blob.size > TAKE_MAX_BYTES) {
      return wait(key, take, 'This recording is too large to save on this device, so it stays only until Autark closes.');
    }
    try {
      await write((store) => {
        const had = store.get(TAKE_PREFIX + key);
        had.onsuccess = () => {
          const old = had.result as StoredTake | undefined;
          if (old?.blob.size && !sameTake(old, take) && !(replaces && sameTake(old, replaces))) {
            store.put(old, olderKey(key, old));
          }
          store.put(take, TAKE_PREFIX + key);
          if (replaces) store.delete(olderKey(key, replaces)); // another window may already have moved it
        };
      });
      forgetUnkept(key, take);
      if (replaces) forgetUnkept(key, replaces);
      return null;
    } catch (error) {
      return wait(key, take, whyNot(error));
    }
  });
}

/** One take that stepped aside gets its place under the key back; one another window stored there meanwhile stays and is it. */
async function olderTake(key: string): Promise<StoredTake | undefined> {
  let found: StoredTake | undefined;
  await write((store) => {
    const there = store.get(TAKE_PREFIX + key);
    there.onsuccess = () => {
      found = there.result as StoredTake | undefined;
      if (found && found.blob.size > 0) return;
      found = undefined;
      const older = `${OLDER_PREFIX}${key}|`;
      const req = store.openCursor(IDBKeyRange.bound(older, `${older}￿`));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        found = cursor.value as StoredTake;
        store.put(found, TAKE_PREFIX + key);
        cursor.delete();
      };
    };
  });
  return found;
}

/**
 * The take that waits under the key: the newest of the stored one and those only in memory. Once it is sent or dropped the
 * next look offers another, at last those that stepped aside (the oldest of them first).
 */
export function loadTake(key: string): Promise<StoredTake | undefined> {
  return serial(async () => {
    const value = await idbGet<StoredTake>(TAKE_PREFIX + key).catch(() => undefined); // no store: what is in memory waits still
    const row = value && value.blob.size > 0 ? value : undefined;
    const waiting = unkept.get(key)?.at(-1)?.take;
    if (waiting && !(row && row.at > waiting.at)) return waiting;
    return row ?? await olderTake(key);
  }).catch(() => undefined);
}

/**
 * This take was sent or discarded: only then it goes, and it alone. The row under the key
 * may be another window's by now (this one stepped aside), and that one nobody sent yet.
 */
export function dropTake(key: string, take: TakeRef): Promise<void> {
  forgetUnkept(key, take); // at once: a look right after must not offer it
  return serial(async () => {
    forgetUnkept(key, take); // a save that waited before this one
    await write((store) => {
      const row = store.get(TAKE_PREFIX + key);
      row.onsuccess = () => { if (row.result && sameTake(row.result, take)) store.delete(TAKE_PREFIX + key); };
      store.delete(olderKey(key, take));
    });
  }).catch(() => undefined);
}

/** A full draft is last-writer-wins across windows. Keep its attached take independently
 * until the particular message is confirmed (or the chip is explicitly removed).
 * The same bytes in two chats, or recorded twice, are not the same capture. */
export interface AttachedTake extends TakeRef { fileId: string }
const attachedPrefix = (key: string) => 'take-attached:' + key + '|';
const attachedKey = (key: string, take: AttachedTake) => attachedPrefix(key) + (take.id ?? take.at);
interface Backup { take: StoredTake; fileId: string }

export function keepAttached(key: string, take: StoredTake, fileId: string): Promise<void> {
  return serial(async () => {
    await write((store) => {
      const row = store.get(TAKE_PREFIX + key);
      store.put({ take, fileId }, attachedKey(key, { ...take, fileId }));
      store.delete(olderKey(key, take));
      row.onsuccess = () => {
        if (row.result && sameTake(row.result, take)) store.delete(TAKE_PREFIX + key);
      };
    });
    forgetUnkept(key, take);
  });
}

/** Reconnect chips to their local capture ids on restart. A backup whose chip was
 * overwritten becomes a normal resumable take again, in one transaction. */
export function recoverAttached(key: string, inDraft: (ref: AttachedTake) => boolean): Promise<void> {
  return serial(async () => {
    await write((store) => {
      const prefix = attachedPrefix(key);
      const current = store.get(TAKE_PREFIX + key);
      const rows = store.openCursor(IDBKeyRange.bound(prefix, prefix + '\uffff'));
      const missing: Backup[] = [];
      rows.onsuccess = () => {
        const cursor = rows.result;
        if (cursor) {
          missing.push(cursor.value);
          cursor.continue();
          return;
        }
        if (!missing.length) return;
        // A message held on this device is not a lost draft. Leave its backup for confirmation.
        const lines = store.openCursor(IDBKeyRange.bound('chat:', 'chat:\uffff'));
        lines.onsuccess = () => {
          const line = lines.result;
          if (line) {
            if (line.value?.recordKey === key && Array.isArray(line.value.recordings)) {
              for (const ref of line.value.recordings) {
                const index = missing.findIndex((entry) => entry.fileId === ref.fileId && sameTake(entry.take, ref));
                if (index >= 0) missing.splice(index, 1);
              }
            }
            line.continue();
            return;
          }
          // A newer chip can have the same file id as the queued message. Only
          // match it after excluding every capture still in the outbox.
          const lost = missing.filter(({ take, fileId }) => !inDraft({ id: take.id, at: take.at, fileId }));
          if (current.result || !lost.length) return;
          const { take, fileId } = lost[0];
          store.put(take, TAKE_PREFIX + key);
          store.delete(attachedKey(key, { ...take, fileId }));
        };
      };
    });
  }).catch(() => undefined); // nothing is removed on an aborted transaction
}

export function forgetAttached(key: string, ref: AttachedTake): Promise<void> {
  return serial(async () => {
    await write((store) => {
      const name = attachedKey(key, ref);
      const row = store.get(name);
      row.onsuccess = () => {
        const entry = row.result as Backup | undefined;
        if (entry?.fileId === ref.fileId && sameTake(entry.take, ref)) store.delete(name);
      };
    });
  }).catch(() => undefined);
}
