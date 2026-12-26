// Per-chat composer drafts: text, attachments, the message level and the reply (both in memory only), kept across
// navigation and saved through ui.saveDraft (debounced 600 ms; flushed on chat switch/unload). A save the PC has not
// answered is this device's row 'owner-draft:<chat>' (pwa/idb.ts): it goes again after every (re)connect, and after a reload it
// is the field again (startDraftSaves), so an emptied field never comes back from an older save.
// A member's draft is browser-only (ui.saveDraft is not open to members): its row 'person-draft:<person>:<chat>' is the only copy.
// Two windows of this device share these rows; which of them a window may empty or remove: draft-rows.ts.
// A draft with a file picked on this device lives in the row 'draft:<session>/<chat>' instead (draft-store.ts), also once the PC
// has a copy: the file's bytes are here until the message is sent. Its words move between the two rows with its last picked file.
// A Send hands this very Draft to the chat outbox (composer/send.ts, chat/pending-sends.ts). A 'local:' key (the quick
// composer) is kept in memory only. Dictated text keeps its hidden marks in memory (draft-marks.ts); a text change moves them, and a
// recording of the old words is no longer theirs (draft-speech.ts). The fields themselves: draft-fields.ts.
// Owns: the persistence of the drafts. Never: sends messages, or repeats a save the runtime refused.

import type { Attachment } from '../../../shared/model/chat.ts';
import { authorConnected, localAuthor } from '../../lib/draft-author.ts';
import { UploadRefused } from '../../lib/files.ts';
import { isLocalFile, ownFiles, pickedScope, pinPicked, withPickedLock } from '../../lib/local-file-store.ts';
import { dropLocalFile, saveLocalFile, uploadLocalFile } from '../../lib/local-files.ts';
import { can, negotiated, session } from '../../lib/session.ts';
import { Outbox, pageStorage, type Delivered } from '../../lib/outbox.ts';
import { RpcError, rpc } from '../../lib/rpc.ts';
import { toastError } from '../../lib/toasts.ts';
import { draftFields, LOCAL_PREFIX, type Draft, type Fields } from './draft-fields.ts';
import { unanswered } from '../../lib/rpc-error.ts';
import { shiftMarks } from './draft-marks.ts';
import { draftRows, isBlank, savedPart, wasBefore } from './draft-rows.ts';
import { forgetRecording } from './draft-speech.ts';
import { dropSave, dropUnscoped, emptySave, finishSave, hasPicks, remember, retireSave, seenRevision, sentRevisions, valid, writeSave } from './draft-store.ts';
import type { DraftSave } from './draft-store.ts';

export { isBlank } from './draft-rows.ts';
export type { Draft, SavedDrafts, SendLevel } from './draft-fields.ts';

const page = draftFields();
const { active, touch } = page;
export const { draftFor, draftText, draftsSeeded, draftKnown, seedDrafts, heldDrafts, setReply, hasRestartDraft } = page;

/** Each company has its own IndexedDB (desktop userData or the pairing's origin).
 * Inside it an unknown PWA identity has no persistent keys, even before the first session answer. */
export function draftScope(): string {
  return localAuthor();
}

/** The last session may still show its fields offline. Don't queue their bytes onto an unknown next connection, on the desktop either. */
export function draftConnected(): boolean {
  return authorConnected();
}

const SAVE_DELAY = 600;
const nothing = () => undefined;

/** This page's hand on the rows this device keeps. */
const rows = draftRows();

/** The PC keeps the drafts of the owner and of the owner's devices, never a member's. */
const delivers = (scope: Fields) => scope.person === undefined;
const canDeliver = (scope: Fields) => active.peek() === scope && delivers(scope) && draftConnected() && can('ui.saveDraft');

/** Another window's draft is newer: this save goes nowhere. */
function forget({ latest }: Fields, save: DraftSave): false {
  if (latest.get(save.conversationId) === save) latest.delete(save.conversationId);
  return false;
}

// Keep the bytes of a refused file without holding up saves in unrelated chats. A new edit tries again.
const refused = new WeakSet<DraftSave>();

