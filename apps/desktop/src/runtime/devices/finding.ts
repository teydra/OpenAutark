// The one Finder of this runtime (29.12.2026): opened at its start, closed at its end, told about another network and waking up.
// Who wants to be found or to find somebody asks for a way here: my linked PCs (rendezvous/meet.ts), pairing (remote/, person/).
//   const way = finding.way({ root, mine, theirs, takes, read });   // undefined while it is off: nothing is dialed then
//   finding.onChange(() => ...);                                    // it went on or off; every way from before is closed
// One root has one way at a time (shared/link/find/finder.ts).
// Owns: when there is a Finder, and the one log line when a way does not come to stand. Never: what is said on a way, or to whom.

import type { Finder } from '../../shared/link/find/finder.ts';
import type { Way, WaySpec } from '../../shared/link/find/way.ts';
import type { Logger } from '../contracts.ts';

/** A way that stands takes a few seconds; after this long the log says which relays were tried. */
const SHOULD_STAND = 30_000;

export interface Finding {
  /** A way to another device; undefined while finding is off. Throws when a way with this root is open. */
  way(spec: WaySpec): Way | undefined;
  /** Seconds since 1970, corrected where this PC's clock is wrong. */
  seconds(): number;
  onChange(run: () => void): () => void;
}

export interface FindingDeps {
  open(): Finder;
  /** False: this PC keeps to itself (settings.devices.relay is off, or it was removed from its company). */
  on(): boolean;
  log: Pick<Logger, 'warn'>;
}

export class AppFinder implements Finding {
  private readonly deps: FindingDeps;
  private finder: Finder | undefined;
  private readonly changes = new Set<() => void>();
  private told = false;

  constructor(deps: FindingDeps) { this.deps = deps; this.look(); }

  get open(): boolean { return !!this.finder; }
  way(spec: WaySpec): Way | undefined {
    const { finder } = this;
    if (!finder) return undefined;
    const way = finder.way(spec);
    way.later(() => {
      if (way.stands() || this.told) return;
      this.told = true;
      this.deps.log.warn('no relay to be found at after 30 s', { ...finder.state() });
    }, SHOULD_STAND);
    return way;
  }
  seconds(): number { return this.finder?.seconds() ?? Math.floor(Date.now() / 1000); }
  onChange(run: () => void): () => void { this.changes.add(run); return () => { this.changes.delete(run); }; }

  /** A setting changed, or this PC was removed: on or off now. */
  look(): void {
    const on = this.deps.on();
    if (on === !!this.finder) return;
    this.finder?.stop();
    this.finder = on ? this.deps.open() : undefined;
    for (const run of [...this.changes]) run();
  }
  /** Another network, or the PC woke up. */
  renew(): void { this.told = false; this.finder?.renew(); }
  stop(): void { this.changes.clear(); this.finder?.stop(); this.finder = undefined; }
}
