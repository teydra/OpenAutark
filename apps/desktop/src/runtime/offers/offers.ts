// The one card Autark shows by itself: the question whether to import the browser's passwords (task 3.1.176, 10.12.2026 –
// on 0.3.44 it stood right under an answer about a doctor's date). It is for somebody new to Autark and nobody else
// (CEO 18.12.2026: it came after ten hours of work, on a PC with other companies – at the first 30 quiet minutes since
// the first answer; nothing ended the wait). The rule:
// - the person is new: this is the only company on the PC and it is younger than NEW_MS. Later the question never comes;
//   Settings › Secrets keeps the import;
// - never under an answer: only when the person opens the app or a new chat, after a first finished reply
//   (onboarding/first-answer.ts), nobody is working and no line has landed in their chats for QUIET_MS;
// - once, by the Manager in its first chat, on the Manager's home PC. The card's own message (a fixed ID, synced) is the record.
// Owns: when the card may show, and its line. Never: acts on an answer (the password import is the Manager's,
// skills/browser-accounts). The GitHub star is no card: a feed task (resources/tasks/2026-12-17-github-star.md).

import type { RuntimeServices } from '../contracts.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { managerAgent, managerFirstChat } from '../../shared/text/manager-chat.ts';
import { todos } from '../agents/chat-line.ts';
import { messageIdFor } from '../chat/message-repo.ts';
import { withoutOthers } from '../chat/own-pair.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { cardsText } from '../onboarding/brief.ts';
import { firstAnswered } from '../onboarding/first-answer.ts';
import { listCompanies } from '../root/companies.ts';

/** How long a company counts as new, from its first agent (synced: a PC that joins an old company is not new). */
export const NEW_MS = 3 * 60 * 60_000;
/** How long the person's chats must have been still before the card may land in one. */
export const QUIET_MS = 30 * 60_000;
const CARD_KEY = 'offer:browser-passwords';

type Services = RuntimeServices;

const isNew = (s: Services, now: number): boolean =>
  s.org.list({ includeArchived: true }).every((agent) => now - agent.createdAt < NEW_MS)
  && listCompanies(s.host.app).every((company) => company.current && !company.home);

/** Whether a line has landed in any of the person's chats since `since` (quiet lines and status notes do not count). */
const lineSince = (s: Services, since: number): boolean => Boolean(s.db.get(
  `SELECT 1 AS x FROM conversations c JOIN members p ON p.conversation_id = c.id AND p.member_id = ? AND p.left_at IS NULL
   JOIN messages m ON m.conversation_id = c.id
   WHERE c.last_message_at > ? AND m.created_at > ? AND m.kind = 'text' AND m.silent = 0 LIMIT 1`, [HUMAN_ID, since, since]));

/** Whether the card stands in any chat, also one synced from another PC or of a previous Manager. */
const asked = (s: Services): boolean => s.db.all<{ id: string }>('SELECT id FROM conversations')
  .some((chat) => Boolean(s.db.get('SELECT 1 AS x FROM messages WHERE id = ?', [messageIdFor(chat.id, CARD_KEY, 0)])));

/** The person just opened the app or a new chat: shows the card if they are new and this is a quiet moment; whether it did. */
export function offerMoment(s: Services): boolean {
  try {
    const now = s.clock.now();
    if (!isNew(s, now) || !firstAnswered(s) || !s.settings.get().onboarding.completed) return false;
    if (s.dispatcher.activity().length || lineSince(s, now - QUIET_MS) || asked(s)) return false;
    const manager = managerAgent(s.org.list().filter((agent) => agent.archivedAt === undefined));
    const chat = manager ? managerFirstChat(withoutOthers(s, s.chats.list()), manager.id) : undefined;
    const body = /^```ui\n[\s\S]*?\n```$/m.exec(cardsText(s))?.[0];
    if (!manager || !chat || !body || homeElsewhere(s, manager.id)) return false;
    todos(s, s.chats.send({ conversationId: chat.id, body, authorId: manager.id, authorKind: 'agent', clientId: CARD_KEY }));
    return true;
  } catch (error) {
    s.log.warn('offers: none shown', { error: String(error) });
    return false;
  }
}
