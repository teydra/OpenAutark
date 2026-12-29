// What happens to one unsent task on this device: the person changes, sends or deletes it, or a round takes it to
// the PC. Each step reads the entry again under the tabs' common lock, since another tab may have sent or deleted it meanwhile.
// Words the person wrote always end in an entry.
// Owns: these steps on the outbox. Never: the storage itself (line-outbox.ts), the field, or when to send (line-engine.ts).

import { choiceAfterEdit } from '../../shared/model/task-line.ts';
import { withPickedLock } from '../lib/local-file-store.ts';
import { isAgreedId } from './line-base.ts';
import type { PendingLine } from './line-delivery.ts';
import type { LineOutbox } from './line-outbox.ts';

export interface EntryDeps { queue: LineOutbox; id(): string; zone(): string | undefined }

const hasFiles = (entry: PendingLine): boolean => entry.attachments.length + entry.sound.files.length > 0;

/** Right before the PC gets it: from here on its answer may be lost, so its words stay as they are. Undefined: it is gone,
 *  or waits for the person again. Changed words are no longer what the bubble may send, too, so they go under an id of their own. */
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
