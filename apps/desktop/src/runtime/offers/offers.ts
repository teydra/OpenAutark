// Offers (task 3.1.176, 10.12.2026 – on 0.3.44 the password and star cards stood right under an answer about a doctor's
// date): every card Autark shows by itself to offer something goes through here. A new offer is a new entry in OFFERS,
// never its own trigger. One rule for all of them:
// - never under an answer: only when the person opens the app or a new chat, nobody is working and no line has landed in
//   their chats for QUIET_MS – an answer posts no card;
// - one card a line, at most one a day, and none while the last card is still the newest line of its chat (never two
//   cards stacked);
// - each is shown once (synced message IDs, with a local skip list for earlier offers), by the Manager in its first chat,
//   on the Manager's home PC, and only after
//   an agent has finished a first reply (onboarding/first-answer.ts).
// Owns: which offers exist, when one may show, and its line. Never: acts on an answer (each offer's own reader does:
// github/star.ts; the password import is the Manager's, skills/browser-accounts).

import type { RuntimeServices } from '../contracts.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { STAR_BLOCK_ID } from '../../shared/model/github.ts';
import { managerAgent, managerFirstChat } from '../../shared/text/manager-chat.ts';
import { todos } from '../agents/chat-line.ts';
import { messageIdFor } from '../chat/message-repo.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { starConsent } from '../github/star.ts';
import { cardsText } from '../onboarding/brief.ts';
import { firstAnswer, type FirstAnswer } from '../onboarding/first-answer.ts';
import { KvRepo } from '../store/kv.ts';
import { FEED_NS } from '../texts/standard.ts';

const NS = 'offers';
const KEY = 'shown';
const DAY_MS = 24 * 60 * 60_000;
/** How long the person's chats must have been still before a card may land in one. */
export const QUIET_MS = 30 * 60_000;

type Services = RuntimeServices;

/** Local skip list only; offer timing and stacking come from the synced messages. */
interface Shown { ids: string[] }
interface ShownLine { id: string; created_at: number; conversation_id: string }

interface Offer {
  id: string;
  /** Whether this company has not been asked this yet. */
  due(s: Services, first: FirstAnswer): boolean;
  /** The card's line (undefined: there is none to show). */
  card(s: Services): string | undefined;
}

/** The ```ui blocks of the first-answer cards (onboarding.md {{#cards}}): the star block by its id, else the password block. */
const cardBlocks = (s: Services): string[] => cardsText(s).match(/^```ui\n[\s\S]*?\n```$/gm) ?? [];
const isStar = (block: string): boolean => block.includes(STAR_BLOCK_ID);

/** Asked before this scheduler: in a greeting or by the Manager (its line is in a chat), answered, or by the task from Autark
 *  that versions 0.3.42 to 0.3.45 gave for it. */
function starAsked(s: Services): boolean {
  if (starConsent(s)) return true;
  const given = new KvRepo(s.db).get<Record<string, number>>(FEED_NS, 'given');
  if (given?.['tasks/2026-12-09-github-star.md'] !== undefined) return true;
  return Boolean(s.db.get(`SELECT 1 AS x FROM messages WHERE author_kind = 'agent' AND body LIKE ? LIMIT 1`, [`%\`\`\`ui%${STAR_BLOCK_ID}%`]));
}

/** In the order they are offered. */
const OFFERS: readonly Offer[] = [
  // A company that had replies before 0.3.43 was asked in its greeting (`live` is missing): never again.
  { id: 'browser-passwords', due: (_s, first) => first.live === true, card: (s) => cardBlocks(s).find((block) => !isStar(block)) },
  { id: 'github-star', due: (s) => !starAsked(s), card: (s) => cardBlocks(s).find(isStar) },
];

/** Whether a line has landed in any of the person's chats since `since` (quiet lines and status notes do not count). */
const lineSince = (s: Services, since: number): boolean => Boolean(s.db.get(
  `SELECT 1 AS x FROM conversations c JOIN members p ON p.conversation_id = c.id AND p.member_id = ? AND p.left_at IS NULL
   JOIN messages m ON m.conversation_id = c.id
   WHERE c.last_message_at > ? AND m.created_at > ? AND m.kind = 'text' AND m.silent = 0 LIMIT 1`, [HUMAN_ID, since, since]));

const newestLine = (s: Services, conversationId: string): string | undefined => s.db.get<{ id: string }>(
  `SELECT id FROM messages WHERE conversation_id = ? AND kind = 'text' AND silent = 0 ORDER BY seq DESC LIMIT 1`, [conversationId])?.id;

/** The person just opened the app or a new chat: shows the next offer if this is a quiet moment for one; returns its id. */
export function offerMoment(s: Services): string | undefined {
  try {
    const first = firstAnswer(s);
    if (!first || first.cards || !s.settings.get().onboarding.completed) return undefined; // cards: 0.3.43–0.3.45 showed both at once
    const kv = new KvRepo(s.db);
    const shown = kv.get<Shown>(NS, KEY) ?? { ids: [] };
    if (OFFERS.every((offer) => shown.ids.includes(offer.id))) return undefined;
    // Offer messages sync between PCs; the local KV does not. Reconstruct history from the
    // deterministic message IDs in every chat, including a previous manager's chat.
    const history = s.db.all<{ id: string }>('SELECT id FROM conversations').flatMap((chat) =>
      OFFERS.flatMap((offer) => {
        const message = s.db.get<ShownLine>(
          'SELECT id, created_at, conversation_id FROM messages WHERE id = ?', [messageIdFor(chat.id, `offer:${offer.id}`, 0)]);
        return message ? [{ offerId: offer.id, message }] : [];
      }));
    const open = OFFERS.filter((offer) => !shown.ids.includes(offer.id) && !history.some((item) => item.offerId === offer.id));
    if (!open.length) return undefined;
    const now = s.clock.now();
    const latest = history.reduce<(typeof history)[number] | undefined>((a, b) =>
      !a || b.message.created_at > a.message.created_at ? b : a, undefined);
    if (latest && (now - latest.message.created_at < DAY_MS || newestLine(s, latest.message.conversation_id) === latest.message.id)) return undefined;
    if (s.dispatcher.activity().length || lineSince(s, now - QUIET_MS)) return undefined;
    const manager = managerAgent(s.org.list().filter((agent) => agent.archivedAt === undefined));
    const chat = manager ? managerFirstChat(s.chats.list(), manager.id) : undefined;
    if (!manager || !chat || homeElsewhere(s, manager.id)) return undefined;
    for (const offer of open) {
      if (!offer.due(s, first)) { // asked before: done for good, and never looked for again
        shown.ids.push(offer.id);
        kv.set(NS, KEY, shown, now);
        continue;
      }
      const body = offer.card(s);
      if (!body) continue;
      const message = s.chats.send({ conversationId: chat.id, body, authorId: manager.id, authorKind: 'agent', clientId: `offer:${offer.id}` });
      kv.set(NS, KEY, { ids: [...shown.ids, offer.id] } satisfies Shown, now); // first: a failing to-do must not post it again
      todos(s, message);
      return offer.id;
    }
  } catch (error) {
    s.log.warn('offers: none shown', { error: String(error) });
  }
  return undefined;
}
