// The page's chat outbox (Schlank 26.11.2026; owner: lines sent from the phone were lost or doubled). A Send keeps the
// line in the page's one outbox (lib/outbox.ts, 'chat:<id>') before anything goes out, under an id this page makes –
// the message's id on every PC (runtime/chat/message-repo.ts messageIdFor), so the same line given twice, to one PC or
// to two that sync later, is one line. The contract:
// - the chat shows the line at its end as sending (PendingMessages.tsx) from the tap until its stored message is there;
// - it is given to the connected PC now and again after every (re)connect, oldest first, until a PC has it;
// - it leaves when a PC answers with the stored message or that message arrives as an event – never by time;
// - no answer (the link went, nothing was sent, 'unavailable') keeps it: it shows why, and Send again tries now;
// - a refusal (the PC answered with any other error: wrong, not allowed, chat gone, the id taken) is final: the entry
//   leaves and its text, files, secrets and reply go back into the field (beside what is there now) with the reason;
// - a held dictation piece (lib/take-store.ts) moves into the entry on Send and is uploaded before each try (a try may
//   reach another PC); a file uploaded before stays its file id (a PC that lacks it refuses the line, which comes back).
// - after a reload the waiting lines show again, and a saved draft that is such a line's own text leaves the field.
// A line still being transcribed shows from memory only ('transcribing') until its words are there and it is sent.
// Owns: the chat outbox entries, their delivery and the unsent lines' state. Never: renders, or reads the composer.
import { batch, effect, signal, untracked } from '@preact/signals';
import type { ParamsOf } from '../../shared/api/methods.ts';
import type { Attachment, Message } from '../../shared/model/chat.ts';
import { uploadFile } from '../lib/files.ts';
import { Outbox } from '../lib/outbox.ts';
import { RpcError, errorText, rpc } from '../lib/rpc.ts';
import { cachedAt, drafts, loaded, messagesFor, putMessage } from '../lib/store.ts';
import { heldAttachment, heldKey, takeStore } from '../lib/take-store.ts';
import { toastError } from '../lib/toasts.ts';
import { draftFor, updateDraft, type Draft } from './composer/draft.ts';
import { markDictated } from './composer/draft-speech.ts';
import { noteSavedKeys } from './message-keys.ts';

export interface PendingSend {
  /** The message's id, made by this page (messages.send `clientId`). */
  id: string;
  conversationId: string;
  body: string;
  attachments: readonly Attachment[];
  createdAt: number;
  /** 'waiting': the last try got no answer – it goes again by itself. */
  state: 'transcribing' | 'sending' | 'waiting';
  preview?: () => string;
  error?: string;
}

/** A line as the outbox keeps it until a PC has it. */
export interface OutboxLine {
  id: string;
  conversationId: string;
  at: number;
  /** What goes to the PC (clientId = id); its attachments may be held chips. */
  params: ParamsOf<'messages.send'>;
  /** What the field gets back on a refusal (the attachments are the params'). */
  draft: Pick<Draft, 'text' | 'secrets' | 'level' | 'replyTo' | 'marks'>;
  dictated?: true;
  /** The held chips' audio by chip fileId. */
  held?: Record<string, Blob>;
}

export const pendingSends = signal<readonly PendingSend[]>([]);

const valid = (value: unknown): value is OutboxLine => {
  const line = value as Partial<OutboxLine> | null;
  return !!line && typeof line.id === 'string' && typeof line.conversationId === 'string' && typeof line.at === 'number' && !!line.params && !!line.draft;
};
const box = new Outbox<OutboxLine>({ prefix: 'chat:', key: (line) => line.id, at: (line) => line.at, valid });
/** The lines a reload left, until the saved drafts were checked against them (dropSentDrafts). */
const restored = new Map<string, OutboxLine>();

export function addPending(line: Omit<PendingSend, 'createdAt'> & { createdAt?: number }): void {
  const previous = pendingSends.peek().find((item) => item.id === line.id);
  const entry = { ...line, createdAt: previous?.createdAt ?? line.createdAt ?? Date.now() };
  pendingSends.value = previous
    ? pendingSends.peek().map((item) => item === previous ? entry : item)
    : [...pendingSends.peek(), entry];
}

