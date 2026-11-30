// With preferences.keepPcAwake, defer standby for agent work after hours, including on battery.
// During the night window (workEnd to planAt), keep the PC awake while agent turns run or wakes are due before
// morning. Release when nothing is left, at planAt, or after 10 h at most (once per night). The active-turn
// lease is independent (agents/dispatch-live.ts); this hold covers gaps between turns. The screen may turn off.
// Event-driven: the wake queue's changes, 'agent.activity', settings changes and resume; one re-armable timeout
// (people/due-timer.ts) for the next edge – the night's start, or the hold's end. A lid closed anyway still sleeps.
// Owns: that one hold. Never: polls, holds outside the night window or longer than 10 h.

import type { RuntimeServices } from '../contracts.ts';
import { clockMinutes, daySettingsOf } from '../../shared/model/day-settings.ts';
import { addDays, wallOf, wallTime } from '../../shared/text/when.ts';
import { DueTimer, REAL_DUE_TIMERS } from '../people/due-timer.ts';
import type { Timers } from '../schedules/scheduler.ts';
import { dayZone } from './clock.ts';

export type KeepAwakeDeps = Pick<RuntimeServices, 'bus' | 'clock' | 'settings' | 'host' | 'wakes'> & Partial<Pick<RuntimeServices, 'log' | 'dispatcher'>>;

export const KEEP_AWAKE_REASON = 'Agents are working tonight';
export const MAX_HOLD_MS = 10 * 60 * 60_000;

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

export class KeepAwake {
  readonly s: KeepAwakeDeps;
  private readonly timer: DueTimer;
  private offs: Array<() => void> = [];
  private release?: () => void;
  private until?: number;
  /** After a hold reached its end: no new one before this (the night is spent). */
  private spentUntil?: number;
  private turns = 0;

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
      this.s.bus.on('agent.activity', ({ active }) => { this.turns = active.length; this.check(); }),
      this.s.bus.on('settings.updated', () => this.check()),
      // Re-armed from the wall clock (a timer armed before sleep runs late by the sleep time, even for the same edge).
      this.s.host.onPower((event) => {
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

  /** Holds or releases for the current state, and arms the timer for the next edge. */
  check(): void {
    if (!this.offs.length) return;
    const now = this.s.clock.now();
    const { day, preferences } = this.s.settings.get();
    const settings = daySettingsOf({ day });
    const tz = dayZone(this.s);
    const night = nightOf(now, tz, settings.workEnd, settings.planAt);
    if (this.release && this.until !== undefined && now >= this.until) { this.spentUntil = night?.to ?? now; this.letGo(); }
    const spent = this.spentUntil !== undefined && now < this.spentUntil;
    const wanted = preferences.keepPcAwake && night !== undefined && !spent && (this.turns > 0 || this.queued(now, night.to));
    if (wanted && !this.release) this.hold(now, Math.min(night!.to, now + MAX_HOLD_MS));
    else if (!wanted && this.release) this.letGo();
    if (this.release) this.timer.arm(this.until);
    else this.timer.arm(night ? (spent ? this.spentUntil : undefined) : this.nextNight(now, tz, settings.workEnd));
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

  private hold(now: number, until: number): void {
    try {
      this.release = this.s.host.keepAwake(KEEP_AWAKE_REASON);
      this.until = until;
      this.s.log?.info('keeping the PC awake for agent work tonight', { until: new Date(until).toISOString() });
    } catch (error) {
      this.s.log?.warn('keepAwake failed', { error: String(error), at: now });
    }
  }

  private letGo(): void {
    const release = this.release;
    this.release = undefined;
    this.until = undefined;
    if (!release) return;
    try { release(); } catch { /* host gone */ }
  }
}
