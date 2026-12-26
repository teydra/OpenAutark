// Per-chat composer drafts: text, attachments, the message level and the reply (both in memory only), kept across
// navigation and saved through ui.saveDraft (debounced 600 ms; flushed on chat switch/unload). A save the PC has not
// answered is the chat's entry in the page's outbox ('draft:<chat>', lib/outbox.ts): it goes again after every (re)connect,
// and after a reload it is the field again (startDraftSaves), so an emptied field never comes back from an older save.
// A Send hands this very Draft to the chat outbox (composer/send.ts, chat/pending-sends.ts). A 'local:' key (the quick
// composer) is kept in memory only. Dictated text keeps its hidden marks in memory (draft-marks.ts); a text change moves them, and a
// recording of the old words is no longer theirs (draft-speech.ts).
// The Signal<Draft> here is the only place a draft lives on the page: saved drafts seed it (seedDrafts – a field changed
// here wins), the chat list's preview reads it (draftText) and the device copy keeps it (heldDrafts).
// Owns: the draft map and persistence. Never: sends messages, or repeats a save the runtime refused.

import { signal } from '@preact/signals';
import type { Signal } from '@preact/signals';
import { newId } from '../../../shared/ids.ts';
import type { Attachment, MessageLevel } from '../../../shared/model/chat.ts';
import type { TextMarks } from '../../../shared/voice/marks.ts';
import { UploadRefused } from '../../lib/files.ts';
import { dropSave, emptySave, finishSave, hasPicks, keyOf, ownSave, remember, seenRevision, sentRevisions, valid, writeSave, type DraftSave } from './draft-store.ts';
import { dropLocalFile, isLocalFile, saveLocalFile, uploadLocalFile } from '../../lib/local-files.ts';
import { movePicked, ownFiles, pickedScope, pinPicked, withPickedLock } from '../../lib/local-file-store.ts';
import { onIdsMoved, type IdMover } from '../../lib/moved-ids.ts';
import { session, sessionConfirmed } from '../../lib/session.ts';
import { toastError } from '../../lib/toasts.ts';
import { Outbox, pageStorage, type Delivered } from '../../lib/outbox.ts';
import { RpcError, rpc } from '../../lib/rpc.ts';
import { shiftMarks } from './draft-marks.ts';
import { forgetRecording, moveDraftSpeech } from './draft-speech.ts';

/** Saved drafts per chat, as ui.state and this device's copy give them. */
export interface SavedDrafts {
  drafts?: Record<string, string>;
  secretDrafts?: Record<string, string[]>;
  draftFiles?: Record<string, Attachment[]>;
}

/** The levels a person can send at; silent is the agents' and the system's only. */
export type SendLevel = Exclude<MessageLevel, 'silent'>;

export interface Draft {
  /** Vault references only, persisted with the draft and kept across chat navigation. */
  secrets?: string[];
  text: string;
  attachments: Attachment[];
  /** How loud the next message is (/important). */
  level: SendLevel;
  /** C6: the id of the message this draft answers (sent as `replyTo`). */
  replyTo?: string;
  /** B-082: unsure places and dictated parts of `text` as spans – in memory only, never saved. */
  marks?: TextMarks;
  /** 3.1.185: why the last Send was refused, or which file a restart cost, in plain words – shown above the field until the next Send or a dismiss; in memory only, like `replyTo`. */
  notSent?: string;
  /** The refused lines whose content already stands in this draft (chat/pending-sends.ts): kept on this device only, never sent. */
  returnedIds?: string[];
}

const map = new Map<string, Signal<Draft>>();
/** Chats whose draft nobody changed on this page (the empty start, or what a save gave): a newer save replaces it (seedDrafts). */
const untouched = new Set<string>();
/** Bumped when a chat's draft appears, so a reader of a chat that had none (draftText, heldDrafts) hears of it. */
const entries = signal(0);
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const SAVE_DELAY = 600;
const LOCAL_PREFIX = 'local:';

function addDraft(conversationId: string, draft: Draft): Signal<Draft> {
  const entry = signal(draft);
  map.set(conversationId, entry);
  entries.value = entries.peek() + 1;
  return entry;
}

/** The chat's draft; a chat without one starts empty (a saved one arrives through seedDrafts, also after this call). */
export function draftFor(conversationId: string): Signal<Draft> {
  const entry = map.get(conversationId);
  if (entry) return entry;
  untouched.add(conversationId);
  return addDraft(conversationId, { text: '', attachments: [], level: 'normal', secrets: [] });
}

