// The one request/answer block (Einfach-Runde 2, point 28, 30.11.2026): "requests waiting for their answer, an id counter,
// a deadline per request, every waiting request ended when the connection closes" was built about seven times – the
// Codex/ACP line client, the screen helper, the MCP stdio wire, the host bridge, the link between PCs, main's client to the
// runtime – each with its own timer and late-answer handling. Now each channel keeps only its wire format (how a request is
// written, how an answer is read) and asks this block for the rest.
// A request ends exactly once: answered, refused, at its deadline, by its caller's stop, or by close(). An answer that
// comes after that finds nothing and is dropped (`lateAnswer` hears it). Nothing here sends anything twice: a request whose
// connection broke is ended, never repeated – an effect must not run twice.
// Owns: the waiting requests, their ids, deadlines and stops. Never: writes or reads a wire, starts a timer of its own
// (they are injected: shared code runs in every layer), or retries.

export interface PendingTimers { set(run: () => void, ms: number): unknown; clear(handle: unknown): void }

export type RequestId = number | string;

/** The part of an AbortSignal the block uses (shared code names no platform type). */
export interface StopSignal {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

export interface PendingOptions<M> {
  /** The timers deadlines run on (runtime and main pass the real ones, tests fakes); a channel without deadlines needs none. */
  timers?: PendingTimers;
  /** A request's deadline in ms unless its call names its own; 0 or none: it waits until answered, stopped or closed. */
  deadline?: number;
  /**
   * Asked when the block's own deadline is up (a request that named its deadline ends at it): how many ms more it may wait,
   * 0 to end it now – its answer may be on its way over a slow line. `waitedMs`: how long it has waited.
   */
  more?(meta: M, waitedMs: number): number;
  /** The error a request ends with at its deadline (a channel without deadlines needs none). */
  timeout?(meta: M, deadlineMs: number): Error;
  /** A request ended at its deadline (after it was rejected) – e.g. the screen helper restarts and says which op hung. */
  expired?(id: RequestId, meta: M, deadlineMs: number): void;
  /** An answer whose request had already ended (deadline, stop, close) or never was: dropped – count or log it here. */
  lateAnswer?(id: RequestId): void;
  /** After any request ended, however (the link between PCs: "no call in flight" listeners; a phone run: "done" soon). */
  settled?(meta: M): void;
}

export interface CallOptions<M> {
  /** What the channel keeps with the request (its op, its method, when it went out …). */
  meta: M;
  /** This request's deadline instead of the block's; 0: none. */
  deadline?: number;
  /** The caller's stop: the request ends with `stopped`'s error (default: the signal's reason). */
  signal?: StopSignal;
  /** The error a stopped request ends with, and what the stop does on the wire when it was `sent` (the link sends a cancel frame). */
  stopped?(id: RequestId, meta: M, sent: boolean): Error;
  /** The request's own id (MCP chooses its ids itself); default: the next of the counter. */
  id?: RequestId;
}

export interface PendingCalls<M> {
  /** Starts a request: `send(id)` writes it (a throw ends it at once with that error) and the promise waits for its answer. */
  call<T>(send: (id: RequestId) => void, options: CallOptions<M>): Promise<T>;
  /** The answer to `id`; false when no request waited for it (told to lateAnswer). */
  answer(id: RequestId, value: unknown): boolean;
  /** The other side refused `id`; false when no request waited for it. */
  refuse(id: RequestId, error: Error): boolean;
  /** Ends every waiting request – the connection closed (`error` per request when it is a function); `which`: only these. */
  close(error: Error | ((meta: M) => Error), which?: (meta: M) => boolean): void;
  /** What a waiting request keeps (undefined: none waits with this id). */
  metaOf(id: RequestId): M | undefined;
  /** How many requests wait. */
  readonly size: number;
  /** The waiting requests, oldest first (diagnostics: what a restart drops). */
  waiting(): Array<{ id: RequestId; meta: M }>;
}

interface Entry<M> { meta: M; resolve(value: unknown): void; reject(error: Error): void; timer: unknown; off?: () => void }

/** One table of waiting requests for one channel. */
export function pendingCalls<M>(options: PendingOptions<M>): PendingCalls<M> {
  const entries = new Map<RequestId, Entry<M>>();
  let next = 0;

  const end = (id: RequestId, settle: (entry: Entry<M>) => void): boolean => {
    const entry = entries.get(id);
    if (!entry) return false;
    entries.delete(id);
    if (entry.timer !== undefined) options.timers?.clear(entry.timer);
    entry.off?.();
    settle(entry);
    options.settled?.(entry.meta);
    return true;
  };

  return {
    call<T>(send: (id: RequestId) => void, call: CallOptions<M>): Promise<T> {
      const id = call.id ?? ++next;
      const ms = call.deadline ?? options.deadline ?? 0;
      return new Promise<T>((resolve, reject) => {
        if (call.signal?.aborted) { reject(call.stopped?.(id, call.meta, false) ?? reasonOf(call.signal)); return; } // nothing sent
        if (entries.has(id)) { reject(new Error(`A request ${String(id)} already waits.`)); return; }
        if (ms > 0 && !options.timers) { reject(new Error('pendingCalls: a deadline needs timers.')); return; }
        const entry: Entry<M> = { meta: call.meta, resolve: resolve as (value: unknown) => void, reject, timer: undefined };
        entries.set(id, entry);
        const { timers } = options;
        if (ms > 0 && timers) {
          const wait = (span: number, waited: number): void => {
            entry.timer = timers.set(() => {
              const more = call.deadline === undefined ? options.more?.(entry.meta, waited) ?? 0 : 0;
              if (more > 0) { wait(more, waited + more); return; }
              const late = (meta: M) => options.timeout?.(meta, waited) ?? new Error(`No answer within ${Math.round(waited / 1000)} s.`);
              if (end(id, (ended) => ended.reject(late(ended.meta)))) options.expired?.(id, entry.meta, waited);
            }, span);
            (entry.timer as { unref?: () => void } | undefined)?.unref?.();
          };
          wait(ms, ms);
        }
        if (call.signal) {
          const signal = call.signal;
          const onAbort = () => { end(id, (ended) => ended.reject(call.stopped?.(id, ended.meta, true) ?? reasonOf(signal))); };
          signal.addEventListener('abort', onAbort, { once: true });
          entry.off = () => signal.removeEventListener('abort', onAbort);
        }
        try { send(id); } catch (error) { end(id, (ended) => ended.reject(error instanceof Error ? error : new Error(String(error)))); }
      });
    },
    answer(id, value) {
      const found = end(id, (entry) => entry.resolve(value));
      if (!found) options.lateAnswer?.(id);
      return found;
    },
    refuse(id, error) {
      const found = end(id, (entry) => entry.reject(error));
      if (!found) options.lateAnswer?.(id);
      return found;
    },
    close(error, which) {
      for (const [id, { meta }] of [...entries]) {
        if (!which || which(meta)) end(id, (entry) => entry.reject(typeof error === 'function' ? error(entry.meta) : error));
      }
    },
    metaOf: (id) => entries.get(id)?.meta,
    get size() { return entries.size; },
    waiting: () => [...entries].map(([id, entry]) => ({ id, meta: entry.meta })),
  };
}

function reasonOf(signal: StopSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('Stopped.');
}
