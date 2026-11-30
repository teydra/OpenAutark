// The one "start on demand, stop after a while without use" block (Einfach-Runde 2, point 28, 30.11.2026). It was built
// eight or nine times – the Codex and ACP servers' IdleTimer, the screen helper's lease, the agents' browsers, realtime
// calls, sounds, local speech, connectors, phone use – each with its own "is it still busy?" rule. Here that rule is once:
// a thing is in use while someone holds it (hold() until its end) or while `busy` says so when the wait runs out (requests
// in flight); otherwise it stops once nobody used it (get, touch, the end of a hold) for `idleMs`.
// idleStop is the wait alone (a server that starts in its own way uses it); lazy adds the start: concurrent get()s share one
// start, a failed start leaves nothing behind, and a thing that ended by itself (ended()) is started afresh by the next get().
// Owns: the start in flight, the idle wait and the holds. Never: starts a timer of its own (injected: shared code runs in
// every layer), retries a failed start, or polls – one timer per thing, re-armed only by use or a busy check at its end.

export interface IdleTimers { set(run: () => void, ms: number): unknown; clear(handle: unknown): void }

export interface IdleStop {
  /** In use until the returned end (it ends once); the wait starts again at the last end. */
  hold(): () => void;
  /** Use: the wait starts anew (not while held). */
  touch(): void;
  /** No stop until the next touch (the thing ended, or is being stopped). */
  clear(): void;
  /** Held now. */
  readonly busy: boolean;
}

/** The idle wait alone: `stop` runs once nothing held or touched it for `ms` and `busy` (asked then) says no. */
export function idleStop(options: { ms: number; stop(): void; busy?(): boolean; timers: IdleTimers }): IdleStop {
  let held = 0;
  let timer: unknown;
  const clear = () => {
    if (timer !== undefined) options.timers.clear(timer);
    timer = undefined;
  };
  const arm = () => {
    clear();
    if (held > 0) return;
    timer = options.timers.set(() => {
      timer = undefined;
      if (held > 0) return;
      if (options.busy?.()) { arm(); return; } // still at work though nobody touched it: wait once more
      options.stop();
    }, options.ms);
    (timer as { unref?: () => void } | undefined)?.unref?.();
  };
  return {
    hold() {
      held++;
      clear();
      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        held--;
        if (held === 0) arm();
      };
    },
    touch: arm,
    clear,
    get busy() { return held > 0; },
  };
}

export interface LazyOptions<T> {
  /** Starts the thing; concurrent get()s share this one start. */
  start(): Promise<T>;
  /** Ends it – after idleMs without use, or stop(). */
  stop(value: T): void | Promise<void>;
  idleMs: number;
  /** Still at work though nobody touched it (requests in flight): asked when the wait runs out. */
  busy?(value: T): boolean;
  timers: IdleTimers;
}

export interface Lazy<T> {
  /** The running thing, or a start; counts as use. */
  get(): Promise<T>;
  /** The running thing, if any – never starts one. */
  current(): T | undefined;
  /** Use: the idle wait starts anew. */
  touch(): void;
  /** In use until the returned end. */
  hold(): () => void;
  /** It ended by itself (a process exited): forgotten, the next get() starts anew. */
  ended(value: T): void;
  /** Ends it now (a start in flight is waited for and ended too). */
  stop(): Promise<void>;
}

export function lazy<T>(options: LazyOptions<T>): Lazy<T> {
  let value: T | undefined;
  let starting: Promise<T> | undefined;
  const idle = idleStop({
    ms: options.idleMs, timers: options.timers,
    busy: () => value !== undefined && options.busy?.(value) === true,
    stop: () => { void self.stop(); },
  });
  const self: Lazy<T> = {
    async get() {
      if (value !== undefined) { idle.touch(); return value; }
      starting ??= options.start().then((started) => { value = started; return started; }).finally(() => { starting = undefined; });
      const started = await starting;
      idle.touch();
      return started;
    },
    current: () => value,
    touch: () => { if (value !== undefined) idle.touch(); },
    hold: () => idle.hold(),
    ended(ended) {
      if (value !== ended) return;
      value = undefined;
      idle.clear();
    },
    async stop() {
      idle.clear();
      if (starting) await starting.catch(() => undefined);
      const running = value;
      value = undefined;
      if (running !== undefined) await options.stop(running);
    },
  };
  return self;
}
