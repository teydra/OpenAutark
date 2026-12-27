// What 0.3.76-beta.10 and older kept on this device without having sent it: chat lines ('chat:'), drafts ('draft:'), dictated pieces
// ('dictation:') and recordings ('take:compose:'), all under a chat's number. Each goes to the chat it was written in, found by
// number and time (shared/model/chat-ref.ts): a draft and a piece into the field, a recording to the composer that offers it, and a
// line, which names no author, to the person who may take it back (pending-sends.ts offerReview).
// Owns: those old rows until today's store holds what was in them; only then the old row goes. Never: sends anything, touches another
// pairing's draft, or guesses – a row whose chat is not in the list stays as it is.

import type { Attachment, SpeechMeta } from '../../shared/model/chat.ts';
import { coversLine } from '../../shared/model/chat-ref.ts';
import { serialQueue } from '../../shared/serial.ts';
import type { TextMarks } from '../../shared/voice/marks.ts';
import { resolveChat, type ChatTarget } from '../lib/chat-target.ts';
import { localAuthor } from '../lib/draft-author.ts';
import { isLocalFile, pickedScope, rebindPicked } from '../lib/local-file-store.ts';
import { session } from '../lib/session.ts';
import { conversations, isSending } from '../lib/store.ts';
import { boundPiece, heldKey, HELD_PREFIX, takeStore } from '../lib/take-store.ts';
import { idbDelete, idbEntries, idbGet } from '../pwa/idb.ts';
import { recordKeyFor } from '../pwa/take-rows.ts';
import { adoptTake } from '../pwa/takes.ts';
import { draftFor, draftsReady, draftsSeeded, isBlank, saveDraftLocally, updateDraft } from './composer/draft.ts';
import { renameTakes } from './composer/draft-takes.ts';
import type { OutboxLine } from './outbox-line.ts';
import { adoptLine } from './pending-sends.ts';
import { inList } from './sending-list.ts';

const LINE = 'chat:', DRAFT = 'draft:', PIECE = 'dictation:', TAKE = 'take:compose:';
const NOT_SENT = 'Not sent before the update. Your message is back in the field.';

/** What every one of these rows has. */
interface Old { conversationId: string; at: number }
interface OldDraft extends Old {
  scope?: string;
  revision?: string;
  /** The PC had it too; the row stayed for its picked files. */
  synced?: boolean;
  text: string;
  attachments: Attachment[];
  secrets?: string[];
  returnedIds?: string[];
  /** Files this device could not keep then. */
  lost?: string[];
}
type OldLine = Old & Omit<OutboxLine, 'recordKey' | 'chatRef' | 'review'>;
/** The shape of a line before that one: what was to go to the PC, and a copy of the draft. */
interface OldestLine extends Old {
  id: string;
  params: { body: string; attachments?: Attachment[]; mentions?: string[]; silent?: boolean; priority?: string; speech?: SpeechMeta; marks?: TextMarks };
  draft: Pick<OldLine, 'text' | 'secrets' | 'replyTo' | 'marks'> & { level?: OldLine['level'] };
  held?: Record<string, Blob>;
}
interface OldPiece { key: string; name: string; at: number; owner?: string; blob: Blob }

const files = (value: unknown): value is Attachment[] => Array.isArray(value) && value.every((file) => typeof file?.fileId === 'string');
/** The files a row names, whatever else is wrong with it. */
const filesOf = (value: unknown): Attachment[] => {
  const row = value as { attachments?: unknown; params?: { attachments?: unknown } } | null, list = row?.attachments ?? row?.params?.attachments;
  return files(list) ? list : [];
};
const isOld = (value: unknown): value is Old => typeof (value as Old | null)?.conversationId === 'string' && typeof (value as Old).at === 'number';
const isDraft = (value: unknown): value is OldDraft => isOld(value) && typeof (value as OldDraft).text === 'string' && files((value as OldDraft).attachments);
const isPiece = (value: unknown): value is OldPiece => {
  const piece = value as Partial<OldPiece> | null;
  return typeof piece?.key === 'string' && typeof piece.name === 'string' && typeof piece.at === 'number' && piece.blob instanceof Blob && piece.blob.size > 0;
};

function lineOf(value: unknown): OldLine | undefined {
  if (!isOld(value) || typeof (value as OldLine).id !== 'string' || 'recordKey' in value) return;
  if (!('params' in value)) {
    const line = value as OldLine;
    return typeof line.body === 'string' && typeof line.text === 'string' && files(line.attachments) ? line : undefined;
  }
  const { id, conversationId, at, params, draft, held } = value as OldestLine;
  if (typeof params?.body !== 'string' || typeof draft?.text !== 'string' || !files(params.attachments ?? [])) return;
  return {
    id, conversationId, at, text: draft.text, attachments: params.attachments ?? [], secrets: draft.secrets, level: draft.level ?? 'normal',
    ...(draft.replyTo ? { replyTo: draft.replyTo } : {}), ...(draft.marks ? { marks: draft.marks } : {}),
    body: params.body, mentions: params.mentions ?? [], as: params.silent ? 'silent' : params.priority === 'important' ? 'important' : 'normal',
    ...(params.speech ? { speech: params.speech } : {}), ...(params.marks ? { sentMarks: params.marks } : {}), ...(held ? { held } : {}),
  };
}