/** The chat's draft text as its field holds it now (the chat list's "Draft: …"): reactive, also before the chat has a draft. */
export function draftText(conversationId: string): string {
  const entry = map.get(conversationId);
  if (entry) return entry.value.text;
  void entries.value;
  return '';
}

/** The same file as shown: id and the metadata a refresh can change (the displayed name above all). */
const sameFile = (a: Attachment, b: Attachment) => a.fileId === b.fileId && a.name === b.name && a.mime === b.mime && a.size === b.size
  && a.width === b.width && a.height === b.height && a.durationMs === b.durationMs;

/**
 * Saved drafts – the PC's (ui.state, at every load: store.loadAll) or this device's copy (at start: pwa/device-copy.ts) – become
 * the draft of every chat nobody changed on this page: a newer save replaces an older one, a chat the save leaves out is empty
 * again. A draft changed here, or the save a reload left in the outbox (startDraftSaves), is never overwritten.
 */
export function seedDrafts(saved: SavedDrafts): void {
  const texts = saved.drafts ?? {}, secrets = saved.secretDrafts ?? {}, files = saved.draftFiles ?? {};
  for (const id of new Set([...Object.keys(texts), ...Object.keys(secrets), ...Object.keys(files), ...untouched])) {
    const entry = map.get(id);
    if (entry && !untouched.has(id)) continue;
    const next = { text: texts[id] ?? '', attachments: files[id] ?? [], secrets: secrets[id] ?? [] };
    if (!ownFiles(next.attachments)) continue;
    if (!entry) {
      if (next.text || next.attachments.length || next.secrets.length) { untouched.add(id); addDraft(id, { ...next, level: 'normal' }); }
      continue;
    }
    const { marks: _stale, ...current } = entry.peek(); // a saved text replaces it: its spans would not fit
    const same = current.text === next.text && current.attachments.length === next.attachments.length && (current.secrets ?? []).length === next.secrets.length
      && current.attachments.every((file, i) => sameFile(file, next.attachments[i])) && (current.secrets ?? []).every((ref, i) => ref === next.secrets[i]);
    if (!same) entry.value = { ...current, ...next };
  }
}

/** Every chat's draft that holds something, in ui.state's shape (pwa/device-copy.ts keeps it): reactive. */
export function heldDrafts(): Required<SavedDrafts> {
  void entries.value;
  const held: Required<SavedDrafts> = { drafts: {}, secretDrafts: {}, draftFiles: {} };
  for (const [id, entry] of map) {
    if (id.startsWith(LOCAL_PREFIX)) continue; // no chat
    const { text, secrets, attachments } = entry.value;
    // A snapshot can outlive a Send. The picked draft has one authoritative, scoped record instead.
    if (attachments.some((file) => isLocalFile(file.fileId))) continue;
    if (text) held.drafts[id] = text;
    if (secrets?.length) held.secretDrafts[id] = secrets;
    if (attachments.length) held.draftFiles[id] = attachments;
  }
  return held;
}

// The shared delivery loop handles retries. Storage reads must be fresh across tabs.
const saves = new Outbox<DraftSave>({ prefix: 'draft:', key: keyOf, at: (save) => save.at, valid }, null);

/** What of a draft is saved. */
const savedPart = (draft: Pick<Draft, 'text' | 'attachments' | 'secrets'>) => ({ text: draft.text, attachments: draft.attachments, ...(draft.secrets?.length ? { secrets: draft.secrets } : {}) });

/** The newest save of each chat that no PC has answered (the entry the outbox holds): a try for an older one never removes it. */
const latest = new Map<string, DraftSave>();
// Keep the bytes of a refused file without holding up saves in unrelated chats. A new edit tries again.
const refused = new WeakSet<DraftSave>();

/**
 * One try, at once from persist and again by the outbox's loop: the draft as it is now (a change since the entry was written is
 * the newer save). A refusal or an answered failure is not repeated; only a lost link waits – and so does a try whose save a
 * newer one replaced meanwhile (the outbox would drop the newer entry with it).
 */
