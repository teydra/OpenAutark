// The check-in (round 04.12.2026, DESIGN-2 §3): an agent's one calm last resort after it fell silent with work open – a
// main-lane turn ended without <idle/>, with it over work still open, or failed with nothing to restart it – and the count
// that ends it. The wake is ONE row per agent in `wakes` (coalesce key CHECK_IN_KEY, origin ORIGINS.checkIn, reason
// 'schedule': agents/turn-prepare.ts labels its note "my check-in", "## My calendar" lists it), due checkInWait after the
// turn: 30 minutes, then 1 h, then 2 h (PACE.quiet); a person's line the turn left without any answer is asked about after
// PERSON_WAIT_MS, once. Being a row, it outlasts a restart (wakes.reconcile) and goes with the agent's other wakes. The
// count is kv `idle/<agentId>` = { asks, chain, stuckAt? }: `asks` check-in turns in a row that moved nothing, `chain`
// check-in turns with no other wake between. At MAX_ASKS or MAX_CHAIN the check-ins end and the agent is stuck – nobody is
// told: Team, its lead's "## My team now" and STATUS.md show it (presence.ts), and a task of it that stands still a day
// reaches its lead by the standstill rule (tasks/stuck-escalation.ts).
// Owns: the check-in's key, origin, pace and notes, the count, arming, ending and reading it.
// Never: decides whether one is due (turn-end.ts), reads tasks (loops.ts), asks a model, tells a lead or the person, runs
// agents or keeps a timer (the scheduler arms its one timer for every future wake).
// 04.12.2026 (owner: 1, 2, 4, 8 minutes was far too fast, and it must never nag while an agent works): 30 min, 1 h, 2 h; it
// ends after 3 fruitless ones or 12 in a chain; a stuck agent wakes nobody; a failed turn gets its own note.

import type { RuntimeServices, Wake, WakeQueue } from '../contracts.ts';
import { ORIGINS } from '../../shared/model/origin.ts';
import { againIn, PACE } from '../../shared/flow/again.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { KvRepo } from '../store/kv.ts';
import type { Loop } from './loops.ts';

/** Check-in turns in a row that moved nothing before the check-ins end (the agent is stuck). */
export const MAX_ASKS = 3;
/** Check-in turns with no other wake between before the check-ins end (it works, but never finishes). */
export const MAX_CHAIN = 12;
/** The one early look: a person's line a turn left without any answer is asked about this soon. */
export const PERSON_WAIT_MS = 60_000;
/** The coalesce key of the agent's one check-in. */
export const CHECK_IN_KEY = 'check-in';

const NS = 'idle';
/** Open loops a note names before "(+n more)". */
const SHOWN = 3;
/** Characters of a failed turn's error line its check-in quotes. */
const ERROR_CHARS = 160;

/** The stored count of one agent (see the header). */
export interface IdleState { asks: number; chain: number; stuckAt?: number }

/** A check-in wake – known by its origin, a field (never by its note's words). */
export const isCheckInWake = (wake: Pick<Wake, 'origin'>): boolean => wake.origin?.source === ORIGINS.checkIn.source;

/** The agent's waiting check-in (not one whose turn runs): when it is due and its note. */
export function checkInOf(wakes: Pick<WakeQueue, 'list'>, agentId: string): { at: number; note: string } | undefined {
  const wake = wakes.list(agentId).find((item) => item.claimedAt === undefined && isCheckInWake(item));
  return wake ? { at: wake.dueAt, note: wake.note ?? '' } : undefined;
}

/**
 * How long after a turn the next check-in comes: 30 minutes, 1 h, 2 h for asks 0, 1, 2 (againIn with PACE.quiet) –
 * PERSON_WAIT_MS when a person's line waits for an answer and no check-in went by fruitless yet.
 */
export const checkInWait = (asks: number, personWaits: boolean): number => (personWaits && asks === 0 ? PERSON_WAIT_MS : againIn(asks + 1, PACE.quiet));

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0);

/** The agent's stored count; undefined when none (or unreadable – the count starts over, one extra look is harmless). */
export function readState(s: Pick<RuntimeServices, 'db'>, agentId: string): IdleState | undefined {
  try {
    const value = new KvRepo(s.db).get<Partial<IdleState>>(NS, agentId);
    if (!value || typeof value !== 'object') return undefined;
    return { asks: count(value.asks), chain: count(value.chain), ...(typeof value.stuckAt === 'number' ? { stuckAt: value.stuckAt } : {}) };
  } catch {
    return undefined;
  }
}

