// The first useful answer (Sara's student and older-person runs on 0.3.42, 09.12.2026): the Manager's greeting no longer
// carries the password question and the GitHub-star question, and the star task from Autark waits – on a slow local model
// that task took the first turn (8m57s to start) and two cards stood before the person had anything useful. They come
// after the first finished reply of an agent (a message with a run, state final): this module posts the two blocks as the
// Manager's own line in its first chat (the {{#cards}} part of prompts/onboarding.md, once, kv 'onboarding' / 'first-answer')
// and gives the tasks that need 'reply' (texts/tasks.ts) – not once the cards asked the star question themselves. A company that already had replies when this version first ran
// counts as answered, so an update shows no card to anyone twice.
// Owns: the flag, the cards' line and its trigger. Never: asks for a star or an import itself (their own readers do).

import type { RuntimeServices } from '../contracts.ts';
import { managerAgent, managerFirstChat } from '../../shared/text/manager-chat.ts';
import { KvRepo } from '../store/kv.ts';
import { cardsText } from './brief.ts';

const NS = 'onboarding';
const KEY = 'first-answer'; // { at, cards?: true } – one record: answered, and whether the cards asked

type Services = RuntimeServices;
type Light = Pick<RuntimeServices, 'db' | 'clock'>;

/** Whether the cards (and so the star question) were already asked in the chat: the star task then has nothing left to ask. */
export const cardsAsked = (s: Pick<RuntimeServices, 'db'>): boolean => Boolean(record(s)?.cards);

/** Whether this company has had its first finished agent reply (or had one before this version). */
export const firstAnswered = (s: Pick<RuntimeServices, 'db'>): boolean => Boolean(record(s));

function record(s: Pick<RuntimeServices, 'db'>): { at: number; cards?: boolean } | undefined {
  return new KvRepo(s.db).get(NS, KEY) as { at: number; cards?: boolean } | undefined;
}
function mark(s: Light, cards = false): void {
  new KvRepo(s.db).set(NS, KEY, { ...(record(s) ?? { at: s.clock.now() }), ...(cards ? { cards: true } : {}) }, s.clock.now());
}

/** The one rule for a first answer: a reply an agent finished – made by a run, final, a text with words, and one the person
 *  sees (not silent: a quiet background run's line is no answer). The greeting the app writes has no run. FIRST_ANSWER_SQL is the same rule. */
const isAnswer = (m: { authorKind: string; runId?: string; state: string; body: string; kind: string; silent?: boolean }): boolean =>
  m.authorKind === 'agent' && Boolean(m.runId) && m.state === 'final' && m.kind === 'text' && !m.silent && m.body.trim().length > 0;
const FIRST_ANSWER_SQL = `SELECT COUNT(*) AS n FROM messages WHERE author_kind = 'agent' AND run_id IS NOT NULL AND state = 'final' AND kind = 'text' AND silent = 0 AND TRIM(body) != ''`;

/** Posts the cards once, in the Manager's first chat (nothing when there is none: a company with no first chat asks later). */
export function postCards(s: Services): void {
  const manager = managerAgent(s.org.list().filter((agent) => agent.archivedAt === undefined));
  const chat = manager ? managerFirstChat(s.chats.list(), manager.id) : undefined;
  const body = cardsText(s);
  if (!manager || !chat || !body) return;
  s.chats.send({ conversationId: chat.id, body, authorId: manager.id, authorKind: 'agent', clientId: 'onboarding:cards' });
  mark(s, true);
}

/** main.ts: at start, a company that had replies before counts as answered; then the first reply posts the cards and gives the waiting tasks. Returns the stop. */
export function startFirstAnswer(s: Services, then: () => void): () => void {
  if (!firstAnswered(s)) {
    try {
      const row = s.db.get<{ n: number }>(FIRST_ANSWER_SQL);
      if ((row?.n ?? 0) > 0 && Boolean(s.settings.get().onboarding.completed)) { mark(s); then(); return () => undefined; }
    } catch (error) { s.log.warn('first answer: past replies not read', { error: String(error) }); }
  }
  const off = s.bus.on('message.created', (message) => {
    if (firstAnswered(s) || !isAnswer(message)) return;
    try { if (!s.settings.get().onboarding.completed) return; } catch { return; } // before the layer is through nobody has met the greeting
    mark(s);
    off();
    try { postCards(s); } catch (error) { s.log.warn('first answer: cards not posted', { error: String(error) }); }
    then();
  });
  return off;
}