function updatePending(id: string, change: Partial<Pick<PendingSend, 'state' | 'error'>>): void {
  const list = pendingSends.peek();
  if (list.some((item) => item.id === id)) pendingSends.value = list.map((item) => item.id === id ? { ...item, ...change } : item);
}

export function removePending(id: string): void {
  const list = pendingSends.peek();
  if (list.some((item) => item.id === id)) pendingSends.value = list.filter((item) => item.id !== id);
}

const shown = (line: OutboxLine): Omit<PendingSend, 'state'> =>
  ({ id: line.id, conversationId: line.conversationId, body: line.params.body, attachments: line.params.attachments ?? [], createdAt: line.at });

/** The line's stored message, once the chat holds it. */
const storedOf = (line: Pick<OutboxLine, 'id' | 'conversationId'>): Message | undefined =>
  messagesFor(line.conversationId).peek().find((message) => message.id === line.id);

function settle(line: OutboxLine, message: Message): void {
  const first = pendingSends.peek().some((item) => item.id === line.id); // its event and its answer both come here: one notice
  batch(() => { putMessage(message); removePending(line.id); });
  void box.remove(line.id);
  if (first) noteSavedKeys(line.params.body, message.body);
}

/** The PC answered: it will not take this line, however often (a lost link or a page that could not reach one is no answer). */
const refusal = (error: unknown): boolean => (error instanceof RpcError ? error.code !== 'unavailable' : rpc.status.peek() === 'open');

/** The params as they go now: each held chip uploaded first (again on every try – it may reach another PC). */
async function withFiles(line: OutboxLine): Promise<ParamsOf<'messages.send'>> {
  const list = line.params.attachments ?? [];
  if (!list.some((file) => heldKey(file.fileId))) return line.params;
  const attachments: Attachment[] = [];
  for (const file of list) {
    const blob = heldKey(file.fileId) ? line.held?.[file.fileId] : undefined;
    if (!heldKey(file.fileId)) attachments.push(file);
    else if (blob) attachments.push(await uploadFile(blob, file.name, { conversationId: line.conversationId }));
  }
  return { ...line.params, attachments };
}

/** A refused line back into the field, beside what the person wrote meanwhile; its held pieces are held chips again. */
async function giveBack(line: OutboxLine, error: unknown): Promise<void> {
  const files: Attachment[] = [];
  for (const file of line.params.attachments ?? []) {
    const blob = heldKey(file.fileId) ? line.held?.[file.fileId] : undefined;
    if (!heldKey(file.fileId)) files.push(file);
    else if (blob) files.push(heldAttachment(await takeStore.hold(blob, file.name, line.conversationId)));
  }
  const now = draftFor(line.conversationId).peek();
  const empty = !now.text.trim() && !now.attachments.length && !now.secrets?.length;
  if (empty) updateDraft(line.conversationId, { ...line.draft, attachments: files });
  else updateDraft(line.conversationId, { text: [now.text, line.draft.text].filter(Boolean).join('\n\n'), attachments: [...now.attachments, ...files], secrets: [...(now.secrets ?? []), ...(line.draft.secrets ?? [])] });
  if (empty && line.dictated) markDictated(line.conversationId);
  restored.delete(line.id);
  removePending(line.id);
  await box.remove(line.id); // last: a page that ends before here still holds the line
  toastError(error, 'Message not sent');
}

type Outcome = 'sent' | 'refused' | 'waiting';

/** One try (only flush calls it, so never two of the same line at once). */
async function deliver(line: OutboxLine): Promise<Outcome> {
  const known = storedOf(line);
  if (known) { settle(line, known); return 'sent'; }
  updatePending(line.id, { state: 'sending', error: undefined });
  try {
    settle(line, await rpc.call('messages.send', await withFiles(line)));
    return 'sent';
  } catch (error) {
    const sent = storedOf(line);
    if (sent) { settle(line, sent); return 'sent'; }
    if (refusal(error)) { await giveBack(line, error); return 'refused'; }
    updatePending(line.id, { state: 'waiting', error: errorText(error) });
    return 'waiting';
  }
}