/** Stores the count; undefined deletes it (idle, the person's Stop). */
export function writeState(s: Pick<RuntimeServices, 'db' | 'clock'>, agentId: string, state: IdleState | undefined): void {
  const kv = new KvRepo(s.db);
  if (state) kv.set(NS, agentId, state, s.clock.now());
  else kv.delete(NS, agentId);
}

/** Arms (or moves) the agent's one check-in: the earlier one under the key goes, this one counts from now. */
export function armCheckIn(wakes: WakeQueue, agentId: string, input: { dueAt: number; note: string; conversationId?: string; taskId?: string }): void {
  wakes.cancelKey?.(agentId, CHECK_IN_KEY);
  wakes.wake({
    agentId, reason: 'schedule', dueAt: input.dueAt, coalesceKey: CHECK_IN_KEY, note: input.note, origin: ORIGINS.checkIn,
    ...(input.conversationId ? { conversationId: input.conversationId } : {}), ...(input.taskId ? { taskId: input.taskId } : {}),
  });
}

/** Withdraws the agent's waiting check-in (a claimed one – its turn runs – stays). Never throws. */
export function endCheckIn(wakes: WakeQueue, agentId: string): void {
  try { wakes.cancelKey?.(agentId, CHECK_IN_KEY); } catch { /* the check-in stays: one extra look is harmless */ }
}

/** One loop in a few words: a task by id and title, an unanswered line by who and where. */
export function loopWords(loop: Loop): string {
  return loop.kind === 'task' ? `${loop.id} "${excerpt(loop.title, 80)}"` : `${loop.who}'s line in ${loop.chatId}, unanswered`;
}

/** The first SHOWN loops, then "(+n more)". */
function listed(loops: readonly Loop[]): string {
  const more = loops.length - SHOWN;
  return `${loops.slice(0, SHOWN).map(loopWords).join('; ')}${more > 0 ? ` (+${more} more)` : ''}`;
}

const NO_MARK = 'My last turn ended without <idle/> and nothing has brought me back since. I go on where I stopped; what waits on someone or something I park (tasks.update waiting/until, tasks.remind at); if nothing is left I answer only <idle/>.';

/** A turn that did not end 'done' and that nothing restarted: what failed (its error's first line) and what I do. */
function failedWords(error: string | undefined): string {
  const first = error?.split('\n').find((line) => line.trim());
  return `My last turn failed${first ? ` (${excerpt(first, ERROR_CHARS)})` : ''} and nothing restarted it. I look at what it left and go on; when the same thing fails again I say what blocks me on the task (tasks.update waiting) instead of trying once more.`;
}

/**
 * The check-in's note (DESIGN-2 §6): that my last turn failed, a person's unanswered line, then the tasks still open with
 * nothing set to bring me back – "I wrote <idle/>, but …" in front when the mark was there –, else that my turn ended
 * without the mark; from the second check-in in a row on " (check-in n of 3)". `asks`: the fruitless check-ins before this one.
 */
export function checkInNote(input: { loops: readonly Loop[]; asks: number; idle?: boolean; failed?: boolean; error?: string }): string {
  const line = input.loops.find((loop) => loop.kind === 'line');
  const tasks = input.loops.filter((loop) => loop.kind === 'task');
  const parts: string[] = [];
  if (input.failed) parts.push(failedWords(input.error));
  if (line?.kind === 'line') parts.push(`${line.who} wrote to me in ${line.chatId} and my last turn sent no answer: I answer now with a <chat to="${line.chatId}"> block.`);
  if (tasks.length) parts.push(`Still open with nothing set to bring me back: ${listed(tasks)}. Each one I do now, give (tasks.update for), park (waiting/until) or drop with the reason – then <idle/>.`);
  if (!parts.length) parts.push(NO_MARK);
  else if (input.idle && !input.failed) parts[0] = `I wrote <idle/>, but ${parts[0].startsWith('Still') ? `s${parts[0].slice(1)}` : parts[0]}`;
  const nth = input.asks + 1;
  return `${parts.join(' ')}${nth >= 2 ? ` (check-in ${nth} of ${MAX_ASKS})` : ''}`;
}
