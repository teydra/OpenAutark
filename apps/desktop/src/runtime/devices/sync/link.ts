// One linked device as the version-vector sync keeps it (engine.ts): its queue, what it holds as far as known here, whether
// its link-up is complete, and the units it could not apply. Made new at every link-up (a link swap starts over from the
// vectors). A link-up still on its way after SLOW_MS says once where it waits (iOS Store E2E run 47117894459, 03.12.2026: a
// link-up broke once and nothing followed – a try again not started and one that hangs looked the same in the log).
// Owns: that shape, a fresh one and the link-up's watch. Never: sends or decides anything (the engine does).

import type { Logger } from '../../contracts.ts';
import type { Vector } from './vector.ts';
import type { Peer, Wire } from './kinds/kind.ts';
import type { PhoneSyncTrace } from './phone-trace.ts';

/** A link-up still on its way after this long logs once where it waits ('sync link-up waits'). */
export const SLOW_MS = 20_000;

/** One linked device: its queue (every call to it in order), what it holds as far as known, and whether it is steady. */
export interface Link {
  peer: Peer;
  alive: boolean;
  /** The current sync.have answer advertises drafts. Never inherited when the link is replaced. */
  draftLines?: boolean;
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
  /** The step its link-up is at (lists, have, units of a kind, claim) – what 'sync link-up waits' names. */
  step?: string;
  /**
   * Only the phone's initial lists call may be replaced on confirmed page readiness. `posted`: the page generation the
   * phone's app handed it to; `page`: the page itself said it got it (link-retry.ts decides by these, not by its age alone).
   */
  lists?: { at: number; cancel: AbortController; posted?: number; page?: boolean };
  trace?: PhoneSyncTrace;
}

/**
 * Watches `link`'s link-up: still on its way after SLOW_MS (alive, not steady), it logs once the step it waits at – a step,
 * never a unit's content or a device's id (the iOS E2E keeps these lines in a public artifact). Returns the stop.
 */
export function watchLinkUp(link: Link, log: Pick<Logger, 'info'>, ms = SLOW_MS): () => void {
  const timer = setTimeout(() => { if (link.alive && !link.steady) log.info('sync link-up waits', { device: link.peer.device.n, step: link.step ?? 'start', ms }); }, ms);
  (timer as { unref?: () => void }).unref?.();
  return () => clearTimeout(timer);
}

/** A link to `peer` whose link-up is about to run. */
export function newLink(peer: Peer): Link {
  let settle: (ok: boolean) => void = () => {};
  const ready = new Promise<boolean>((resolve) => { settle = resolve; });
  return { peer, alive: true, steady: false, theirs: {}, pending: new Map(), pushed: new Map(), chain: Promise.resolve(), ready, settle, again: new Set(), tries: 0 };
}
