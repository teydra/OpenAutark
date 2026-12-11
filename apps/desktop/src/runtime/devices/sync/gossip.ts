// Passing the version vectors on (identity-sync §3.5, P6): every answer of a linked device carries its vector – the
// receipt –, its link-up brings the vectors it knows of the others, and whenever this device's knowledge grew it tells
// its steady links ('sync.seen', gathered TELL_MS). Merged by max and never stamped, so passing them on cannot loop: a
// device that learns nothing new tells nobody. This device's own vector grows only by its stamps and by claims
// (apply.ts), never by what others say of it. After each growth the UI hears 'sync.seen' (the chat's ticks) and the
// tombstones are looked at (engine onSeen).
// Owns: hearing answers, merging what others know, telling the steady links. Never: claims or stamps.

import type { Link, SyncEngine } from './engine.ts';
import { keepRefused, refusedOf } from './refusals.ts';
import { vectorOf } from './vector.ts';
import type { Self } from './access.ts';
import '../../../shared/api/methods-receipts.ts'; // the 'sync.seen' event (module augmentation)

/** How long changed vectors gather before they are passed on, and tombstones looked at. */
export const TELL_MS = 500;
export const SEEN_METHOD = 'sync.seen';

export class Gossip {
  private readonly engine: SyncEngine;
  private readonly tellMs: number;
  private telling?: ReturnType<typeof setTimeout>;

  constructor(engine: SyncEngine, tellMs = TELL_MS) {
    this.engine = engine;
    this.tellMs = tellMs;
  }

  /** An answer of `link`'s device: its vector (the receipt) and what it could not apply. */
  heard(link: Link, answer: { seen?: unknown; failed?: unknown; refused?: unknown } | undefined): void {
    const seen = vectorOf(answer?.seen);
    for (const [source, counter] of Object.entries(seen)) if ((link.theirs[source] ?? 0) < counter) link.theirs[source] = counter;
    this.mine(seen);
    if (this.engine.vectors.raise(link.peer.device.n, seen)) this.grew();
    if (Array.isArray(answer?.failed) && answer.failed.length) {
      this.engine.s.log.warn('sync units not applied there', { peer: link.peer.id, failed: answer.failed.slice(0, 5) });
      this.engine.retry(link, answer.failed); // they go again after a pause
    }
    if (keepRefused(this.engine.s, link.peer.device.n, refusedOf(answer))) this.engine.s.bus.emit('secrets.changed', {}); // refused for good there: kept for Settings › Secrets, which reads again (refusals.ts)
  }

  /** My own stamps seen in another device's vector: this device's counters never fall below them (numbers.atLeast – a reinstalled or restored device must not hand out a used counter). */
  mine(seen: Record<string, number>, self: Self | undefined = this.engine.self()): void {
    if (!self) return;
    for (const [source, counter] of Object.entries(seen)) if (Number(source.split('.')[1]) === self.device.n) this.engine.numbers.atLeast(`${source}.${counter}`);
  }

  /** Vectors another device passed on (merged by max; this device's own and removed devices' are left out). */
  merge(all: unknown, self: Self | undefined = this.engine.self()): void {
    if (!self || !all || typeof all !== 'object') return;
    let grew = false;
    for (const [device, vector] of Object.entries(all as Record<string, unknown>)) {
      const n = Number(device);
      if (n === self.device.n) { this.mine(vectorOf(vector), self); continue; } // what others know of mine: my counters stay above it
      const entry = Number.isSafeInteger(n) ? this.engine.numbers.device(n) : undefined;
      if (!entry || entry.removedAt !== undefined) continue;
      grew = this.engine.vectors.raise(n, vectorOf(vector)) || grew;
    }
    if (grew) this.grew();
  }

  /** The vectors grew: the UI hears it, the steady links get them soon, the tombstones are looked at. */
  grew(): void {
    const { engine } = this;
    try { engine.s.bus.emit('sync.seen', {}); } catch { /* a listener's failure is not the sync's */ }
    if (this.telling) return;
    this.telling = setTimeout(() => {
      this.telling = undefined;
      const all = engine.vectors.all();
      for (const link of engine.links.values()) if (link.steady && link.alive) void engine.call(link, SEEN_METHOD, { all }).catch(() => undefined);
      engine.onSeen?.();
    }, this.tellMs);
    (this.telling as { unref?: () => void }).unref?.();
  }

  stop(): void { if (this.telling) clearTimeout(this.telling); }
}
