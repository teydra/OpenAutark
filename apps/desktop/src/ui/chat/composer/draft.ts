// The page's drafts: fields in draft-fields.ts, plain rows in draft-rows.ts, picked slots in draft-store.ts.
// The field's original reference and pairing travel with each timer, retry and Send receipt. A number is only
// an address for a synchronous UI action or one checked call. Local utilities never get a durable chat row.
// Owns: persistence across a lost connection, restart or change of address. Never: sends messages.

import type { Attachment } from '../../../shared/model/chat.ts';
import { checkChatTarget, resolveChat } from '../../lib/chat-target.ts';
import { authorConnected, localAuthor } from '../../lib/draft-author.ts';
import { UploadRefused } from '../../lib/files.ts';
import { isLocalFile, pickedScope, pinPicked, withPickedLock } from '../../lib/local-file-store.ts';
import { saveLocalFile, uploadLocalFile } from '../../lib/local-files.ts';
import { can, negotiated, session, sessionConnection } from '../../lib/session.ts';
import { Outbox, pageStorage, type Delivered } from '../../lib/outbox.ts';
import { RpcError, rpc } from '../../lib/rpc.ts';
import { toastError } from '../../lib/toasts.ts';
import { draftFields, draftTarget, LOCAL_PREFIX, ownAttachments, type Draft, type Fields } from './draft-fields.ts';
import { unanswered } from '../../lib/rpc-error.ts';
import { shiftMarks } from './draft-marks.ts';
import { draftRows, isBlank, savedPart, wasBefore } from './draft-rows.ts';
import { forgetRecording } from './draft-speech.ts';
import { dropSave, PICKED_DRAFT, releaseUnused, emptySave, finishSave, hasPicks, pickedOvertaken, remember, retireSave, seenRevision, sentRevisions, valid, writeSave } from './draft-store.ts';
import type { DraftSave } from './draft-store.ts';
import { draftWake } from './draft-wake.ts';

export { draftTarget };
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

const rows = draftRows();

/** The PC keeps the drafts of the owner and of the owner's devices, never a member's. */
const delivers = (scope: Fields) => scope.person === undefined;
const canDeliver = (scope: Fields) => active.peek() === scope && delivers(scope) && draftConnected() && !!session.peek()?.chatRefs && can('ui.saveDraft');

/** Another window's draft is newer: this save goes nowhere. */
function forget({ latest }: Fields, save: DraftSave): false {
  if (latest.get(save.chatRef) === save) latest.delete(save.chatRef);
  return false;
}

const wake = draftWake(active, (scope) => { restoring = restore(scope); }, () => sendSaves());
const { resolved } = wake;
const inFlight = new WeakSet<DraftSave>();

async function trySave(scope: Fields, save: DraftSave, confirm?: () => void): Promise<Delivered> {
  const ref = save.chatRef, { latest, map } = scope;
  if (latest.get(ref) !== save || !canDeliver(scope) || !resolved(scope, ref) || inFlight.has(save)) return 'waiting';
  const target = resolveChat(ref), draft = map.get(ref)?.peek(), connection = sessionConnection();
  if (!target || !draft || !ownAttachments(draft.attachments, ref)) return 'refused';
  // Send empties the field before the outbox holds the line. Never send that empty field until its own save.
  if (isBlank(draft) !== isBlank(save) || ((hasPicks(draft) || hasPicks(save)) && draft.attachments !== save.attachments)) return 'refused';
  const same = () => {
    const now = map.get(ref)?.peek();
    return latest.get(ref) === save && !!now && now.text === draft.text && now.attachments === draft.attachments && now.secrets === draft.secrets
      && !scope.timers.has(ref) && canDeliver(scope) && sessionConnection() === connection && resolved(scope, ref)
      && resolveChat(ref)?.conversationId === target.conversationId;
  };
  inFlight.add(save);
  try {
    let attachments = draft.attachments;
    if (hasPicks(draft)) {
      attachments = [];
      for (const file of draft.attachments) {
        if (await pickedOvertaken(save)) { forget(scope, save); return 'refused'; }
        if (!same()) return 'waiting';
        attachments.push(await uploadLocalFile(file, target));
      }
    }
    // A replacement may have arrived in the same slot during the upload. A sent slot's clear needs the same check.
    if (save.scope && await pickedOvertaken(save)) { forget(scope, save); return 'refused'; }
    if (!same()) return 'waiting';
    checkChatTarget(target);
    const answer = await rpc.call('ui.saveDraft', { ...target, ...savedPart(draft), attachments });
    // Attach needs the answer to this call even if typing continued. Only the unchanged save may settle.
    if (answer?.ok && canDeliver(scope) && sessionConnection() === connection && resolveChat(ref)?.conversationId === target.conversationId) confirm?.();
    if (!same() || !answer?.ok) return 'waiting';
    if (hasPicks(draft)) save.synced = true; // the PC keeps a copy; this device still needs the file
    else latest.delete(ref);
    return 'sent';
  } catch (error) {
    if (!same() || unanswered(error, rpc.status.peek() === 'open')) return 'waiting';
    if (error instanceof UploadRefused || error instanceof RpcError || !save.scope) {
      wake.refuse(scope, save, target.conversationId, error instanceof RpcError && error.code === 'unavailable');
      return 'refused';
    }
    return 'waiting';
  } finally {
    inFlight.delete(save);
    if (latest.get(ref) === save && canDeliver(scope) && resolved(scope, ref)
      && (sessionConnection() !== connection || resolveChat(ref)?.conversationId !== target.conversationId)) sendSaves();
  }
}

