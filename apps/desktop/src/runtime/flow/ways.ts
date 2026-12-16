// The one chain (Einfach-Runde 29.11.2026; owner: "es gibt ganz einfache, simple Möglichkeiten … dann springt ein
// Fallback ein"): whatever can be done more than one way – hearing speech, making an image or a voice, searching the
// web, asking a decision – is an ordered list of ways, and the first that works answers. A way that cannot run now is
// skipped with its reason, a way that fails moves on to the next (unless `movesOn` says this error ends the chain), a
// way that answers with something not good enough (`accept`) is a soft miss whose first answer is kept for the end.
// Each way gets its own limit (`perWayMs`) and the chain a total one (`totalMs`, later ways get what is left); the
// caller's stop tries no further way and ends with the stopped way's own error (it knows what the stop left behind), or
// with the stop's reason after STOP_GRACE_MS. When no way answers, NoWay carries every miss – what the person or agent hears then
// (an error, a quiet note, a try later) is the caller's, never the chain's.
// Owns: trying the ways in order and recording the misses. Never: retries a way or decides what all misses mean.

import { toErrorData, WorkforceError } from '../../shared/errors.ts';

export interface Way<T> {
  /** Names the way in the result's `by`, in the misses and in logs (e.g. 'plan', 'local'). */
  readonly name: string;
  /** Why this way is left out now (not set up, cannot read this format), or undefined to try it. */
  skip?(): string | undefined;
  /** Does the work; should stop when `signal` aborts (the chain moves on at its limit either way). */
  run(signal: AbortSignal): Promise<T>;
}

export interface Miss {
  readonly way: string;
  /** It failed with this error. */
  readonly error?: unknown;
  /** It was left out for this reason. */
  readonly skipped?: string;
  /** It answered, but `accept` did not take the answer. */
  readonly soft?: true;
}

export interface WaysOptions<T> {
  /** The caller's: aborting it ends the chain at once with its reason. */
  signal?: AbortSignal;
  /** Each way's own limit. */
  perWayMs?: number;
  /** The whole chain's limit. */
  totalMs?: number;
  /** False: this error ends the chain (thrown as it is). Default: every error moves on. */
  movesOn?(error: unknown, way: string): boolean;
  /** False: a soft miss – the next way is tried, and the first such answer is the answer when no way is accepted. */
  accept?(value: T, way: string): boolean;
  /**
   * The runtime log of the chain (3.4.73): one line for each way that ran – `<line(way)>` when it answered, `<line(way)>
   * failed (<code>)` when it did not – written the moment the way ends: a way that hits its limit is logged `failed
   * (timeout)` when the timer fires, before the next way starts, also when it ignores its signal. Only the error's code,
   * never its text. Skipped ways write nothing (they never ran).
   */
  log?: {
    /** The runtime log's `info` (a service stub may have none). */
    info?(message: string, data?: Record<string, unknown>): void;
    /** What the line says of a way, e.g. "image via codex" – never a prompt, a file name or an account. */
    line(way: string): string;
  };
}

type Report = (failure: { error: unknown } | undefined) => void;

export interface WaysResult<T> {
  readonly value: T;
  /** The way that answered. */
  readonly by: string;
  /** The ways tried or skipped before it. */
  readonly misses: readonly Miss[];
}

/** No way answered. `misses` names each way and why; `cause` is the last error a way failed with. */
export class NoWay extends Error {
  readonly misses: readonly Miss[];
  constructor(misses: readonly Miss[]) {
    const last = [...misses].reverse().find((miss) => miss.error !== undefined);
    super(`No way worked (${misses.map((miss) => miss.way).join(', ') || 'none'})`, { cause: last?.error });
    this.name = 'NoWay';
    this.misses = misses;
  }
}

/** The error of the named way in `misses`, if it failed. */
export function missOf(misses: readonly Miss[], way: string): unknown {
  return misses.find((miss) => miss.way === way && miss.error !== undefined)?.error;
}

