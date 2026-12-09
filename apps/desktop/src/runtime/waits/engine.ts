// The one way Autark waits (CEO 06.12.2026: a wait is a value any command can carry, not four loops): every `waitFor`
// (step.ts) and the wait tools phone.wait, computer.wait and browser.wait end here. A probe only says whether it is
// there – read again every `everyMs` (`check`), or heard of by itself (`until`).
// Owns: the deadline, cancellation by the call's signal, a read that timed out (read again) and the answer line.
// Never: reads a screen, a file or a chat itself, or acts.

import { setTimeout as sleep } from 'node:timers/promises';
import { WorkforceError } from '../../shared/errors.ts';

/** What came: undefined – not yet; '' – nothing to show; a few words; or, starting with a line break, a block below. */
export type Seen = string | undefined;

export type Probe = { close?(): void } & (
  | { check(signal: AbortSignal): Promise<Seen>; everyMs: number }
  /** Answers when it came, or undefined once `signal` aborts (`ms` for a source that wants a number). `maxMs`: one
   *  listen lasts at most this long, then it is asked again. */
  | { until(signal: AbortSignal, ms: number): Promise<Seen>; maxMs?: number }
);

export interface WaitClock { now(): number; sleep(ms: number, signal?: AbortSignal): Promise<void>; deadline(ms: number): AbortSignal }
export interface Waited { met: boolean; afterMs: number; seen?: string }

const CLOCK: WaitClock = {
  now: () => performance.now(),
  sleep: async (ms, signal) => { await sleep(ms, undefined, { signal }); },
  deadline: (ms) => AbortSignal.timeout(ms),
};

/** A listener ends at its time and may then still look once (a page's snapshot): this much longer before it is cut off. */
const LISTEN_GRACE_MS = 15_000;

/** A read that never returns ends with the signal. */
async function within<T>(signal: AbortSignal, read: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let onAbort!: () => void;
  const stopped = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try { return await Promise.race([read(), stopped]); }
  finally { signal.removeEventListener('abort', onAbort); }
}

/** Waits until the probe answers or `timeoutMs` pass; without a probe, just that long. Throws the signal's reason when stopped. */
export async function waitUntil(probe: Probe | undefined, options: { timeoutMs: number; signal?: AbortSignal; clock?: WaitClock }): Promise<Waited> {
  const { timeoutMs: limit, signal: stop, clock = CLOCK } = options;
  const started = clock.now();
  const left = () => started + limit - clock.now();
  const result = (seen: Seen): Waited => ({ met: seen !== undefined, afterMs: Math.round(clock.now() - started), ...(seen ? { seen } : {}) });
  const deadline = clock.deadline(probe && 'until' in probe ? limit + LISTEN_GRACE_MS : limit);
  const signal = stop ? AbortSignal.any([stop, deadline]) : deadline;
  try {
    stop?.throwIfAborted();
    if (!probe) { await clock.sleep(limit, stop); return result(''); }
    while (left() > 0) {
      const asked = clock.now();
      const span = 'until' in probe ? Math.min(left(), probe.maxMs ?? Infinity) : left();
      const bounded = 'until' in probe && probe.maxMs !== undefined && span === probe.maxMs;
      try {
        const seen = await within(signal, () => ('check' in probe ? probe.check(signal) : probe.until(AbortSignal.any([signal, clock.deadline(Math.ceil(span))]), Math.ceil(span))));
        signal.throwIfAborted();
        if (seen !== undefined && ('until' in probe || left() > 0)) return result(seen);
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof WorkforceError && error.code === 'timeout')) throw error;
      }
      if ('check' in probe) { if (left() > 0) await clock.sleep(Math.min(left(), probe.everyMs), signal); }
      // Asked again only after a whole bounded listen: one that gave up early (a closed tab) is not asked in a loop.
      else if (!bounded || clock.now() - asked < span / 2) break;
    }
  } catch (error) {
    stop?.throwIfAborted();
    if (!deadline.aborted) throw error;
  }
  return result(undefined);
}

export const seconds = (ms: number): number => Math.round(ms / 100) / 10;

/** "Waited 2.3 s: it came – …", "Waited 15 s: it did not come in time.", without a condition "Waited 2 s.". `more` ends the first line. */
export function waitLine({ met, afterMs, seen }: Waited, { condition = true, more = '' } = {}): string {
  const head = `Waited ${seconds(afterMs)} s${condition ? `: ${met ? 'it came' : 'it did not come in time'}` : ''}`;
  if (seen?.startsWith('\n')) return `${head}${more}.${seen}`;
  return `${head}${seen ? ` – ${seen}` : ''}${more}.`;
}