/**
 * One try, at once from persist and again by the outbox's loop: the draft as it is now (a change since the entry was written is
 * the newer save). A refusal or an answered failure is not repeated; only a lost link waits – and so does a try whose save a
 * newer one of this page replaced meanwhile. Picked files go up first; only a confirmed save counts for them.
 */
async function trySave(scope: Fields, save: DraftSave): Promise<{ outcome: Delivered; confirmed: boolean }> {
  const id = save.conversationId, { latest, map } = scope;
  const waiting = { outcome: 'waiting' as const, confirmed: false };
  if (latest.get(id) !== save || !canDeliver(scope)) return waiting;
  const draft = map.get(id)?.peek() ?? save;
  const local = hasPicks(draft);
  // Send empties the field before its queue write has a receipt. A reconnect in between
  // must not turn the previous picked save into an acknowledged clear.
  if ((local || hasPicks(save)) && draft.attachments !== save.attachments) return waiting;
  let outcome: Delivered = 'sent';
  try {
    let attachments = draft.attachments;
    // Never restore a file that was removed or that Send took while the upload was running.
    const unchanged = () => map.get(id)?.peek() === draft && latest.get(id) === save;
    if (local) {
      const connection = session.peek();
      const same = () => unchanged() && !scope.timers.has(id) && session.peek() === connection && canDeliver(scope) && ownFiles(draft.attachments);
      attachments = [];
      for (const file of draft.attachments) {
        if (!same()) return waiting;
        attachments.push(await uploadLocalFile(file, id));
      }
      if (!same()) return waiting;
    }
    await rpc.call('ui.saveDraft', { conversationId: id, ...savedPart(draft), attachments });
    if (local) {
      if (!unchanged()) return waiting;
      // A PC draft is a copy, not a Send acknowledgement. Even a PC that saves fewer files
      // or is unavailable on the next launch must not cost us a chip or its offline preview.
      save.synced = true;
      return { outcome: 'sent', confirmed: true };
    }
  } catch (error) {
    if (local) {
      if (error instanceof UploadRefused || (error instanceof RpcError && error.code !== 'unavailable')) refused.add(save);
      return waiting; // only a confirmed save may forget this device's file
    }
    outcome = !draftConnected() || active.peek() !== scope || unanswered(error, rpc.status.peek() === 'open') ? 'waiting' : 'refused';
  }
  // A newer save owns the row, but Attach still needs this particular answer.
  const confirmed = outcome === 'sent';
  if (latest.get(id) !== save) return { outcome: 'waiting', confirmed };
  if (outcome !== 'waiting') latest.delete(id);
  return { outcome, confirmed };
}

/** The PC answered: the row goes, unless a newer one was written meanwhile; one with picked files stays, marked as saved. */
async function settle(scope: Fields, save: DraftSave, confirmed: boolean): Promise<void> {
  const { conversationId } = save;
  if (save.scope) await withPickedLock(() => finishSave(save)).catch(nothing);
  await rows.settle(scope, save, confirmed, () => scope.latest.has(conversationId) && scope.latest.get(conversationId) !== save);
}

/** Tries a save now; true once the PC has it. */
function deliver(scope: Fields, save: DraftSave): Promise<boolean> {
  return trySave(scope, save).then(({ outcome, confirmed }) => {
    if (outcome !== 'waiting') void settle(scope, save, confirmed);
    return confirmed;
  }, () => false);
}

// Only drafts a PC keeps have a delivery loop. It keeps nothing itself: the rows change in draft-rows.ts and draft-store.ts alone.
// Replay only after restore has identified this page's pending entries. A chat with a pending change saves it anyway.
const sender = new Outbox<DraftSave>({ prefix: 'draft-saves:', key: (save) => save.conversationId, at: (save) => save.at, valid }, null).delivery(async (save) => {
  const scope = active.peek();
  if (scope.latest.get(save.conversationId) !== save) return 'waiting';
  if (!save.scope && await rows.overtaken(scope, save)) {
    forget(scope, save);
    return 'refused';
  }
  const { outcome, confirmed } = await trySave(scope, save);
  if (outcome !== 'waiting') await settle(scope, save, confirmed);
  return outcome;
}, {
  list: async () => {
    const scope = active.peek();
    return !canDeliver(scope) ? []
      : [...scope.latest.values()].filter((save) => !save.synced && !refused.has(save) && !scope.timers.has(save.conversationId)).sort((a, b) => a.at - b.at);
  },
});
sender.start();
const sendSaves = () => { void sender.run().catch(nothing); };
negotiated.subscribe((info) => {
  if (info && delivers(active.peek()) && active.peek().latest.size) sendSaves();
});

