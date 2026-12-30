// The slow lane (23.12.2026): whoever needs the tunnel is never cut off by the daily budget of a device or an address. Past
// it, what a device sends goes on through this lane: one small rate that all devices past their budget share, in even parts,
// with a cap for each (limits.ts slow…). So the lane as a whole has a ceiling (the rate times the day, whatever happens in
// it), and the rest of the day's total stays with everybody else.
// A frame goes when the member is not in debt, and may put it into debt; what a member does not use it saves up to a burst
// (an opened chat goes out at once). A small frame – a message, an answer, a sign of life – need not wait for the debt of a
// big file: it goes before its turn, from an allowance that refills at half the member's rate, so big ones still move.
// Owns: the arithmetic of the lane. Never: sockets, frames, or who is past a budget (relay.ts).

import type { Limits } from './limits.ts';

/** Up to this many bytes a frame may go before its turn. */
export const SMALL_FRAME = 8 * 1024;
/** How many bytes of small frames a member that was quiet may send before their turn. */
const SMALL_ALLOWANCE = 128 * 1024;
/** What the lane as a whole saves up: this many full bursts may go out at the same moment. */
export const LANE_SPARE = 8;

type LaneLimits = Pick<Limits, 'slowBytesPerSecond' | 'slowBytesPerSecondTotal' | 'slowBurstBytes'>;
interface Member { tokens: number; small: number }

export class SlowLane {
  /** A member is there because it used up a whole budget, so the day's total bounds how many there are. */
  private readonly members = new Map<string, Member>();
  private spare: number;
  private at: number;
  private day: number;
  private readonly limits: LaneLimits;
  private readonly now: () => number;

  constructor(limits: LaneLimits, now: () => number) {
    this.limits = limits;
    this.now = now;
    this.at = now();
    this.day = dayOf(this.at);
    this.spare = LANE_SPARE * limits.slowBurstBytes;
  }

  /** Shares out what the lane earned since the last time: even parts, nobody above its own rate or a full burst. */
  private share(): void {
    const now = this.now();
    const seconds = (now - this.at) / 1000;
    if (seconds >= 0 && seconds < 0.02) return; // too little to share out
    this.at = now;
    if (dayOf(now) !== this.day) { this.day = dayOf(now); this.members.clear(); } // a new day, new budgets
    if (seconds < 0) return; // the clock was set back
    const { slowBytesPerSecond, slowBytesPerSecondTotal, slowBurstBytes } = this.limits;
    let earned = seconds * slowBytesPerSecondTotal;
    this.spare = Math.min(LANE_SPARE * slowBurstBytes, this.spare + earned);
    const hungry = [...this.members.values()].filter((member) => member.tokens < slowBurstBytes).sort((a, b) => b.tokens - a.tokens);
    for (const [index, member] of hungry.entries()) { // the fullest first: what it has no room for goes to the others
      const part = Math.min(earned / (hungry.length - index), seconds * slowBytesPerSecond, slowBurstBytes - member.tokens);
      member.tokens += part;
      earned -= part;
    }
    for (const member of this.members.values()) member.small = Math.min(SMALL_ALLOWANCE, member.small + (seconds * Math.min(slowBytesPerSecond, slowBytesPerSecondTotal / this.members.size)) / 2);
  }

  private member(key: string): Member {
    this.share();
    let member = this.members.get(key);
    if (!member) { member = { tokens: 0, small: SMALL_ALLOWANCE }; this.members.set(key, member); }
    return member;
  }

  /** A small frame of `key` may go now, before the big ones that wait. */
  early(key: string, size: number): boolean {
    return size <= SMALL_FRAME && this.member(key).small >= size && this.spare > -SMALL_ALLOWANCE;
  }

  /** The next frame of `key` may go now. */
  ready(key: string, size: number): boolean {
    return (this.member(key).tokens >= 0 && this.spare >= 0) || this.early(key, size);
  }

  /** `size` bytes of `key` went. */
  spend(key: string, size: number): void {
    const member = this.member(key);
    member.tokens -= size;
    if (size <= SMALL_FRAME) member.small = Math.max(0, member.small - size);
    this.spare -= size;
  }
}

/** The UTC day of a time, as a number. */
function dayOf(at: number): number {
  return Math.floor(at / 86_400_000);
}
