// Engine stall watchdog of one attempt (B-044, agents/turn-attempt.ts): an engine turn that sends no
// event for STALL_IDLE_MS while none of its tool calls runs – or for STALL_TOOL_MS while one does (builds
// and renders run long) – is cut through the engine's own interrupt (the attempt's signal) and ends
// 'unavailable' with STALL_MESSAGE, so the failover rule applies (agents/turn.ts: another account when no tool ran or
// every effect is known; a cut call's effect is not known, so such a turn is never repeated blindly; B-080: details.stalled
// is our own engine process, so no account cools – accounts/failure.ts). One unref'd timer per
// attempt, re-armed when it fires and when the last running call ends – never per event. B-080: quietMs is how long
// the engine was silent at the cut (the run note says "silent 10 min", not the attempt's whole length).
// Einfach-Runde 29.11.2026: the cut's error carries details.quietMs, so the restarted turn's one line (restart-note.ts) can say
// how long the engine was silent.
// B-059 #22: a timer that fires more than SLEEP_GAP_MS after it was due means the PC slept (or the process was
// suspended) – the engine was not silent: the quiet time starts again instead of a cut and an account cooling.
// B-059: overrun() – the turn grew past its ceiling (agents/repeat-watch.ts) – cuts the attempt through the same signal
// after its current step (at once when no call runs, else when the last running call ends), with code 'internal'
// and details.overlong: no account failure, so no failover and no cooling. cutError is the error of either cut.
// 04.12.2026 (DESIGN-2 §3): STALL_TOOL_MS is the one command cap (tools/builtin/command.ts MAX_COMMAND_SECONDS, an hour) and five
// minutes – at 45 minutes a command the cap still allowed was cut as a stall.
// 09.12.2026 (task 3.4.32): this is the ONE rule for how long an engine may be silent – no request has a timer of its own under
// it (engines/http/stream-fetch.ts: the global fetch's 5-minute timers cut a slow local model while it read its prompt). A model
// on this PC (Ollama, LM Studio …) sends nothing at all while it reads a long prompt – minutes on a weak PC –, so while the turn waits
// for the model's answer (its start, and after each tool result) a local engine gets STALL_LOCAL_WAIT_MS instead of STALL_IDLE_MS;
// once it streams, the usual idle time applies. Nothing here cools an account (details.stalled, accounts/failure.ts).
// 11.12.2026 (23.1.108 D, Vera's review of #643): the same wait is told to the person – after STALL_LOCAL_SAY_MS of silence the run's note
// becomes localWaitLine (minutes counted, refreshed each minute: deps.onWait → the run's note, as the memory queue's longWaitLine does) and
// onWait(undefined) with the first sign of life – the wait is over, the caller writes its own plain note. The one home of those words and of the knowledge "a local model is still waiting for its
// answer"; every live line (chat header, LiveBar, WorkNow, phone) reads the note.
// 11.12.2026 (3.4.77a, a beginner's first job on gemma4:12b: three minutes of a bare "Working", then Stop): the line comes after
// STALL_LOCAL_SAY_MS = 15 s and says what the model does – it reads the request (the turn's start) or a tool's result (after a call) –
// with the minutes. No percentage: Ollama, LM Studio and the OpenAI-compatible servers send nothing while they read and report the
// prompt's token count only with the answer, and our own estimate (window.ts tokensOf) counts high on purpose, so a number here would be
// made up. What the line says is what is known: which step, for how long, and why it takes long.
// Owns: the timing, the calls in flight and the cut. Never: decides failover, or cuts a turn the
// dispatcher or the person already stopped (their abort wins: the parent signal).

import { WorkforceError, type WorkforceErrorData } from '../../shared/errors.ts';
import { realTimers, type Timers } from '../flow/timers.ts';
import { MAX_COMMAND_SECONDS } from '../tools/builtin/command.ts';