/** The chat that had this number then. None when two fit: a number that moved between the updates of two PCs, and the row does not say which chat was here. */
function chatOf(id: string, at: number): ChatTarget | undefined {
  const fits = conversations.peek().filter(({ chatRef }) => chatRef && coversLine(chatRef, id, at));
  return fits.length === 1 ? resolveChat(fits[0]!.chatRef) : undefined;
}

/** Its files as this chat's own (the same id each time), with the sound of its dictated pieces; `lost` are those this device no longer has. */
async function ownCopies(target: ChatTarget, author: string, list: readonly Attachment[], held: Record<string, Blob> = {}) {
  const attachments: Attachment[] = [], lost: string[] = [];
  const names = new Map<string, string>(), sound: Record<string, Blob> = {};
  for (const file of list) {
    const key = heldKey(file.fileId);
    let fileId: string | undefined = file.fileId;
    if (key) {
      const kept = await idbGet<OldPiece>(PIECE + key);
      const blob = held[file.fileId] ?? (isPiece(kept) ? kept.blob : undefined);
      fileId = blob && HELD_PREFIX + boundPiece(author, target.chatRef, key);
      if (blob && fileId) sound[fileId] = blob;
    } else if (isLocalFile(file.fileId)) fileId = await rebindPicked(file.fileId, target);
    if (!fileId) { lost.push(file.name); continue; }
    names.set(file.fileId, fileId);
    attachments.push({ ...file, fileId });
  }
  return { attachments, lost, names, sound };
}

/** Two texts as one: what stands in the other already is not said twice. */
const joined = (now: string, old: string): string => now.includes(old) ? now : old.includes(now) ? old : now + '\n\n' + old;

/** Into the chat's field, beside what is there; true once this device holds it. */
async function intoField(target: ChatTarget, author: string, old: Pick<OldDraft, 'text' | 'attachments' | 'secrets' | 'returnedIds' | 'lost'>): Promise<boolean> {
  const { attachments, lost, sound } = await ownCopies(target, author, old.attachments);
  lost.push(...(old.lost ?? []));
  const id = target.conversationId, same = () => localAuthor() === author && resolveChat(target.chatRef)?.conversationId === id;
  for (const file of attachments) {
    const blob = sound[file.fileId];
    if (blob && !(await takeStore.putBack(heldKey(file.fileId)!, blob, file.name, id, author, target.chatRef))) return false;
  }
  if (!same()) return false;
  const now = draftFor(id).peek();
  updateDraft(id, {
    text: joined(now.text, old.text),
    attachments: [...now.attachments, ...attachments.filter((file) => !now.attachments.some((there) => there.fileId === file.fileId))],
    secrets: [...new Set([...(now.secrets ?? []), ...(old.secrets ?? [])])],
    ...(old.returnedIds?.length ? { returnedIds: [...new Set([...(now.returnedIds ?? []), ...old.returnedIds])] } : {}),
    ...(lost.length ? { notSent: `Not kept on this device: ${lost.join(', ')}. Please add it again.` } : {}),
  });
  return await saveDraftLocally(id) && same();
}

async function lineBack(target: ChatTarget, author: string, line: OldLine): Promise<boolean> {
  const there = inList(target.conversationId, line.id);
  if (there && !isSending(there) || draftFor(target.conversationId).peek().returnedIds?.includes(line.id)) return true; // the chat or its field has it
  const { attachments, lost, names, sound } = await ownCopies(target, author, line.attachments, line.held);
  const recording = line.speech?.recording, { draftRevisions: _old, held: _held, ...rest } = line;
  return adoptLine({
    ...rest, ...target, recordKey: recordKeyFor(author, target.chatRef), attachments, held: sound,
    ...(line.speech ? { speech: { ...line.speech, ...(recording ? { recording: names.get(recording) ?? recording } : {}) } } : {}),
    ...(line.marks ? { marks: renameTakes(line.marks, names) } : {}), ...(line.sentMarks ? { sentMarks: renameTakes(line.sentMarks, names) } : {}),
    refused: (line.refused ?? NOT_SENT) + (lost.length ? ` Please add ${lost.join(', ')} again.` : ''), review: true, earlier: true,
  });
}

