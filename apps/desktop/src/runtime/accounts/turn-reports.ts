// What turns and readings report of an account between two checks: used up until a time, signed out, its CLI missing or its
// server not answering, held back by its provider, and its limits as an answer named them (moved out of service.ts 23.12.2026).
// Owns: which of these reports changes the account's state. Never: checks an account itself (service.ts check) or signs one out.

import type { Account, AccountHold, AccountLimits } from '../../shared/model/providers.ts';
import { sameFolder } from '../engines/shared.ts';
import { mergeLimits } from './limits.ts';

/** A Codex server stays with the folder it started in. After a move its reports still belong to its own turns, not to the new login. */
export function movedCodexHome(source: Partial<Pick<Account, 'provider' | 'home'>>, current: Account): boolean {
  if (source.provider !== 'codex') return false;
  if (current.provider !== source.provider) return true;
  return source.home && current.home ? !sameFolder(source.home, current.home) : source.home !== current.home;
}

export interface TurnReportsDeps {
  get(id: string): Account | undefined;
  save(account: Account): Account;
  /** The readings changed: whoever shows them hears of it (monitor.ts). */
  publish(): unknown;
  now(): number;
  /** The runtime is ending: nothing is stored any more. */
  stopped(): boolean;
  /** The default home's newer login is in place, or was taken just now: its check decides. */
  newerLogin(account: Account): boolean;
}

export class TurnReports {
  private readonly deps: TurnReportsDeps;
  constructor(deps: TurnReportsDeps) { this.deps = deps; }

  limited(id: string, until: number, limits?: AccountLimits): void {
    const account = this.deps.get(id);
    if (!account) return;
    this.deps.save({ ...account, state: 'cooling', coolingUntil: until, limits: limits ? mergeLimits(account.limits, limits) : account.limits });
    this.deps.publish();
  }

  /** A turn found the account signed out ('needs_login'), its CLI missing ('error') or – 09.12.2026, the one place – its server on this PC not answering ('unreachable': no cooling to wait out, the monitor asks again); true when that changed its state. */
  unavailable(id: string, state: 'needs_login' | 'key_refused' | 'error' | 'unreachable'): boolean {
    const account = this.deps.get(id);
    if (!account || !account.enabled || account.state === state) return false;
    // a stopping runtime (quit, update install) records no sign-out: its CLIs fail while the installer replaces files – on
    // 23.11.2026 a quit that hung for minutes marked all four plans signed out and gave the person sign-in to-dos (0.3.19)
    if (this.deps.stopped()) return false;
    if (state === 'needs_login' && this.deps.newerLogin(account)) return false;
    this.deps.save({ ...account, state, ...(state === 'unreachable' ? { coolingUntil: undefined } : {}) });
    this.deps.publish();
    return true;
  }

  /** 06.12.2026: off with its reason (a provider refused the plan), or – no hold – the reason cleared; true when it changed. */
  hold(id: string, hold?: AccountHold): boolean {
    const account = this.deps.get(id);
    if (!account || this.deps.stopped() || (hold ? !account.enabled : !account.hold)) return false;
    this.deps.save(hold ? { ...account, enabled: false, state: 'disabled', hold } : { ...account, hold: undefined });
    this.deps.publish();
    return true;
  }

  limits(id: string, limits: AccountLimits, source?: Pick<Account, 'provider' | 'home'>): void {
    const account = this.deps.get(id);
    if (!account || (source && movedCodexHome(source, account))) return;
    const next: Account = { ...account, limits: mergeLimits(account.limits, limits) };
    if (account.state === 'cooling' && (account.coolingUntil ?? 0) <= this.deps.now()) { next.state = 'ok'; next.coolingUntil = undefined; }
    this.deps.save(next);
    this.deps.publish();
  }
}
