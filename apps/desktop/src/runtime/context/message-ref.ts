// How an agent names a chat message (CEO 20.12.2026, two labels per line: "doppelte Systeme, doppelten Code, bringt doch
// nix"): by its chat and number, "1.1.2 #232", as every chat line shows it (render.ts lineLabel). The message's id stays the
// store's key and is never shown to an agent; a call that still gives one (sessions and notes from before) is read silently.
// The number counts per chat on each PC (chat/conversation-repo.ts nextSeq), so the form names a message only together with its chat.
// Owns: the shown form, reading it back and finding a message by chat and number. Never: storage or membership (the tool checks it).

import type { ChatService } from '../contracts.ts';
import type { Message } from '../../shared/model/chat.ts';

type Chats = Pick<ChatService, 'message' | 'messages'>;

/** The one form an agent sees for a message: "1.1.2 #232". */
export const messageRef = (message: Pick<Message, 'conversationId' | 'seq'>): string => `${message.conversationId} #${message.seq}`;

/**
 * A message named as chat lines show it: "1.1.2 #232", "1.1.2#232", a whole line label ("[1.1.2 "Title" · Ava · 14:05 #232]"),
 * or only its number, "#232" or 232 (its chat then is the caller's default). Undefined for anything else.
 */
export function parseMessageRef(given: string | number): { chat?: string; seq: number } | undefined {
  const text = String(given).trim().replace(/^\[/, '').replace(/\]$/, '').trim();
  const end = /#\s*(\d+)$/.exec(text) ?? /^(\d+)$/.exec(text);
  if (!end) return undefined;
  const seq = Number(end[1]);
  if (!Number.isSafeInteger(seq) || seq < 1) return undefined;
  const chat = text.slice(0, end.index).trim().split(/\s+/)[0];
  return chat ? { chat, seq } : { seq };
}

/** The message with number `seq` in `chat`. */
export function messageAt(chats: Pick<ChatService, 'messages'>, chat: string, seq: number): Message | undefined {
  return chats.messages(chat, { afterSeq: seq - 1, limit: 1 }).find((message) => message.seq === seq);
}

/**
 * The message `given` names: its form as chat lines show it ("1.1.2 #232"), its number alone in `chat`, or – read silently,
 * never asked for – the store's id of it.
 */
export function findMessage(chats: Chats, given: string | number, chat?: string): Message | undefined {
  const ref = parseMessageRef(given);
  if (!ref) return typeof given === 'string' && given.trim() ? chats.message(given.trim()) : undefined;
  const where = ref.chat ?? chat;
  return where ? messageAt(chats, where, ref.seq) : undefined;
}

/**
 * An id as the store keeps it, for what an agent gave: a message named as its chat line shows it becomes the message's id,
 * anything else (a tool call's id, an unknown name) stays as given.
 */
export function storeIdOf(chats: Chats, given: string, chat?: string): string {
  return parseMessageRef(given) ? findMessage(chats, given, chat)?.id ?? given : given;
}

/** What an agent sees for an id the store keeps: a message's chat and number, any other id as it is. */
export function shownIdOf(chats: Pick<ChatService, 'message'>, id: string): string {
  const message = chats.message(id);
  return message ? messageRef(message) : id;
}