export const STALL_IDLE_MS = 10 * 60_000;
/** Silence allowed while a call runs: the longest a command may run, and five minutes for its end to arrive. */
export const STALL_TOOL_MS = (MAX_COMMAND_SECONDS + 300) * 1000;
/** 09.12.2026: silence allowed while a model on this PC reads the prompt, before its first token (a weak PC takes minutes for 19k tokens). */
export const STALL_LOCAL_WAIT_MS = 30 * 60_000;
/** 11.12.2026: how long a model on this PC waits for its answer before the run's note says what it reads (the wait is normal on a weak PC, a bare "Working" read as broken; 3.4.77a: 15 s, not 3 min). */
export const STALL_LOCAL_SAY_MS = 15_000;
export const STALL_MESSAGE = 'The engine stopped responding.';
/** The error text of a turn cut because its account was switched off (no "sign in" or "api key" in it: accounts/failure.ts reads those as a sign-out). */
export const SWITCHED_OFF_MESSAGE = 'The account was switched off.';
/** B-059 #22: a timer this much later than due slept with the PC: no stall. */
export const SLEEP_GAP_MS = 60_000;
/** Shortest re-arm, so a late timer never spins. */
const MIN_ARM_MS = 1000;

export interface StallWatchDeps {
  now: () => number;
  /** The turn's own signal (Stop, urgent interrupt, shutdown). */
  parent: AbortSignal;
  timers?: Timers;
  idleMs?: number;
  toolMs?: number;
  /** The attempt's model runs on this PC (the caller's localRuntime(account), engines/provider-outage.ts): it gets STALL_LOCAL_WAIT_MS while it has not answered yet. */
  local?: boolean;
  /** 11.12.2026: the run's note – localWaitLine each minute while a local model waits past STALL_LOCAL_SAY_MS, and undefined when it answers – the wait is over, the caller writes its plain note (turn-attempt.ts: its status). */
  onWait?: (note: string | undefined) => void;
}

/** What a model on this PC reads while it has not answered: the request (the attempt's start) or a tool's result. */
export type LocalRead = 'request' | 'result';

/** 11.12.2026 (23.1.108 D, 3.4.77a): the run's note while a model on this PC has not answered for `minutes` – what it reads, for how long and why. */
export function localWaitLine(minutes: number, reads: LocalRead = 'request'): string {
  const what = reads === 'request' ? 'Reading your request' : 'Reading the tool result';
  return `${what}${minutes >= 1 ? ` · ${minutes} min` : ''} – a local model reads all of it before it answers`;
}

/** 09.12.2026: the one plain line the person reads when a turn was cut for silence ("The model stopped answering (nothing for 10 minutes)."). */
const STALL_WORDS = 'The model stopped answering';

/** Felix 09.12.2026: two failed lines are one failure when they say the same – any two stall lines too, whatever their minutes (a local model cut while it waited, then while it streamed); turn-finish.ts posts it once. */
export function sameFailure(said: unknown, error: string): boolean {
  return said === error || (typeof said === 'string' && said.startsWith(STALL_WORDS) && error.startsWith(STALL_WORDS));
}
export function stallLine(quietMs?: number): string {
  const minutes = quietMs === undefined ? 0 : Math.round(quietMs / 60_000);
  return minutes >= 1 ? `${STALL_WORDS} (nothing for ${minutes} minute${minutes === 1 ? '' : 's'}).` : `${STALL_WORDS}.`;
}

/** The error a stalled attempt ends with (code 'unavailable': an outage, not a model failure). */
export function stallError(quietMs?: number): WorkforceErrorData {
  return { code: 'unavailable', message: STALL_MESSAGE, details: { stalled: true, ...(quietMs !== undefined ? { quietMs } : {}) } };
}

export class StallWatch {
  /** The engine's signal: the parent's abort or the watchdog's cut. */
  readonly signal: AbortSignal;
  private readonly deps: StallWatchDeps;
  private readonly cut = new AbortController();
  private readonly calls = new Set<string>();
  private last: number;
  private handle: unknown;
  /** When the timer was armed and for how long (B-059 #22: a late timer slept). */
  private armedAt = 0;
  private armedMs = 0;
  private ended = false;
  private fired = false;
  /** 09.12.2026: no event since the turn started, or since the last tool result – the model is reading its prompt. */
  private waiting = true;
  private quiet: number | undefined;
  /** 11.12.2026: the timer of the minutes line, and whether the note says the wait now (cleared with the first sign of life). */
  private sayHandle: unknown;
  private said = false;
  /** 3.4.77a: what the waiting model reads – the request until its first event, a tool's result after a call ends. */
  private reads: LocalRead = 'request';
  /** B-059: the overrun's cut, waiting for the running calls to end; `overran` once it cut. */
  private overrunError: WorkforceError | undefined;
  private overran = false;
  private off = false;
  /** The cost lock's cut (cutPaid). */
  private refused: WorkforceError | undefined;

