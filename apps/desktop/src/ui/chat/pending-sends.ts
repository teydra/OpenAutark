// The page's chat outbox. A Send keeps the line in the page's one outbox (lib/outbox.ts, 'chat:<id>') under an id this
// page makes – the message's id on every PC (runtime/chat/message-repo.ts messageIdFor), so a line given twice is one line.
// - The line is an ordinary Message of the chat's list with state 'sending' until the PC's row with the same id replaces it.
// - It goes to the connected PC now, after every (re)connect and on the outbox's pace, until a PC answers with the stored
//   message or it arrives as an event – never dropped by time; no answer is no failure.
// - A refusal is final: the line leaves and its text, files, secrets and reply go back into the field with the reason
//   (Draft.notSent).
// - A held dictation piece (lib/take-store.ts) is uploaded before each try.
// The entry IS the sent Draft (composer/draft.ts) with id, time and what goes out added, so a refusal gives the very fields back.
// A line still being transcribed shows from memory only (meta.pending 'transcribing') until it is sent.
// Another open page has the same outbox: once storage holds a line, storage says whether it is still to be sent.
// Owns: the chat outbox entries, their delivery and the unsent lines' place in the lists. Never: renders (MessageItem.tsx),
// or reads the composer's field except to give a refused line back (refused-line.ts).
import type { ParamsOf } from '../../shared/api/methods.ts';
import type { Attachment, Message, MessageLevel, SpeechMeta } from '../../shared/model/chat.ts';
import type { TextMarks } from '../../shared/voice/marks.ts';
import { UploadRefused, toAttachment, uploadRef, type UploadRpc } from '../lib/files.ts';
import { isLocalFile, saveLocalFile, uploadLocalFile } from '../lib/local-files.ts';
import { movePicked, ownFiles, pickedScope, withPickedLock } from '../lib/local-file-store.ts';
import { pushToast } from '../lib/toasts.ts';
import { onIdsMoved, type IdMover } from '../lib/moved-ids.ts';
import { session, sessionConfirmed } from '../lib/session.ts';
import { Outbox, type Delivered } from '../lib/outbox.ts';
import { RpcError, rpc } from '../lib/rpc.ts';
import { dropMessage, isSending, messages, putMessage } from '../lib/store.ts';
import { heldKey, takeStore } from '../lib/take-store.ts';
import { draftFor, persistRestoredDraft, releaseChatFiles, startDraftSaves } from './composer/draft.ts';
import { renameTakes } from './composer/draft-takes.ts';
import { noteSavedKeys } from './message-keys.ts';
import { giveBack, isBare, returnPieces, withoutLost } from './refused-line.ts';

import { upgrade, valid, type EarlierLine, type OutboxLine } from './outbox-line.ts';
export { upgrade, type OutboxLine } from './outbox-line.ts';

const box = new Outbox<OutboxLine | EarlierLine>({ prefix: 'chat:', key: (line) => line.id, at: (line) => line.at, valid, gone: (line) => leave(line) });
/** The lines this page shows and no stored message has replaced yet, by id (their event and their answer both come: one settles). */
const waiting = new Map<string, OutboxLine>();

// ------------------------------------------------------------------ the line in its chat's list

/** What a line on its way says about itself: 'transcribing' (a take is still being heard), 'waiting' (the last try got no answer). */
type Pending = 'transcribing' | 'waiting';

/** The words heard so far of lines still being transcribed (memory only; composer/dictation preview). */
const heard = new Map<string, () => string>();

/** The words a line on its way shows: while transcribing, the typed text and the take's words heard so far. */
export function sendingText(message: Pick<Message, 'id' | 'body'>): string {
  return [message.body, heard.get(message.id)?.()].filter(Boolean).join(' ');
}

/** What a Pending line is, from its message (Receipt's words). */
export const pendingOf = (message: Pick<Message, 'meta'>): Pending | undefined => message.meta.pending as Pending | undefined;

interface Showing {
  id: string;
  conversationId: string;
  body: string;
  attachments: readonly Attachment[];
  at: number;
  mentions?: readonly string[];
  replyTo?: string;
  as?: MessageLevel;
  speech?: SpeechMeta;
  sentMarks?: TextMarks;
}

const inList = (conversationId: string, id: string): Message | undefined => messages.get(conversationId)?.peek().find((message) => message.id === id);

