// The chat-list row's second line (ChatRow.tsx): a draft first, else the newest line – with its
// sender in groups ("You: …", "Mira: …"), a plugin's in every chat: it is not the one the chat is named after. The newest line is the chat's own list's (lib/store.ts newestLine – the summary's
// `last` is put there, a line on its way and a line that came since are there too: one source).
// A last message without text yet (an agent still writing, or only tool steps so far) never shows a bare "Mira:": while
// agents work the line says who and what in the chat header's own words (`live`: live-text.ts liveStatus over the chat's
// running runs – "Manager: running a command, Ava: running a command +2", '' while nobody works; one source for who is
// working), otherwise it stays empty.
// While a linked device's chats come in, a row keeps its line and time until its place changes too (rowLine).
// Owns: which line a row stands for, and its text. Never: markup, fetching older messages.

import { callRecord, callState } from '../../shared/model/call.ts';
import type { ConversationSummary, Message } from '../../shared/model/chat.ts';
import { isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { itemHead, itemLine } from './call/call-card-model.ts';
import { callLost } from './call/call-away.ts';
import { previewText } from '../../shared/text/chat-names.ts';
import { plainPreview, time } from '../lib/format.ts';
import { chatsLoading, conversationMap, isSending, messages, newestLine } from '../lib/store.ts';

/** The line each row stood for when it was last drawn, by the row as the store holds it: a chat that changed is a new row. */
const stood = new WeakMap<ConversationSummary, Message | undefined>();

/**
 * The line a row stands for: its chat's newest. While the PC takes in a linked device's chats (chatsLoading) the lines come one
 * by one and the rows all at once, so a row keeps its line, as that line is now, until the row itself is a new one. What the
 * person sends shows at once.
 */
export function rowLine(chat: ConversationSummary): Message | undefined {
  const newest = newestLine(chat.id), row = conversationMap.value.get(chat.id) ?? chat;
  if (chatsLoading.value && stood.has(row) && !(newest && isSending(newest))) {
    const line = stood.get(row), now = line && messages.get(chat.id)?.peek().find((held) => held.id === line.id);
    if (now || !line || !isSending(line)) return now ?? line; // a page loaded meanwhile may lack it; one that was not sent after all is gone
  }
  stood.set(row, newest);
  return newest;
}

/** The row's preview line; `nameOf` gives an agent's or a plugin's name (undefined: unknown), `live` the chat header's live line. */
export function rowPreview(chat: ConversationSummary, nameOf: (id: string) => string | undefined, live?: () => string): string {
  const last = rowLine(chat) ?? chat.last; // `last`: a phone at start, its lists still being read (pwa/first-screen.ts)
  if (chat.draft) return `Draft: ${plainPreview(chat.draft, 120)}`;
  if (!last) return '';
  const call = callRecord(last); // 3.1.91: a call is one item – "Call ended · 0:48", never one of its lines
  if (call) {
    // 7.1.10: link down, or its PC gone (call-away.ts) – "Connection lost" as on its card. A running call shows only its start: the row is not drawn every
    // second as the card is, so a length here would stand still while the card counts on.
    const now = Date.now();
    const lost = callLost(call.id, call, now);
    return callState(call, now) === 'running' ? `${itemHead(call, now, lost).state} · ${time(call.startedAt)}` : itemLine(call, now, lost);
  }
  const text = last.state === 'streaming' ? '' : plainPreview(previewText(last.body, last.attachments), 120);
  if (!text) return live?.() ?? '';
  const name = last.authorId === 'human' || last.authorId === 'system' ? undefined : nameOf(last.authorId);
  if (chat.members.filter((member) => member.leftAt === undefined).length <= 2 && !isPluginAuthor(last.authorId)) return text;
  if (last.authorId === 'human') return `You: ${text}`;
  return name ? `${name}: ${text}` : text;
}