  constructor(deps: StallWatchDeps) {
    this.deps = deps;
    this.signal = AbortSignal.any([deps.parent, this.cut.signal]);
    this.last = deps.now();
  }

  /** True once the watchdog cut the attempt for silence. */
  get stalled(): boolean {
    return this.fired;
  }

  /** B-080: how long the engine was silent when the watchdog cut it (now − last activity); undefined while it has not cut. */
  get quietMs(): number | undefined {
    return this.quiet;
  }

  /** B-059: true once the attempt was cut for growing past its ceiling (overrun). */
  get overlong(): boolean {
    return this.overran;
  }

  /**
   * 25.11.2026 (owner 24.11.: a plan switched off and "es geht manchmal nicht mehr weiter"): the account this attempt runs on
   * was switched off. A turn running on it, or waiting on it for a limit or a lost connection, would only end at the stall cut
   * (10 min, 65 with a call running) – cut it now, with code 'unavailable' and details.switchedOff, so the failover rule applies
   * (agents/turn.ts: another account when no tool ran or every effect is known) and the account is not cooled (accounts/failure.ts).
   * Once; nothing after another cut, the attempt's end or the parent's abort.
   */
  cutSwitchedOff(): void {
    if (this.ended || this.off || this.deps.parent.aborted) return;
    this.off = true;
    this.stop();
    this.cut.abort(new WorkforceError('unavailable', SWITCHED_OFF_MESSAGE, { details: { switchedOff: true } }));
  }

  /**
   * 30.11.2026 (feedback 3EF84743): paid use is off and the attempt would cost money now – the setting was switched off, or the
   * provider reports paid extra usage. Cut it now with the cost lock's refusal (accounts/paid-lock.ts). Once, as the switch-off.
   */
  cutPaid(refusal: WorkforceError): void {
    if (this.ended || this.off || this.deps.parent.aborted) return;
    this.refused = refusal;
    this.stop();
    this.cut.abort(refusal);
  }

  /** The error of the watch's own cut (silence: stallError; ceiling: the overrun's; switch-off; cost lock); undefined while it has not cut. */
  get cutError(): WorkforceErrorData | undefined {
    if (this.refused) return this.refused.toData();
    if (this.off) return { code: 'unavailable', message: SWITCHED_OFF_MESSAGE, details: { switchedOff: true } };
    if (this.fired) return stallError(this.quiet);
    return this.overran && this.overrunError ? { code: 'internal', message: this.overrunError.message, details: { overlong: true } } : undefined;
  }

  /**
   * B-059: the turn grew past its ceiling – cut it after its current step (code 'internal', details.overlong: no
   * account failure). Once; nothing after a cut or the parent's abort.
   */
  overrun(message: string): void {
    if (this.ended || this.overrunError || this.deps.parent.aborted) return;
    this.overrunError = new WorkforceError('internal', message, { details: { overlong: true } });
    if (this.calls.size === 0) this.cutOverlong();
  }

  /** Starts the quiet time (call it right before the engine runs). */
  start(): void {
    this.last = this.deps.now();
    this.arm(this.quietLimit);
    this.armSay(STALL_LOCAL_SAY_MS);
  }

  /** An engine event arrived. */
  activity(): void {
    this.last = this.deps.now();
    const first = this.waiting;
    this.waiting = false;
    if (first) this.unsay(); // 11.12.2026: it answers – the minutes line ends
    // 09.12.2026: the first sign of life ends a local model's long allowance – the timer, armed for it, now counts the idle time.
    if (first && this.local && this.calls.size === 0 && this.handle !== undefined && !this.ended) {
      (this.deps.timers ?? realTimers).clear(this.handle);
      this.arm(this.idleMs);
    }
  }