/** What a Send takes over: the chat's newest save and the one storage holds. After a reload they are that line, no draft (startDraftSaves). */
export function savedRevisions(conversationId: string): string[] {
  const { latest, seen } = active.peek(), save = latest.get(conversationId);
  return [...new Set([save?.revision ?? save?.rev, seen.get(conversationId)?.rev, seenRevision(conversationId)])].filter((revision) => revision !== undefined);
}

/** Keeps a draft without picked files on this device; the row that held it with its files goes. */
async function store(scope: Fields, save: DraftSave) {
  const id = save.conversationId;
  const outcome = await rows.store(scope, save);
  if (outcome === 'kept') await dropUnscoped(save).catch(nothing);
  if (seenRevision(id, scope.picked) !== undefined && (outcome !== 'failed' || isBlank(save))) {
    await withPickedLock(async () => {
      const now = scope.latest.get(id);
      if (!now || !hasPicks(now)) await retireSave(scope.picked, id);
    }).catch(nothing);
  }
  return outcome;
}

/** Chats whose picked files this device could not keep: told once, until a save works, not after every pause in typing. */
const unkept = new Set<string>();

/** Keeps a draft with picked files on this device: true once storage holds its words and every file. */
function keepPicks(scope: Fields, save: DraftSave): Promise<boolean> {
  const id = save.conversationId;
  const newest = () => scope.latest.get(id) === save;
  const here = () => scope.picked === pickedScope();
  // Don't publish a dangling chip or overwrite a newer draft if copying a large file took time.
  const kept = withPickedLock(async () => {
    const lost: Attachment[] = [];
    if (here()) for (const file of save.attachments) await saveLocalFile(file.fileId).catch(() => lost.push(file));
    if (!newest()) return false;
    const whole = await writeSave(save, here() ? lost : []); // the last words before another session came are kept for their own
    await rows.settle(scope, save, false, () => !newest());
    return whole;
  }).catch(() => false);
  void kept.then((ok) => {
    if (!newest() || !here()) return;
    if (ok) unkept.delete(id);
    else if (!unkept.has(id) && scope.map.get(id)?.peek().attachments === save.attachments) { // not once Send took them: the line says it
      unkept.add(id);
      toastError(new Error('Keep this page open until you send the file.'), 'The draft could not be saved on this device');
    }
    if (delivers(scope) && rpc.status.peek() === 'open') sendSaves();
  });
  return kept;
}

/** The chat's save as its field is now, and its place as the newest; nothing for a field that keeps no draft. */
function newSave(conversationId: string, scope: Fields): DraftSave | undefined {
  clearTimeout(scope.timers.get(conversationId));
  scope.timers.delete(conversationId);
  const draft = scope.map.get(conversationId)?.peek();
  if (!draft || scope.person === '' || conversationId.startsWith(LOCAL_PREFIX)) return; // 'local:' is no chat: the drafts table would refuse it
  const save: DraftSave = rows.saveOf(conversationId, draft);
  if (hasPicks(save)) Object.assign(save, { scope: scope.picked, revision: save.rev });
  scope.latest.set(conversationId, save);
  return save;
}

/**
 * True only once the PC (or, for a member and for a draft with picked files, this device's storage) has the draft. `leaving`: the page
 * closes, nothing can wait.
 */
function persist(conversationId: string, scope = active.peek(), leaving = false): Promise<boolean> {
  const save = newSave(conversationId, scope);
  if (!save) return Promise.resolve(false);
  if (save.scope) return keepPicks(scope, save);
  const kept = store(scope, save); // before anything goes out: a reload or a lost link must not lose it
  // The local entry, including an emptied field, wins over a stale device snapshot at the next start.
  if (!delivers(scope)) return kept.then((outcome) => !!pageStorage && outcome === 'kept');
  if (leaving || !pageStorage || !isBlank(save)) return deliver(scope, save);
  return kept.then((outcome) => outcome === 'newer' ? forget(scope, save) : deliver(scope, save));
}