/** Puts the line into its chat's list as sending (replacing its earlier showing: its clock is kept). */
function show(line: Showing, pending?: Pending): void {
  if (pending !== 'transcribing') heard.delete(line.id); // its words are the body now
  const before = inList(line.conversationId, line.id);
  if (before && !isSending(before)) return; // a PC's row is there already: it is never made a sending line again
  const recording = line.speech?.recording; // a voice message looks like one from the start (as the PC will store it)
  const dictated = line.sentMarks?.dictated?.filter((span) => span.file); // and a take's recording is no file to look at (message-rows.ts takesOf)
  putMessage({
    id: line.id, conversationId: line.conversationId, seq: 0, authorId: 'human', authorKind: 'human', kind: 'text',
    body: line.body, attachments: [...line.attachments], mentions: [...(line.mentions ?? [])],
    priority: line.as === 'important' ? 'important' : 'normal', ...(line.replyTo ? { replyTo: line.replyTo } : {}),
    state: 'sending', silent: line.as === 'silent', meta: { ...(recording ? { dictation: { fileId: recording } } : {}), ...(dictated?.length ? { marks: { dictated } } : {}), ...(pending ? { pending } : {}) }, createdAt: before?.createdAt ?? line.at,
  }, true, false);
}

/** The line leaves its chat's list (a refusal, a cancelled transcribing) – only while it is still a line on its way. */
export function removePending(conversationId: string, id: string): void {
  heard.delete(id);
  const message = inList(conversationId, id);
  if (message && isSending(message)) dropMessage(conversationId, id);
}

/** It is no line on its way any more, here or because another page saw to it. */
function leave(line: Pick<OutboxLine, 'id' | 'conversationId'>): void {
  waiting.delete(line.id);
  removePending(line.conversationId, line.id);
}

/** A line still being transcribed shows from memory only, until its words are there and it is sent (composer/Composer.tsx). */
export interface PendingSend {
  id: string;
  conversationId: string;
  body: string;
  attachments: readonly Attachment[];
  preview?: () => string;
}

export function addPending(line: PendingSend): void {
  if (line.preview) heard.set(line.id, line.preview);
  show({ ...line, at: Date.now() }, 'transcribing');
}

/** Is this line still only being transcribed (nothing went out)? */
export function isTranscribing(conversationId: string, id: string): boolean {
  const message = inList(conversationId, id);
  return !!message && isSending(message) && pendingOf(message) === 'transcribing';
}

/** The line's showing changes (waiting, or sending again) – only while it is still a line on its way. */
function mark(line: OutboxLine, pending?: Pending): void {
  const message = inList(line.conversationId, line.id);
  if (!message || !isSending(message) || pendingOf(message) === pending) return;
  const { pending: _was, ...meta } = message.meta;
  putMessage({ ...message, meta: pending ? { ...meta, pending } : meta }, false, false);
}

// ------------------------------------------------------------------ delivery

function settle(line: OutboxLine, message: Message): void {
  const first = waiting.delete(line.id); // its event and its answer both come here: one notice
  heard.delete(line.id);
  putMessage(message, true);
  void box.remove(line.id).then(() => releaseChatFiles(line.attachments)).catch(() => undefined);
  for (const id of line.returnedIds ?? []) { returned.delete(id); void box.remove(id); } // refused before, sent within this line
  if (first) noteSavedKeys(line.body, message.body);
}

/**
 * The PC answered, or a held piece can never be uploaded (UploadRefused: too big, no audio here): it will not take this line,
 * however often (a lost link, a page that could not reach one or an unexpected failure is no answer: it keeps waiting).
 */
const refusal = (error: unknown): boolean => error instanceof UploadRefused || (error instanceof RpcError && error.code !== 'unavailable');

/** The reason in plain words for the line above the field (the PC's own sentence when it gave one, at most 120 characters). */
function notSentText(error: unknown): string {
  const code = error instanceof RpcError ? error.code : '';
  const reason = code === 'not_found' ? 'this chat is gone' : code === 'forbidden' ? "you can't write in this chat"
    : error instanceof Error && error.message ? error.message.replace(/[.\s]+$/, '').slice(0, 120) : 'the PC did not take it';
  return `Not sent: ${reason}. Your message is back in the field.`;
}

