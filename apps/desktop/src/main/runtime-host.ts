// Supervises the runtime utility process (app/runtime.mjs): fork, launch-token handshake,
// host-bridge requests, MessagePort hand-out, restart after a crash on the one waiting rule (againIn(crashes, PACE.link):
// 1 s doubling to 30 s, from 1 s again after a stable minute; Einfach-Runde 2, point 27), graceful shutdown, and the
// restart the runtime asks for itself (MM7 'runtime.restart': answered first, then stop + start
// without backoff, reported as 'restarting') plus a longer boot wait while a staged restore is
// applied ('runtime.booting').
// Owns: the child's lifecycle and the main side of src/shared/api/host-bridge.ts (the two
// runtime.* ops are answered here; every other op goes to `handle`).
// Never: imports electron at runtime (fork/channel factories are injected so tests use fakes),
// never interprets RPC traffic (ports go straight to the runtime), never logs secrets.

import type { Readable, Writable } from 'node:stream';
import type { RuntimeStatus } from '../shared/api/desktop.ts';
import type { AppInfo, ConnectMessage, HostRequest, MainToRuntime } from '../shared/api/host-bridge.ts';
import { HOST_BRIDGE_PROTOCOL, parseRuntimeMessage } from '../shared/api/host-bridge.ts';
import { toErrorData } from '../shared/errors.ts';
import { PACE, againIn } from '../shared/flow/again.ts';
import { exitWords } from './runtime-exit.ts';
import { timersOf, type TimerHooks, type Timers } from './timers.ts';

/** The subset of Electron's UtilityProcess the supervisor uses. */
export interface RuntimeChild {
  readonly stdout: Readable | null;
  readonly stderr: Readable | null;
  postMessage(message: unknown, transfer?: unknown[]): void;
  on(event: 'message', listener: (message: unknown) => void): unknown;
  on(event: 'exit', listener: (code: number) => void): unknown;
  kill(): boolean;
}

export interface ForkOptionsLike {
  serviceName: string;
  execArgv: string[];
  stdio: 'pipe';
  env: Record<string, string | undefined>;
}

export interface RuntimeHostDeps<P> extends TimerHooks {
  fork(modulePath: string, args: string[], options: ForkOptionsLike): RuntimeChild;
  createChannel(): { port1: P; port2: P };
  modulePath: string;
  env: Record<string, string | undefined>;
  token: string;
  /** FX1: a test profile's person token (runtime-link.ts personTokenOf), sent in `init` like the token, never in env. */
  personToken?: string;
  app: AppInfo;
  /** Executes a host op for the runtime (host-services.ts). */
  handle(request: HostRequest): Promise<unknown>;
  onStatus(status: RuntimeStatus): void;
  log?: Writable | null;
  logLine?(message: string): void;
  /** This PC's memory in words, for the line about an exit nobody asked for (runtime-exit.ts MemoryTrail). */
  memoryWords?(): string;
  now?(): number;
  quitting?(): boolean; // desktop mark: even while drafts are saving, never start another child
  bootTimeoutMs?: number; // default 90 s, then 2x and 3x after a start in a row that missed it (18.11.2026: BOOT_TIMEOUT_MS)
  restoreBootMs?: number; // default 20 min: boot wait after the runtime announced a restore
  stopTimeoutMs?: number; // default 8 s
}

/** A runtime up this long counts as stable: its next crash waits the first step again (againIn(1, PACE.link), 1 s). */
export const STABLE_MS = 60_000;

/**
 * How long main waits for `ready` at the first start. 18.11.2026 (live, a maintainer's PC, after Windows' 02:00 update restarts): 30 s was too
 * short for a cold PC, three starts in a row were killed as slow, and the third crash made the next start the repair screen
 * ("crash_loop") – the whole company stood still for 1.5 h. A start that missed the wait gets two and then three times as long.
 */
export const BOOT_TIMEOUT_MS = 90_000;

/** How long main waits for `ready` once the runtime said it applies a staged restore. */
export const RESTORE_BOOT_MS = 20 * 60_000;

export class RuntimeHost<P> {
  private readonly deps: RuntimeHostDeps<P>;
  private readonly timers: Timers;
  /** Crashes in a row (the try of againIn); 0 after a stable run or a deliberate start. */
  private crashes = 0;
  private child: RuntimeChild | null = null;
  private up = false;
  /** What follows the child's exit: run → a crash, start again after the backoff; restart → start at once; stop → nothing. */
  private target: 'run' | 'restart' | 'stop' = 'run';
  private startedAt = 0;
  private pending: unknown = null; // the one timer: the `ready` deadline while a child boots, the crash backoff while none runs
  private queued: Array<{ message: MainToRuntime; transfer?: P[] }> = [];
  private readonly sticky = new Map<string, MainToRuntime>(); // last value per main-produced event, and the power source
  private draining?: PromiseWithResolvers<void>;
  private restarting: Promise<void> | null = null;
  private bootMisses = 0; // starts in a row that were killed for missing the ready wait

