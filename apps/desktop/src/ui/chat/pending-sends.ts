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
// Owns: the chat outbox entries, their delivery and the unsent lines' place in the lists. Never: renders (MessageItem.tsx),
// or reads the composer's field except to give a refused line back.
import type { ParamsOf } from '../../shared/api/methods.ts';
import type { Attachment, Message, MessageLevel, SpeechMeta } from '../../shared/model/chat.ts';
import type { TextMarks } from '../../shared/voice/marks.ts';
import { UploadRefused, uploadFile } from '../lib/files.ts';
import { Outbox, type Delivered } from '../lib/outbox.ts';
import { RpcError, rpc } from '../lib/rpc.ts';
import { dropMessage, isSending, messages, putMessage } from '../lib/store.ts';
import { heldAttachment, heldKey, takeStore } from '../lib/take-store.ts';
import { negotiated, session } from '../lib/session.ts';
import { forgetAttached, type AttachedTake } from '../pwa/idb.ts';
import { recordKey, linkChips } from './composer/record-take.ts';
import { draftConnected, draftFor, flushDraft, isBlank, startDraftSaves, updateDraft, type Draft } from './composer/draft.ts';
import { joinMarks } from './composer/draft-marks.ts';
import { markDictated } from './composer/draft-speech.ts';
import { keepTake, renameTakes } from './composer/draft-takes.ts';
import { noteSavedKeys } from './message-keys.ts';

/** A line as the outbox keeps it until a PC has it: the sent Draft, and what goes to the PC. */
export interface OutboxLine extends Draft {
  /** Browser-only proof of which attached captures the acknowledged message releases. */
  recordKey?: string;
  recordings?: AttachedTake[];
  /** A refused recording line whose person left before the answer. Give it back, never send it again. */
  refused?: string;
  /** The message's id, made by this page (messages.send `clientId`). */
  id: string;
  conversationId: string;
  /** When it was sent (the outbox's order). */
  at: number;
  /** The text that goes out: the draft's, or a level command's, trimmed. */
  body: string;
  mentions: string[];
  /** The level it goes out at (the draft's own `level` is what a refusal gives back). */
  as: MessageLevel;
  /** Set when it was dictated. */
  speech?: SpeechMeta;
  /** The hidden marks that fit `body` (the draft's `marks` fit its `text`). */
  sentMarks?: TextMarks;
  /** The held chips' audio by chip fileId, and that of the draft's takes (composer/draft-takes.ts). */
  held?: Record<string, Blob>;
}

/** The entry a page before this round kept (params for the PC and a copy of the draft) – read once, then written as OutboxLine. */
interface EarlierLine {
  id: string;
  conversationId: string;
  at: number;
  params: ParamsOf<'messages.send'>;
  draft: Pick<Draft, 'text' | 'secrets' | 'level' | 'replyTo' | 'marks'>;
  dictated?: true;
  held?: Record<string, Blob>;
}

const valid = (value: unknown): value is OutboxLine | EarlierLine => {
  const line = value as Partial<OutboxLine & EarlierLine> | null;
  if (!line || typeof line.id !== 'string' || typeof line.conversationId !== 'string' || typeof line.at !== 'number') return false;
  return (!!line.params && !!line.draft) || (typeof line.body === 'string' && typeof line.text === 'string');
};

export function upgrade(value: OutboxLine | EarlierLine): OutboxLine {
  if (!('params' in value)) return value;
  const { params, draft } = value;
  return {
    id: value.id, conversationId: value.conversationId, at: value.at,
    text: draft.text, attachments: [...(params.attachments ?? [])], secrets: draft.secrets, level: draft.level ?? 'normal',
    ...(draft.replyTo ? { replyTo: draft.replyTo } : {}), ...(draft.marks ? { marks: draft.marks } : {}),
    body: params.body, mentions: params.mentions ?? [], as: params.silent ? 'silent' : params.priority === 'important' ? 'important' : 'normal',
    ...(params.speech ? { speech: params.speech } : {}), ...(params.marks ? { sentMarks: params.marks } : {}),
    ...(value.held ? { held: value.held } : {}),
  };
}

const box = new Outbox<OutboxLine | EarlierLine>({ prefix: 'chat:', key: (line) => line.id, at: (line) => line.at, valid });
/** The ids of the lines the outbox holds and no stored message has replaced yet (their event and their answer both come: one settles). */
const waiting = new Set<string>();
/** Scoped lines must disappear from the list when their author leaves, even while a send is pending. */
const scoped = new Map<string, OutboxLine>();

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

