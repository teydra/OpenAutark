// The first useful answer (Sara's student and older-person runs on 0.3.42, 09.12.2026): on a slow local model the star task
// from Autark took the first turn (8m57s to start) and two cards stood before the person had anything useful. So whatever
// asks the person for something waits for the first finished reply of an agent (a message with a run, state final): this
// module records that (kv 'onboarding' / 'first-answer') and gives the tasks that need 'reply' (texts/tasks.ts). It shows no
// card itself – offers/offers.ts does, later, in a quiet moment (3.1.176). A company that already had replies when this
// version first ran counts as answered, without `live`: its greeting asked the password question.
// Owns: the record. Never: posts a line, or asks for a star or an import.

import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';

const NS = 'onboarding';
const KEY = 'first-answer';

type Services = RuntimeServices;
type Light = Pick<RuntimeServices, 'db' | 'clock'>;

/** `live`: the first reply came while this version watched (not read from the past); `cards`: 0.3.43–0.3.45 posted both
 *  cards under it. */
export interface FirstAnswer { at: number; live?: boolean; cards?: boolean }

export const firstAnswer = (s: Pick<RuntimeServices, 'db'>): FirstAnswer | undefined =>
  new KvRepo(s.db).get(NS, KEY) as FirstAnswer | undefined;

/** Whether this company has had its first finished agent reply (or had one before this version). */
export const firstAnswered = (s: Pick<RuntimeServices, 'db'>): boolean => Boolean(firstAnswer(s));

function mark(s: Light, live: boolean): void {
  new KvRepo(s.db).set(NS, KEY, { at: s.clock.now(), ...(live ? { live: true } : {}) } satisfies FirstAnswer, s.clock.now());
}

/** The one rule for a first answer: a reply an agent finished – made by a run, final, a text with words, and one the person
 *  sees (not silent: a quiet background run's line is no answer). The greeting the app writes has no run. FIRST_ANSWER_SQL is the same rule. */
const isAnswer = (m: { authorKind: string; runId?: string; state: string; body: string; kind: string; silent?: boolean }): boolean =>
  m.authorKind === 'agent' && Boolean(m.runId) && m.state === 'final' && m.kind === 'text' && !m.silent && m.body.trim().length > 0;
const FIRST_ANSWER_SQL = `SELECT COUNT(*) AS n FROM messages WHERE author_kind = 'agent' AND run_id IS NOT NULL AND state = 'final' AND kind = 'text' AND silent = 0 AND TRIM(body) != ''`;

/** main.ts: at start, a company that had replies before counts as answered; then the first reply gives the waiting tasks. Returns the stop. */
export function startFirstAnswer(s: Services, then: () => void): () => void {
  if (!firstAnswered(s)) {
    try {
      const row = s.db.get<{ n: number }>(FIRST_ANSWER_SQL);
      if ((row?.n ?? 0) > 0 && Boolean(s.settings.get().onboarding.completed)) { mark(s, false); then(); return () => undefined; }
    } catch (error) { s.log.warn('first answer: past replies not read', { error: String(error) }); }
  }
  const off = s.bus.on('message.created', (message) => {
    if (firstAnswered(s) || !isAnswer(message)) return;
    try { if (!s.settings.get().onboarding.completed) return; } catch { return; } // before the layer is through nobody has met the greeting
    mark(s, true);
    off();
    then();
  });
  return off;
}
