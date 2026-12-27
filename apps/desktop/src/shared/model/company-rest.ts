// 23.12.2026 (owner: a company that stands completely still uses no memory unless it is needed by itself): when may a
// company end itself to rest? Only after REST_AFTER_MS without a break in which nothing kept it awake, and only when its
// next event is further away than REST_MARGIN_MS. The way back is the wake helper's (company-need.ts): its due time, the
// Start button of another device, or the person opening it.
// - What cannot be read counts as busy: no answer, an unreadable time, a look that came too late (the PC slept).
// - `mark` is the runtime's pulse: it changes with everything that happened between two looks, so a short piece of work
//   that began and ended unseen starts the time again as well.
// - resting (24.12.2026): it ended itself this way, so what needs it may start it – a wake another PC sends by itself
//   (devices/sleeper-main.ts), a call of another company on this PC (root/companies.ts). After any other end only a person's does.
// Owns: the rule, its times and how a company that rests is told from one that was closed. Never: collects the facts
// (runtime/compose/rest-readiness.ts, main/company-rest.ts) or ends anything.

import type { RunState } from './launch.ts';

/** The company ended itself because it stood still, and no person closed it since (its run-state.json). */
export const resting = (state: Partial<RunState> | null | undefined): boolean => state?.state === 'quit' && state.by === 'rest';

/** So long nothing may have happened before a company rests. */
export const REST_AFTER_MS = 30 * 60_000;
/** An event nearer than this keeps it awake: ending and starting again would cost more than it gives back. */
export const REST_MARGIN_MS = 60 * 60_000;
/** Two looks further apart than this prove nothing about the time between them. */
export const REST_GAP_MS = 5 * 60_000;

/** What one look found. */
export interface RestFacts {
  /** What keeps the company awake, one short word each; empty = nothing. */
  busy: readonly string[];
  /** The next planned event (epoch ms), null = none. */
  next: number | null;
  /** The runtime's pulse: another value = something happened since the last look. */
  mark: string;
}

/** The unbroken stillness so far: since when, the pulse it holds for, and the last look. */
export interface Still { since: number; mark: string; seen: number }

export interface RestStep {
  /** What the next look goes on from; undefined = the time starts again. */
  still?: Still;
  rest: boolean;
  /** Why not (for the log): the reasons of this look, or 'waiting' while the time runs. */
  why: readonly string[];
}

/** One look: `facts` undefined = no answer, which counts as busy. */
export function restStep(before: Still | undefined, facts: RestFacts | undefined, now: number): RestStep {
  if (!facts) return { rest: false, why: ['unknown'] };
  const why = [...facts.busy];
  if (facts.next !== null && !(Number.isFinite(facts.next) && facts.next - now > REST_MARGIN_MS)) why.push('next');
  if (why.length) return { rest: false, why };
  const unbroken = before !== undefined && before.mark === facts.mark && now >= before.seen && now - before.seen <= REST_GAP_MS;
  const still: Still = { since: unbroken ? before.since : now, mark: facts.mark, seen: now };
  const rest = now - still.since >= REST_AFTER_MS;
  return { still, rest, why: rest ? [] : ['waiting'] };
}