/** Attach needs a confirmed save, even on a retry when the chip is already in the field. */
export function saveDraftNow(conversationId: string): Promise<boolean> {
  return persist(conversationId);
}

/**
 * Writes the field as it is now to this device alone, without waiting for a PC: true once its storage holds all of it (or there is none).
 * What a PC keeps goes there afterwards. Whoever deletes another copy of the words or files waits for this.
 */
export async function saveDraftLocally(conversationId: string): Promise<boolean> {
  const scope = active.peek(), save = newSave(conversationId, scope);
  if (!save) return false;
  if (save.scope) return await keepPicks(scope, save) || !pageStorage;
  const outcome = await store(scope, save);
  if (outcome === 'newer') forget(scope, save); // an empty field: nothing of it is lost
  if (delivers(scope)) sendSaves();
  return outcome !== 'failed';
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
    for (const { map } of page.all()) for (const entry of map.values()) for (const file of entry.peek().attachments) used.add(file.fileId);
    for (const file of local) if (!used.has(file.fileId)) await dropLocalFile(file.fileId);
  });
}

let savesStarted = false;
let restoring = Promise.resolve();

/** Wait for this identity's local draft before deciding a missing chip needs recovery. */
export function draftsReady(): Promise<void> {
  return restoring;
}

/**
 * At page start (chat/pending-sends.ts startChatOutbox): the saves a reload left are the field again – they are newer than
 * anything a PC or this device's copy holds – and go to the PC with the next connect.
 */
export function startDraftSaves(): void {
  if (savesStarted) return;
  savesStarted = true;
  // A phone can start with a cached member and only later become an owner's device (or the other way round).
  active.subscribe((scope) => {
    restoring = scope.prefix ? restore(scope) : Promise.resolve();
  });
}

/** Changed here since the start (a save of it may be answered already): it wins over what storage held. */
const changed = ({ map, untouched }: Fields, id: string) => map.has(id) && !untouched.has(id);

async function restore(scope: Fields): Promise<void> {
  const left = rows.left(scope);
  await withPickedLock(async () => restorePicks(scope, await left)).catch(nothing); // first: a chat with both shows the one with the files
  await restoreRows(scope, await left);
  if (active.peek() === scope && delivers(scope) && scope.latest.size && rpc.status.peek() === 'open') sendSaves();
}

function show(scope: Fields, save: DraftSave): void {
  rows.restored(scope, save);
  scope.latest.set(save.conversationId, save);
  page.show(save.conversationId, { text: save.text, attachments: save.attachments, level: 'normal', secrets: save.secrets ?? [], ...(save.returnedIds?.length ? { returnedIds: save.returnedIds } : {}),
    ...(save.lost?.length ? { notSent: `Not kept on this device: ${save.lost.join(', ')}. Please add it again.` } : {}) });
}

// A page that ended between a Send and the clearing of its draft left both. Sharing a file or the words proves nothing:
// another page can hold an independent draft with the same file. So a line names the saves it took over (savedRevisions).
async function restorePicks(scope: Fields, plain: readonly DraftSave[]): Promise<void> {
  const kept = (await pageStorage?.values('draft:') ?? []).filter((row): row is DraftSave => valid(row) && row.scope === scope.picked && ownFiles(row.attachments));
  const sent = kept.length ? await sentRevisions() : new Set<string>();
  const wasSent = (save: DraftSave) => save.revision !== undefined && sent.has(save.revision);
  kept.sort((a, b) => Number(wasSent(a)) - Number(wasSent(b)) || Number(hasPicks(b)) - Number(hasPicks(a)) || b.at - a.at);
  for (const row of kept) {
    const id = row.conversationId;
    // Its files left the draft, and the page ended before this row did; or it is words alone, as an older version kept them here: the later words win.
    if (plain.some((next) => next.conversationId === id && (wasBefore(row.rev, next.rev) || !hasPicks(row) && row.at < next.at))) {
      await dropSave(row);
      void releaseChatFiles(row.attachments).catch(nothing);
      continue;
    }
    if (changed(scope, id)) {
      if (wasSent(row)) await dropSave(row);
      else if (!hasPicks(row) && seenRevision(id, scope.picked) === undefined) { // written over while they were read: they go with the field's save
        remember(row);
        const now = scope.map.get(id);
        if (now && !isBlank(now.peek()) && !scope.timers.has(id)) void persist(id, scope); // that save is through; an emptied field's comes with its Send
      }
      continue;
    }
    const save = wasSent(row) ? await emptySave(row) : row;
    for (const file of save.attachments) await pinPicked(file.fileId);
    if (active.peek() !== scope || changed(scope, id)) continue;
    remember(save);
    show(scope, save);
  }
}

