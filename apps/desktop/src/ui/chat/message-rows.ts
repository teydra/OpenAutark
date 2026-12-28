// The message list's rows (split from MessageList.tsx): consecutive status lines form one burst. StatusGroup
// (MessageItem.tsx) shows its newest visible line and folds earlier lines into one row (burstView); agents' edit and
// delete notices are hidden there (C6). A quiet text message is still a message: silence controls delivery, not grouping.
// Who works shows in the work view (WorkView.tsx). A call is one item at its row (meta.call with its lines,
// runtime/calls/call-log.ts): the rows of its lines fold into it, wherever they stand, and its transcript sheet shows them
// (callEntries); every other row – a line typed during the call, an answer that came after it ended – stays a row.
// Quests 20.11.2026: a task thread's line that keeps a person's whole line (quoteOf – the line that started the to-do)
// is a row of its own, never folded into a burst; so is the line about a turn that waits for a tap (HeldLine.tsx, 3.1.37).
// Owns: the grouping, what a burst shows, which rendered line a message is found under and a call bubble's entries. Never: renders, scrolls or reads the DOM (MessageList.tsx looks the line up).

import { callLine, callRecord, type CallLine } from '../../shared/model/call.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { Attachment, Message } from '../../shared/model/chat.ts';
import { isAgentNotice } from '../../shared/model/message-changes.ts';
import { heldOf } from '../../shared/model/held-turn.ts';

/** The call a call's line belongs to (its meta.call id, or a join/leave note's details.callId). */
const lineCallId = (message: Message): string | undefined => {
  const noted = message.meta.status?.details?.callId;
  return message.meta.call?.id ?? (typeof noted === 'string' ? noted : undefined);
};

/**
 * The line that says why the person's message waits (runtime/agents/dispatch-wait-lines.ts): it never folds into a burst – it
 * stays in sight until the runtime takes it away. Only lines marked `open` (3.1.185): the "this PC cannot reach" lines older
 * versions wrote are never taken away, so they fold like any status line.
 */
export const isWaitLine = (message: Pick<Message, 'kind' | 'meta'>): boolean => message.kind === 'status' && (message.meta.status?.details?.waiting as { open?: unknown } | undefined)?.open === true;

export type Row = { kind: 'message'; message: Message } | { kind: 'status'; messages: Message[] } | { kind: 'call'; callId: string; messages: Message[] };

type CallRow = Extract<Row, { kind: 'call' }>;

/** A person's line kept whole in a task's thread: its words, who wrote it, when, and the line in its chat. */
export interface KeptLine { text: string; authorId: string; at?: number; conversationId?: string; messageId?: string }

/** Lines and characters a kept line shows before it folds ("Show all" opens the rest in place). */
export const KEPT_LINES = 4;
const KEPT_CHARS = 320;

/** The kept line of a thread's status line (its details.quote – runtime tools' keepPersonLine), else undefined. */
export function quoteOf(message: Pick<Message, 'kind' | 'body' | 'meta'>): KeptLine | undefined {
  const status = message.meta.status;
  const quote = status?.details?.quote;
  if (message.kind !== 'status' || !quote || typeof quote !== 'object') return undefined;
  const fields = quote as Record<string, unknown>;
  const word = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
  const at = typeof fields.at === 'number' ? fields.at : undefined;
  const [conversationId, messageId] = [word(fields.conversationId), word(fields.messageId)];
  return {
    text: status?.text || message.body, authorId: word(fields.authorId) ?? HUMAN_ID,
    ...(at !== undefined ? { at } : {}), ...(conversationId ? { conversationId } : {}), ...(messageId ? { messageId } : {}),
  };
}

/** The recordings of the takes a line's words were dictated in (meta.marks, 2.1.114): its microphone mark shows them, not its files. */
export function takesOf(message: Pick<Message, 'meta' | 'attachments'>): Attachment[] {
  const named = message.meta.marks?.dictated?.map((span) => span.file) ?? [];
  return message.attachments.filter((file) => named.includes(file.fileId));
}

/** A voice message's recording: the file its words were heard from (meta.dictation), when there are words and the file is still there. */
export function spokenFile(message: Pick<Message, 'body' | 'meta' | 'attachments'>): Attachment | undefined {
  const dictation = message.meta.dictation as { fileId?: unknown; failed?: unknown } | undefined;
  return dictation && !dictation.failed && message.body.trim() ? message.attachments.find((file) => file.fileId === dictation.fileId) : undefined;
}

