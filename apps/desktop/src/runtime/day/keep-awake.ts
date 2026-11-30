// Keeping this device awake: one rule, one hold (Einfach-Runde 2, point 19, 30.11.2026). Before, three holders asked the
// host independently – main while the switch was on and on mains power, this file for the night, and every running turn
// (agents/dispatch-live.ts) – so 22:48 with the switch on, mains and a turn running meant three requests for one thing,
// and "let go on battery" held for one of them only. Now:
//   awake = turns > 0 || (switch && (mains || (night && a wake due before morning)))
// The switch is preferences.keepPcAwake; mains or battery comes from main as host power events ('ac' / 'battery',
// main/power-source.ts, replayed to every runtime start; unknown counts as mains). The night part is the window
// workEnd → planAt, at most 10 h and once per night; it holds on battery too (queued night work), the switch's mains part
// lets go on battery. The screen may turn off; a lid closed anyway still sleeps.
// Event-driven: the wake queue's changes, 'agent.activity' (coalesced to one look per tick, so a freed slot taken at once
// never flaps the hold), settings changes, power events; one re-armable timeout (people/due-timer.ts) for the night's
// next edge.
// Owns: the decision and the one hold. Never: polls, holds the night part outside its window or longer than 10 h.

import type { RuntimeServices } from '../contracts.ts';
import { clockMinutes, daySettingsOf } from '../../shared/model/day-settings.ts';
import { addDays, wallOf, wallTime } from '../../shared/text/when.ts';
import { DueTimer, REAL_DUE_TIMERS } from '../people/due-timer.ts';
import type { Timers } from '../people/join.ts';
import { dayZone } from './clock.ts';

export type KeepAwakeDeps = Pick<RuntimeServices, 'bus' | 'clock' | 'settings' | 'host' | 'wakes'> & Partial<Pick<RuntimeServices, 'log' | 'dispatcher'>>;

export const KEEP_AWAKE_REASON = 'Autark keeps this device awake';
export const MAX_HOLD_MS = 10 * 60 * 60_000;

/** Why the hold is on: turns run, the switch on mains power, or queued night work. */
export type AwakeWhy = 'turns' | 'mains' | 'night';

/** The night window around `now` ([workEnd, next planAt) in the zone), or undefined during the day. */
export function nightOf(now: number, tz: string, workEnd: string, planAt: string): { from: number; to: number } | undefined {
  const local = wallOf(now, tz);
  const end = clockMinutes(workEnd) ?? 20 * 60;
  const plan = clockMinutes(planAt) ?? 6 * 60;
  if (end > plan) {
    if (local.minutes >= end) return { from: wallTime(local.date, end, tz), to: wallTime(addDays(local.date, 1), plan, tz) };
    if (local.minutes < plan) return { from: wallTime(addDays(local.date, -1), end, tz), to: wallTime(local.date, plan, tz) };
    return undefined;
  }
  return local.minutes >= end && local.minutes < plan ? { from: wallTime(local.date, end, tz), to: wallTime(local.date, plan, tz) } : undefined;
}

/** The whole rule (the night part already knows its window, the 10 h and the queue). */
export function awakeWhy(facts: { turns: number; switchOn: boolean; battery: boolean; night: boolean }): AwakeWhy | undefined {
  if (facts.switchOn && !facts.battery) return 'mains';
  if (facts.switchOn && facts.night) return 'night';
  return facts.turns > 0 ? 'turns' : undefined;
}

export class KeepAwake {
  readonly s: KeepAwakeDeps;
  private readonly timer: DueTimer;
  private offs: Array<() => void> = [];
  private release?: () => void;
  private why?: AwakeWhy;
  /** The night part's end (set while it wants the hold). */
  private nightUntil?: number;
  /** After the night part reached its end: no new one before this (the night is spent). */
  private spentUntil?: number;
  private turns = 0;
  private battery = false;
  private looking = false;

  constructor(s: KeepAwakeDeps, options: { timers?: Timers } = {}) {
    this.s = s;
    this.timer = new DueTimer(options.timers ?? REAL_DUE_TIMERS, () => s.clock.now(), () => this.check());
  }

