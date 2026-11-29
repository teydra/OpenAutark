// "Not done yet": the agent's heartbeat while its work is open (tasks.remind {notDone}). Saying it arms ONE durable wake
// per agent and thread (coalesce key `not-done:<thread>`, origin 'not-done') at the check-in, default 30 minutes; the wake
// says "I said I was not done: <reason>. Nothing woke me since – I check where things stand." Another wake that comes first
// runs a turn as usual; every main-lane turn that ends done (or the person's Stop) ends the heartbeat unless that turn said
// "not done" again (endUnlessRenewed – the dispatcher calls it), so a check-in turn that says it again re-arms it. It lives
// in the wakes table: it survives a restart and travels with the agent's other waiting wakes.
// Owns: the heartbeat's key, note and origin, arming, ending and reading it. Never: runs agents or keeps a timer (the
// scheduler arms its one timer for every future wake).

import type { WakeQueue } from '../contracts.ts';
import { MAIN_THREAD, ORIGINS } from '../../shared/model/origin.ts';

/** The check-in when the agent names none. */
export const CHECK_IN_MS = 30 * 60_000;
const REASON_MAX = 300;
const PREFIX = 'I said I was not done: ';
const SUFFIX = '. Nothing woke me since – I check where things stand.';

/** The coalesce key of an agent's heartbeat in `thread` (one per agent and thread). */
export const notDoneKey = (thread = MAIN_THREAD): string => `not-done:${thread}`;

/** The wake note of a check-in. */
export function notDoneNote(reason: string): string {
  const clean = reason.replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '').slice(0, REASON_MAX);
  return `${PREFIX}${clean}${SUFFIX}`;
}

/** Arms (or moves) the agent's one check-in: the earlier one under the key goes, this one counts from now. */
export function sayNotDone(wakes: WakeQueue, input: { agentId: string; reason: string; dueAt: number; conversationId?: string; taskId?: string; thread?: string }): void {
  const key = notDoneKey(input.thread);
  wakes.cancelKey?.(input.agentId, key);
  wakes.wake({
    agentId: input.agentId, reason: 'schedule', dueAt: input.dueAt, coalesceKey: key, note: notDoneNote(input.reason),
    origin: ORIGINS.notDone, ...(input.conversationId ? { conversationId: input.conversationId } : {}), ...(input.taskId ? { taskId: input.taskId } : {}),
  });
}

/** The agent's waiting check-in: when, and the reason it gave (undefined when it said nothing or a turn ended it). */
export function checkIn(wakes: Pick<WakeQueue, 'list'>, agentId: string): { at: number; reason: string; since: number } | undefined {
  const wake = wakes.list(agentId).find((item) => item.claimedAt === undefined && item.origin?.source === ORIGINS.notDone.source);
  if (!wake) return undefined;
  const note = wake.note ?? '';
  const reason = note.startsWith(PREFIX) && note.endsWith(SUFFIX) ? note.slice(PREFIX.length, -SUFFIX.length) : note;
  return { at: wake.dueAt, reason, since: wake.createdAt };
}

/**
 * A main-lane turn that started at `since` ended: the heartbeat ends unless that turn armed it again (its row is newer
 * than the turn). `always`: the person's Stop – it ends either way. Never throws (a turn's bookkeeping goes on).
 */
export function endUnlessRenewed(wakes: WakeQueue, agentId: string, since: number, always = false): void {
  try {
    const pending = checkIn(wakes, agentId);
    if (pending && (always || pending.since < since)) wakes.cancelKey?.(agentId, notDoneKey());
  } catch { /* the check-in stays: one extra look is harmless */ }
}
