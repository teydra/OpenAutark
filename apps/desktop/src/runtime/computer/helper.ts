// Client for the persistent Windows helper process (one `powershell.exe -NoProfile
// -NonInteractive` speaking JSON lines). Started on the first call and stopped after 5 minutes without one – the one
// start-on-demand block (shared/flow/lazy.ts; a request still in flight keeps it) – leased from the supervisor (hidden
// window) or the desktop broker. The same client runs the Linux AT-SPI helper (computer/drivers.ts: another command, args
// and start-failure text).
// Owns: start/ready handshake, the wire (the waiting requests, ids and deadlines are the one request/answer block,
// shared/flow/pending.ts; each deadline from protocol.ts DEADLINE_MS – callers name only the input they plan), restart
// after a hang or crash, a short cool-down after repeated start failures, and the helper's "the person moved the mouse
// mid-path" as a 'conflict' with details.humanActive (B-055, HUMAN_ACTIVE), and a window over a 'path' target as one with details.covered; an input into
// Autark's own window comes back as a refusal with details.appWindow, what it would have hit (own-window.ts).
// Einfach-Runde 2 (30.11.2026, point 9): a restart after a hang logs the op that hung, its deadline and every request still
// waiting with its age – 41 restarts in company-2 said only {reason: 'timeout'}.
// Sicher-Runde 19.11.2026: withGuardConfig keeps the helper's guard (Autark's windows, the allowed apps) current.
// Never: retries a request by itself (an input action must never run twice) or polls.

import type { Logger } from '../contracts.ts';
import type { Lease, Supervisor } from '../system/supervisor.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { WINDOWS_DESKTOP_REFUSAL } from '../security/policy.ts';
import { pendingCalls, type PendingCalls } from '../../shared/flow/pending.ts';
import { lazy, type Lazy } from '../../shared/flow/lazy.ts';
import { realTimers } from '../flow/timers.ts';
import { APP_WINDOW, deadlineOf, encodeRequest, errorCodeOf, HELPER_PROTOCOL, HUMAN_ACTIVE, LineDecoder, NO_PERMISSION, TARGET_COVERED, type HelperMessage, type HelperOp, type HelperReady } from './protocol.ts';

/** A request's options: its caller's stop, and the length of the input it plans (a path, typed text), which its deadline adds. */
export interface CallOptions { inputMs?: number; signal?: AbortSignal }

/** What ComputerService needs from a helper (tests inject a fake). */
export interface HelperClient {
  call<T = unknown>(op: HelperOp, args?: Record<string, unknown>, options?: CallOptions): Promise<T>;
  running(): boolean;
  dispose(): Promise<void>;
}

export interface WindowsHelperDeps {
  supervisor: Pick<Supervisor, 'spawn'>;
  scriptPath: string;
  log: Logger;
  command?: string; // default powershell.exe (Windows PowerShell 5.1 – present on every Windows 10/11)
  /** The command's arguments (default: PowerShell running scriptPath); computer/drivers.ts sets them for other platforms. */
  args?: string[];
  /** What a start failure says (default: the Windows PowerShell texts). */
  startFailure?: { exit: string; timeout: string; repeated: string };
  /** Checked immediately before sending on a previously selected route (which can become stale while starting). */
  allowRequest?: () => boolean;
  idleMs?: number; // default 5 min
  startTimeoutMs?: number; // default 45 s (Add-Type compiles the C# part once per process)
  now?: () => number;
  /** Each request's deadline (default protocol.ts deadlineOf; tests shorten it). */
  deadlineOf?: (op: HelperOp, inputMs?: number) => number;
}

/** What the helper keeps with a waiting request: its op, when it went out, and the process it went to. */
interface Sent { op: HelperOp; at: number; lease: Lease }

const FAILURE_WINDOW_MS = 60_000;

export class WindowsHelper implements HelperClient {
  private readonly deps: WindowsHelperDeps;
  /** The helper process: started by the first call, stopped after idleMs without one (none while a request waits). */
  private readonly process: Lazy<Lease>;
  /** The waiting requests (shared/flow/pending.ts); a late reply of a stopped or timed-out one finds nothing and is dropped. */
  private readonly calls: PendingCalls<Sent>;
  private failures: number[] = [];
  private stderrTail = '';
  ready: HelperReady | undefined;

