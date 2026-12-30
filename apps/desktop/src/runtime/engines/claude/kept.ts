// A Claude Code conversation kept open for a call's voice (KI-Runde 17.11.2026, decision 7.1) and its gate:
// one `claude -p` stream-json process that takes one user message per line and
// answers each with one result, for as long as the call runs (the gate's answer form is its --json-schema).
// The engine (engine.ts keepOpen at the call's start, or run with `keep`) starts it like a helper turn – our system prompt only, no tools, no MCP, no
// transcript on disk (--no-session-persistence) – and its session ref is the id it was started with; a later line with that
// ref is written into the same process, so the CLI and the cached prompt are already there. Lines on one process run one
// after the other; a stopped line is interrupted inside the process (control_request interrupt), and a process that does
// not answer the interrupt within STOP_MS is let go. `close` (Engine.unload at the call's end) ends its input, so the CLI
// ends by itself; a process idle for IDLE_MS is closed the same way.
// Owns: the kept processes, their lines and their end. Never: a hard kill while the CLI may still save a sign-in (it ends
// by itself; the supervisor's grace kills its tree only after), or a line written into a process another line still runs on.

import type { Lease, Supervisor } from '../../system/supervisor.ts';
import type { WorkforceErrorData } from '../../../shared/errors.ts';
import type { EngineEvent } from '../types.ts';
import { idleShutdown, letGo, readJsonLines, isRecord } from '../shared.ts';
import type { IdleStop } from '../../../shared/flow/lazy.ts';
import { ClaudeStreamParser } from './stream.ts';

/** A stopped line's process gets this long to answer the interrupt before it is let go. */
export const STOP_MS = 3000;
/**
 * A Stop inside a Claude Code process (kept here and turns.ts): the CLI is asked to interrupt; `letGo` runs if it has not answered within STOP_MS.
 * `queued`: the uuids of lines it may not have read yet. They are withdrawn first, because the CLI starts a new turn of its own
 * for a line still queued at the interrupt (real run 22.12.2026, 2.1.355: a stopped turn worked on for 11 s).
 */
export function interrupt(lease: Lease, letGo: () => void, queued: Iterable<string> = []): ReturnType<typeof setTimeout> {
  const ask = (id: string, request: Record<string, unknown>) => lease.child.stdin?.write(`${JSON.stringify({ type: 'control_request', request_id: id, request })}\n`);
  try {
    for (const uuid of queued) ask(`cancel_${uuid}`, { subtype: 'cancel_async_message', message_uuid: uuid });
    ask('interrupt', { subtype: 'interrupt' });
  } catch { /* gone */ }
  const timer = setTimeout(letGo, STOP_MS);
  timer.unref?.();
  return timer;
}
/** A kept process nobody spoke to for this long is closed (the call's end normally closes it first). */
export const IDLE_MS = 10 * 60_000;
/**
 * At most this many kept processes live at once (each
 * Claude Code process holds its own memory, and turns already wait for memory headroom on a loaded PC). Starting one more closes
 * the one whose last line is oldest and that runs none – its owner's next line hears KEPT_GONE and starts anew.
 */
export const MAX_KEPT = 4;
/** Memory relief closes kept processes quiet at least this long (closeIdle). */
export const RELIEF_QUIET_MS = 60_000;

/** A line for a kept process that is gone: the caller says it again on a new one, with the call so far in front. */
export const KEPT_GONE: WorkforceErrorData = { code: 'conflict', message: 'The kept Claude Code process of this call has ended.' };

/** How one line on a kept process ended: its parser (text, usage, errors), and whether it was stopped or the process broke. */
export interface KeptLine { parser: ClaudeStreamParser; interrupted: boolean; broken: boolean }

interface Proc {
  ref: string;
  accountId: string;
  lease: Lease;
  line?: { parser: ClaudeStreamParser; done: () => void };
  queue: Promise<unknown>;
  dead: boolean;
  /** Held while a line runs; IDLE_MS after the last one the process is closed (shared/flow/lazy.ts idleStop). */
  idle: IdleStop;
  /** Runs once when the first line ended or the process did (the prompt file is read by then). */
  read?: () => void;
  /** When its last line began (or it started): the oldest idle one goes first past MAX_KEPT. */
  usedAt: number;
}

export class ClaudeKept {
  private readonly procs = new Map<string, Proc>();
  private readonly deps: { supervisor: Supervisor; graceMs: number; now: () => number };

  constructor(deps: { supervisor: Supervisor; graceMs: number; now: () => number }) {
    this.deps = deps;
  }

  /** Whether a process for this ref still runs (a line with it is written there). */
  has(ref: string | undefined): boolean {
    const proc = ref ? this.procs.get(ref) : undefined;
    return Boolean(proc && !proc.dead);
  }