/** What goes to the PC: the sent draft's `body` and the fields it was sent with. */
export function paramsOf(line: OutboxLine, attachments: readonly Attachment[] = line.attachments): ParamsOf<'messages.send'> {
  return {
    conversationId: line.conversationId, body: line.body,
    attachments: attachments.length ? [...attachments] : undefined,
    secrets: line.secrets?.length ? line.secrets : undefined,
    mentions: line.mentions,
    priority: line.as === 'important' ? 'important' : 'normal', ...(line.as === 'silent' ? { silent: true } : {}),
    clientId: line.id, replyTo: line.replyTo,
    ...(line.speech ? { speech: line.speech } : {}),
    ...(line.sentMarks ? { marks: line.sentMarks } : {}),
  };
}

/** The params as they go now: each held chip uploaded first (again on every try – it may reach another PC). */
async function withFiles(line: OutboxLine, ready: () => boolean): Promise<ParamsOf<'messages.send'>> {
  if (!line.attachments.some((file) => heldKey(file.fileId) || isLocalFile(file.fileId))) return paramsOf(line);
  const lost = line.attachments.filter((file) => heldKey(file.fileId) && !line.held?.[file.fileId]);
  if (lost.length) throw new UploadRefused(`${lost.map((file) => file.name).join(', ')} could not be recovered`); // never the words alone
  const attachments: Attachment[] = [];
  // A Blob read yields. The next chunk must never join a new session's RPC queue, even
  // if that session has already been confirmed by the time the read finishes.
  const check = () => {
    if (!ready()) throw new RpcError({ code: 'unavailable', message: 'Waiting for the connection.' });
  };
  const via: UploadRpc = { call(method, params) { check(); return rpc.call(method, params); } };
  const names = new Map<string, string>();
  let { speech } = line;
  for (const file of line.attachments) {
    check();
    const sent = isLocalFile(file.fileId) ? await uploadLocalFile(file, line.conversationId)
      : heldKey(file.fileId) ? toAttachment(await uploadRef(line.held![file.fileId]!, file.name, via, undefined, { conversationId: line.conversationId })) : file;
    attachments.push(sent);
    names.set(file.fileId, sent.fileId);
    if (speech?.recording === file.fileId) speech = { ...speech, recording: sent.fileId }; // a voice message names its recording as uploaded
  }
  return paramsOf({ ...line, speech, sentMarks: renameTakes(line.sentMarks, names) }, attachments);
}

const warned = new Set<string>(); // a refused line comes round again and again: it is told once
function warnUnsaved(line: OutboxLine): void {
  if (!here(line) || warned.has(line.id)) return;
  warned.add(line.id);
  pushToast({ tone: 'error', title: 'This message could not be saved on this device', body: 'Keep this page open until the message is sent.', conversationId: line.conversationId }, 0);
}

// A refusal is final even if the storage handoff fails. Keep the line as a recovery copy;
// on the next round retry only what storage lacks, not the Send or the insertion into the field.
const returned = new Set<string>();
const handbacks = box.delivery(async (stored) => {
  const line = upgrade(stored);
  if (!line.refused || !here(line)) return 'refused';
  const back = await withoutLost(line);
  if (!here(line)) return 'refused';
  leave(line); // another page may have heard the refusal: here it still showed as on its way
  const bare = isBare(back);
  if (!returned.has(line.id) && !draftFor(line.conversationId).peek().returnedIds?.includes(line.id)) {
    if (!bare) giveBack(back);
    else pushToast({ tone: 'error', title: 'This message could not be sent', body: back.refused, conversationId: line.conversationId }, 0);
  }
  returned.add(line.id);
  const pieces = await returnPieces(line);
  if (!here(line)) return 'refused';
  if ((bare || await persistRestoredDraft(line.conversationId)) && pieces) {
    await box.remove(line.id);
    returned.delete(line.id);
    releases.delete(line.id);
    void releaseChatFiles(line.attachments).catch(() => undefined);
  } else warnUnsaved(line);
  return 'refused';
}, {
  // Wait for this session's saved fields to be read before merging, never hold the lock while saving.
  async list() {
    const lines = (await withPickedLock(() => box.list())).map(upgrade);
    const queue = lines.filter((line) => !line.refused);
    const back: OutboxLine[] = [];
    for (const line of lines) {
      if (!line.refused || !here(line)) continue;
      const next = queue.find((item) => item.returnedIds?.includes(line.id)); // sent again already: that line owns its content
      if (!next) back.push(line);
      else if (!releases.has(next.id)) {
        await box.remove(line.id);
        returned.delete(line.id);
      }
    }
    return back;
  },
  retain: () => true,
});