/** True when a voice message's words are more than one short line: they fold to their first words. */
export const spokenFolds = (text: string): boolean => text.trim().length > 80 || text.trim().includes('\n');

/** True when a kept line is longer than its folded block shows (more than KEPT_LINES lines or KEPT_CHARS characters). */
export function keptFolds(text: string): boolean {
  return text.length > KEPT_CHARS || text.split('\n').length > KEPT_LINES;
}

/** A row of a burst: one of its lines, the fold row standing for the `count` lines before them, or the row that folds
 *  those `count` lines again. */
export type BurstItem = { kind: 'line'; id: string } | { kind: 'earlier' | 'hide'; count: number };

/** What a status burst shows: its newest line and an earlier-count row, or all lines and a hide row. */
export function burstView(list: readonly Pick<Message, 'id'>[], open: boolean): BurstItem[] {
  const folded = Math.max(0, list.length - 1);
  const from = open ? 0 : folded;
  return [
    ...(from > 0 ? [{ kind: 'earlier' as const, count: from }] : []),
    ...list.slice(from).map((message) => ({ kind: 'line' as const, id: message.id })),
    ...(open && folded > 0 ? [{ kind: 'hide' as const, count: folded }] : []),
  ];
}

/**
 * Rows in order; a call's row first in its bubble's messages, then the rows of its lines. 3.1.91: a call's line
 * (shared/model/call.ts callLine) is never a row of the chat – it folds into its call's item, or (that item not loaded
 * here) shows nowhere until it is.
 */
export function groupRows(list: readonly Message[]): Row[] {
  const rows: Row[] = [];
  const calls = new Map<string, CallRow>(); // call row id → its bubble
  const byCall = new Map<string, CallRow>(); // call id → its bubble
  const folded = new Map<string, CallRow>(); // a line's message id → the bubble it folds into
  for (const message of list) {
    const call = callRecord(message);
    if (!call) continue;
    const row: CallRow = { kind: 'call', callId: call.id, messages: [message] };
    calls.set(message.id, row);
    byCall.set(call.id, row);
    for (const line of call.lines) if (line.messageId) folded.set(line.messageId, row);
  }
  for (const message of list) {
    const call = calls.get(message.id);
    if (call) { rows.push(call); continue; }
    const into = folded.get(message.id) ?? (callLine(message) ? byCall.get(lineCallId(message) ?? '') : undefined);
    if (into) { into.messages.push(message); continue; }
    if (callLine(message)) continue;
    const last = rows[rows.length - 1];
    if (message.kind === 'status' && !quoteOf(message) && !isWaitLine(message) && !heldOf(message)) {
      if (last?.kind === 'status') last.messages.push(message);
      else rows.push({ kind: 'status', messages: [message] });
    } else rows.push({ kind: 'message', message });
  }
  return rows;
}

/**
 * A call bubble's transcript (CallTranscript.tsx): each of its lines with its row when this device has it loaded – shown
 * as the message itself, in full, with files and markdown – else only the line's stored words (a row not loaded here).
 */
export function callEntries(messages: readonly Message[]): Array<{ line: CallLine; message?: Message }> {
  const call = messages[0] ? callRecord(messages[0]) : undefined;
  const rows = new Map(messages.slice(1).map((message) => [message.id, message]));
  return (call?.lines ?? []).map((line) => {
    const message = line.messageId ? rows.get(line.messageId) : undefined;
    return message ? { line, message } : { line };
  });
}

export function rowHas(row: Row, messageId: string): boolean {
  return row.kind === 'message' ? row.message.id === messageId : row.messages.some((message) => message.id === messageId);
}

/**
 * The line a message of a collapsed status burst is found under: the burst's newest line the
 * person sees (C4 jumps). Undefined when no burst holds the message or the burst shows nothing
 * (only agents' notices).
 */
export function burstLineFor(rows: readonly Row[], messageId: string): string | undefined {
  const call = rows.find(row => row.kind === 'call' && rowHas(row, messageId));
  if (call?.kind === 'call') return call.messages[0]?.id;
  const burst = rows.find((row) => row.kind === 'status' && rowHas(row, messageId));
  if (burst?.kind !== 'status') return undefined;
  const shown = burst.messages.filter((message) => !isAgentNotice(message));
  return shown[shown.length - 1]?.id;
}