/** The PC answered: the row goes, unless a newer one was written meanwhile; one with picked files stays, marked as saved. */
async function settle(scope: Fields, save: DraftSave): Promise<void> {
  const pending = () => scope.latest.has(save.chatRef) && scope.latest.get(save.chatRef) !== save;
  if (save.scope) await withPickedLock(() => finishSave(save)).catch(nothing);
  await rows.settle(scope, save, true, pending);
}

/** Tries a save now; true once the PC has it. */
function deliver(scope: Fields, save: DraftSave): Promise<boolean> {
  let confirmed = false;
  return trySave(scope, save, () => { confirmed = true; }).then((outcome) => {
    if (outcome === 'sent') void settle(scope, save);
    return confirmed;
  }, () => false);
}

// Only drafts a PC keeps have a delivery loop. It keeps nothing itself: the rows change in draft-rows.ts and draft-store.ts alone.
// Replay only after restore has identified this page's pending entries. A chat with a pending change saves it anyway.
const sender = new Outbox<DraftSave>({ prefix: 'draft-saves:', key: (save) => save.chatRef, at: (save) => save.at, valid }, null).delivery(async (save) => {
  const scope = active.peek();
  if (scope.latest.get(save.chatRef) !== save) return 'waiting';
  if (!save.scope && await rows.overtaken(scope, save)) {
    forget(scope, save);
    return 'refused';
  }
  const outcome = await trySave(scope, save);
  if (outcome === 'sent') await settle(scope, save);
  return outcome;
}, {
  list: async () => {
    const scope = active.peek();
    return !canDeliver(scope) ? []
      : [...scope.latest.values()].filter((save) => !save.synced && !wake.paused(scope, save) && !inFlight.has(save)
        && !scope.timers.has(save.chatRef) && resolved(scope, save.chatRef)).sort((a, b) => a.at - b.at);
  },
});
sender.start();
const sendSaves = () => { void sender.run().catch(nothing); };
negotiated.subscribe((info) => {
  if (!info) return;
  const scope = active.peek();
  if (!delivers(scope) || !scope.latest.size) return;
  wake.negotiated(scope);
  sendSaves();
});

/** What a Send takes over: the chat's newest save and the one storage holds. After a reload they are that line, no draft (startDraftSaves). */
export function savedRevisions(conversationId: string): string[] {
  const ref = draftTarget(conversationId)?.chatRef;
  if (!ref) return [];
  const { latest, seen } = active.peek(), save = latest.get(ref);
  return [...new Set([save?.revision ?? save?.rev, seen.get(ref)?.rev, seenRevision(ref)])].filter((revision) => revision !== undefined);
}

