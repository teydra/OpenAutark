// The chat-list row's second line (ChatRow.tsx): a draft first, else the newest line – with its
// sender in groups ("You: …", "Mira: …"). The newest line is the chat's own list's (lib/store.ts newestLine – the summary's
// `last` is put there, a line on its way and a line that came since are there too: one source).
// A last message without text yet (an agent still writing, or only tool steps so far) never shows a bare "Mira:": while
// agents work the line says who and what in the chat header's own words (`live`: live-text.ts liveStatus over the chat's
// running runs – "Manager: running a command, Ava: running a command +2", '' while nobody works; one source for who is
// working), otherwise it stays empty.
// Owns: the line's text. Never: markup, fetching older messages.

import { callRecord } from '../../shared/model/call.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { itemLine } from './call/call-card-model.ts';
import { callLinkLost } from './call/call-link.ts';
import { previewText } from '../../shared/text/chat-names.ts';
import { plainPreview } from '../lib/format.ts';
import { newestLine } from '../lib/store.ts';

/** The row's preview line; `nameOf` gives an agent's name (undefined: unknown), `live` the chat header's live line. */
export function rowPreview(chat: ConversationSummary, nameOf: (id: string) => string | undefined, live?: () => string): string {
  const last = newestLine(chat.id);
  if (chat.draft) return `Draft: ${plainPreview(chat.draft, 120)}`;
  if (!last) return '';
  const call = callRecord(last); // 3.1.91: a call is one item – "Call ended · 0:48", never one of its lines
  if (call) return itemLine(call, Date.now(), callLinkLost.value); // link down: "Connection lost" as on its card, no clock (7.1.10)
  const text = last.state === 'streaming' ? '' : plainPreview(previewText(last.body, last.attachments), 120);
  if (!text) return live?.() ?? '';
  const name = last.authorId === 'human' || last.authorId === 'system' ? undefined : nameOf(last.authorId);
  if (chat.members.filter((member) => member.leftAt === undefined).length <= 2) return text;
  if (last.authorId === 'human') return `You: ${text}`;
  return name ? `${name}: ${text}` : text;
}