  constructor(deps: RuntimeHostDeps<P>) {
    this.deps = deps;
    this.timers = timersOf(deps);
  }

  get isUp(): boolean { return this.up; }

  /**
   * Starts the runtime. After a completed stop() (child gone) this starts it again – needed when
   * an update restart is cancelled after the runtime was already drained. While a stop is still
   * waiting for the child to exit, it is a no-op.
   */
  start(): void {
    if (this.child) return;
    if (this.target !== 'run') this.crashes = 0;
    this.target = 'run';
    this.spawn();
  }

  /**
   * Creates a channel, gives port2 to the runtime and returns port1 for the caller
   * (a renderer or main's RpcClient). Null when the runtime is not running right now.
   */
  connect(client: ConnectMessage['client']): P | null {
    if (!this.child || this.target !== 'run') return null;
    const { port1, port2 } = this.deps.createChannel();
    this.post({ type: 'connect', client }, [port2]);
    return port1;
  }

  /** Best-effort push (power, event). `event` messages and the power source ('ac'/'battery') are replayed to a restarted runtime. */
  send(message: MainToRuntime): void {
    if (message.type === 'event') this.sticky.set(message.event, message);
    if (message.type === 'power' && (message.event === 'ac' || message.event === 'battery')) this.sticky.set('power-source', message);
    if (this.child && this.target === 'run') this.post(message);
  }

  /** Asks the runtime to drain and exit; kills it after the stop timeout. Ends a restart under way. */
  stop(reason: 'quit' | 'update' = 'quit', budgetMs?: number): Promise<void> {
    if (this.target === 'stop') return this.draining?.promise ?? Promise.resolve();
    this.target = 'stop';
    return this.drain(reason, budgetMs);
  }

  /**
   * Drains the runtime and starts it again right away (no backoff). Status: 'restarting'
   * (inMs 0) when the old process is gone, then 'starting' and 'up' as at launch. A stop()
   * meanwhile (quit, update) wins: nothing is started again. One restart at a time.
   */
  restart(): Promise<void> {
    if (this.restarting) return this.restarting;
    if (this.target === 'stop' || this.deps.quitting?.()) return this.draining?.promise ?? Promise.resolve();
    this.target = 'restart';
    const run = this.drain('quit').then(() => { if (this.target === 'restart') this.start(); }); // no child: start now, not after the backoff
    this.restarting = run.finally(() => { this.restarting = null; });
    return this.restarting;
  }

  private async drain(reason: 'quit' | 'update', budgetMs = this.deps.stopTimeoutMs ?? 8000): Promise<void> {
    if (this.draining) return this.draining.promise;
    this.disarm();
    const child = this.child;
    if (!child) { if (this.target === 'stop') this.deps.onStatus({ state: 'stopped' }); return; }
    const exited = this.draining = Promise.withResolvers<void>();
    try { child.postMessage({ type: 'shutdown', reason }); } catch { /* channel already gone */ }
    const timer = this.timers.set(() => { try { child.kill(); } catch { /* gone */ } }, budgetMs);
    await exited.promise;
    this.timers.clear(timer);
  }

  private spawn(): void {
    const { deps } = this;
    if (deps.quitting?.()) { deps.onStatus({ state: 'stopped' }); return; }
    this.up = false;
    this.startedAt = this.now();
    deps.onStatus({ state: 'starting' });
    let child: RuntimeChild;
    try {
      child = deps.fork(deps.modulePath, [], {
        serviceName: 'workforce-runtime',
        execArgv: ['--max-old-space-size=512'],
        stdio: 'pipe',
        env: deps.env,
      });
    } catch (error) {
      deps.logLine?.(`runtime fork failed: ${(error as Error).message}`);
      this.scheduleRestart();
      return;
    }
    this.child = child;
    if (deps.log) {
      child.stdout?.pipe(deps.log, { end: false });
      child.stderr?.pipe(deps.log, { end: false });
    }
    child.on('message', message => this.receive(child, message));
    child.on('exit', code => this.exited(child, code));
    // The token travels in a message, never in env (env is inherited by the runtime's children).
    child.postMessage({ type: 'init', token: deps.token, ...(deps.personToken ? { personToken: deps.personToken } : {}), protocol: HOST_BRIDGE_PROTOCOL, app: deps.app });
    this.awaitReady(child, (deps.bootTimeoutMs ?? BOOT_TIMEOUT_MS) * (1 + Math.min(this.bootMisses, 2)), 'runtime did not become ready in time; restarting');
  }

