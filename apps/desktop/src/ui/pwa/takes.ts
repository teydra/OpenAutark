// (F07) What was recorded on this device and is not sent yet: a record widget's or a chat's take, one that a newer take pushed
// aside, and the takes that are chips of a draft or of a line that waits (their rows: take-rows.ts, in the store of idb.ts).
// It is the only copy of a recording. So on a full disk files a PC can give again make room for it (idb.ts writeOnly), one
// that still cannot be stored waits in memory and says why, and nothing but Send, Retake and Discard deletes one.
// Owns: storing, offering and dropping such takes, one after another in this page and in one transaction against other windows.
// Never: uploads one (chat/composer/record-take.ts), or deletes one by its age.

import { newId } from '../../shared/ids.ts';
import { serialQueue } from '../../shared/serial.ts';
import { idbChange, idbGet, isFull, write, writeOnly } from './idb.ts';
import { attachedKey, attachedPrefix, collectRecovered, OLDER_PREFIX, olderKey, putOnly, queuedTakes, sameTake, TAKE_PREFIX } from './take-rows.ts';
import type { AttachedTake, Backup, Recovered, StoredTake, TakeRef } from './take-rows.ts';

export { sameTake } from './take-rows.ts';
export type { AttachedTake, StoredTake, TakeRef } from './take-rows.ts';

/** One id per capture, before either storage or playback sees it. Two windows can stop in the same millisecond. */
export function newTake(blob: Blob, mime: string, seconds: number, at = Date.now()) {
  return { blob, mime, seconds, at, id: newId('rec', at) };
}

/** A larger take is not copied into the store (it stays in memory only): no multi-GB copies. */
export const TAKE_MAX_BYTES = 500 * 1024 * 1024;

// Take writes run one after another, so a quick Retake or Send never races the save before it.
const serial = serialQueue();

/** The sound of takes this page saw in storage. Only of these a missing row says that another window went on with them. */
const wasStored = new WeakSet<Blob>();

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
  return isFull(error)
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
      await writeOnly((store, needs) => {
        const had = store.get(TAKE_PREFIX + key);
        had.onsuccess = () => {
          const old = had.result as StoredTake | undefined;
          if (old?.blob.size && !sameTake(old, take) && !(replaces && sameTake(old, replaces))) {
            putOnly(store, old, olderKey(key, old), needs);
          }
          putOnly(store, take, TAKE_PREFIX + key, needs);
          if (replaces) store.delete(olderKey(key, replaces)); // another window may already have moved it
        };
      });
      wasStored.add(take.blob);
      forgetUnkept(key, take);
      if (replaces) forgetUnkept(key, replaces);
      return null;
    } catch (error) {
      return wait(key, take, whyNot(error));
    }
  });
}

/** An older version's recording gets its place under today's key, or beside the one that waits there; true once it has. */
export function adoptTake(from: string, key: string): Promise<boolean> {
  return serial(async () => {
    let moved = false;
    await writeOnly((store, needs) => {
      moved = false;
      const row = store.get(from), there = store.get(TAKE_PREFIX + key);
      there.onsuccess = () => {
        const take = row.result as StoredTake | undefined, now = there.result as StoredTake | undefined;
        if (!(take?.blob instanceof Blob) || !take.blob.size) return;
        putOnly(store, take, now?.blob.size && !sameTake(now, take) ? olderKey(key, take) : TAKE_PREFIX + key, needs);
        store.delete(from);
        moved = true;
      };
    });
    return moved;
  });
}

/** One take that stepped aside gets its place under the key back; one another window stored there meanwhile stays and is it. */
async function olderTake(key: string): Promise<StoredTake | undefined> {
  let found: StoredTake | undefined;
  await writeOnly((store, needs) => {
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
        putOnly(store, found, TAKE_PREFIX + key, needs);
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
    const found = row ?? await olderTake(key);
    if (found) wasStored.add(found.blob);
    return found;
  }).catch(() => undefined);
}

/** Whether another window attached, sent or discarded this take after this page read it: it is not to be offered here any more. */
export function takeGone(key: string, take: TakeRef & { blob: Blob }): Promise<boolean> {
  return serial(async () => {
    let gone = false;
    if (wasStored.has(take.blob)) {
      await idbChange([TAKE_PREFIX + key, olderKey(key, take)], (rows) => {
        gone = !rows.some((row) => row && sameTake(row as StoredTake, take));
        return undefined;
      });
    }
    return gone;
  }).catch(() => false);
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

/** A take that became a chip gets its backup in the same step in which it stops being the take of its draft. */
export function keepAttached(key: string, take: StoredTake, fileId: string): Promise<void> {
  return serial(async () => {
    await writeOnly((store, needs) => {
      const row = store.get(TAKE_PREFIX + key);
      putOnly(store, { take, fileId, indexed: true }, attachedKey(key, { ...take, fileId }), needs);
      store.delete(olderKey(key, take));
      row.onsuccess = () => {
        if (row.result && sameTake(row.result, take)) store.delete(TAKE_PREFIX + key);
      };
    });
    forgetUnkept(key, take);
  });
}

/** Reconnect chips to their local capture ids on restart. A backup whose chip was
 * overwritten becomes a normal resumable take again, in one transaction; one that a
 * window without the chip brought back so is this chip's backup again. While nobody can say
 * whether the draft has the chip (undefined: its drafts are still on their way), both stay as they are. */
export function recoverAttached(key: string, inDraft: (ref: AttachedTake) => boolean | undefined): Promise<void> {
  return serial(async () => {
    await writeOnly((store, needs) => {
      const prefix = attachedPrefix(key);
      let offered = false;
      const backToChip = (take: Recovered): boolean => {
        const ref = take.recoveredFileId ? { id: take.id, at: take.at, fileId: take.recoveredFileId } : undefined;
        if (!ref || inDraft(ref) !== true) return false;
        collectRecovered(store, key, ref, true, needs);
        return true;
      };
      const current = store.get(TAKE_PREFIX + key);
      current.onsuccess = () => { offered = !!current.result && !backToChip(current.result); };
      const older = `${OLDER_PREFIX}${key}|`;
      const aside = store.openCursor(IDBKeyRange.bound(older, older + '\uffff'));
      aside.onsuccess = () => {
        if (!aside.result) return;
        backToChip(aside.result.value);
        aside.result.continue();
      };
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
        queuedTakes(store, key, missing.some((item) => !item.indexed), needs, (queued) => {
          // A newer chip can have the same file id as the queued message. Only
          // match it after excluding every capture still in the outbox.
          const lost = missing.filter(({ take, fileId }) =>
            !queued.some((ref) => ref.fileId === fileId && sameTake(take, ref)) && inDraft({ id: take.id, at: take.at, fileId }) === false);
          if (offered || !lost.length) return;
          const { take, fileId } = lost[0];
          putOnly(store, { ...take, recoveredFileId: fileId }, TAKE_PREFIX + key, needs);
          store.delete(attachedKey(key, { ...take, fileId }));
        });
      };
    });
  }).catch(() => undefined); // nothing is removed on an aborted transaction
}

export function forgetAttached(key: string, ref: AttachedTake): Promise<void> {
  return serial(async () => {
    await write((store) => {
      collectRecovered(store, key, ref, false, () => undefined);
      const name = attachedKey(key, ref);
      const row = store.get(name);
      row.onsuccess = () => {
        const entry = row.result as Backup | undefined;
        if (entry?.fileId === ref.fileId && sameTake(entry.take, ref)) store.delete(name);
      };
    });
  }).catch(() => undefined);
}