async function trySave(save: DraftSave): Promise<Delivered> {
  if (!ownSave(save) || latest.get(save.conversationId) !== save || timers.has(save.conversationId)) return 'waiting';
  const draft = map.get(save.conversationId)?.peek() ?? save;
  let outcome: Delivered = 'sent';
  const local = draft.attachments.some((file) => isLocalFile(file.fileId));
  // Send empties the field before its queue write has a receipt. A reconnect in between
  // must not turn the previous picked save into an acknowledged clear.
  if ((local || hasPicks(save)) && draft.attachments !== save.attachments) return 'waiting';
  try {
    let attachments = draft.attachments;
    if (local) {
      const connection = session.peek();
      if (rpc.status.peek() !== 'open' || !sessionConfirmed() || !ownFiles(draft.attachments)) return 'waiting';
      attachments = [];
      for (const file of draft.attachments) {
        if (map.get(save.conversationId)?.peek() !== draft || latest.get(save.conversationId) !== save) return 'waiting';
        attachments.push(await uploadLocalFile(file, save.conversationId));
      }
      // Never restore a file that was removed or that Send took while the upload was running.
      if (map.get(save.conversationId)?.peek() !== draft || latest.get(save.conversationId) !== save) return 'waiting';
      if (session.peek() !== connection || rpc.status.peek() !== 'open' || !sessionConfirmed() || !ownFiles(draft.attachments)) return 'waiting';
    }
    await rpc.call('ui.saveDraft', { conversationId: save.conversationId, ...savedPart(draft), attachments });
    if (local) {
      if (map.get(save.conversationId)?.peek() !== draft || latest.get(save.conversationId) !== save) return 'waiting';
      // A PC draft is a copy, not a Send acknowledgement. Even a PC that saves fewer files
      // or is unavailable on the next launch must not cost us a chip or its offline preview.
      save.synced = true;
      await withPickedLock(() => finishSave(save)).catch(() => undefined);
      return 'sent';
    }
  } catch (error) {
    if (local) {
      if (error instanceof UploadRefused || (error instanceof RpcError && error.code !== 'unavailable')) refused.add(save);
      return 'waiting'; // only a confirmed save may forget this device's file
    }
    outcome = error instanceof RpcError && error.code === 'unavailable' && rpc.status.peek() !== 'open' ? 'waiting' : 'refused';
  }
  if (latest.get(save.conversationId) !== save) return 'waiting';
  if (outcome !== 'waiting') {
    latest.delete(save.conversationId);
    await withPickedLock(() => finishSave(save)).catch(() => undefined);
  }
  return outcome;
}

// A call made while offline waits in rpc's queue; one already sent is rejected when the connection drops. A chat with a change pending saves it anyway.
const sender = saves.delivery(trySave, {
  list: async () => [...latest.values()].filter((save) => ownSave(save) && !save.synced && !refused.has(save)
    && !timers.has(save.conversationId) && latest.get(save.conversationId) === save),
  retain: () => true, // finishSave compares the on-disk revision before retiring an entry
});
sender.start();

const saveOf = (conversationId: string, draft: Draft, scope: string): DraftSave => ({
  conversationId, scope, revision: newId('up'), at: Date.now(), ...savedPart(draft), ...(draft.returnedIds?.length ? { returnedIds: draft.returnedIds } : {}),
});

/** What a Send takes over: the chat's newest save and the one storage holds. After a reload they are that line, no draft (restoreSaves). */
export const savedRevisions = (conversationId: string): string[] =>
  [...new Set([latest.get(conversationId)?.revision, seenRevision(conversationId)])].filter((revision) => revision !== undefined);

/** Chats whose picked files this device could not keep: told once, until a save works, not after every pause in typing. */
const unkept = new Set<string>();
function persist(conversationId: string): Promise<boolean> {
  timers.delete(conversationId);
  const draft = draftFor(conversationId).value;
  if (conversationId.startsWith(LOCAL_PREFIX)) return Promise.resolve(false);
  const save = saveOf(conversationId, draft, pickedScope());
  latest.set(conversationId, save);
  if (hasPicks(save)) {
    // Don't publish a dangling chip or overwrite a newer draft if copying a large file took time.
    const kept = withPickedLock(async () => {
      const lost: Attachment[] = [];
      for (const file of save.attachments) await saveLocalFile(file.fileId).catch(() => lost.push(file));
      if (latest.get(conversationId) !== save || !ownSave(save)) return false;
      return writeSave(save, lost);
    }).catch(() => false);
    void kept.then((ok) => {
      if (latest.get(conversationId) !== save || !ownSave(save)) return;
      if (ok) unkept.delete(conversationId);
      else if (!unkept.has(conversationId) && draftFor(conversationId).peek().attachments === save.attachments) { // not once Send took them: the line says it
        unkept.add(conversationId);
        toastError(new Error('Keep this page open until you send the file.'), 'The draft could not be saved on this device');
      }
      if (rpc.status.peek() === 'open') void sender.run().catch(() => undefined);
    });
    return kept;
  }
  const kept = withPickedLock(() => writeSave(save)).catch(() => false);
  void trySave(save).catch(() => undefined);
  return kept;
}