async function restoreRows(scope: Fields, kept: readonly DraftSave[]): Promise<void> {
  const sent = kept.length ? await sentRevisions().catch(() => new Set<string>()) : new Set<string>();
  if (active.peek() !== scope) return;
  for (const row of kept) {
    if (changed(scope, row.conversationId)) {
      const now = scope.latest.get(row.conversationId);
      if (now && wasBefore(row.rev, now.rev)) void rows.settle(scope, now, false, () => false); // a file joined the draft, and the page ended before this row went
      continue;
    }
    show(scope, row);
    if (!row.rev || !sent.has(row.rev)) continue;
    const empty = rows.saveOf(row.conversationId, { text: '', attachments: [] }); // the PC's own copy of that draft has to go too
    show(scope, empty);
    void rows.store(scope, empty);
  }
}

export function updateDraft(conversationId: string, patch: Partial<Draft>): void {
  const scope = active.peek(), { timers } = scope;
  const entry = draftFor(conversationId);
  touch(scope, conversationId);
  const current = entry.value;
  const removed = patch.attachments ? current.attachments.filter((file) =>
    isLocalFile(file.fileId) && !patch.attachments!.some((next) => next.fileId === file.fileId)) : [];
  const moved = patch.text !== undefined && !('marks' in patch) && current.marks ? { marks: shiftMarks(current.text, patch.text, current.marks) } : {};
  if (patch.text !== undefined && patch.text !== current.text) forgetRecording(conversationId);
  entry.value = { ...current, ...patch, ...moved };
  clearTimeout(timers.get(conversationId));
  timers.set(conversationId, setTimeout(() => persist(conversationId, scope), SAVE_DELAY));
  if (removed.length) void saveDraftLocally(conversationId).then((saved) => saved ? releaseChatFiles(removed) : undefined).catch(nothing);
}

/** Writes a pending draft immediately (chat switch, window unload, before restart). */
export function flushDraft(conversationId: string, scope = active.peek(), leaving = false): void {
  if (scope.timers.has(conversationId)) void persist(conversationId, scope, leaving);
}

/** The page closes or restarts: flushes queued saves across chats, including chats no longer open. */
export function flushAllDrafts(): void {
  for (const scope of page.all()) {
    for (const id of [...scope.timers.keys()]) flushDraft(id, scope, true);
  }
}

export function clearDraft(conversationId: string): void {
  emptyDraft(conversationId);
  void persist(conversationId);
}

/**
 * The chat outbox holds the sent line: the saved draft is emptied – unless the field holds newer text (its own save is pending). A reply
 * picked or cancelled meanwhile replaced the empty draft but is no change of what was saved: the field's reply stays, the sent text goes.
 */
export function emptyForSend(conversationId: string): () => void {
  const scope = active.peek();
  const field = draftFor(conversationId);
  const empty = emptyDraft(conversationId);
  return () => {
    const now = field.peek();
    if (now === empty || (!scope.timers.has(conversationId) && !now.text && !now.attachments.length && !now.secrets?.length)) {
      void persist(conversationId, scope);
    }
  };
}

/** Empties the field now (a Send: the chat outbox holds the line); the saved draft stays until clearDraft. */
export function emptyDraft(conversationId: string): Draft {
  const scope = active.peek(), { timers } = scope;
  const empty: Draft = { text: '', attachments: [], level: 'normal' };
  draftFor(conversationId).value = empty;
  touch(scope, conversationId);
  clearTimeout(timers.get(conversationId));
  timers.delete(conversationId);
  return empty;
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', flushAllDrafts);
