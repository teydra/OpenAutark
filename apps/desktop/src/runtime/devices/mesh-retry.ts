// The retry rule of the device mesh (devices/mesh.ts): one pending timer slot per linked PC with its reason, armed only by
// `after` – a link closed, a dial failed or was refused, or the PC was just linked (the inviter waits for the joiner's dial).
// - Asymmetric: only the smaller deviceId retries (backoff againIn(step + 1, PACE.link): 1, 2, 4, 8, 16, 30 s); in a row's
//   first FRESH_MS both sides do.
// - Resume grace (B-087): a close within TRIGGER_MS of a trigger (resume, unlock, online) that found the link live gets one
//   retry on the larger id too, at TRIGGER_STEP (4 s) – after the smaller id's own 1 s step, whose link cancels it.
// - Link-up race (B-084): a PC linked moments ago may dial the other before that one stored it; its 4003 then means "not
//   yet". A refusal within EARLY_REFUSAL_MS of pairedAt gets exactly one dial after RACE_RETRY_MS per pairing (deviceId +
//   pairedAt); any other refusal ends the retries.
// `after` returns what happens next in words, for the mesh's log line – a link that stays down says why.
// Owns: the slots, the race history and the rule above. Never: dials itself (the mesh's `run` does), polls, or keeps a
// timer after `cancel`/`clear` (after `clear` – the mesh closed – nothing is armed again).

import type { Timers } from '../flow/timers.ts';
import { againIn, PACE } from '../../shared/flow/again.ts';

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

export type RetryReason = 'closed' | 'failed' | 'refused' | 'linked';

/** What the mesh knows of a linked PC when it asks: this PC has the smaller id, the row's pairedAt, the link's last trigger. */
export interface RetryFacts { smaller: boolean; pairedAt?: number; triggeredAt?: number; now: number }

/** The row was stored (pairedAt) less than `windowMs` ago. */
export const pairedWithin = (pairedAt: number | undefined, now: number, windowMs: number): boolean =>
  typeof pairedAt === 'number' && now >= pairedAt && now - pairedAt < windowMs;

export class MeshRetries {
  /** The one slot per PC: the backoff steps taken, why it was armed, its pending timer. */
  private readonly slots = new Map<string, { step: number; reason: RetryReason; handle?: unknown }>();
  /** Pairings (deviceId:pairedAt) that had their one race retry. */
  private readonly raced = new Set<string>();
  private stopped = false;
  private readonly timers: Timers;
  private readonly run: (deviceId: string) => void;

  constructor(timers: Timers, run: (deviceId: string) => void) {
    this.timers = timers;
    this.run = run;
  }

  /** The one way a retry is armed; returns what comes next ("in 2 s", or why none comes). A pending timer stands. */
  after(deviceId: string, reason: RetryReason, facts: RetryFacts): string {
    if (reason === 'refused') this.cancel(deviceId); // a refusal ends what was pending
    if (this.stopped) return 'none: the mesh closed';
    const slot = this.slots.get(deviceId) ?? { step: 0, reason };
    if (slot.handle !== undefined) return `pending (${slot.reason})`;
    let ms: number; let next = slot.step + 1;
    if (reason === 'refused') {
      const pairing = `${deviceId}:${facts.pairedAt}`;
      if (!pairedWithin(facts.pairedAt, facts.now, EARLY_REFUSAL_MS) || this.raced.has(pairing)) return 'none: refused, the other PC does not accept this one';
      this.raced.add(pairing);
      ms = RACE_RETRY_MS; next = 0;
    } else if (facts.smaller || pairedWithin(facts.pairedAt, facts.now, FRESH_MS)) {
      ms = againIn(slot.step + 1, PACE.link);
    } else if (reason === 'closed' && facts.triggeredAt !== undefined && facts.now - facts.triggeredAt < TRIGGER_MS) {
      ms = againIn(Math.max(slot.step, TRIGGER_STEP) + 1, PACE.link);
    } else return 'none: the other PC (smaller id) redials';
    slot.reason = reason;
    slot.handle = this.timers.set(() => { slot.handle = undefined; slot.step = next; this.run(deviceId); }, ms);
    this.slots.set(deviceId, slot);
    return `in ${ms / 1000} s`;
  }

  /** A link attached, the PC was unlinked or redialed now: its slot goes, the backoff starts over. */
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
}
