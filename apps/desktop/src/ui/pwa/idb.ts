// Tiny IndexedDB key/value store shared by the PWA page, the desktop window and the service worker.
// Owns: the 'workforce-pwa' database with one 'kv' object store – this device's one store (in a phone app the units of
// its window, units.ts: 'unit:<kind>/<key>' and 'units.pos', and its first screen, first-screen.ts: 'first:list' and
// 'first:chat/<id>', which the page reads – local-page.ts; device-copy.ts: the app
// snapshot 'offline-bound-v2' and, in a browser, each chat's newest lines 'chat-lines:<id>') and the page's one
// outbox (lib/outbox.ts: chat lines, feedback reports, dictation pieces not yet on a PC) keep their own keys in it, the
// profile pictures shown here theirs ('picture:<file id>', kept-pictures.ts), in a phone app the files of its chats theirs
// ('file:<file id>', 'file-facts:<file id>', 'file-ref:<file id>', 'file-ahead', kept-files.ts), the ticks shown on the person's
// own lines theirs ('ticks:<chat id>', lib/kept-ticks.ts), a picture or file picked for a message until a PC has it its bytes
// ('picked/<scope>/<id>', lib/local-file-store.ts) – and
// (F07, takes.ts) the unsent takes ('take:<draftKey>', at most TAKE_MAX_BYTES each; 'take-older:<draftKey>|<at>:<id>' one
// that a newer take of the same draft found there; 'take-attached:<draftKey>|<id>' one that is a chip of the draft or of a line
// that waits, until the message is confirmed; 'take-line:<draftKey>|chat-v2:<draftKey>:<line>' which of them a waiting line sends, an index
// without words or files, complete for older lines once 'take-lines-indexed' is there). The composer's drafts not on a PC yet
// are 'draft-row-v2:<scope>:<chatRef>' (chat/composer/draft-fields.ts), one with a picked file is
// 'picked-draft-v2:<scope>/<chatRef>' beside its bytes (chat/composer/draft-store.ts). Two windows share all of it, so what
// depends on another row is read and written in one transaction (idbChange).
// Never: stores tokens or the vault's secrets (the device token lives in localStorage 'wf.token' only; a chat line that
// waits for a PC is kept as the person wrote it, a pasted key included, until a PC has it), or
// keeps a take after it was sent, retaken or discarded – or deletes one before (24.12.2026): it is the only copy.

import { indexLine, putOnly, unindexLine } from './take-rows.ts';
import type { Needs } from './take-rows.ts';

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

/** One readwrite transaction: all of `change` or nothing; resolves when it committed. */
export function write(change: (store: IDBObjectStore) => void): Promise<void> {
  return transact<void>('readwrite', (tx, done, failed) => {
    tx.oncomplete = () => done();
    // The request says what went wrong: the transaction itself names no reason before it ends.
    tx.onerror = (event) => failed((event.target as IDBRequest | null)?.error ?? tx.error);
    tx.onabort = () => failed(tx.error); // e.g. the quota is full
    // A value the store cannot take throws here at once: without the abort the rows before it would stay.
    try { change(tx.objectStore(STORE)); } catch (error) { failed(error); tx.abort(); }
  });
}

/** A write that failed for want of room. Some databases name no reason then, so none counts as full too. */
export const isFull = (error: unknown): boolean => !error || (error as { name?: string }).name === 'QuotaExceededError';

let makeRoom: (bytes: number) => Promise<boolean> = async () => false;
/** Who gives room on a full disk (kept-files.ts: files a PC can give again); its answer false: nothing could go. */
export function onFullDisk(give: (bytes: number) => Promise<boolean>): void { makeRoom = give; }

/** write() for what exists only on this device: on a full disk room is made for the sound `change` names, and it runs once more. */
export async function writeOnly(change: (store: IDBObjectStore, needs: Needs) => void): Promise<void> {
  let bytes = 0;
  const run = () => {
    bytes = 0;
    return write((store) => change(store, (more) => { bytes += more; }));
  };
  try {
    await run();
  } catch (error) {
    if (!isFull(error) || !(await makeRoom(bytes))) throw error;
    await run();
  }
}

/** Read related rows, then put (undefined: delete) or decline the change in the same transaction.
 * In particular, a draft acknowledgement cannot race another window's write.
 * What it puts exists only on this device, so a full disk makes room and `choose` is asked again, on the rows as they are then. */
export async function idbChange(keys: string[], choose: (rows: unknown[]) => Array<[string, unknown]> | undefined): Promise<boolean> {
  let changed = false;
  await writeOnly((store, needs) => {
    changed = false;
    const reads = keys.map((key) => store.get(key));
    reads[reads.length - 1].onsuccess = () => {
      const edits = choose(reads.map((read) => read.result));
      if (!edits) return;
      for (const [key, value] of edits) {
        if (value === undefined) store.delete(key);
        else putRow(store, key, value, needs);
      }
      changed = true;
    };
  });
  return changed;
}

/** One row. A chat line that waits brings the index of its recordings with it, whichever way it is written. */
function putRow(store: IDBObjectStore, key: string, value: unknown, needs: Needs): void {
  putOnly(store, value, key, needs);
  if (key.startsWith('chat:') || key.startsWith('chat-v2:')) indexLine(store, key, value, needs);
}

export function idbSet(key: string, value: unknown, allowed?: () => boolean): Promise<void> {
  return write((store) => { if (!allowed || allowed()) putRow(store, key, value, () => undefined); });
}

/** idbSet for what exists only on this device: an unsent recording, a line or piece that waits for a PC. */
export function idbSetOnly(key: string, value: unknown): Promise<void> {
  return writeOnly((store, needs) => putRow(store, key, value, needs));
}

export function idbDelete(key: string): Promise<void> {
  return write((store) => {
    if (key.startsWith('chat:') || key.startsWith('chat-v2:')) unindexLine(store, key);
    store.delete(key);
  });
}

/** Recheck a replaceable cache row at deletion, not on the earlier read that found it. */
export function idbDeleteIf(key: string, drop: (value: unknown) => boolean): Promise<void> {
  return write((store) => {
    const read = store.get(key);
    read.onsuccess = () => { if (drop(read.result)) store.delete(key); };
  });
}

/** Several rows a PC can give again, in one transaction: all of them or none (undefined: the row goes). What exists only here: idbBatch. */
export function idbPut(rows: ReadonlyArray<readonly [string, unknown]>): Promise<void> {
  if (!rows.length) return Promise.resolve();
  return write((store) => { for (const [key, value] of rows) if (value === undefined) store.delete(key); else store.put(value, key); });
}

/** All of them or none, for what exists only on this device; a change without a value deletes its key. */
export function idbBatch(changes: readonly { key: string; value?: unknown }[]): Promise<void> {
  return writeOnly((store, needs) => {
    for (const { key, value } of changes) {
      if (value !== undefined) { putRow(store, key, value, needs); continue; }
      if (key.startsWith('chat:') || key.startsWith('chat-v2:')) unindexLine(store, key);
      store.delete(key);
    }
  });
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

/** These rows and every one under these prefixes go in one transaction, none of them read: all of them or none. */
export function idbForget(keys: readonly string[], prefixes: readonly string[] = [], allowed?: () => boolean): Promise<void> {
  return write((store) => {
    if (allowed && !allowed()) return;
    for (const key of keys) store.delete(key);
    for (const prefix of prefixes) store.delete(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
  });
}