  constructor(deps: WindowsHelperDeps) {
    this.deps = deps;
    this.calls = pendingCalls<Sent>({
      timers: realTimers,
      timeout: ({ op }) => new WorkforceError('timeout', `The computer did not answer "${op}" in time. The helper was restarted; re-observe before trying again.`),
      // A hung UIA call blocks every later request: restart instead of queueing behind it – and say which one hung.
      expired: (_id, { op, lease }, deadlineMs) => void this.restart(lease, { reason: 'timeout', op, deadlineMs, waiting: this.waiting() }),
    });
    this.process = lazy<Lease>({
      start: () => this.start(),
      stop: (lease) => { this.deps.log.debug('computer helper stopping'); return lease.release(); },
      idleMs: deps.idleMs ?? 5 * 60_000,
      busy: () => this.calls.size > 0,
      timers: realTimers,
    });
  }

  running(): boolean {
    return Boolean(this.process.current() && this.ready);
  }

  async call<T = unknown>(op: HelperOp, args: Record<string, unknown> = {}, options: CallOptions = {}): Promise<T> {
    options.signal?.throwIfAborted();
    const lease = await this.process.get();
    // The process may have died between the start and this call: fail now instead of writing
    // into a closed pipe and waiting for the timeout.
    if (this.process.current() !== lease || lease.child.exitCode !== null) {
      throw new WorkforceError('unavailable', 'The computer-use helper stopped. Re-observe before trying again.');
    }
    if (this.deps.allowRequest?.() === false) throw new WorkforceError('forbidden', WINDOWS_DESKTOP_REFUSAL);
    return this.calls.call<T>((id) => {
      try { lease.child.stdin!.write(encodeRequest({ id: id as number, op, args })); } catch (error) {
        throw new WorkforceError('unavailable', 'The computer-use helper is not reachable.', { cause: error });
      }
    }, {
      meta: { op, at: this.now(), lease }, deadline: (this.deps.deadlineOf ?? deadlineOf)(op, options.inputMs),
      signal: options.signal, stopped: () => new WorkforceError('cancelled', 'Stopped.'),
    });
  }

  async dispose(): Promise<void> {
    this.ready = undefined;
    this.rejectAll(new WorkforceError('cancelled', 'The computer-use helper was stopped.'));
    await this.process.stop();
  }

  // ------------------------------------------------------------------ process

