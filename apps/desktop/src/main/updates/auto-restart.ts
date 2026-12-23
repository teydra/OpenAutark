// The automatic restart for an update that is ready (update-service.ts): when it may happen (restart-gate.ts), the last look
// for a newer version right before it, the countdown the person sees, and a new try when it was called off.
// 2.1.190 (23.12.2026): agents at work hold it back only for a while, so the time an update has been ready counts here. A
// newer version that takes its place keeps that time: updates in a row never start the wait again.
// Owns: the restart timer and countdown, that time, the wait after a try that was called off, one log line on what holds it
// back. Never: checks, downloads or installs by itself – the service does, when asked.

import { PACE, againIn } from '../../shared/flow/again.ts';
import { COUNTDOWN_MS, WORK_WAIT_MS, evaluateGate, type GateInput } from './restart-gate.ts';
import type { NamedTimers } from './timers.ts';

export interface AutoRestartHost {
  timers: NamedTimers<'check' | 'restart' | 'install'>;
  /** An update is ready and the updater does nothing right now. */
  ready(): boolean;
  /** The gate's facts, asked fresh. */
  input(): Promise<Omit<GateInput, 'readyMs'>>;
  /** The announced restart, and announcing it or taking it back. */
  restartAt(): number | undefined;
  announce(at: number | undefined): void;
  /** The last check is old: one restart shall bring the newest version. */
  stale(): boolean;
  /** Starts a check; at its end the service evaluates again. */
  check(): void;
  install(): Promise<void>;
  log?(line: string): void;
}

export class AutoRestart {
  private readonly host: AutoRestartHost;
  private evaluating = false;
  /** Asked for while a look ran: that one may have read its facts before the news, so it looks once more. */
  private again = false;
  private readyAt: number | undefined;
  /** Tries called off after the drain, or refused by a company: each cut every agent's turn. */
  private calledOff = 0;
  private notBefore = -Infinity;
  /** The log has said what holds this update back: when it was ready (1), and once agents no longer do (2). */
  private told: 0 | 1 | 2 = 0;

  constructor(host: AutoRestartHost) { this.host = host; }

  /** An update was downloaded. */
  arrived(): void { this.readyAt ??= this.host.timers.now(); this.told = 0; }
  /** The update that was ready is let go (beta versions switched off). */
  letGo(): void { this.readyAt = undefined; this.host.timers.clear('restart'); }

  /** The gate's answer now. */
  async open(): Promise<boolean> { return evaluateGate(await this.input()).action === 'restart'; }

  private async input(): Promise<GateInput> {
    return { ...(await this.host.input()), readyMs: this.readyAt === undefined ? 0 : this.host.timers.now() - this.readyAt };
  }

  /** A try did not go through (the person came back while everything stopped, or a company could not stop): not again at once. */
  later(): void {
    this.calledOff += 1;
    const ms = Math.max(WORK_WAIT_MS, againIn(this.calledOff, PACE.work));
    this.notBefore = this.host.timers.now() + ms;
    this.arm(ms);
  }

  /** On every relevant event (download finished, a check ended, renderer readiness changed) and by its own timer. */
  async evaluate(): Promise<void> {
    this.again = true;
    if (this.evaluating) return;
    this.evaluating = true;
    try {
      while (this.again) { this.again = false; await this.look(); }
    } finally {
      this.evaluating = false;
    }
  }

  private async look(): Promise<void> {
    const { host } = this;
    host.timers.clear('restart');
    if (!host.ready()) return; // a running check looks again at its end
    if (this.early()) return;
    const input = await this.input();
    const decision = evaluateGate(input);
    if (!host.ready() || this.early()) return; // a click on Update may have been refused meanwhile (later)
    if (decision.action !== 'restart') {
      if (host.restartAt()) host.announce(undefined);
      if (decision.action === 'wait') this.waits(input.readyMs, decision.reasons);
      if (decision.action === 'wait' && decision.recheckMs !== null) this.arm(decision.recheckMs);
      return;
    }
    const at = host.restartAt();
    if (!at) {
      if (host.stale()) { host.check(); return; }
      host.announce(host.timers.now() + COUNTDOWN_MS);
      this.arm(COUNTDOWN_MS);
      return;
    }
    const left = at - host.timers.now();
    if (left > 0) { this.arm(left); return; }
    await host.install().catch(() => {});
  }

  /** Within the wait after a try that did not go through: it looks again at its end. */
  private early(): boolean {
    const left = this.notBefore - this.host.timers.now();
    if (left > 0) this.arm(left);
    return left > 0;
  }

  private waits(readyMs: number, reasons: readonly string[]): void {
    const stage = readyMs >= WORK_WAIT_MS ? 2 : 1;
    if (stage <= this.told) return;
    this.told = stage;
    this.host.log?.(`update ready for ${Math.round(readyMs / 60_000)} min, the restart waits: ${reasons.join(', ')}`);
  }

  private arm(ms: number): void { this.host.timers.set('restart', () => { void this.evaluate(); }, ms); }
}