  /** Holding now? */
  get holding(): boolean { return this.release !== undefined; }

  start(): void {
    if (this.offs.length) return;
    try { this.turns = this.s.dispatcher?.activity?.().length ?? 0; } catch { this.turns = 0; }
    this.offs = [
      this.s.wakes.onChange(() => this.check()),
      this.s.bus.on('agent.activity', ({ active }) => { this.turns = active.length; this.soon(); }),
      this.s.bus.on('settings.updated', () => this.check()),
      this.s.host.onPower((event) => {
        if (event === 'ac' || event === 'battery') { this.battery = event === 'battery'; this.check(); }
        // Re-armed from the wall clock (a timer armed before sleep runs late by the sleep time, even for the same edge).
        if (event === 'resume' || event === 'unlock') { this.timer.stop(); this.check(); }
      }),
    ];
    this.check();
  }

  stop(): void {
    for (const off of this.offs.splice(0)) off();
    this.timer.stop();
    this.letGo();
  }

  /** Holds or releases for the current state, and arms the timer for the night's next edge. */
  check(): void {
    if (!this.offs.length) return;
    const now = this.s.clock.now();
    const { day, preferences } = this.s.settings.get();
    const settings = daySettingsOf({ day });
    const tz = dayZone(this.s);
    const night = nightOf(now, tz, settings.workEnd, settings.planAt);
    if (this.nightUntil !== undefined && now >= this.nightUntil) { this.spentUntil = night?.to ?? now; this.nightUntil = undefined; }
    const spent = this.spentUntil !== undefined && now < this.spentUntil;
    const nightWanted = preferences.keepPcAwake && night !== undefined && !spent && this.queued(now, night.to);
    if (!nightWanted) this.nightUntil = undefined;
    else this.nightUntil ??= Math.min(night!.to, now + MAX_HOLD_MS);
    this.apply(awakeWhy({ turns: this.turns, switchOn: preferences.keepPcAwake, battery: this.battery, night: nightWanted }));
    if (this.nightUntil !== undefined) this.timer.arm(this.nightUntil);
    else this.timer.arm(night ? (spent ? this.spentUntil : undefined) : this.nextNight(now, tz, settings.workEnd));
  }

  /** One look per tick for activity changes: a turn's end and the next one's start in the same tick keep the hold. */
  private soon(): void {
    if (this.looking) return;
    this.looking = true;
    queueMicrotask(() => { this.looking = false; this.check(); });
  }

  /** Wakes due now, or due before the morning. */
  private queued(now: number, before: number): boolean {
    try {
      return this.s.wakes.dueAgents(now).length > 0 || (this.s.wakes.nextDueAfter(now) ?? Infinity) < before;
    } catch {
      return false;
    }
  }

  /** Today's workEnd when it is still ahead, else tomorrow's. */
  private nextNight(now: number, tz: string, workEnd: string): number {
    const today = wallOf(now, tz).date;
    const end = clockMinutes(workEnd) ?? 20 * 60;
    const tonight = wallTime(today, end, tz);
    return tonight > now ? tonight : wallTime(addDays(today, 1), end, tz);
  }

  /** The one hold follows `why`; a change of reason keeps it. A line when the switch's reasons start or end (turns alone stay quiet). */
  private apply(why: AwakeWhy | undefined): void {
    const before = this.why;
    this.why = why;
    if (why && !this.release) {
      try { this.release = this.s.host.keepAwake(KEEP_AWAKE_REASON); } catch (error) { this.s.log?.warn('keepAwake failed', { error: String(error) }); }
    } else if (!why) {
      this.letGo();
    }
    const said = (value: AwakeWhy | undefined) => value === 'mains' || value === 'night';
    if (why !== before && (said(why) || said(before))) {
      this.s.log?.info(why ? 'keeping this device awake' : 'no longer keeping this device awake', { why: why ?? before, ...(this.nightUntil !== undefined && why === 'night' ? { until: new Date(this.nightUntil).toISOString() } : {}) });
    }
  }

  private letGo(): void {
    const release = this.release;
    this.release = undefined;
    if (!release) return;
    try { release(); } catch { /* host gone */ }
  }
}
