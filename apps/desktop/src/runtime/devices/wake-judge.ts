// What the wake helper does with a wake (29.12.2026), the same whichever way it came: over the meeting server or over the public
// relays (sleeper.ts, sleeper-relays.ts). A device sends one wake both ways, with one nonce: the second copy gets the first one's
// answer and starts nothing. The same holds for a copy somebody recorded, also after the helper started anew: the nonces it took
// are in <data>/wake-taken.json before the app starts.
// Owns: the answer to a wake, and which ones were taken. Never: how a wake arrives, starting the app.

import { byItself, checkWake, type WakePin } from './wake-sign.ts';

export const TAKEN_FILE = 'wake-taken.json';
/** Longer than any copy can still be fresh, on either clock (wake-sign.ts WAKE_FRESH_MS). */
const KEPT_FOR = 10 * 60_000;
const MOST = 500;

/** `closed`: only a person starts it now. `refused`: not from a device that may wake this PC, not whole, or too old. */
export type Answer = 'ok' | 'closed' | 'refused';
export interface Verdict { answer: Answer; /** The app starts now; `restOnly`: only while its company still rests. */ start?: { restOnly: boolean } }
type Taken = [nonce: string, at: number, answer: Answer];

export interface JudgeDeps {
  wakeFp: string;
  pins: readonly WakePin[];
  rests(): boolean;
  /** The file's text; '' when there is none. */
  read?(): string;
  write?(text: string): void;
  log?(line: string): void;
}

export class WakeJudge {
  private readonly deps: JudgeDeps;
  private taken: Taken[];

  constructor(deps: JudgeDeps) { this.deps = deps; this.taken = parse(deps.read?.() ?? ''); }

  /** `from`: the pin it came from. `box`: what stands in the signed text for this way (shared/model/wake.ts). */
  judge(body: unknown, from: string, box: string, now: number): Verdict {
    const { wakeFp, pins } = this.deps;
    if (!checkWake(body, from, pins, { wakeFp, box }, now, new Set())) return { answer: 'refused' };
    const { nonce } = body as { nonce: string };
    const before = this.taken.find(([one]) => one === nonce);
    if (before) return { answer: before[2] };
    const restOnly = byItself(body);
    const answer: Answer = !restOnly || this.deps.rests() ? 'ok' : 'closed';
    this.taken = [...this.taken.filter(([, at]) => Math.abs(now - at) < KEPT_FOR), [nonce, now, answer] satisfies Taken].slice(-MOST);
    try { this.deps.write?.(JSON.stringify(this.taken)); } catch (error) { this.deps.log?.(`a taken wake was not kept: ${String(error)}`); }
    return answer === 'ok' ? { answer, start: { restOnly } } : { answer };
  }
}

function parse(text: string): Taken[] {
  try {
    const list: unknown = JSON.parse(text);
    const whole = (one: unknown): one is Taken => Array.isArray(one) && typeof one[0] === 'string' && typeof one[1] === 'number' && (one[2] === 'ok' || one[2] === 'closed');
    return Array.isArray(list) ? list.filter(whole).slice(-MOST) : [];
  } catch { return []; }
}
