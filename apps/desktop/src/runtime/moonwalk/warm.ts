// The model of the person's next Moonwalk job, ready before its first look: they open the moon, and while they still speak the
// plan's own program starts (28.12.2026: a start costs more than a question, under a phone's proot far more).
// Owns: that one waiting line per runtime and rules, for HOLD_MS, and the log line that says what it saved. The rules are the key,
// so a line that got ready for a phone never reaches a job on the PC. Never: asks a model anything, or keeps a program nobody fetched.
import type { RuntimeServices } from '../contracts.ts';
import { planLine, type PlanLine } from './ask-plan.ts';
import { warmQuick } from './ask-quick.ts';
import { pickSeat } from './ask-seats.ts';

const HOLD_MS = 120_000;
interface Held { line: PlanLine; timer: NodeJS.Timeout; since: number }
const waiting = new WeakMap<RuntimeServices, Map<string, Held>>(); // rules → the line that waits

/** Gets the working model ready for a job under these `rules`. False: no account here can work, so a job would not start here either. */
export function warmMoon(s: RuntimeServices, rules: string, open: (s: RuntimeServices) => PlanLine = planLine): boolean {
  let seat;
  try { seat = pickSeat(s, 'work'); } catch { return false; }
  warmQuick(s);
  if (seat.way !== 'plan') return true; // a key's request needs no program
  const before = take(s, rules); // opened twice: the program that runs or starts stays, and so does its time
  const line = before?.line ?? open(s);
  const timer = setTimeout(() => { take(s, rules)?.line.close(); }, HOLD_MS);
  timer.unref();
  const since = before?.since ?? performance.now();
  void line.warm(seat, rules).catch(() => {}); // the first question shows what is wrong
  const lines = waiting.get(s) ?? new Map<string, Held>();
  waiting.set(s, lines.set(rules, { line, timer, since }));
  return true;
}

/** Whether a job could start here, as warmMoon says it, with nothing got ready. */
export function canMoon(s: RuntimeServices): boolean {
  try { pickSeat(s, 'work'); return true; } catch { return false; }
}

/** The line that waits, for the job that starts now; from here on it is that job's to close. The log says how long
 *  the program had been running by then: the first step does not wait for that part of its start. Claude's program does not say when
 *  it is up; on a PC it took 1.0 to 1.8 s (29.12.2026). */
export function takeWarm(s: RuntimeServices, rules: string): PlanLine | undefined {
  const held = take(s, rules);
  if (!held) return undefined;
  s.log.info('moonwalk warm', { ahead: Math.round(performance.now() - held.since) });
  return held.line;
}

function take(s: RuntimeServices, rules: string): Held | undefined {
  const held = waiting.get(s)?.get(rules);
  if (!held) return undefined;
  clearTimeout(held.timer);
  waiting.get(s)?.delete(rules);
  return held;
}