/** Keeps a draft without picked files on this device; the row that held it with its files goes. */
async function store(scope: Fields, save: DraftSave) {
  const id = save.chatRef;
  const outcome = await rows.store(scope, save);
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
  const id = save.chatRef;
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
function newSave(ref: string, scope: Fields): DraftSave | undefined {
  clearTimeout(scope.timers.get(ref));
  scope.timers.delete(ref);
  const draft = scope.map.get(ref)?.peek(), id = scope.numbers.get(ref);
  if (!draft || !scope.prefix || !id) return;
  const save: DraftSave = rows.saveOf(id, ref, draft);
  if (hasPicks(save)) Object.assign(save, { scope: scope.picked, revision: save.rev });
  wake.edited(scope, ref);
  scope.latest.set(ref, save);
  return save;
}

/** True only once the PC (or this device, for a member or a draft with picked files) has the draft. */
function persist(ref: string, scope = active.peek()): Promise<boolean> {
  const save = newSave(ref, scope);
  if (!save) return Promise.resolve(false);
  if (save.scope) return keepPicks(scope, save);
  const kept = store(scope, save); // before anything goes out: a reload or a lost link must not lose it
  // The local entry, including an emptied field, wins over a stale device snapshot at the next start.
  if (!delivers(scope)) return kept.then((outcome) => !!pageStorage && outcome === 'kept');
  if (!pageStorage || !isBlank(save)) return deliver(scope, save);
  return kept.then((outcome) => outcome === 'newer' ? forget(scope, save) : deliver(scope, save));
}

/** Attach needs a confirmed save, even on a retry when the chip is already in the field. */
export function saveDraftNow(conversationId: string): Promise<boolean> {
  const ref = draftTarget(conversationId)?.chatRef;
  return ref ? persist(ref) : Promise.resolve(false);
}

/**
 * Writes the field as it is now to this device alone, without waiting for a PC: true once its storage holds all of it (or there is none).
 * What a PC keeps goes there afterwards. Whoever deletes another copy of the words or files waits for this.
 */
export async function saveDraftLocally(conversationId: string): Promise<boolean> {
  const ref = draftTarget(conversationId)?.chatRef;
  return ref ? keepLocal(active.peek(), ref) : false;
}

async function keepLocal(scope: Fields, ref: string): Promise<boolean> {
  const save = newSave(ref, scope);
  if (!save) return false;
  if (save.scope) return await keepPicks(scope, save) || !pageStorage;
  const outcome = await store(scope, save);
  if (outcome === 'newer') forget(scope, save); // an empty field: nothing of it is lost
  if (delivers(scope)) sendSaves();
  return outcome !== 'failed';
}

/**
 * Before a restart: true when it takes nothing from this chat's field. An empty field never holds it back: a newer draft from another
 * window, or a PC that does not answer, loses no words here. Words are kept on this device first and go to the PC from there, after the
 * start at the latest: a busy PC's answer has no time limit, so only a device that cannot keep them waits for it.
 */
export async function draftOutlivesRestart(conversationId: string): Promise<boolean> {
  if (isBlank(draftFor(conversationId).peek())) { await saveDraftLocally(conversationId).catch(nothing); return true; }
  return !!pageStorage && await saveDraftLocally(conversationId) || await saveDraftNow(conversationId);
}

export async function releaseChatFiles(files: readonly Attachment[], exceptLineId?: string, ref?: string): Promise<void> {
  if (ref) await releaseUnused(page.all, files, exceptLineId, ref);
}

let savesStarted = false;
let restoring = Promise.resolve();

/** Wait for this identity's local draft before deciding a missing chip needs recovery. */
export function draftsReady(): Promise<void> {
  return restoring;
}

/** The saves a reload left win over the PC or a snapshot and go to the PC with the next connect. */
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
  // Replay can remove a line while this page waits for the file lock. Start reading its proof now,
  // then merge any revisions that arrived while the reads were in flight, even across a gap in the chat list.
  const author = localAuthor(), first = sentRevisions(author, scope.sent).catch(nothing), left = rows.left(scope);
  await withPickedLock(async () => {
    await first;
    await restorePicks(scope, await left, author); // first: a chat with both shows the one with the files
  }).catch(nothing);
  await first;
  await restoreRows(scope, await left, author);
  if (active.peek() === scope && delivers(scope) && scope.latest.size && rpc.status.peek() === 'open') sendSaves();
}

function show(scope: Fields, save: DraftSave, seen = save): void {
  scope.numbers.set(save.chatRef, save.conversationId);
  rows.restored(scope, seen);
  scope.latest.set(save.chatRef, save);
  page.show(save.chatRef, { text: save.text, attachments: save.attachments, level: 'normal', secrets: save.secrets ?? [], ...(save.returnedIds?.length ? { returnedIds: save.returnedIds } : {}),
    ...(save.lost?.length ? { notSent: `Not kept on this device: ${save.lost.join(', ')}. Please add it again.` } : {}) });
}

