// One linked device as the version-vector sync keeps it (engine.ts): its queue, what it holds as far as known here, whether
// its link-up is complete, and the units it could not apply. Made new at every link-up (a link swap starts over from the
// vectors).
// Owns: that shape and a fresh one. Never: sends or decides anything (the engine does).

import type { Vector } from './vector.ts';
import type { Peer, Wire } from './kinds/kind.ts';

/** One linked device: its queue (every call to it in order), what it holds as far as known, and whether it is steady. */
export interface Link {
  peer: Peer;
  alive: boolean;
  /** Its link-up's claim reached it: every later push carries a claim. */
  steady: boolean;
  /** Its vector as known here (its link-up and its answers). */
  theirs: Vector;
  /** Changes gathered for its next push, by kind/key (the latest state of each). */
  pending: Map<string, Wire>;
  chain: Promise<unknown>;
  /** The last claim it got (a push with nothing for it sends a claim only when this grew). */
  claimed?: string;
  /** Units pushed live while its link-up runs (kind/key → stamp): the link-up's pages leave them out. */
  pushed: Map<string, string>;
  /** Settles once its link-up is complete (true) or the link broke before (false): what goes after the units waits for it. */
  ready: Promise<boolean>;
  settle(ok: boolean): void;
  /** Units it could not apply (kind/key), sent again after a pause (retry); how often on this link so far. */
  again: Set<string>;
  tries: number;
  retrying?: boolean;
  /** The other device's link-up reached this one while this link-up ran (lists.ts linkBack): if it breaks, it goes again at once. */
  back?: boolean;
}

/** A link to `peer` whose link-up is about to run. */
export function newLink(peer: Peer): Link {
  let settle: (ok: boolean) => void = () => {};
  const ready = new Promise<boolean>((resolve) => { settle = resolve; });
  return { peer, alive: true, steady: false, theirs: {}, pending: new Map(), pushed: new Map(), chain: Promise.resolve(), ready, settle, again: new Set(), tries: 0 };
}
