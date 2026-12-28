// The model of the next Moonwalk job on a phone, ready before its first look: the person opens the moon, and while they still speak
// the plan's own program starts (28.12.2026: under a phone's proot a start costs far more than a question).
// Owns: that one waiting line per runtime, for HOLD_MS. Never: asks a model anything, or keeps a program nobody fetched.
import type { RuntimeServices } from '../contracts.ts';
import { planLine, type PlanLine } from '../moonwalk/ask-plan.ts';
import { pickSeat } from '../moonwalk/ask-seats.ts';
import { PHONE_RULES } from './moon-rules.ts';

const HOLD_MS = 120_000;
const waiting = new WeakMap<RuntimeServices, { line: PlanLine; timer: NodeJS.Timeout }>();

/** Gets the working model ready. False: no account here can work, so a job would not start here either. */
export function warmPhoneMoon(s: RuntimeServices, open: (s: RuntimeServices) => PlanLine = planLine): boolean {
  let seat;
  try { seat = pickSeat(s, 'work'); } catch { return false; }
  if (seat.way !== 'plan') return true; // a key's request needs no program
  const line = takeWarm(s) ?? open(s);
  const timer = setTimeout(() => { takeWarm(s)?.close(); }, HOLD_MS);
  timer.unref();
  waiting.set(s, { line, timer });
  line.warm(seat, PHONE_RULES).catch(() => {}); // the first question shows what is wrong
  return true;
}

/** The line that waits, for the job that starts now; from here on it is that job's to close. */
export function takeWarm(s: RuntimeServices): PlanLine | undefined {
  const held = waiting.get(s);
  if (!held) return undefined;
  clearTimeout(held.timer);
  waiting.delete(s);
  return held.line;
}