  /** The one wait for `ready`, bound to this child: a timer of an old child never kills its successor. Only a plain slow boot lengthens the next wait. */
  private awaitReady(child: RuntimeChild, ms: number, why: string, slowBoot = true): void {
    this.arm(ms, () => {
      if (this.child !== child || this.up) return;
      if (slowBoot) this.bootMisses++;
      this.deps.logLine?.(why);
      child.kill();
    });
  }

  private receive(child: RuntimeChild, raw: unknown): void {
    if (child !== this.child) return;
    const message = parseRuntimeMessage(raw);
    if (!message) return;
    if (message.type === 'ready') {
      if (this.target !== 'run') return;
      if (message.token !== this.deps.token || message.protocol !== HOST_BRIDGE_PROTOCOL) {
        this.deps.logLine?.('runtime handshake failed (token or protocol mismatch)');
        child.kill();
        return;
      }
      this.disarm();
      this.bootMisses = 0;
      this.up = true;
      const queued = this.queued;
      this.queued = [];
      for (const message of this.sticky.values()) child.postMessage(message);
      for (const entry of queued) child.postMessage(entry.message, entry.transfer as unknown[] | undefined);
      this.deps.onStatus({ state: 'up', ...(message.waits !== undefined ? { waits: message.waits } : {}) });
      return;
    }
    void this.answer(child, message);
  }

  private async answer(child: RuntimeChild, request: HostRequest): Promise<void> {
    if (request.op === 'runtime.restart' || request.op === 'runtime.booting') { this.lifecycleOp(child, request); return; }
    let reply: unknown;
    try {
      const result = await this.deps.handle(request);
      reply = { id: request.id, type: 'host-result', ok: true, result };
    } catch (error) {
      reply = { id: request.id, type: 'host-result', ok: false, error: toErrorData(error) };
    }
    if (child === this.child) {
      try { child.postMessage(reply); } catch { /* runtime exited meanwhile */ }
    }
  }

  /** The runtime.* ops: answered before acting, so the reply reaches the runtime ahead of the shutdown. */
  private lifecycleOp(child: RuntimeChild, request: HostRequest): void {
    try { child.postMessage({ id: request.id, type: 'host-result', ok: true, result: { ok: true } }); } catch { /* runtime exited meanwhile */ }
    if (request.op === 'runtime.restart') {
      this.deps.logLine?.('runtime asked for a restart');
      void this.restart().catch(error => this.deps.logLine?.(`runtime restart failed: ${(error as Error).message}`));
      return;
    }
    // runtime.booting: only while this child boots; the wait is re-armed once with the restore timeout.
    if (child !== this.child || this.up || this.pending === null) return;
    this.awaitReady(child, this.deps.restoreBootMs ?? RESTORE_BOOT_MS, 'runtime did not finish applying the restore in time; restarting', false);
  }

  private exited(child: RuntimeChild, code: number): void {
    if (child !== this.child) return;
    this.child = null;
    this.up = false;
    this.queued = [];
    this.disarm();
    this.draining?.resolve();
    this.draining = undefined;
    if (this.target !== 'run') { this.deps.onStatus(this.target === 'restart' ? { state: 'restarting', inMs: 0 } : { state: 'stopped' }); return; }
    let memory = '';
    try { memory = this.deps.memoryWords?.() ?? ''; } catch { /* the line goes out without it */ }
    this.deps.logLine?.(`runtime exited with code ${exitWords(code)}${memory && `; ${memory}`}`);
    this.scheduleRestart();
  }

  /** A crash: the one waiting rule, 1 s doubling to 30 s (PACE.link); a run that was stable starts the steps again. */
  private scheduleRestart(): void {
    if (this.now() - this.startedAt >= STABLE_MS) this.crashes = 0;
    const delay = againIn(++this.crashes, PACE.link);
    this.deps.onStatus({ state: 'restarting', inMs: delay });
    this.arm(delay, () => { if (this.target === 'run' && !this.child) this.spawn(); });
  }

  private post(message: MainToRuntime, transfer?: P[]): void {
    if (!this.up) { this.queued.push({ message, transfer }); return; }
    this.child?.postMessage(message, transfer as unknown[] | undefined);
  }

  /** Arming ends the wait before: a new child never leaves an old backoff behind. */
  private arm(ms: number, fn: () => void): void {
    this.disarm();
    this.pending = this.timers.set(fn, ms);
  }

  private disarm(): void {
    if (this.pending !== null) this.timers.clear(this.pending);
    this.pending = null;
  }

  private now(): number { return this.deps.now?.() ?? Date.now(); }
}