/** One look at all old rows; true when none waits for its chat any more. */
async function adopt(): Promise<boolean> {
  const author = localAuthor(), scope = pickedScope();
  const [lines, drafts, pieces, takes] = await Promise.all([LINE, DRAFT, PIECE, TAKE].map((prefix) => idbEntries(prefix)));
  if (!lines.length && !drafts.length && !pieces.length && !takes.length) return true;
  for (let ready: Promise<void> | undefined; ready !== draftsReady();) { ready = draftsReady(); await ready; }
  const here = () => localAuthor() === author && pickedScope() === scope;
  const old = lines.map(([, value]) => lineOf(value));
  const sent = new Set(old.flatMap((line) => line?.draftRevisions ?? [])), again = new Set(old.flatMap((line) => line?.returnedIds ?? []));
  const left = new Map<string, readonly Attachment[]>(); // the rows that stay, with the files they need
  const loose = new Set<string>(); // files and pieces whose row has gone
  let waits = false;

  /** `move` says whether today's store holds it; only then the row goes. `over`: it holds nothing that waits. */
  async function each(key: string, row: Old | undefined, attachments: readonly Attachment[], move: (target: ChatTarget) => Promise<boolean>, over = false): Promise<void> {
    const target = row && !over && here() ? chatOf(row.conversationId, row.at) : undefined;
    if (over || row && target && await move(target).catch(() => false)) {
      await idbDelete(key);
      for (const { fileId } of attachments) loose.add(fileId);
    } else {
      left.set(key, attachments);
      if (row) waits = true;
    }
  }

  // The newest draft of a chat last: joined texts then stand in the order they were written.
  const mine = drafts.map(([key, value]) => ({ key, value, draft: isDraft(value) && (value.scope ?? scope) === scope ? value : undefined }))
    .sort((a, b) => (a.draft?.at ?? 0) - (b.draft?.at ?? 0));
  const over = (draft: OldDraft) => sent.has(draft.revision ?? '') || !draft.lost?.length && isBlank(draft);
  const scoped = new Set(mine.flatMap(({ draft }) => draft?.scope && !over(draft) ? draft.conversationId : []));
  for (const { key, value, draft } of mine) {
    if (!draft && isDraft(value)) waits = true; // another pairing's: looked at again when that one is here
    await each(key, draft, filesOf(value), async (target) => {
      if (!draft!.scope && scoped.has(draft!.conversationId)) return true; // from before the rows had a pairing: the later one holds
      const field = draftFor(target.conversationId);
      if (draft!.synced && (draftsSeeded.peek() || !isBlank(field.peek()))) return true; // the PC's copy is here, or was sent elsewhere
      return intoField(target, author, draft!);
    }, !!draft && over(draft));
  }
  for (const [index, [key]] of lines.entries()) {
    const line = old[index];
    await each(key, line, filesOf(lines[index][1]), async (target) => again.has(line!.id) || await lineBack(target, author, line!));
  }
  for (const [key, value] of takes) {
    const at = (value as { at?: unknown } | null)?.at, conversationId = key.slice(TAKE.length);
    await each(key, typeof at === 'number' ? { conversationId, at } : undefined, [], (target) => adoptTake(key, recordKeyFor(author, target.chatRef)));
  }
  const needed = new Set([...left.values()].flat().map(({ fileId }) => fileId));
  for (const [key, value] of pieces) {
    const chip = HELD_PREFIX + key.slice(PIECE.length);
    if (needed.has(chip) || loose.has(chip) || !isPiece(value) || !value.owner) continue;
    const { owner, name, at, blob } = value, attachment: Attachment = { fileId: chip, name, mime: blob.type || 'audio/wav', size: blob.size };
    await each(key, { conversationId: owner, at }, [attachment], (target) => intoField(target, author, { text: '', attachments: [attachment] }));
  }
  for (const fileId of loose) {
    if (needed.has(fileId)) continue;
    const key = heldKey(fileId);
    if (key || isLocalFile(fileId)) await idbDelete(key ? PIECE + key : fileId);
  }
  return !waits;
}

/** One window at a time: the next one finds the rows gone. */
const alone = (work: () => Promise<boolean>): Promise<boolean> =>
  typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('autark-earlier-unsent', work) : work();

let started = false;

/** Looks once the person and the chats are known, and again with every chat that comes, until nothing is left to place. */
export function startEarlierUnsent(): void {
  if (started || typeof indexedDB === 'undefined') return;
  started = true;
  const inLine = serialQueue();
  let done = false, seen = '';
  const look = () => {
    if (done || !localAuthor() || !conversations.peek().length) return;
    const now = JSON.stringify([localAuthor(), pickedScope(), conversations.peek().map(({ id, chatRef }) => [id, chatRef])]);
    if (now === seen) return;
    seen = now;
    void inLine(async () => { if (!done && now === seen) done = await alone(adopt); }).catch(() => undefined);
  };
  conversations.subscribe(look);
  session.subscribe(look);
}
