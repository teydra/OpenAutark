// The engine CLIs this app installs on this PC, one install at a time per CLI, for both ways in: the person adds a plan
// (accounts/service.ts), or an account check finds a Codex or Claude Code plan whose program is not here (07.12.2026: Claude
// plans reached a PC by device sync, `claude` was never installed there, and for an hour no model could answer). The second
// runs in the background and has the plans checked again once the program is there. It is tried again only when a later check
// still misses the program, after the one waiting rule (PACE.work: 1 minute doubling to 30 minutes), until a check finds it.
// It never runs by itself in the demo or an isolated test profile (like engines/cli-update.ts), nor on a phone (task 2.1.101):
// there a program is about 160 MB on the person's data plan, so only their own tap fetches it (accounts/phone-install.ts).
// Owns: when an install runs, one at a time and the waiting between tries. Never: the install commands (install.ts) or an
// account's state.

import type { Logger } from '../contracts.ts';
import type { AccountCheck } from '../engines/types.ts';
import type { Account, InstallableCli } from '../../shared/model/providers.ts';
import { PACE, againIn } from '../../shared/flow/again.ts';
import { PROVIDER_NAMES, type CliInstalling } from '../../shared/model/providers.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { checkReason } from './check-result.ts';
import { INSTALL_OFF_IN_DEMO, installCli, type InstallDeps } from './install.ts';
import { installOnPhone, type PhoneInstallDeps } from './phone-install.ts';

export interface CliInstallDeps extends Pick<InstallDeps, 'supervisor' | 'finder' | 'env' | 'demo'> {
  /** Default: the runtime's own WORKFORCE_TEST_DATA. */
  testProfile?: boolean;
  /** This runtime is Autark's Linux on a phone: where its own copies of the CLIs live. */
  phone?: Pick<PhoneInstallDeps, 'programs' | 'awake' | 'fetch' | 'wait' | 'free'>;
  /** How a download on a phone goes on. */
  progress?: (now: CliInstalling) => void;
  now: () => number;
  log?: Logger;
  /** After a fresh install: the PC's CLIs are read again. */
  rescan: () => void;
  /** This company's accounts (none once the service stopped) and a check of one – after a background install ended well. */
  accounts: () => Account[];
  check: (id: string) => void;
}

export class CliInstalls {
  private readonly deps: CliInstallDeps;
  private readonly running = new Map<InstallableCli, Promise<void>>();
  /** Background installs since a check last found the program: how many, and when the last one ended. */
  private readonly tried = new Map<InstallableCli, { times: number; at: number }>();

  constructor(deps: CliInstallDeps) {
    this.deps = deps;
  }

  /** The program is there when this resolves; rejects with the install's error. A second caller joins the running install. */
  ensure(provider: InstallableCli): Promise<void> {
    let run = this.running.get(provider);
    if (!run) {
      const { supervisor, finder, env, demo } = this.deps;
      run = (this.deps.phone ? this.onPhone(provider, this.deps.phone) : installCli(provider, { supervisor, finder, env, demo }))
        .then((fresh) => {
          if (!fresh) return;
          this.deps.log?.info('cli installed', { provider });
          this.deps.rescan();
        }, (error: unknown) => {
          this.deps.log?.info('cli install failed', { provider, reason: checkReason(String(error)) });
          throw error;
        })
        .finally(() => this.running.delete(provider));
      this.running.set(provider, run);
    }
    return run;
  }

  /** Before a plan of it is added: its program is there, installed first where that costs nothing. On a phone a missing one is said, never fetched on the way. */
  async forPlan(provider: InstallableCli): Promise<void> {
    if (this.deps.phone && (provider === 'claude' || provider === 'codex') && !this.running.has(provider) && !(await this.deps.finder.find(provider, { force: true }))) {
      throw new WorkforceError('unavailable', `${PROVIDER_NAMES[provider]} is not on this phone yet. It is a download of about 160 MB, so it is fetched on its own first: "Get" beside ${PROVIDER_NAMES[provider]} in Autark's settings on the phone.`);
    }
    await this.ensure(provider);
  }

  /** On a phone: the makers' packages for its Linux instead of their installers for a PC; true when it was installed now. */
  private async onPhone(provider: InstallableCli, phone: NonNullable<CliInstallDeps['phone']>): Promise<boolean> {
    const { supervisor, finder, env, demo, now, progress } = this.deps;
    if (provider !== 'claude' && provider !== 'codex') throw new WorkforceError('unavailable', `${PROVIDER_NAMES[provider]} does not run on a phone yet. Claude Code, Codex and API keys do.`);
    if (await finder.find(provider, { force: true })) return false;
    if (demo) throw new WorkforceError('unavailable', INSTALL_OFF_IN_DEMO);
    await installOnPhone(provider, { ...phone, supervisor, env, now, progress });
    finder.clear();
    if (!(await finder.find(provider, { force: true }))) throw new WorkforceError('unavailable', `${PROVIDER_NAMES[provider]} was installed on this phone, but Autark does not find it.`);
    return true;
  }

  /** Every account check passes here: a Codex or Claude Code plan whose program is not on this PC gets it installed. */
  follow(account: Account, check: AccountCheck): void {
    const provider = account.provider;
    if (account.auth !== 'cli' || (provider !== 'codex' && provider !== 'claude')) return;
    if (!check.missing) { this.tried.delete(provider); return; } // found: the next time it is gone, it is installed at once
    if (account.enabled && !this.deps.demo && !this.deps.phone && !(this.deps.testProfile ?? Boolean(process.env.WORKFORCE_TEST_DATA))) this.missing(provider);
  }

  /** Installs in the background, unless an install runs or the last try is too recent. */
  private missing(provider: InstallableCli): void {
    if (this.running.has(provider)) return;
    const last = this.tried.get(provider);
    if (last && this.deps.now() < last.at + againIn(last.times, PACE.work)) return;
    const entry = { times: (last?.times ?? 0) + 1, at: this.deps.now() };
    this.tried.set(provider, entry);
    this.deps.log?.info('installing the missing program of a plan', { provider, try: entry.times });
    void this.ensure(provider)
      .finally(() => { entry.at = this.deps.now(); }) // the wait counts from the end: an install takes minutes
      .then(() => {
        for (const account of this.deps.accounts()) if (account.provider === provider && account.auth === 'cli' && account.enabled) this.deps.check(account.id);
      })
      .catch(() => undefined); // ensure() logged why
  }
}