const timedOut = (way: string, ms: number) => new WorkforceError('timeout', `${way} did not answer within ${Math.round(ms / 1000)} s.`);
const stopped = (outer: AbortSignal) => outer.reason ?? new WorkforceError('cancelled', 'Stopped.');

/** After the caller's stop, how long a way may take to end in its own words (it knows best what its stop left behind:
 *  "the provider may already have made and charged it") before the stop's own reason is the answer. */
const STOP_GRACE_MS = 1_000;

/**
 * Runs one way under the caller's signal and a limit. A way that ignores its signal still ends at its limit; after the
 * caller's stop it ends with its own error within STOP_GRACE_MS, else with the stop's reason.
 */
function runWay<T>(way: Way<T>, outer: AbortSignal | undefined, limitMs: number | undefined, report: Report): Promise<T> {
  let reported = false; // the first end of the way is the one that is logged: its answer, its error, its limit or the stop
  const end: Report = (failure) => { if (!reported) { reported = true; report(failure); } };
  const control = new AbortController();
  const timers: Array<ReturnType<typeof setTimeout>> = [];
  let stop: (() => void) | undefined;
  const ended = new Promise<never>((_, reject) => {
    if (outer) {
      stop = () => { control.abort(outer.reason); timers.push(setTimeout(() => { const error = stopped(outer); end({ error }); reject(error); }, STOP_GRACE_MS)); };
      outer.addEventListener('abort', stop, { once: true });
    }
    if (limitMs !== undefined) {
      timers.push(setTimeout(() => { const error = timedOut(way.name, limitMs); end({ error }); control.abort(error); reject(error); }, Math.max(0, limitMs)));
    }
  });
  ended.catch(() => undefined); // settled by the race below; never an unhandled rejection
  const work = Promise.resolve().then(() => way.run(control.signal));
  work.then(() => end(undefined), (error: unknown) => end({ error }));
  return Promise.race([work, ended]).finally(() => {
    for (const timer of timers) clearTimeout(timer);
    if (outer && stop) outer.removeEventListener('abort', stop);
  });
}

/** Tries `ways` in order; the first answer that is accepted wins. Throws NoWay when none answers. */
export async function tryWays<T>(ways: readonly Way<T>[], options: WaysOptions<T> = {}): Promise<WaysResult<T>> {
  const { signal, perWayMs, totalMs, movesOn, accept, log } = options;
  const deadline = totalMs === undefined ? undefined : Date.now() + totalMs;
  const misses: Miss[] = [];
  let soft: { value: T; by: string; misses: number } | undefined;
  for (const way of ways) {
    if (signal?.aborted) throw stopped(signal);
    const skipped = way.skip?.();
    if (skipped !== undefined) { misses.push({ way: way.name, skipped }); continue; }
    const left = deadline === undefined ? undefined : deadline - Date.now();
    if (left !== undefined && left <= 0) { misses.push({ way: way.name, error: timedOut('the chain', totalMs ?? 0) }); continue; }
    const limit = perWayMs === undefined ? left : left === undefined ? perWayMs : Math.min(perWayMs, left);
    let value: T;
    try {
      value = await runWay(way, signal, limit, (failure) => {
        if (!log?.info) return;
        if (!failure) { log.info(log.line(way.name)); return; }
        const code = toErrorData(failure.error).code; // the code only, never the provider's text
        log.info(`${log.line(way.name)} failed (${code})`, { code });
      });
    } catch (error) {
      if (signal?.aborted) throw error; // the way's own words about the stop (or the stop's reason): no next way
      if (movesOn && !movesOn(error, way.name)) throw error;
      misses.push({ way: way.name, error });
      continue;
    }
    if (signal?.aborted) throw stopped(signal); // it answered after the caller stopped: the stop stands
    if (accept && !accept(value, way.name)) {
      soft ??= { value, by: way.name, misses: misses.length };
      misses.push({ way: way.name, soft: true });
      continue;
    }
    return { value, by: way.name, misses };
  }
  if (soft) return { value: soft.value, by: soft.by, misses: misses.slice(0, soft.misses) };
  throw new NoWay(misses);
}
