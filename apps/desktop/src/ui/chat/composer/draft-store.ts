// A picked draft on disk survives a PC acknowledgement. Another tab can have a different
// draft in the same chat, so replace only the revision we actually read. Drafts without
// a picked file: draft-rows.ts.
// Owns: durable slots inside the picked-files lock. Never: RPC or what the UI displays.
import { newId } from '../../../shared/ids.ts';
import type { Attachment } from '../../../shared/model/chat.ts';
import { ownFiles, pickedScope } from '../../lib/local-file-store.ts';
import { isLocalFile } from '../../lib/local-files.ts';
import { pageStorage } from '../../lib/outbox.ts';
import type { DraftSave as TextSave } from './draft-rows.ts';

/** A saved draft; with a `scope` it is one of the slots here. */
export interface DraftSave extends TextSave {
  scope?: string;
  slot?: string;
  /** This content's own id: a Send names the ones it took over (OutboxLine.draftRevisions). */
  revision?: string;
  synced?: boolean;
  /** The names of its files this device could not keep: they are not among `attachments` here. */
  lost?: string[];
}

export function valid(value: unknown): value is DraftSave {
  const item = value as Partial<DraftSave> | null;
  return !!item && typeof item.conversationId === 'string' && typeof item.text === 'string'
    && Array.isArray(item.attachments) && item.attachments.every((file) => typeof file?.fileId === 'string');
}
export const ownSave = (save: DraftSave) => (!save.scope || save.scope === pickedScope()) && ownFiles(save.attachments);
export const hasPicks = (save: Pick<DraftSave, 'attachments'>) => save.attachments.some((file) => isLocalFile(file.fileId));
const base = (save: Pick<DraftSave, 'scope' | 'conversationId'>) => save.scope ? encodeURIComponent(save.scope) + '/' + save.conversationId : save.conversationId;
export const keyOf = (save: DraftSave) => base(save) + (save.slot ? '/' + save.slot : '');
const address = (save: DraftSave) => 'draft:' + keyOf(save);
const seen = new Map<string, DraftSave>();

export function remember(save: DraftSave): void {
  seen.set(base(save), save);
}

/** The save of this chat that this page last read or wrote. */
export const seenRevision = (conversationId: string, scope = pickedScope()): string | undefined => seen.get(base({ scope, conversationId }))?.revision;

/** The saves that are sent lines by now – refused ones too, which go back into the field from the line itself. */
export async function sentRevisions(): Promise<Set<string>> {
  const sent = new Set<string>();
  for (const line of await pageStorage?.values('chat:') ?? []) {
    const revisions = (line as { draftRevisions?: unknown } | null)?.draftRevisions;
    if (Array.isArray(revisions)) for (const revision of revisions) sent.add(revision);
  }
  return sent;
}

/** A sent save's place, emptied: the PC's own copy of that draft has to go too. */
export async function emptySave({ conversationId, scope, slot, rev }: DraftSave): Promise<DraftSave> {
  const empty: DraftSave = { conversationId, scope, slot, ...(rev ? { rev } : {}), revision: newId('up'), at: Date.now(), text: '', attachments: [] };
  await pageStorage?.set(address(empty), empty);
  return empty;
}

export async function dropSave(save: DraftSave): Promise<void> {
  await pageStorage?.remove(address(save));
}

/** The chat's draft has no picked file any more: the slot this page knows goes, unless another page wrote it since. */
export async function retireSave(scope: string, conversationId: string): Promise<void> {
  const known = seen.get(base({ scope, conversationId }));
  if (!known || !pageStorage) return;
  const current = await pageStorage.get(address(known));
  if (valid(current) && current.revision === known.revision) await pageStorage.remove(address(known));
  if (seen.get(base(known)) === known) seen.delete(base(known));
}

/** An older version kept a plain draft at this unscoped address. A subsequent edit (including a clear) must not let it return
 * after the newer save retires. */
export async function dropUnscoped(save: DraftSave): Promise<void> {
  const key = 'draft:' + save.conversationId, old = await pageStorage?.get(key);
  if (valid(old) && !old.scope && !hasPicks(old) && old.at <= save.at) await pageStorage?.remove(key);
}

/** True once storage holds all of it. The `lost` files (no bytes stored) are left out: they cost the draft neither its words nor its other files. */
export async function writeSave(save: DraftSave, lost: readonly Attachment[] = []): Promise<boolean> {
  if (!pageStorage) return false;
  const previous = seen.get(base(save));
  save.slot = previous?.slot;
  const current = await pageStorage.get(address(save));
  if (valid(current) && current.revision !== previous?.revision && (hasPicks(current) || hasPicks(save))) {
    save.slot = newId('up');
  }
  save.revision ??= newId('up');
  await pageStorage.set(address(save), !lost.length ? save
    : { ...save, attachments: save.attachments.filter((file) => !lost.includes(file)), lost: lost.map((file) => file.name) });
  remember(save);
  if (save.scope) await dropUnscoped(save);
  return !lost.length;
}

/** Never replace a newer draft with a late acknowledgement, even one from this page. */
export async function finishSave(save: DraftSave): Promise<void> {
  if (!pageStorage) return;
  const current = await pageStorage.get(address(save));
  if (!valid(current) || current.revision !== save.revision) return;
  if (save.synced) await pageStorage.set(address(save), { ...current, synced: true }); // what is stored: it can lack a file (writeSave)
  else {
    await pageStorage.remove(address(save));
    if (seen.get(base(save)) === save) seen.delete(base(save));
  }
}