/** What became of the lines a queueLine call still waits to hear about. */
const outcomes = new Map<string, Delivered>();
/** For a line whose storage write failed: what lets go of its saved recording and draft, once storage holds it or a PC has it. */
const releases = new Map<string, () => void>();

const here = (stored: OutboxLine | EarlierLine): boolean => ownFiles(upgrade(stored).attachments);

async function hold(line: OutboxLine): Promise<boolean> {
  try {
    if (!line.attachments.some((file) => isLocalFile(file.fileId))) return box.put(line);
    return await withPickedLock(async () => {
      for (const file of line.attachments) if (isLocalFile(file.fileId)) await saveLocalFile(file.fileId);
      return box.put(line);
    });
  } catch (error) {
    // A file nobody can read never goes out: the words are kept and come back to the field without it.
    if (error instanceof UploadRefused) return box.put({ ...line, refused: line.refused ?? notSentText(error) });
    // Stay sendable here. Never release the draft or recordings on the strength of a dangling chip.
    box.keepHere(line);
    return false;
  }
}

/** The line as storage has it now; none when another page delivered it or has its refusal. */
async function still({ id, conversationId }: OutboxLine): Promise<OutboxLine | undefined> {
  const stored = await box.get(id);
  const line = stored && upgrade(stored);
  if (line && !line.refused) return line;
  leave({ id, conversationId });
  return undefined;
}

/** One try of one line (the outbox's loop calls it, so never two of the same line at once). */
async function tryLine(stored: OutboxLine | EarlierLine): Promise<Delivered> {
  const line = await still(upgrade(stored)); // the lines before it in this round took their time
  if (!line) return 'refused';
  const outcome = await attempt(line);
  if (outcomes.has(line.id)) outcomes.set(line.id, outcome);
  const release = releases.get(line.id);
  if (outcome === 'refused') releases.delete(line.id); // its recordings are the field's again
  else if (release && (outcome === 'sent' || await hold(line))) { releases.delete(line.id); release(); } // a line whose write failed tries it again
  return outcome;
}

async function attempt(line: OutboxLine): Promise<Delivered> {
  const tried = line.conversationId;
  const staged = line.attachments.some((file) => isLocalFile(file.fileId));
  const connection = session.peek();
  const ready = () => !staged || (session.peek() === connection && sessionConfirmed() && here(line) && rpc.status.peek() === 'open');
  if (staged && !here(line)) return 'waiting';
  const known = inList(line.conversationId, line.id);
  if (known && !isSending(known)) { settle(line, known); return 'sent'; }
  mark(line, undefined);
  try {
    if (!ready()) {
      mark(line, 'waiting');
      return 'waiting';
    }
    const params = await withFiles(line, ready);
    if (!ready()) return 'waiting';
    const sent = await rpc.call('messages.send', params);
    if (!ready()) return 'waiting';
    settle(line, sent);
    return 'sent';
  } catch (error) {
    if (!ready()) return 'waiting';
    const sent = inList(line.conversationId, line.id);
    if (sent && !isSending(sent)) { settle(line, sent); return 'sent'; }
    if (refusal(error)) {
      if ((waiting.get(line.id)?.conversationId ?? tried) !== tried) return 'waiting'; // its chat took another id meanwhile: it goes out again there (moveLines)
      if (!(await still(line))) return 'refused';
      leave(line);
      const back = { ...line, refused: notSentText(error) };
      // An existing durable line needs only the new state (even when its bytes are
      // unavailable). A line delivered from memory must secure the bytes first.
      if (!(await (releases.has(line.id) ? hold(back) : box.put(back)))) warnUnsaved(line);
      await handbacks.run();
      return 'refused';
    }
    mark(line, 'waiting'); // a lost answer is no failure: it only keeps its clock (owner 29.11.2026)
    return 'waiting';
  }
}

/** The lines go to the PC through the outbox's one loop: oldest first, a line without an answer ends the round (the chat keeps their order). */
const delivery = box.delivery(tryLine, {
  async list() {
    const lines = (await box.list()).map(upgrade).filter(here);
    if (lines.some((line) => line.refused)) await handbacks.run();
    return lines.filter((line) => !line.refused);
  },
  retain: () => true, // settle and handbacks remove entries only after the handoff
});
const flush = (): Promise<void> => delivery.run();

/** The last line of each chat still being kept (queueLine). */
const preparing = new Map<string, Promise<void>>();

