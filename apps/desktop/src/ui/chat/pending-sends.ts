// The page's chat outbox. A Send keeps the line in the page's one outbox (lib/outbox.ts, 'chat:<id>') under an id this
// page makes – the message's id on every PC (runtime/chat/message-repo.ts messageIdFor), so a line given twice is one line.
// - The line is an ordinary Message of the chat's list with state 'sending' until the PC's row with the same id replaces it.
// - It goes to the connected PC now, after every (re)connect and on the outbox's pace, until a PC answers with the stored
//   message or it arrives as an event – never dropped by time; no answer is no failure.
// - A refusal is final: the line leaves and its text, files, secrets and reply go back into the field with the reason
//   (Draft.notSent).
// - A held dictation piece (lib/take-store.ts) is uploaded before each try.
// - A line of an earlier version gets its author at page start (old-sends.ts); one that nobody can be named for stays on the disk.
// The entry IS the sent Draft (composer/draft.ts) with id, time and what goes out added, so a refusal gives the very fields back.
// A line still being transcribed shows from memory only (meta.pending 'transcribing') until it is sent.
// Owns: the chat outbox entries, their delivery and the unsent lines' place in the lists. Never: renders (MessageItem.tsx),
// or reads the composer's field except to give a refused line back.
import type { ParamsOf } from '../../shared/api/methods.ts';
import type { Attachment, Message, MessageLevel, SpeechMeta } from '../../shared/model/chat.ts';
import type { TextMarks } from '../../shared/voice/marks.ts';
import { authorConnected } from '../lib/draft-author.ts';
import { UploadRefused, uploadFile } from '../lib/files.ts';
import { Outbox, pageStorage, type Delivered } from '../lib/outbox.ts';
import { RpcError, rpc } from '../lib/rpc.ts';
import { dropMessage, isSending, messages, putMessage } from '../lib/store.ts';
import { TakeStore, heldAttachment, heldKey, takeStore } from '../lib/take-store.ts';
import { negotiated, session } from '../lib/session.ts';
import { forgetAttached, type AttachedTake } from '../pwa/takes.ts';
import { recordKey, linkChips } from './composer/record-take.ts';
import { draftFor, draftScope, draftsReady, isBlank, saveDraftLocally, saveDraftNow, startDraftSaves, updateDraft, type Draft } from './composer/draft.ts';
import { joinMarks } from './composer/draft-marks.ts';
import { markDictated } from './composer/draft-speech.ts';
import { keepTake, renameTakes } from './composer/draft-takes.ts';
import { noteSavedKeys } from './message-keys.ts';
import { claimOldLines, isLine, upgrade, type EarlierLine } from './old-sends.ts';

