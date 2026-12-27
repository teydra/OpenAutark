// A picked draft on disk survives a PC acknowledgement. Another tab can have a different
// draft in the same chat, so replace only the revision we actually read. Drafts without
// a picked file: draft-rows.ts.
// Owns: durable slots inside the picked-files lock. Never: RPC or what the UI displays.
import { newId } from '../../../shared/ids.ts';
import type { Attachment } from '../../../shared/model/chat.ts';
import { pickedScope, withPickedLock } from '../../lib/local-file-store.ts';
import { dropLocalFile, isLocalFile } from '../../lib/local-files.ts';
import { pageStorage } from '../../lib/outbox.ts';
import { resolveChat } from '../../lib/chat-target.ts';
import { localAuthor } from '../../lib/draft-author.ts';
import { recordKeyFor } from '../../pwa/take-rows.ts';
import { valid as validLine } from '../outbox-line.ts';
import type { Fields } from './draft-fields.ts';
import { isSave, type DraftSave as TextSave } from './draft-rows.ts';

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
  return isSave(value);
}
export const PICKED_DRAFT = 'picked-draft-v2:';
const LINES = 'chat-v2:';
export const hasPicks = (save: Pick<DraftSave, 'attachments'>) => save.attachments.some((file) => isLocalFile(file.fileId));
const base = (save: Pick<DraftSave, 'scope' | 'chatRef'>) => encodeURIComponent(save.scope ?? '') + '/' + encodeURIComponent(save.chatRef);
export const keyOf = (save: DraftSave) => base(save) + (save.slot ? '/' + save.slot : '');
const address = (save: DraftSave) => PICKED_DRAFT + keyOf(save);
const seen = new Map<string, DraftSave>();
const stored = new WeakSet<DraftSave>();

export function remember(save: DraftSave): void {
  stored.add(save);
  seen.set(base(save), save);
}

/** Recheck the slot, not the page's last view of it. A memory-only draft can still go to the PC. Never lock across the upload. */
export function pickedOvertaken(save: DraftSave): Promise<boolean> {
  return withPickedLock(async () => {
    if (!pageStorage || !stored.has(save)) return false;
    const row = await pageStorage.get(address(save));
    return !valid(row) || row.scope !== save.scope || row.chatRef !== save.chatRef || row.revision !== save.revision || !!row.synced;
  });
}

/** The save of this chat that this page last read or wrote. */
export const seenRevision = (chatRef: string, scope = pickedScope()): string | undefined => seen.get(base({ scope, chatRef }))?.revision;

/** The saves that are sent lines by now – refused ones too, which go back into the field from the line itself. */
export async function sentRevisions(author = localAuthor(), sent = new Map<string, Set<string>>()): Promise<(save: DraftSave) => boolean> {
  for (const line of await pageStorage?.values(LINES).catch(() => []) ?? []) {
    if (!author || !validLine(line) || line.recordKey !== recordKeyFor(author, line.chatRef) || !Array.isArray(line.draftRevisions)) continue;
    const ref = line.chatRef;
    const keys = sent.get(ref) ?? new Set<string>();
    for (const revision of line.draftRevisions) if (typeof revision === 'string') keys.add(revision);
    sent.set(ref, keys);
  }
  return (save) => !!sent.get(save.chatRef)?.has(save.revision ?? save.rev ?? '');
}

/** A sent save's place, emptied: the PC's own copy of that draft has to go too. */
export async function emptySave({ conversationId, chatRef, scope, slot, rev }: DraftSave): Promise<DraftSave> {
  const empty: DraftSave = { conversationId, chatRef, scope, slot, ...(rev ? { rev } : {}), revision: newId('up'), at: Date.now(), text: '', attachments: [] };
  await pageStorage?.set(address(empty), empty);
  return empty;
}

export async function dropSave(save: DraftSave): Promise<void> {
  await pageStorage?.remove(address(save));
}

/** The chat's draft has no picked file any more: the slot this page knows goes, unless another page wrote it since. */
export async function retireSave(scope: string, chatRef: string): Promise<void> {
  const known = seen.get(base({ scope, chatRef }));
  if (!known || !pageStorage) return;
  const current = await pageStorage.get(address(known));
  if (valid(current) && current.chatRef === chatRef && current.scope === scope && current.revision === known.revision) await pageStorage.remove(address(known));
  if (seen.get(base(known)) === known) seen.delete(base(known));
}

/** True once storage holds all of it. The `lost` files (no bytes stored) are left out: they cost the draft neither its words nor its other files. */
export async function writeSave(save: DraftSave, lost: readonly Attachment[] = []): Promise<boolean> {
  if (!pageStorage) return false;
  const previous = seen.get(base(save));
  save.slot = previous?.slot;
  const current = await pageStorage.get(address(save));
  if (current !== undefined && (!valid(current) || current.scope !== save.scope || current.chatRef !== save.chatRef || current.revision !== previous?.revision)) {
    save.slot = newId('up');
  }
  save.revision ??= save.rev ?? newId('up');
  save.rev ??= save.revision;
  await pageStorage.set(address(save), !lost.length ? save
    : { ...save, attachments: save.attachments.filter((file) => !lost.includes(file)), lost: lost.map((file) => file.name) });
  remember(save);
  return !lost.length;
}

/** Never replace a newer draft with a late acknowledgement, even one from this page. */
export async function finishSave(save: DraftSave): Promise<void> {
  if (!pageStorage) return;
  const current = await pageStorage.get(address(save));
  if (!valid(current) || current.chatRef !== save.chatRef || current.scope !== save.scope || current.revision !== save.revision) return;
  if (save.synced) await pageStorage.set(address(save), { ...current, synced: true }); // what is stored: it can lack a file (writeSave)
  else {
    await pageStorage.remove(address(save));
    if (seen.get(base(save)) === save) seen.delete(base(save));
  }
}

/** Release only the last reference, including other tabs' queued messages, older rows and newer drafts. */
export async function releaseUnused(all: () => Iterable<Fields>, files: readonly Attachment[], exceptLineId: string | undefined, ref: string): Promise<void> {
  const local = files.filter(({ fileId }) => isLocalFile(fileId));
  if (!local.length || !resolveChat(ref)) return;
  const scope = pickedScope(), key = recordKeyFor(localAuthor(), ref);
  await withPickedLock(async () => {
    const used = new Set<string>();
    for (const prefix of [LINES, PICKED_DRAFT, 'chat:', 'draft:']) {
      for (const value of await pageStorage?.values(prefix) ?? []) {
        const row = value as { id?: string; recordKey?: string; chatRef?: string; attachments?: Attachment[] } | null;
        if (prefix === LINES && exceptLineId && row?.id === exceptLineId && row.chatRef === ref && row.recordKey === key) continue;
        if (Array.isArray(row?.attachments)) for (const file of row.attachments) if (file?.fileId) used.add(file.fileId);
      }
    }
    for (const { map } of all()) for (const entry of map.values()) for (const file of entry.peek().attachments) used.add(file.fileId);
    for (const file of local) {
      if (!resolveChat(ref) || pickedScope() !== scope) return;
      if (!used.has(file.fileId)) await dropLocalFile(file.fileId, ref);
    }
  });
}
