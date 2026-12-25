// What happens to one unsent task on this device: the person changes, sends or deletes it, a round takes it to the PC, or a
// merge puts a row there that the line has no place for. Each step reads the entry again under the tabs' common lock, since
// another tab may have sent or deleted it meanwhile. Words the person wrote always end in an entry.
// Owns: these steps on the outbox. Never: the storage itself (line-outbox.ts), the field, or when to send (line-engine.ts).

import type { Attachment } from '../../shared/model/chat.ts';
import type { DraftBody } from '../../shared/model/task-draft.ts';
import { choiceAfterEdit, linesOf } from '../../shared/model/task-line.ts';
import { withPickedLock } from '../lib/local-file-store.ts';
import { isAgreedId } from './line-base.ts';
import { refusedRows, storable, type PendingLine } from './line-delivery.ts';
import type { LineOutbox } from './line-outbox.ts';

export interface EntryDeps { queue: LineOutbox; id(): string; zone(): string | undefined }

const hasFiles = (entry: PendingLine): boolean => entry.attachments.length + entry.sound.files.length > 0;

/** Right before the PC gets it: from here on its answer may be lost, so its words stay as they are. Undefined: it is gone,
 *  or waits for the person again. Changed words are no longer what the bubble would send, so they go under an id of their own. */
export function claim({ queue, id }: EntryDeps, entry: PendingLine): Promise<PendingLine | undefined> {
  return withPickedLock(async () => {
    const now = await queue.get(entry.id);
    if (!now || now.refused || now.tried) return now?.refused ? undefined : now;
    const { edited, ...rest } = now;
    const renamed = !!edited && isAgreedId(now.id);
    const next: PendingLine = { ...rest, id: renamed ? id() : now.id, tried: true };
    try {
      await queue.change([next], [now.id]);
    } catch (error) {
      if (renamed) throw error; // the next try would take yet another id
    }
    await queue.list();
    return next;
  });
}

/** New words for an entry; the id it has now. On its way or gone meanwhile: what he wrote is an entry of its own. */
export function editEntry({ queue, id, zone }: EntryDeps, entryId: string, text: string): Promise<string> {
  return withPickedLock(async () => {
    const now = await queue.get(entryId);
    if (now?.text === text || (!now && !text.trim())) return entryId;
    let next: PendingLine;
    if (now && !now.tried) {
      const choice = choiceAfterEdit(now.text, text, { picked: now.picked, dropped: new Set(now.dropped) }, Date.now(), zone());
      next = { ...now, text, edited: true, picked: choice.picked, dropped: [...choice.dropped], sound: { files: now.sound.files } };
      if (!text.trim() && !hasFiles(now)) next.refused = true; // nothing to send until he writes again
    } else {
      next = { id: id(), at: now?.at ?? Date.now(), refused: true, text, attachments: [], picked: null, dropped: [], sound: { files: [] } };
    }
    await queue.put(next);
    await queue.list();
    return next.id;
  });
}

/** A held entry goes out with the next round. False: it is not here any more. */
export function sendEntry({ queue }: EntryDeps, entryId: string): Promise<boolean> {
  return withPickedLock(async () => {
    const now = await queue.get(entryId);
    if (now?.refused && (now.text.trim() || hasFiles(now))) {
      const { refused: _held, ...rest } = now;
      await queue.put(rest);
    }
    await queue.list();
    return !!now;
  });
}

export function removeEntry({ queue }: EntryDeps, entryId: string): Promise<PendingLine | undefined> {
  return withPickedLock(async () => {
    const now = await queue.get(entryId);
    if (now) await queue.change([], [entryId]);
    await queue.list();
    return now;
  });
}

/** The bubble holds this very task, too, and its words may change there: this copy goes, unless it is more than that one
 *  or `may` says no. */
export function leaveEntry({ queue }: EntryDeps, entryId: string, may: () => boolean): Promise<PendingLine | undefined> {
  return withPickedLock(async () => {
    const now = await queue.get(entryId);
    if (!now || now.edited || now.tried || now.refused || now.picked || now.dropped.length || !may()) return undefined;
    await queue.change([], [entryId]);
    await queue.list();
    return now;
  });
}

/** Rows a merge has no place for, one held entry each, the files with the first. `before`: what an earlier try of the same
 *  merge wrote; its ids are used again and what is too many goes. Rejects when this device can't keep all of it. */
export function setAside({ queue, id, zone }: EntryDeps, apart: DraftBody<Attachment> | undefined, before: PendingLine[]): Promise<PendingLine[]> {
  return withPickedLock(async () => {
    const mine = new Set(before.map((entry) => entry.id));
    const there = (await queue.list()).filter((entry) => entry.refused);
    const untouched = before.filter((entry) => there.some((one) => one.id === entry.id && one.text === entry.text));
    const written: PendingLine[] = [];
    const more: PendingLine[] = [];
    if (apart) {
      const { held, lost } = await storable(apart);
      if (lost) throw new Error('A file is only in memory.');
      const whole: PendingLine = { ...held, id: '', at: Date.now(), picked: null, dropped: [], sound: { files: [] } };
      for (const row of refusedRows(whole, linesOf(held.text).map(({ line }) => line), true, zone(), id)) {
        const missing = (entry: PendingLine) => row.attachments.filter((file) => !entry.attachments.some((one) => one.fileId === file.fileId));
        const known = there.find((entry) => !mine.has(entry.id) && entry.text === row.text && (row.text || !missing(entry).length));
        if (!known) written.push({ ...row, id: untouched[written.length]?.id ?? row.id });
        else if (missing(known).length) more.push({ ...known, attachments: [...known.attachments, ...missing(known)] });
      }
    }
    const surplus = untouched.slice(written.length).map((entry) => entry.id);
    if (written.length + more.length + surplus.length) await queue.change([...written, ...more], surplus);
    await queue.list();
    return written;
  });
}
