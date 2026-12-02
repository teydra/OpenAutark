// A batch that kills the link shrinks down to the one unit that does it (Einfach-Runde 2 point 8, live 27.11.2026: the same
// 27 rows sent 276 times, the link dying each time; carried into the version-vector sync 02.12.2026). Per linked device:
//  - the units of a call that failed are suspect: at the next link-up they go in calls of their own, half as many each
//    (never mixed with other units, in their place in the kind order); a suspect call that goes clears its units;
//  - a unit whose call failed with it alone, twice in a row, is held out for that device – named once in the log (kind,
//    key) and answered as failed, like a unit the receiver could not apply: every claim to that device stays below its
//    stamp (`cut`), so that device's vector never says it holds it, and the unit comes again at a later link-up – after
//    this device restarts, or as soon as it changes (its new version is no longer held). The rest of the sync goes on.
// A call that failed for another reason (the link went) only makes the next calls of those units smaller once.
// Memory only, by design: a restart tries the unit again.
// Owns: the suspects, the held units and how units are cut into calls. Never: sends, or decides what a unit is.

import type { Logger } from '../../contracts.ts';
import { parseStamp } from '../../../shared/stamp.ts';
import type { Vector } from './vector.ts';
import { MAX_CALL, type Wire } from './kinds/kind.ts';

/** The most units of one call. */
export const BATCH = 500;

const tagOf = (wire: Pick<Wire, 'k' | 'id' | 'v'>): string => `${wire.k}/${wire.id}@${wire.v}`;

export class Isolate {
  private readonly log: Pick<Logger, 'warn'>;
  /** Per device: the units of the call that failed last (`kind/key@stamp`) and how many of them go in one call now. */
  private readonly suspects = new Map<string, { tags: Set<string>; most: number }>();
  /** Per device: the units held out (`kind/key@stamp` → its stamp). */
  private readonly out = new Map<string, Map<string, string>>();

  constructor(log: Pick<Logger, 'warn'>) { this.log = log; }

  /** Whether this version of a unit is held out for `peer`. */
  held(peer: string, wire: Pick<Wire, 'k' | 'id' | 'v'>): boolean { return this.out.get(peer)?.has(tagOf(wire)) ?? false; }

  /**
   * `wires` cut into calls for `peer`, in their order: at most MAX_CALL characters and BATCH units each – a suspect unit
   * only with other suspects, and at most half as many as the call that failed with them.
   */
  calls(peer: string, wires: readonly Wire[]): Wire[][] {
    const suspect = this.suspects.get(peer);
    const out: Wire[][] = [];
    let current: Wire[] = [];
    let size = 0;
    let mode = false;
    for (const wire of wires) {
      const length = JSON.stringify(wire).length;
      const isSuspect = suspect?.tags.has(tagOf(wire)) ?? false;
      const most = isSuspect ? suspect!.most : BATCH;
      if (current.length && (isSuspect !== mode || current.length >= most || size + length > MAX_CALL)) { out.push(current); current = []; size = 0; }
      current.push(wire);
      size += length;
      mode = isSuspect;
    }
    if (current.length) out.push(current);
    return out;
  }

  /** A call to `peer` with `units` went through: they are no longer suspect. */
  took(peer: string, units: readonly Wire[]): void {
    const suspect = this.suspects.get(peer);
    if (!suspect) return;
    for (const unit of units) suspect.tags.delete(tagOf(unit));
    if (!suspect.tags.size) this.suspects.delete(peer);
  }

  /** The call to `peer` with `units` failed: they are suspect, half as many a call; one that failed alone twice in a row is held out. */
  broke(peer: string, units: readonly Wire[]): void {
    if (!units.length) return;
    const tags = new Set(units.map(tagOf));
    const before = this.suspects.get(peer);
    if (units.length === 1 && before?.most === 1 && before.tags.size === 1 && before.tags.has(tagOf(units[0]))) {
      this.suspects.delete(peer);
      let held = this.out.get(peer);
      if (!held) this.out.set(peer, (held = new Map()));
      held.set(tagOf(units[0]), units[0].v);
      this.log.warn('sync unit breaks the link – held out for that device and answered as failed', { peer, kind: units[0].k, key: units[0].id }); // once: it stays out from now on
      return;
    }
    this.suspects.set(peer, { tags, most: Math.max(1, Math.floor(units.length / 2)) });
  }

  /** A claim to `peer` cut below every unit held out for it (its source stays below that stamp, so the unit is never taken as there). */
  cut(peer: string, claim: Vector): Vector {
    const held = this.out.get(peer);
    if (!held?.size) return claim;
    const out = { ...claim };
    for (const stamp of held.values()) {
      const parts = parseStamp(stamp);
      if (!parts) continue;
      const source = `${parts.user}.${parts.device}`;
      if (source in out) out[source] = Math.min(out[source], parts.counter - 1);
    }
    return out;
  }
}
