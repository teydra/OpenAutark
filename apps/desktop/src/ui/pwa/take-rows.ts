// The rows of unsent recordings in this device's store (pwa/idb.ts): their names, which row belongs to which recording, and how
// much sound a row holds. Everything here runs inside a transaction its caller opened: idb.ts, which keeps the index of the
// recordings a waiting chat line sends with every line it writes or deletes, and takes.ts, which keeps the recordings themselves.
// Owns: 'take:<draftKey>', 'take-older:<draftKey>|<at>:<id>', 'take-attached:<draftKey>|<id>', 'take-line:<draftKey>|chat-v2:<line>'
// and 'take-lines-indexed' (what each is for: idb.ts). Never: opens a transaction, waits inside one, or imports idb.ts.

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

export function sameTake(a: TakeRef, b: TakeRef): boolean {
  return a.id === b.id && (a.id !== undefined || a.at === b.at);
}

/**
 * Every row here is a take nobody sent yet: what was sent, retaken or discarded is dropped at once. So no age and no size
 * deletes one (24.12.2026: takes older than a week used to go, and with them the only copy of a recording).
 */
export const TAKE_PREFIX = 'take:';
/** An unsent take a newer one of the same draft found under its key (a look that failed, a second window): offered next. */
export const OLDER_PREFIX = 'take-older:';
export const olderKey = (key: string, take: TakeRef) => `${OLDER_PREFIX}${key}|${take.at}${take.id ? ':' + take.id : ''}`;

/** A full draft is last-writer-wins across windows. Keep its attached take independently
 * until the particular message is confirmed (or the chip is explicitly removed).
 * The same bytes in two chats, or recorded twice, are not the same capture. */
export interface AttachedTake extends TakeRef { fileId: string }
export const attachedPrefix = (key: string) => 'take-attached:' + key + '|';
export const attachedKey = (key: string, take: AttachedTake) => attachedPrefix(key) + (take.id ?? take.at);
export interface Backup { take: StoredTake; fileId: string; indexed?: true }
/** A backup that is an unsent take again names the file its chip had: a window that still shows the chip takes it back by that. */
export type Recovered = StoredTake & { recoveredFileId?: string };

/** Hears how many bytes of sound a change stores: a full disk is to give as many (idb.ts writeOnly). */
export type Needs = (bytes: number) => void;

/** The bytes of sound in a row: a recording or piece (`blob`), a chip's recording (`take`), or what a waiting chat line was
 *  dictated with (`held`). */
export function soundIn(value: unknown): number {
  const { blob, held, take } = (value ?? {}) as { blob?: unknown; held?: object; take?: { blob?: unknown } };
  return [blob, take?.blob, ...Object.values(held ?? {})].reduce<number>((sum, part) => sum + (part instanceof Blob ? part.size : 0), 0);
}

/** Puts a row that exists only on this device, and says how much room its sound takes. */
export function putOnly(store: IDBObjectStore, value: unknown, key: string, needs: Needs): void {
  needs(soundIn(value));
  store.put(value, key);
}

// A second window can promote the backup before this window sends or discards the chip.
// The capture may since have stepped aside for yet another recording.
export function collectRecovered(store: IDBObjectStore, key: string, ref: AttachedTake, sending: boolean, needs: Needs): void {
  for (const name of [TAKE_PREFIX + key, olderKey(key, ref)]) {
    const row = store.get(name);
    row.onsuccess = () => {
      const take = row.result as Recovered | undefined;
      if (!take || !sameTake(take, ref) || (take.recoveredFileId && take.recoveredFileId !== ref.fileId)) return;
      if (sending) putOnly(store, { take, fileId: ref.fileId, indexed: true }, attachedKey(key, ref), needs);
      store.delete(name);
    };
  }
}

/** An opaque reference, never a number, together with the original author. Legacy keys remain separate. */
export function recordKeyFor(scope: string, chatRef: string): string {
  return scope && chatRef ? 'composer-v2:' + encodeURIComponent(scope) + ':' + encodeURIComponent(chatRef) : '';
}

type Line = { recordKey?: string; recordings?: AttachedTake[]; chatRef?: string; id?: string };

function matchesLine(name: string, line: Line): boolean {
  const key = line.recordKey;
  if (!key) return false;
  if (name.startsWith('chat:')) return !key.startsWith('composer-v2:');
  if (!line.chatRef || !line.id || name !== 'chat-v2:' + key + ':' + line.id) return false;
  const [version, author, ref, ...more] = key.split(':');
  return version === 'composer-v2' && !!author && !more.length && ref === encodeURIComponent(line.chatRef);
}

// A per-draft index of the message outbox's capture ids only. No chat bodies or blobs to load on every visit.
const linePrefix = (key: string) => 'take-line:' + key + '|';
/** With every chat line that is put: which recordings it sends. */
export function indexLine(store: IDBObjectStore, name: string, value: unknown, needs: Needs): void {
  const line = value as Line | null;
  if (!line?.recordKey || !matchesLine(name, line) || !Array.isArray(line.recordings) || !line.recordings.length) return;
  store.put(line.recordings, linePrefix(line.recordKey) + name);
  for (const ref of line.recordings) collectRecovered(store, line.recordKey, ref, true, needs);
}

/** With every chat line that goes, before it goes: its place in the index. */
export function unindexLine(store: IDBObjectStore, name: string): void {
  const row = store.get(name);
  row.onsuccess = () => {
    if (row.result?.recordKey && row.result.recordings?.length && matchesLine(name, row.result)) store.delete(linePrefix(row.result.recordKey) + name);
  };
}

/** The recordings the waiting lines of this draft send. */
export function queuedTakes(store: IDBObjectStore, key: string, legacy: boolean, needs: Needs, done: (refs: AttachedTake[]) => void): void {
  const read = () => {
    const prefix = linePrefix(key);
    const rows = store.openCursor(IDBKeyRange.bound(prefix, prefix + '\uffff'));
    const refs: AttachedTake[] = [];
    rows.onsuccess = () => {
      const cursor = rows.result;
      if (!cursor) return done(refs);
      refs.push(...cursor.value);
      cursor.continue();
    };
  };
  if (!legacy) return read();
  // Only for backups written before the index. Backfill once, in this same transaction.
  const bound = key.startsWith('composer-v2:');
  const marker = bound ? 'take-lines-indexed-v2' : 'take-lines-indexed';
  const prefix = bound ? 'chat-v2:' : 'chat:';
  const built = store.get(marker);
  built.onsuccess = () => {
    if (built.result) return read();
    const lines = store.openCursor(IDBKeyRange.bound(prefix, prefix + '\uffff'));
    lines.onsuccess = () => {
      const cursor = lines.result;
      if (cursor) {
        indexLine(store, String(cursor.key), cursor.value, needs);
        cursor.continue();
      } else {
        store.put(true, marker);
        read();
      }
    };
  };
}
