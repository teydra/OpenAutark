// The chat-list row's second line (ChatRow.tsx): a draft first, else the newest line – with its
// sender in groups ("You: …", "Mira: …"). The newest line is the chat's own list's (lib/store.ts newestLine – the summary's
// `last` is put there, a line on its way and a line that came since are there too; Einfach-Runde 29.11.2026: one source).
// A last message without text yet (an agent still writing, or only tool steps so far) never shows a bare "Mira:": while
// agents work the line says who and what in the chat header's own words (`live`: live-text.ts liveStatus – "Manager: running
// a command, Ava: running a command +2"; C3 fix: one source for who is working), otherwise it stays empty.
// Owns: the line's text. Never: markup, fetching older messages.

import type { ConversationSummary } from '../../shared/model/chat.ts';
import { previewText } from '../../shared/text/chat-names.ts';
import { plainPreview } from '../lib/format.ts';
import { newestLine } from '../lib/store.ts';

/** The row's preview line; `nameOf` gives an agent's name (undefined: unknown), `live` the chat header's live line. */
export function rowPreview(chat: ConversationSummary, nameOf: (id: string) => string | undefined, live?: () => string): string {
  const last = newestLine(chat.id);
  if (chat.draft) return `Draft: ${plainPreview(chat.draft, 120)}`;
  if (!last) return '';
  const text = last.state === 'streaming' ? '' : plainPreview(previewText(last.body, last.attachments), 120);
  const name = last.authorId === 'human' || last.authorId === 'system' ? undefined : nameOf(last.authorId);
  if (!text) return (chat.working.length ? live?.() : '') || (name && chat.working.includes(last.authorId) ? `${name} is working…` : '');
  if (chat.members.filter((member) => member.leftAt === undefined).length <= 2) return text;
  if (last.authorId === 'human') return `You: ${text}`;
  return name ? `${name}: ${text}` : text;
}