/** Returning a refused line is a handoff: the outbox needs a storage receipt before letting go. */
export function persistRestoredDraft(conversationId: string): Promise<boolean> {
  clearTimeout(timers.get(conversationId));
  return persist(conversationId);
}

/** Release only the last reference, including other tabs' queued messages and newer drafts. */
export async function releaseChatFiles(files: readonly Attachment[], exceptLineId?: string): Promise<void> {
  const local = files.filter(({ fileId }) => isLocalFile(fileId));
  if (!local.length) return;
  await withPickedLock(async () => {
    const used = new Set<string>();
    for (const value of await pageStorage?.values('chat:') ?? []) {
      const line = value as { id?: string; attachments?: Attachment[] } | null;
      if (exceptLineId && line?.id === exceptLineId) continue;
      if (Array.isArray(line?.attachments)) for (const file of line.attachments) if (file?.fileId) used.add(file.fileId);
    }
    for (const value of await pageStorage?.values('draft:') ?? []) {
      const kept = (value as Partial<DraftSave> | null)?.attachments;
      if (Array.isArray(kept)) for (const file of kept) used.add(file.fileId);
    }
    for (const entry of map.values()) for (const file of entry.peek().attachments) used.add(file.fileId);
    for (const file of local) if (!used.has(file.fileId)) await dropLocalFile(file.fileId);
  });
}

let savesStarted = false;

/**
 * At page start (chat/pending-sends.ts startChatOutbox): the saves a reload left are the field again – they are newer than
 * anything a PC or this device's copy holds – and go to the PC with the next connect.
 */
export function startDraftSaves(): void {
  if (savesStarted) return;
  savesStarted = true;
  let last: string | undefined;
  session.subscribe((who) => {
    const current = pickedScope();
    if (last === current) return;
    const before = last; // whose drafts these are; undefined until a PC said who this is
    last = who ? current : undefined;
    for (const [id, entry] of map) {
      const save = latest.get(id);
      if (before === undefined) {
        if ((!save || ownSave(save)) && ownFiles(entry.peek().attachments)) continue;
      } else if (timers.has(id) && !id.startsWith(LOCAL_PREFIX)) { // the last words before the change are kept for their own person
        const own = saveOf(id, entry.peek(), before);
        void withPickedLock(() => writeSave(own)).catch(() => undefined);
      }
      clearTimeout(timers.get(id));
      timers.delete(id);
      latest.delete(id);
      untouched.add(id);
      entry.value = { text: '', attachments: [], level: 'normal' };
    }
    void withPickedLock(restoreSaves).catch(() => undefined);
  });
}

async function restoreSaves(): Promise<void> {
  const kept = (await pageStorage?.values('draft:') ?? []).filter(valid);
  // A page that ended between a Send and the clearing of its draft left both. Sharing a file or the words proves nothing:
  // another page can hold an independent draft with the same file. So a line names the saves it took over.
  const sent = kept.length ? await sentRevisions() : new Set<string>();
  const wasSent = (save: DraftSave) => save.revision !== undefined && sent.has(save.revision);
  kept.sort((a, b) => Number(wasSent(a)) - Number(wasSent(b)) || Number(hasPicks(b)) - Number(hasPicks(a)) || b.at - a.at);
  for (const row of kept) {
    if (!ownSave(row)) continue;
    const id = row.conversationId;
    const changed = () => map.has(id) && !untouched.has(id); // here since start (a save of it may be answered already): it wins
    if (wasSent(row) ? changed() : !row.scope && !hasPicks(row) && (latest.get(id)?.scope || changed())) {
      await dropSave(row);
      continue;
    }
    if (changed()) continue;
    const save = wasSent(row) ? await emptySave(row) : row;
    for (const file of save.attachments) await pinPicked(file.fileId);
    if (!ownSave(save) || changed()) continue;
    latest.set(id, save);
    remember(save);
    const draft: Draft = { text: save.text, attachments: save.attachments, level: 'normal', secrets: save.secrets ?? [], ...(save.returnedIds?.length ? { returnedIds: save.returnedIds } : {}),
      ...(save.lost?.length ? { notSent: `Not kept on this device: ${save.lost.join(', ')}. Please add it again.` } : {}) };
    const entry = map.get(id);
    untouched.delete(id);
    if (entry) entry.value = { ...draft, ...(entry.peek().replyTo ? { replyTo: entry.peek().replyTo } : {}) };
    else addDraft(id, draft);
  }
  if (kept.length && rpc.status.peek() === 'open') void sender.run().catch(() => undefined);
}