function ours(line: OutboxLine): boolean {
  return !line.recordKey || line.recordKey === recordKey(line.conversationId);
}

function settle(line: OutboxLine, message: Message): void {
  if (line.recordKey && message.id === line.id && message.conversationId === line.conversationId && message.state === 'final') {
    for (const ref of line.recordings ?? []) {
      if (message.attachments.some((file) => file.fileId === ref.fileId)) void forgetAttached(line.recordKey, ref);
    }
  }
  scoped.delete(line.id);
  const first = waiting.delete(line.id); // its event and its answer both come here: one notice
  heard.delete(line.id);
  if (ours(line)) putMessage(message, true); else removePending(line.conversationId, line.id);
  void box.remove(line.id);
  if (first && ours(line)) noteSavedKeys(line.body, message.body);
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
async function withFiles(line: OutboxLine): Promise<ParamsOf<'messages.send'>> {
  if (!line.attachments.some((file) => heldKey(file.fileId))) return paramsOf(line);
  const lost = line.attachments.filter((file) => heldKey(file.fileId) && !line.held?.[file.fileId]);
  if (lost.length) throw new UploadRefused(`${lost.map((file) => file.name).join(', ')} could not be recovered`); // never the words alone
  const attachments: Attachment[] = [];
  const names = new Map<string, string>();
  let { speech } = line;
  for (const file of line.attachments) {
    const sent = heldKey(file.fileId) ? await uploadFile(line.held![file.fileId]!, file.name, { conversationId: line.conversationId }) : file;
    attachments.push(sent);
    names.set(file.fileId, sent.fileId);
    if (speech?.recording === file.fileId) speech = { ...speech, recording: sent.fileId }; // a voice message names its recording as uploaded
  }
  return paramsOf({ ...line, speech, sentMarks: renameTakes(line.sentMarks, names) }, attachments);
}

/** A refused line back into the field, beside what the person wrote meanwhile; its held pieces are held chips again. */
async function giveBack(line: OutboxLine, error: unknown): Promise<void> {
  const waitForAuthor = async () => {
    const refused = { ...line, refused: line.refused ?? notSentText(error) };
    scoped.set(line.id, refused);
    await box.put(refused);
  };
  if (!ours(line)) return waitForAuthor();
  const files: Attachment[] = [];
  let recording: string | undefined;
  for (const file of line.attachments) {
    const blob = heldKey(file.fileId) ? line.held?.[file.fileId] : undefined;
    if (line.marks?.dictated?.some((span) => span.file === file.fileId)) { keepTake(line.conversationId, file, blob); continue; } // its words name it again
    const back = !heldKey(file.fileId) ? file : blob && heldAttachment(await takeStore.hold(blob, file.name, line.conversationId));
    if (back) files.push(back);
    if (back && file.fileId === line.speech?.recording) recording = back.fileId;
  }
  if (!ours(line)) return waitForAuthor();
  if (line.recordings) linkChips(files, line.recordings);
  const now = draftFor(line.conversationId).peek();
  const empty = isBlank(now);
  const picked = !!now.replyTo && now.replyTo !== line.replyTo; // a reply chosen while the line was out: the newer pick holds, and the notice says so
  const notSent = (line.refused ?? notSentText(error)) + (empty && picked ? ' It replies to the message you picked since.' : ''); // stays above the field until the next Send or a dismiss (composer/draft.ts Draft.notSent)
  const level = line.body === line.text.trim() && line.as !== 'silent' ? line.as : line.level; // the level it went out at – unless the text itself (a /command) carries it
  if (empty) updateDraft(line.conversationId, { text: line.text, secrets: line.secrets, level, replyTo: picked ? now.replyTo : line.replyTo, marks: line.marks, attachments: files, notSent });
  else updateDraft(line.conversationId, { text: [now.text, line.text].filter(Boolean).join('\n\n'), attachments: [...now.attachments, ...files], secrets: [...(now.secrets ?? []), ...(line.secrets ?? [])], marks: joinMarks(now.marks, line.marks, now.text ? now.text.length + 2 : 0), notSent });
  if (line.speech) markDictated(line.conversationId, empty ? recording : undefined); // beside other words it is dictated text with its recording
  flushDraft(line.conversationId); // the field is saved before the line's own entry goes (a crash here must not lose both)
  scoped.delete(line.id);
  waiting.delete(line.id);
  removePending(line.conversationId, line.id);
  await box.remove(line.id); // last: a page that ends before here still holds the line
}

/** What became of the lines a queueLine call still waits to hear about. */
const outcomes = new Map<string, Delivered>();
/** For a line whose storage write failed: what lets go of its saved recording and draft, once storage holds it or a PC has it. */
const releases = new Map<string, () => void>();

/** One try of one line (the outbox's loop calls it, so never two of the same line at once). */
async function tryLine(stored: OutboxLine | EarlierLine): Promise<Delivered> {
  const line = upgrade(stored);
  const outcome = await attempt(line);
  if (outcomes.has(line.id)) outcomes.set(line.id, outcome);
  const release = releases.get(line.id);
  if (release && (outcome !== 'waiting' || await box.put(stored))) { releases.delete(line.id); release(); } // a line whose write failed tries it again
  return outcome;
}

async function attempt(line: OutboxLine): Promise<Delivered> {
  if (!ours(line) || (line.recordKey && !draftConnected())) return 'waiting';
  if (line.refused) { await giveBack(line, undefined); return ours(line) ? 'refused' : 'waiting'; }
  const known = inList(line.conversationId, line.id);
  if (known && !isSending(known)) { settle(line, known); return 'sent'; }
  mark(line, undefined);
  try {
    const params = await withFiles(line);
    if (!ours(line) || (line.recordKey && !draftConnected())) return 'waiting';
    settle(line, await rpc.call('messages.send', params));
    return 'sent';
  } catch (error) {
    const sent = inList(line.conversationId, line.id);
    if (sent && !isSending(sent)) { settle(line, sent); return 'sent'; }
    if (refusal(error)) { await giveBack(line, error); return ours(line) ? 'refused' : 'waiting'; }
    mark(line, 'waiting'); // a lost answer is no failure: it only keeps its clock (owner 29.11.2026)
    return 'waiting';
  }
}

/** The lines go to the PC through the outbox's one loop: oldest first, a line without an answer ends the round (the chat keeps their order). */
const delivery = box.delivery(tryLine, {
  list: async () => (await box.list()).filter((stored) => {
    const line = upgrade(stored);
    return !line.recordKey || (ours(line) && draftConnected());
  }),
});
const flush = (): Promise<void> => delivery.run();

/** The last line of each chat still being kept (queueLine). */
const preparing = new Map<string, Promise<void>>();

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
  waiting.add(line.id);
  if (line.recordKey) scoped.set(line.id, line);
  show(line);
  outcomes.set(line.id, 'waiting');
  // a chat's lines are kept one after another: a line that reads its recordings from storage is not overtaken by the next Send
  const turn = preparing.get(line.conversationId);
  const prepared = (async () => { await turn; const chips = await heldOf(line.attachments.filter((file) => !line.held?.[file.fileId])); return box.put(chips ? { ...line, held: { ...line.held, ...chips } } : line); })();
  const tail = prepared.then(() => undefined, () => undefined);
  preparing.set(line.conversationId, tail);
  void tail.then(() => { if (preparing.get(line.conversationId) === tail) preparing.delete(line.conversationId); });
  // the saved recording and the saved draft go once storage holds the line – or, when its write failed, once a PC has it (tryLine)
  const release = () => {
    for (const file of line.attachments) { const key = heldKey(file.fileId); if (key) void takeStore.drop(key); }
    kept?.();
  };
  if (await prepared) release(); else releases.set(line.id, release);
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
    if (waiting.has(message.id)) void box.get(message.id).then((stored) => { if (stored) settle(upgrade(stored), message); else waiting.delete(message.id); });
  });
  session.subscribe(() => {
    for (const line of scoped.values()) {
      if (!ours(line)) removePending(line.conversationId, line.id);
      else if (!line.refused) show(line);
    }
  });
  negotiated.subscribe((info) => { if (info && scoped.size) void flush(); });
  void box.list().then((lines) => {
    for (const stored of lines) {
      const line = upgrade(stored);
      waiting.add(line.id);
      if (line.recordKey) scoped.set(line.id, line);
      if (ours(line) && !line.refused && !outcomes.has(line.id)) show(line);
    }
    if (lines.length && rpc.status.peek() === 'open') void flush();
  });
}