/** A line as the outbox keeps it until a PC has it: the sent Draft, and what goes to the PC. */
export interface OutboxLine extends Draft {
  /** The original author and chat. Required even for plain text and captures whose chips have not been relinked yet. */
  recordKey: string;
  /** Browser-only proof of which attached captures the acknowledged message releases. */
  recordings?: AttachedTake[];
  /** A refusal is final, even if its author left before the answer. Give it back, never send it again. */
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

// A line that names no author is nobody's here: neither the chat nor the connection says whose words it holds.
const valid = (value: unknown): value is OutboxLine | EarlierLine => isLine(value) && typeof value.recordKey === 'string' && !!value.recordKey;

const box = new Outbox<OutboxLine | EarlierLine>({ prefix: 'chat:', key: (line) => line.id, at: (line) => line.at, valid });
/** Every line the outbox holds, oldest first. */
const keptLines = async (): Promise<OutboxLine[]> => (await box.list()).map(upgrade);
/** The ids of the lines the outbox holds and no stored message has replaced yet (their event and their answer both come: one settles). */
const waiting = new Set<string>();
/** Scoped lines must disappear from the list when their author leaves, even while a send is pending. */
const scoped = new Map<string, OutboxLine>();

// ------------------------------------------------------------------ the line in its chat's list

/** What a line on its way says about itself: 'transcribing' (a take is still being heard), 'waiting' (the last try got no answer). */
type Pending = 'transcribing' | 'waiting';

/** The words heard so far of lines still being transcribed (memory only; composer/dictation preview). */
const heard = new Map<string, () => string>();
const transcribing = new Map<string, { conversationId: string; recordKey: string }>();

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
  if (pending !== 'transcribing') { transcribing.delete(line.id); heard.delete(line.id); } // its words are the body now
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
  transcribing.delete(id);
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
  const key = recordKey(line.conversationId);
  if (!key) return;
  transcribing.set(line.id, { conversationId: line.conversationId, recordKey: key });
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

function ours(line: Pick<OutboxLine, 'conversationId' | 'recordKey'>): boolean {
  return !!line.recordKey && line.recordKey === recordKey(line.conversationId);
}

/** What lets go of a line's saved recording and draft: once storage holds the line, or – when its write failed – a PC has it. */
const releases = new Map<string, () => void>();

function letGo(id: string): void {
  const release = releases.get(id);
  releases.delete(id);
  release?.();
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
  letGo(line.id);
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
  const beforeCall = () => {
    if (!ours(line) || !authorConnected()) throw new Error('Waiting for the original connection.');
  };
  const attachments: Attachment[] = [];
  const names = new Map<string, string>();
  let { speech } = line;
  for (const file of line.attachments) {
    beforeCall(); // also before starting the next file: a member's upload uses a different RPC
    const sent = heldKey(file.fileId) ? await uploadFile(line.held![file.fileId]!, file.name, { conversationId: line.conversationId, beforeCall }) : file;
    attachments.push(sent);
    names.set(file.fileId, sent.fileId);
    if (speech?.recording === file.fileId) speech = { ...speech, recording: sent.fileId }; // a voice message names its recording as uploaded
  }
  return paramsOf({ ...line, speech, sentMarks: renameTakes(line.sentMarks, names) }, attachments);
}

/** Lines that stand in the field again but are still kept here: a retry must not insert them twice. With the held pieces only this page has, and whether the PC got the draft. */
const returned = new Map<string, { loose: string[]; told?: true }>();

/** A refused line back into the field, beside what the person wrote meanwhile; its held pieces are held chips again. */
async function giveBack(line: OutboxLine): Promise<Delivered> {
  for (let ready: Promise<void> | undefined; ready !== draftsReady();) { ready = draftsReady(); await ready; } // a switch meanwhile restores another field first
  if (!ours(line)) return 'waiting';
  let back = returned.get(line.id);
  if (!back) {
    const loose = await restoreField(line);
    if (!loose) return 'waiting';
    returned.set(line.id, back = { loose });
  }
  if (!ours(line) || !await saveDraftLocally(line.conversationId)) return 'waiting'; // keep the refused copy until the field is durable
  if (!ours(line)) return 'waiting';
  if (!back.told) { back.told = true; void saveDraftNow(line.conversationId); } // the PC's copy of the draft follows once, now, not after a pause in typing
  const { loose } = back;
  if (loose.length && draftFor(line.conversationId).peek().attachments.some((file) => loose.includes(heldKey(file.fileId) ?? ''))) return 'waiting';
  returned.delete(line.id);
  scoped.delete(line.id);
  return 'refused'; // only now can the delivery loop remove this entry
}

/** Is the piece on the disk, not only in this page? (A fresh store remembers nothing.) */
const onDisk = async (key: string, scope: string): Promise<boolean> => !pageStorage || !!await new TakeStore(pageStorage).take(key, scope);

/** The held pieces whose write failed; undefined when the author left before the field had the line (the line still holds everything). */
async function restoreField(line: OutboxLine): Promise<string[] | undefined> {
  const scope = draftScope();
  const files: Attachment[] = [];
  let recording: string | undefined;
  const again: string[] = [];
  const loose: string[] = [];
  const undo = (): undefined => { for (const key of again) void takeStore.drop(key, scope); };
  for (const file of line.attachments) {
    if (!ours(line)) return undo();
    const blob = heldKey(file.fileId) ? line.held?.[file.fileId] : undefined;
    if (line.marks?.dictated?.some((span) => span.file === file.fileId)) { keepTake(line.conversationId, file, blob); continue; } // its words name it again
    const piece = blob && await takeStore.hold(blob, file.name, line.conversationId, scope);
    if (piece) {
      again.push(piece.key);
      if (!await onDisk(piece.key, scope)) loose.push(piece.key);
    }
    const back = piece ? heldAttachment(piece) : heldKey(file.fileId) ? undefined : file;
    if (back) files.push(back);
    if (back && file.fileId === line.speech?.recording) recording = back.fileId;
  }
  if (!ours(line)) return undo();
  if (line.recordings) linkChips(files, line.recordings);
  const now = draftFor(line.conversationId).peek();
  const empty = isBlank(now);
  const picked = !!now.replyTo && now.replyTo !== line.replyTo; // a reply chosen while the line was out: the newer pick holds, and the notice says so
  const notSent = line.refused! + (empty && picked ? ' It replies to the message you picked since.' : ''); // stays above the field until the next Send or a dismiss (composer/draft.ts Draft.notSent)
  const level = line.body === line.text.trim() && line.as !== 'silent' ? line.as : line.level; // the level it went out at – unless the text itself (a /command) carries it
  if (empty) updateDraft(line.conversationId, { text: line.text, secrets: line.secrets, level, replyTo: picked ? now.replyTo : line.replyTo, marks: line.marks, attachments: files, notSent });
  else updateDraft(line.conversationId, { text: [now.text, line.text].filter(Boolean).join('\n\n'), attachments: [...now.attachments, ...files], secrets: [...(now.secrets ?? []), ...(line.secrets ?? [])], marks: joinMarks(now.marks, line.marks, now.text ? now.text.length + 2 : 0), notSent });
  if (line.speech) markDictated(line.conversationId, empty ? recording : undefined); // beside other words it is dictated text with its recording
  return loose;
}

/** What became of the lines a queueLine call still waits to hear about. */
const outcomes = new Map<string, Delivered>();

/** One try of one line (the outbox's loop calls it, so never two of the same line at once). */
async function tryLine(line: OutboxLine): Promise<Delivered> {
  const outcome = await attempt(line);
  if (outcomes.has(line.id)) outcomes.set(line.id, outcome);
  if (!releases.has(line.id)) return outcome;
  if (outcome === 'waiting') {
    // A line whose write failed tries it again – as the outbox has it now: `line` is what this round began with, and writing
    // that would put a line the PC refused meanwhile back among those to send.
    const now = await box.get(line.id);
    if (now && scoped.has(line.id) && !await box.put(now)) return outcome;
  }
  letGo(line.id);
  return outcome;
}

async function attempt(line: OutboxLine): Promise<Delivered> {
  if (!ours(line)) return 'waiting';
  if (line.refused) return giveBack(line); // needs no PC
  if (!authorConnected()) return 'waiting';
  const known = inList(line.conversationId, line.id);
  if (known && !isSending(known)) { settle(line, known); return 'sent'; }
  mark(line, undefined);
  try {
    const params = await withFiles(line);
    if (!ours(line) || !authorConnected()) return 'waiting'; // right before the call: a closed link would keep it for whoever connects next
    settle(line, await rpc.call('messages.send', params));
    return 'sent';
  } catch (error) {
    const sent = inList(line.conversationId, line.id);
    if (sent && !isSending(sent)) { settle(line, sent); return 'sent'; }
    if (refusal(error)) return refuse(line, notSentText(error));
    mark(line, 'waiting'); // a lost answer is no failure: it only keeps its clock (owner 29.11.2026)
    return 'waiting';
  }
}

/** The refusal is kept before the field gets the line: its author may be gone by now, and the line must never go out again. */
async function refuse(line: OutboxLine, reason: string): Promise<Delivered> {
  const refused = { ...line, refused: reason };
  scoped.set(line.id, refused);
  waiting.delete(line.id);
  removePending(line.conversationId, line.id);
  await box.put(refused);
  return giveBack(refused);
}

/**
 * The lines go to the PC through the outbox's one loop: oldest first, a line without an answer ends the round (the chat keeps
 * their order). Only this author's, and only once the connection has said it is theirs. A refused line goes back into the field,
 * which needs no connection, and comes last: one that cannot be saved there yet holds up nothing.
 */
const delivery = box.delivery((line) => tryLine(upgrade(line)), {
  list: async () => {
    const lines = (await keptLines()).filter(ours);
    return [...(authorConnected() ? lines.filter((line) => !line.refused) : []), ...lines.filter((line) => line.refused)];
  },
});
const flush = (): Promise<void> => delivery.run();

/** The last line of each chat still being kept (queueLine). */
const preparing = new Map<string, Promise<void>>();

/** The held chips' pieces for the line (they leave the take store once the outbox holds the line – queueLine). */
async function heldOf(files: readonly Attachment[], scope: string): Promise<Record<string, Blob> | undefined> {
  let held: Record<string, Blob> | undefined;
  for (const file of files) {
    const key = heldKey(file.fileId);
    const piece = key ? await takeStore.take(key, scope) : undefined;
    if (piece) (held ??= {})[file.fileId] = piece.blob;
  }
  return held;
}

/**
 * Shows the line at once, keeps it (`kept` runs once the outbox holds it) and gives it to the PC; true once a PC has it
 * (false: it waits for one, or was refused and is back in the field).
 */
export async function queueLine(line: OutboxLine, kept?: () => void): Promise<boolean> {
  const scope = draftScope(); // before the first await: the pieces are this author's, whoever is here once the line is kept
  waiting.add(line.id);
  scoped.set(line.id, line);
  if (ours(line)) show(line);
  outcomes.set(line.id, 'waiting');
  // the saved recording and the saved draft go once storage holds the line – or, when its write failed, once a PC has it (tryLine)
  releases.set(line.id, () => {
    for (const file of line.attachments) { const key = heldKey(file.fileId); if (key) void takeStore.drop(key, scope); }
    kept?.();
  });
  // a chat's lines are kept one after another: a line that reads its recordings from storage is not overtaken by the next Send
  const turn = preparing.get(line.conversationId);
  const prepared = (async () => { await turn; const chips = await heldOf(line.attachments.filter((file) => !line.held?.[file.fileId]), scope); return box.put(chips ? { ...line, held: { ...line.held, ...chips } } : line); })();
  const tail = prepared.then(() => undefined, () => undefined);
  preparing.set(line.conversationId, tail);
  void tail.then(() => { if (preparing.get(line.conversationId) === tail) preparing.delete(line.conversationId); });
  if (await prepared) letGo(line.id);
  await flush();
  const outcome = outcomes.get(line.id);
  outcomes.delete(line.id);
  if (outcome === 'waiting' && !authorConnected()) mark(line, 'waiting'); // no try was made: it waits for the connection
  return outcome === 'sent';
}

let started = false;

/** At page start: the lines a reload left show again (as 'sending') and go out at once and after every (re)connect; the unsent draft saves go with them. */
export function startChatOutbox(): void {
  if (started) return;
  started = true;
  void box.run(claimOldLines); // storage calls run in line: done before anything lists the lines
  delivery.start();
  startDraftSaves();
  const round = () => { void flush().catch(() => undefined); };
  rpc.on('message.created', (message) => {
    if (!waiting.has(message.id)) return;
    void box.get(message.id).then((line) => {
      if (!line) waiting.delete(message.id);
      else if (line.conversationId === message.conversationId) settle(upgrade(line), message);
    });
  });
  // Another person at this page: the lines of the one before leave the lists (and stay kept), their own stand there again.
  session.subscribe(() => {
    for (const [id, line] of transcribing) if (!ours(line)) removePending(line.conversationId, id);
    let refused = false;
    for (const line of scoped.values()) {
      if (!ours(line)) removePending(line.conversationId, line.id);
      else if (line.refused) refused = true;
      else if (!inList(line.conversationId, line.id)) show(line);
    }
    if (refused) round(); // back into the field, also without a connection
  });
  negotiated.subscribe((info) => { if (info && scoped.size) round(); }); // the link opens before it says whose it is
  void keptLines().then((lines) => {
    for (const line of lines) {
      if (scoped.has(line.id)) continue; // sent since the page started
      scoped.set(line.id, line);
      if (line.refused) continue;
      waiting.add(line.id);
      if (ours(line)) show(line);
    }
    if (lines.length) round();
  });
}