  /** Starts the process of a new conversation; `ref` is the session id it was started with, `read` runs once its prompt is read. */
  start(ref: string, accountId: string, spawn: { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv }, read?: () => void): void {
    this.makeRoom();
    const lease = this.deps.supervisor.spawn({ ...spawn, owner: `claude:kept:${ref}`, kind: 'heavy', turn: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const proc: Proc = {
      ref, accountId, lease, queue: Promise.resolve(), dead: false, read, usedAt: this.deps.now(),
      idle: idleShutdown(IDLE_MS, () => { if (this.procs.get(ref) === proc) this.close(ref); }),
    };
    this.procs.set(ref, proc);
    const gone = () => {
      proc.dead = true;
      if (this.procs.get(ref) === proc) this.procs.delete(ref);
      proc.idle.clear();
      proc.line?.done();
      this.read(proc);
    };
    lease.child.stdin?.on('error', () => {});
    if (!lease.child.stdout) { gone(); return; }
    readJsonLines(lease.child.stdout, (message) => {
      lease.touch();
      const line = proc.line;
      if (!line) return;
      line.parser.push(message);
      if (isRecord(message) && message.type === 'result') line.done();
    }, gone);
    void lease.exited.then(gone);
  }

  /** One line on the kept process: written as one user message, answered by the next result. */
  say(ref: string, content: Array<Record<string, unknown>>, emit: (event: EngineEvent) => void, signal: AbortSignal, beforeDispatch?: () => void, tellAnswer?: boolean): Promise<KeptLine> {
    const proc = this.procs.get(ref);
    const parser = new ClaudeStreamParser(emit, this.deps.now, tellAnswer);
    if (!proc || proc.dead) return Promise.resolve({ parser, interrupted: false, broken: true });
    const run = proc.queue.then(() => this.line(proc, parser, content, signal, beforeDispatch));
    proc.queue = run.catch(() => undefined);
    return run;
  }

  /** The call ended: its input ends, the CLI ends by itself (its tree is killed only after the grace). */
  close(ref: string): void {
    const proc = this.procs.get(ref);
    if (!proc) return;
    this.procs.delete(ref);
    this.end(proc);
  }

  /** Below MAX_KEPT before a new process starts: the idle process whose last line is oldest is closed (one running a line stays). */
  private makeRoom(): void {
    const live = [...this.procs.values()].filter((proc) => !proc.dead);
    if (live.length < MAX_KEPT) return;
    const idle = live.filter((proc) => !proc.line).sort((a, b) => a.usedAt - b.usedAt);
    for (const proc of idle.slice(0, live.length - MAX_KEPT + 1)) this.close(proc.ref);
  }

  /**
   * 08.12.2026 (memory relief, agents/memory-relief.ts): while turns wait for memory, every kept process that runs no line
   * and spoke last at least `quietMs` ago is closed (a live call's next line, a second later, keeps its own); its owner's
   * next line hears KEPT_GONE and starts anew. Returns how many were closed.
   */
  closeIdle(quietMs = RELIEF_QUIET_MS): number {
    const now = this.deps.now();
    const idle = [...this.procs.values()].filter((proc) => !proc.dead && !proc.line && now - proc.usedAt >= quietMs);
    for (const proc of idle) this.close(proc.ref);
    return idle.length;
  }

  /** Every kept process of an account (its histories are purged) or of the app (shutdown). */
  closeAll(accountId?: string): void {
    for (const proc of [...this.procs.values()]) if (!accountId || proc.accountId === accountId) this.close(proc.ref);
  }

  private async line(proc: Proc, parser: ClaudeStreamParser, content: Array<Record<string, unknown>>, signal: AbortSignal, beforeDispatch?: () => void): Promise<KeptLine> {
    if (proc.dead) return { parser, interrupted: false, broken: true };
    if (signal.aborted) return { parser, interrupted: true, broken: false };
    beforeDispatch?.();
    proc.usedAt = this.deps.now();
    const held = proc.idle.hold();
    let interrupted = false;
    let stopTimer: ReturnType<typeof setTimeout> | undefined;
    const finished = new Promise<void>((resolve) => { proc.line = { parser, done: resolve }; });
    const onAbort = () => {
      interrupted = true;
      stopTimer = interrupt(proc.lease, () => { this.close(proc.ref); proc.line?.done(); });
    };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      proc.lease.child.stdin?.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`);
      await finished;
    } finally {
      signal.removeEventListener('abort', onAbort);
      if (stopTimer) clearTimeout(stopTimer);
      proc.line = undefined;
      this.read(proc);
      if (proc.dead) proc.idle.clear(); else held(); // the wait for the next line starts (a closed process waits for nothing)
    }
    return { parser, interrupted, broken: !parser.state.done };
  }

  private read(proc: Proc): void {
    const read = proc.read;
    proc.read = undefined;
    try { read?.(); } catch { /* the caller's own */ }
  }

  private end(proc: Proc): void {
    proc.dead = true;
    proc.idle.clear();
    void letGo(proc.lease, this.deps.graceMs);
    proc.line?.done();
  }
}