  /** Spawns the helper and waits for its ready line (process.get() shares one start among concurrent calls). */
  private async start(): Promise<Lease> {
    const now = this.now();
    this.failures = this.failures.filter((at) => now - at < FAILURE_WINDOW_MS);
    if (this.failures.length >= 3) {
      throw new WorkforceError('unavailable', this.deps.startFailure?.repeated ?? 'The Windows computer-use helper failed to start several times. Try again in a minute.', { retryAfterMs: FAILURE_WINDOW_MS });
    }
    const lease = this.deps.supervisor.spawn({
      command: this.deps.command ?? 'powershell.exe',
      args: this.deps.args ?? ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.deps.scriptPath],
      owner: 'computer:windows-helper',
      kind: 'light',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.ready = undefined;
    this.stderrTail = '';
    const decoder = new LineDecoder();
    let onReady: ((ready: HelperReady) => void) | undefined;
    const readyPromise = new Promise<HelperReady>((resolve) => { onReady = resolve; });
    lease.child.stdout?.on('data', (chunk: Buffer) => {
      for (const message of decoder.push(chunk)) this.receive(message, onReady);
    });
    lease.child.stderr?.on('data', (chunk: Buffer) => {
      this.stderrTail = `${this.stderrTail}${chunk.toString('utf8')}`.slice(-2000);
    });
    lease.child.stdin?.on('error', () => undefined); // EPIPE after exit is handled by the exit path
    let exitedEarly: ((code: number | null) => void) | undefined;
    const exitPromise = new Promise<number | null>((resolve) => { exitedEarly = resolve; });
    void lease.exited.then((code) => {
      exitedEarly?.(code);
      if (this.process.current() === lease) {
        this.process.ended(lease);
        this.ready = undefined;
        this.rejectAll(new WorkforceError('unavailable', 'The computer-use helper stopped. Re-observe before trying again.'));
      }
    });

    let startTimer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      startTimer = setTimeout(() => resolve('timeout'), this.deps.startTimeoutMs ?? 45_000);
      (startTimer as { unref?: () => void }).unref?.();
    });
    const outcome = await Promise.race([readyPromise, exitPromise.then(() => 'exit' as const), timeout]);
    clearTimeout(startTimer);
    if (outcome === 'timeout' || outcome === 'exit') {
      this.failures.push(this.now());
      this.deps.log.warn('computer helper did not start', { outcome, stderr: this.stderrTail.slice(-500) });
      await lease.release();
      throw new WorkforceError('unavailable', outcome === 'exit'
        ? this.deps.startFailure?.exit ?? 'The Windows computer-use helper could not start (PowerShell is blocked or failed).'
        : this.deps.startFailure?.timeout ?? 'The Windows computer-use helper did not start in time.');
    }
    this.ready = outcome;
    if (outcome.protocol !== HELPER_PROTOCOL) this.deps.log.warn('computer helper protocol mismatch', { expected: HELPER_PROTOCOL, got: outcome.protocol });
    if (!outcome.dpiAware) this.deps.log.warn('computer helper is not DPI aware; coordinates may be scaled');
    return lease;
  }

  private receive(message: HelperMessage, onReady: ((ready: HelperReady) => void) | undefined): void {
    if (message.kind === 'ready') { onReady?.(message.ready); return; }
    if (message.kind === 'noise') { this.deps.log.debug('computer helper output', { line: message.line.slice(0, 200) }); return; }
    const response = message.response;
    this.process.touch();
    if (response.ok) { this.calls.answer(response.id, response.result); return; }
    const { code, message: text, wheel, app } = response.error;
    this.calls.refuse(response.id, code === 'protected_desktop' ? new WorkforceError('forbidden', WINDOWS_DESKTOP_REFUSAL)
      : new WorkforceError(errorCodeOf(code), text, code === HUMAN_ACTIVE ? { details: { humanActive: true, ...(wheel ? { wheel } : {}) } } : code === TARGET_COVERED ? { details: { covered: true } } : code === APP_WINDOW && app ? { details: { appWindow: app } } : code === NO_PERMISSION ? { details: { missingRight: true } } : {}));
    if (code === NO_PERMISSION && this.calls.size === 0) void this.process.stop(); // macOS answers a running process from memory: the next one sees the switch
  }

  private now(): number { return this.deps.now?.() ?? Date.now(); }

  /** The requests still waiting, oldest first, with their age – what a restart drops along with the hung one. */
  private waiting(): Array<{ op: HelperOp; ageMs: number }> {
    const now = this.now();
    return this.calls.waiting().map(({ meta }) => ({ op: meta.op, ageMs: now - meta.at }));
  }

  private async restart(lease: Lease, why: { reason: 'timeout'; op: HelperOp; deadlineMs: number; waiting: Array<{ op: HelperOp; ageMs: number }> }): Promise<void> {
    if (this.process.current() !== lease) return;
    this.deps.log.warn('restarting computer helper', why);
    this.process.ended(lease);
    this.ready = undefined;
    this.rejectAll(new WorkforceError('unavailable', 'The computer-use helper was restarted. Re-observe before trying again.'));
    await lease.release();
  }

  private rejectAll(error: WorkforceError): void {
    this.calls.close(error);
  }
}

/**
 * What the helper's Guard holds (security/policy.ts guardConfig): Autark's process ids and the apps input may reach (null: all).
 * Only where My ID is (helper-route.ts), for the Windows helper: `front` – a press also counts for the window in front;
 * `again` – the checks run once more right before each press and each batch of keys. Left out, both are off.
 */
export interface HelperGuard { appPids: number[]; apps: string[] | null; front?: true; again?: true }

const OPEN_GUARD = JSON.stringify({ appPids: [], apps: null });
/** Input reaches no app: what the helper holds when the guard could not be worked out (fail closed). */
export const CLOSED_GUARD: HelperGuard = { appPids: [], apps: [] };

/**
 * Sicher-Runde 19.11.2026: `inner` with the helper's guard kept current – before a call, 'config' goes first when the
 * helper is (re)starting or the guard changed since it was last sent (a fresh helper starts open, so an open guard is
 * sent only to clear an earlier one). `guard` undefined: nothing is sent (no security service wired). A guard that
 * throws closes input to every app (CLOSED_GUARD); a 'config' the helper refuses fails the call, so nothing runs open.
 */
export function withGuardConfig(inner: HelperClient, guard: () => HelperGuard | undefined): HelperClient {
  let sent: string | undefined;
  return {
    call: async <T>(op: HelperOp, args?: Record<string, unknown>, options?: CallOptions): Promise<T> => {
      if (op !== 'config') {
        let wanted: HelperGuard | undefined;
        try { wanted = guard(); } catch { wanted = CLOSED_GUARD; }
        if (!inner.running()) sent = undefined; // a fresh helper holds no guard
        const key = wanted ? JSON.stringify(wanted) : undefined;
        if (key !== undefined && key !== (sent ?? OPEN_GUARD)) {
          await inner.call('config', { ...wanted }, { signal: options?.signal });
          sent = key;
        }
      }
      return inner.call<T>(op, args, options);
    },
    running: () => inner.running(),
    dispose: () => inner.dispose(),
  };
}