/** This PC's chats took other ids (lib/moved-ids.ts): a line on its way goes to the same chat, by the id it has now. */
async function moveLines(to: IdMover): Promise<void> {
  const moved = (line: OutboxLine): OutboxLine => ({ ...line, conversationId: to(line.conversationId), mentions: line.mentions.map(to) });
  const turns = [...preparing];
  preparing.clear();
  for (const [chat, turn] of turns) preparing.set(to(chat), turn);
  const was = new Map([...waiting.values()].map((line) => [line.id, line.conversationId]));
  for (const line of waiting.values()) {
    removePending(line.conversationId, line.id);
    Object.assign(line, moved(line)); // the same object: what queueLine still does with it finds the chat
    if (here(line)) show(line);
  }
  for (const stored of await box.list()) {
    const line = upgrade(stored), chat = was.get(line.id) ?? line.conversationId;
    const next = line.conversationId === chat ? moved(line) : line; // else it is moved already: the same object, or another window's work
    if (!here(line) || next.conversationId === chat) continue;
    for (const file of next.attachments) await movePicked(file.fileId, next.conversationId);
    await box.put(next);
  }
  await flush();
}
onIdsMoved((to) => { void moveLines(to).catch(() => undefined); });

/** The held chips' pieces for the line (they leave the take store once the outbox holds the line – queueLine). */
async function heldOf(files: readonly Attachment[]): Promise<Record<string, Blob> | undefined> {
  let held: Record<string, Blob> | undefined;
  for (const file of files) {
    const key = heldKey(file.fileId);
    const piece = key ? await takeStore.take(key) : undefined;
    if (piece) (held ??= {})[file.fileId] = piece.blob;
  }
  return held;
}

/**
 * Shows the line at once, keeps it (`kept` runs once the outbox holds it) and gives it to the PC; true once a PC has it
 * (false: it waits for one, or was refused and is back in the field).
 */
export async function queueLine(line: OutboxLine, kept?: () => void): Promise<boolean> {
  waiting.set(line.id, line);
  show(line);
  outcomes.set(line.id, 'waiting');
  // a chat's lines are kept one after another: a line that reads its recordings from storage is not overtaken by the next Send
  const turn = preparing.get(line.conversationId);
  const prepared = (async () => {
    await turn;
    const chips = await heldOf(line.attachments.filter((file) => !line.held?.[file.fileId]));
    return hold(chips ? { ...line, held: { ...line.held, ...chips } } : line);
  })();
  const tail = prepared.then(() => undefined, () => undefined);
  preparing.set(line.conversationId, tail);
  void tail.then(() => { if (preparing.get(line.conversationId) === tail) preparing.delete(line.conversationId); });
  // the saved recording and the saved draft go once storage holds the line – or, when its write failed, once a PC has it (tryLine)
  const release = () => {
    const field = draftFor(line.conversationId).peek().attachments; // a refusal may have been quicker: a chip that is back keeps its recording
    for (const { fileId } of line.attachments) { const key = heldKey(fileId); if (key && !field.some((file) => file.fileId === fileId)) void takeStore.drop(key); }
    if (here(line)) kept?.();
  };
  if (await prepared) release();
  else {
    releases.set(line.id, release);
    warnUnsaved(line);
  }
  await flush();
  const outcome = outcomes.get(line.id);
  outcomes.delete(line.id);
  return outcome === 'sent';
}

let started = false;

/** At page start: the lines a reload left show again (as 'sending') and go out at once and after every (re)connect; the unsent draft saves go with them. */
export function startChatOutbox(): void {
  if (started) return;
  started = true;
  delivery.start();
  startDraftSaves();
  rpc.on('message.created', (message) => {
    const line = waiting.get(message.id);
    if (line && here(line)) settle(line, message);
    else waiting.delete(message.id);
  });
  // The offline copy may arrive after startup. Reconcile again when the device or person changes.
  let previous: string | undefined;
  session.subscribe(() => {
    const current = pickedScope();
    if (previous === current) return;
    previous = current;
    returned.clear();
    void restoreLines();
  });
}

async function restoreLines(): Promise<void> {
  const lines = await box.list();
  for (const stored of lines) {
    const line = upgrade(stored);
    if (!here(line)) {
      leave(line);
      continue;
    }
    if (line.refused) continue;
    waiting.set(line.id, line);
    if (!outcomes.has(line.id)) show({ ...line, attachments: line.attachments });
  }
  if (lines.length && rpc.status.peek() === 'open') void flush();
  else if (lines.some((line) => upgrade(line).refused)) await handbacks.run();
}