// A page that ended between a Send and the clearing of its draft left both. Sharing a file or the words proves nothing:
// another page can hold an independent draft with the same file. So a line names the saves it took over (savedRevisions).
async function restorePicks(scope: Fields, plain: readonly DraftSave[], author: string): Promise<void> {
  const kept = (await pageStorage?.values(PICKED_DRAFT + encodeURIComponent(scope.picked) + '/') ?? []).filter((row): row is DraftSave =>
    valid(row) && !!row.revision && row.scope === scope.picked && ownAttachments(row.attachments, row.chatRef));
  const wasSent = kept.length ? await sentRevisions(author, scope.sent) : () => false;
  kept.sort((a, b) => Number(wasSent(a)) - Number(wasSent(b)) || Number(hasPicks(b)) - Number(hasPicks(a)) || b.at - a.at);
  for (const row of kept) {
    const id = row.chatRef;
    if (!resolved(scope, id, true)) continue;
    // Its files left the draft, and the page ended before this row did; or it is words alone, as an older version kept them here: the later words win.
    if (plain.some((next) => next.chatRef === id && (wasBefore(row.rev, next.rev) || !hasPicks(row) && row.at < next.at))) {
      await dropSave(row);
      void releaseChatFiles(row.attachments, undefined, id).catch(nothing);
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
    for (const file of save.attachments) {
      if (!resolved(scope, id, true)) break;
      await pinPicked(file.fileId, id);
    }
    if (!resolved(scope, id, true) || changed(scope, id)) continue;
    remember(save);
    show(scope, save);
  }
}

async function restoreRows(scope: Fields, kept: readonly DraftSave[], author: string): Promise<void> {
  const sent = kept.length ? await sentRevisions(author, scope.sent) : () => false;
  if (active.peek() !== scope) return;
  for (const row of kept) {
    const ref = row.chatRef;
    if (!resolved(scope, ref, true) || !ownAttachments(row.attachments, ref)) continue;
    if (changed(scope, ref)) {
      const now = scope.latest.get(ref);
      if (now?.scope && wasBefore(row.rev, now.rev)) void rows.settle(scope, now, false, () => scope.latest.get(ref) !== now);
      continue;
    }
    if (!sent(row)) { show(scope, row); continue; }
    const empty = rows.saveOf(row.conversationId, ref, { text: '', attachments: [] }); // clear the PC copy too
    inFlight.add(empty); // a reconnect must not replay a clear before storage checks for a newer row
    show(scope, empty, row);
    if (await rows.store(scope, empty) === 'newer') forget(scope, empty);
    inFlight.delete(empty);
  }
}

export function updateDraft(conversationId: string, patch: Partial<Draft>): void {
  const scope = active.peek(), { timers } = scope;
  const entry = draftFor(conversationId), ref = draftTarget(conversationId)?.chatRef;
  if (ref) touch(scope, ref);
  else if (!conversationId.startsWith(LOCAL_PREFIX)) scope.detached.add(entry);
  const current = entry.value;
  const removed = patch.attachments ? current.attachments.filter((file) =>
    isLocalFile(file.fileId) && !patch.attachments!.some((next) => next.fileId === file.fileId)) : [];
  const moved = patch.text !== undefined && !('marks' in patch) && current.marks ? { marks: shiftMarks(current.text, patch.text, current.marks) } : {};
  if (patch.text !== undefined && patch.text !== current.text) forgetRecording(conversationId);
  entry.value = { ...current, ...patch, ...moved };
  if (!ref) return;
  clearTimeout(timers.get(ref));
  timers.set(ref, setTimeout(() => persist(ref, scope), SAVE_DELAY));
  if (removed.length) void keepLocal(scope, ref).then((saved) => saved ? releaseChatFiles(removed, undefined, ref) : undefined).catch(nothing);
}

/** Writes a pending draft immediately (chat switch, window unload, before restart). */
export function flushDraft(conversationId: string): void {
  const scope = active.peek(), ref = draftTarget(conversationId)?.chatRef;
  if (ref && scope.timers.has(ref)) void persist(ref, scope);
}

/** The page closes or restarts: flushes queued saves across chats, including chats no longer open. */
export function flushAllDrafts(): void {
  for (const scope of page.all()) for (const ref of [...scope.timers.keys()]) void persist(ref, scope);
}

export function clearDraft(conversationId: string): void {
  const scope = active.peek(), ref = draftTarget(conversationId)?.chatRef;
  emptyDraft(conversationId);
  if (ref) void persist(ref, scope);
}

/** A delayed receipt may clear only the field that Send emptied, not another Send or another chat.
 * Picking a reply in that field doesn't change the saved part. */
export function emptyForSend(conversationId: string): () => void {
  const scope = active.peek(), ref = draftTarget(conversationId)?.chatRef;
  const field = draftFor(conversationId);
  emptyDraft(conversationId);
  if (!ref) return nothing;
  const revision = scope.revisions.get(ref);
  return () => {
    if (scope.revisions.get(ref) === revision && isBlank(field.peek())) void persist(ref, scope);
  };
}

/** Empties the field now (a Send: the chat outbox holds the line); the saved draft stays until clearDraft. */
export function emptyDraft(conversationId: string): Draft {
  const scope = active.peek(), ref = draftTarget(conversationId)?.chatRef;
  const empty: Draft = { text: '', attachments: [], level: 'normal' };
  if (ref) {
    touch(scope, ref);
    clearTimeout(scope.timers.get(ref));
    scope.timers.delete(ref);
  }
  draftFor(conversationId).value = empty;
  return empty;
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', flushAllDrafts);