export function updateDraft(conversationId: string, patch: Partial<Draft>): void {
  const entry = draftFor(conversationId);
  untouched.delete(conversationId);
  const current = entry.value;
  const removed = patch.attachments ? current.attachments.filter((file) =>
    isLocalFile(file.fileId) && !patch.attachments!.some((next) => next.fileId === file.fileId)) : [];
  const moved = patch.text !== undefined && !('marks' in patch) && current.marks ? { marks: shiftMarks(current.text, patch.text, current.marks) } : {};
  if (patch.text !== undefined && patch.text !== current.text) forgetRecording(conversationId);
  entry.value = { ...current, ...patch, ...moved };
  clearTimeout(timers.get(conversationId));
  timers.set(conversationId, setTimeout(() => persist(conversationId), SAVE_DELAY));
  if (removed.length) {
    void persistRestoredDraft(conversationId).then((saved) => saved ? releaseChatFiles(removed) : undefined).catch(() => undefined);
  }
}

/** C6: the next message of this chat answers `messageId` (null: no reply). Nothing to save – it is not persisted. */
export function setReply(conversationId: string, messageId: string | null): void {
  const entry = draftFor(conversationId);
  const next = { ...entry.value };
  if (messageId) next.replyTo = messageId;
  else delete next.replyTo;
  entry.value = next;
}

/** Writes a pending draft immediately (chat switch, window unload, before restart). */
export function flushDraft(conversationId: string): void {
  if (!timers.has(conversationId)) return;
  clearTimeout(timers.get(conversationId));
  persist(conversationId);
}

/** Android's silent restart must also preserve drafts in chats that are not on screen (including local ones). */
export function hasRestartDraft(): boolean {
  for (const entry of map.values()) {
    const draft = entry.peek();
    if (draft.text || draft.attachments.length || draft.secrets?.length || draft.replyTo || draft.level !== 'normal') return true;
  }
  return false;
}

/** Flushes queued saves across chats, including chats no longer open. */
export function flushAllDrafts(): void {
  for (const id of [...timers.keys()]) flushDraft(id);
}

export function clearDraft(conversationId: string): void {
  emptyDraft(conversationId);
  persist(conversationId);
}

/**
 * The chat outbox holds the sent line: the saved draft is emptied – unless the field holds newer text (its own save is pending). A reply
 * picked or cancelled meanwhile replaced the empty draft but is no change of what was saved: the field's reply stays, the sent text goes.
 */
export function clearSent(conversationId: string, empty: Draft): void {
  const now = draftFor(conversationId).peek();
  if (now === empty) clearDraft(conversationId);
  else if (!timers.has(conversationId) && !now.text && !now.attachments.length && !now.secrets?.length) persist(conversationId);
}

/** Nothing in it to send: no words, files or secrets (a picked reply or level alone is nothing). */
export const isBlank = (draft: Draft): boolean => !draft.text.trim() && !draft.attachments.length && !draft.secrets?.length;

/** Empties the field now (a Send: the chat outbox holds the line); the saved draft stays until clearDraft. */
export function emptyDraft(conversationId: string): Draft {
  untouched.delete(conversationId);
  const empty: Draft = { text: '', attachments: [], level: 'normal' };
  draftFor(conversationId).value = empty;
  clearTimeout(timers.get(conversationId));
  timers.delete(conversationId);
  return empty;
}

/** This PC's chats took other ids (lib/moved-ids.ts): the words in a field stay in the field of the same chat. */
function moveDrafts(to: IdMover): void {
  const moved = [...map].filter(([id]) => to(id) !== id)
    .map(([id, entry]) => ({ chat: to(id), entry, same: untouched.has(id), typing: timers.has(id), save: latest.get(id) }));
  for (const id of [...map.keys()].filter((key) => to(key) !== key)) { // all of them first: a new id can be another chat's old one
    clearTimeout(timers.get(id));
    for (const kept of [timers, latest, untouched, unkept, map]) kept.delete(id);
  }
  moveDraftSpeech(to);
  for (const { chat, entry, same, typing, save } of moved) {
    for (const file of entry.peek().attachments) void movePicked(file.fileId, chat).catch(() => undefined);
    map.set(chat, entry); // the same signal: an open field keeps its words
    if (same) untouched.add(chat);
    if (typing || save) void persist(chat); // an answered save moved with the PC's own ids
    if (save) void withPickedLock(() => dropSave(save)).catch(() => undefined);
  }
  if (moved.length) entries.value = entries.peek() + 1;
}
onIdsMoved(moveDrafts);

if (typeof window !== 'undefined') window.addEventListener('pagehide', flushAllDrafts);