  /** A tool call (the engine's own, a hub call or ours) started or ended. */
  call(callId: string, running: boolean): void {
    const before = this.calls.size;
    if (callId) {
      if (running) this.calls.add(callId);
      else this.calls.delete(callId);
    }
    this.activity();
    // B-059: an overrun waited for this step to end.
    if (before > 0 && this.calls.size === 0 && this.overrunError && !this.ended) { this.cutOverlong(); return; }
    // The last running call ended: the shorter idle limit applies from now, not at the tool limit's check.
    if (before > 0 && this.calls.size === 0) { this.waiting = true; this.reads = 'result'; this.armSay(STALL_LOCAL_SAY_MS); } // 09.12.2026: the model reads the result next
    if (before > 0 && this.calls.size === 0 && this.handle !== undefined) {
      (this.deps.timers ?? realTimers).clear(this.handle);
      this.arm(this.quietLimit);
    }
  }

  stop(): void {
    this.ended = true;
    if (this.handle !== undefined) (this.deps.timers ?? realTimers).clear(this.handle);
    this.handle = undefined;
    if (this.sayHandle !== undefined) (this.deps.timers ?? realTimers).clear(this.sayHandle);
    this.sayHandle = undefined;
  }

  private get idleMs(): number { return this.deps.idleMs ?? STALL_IDLE_MS; }
  private get local(): boolean { return this.deps.local === true; }
  private get toolMs(): number { return this.deps.toolMs ?? STALL_TOOL_MS; }
  /** Silence allowed with no call running: the idle time, longer for a local model that has not answered yet. */
  private get quietLimit(): number { return this.local && this.waiting ? Math.max(this.idleMs, STALL_LOCAL_WAIT_MS) : this.idleMs; }

  private arm(ms: number): void {
    if (this.ended) return;
    this.armedAt = this.deps.now();
    this.armedMs = Math.max(MIN_ARM_MS, ms);
    this.handle = (this.deps.timers ?? realTimers).set(() => this.check(), this.armedMs);
  }

  /** The reading line of a local model's wait (11.12.2026): armed for STALL_LOCAL_SAY_MS of silence, then at each full minute; nothing for other models. */
  private armSay(ms: number): void {
    if (!this.local || !this.deps.onWait || this.ended) return;
    if (this.sayHandle !== undefined) (this.deps.timers ?? realTimers).clear(this.sayHandle);
    this.sayHandle = (this.deps.timers ?? realTimers).set(() => this.say(), Math.max(MIN_ARM_MS, ms));
  }

  private say(): void {
    this.sayHandle = undefined;
    if (this.ended || this.deps.parent.aborted || !this.waiting || this.calls.size) return;
    const quiet = this.deps.now() - this.last;
    if (quiet < STALL_LOCAL_SAY_MS) { this.armSay(STALL_LOCAL_SAY_MS - quiet); return; }
    this.said = true;
    try { this.deps.onWait?.(localWaitLine(Math.floor(quiet / 60_000), this.reads)); } catch { /* cosmetic */ }
    this.armSay(60_000 - (quiet % 60_000));
  }

  /** The first sign of life ends the minutes line: the caller's plain note comes back until the engine says more. */
  private unsay(): void {
    if (this.sayHandle !== undefined) (this.deps.timers ?? realTimers).clear(this.sayHandle);
    this.sayHandle = undefined;
    if (!this.said) return;
    this.said = false;
    try { this.deps.onWait?.(undefined); } catch { /* cosmetic */ }
  }

  private cutOverlong(): void {
    this.overran = true;
    this.stop();
    this.cut.abort(this.overrunError);
  }

  private check(): void {
    this.handle = undefined;
    if (this.ended || this.deps.parent.aborted) return;
    const now = this.deps.now();
    if (now - this.armedAt - this.armedMs > SLEEP_GAP_MS) { this.last = now; this.arm(this.quietLimit); return; } // B-059 #22: the PC slept, the engine was not silent
    const limit = this.calls.size ? this.toolMs : this.quietLimit;
    const quiet = now - this.last;
    if (quiet < limit) { this.arm(limit - quiet); return; }
    this.quiet = quiet;
    this.fired = true;
    this.ended = true;
    this.cut.abort(new WorkforceError('unavailable', STALL_MESSAGE, { details: { stalled: true, quietMs: quiet } }));
  }
}