let flushing: Promise<void> | null = null;
let again = false;
/** What became of the lines a queueLine call still waits to hear about. */
const outcomes = new Map<string, Outcome>();

/** Gives the waiting lines to the PC, oldest first, one at a time (the chat keeps their order); a line without an answer ends the round. */
function flush(): Promise<void> {
  if (flushing) { again = true; return flushing; }
  flushing = (async () => {
    try {
      do {
        again = false;
        for (const line of await box.list()) {
          const outcome = await deliver(line);
          if (outcomes.has(line.id)) outcomes.set(line.id, outcome);
          if (outcome === 'waiting') break;
        }
      } while (again);
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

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
export async function queueLine(line: Omit<OutboxLine, 'held'>, kept?: () => void): Promise<boolean> {
  addPending({ ...shown(line), state: 'sending' });
  outcomes.set(line.id, 'waiting');
  const files = line.params.attachments ?? [];
  const held = await heldOf(files);
  await box.put(held ? { ...line, held } : line);
  for (const file of files) { const key = heldKey(file.fileId); if (key) void takeStore.drop(key); } // the line holds the audio now
  kept?.();
  await flush();
  const outcome = outcomes.get(line.id);
  outcomes.delete(line.id);
  return outcome === 'sent';
}

/** Send again: the waiting lines go now. */
export async function resendPending(id: string): Promise<boolean> {
  await flush();
  return !pendingSends.peek().some((line) => line.id === id);
}

export function unsentLines(pending: readonly PendingSend[], list: readonly Message[]): PendingSend[] {
  return pending.filter((line) => line.state === 'transcribing' || !list.some((message) => message.id === line.id));
}

/**
 * After a reload the saved draft of a chat may still be a waiting line's own text, or an earlier state of it: its
 * emptying at Send went down with the link (no save reached a PC since, or the line would be there too), and this
 * device's copy or the PC brings it back into the field beside the line – one tap would send it a second time. Such a
 * text leaves the field and the PC, with the line's files and secrets; anything else the field holds stays.
 */
function dropSentDrafts(): void {
  for (const line of restored.values()) {
    const text = line.draft.text;
    const saved = drafts.peek()[line.conversationId] ?? '';
    if (!saved || !text.startsWith(saved)) continue;
    const field = draftFor(line.conversationId).peek();
    if (field.text && field.text !== saved) continue; // written since the reload
    const sent = new Set((line.params.attachments ?? []).map((file) => file.fileId));
    updateDraft(line.conversationId, { text: '', attachments: field.attachments.filter((file) => !sent.has(file.fileId)), secrets: (field.secrets ?? []).filter((id) => !line.draft.secrets?.includes(id)) });
  }
}

let started = false;

/** At page start: the lines a reload left show again and go out at once and after every (re)connect. */
export function startChatOutbox(): void {
  if (started) return;
  started = true;
  rpc.onOpen(() => { void flush(); });
  rpc.on('message.created', (message) => {
    if (pendingSends.peek().some((line) => line.id === message.id)) void box.get(message.id).then((line) => { if (line) settle(line, message); else removePending(message.id); });
  });
  void box.list().then((lines) => {
    for (const line of lines) {
      restored.set(line.id, line);
      if (!pendingSends.peek().some((item) => item.id === line.id)) addPending({ ...shown(line), state: 'sending' });
    }
    if (lines.length && rpc.status.peek() === 'open') void flush();
    // The saved drafts come twice: this device's copy of them first (pwa/offline-cache.ts), then the PC's.
    if (lines.length) effect(() => {
      if (!loaded.value) return;
      const live = cachedAt.value === null;
      untracked(dropSentDrafts);
      if (live) restored.clear();
    });
  });
}
