// The retry timers of the device mesh (devices/mesh.ts): the backoff after a close or a failed dial, and B-084's one
// retry after an early refusal. The link-up race: a PC linked moments ago (the pairing flow or the devices list, mesh.add) may dial
// the other PC before that PC has stored this one; its 4003 then means "not yet", not "unlinked". So a refusal within
// EARLY_REFUSAL_MS of the row's pairedAt gets exactly one more dial after RACE_RETRY_MS, and in its first FRESH_MS a new
// row is retried by both sides (the mesh's keeps()), not only by the smaller deviceId. B-087: the close a trigger leads
// to (TRIGGER_MS) gets one retry on the larger id too, at TRIGGER_STEP – after the smaller id's own first step, whose
// link cancels it (both PCs dialing at once swapped the link and ran the link-up twice).
// Einfach-Runde 29.11.2026: one waiting rule (shared/flow/again.ts) – the backoff is againIn(step + 1, PACE.link): 1, 2, 4, 8, 16, 30 s.
// 15.12.2026: one slot per linked PC – at most one retry timer is pending for a PC, whatever armed it (a close, a failed
// dial, a refusal); the first one armed stands until it fires or is cancelled.
// Owns: the slots (armed only by events), the backoff steps and the windows above. Never: dials itself (the mesh's `run`
// does), polls, or keeps a timer after `cancel`/`clear` (after `clear` – the mesh closed – a refusal or failure of a dial
// still in flight arms none).

import type { Timers } from '../flow/timers.ts';
import { againIn, PACE } from '../../shared/flow/again.ts';

export const realTimers: Timers = {
  set: (fn, ms) => { const t = setTimeout(fn, ms); (t as { unref?: () => void }).unref?.(); return t; },
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** A row this new is retried by both sides. */
export const FRESH_MS = 60_000;
/** A refusal this soon after the row was stored is the race, not an unlink. */
export const EARLY_REFUSAL_MS = 10_000;
/** The pause before the one dial after an early refusal (the other PC takes the devices list within 500 ms). */
export const RACE_RETRY_MS = 2_000;
/**
 * A close this soon after a trigger (resume, unlock, online) found the link live is the one that trigger leads to: a link
 * that died while this PC slept closes on the keepalive's first on-time round, within about 75 s (http/keepalive.ts).
 */
export const TRIGGER_MS = 90_000;
/** The backoff step (4 s) of the larger id's one retry after that close: later than the smaller id's first step (1 s). */
export const TRIGGER_STEP = 2;

/** The row was stored (pairedAt) less than `windowMs` ago. */
export const pairedWithin = (pairedAt: number | undefined, now: number, windowMs: number): boolean =>
  typeof pairedAt === 'number' && now >= pairedAt && now - pairedAt < windowMs;

export class MeshRetries {
  /** The one slot per PC: the backoff steps it took and its pending timer. */
  private readonly slots = new Map<string, { attempt: number; handle?: unknown }>();
  /** Pairings (deviceId + pairedAt) that had their one race retry. */
  private readonly raced = new Set<string>();
  private readonly timers: Timers;
  private readonly run: (deviceId: string) => void;
  /** Set by clear(): a dial still in flight when the mesh closed arms nothing afterwards. */
  private stopped = false;

  constructor(timers: Timers, run: (deviceId: string) => void) {
    this.timers = timers;
    this.run = run;
  }

  /** The next backoff step, at least `fromStep`. */
  schedule(deviceId: string, fromStep = 0): void {
    const attempt = this.slots.get(deviceId)?.attempt ?? 0;
    this.arm(deviceId, againIn(Math.max(attempt, fromStep) + 1, PACE.link), attempt + 1);
  }

  /** After a refusal: the one more dial when it came within EARLY_REFUSAL_MS of linking and this pairing had none yet. */
  refused(deviceId: string, pairedAt: number | undefined, now: number): void {
    this.cancel(deviceId);
    const key = `${deviceId}:${pairedAt}`;
    if (!pairedWithin(pairedAt, now, EARLY_REFUSAL_MS) || this.raced.has(key)) return;
    this.raced.add(key);
    this.arm(deviceId, RACE_RETRY_MS, 0);
  }

  cancel(deviceId: string): void {
    const handle = this.slots.get(deviceId)?.handle;
    if (handle !== undefined) this.timers.clear(handle);
    this.slots.delete(deviceId);
  }

  /** The mesh closed: every timer goes and none is armed again. */
  clear(): void {
    this.stopped = true;
    for (const id of [...this.slots.keys()]) this.cancel(id);
  }

  /** Arms the PC's slot unless it already holds a timer; when it fires, its step is `attempt` and `run` dials (a failure arms the next). */
  private arm(deviceId: string, ms: number, attempt: number): void {
    if (this.stopped) return;
    const slot = this.slots.get(deviceId) ?? { attempt: 0 };
    if (slot.handle !== undefined) return;
    slot.handle = this.timers.set(() => { slot.handle = undefined; slot.attempt = attempt; this.run(deviceId); }, ms);
    this.slots.set(deviceId, slot);
  }
}
