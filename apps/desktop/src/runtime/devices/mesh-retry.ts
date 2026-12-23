// The retry rule of the device mesh (devices/mesh.ts): one pending timer slot per linked PC with its reason, armed only by
// `after` – a link closed, a dial failed or was refused, or the PC was just linked (the inviter waits for the joiner's dial).
// - Both sides retry (backoff againIn, PACE.link, each wait ±20 % – jittered): the smaller deviceId at 1, 2, 4, 8, 16, 30 s,
//   the larger one step behind at 2, 4, 8, 16, 30 s, so the smaller id's dial usually links first and that link ends the other's pending timer; if both
//   dial at once, the mesh keeps one link (mesh.ts attach). 16.12.2026: before, only the smaller id retried – a PC whose
//   dials could not reach the other (or that never saw the close) left the link down until a restart.
// - Link-up race (B-084): a PC linked moments ago may dial the other before that one stored it; its 4003 then means "not
//   yet". A refusal within EARLY_REFUSAL_MS of pairedAt gets exactly one dial after RACE_RETRY_MS per pairing (deviceId +
//   pairedAt); any other refusal ends the retries.
// `after` returns what happens next in words, for the mesh's log line – a link that stays down says why.
// Owns: the slots, the race history and the rule above. Never: dials itself (the mesh's `run` does), polls, or keeps a
// timer after `cancel`/`cancelAll`/`clear` (after `clear` – the mesh closed – nothing is armed again).

import type { Timers } from '../flow/timers.ts';
import { againIn, jittered, PACE } from '../../shared/flow/again.ts';

/** A refusal this soon after the row was stored is the race, not an unlink. */
export const EARLY_REFUSAL_MS = 10_000;
/** The pause before the one dial after an early refusal (the other PC takes the devices list within 500 ms). */
export const RACE_RETRY_MS = 2_000;

export type RetryReason = 'closed' | 'failed' | 'refused' | 'linked';

/** What the mesh knows of a linked PC when it asks: this PC has the smaller id, the row's pairedAt. */
export interface RetryFacts { smaller: boolean; pairedAt?: number; now: number }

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

  private readonly random?: () => number;

  /** `random` spreads each wait ±20 % (jittered); tests fix it. */
  constructor(timers: Timers, run: (deviceId: string) => void, random?: () => number) {
    this.timers = timers;
    this.run = run;
    this.random = random;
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
    } else {
      // the larger id one step behind; ±20 % so both PCs (and every PC after a drop) do not dial on the same beat
      ms = jittered(againIn(slot.step + (facts.smaller ? 1 : 2), PACE.link), this.random);
    }
    slot.reason = reason;
    slot.handle = this.timers.set(() => { slot.handle = undefined; slot.step = next; this.run(deviceId); }, ms);
    this.slots.set(deviceId, slot);
    return `in ${Math.round(ms / 100) / 10} s`;
  }

  /** A link attached, the PC was unlinked or redialed now: its slot goes, the backoff starts over. */
  cancel(deviceId: string): void {
    const handle = this.slots.get(deviceId)?.handle;
    if (handle !== undefined) this.timers.clear(handle);
    this.slots.delete(deviceId);
  }

  /** Every link was ended (this device left its company): every timer goes; a later link or dial arms them again. */
  cancelAll(): void { for (const id of [...this.slots.keys()]) this.cancel(id); }

  /** The mesh closed: every timer goes and none is armed again. */
  clear(): void { this.stopped = true; this.cancelAll(); }
}
