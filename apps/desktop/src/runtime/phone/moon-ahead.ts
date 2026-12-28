// The model of the next Moonwalk job on a phone, ready before its first look: the person opens the moon, and while they still speak
// the plan's own program starts (28.12.2026: under a phone's proot a start costs far more than a question).
// Owns: that one waiting line per runtime, for HOLD_MS, and the log line that says what it saved. Never: asks a model anything, or keeps a program nobody fetched.
import type { RuntimeServices } from '../contracts.ts';
import { planLine, type PlanLine } from '../moonwalk/ask-plan.ts';
import { pickSeat } from '../moonwalk/ask-seats.ts';
import { PHONE_RULES } from './moon-rules.ts';

const HOLD_MS = 120_000;
interface Held { line: PlanLine; timer: NodeJS.Timeout; since: number; started: Promise<number> }
const waiting = new WeakMap<RuntimeServices, Held>();

/** Gets the working model ready. False: no account here can work, so a job would not start here either. */
export function warmPhoneMoon(s: RuntimeServices, open: (s: RuntimeServices) => PlanLine = planLine): boolean {
  let seat;
  try { seat = pickSeat(s, 'work'); } catch { return false; }
  if (seat.way !== 'plan') return true; // a key's request needs no program
  const before = take(s); // opened twice: the program that runs or starts stays, and so does its time
  const line = before?.line ?? open(s);
  const timer = setTimeout(() => { take(s)?.line.close(); }, HOLD_MS);
  timer.unref();
  const since = before?.since ?? performance.now();
  const ready = line.warm(seat, PHONE_RULES).catch(() => {}); // the first question shows what is wrong
  waiting.set(s, { line, timer, since, started: before?.started ?? ready.then(() => performance.now() - since) });
  return true;
}

/** The line that waits, for the job that starts now; from here on it is that job's to close. The log says how long the program took
 *  to start and how much of that had passed before the job, which is what the first step (`moonwalk step`) did not wait for. */
export function takeWarm(s: RuntimeServices): PlanLine | undefined {
  const held = take(s);
  if (!held) return undefined;
  const ahead = Math.round(performance.now() - held.since);
  void held.started.then((ms) => {
    const start = Math.round(ms);
    s.log.info('moonwalk warm', { start, ahead, saved: Math.min(start, ahead) });
  });
  return held.line;
}

function take(s: RuntimeServices): Held | undefined {
  const held = waiting.get(s);
  if (!held) return undefined;
  clearTimeout(held.timer);
  waiting.delete(s);
  return held;
}
