// Plan CLIs on the ACP engine (PR8: Gemini CLI, Copilot CLI; Google Antigravity) as accounts. Antigravity and Copilot CLI keep
// one sign-in per PC (engines/acp/providers.ts), so such a provider has one account here: added
// by hand or adopted by detection (adoption.ts). Adding checks it and starts the sign-in only when
// the check asks for one (Copilot CLI's window also when the check failed otherwise: it may answer a
// missing sign-in with another error). Gemini CLI and Antigravity sign in through ACP authenticate (the Google method opens
// the browser) and are checked again when that ends; a refusal the agent answers with is announced (AF-024). Copilot CLI
// runs its own /login in a visible terminal window (sign-in.ts). From the phone (2.1.110) each signs in through its CLI's own login
// there instead (sign-in-flows.ts), one sign-in per account either way. None has a sign-out Workforce could start. B-044 and AF-024:
// Kimi Code and Gemini CLI have a home variable (KIMI_CODE_HOME, GEMINI_CLI_HOME), so the service adds their accounts like
// Codex (cli-homes.ts, each its own home); their sign-in and the missing sign-out run through login()/logout() here.
// Owns: the one-account-per-PC rule, whether that one sign-in may be started here (claim) and the running ACP sign-ins
// (one per account).
// Never: reads the CLIs' homes or tokens, or starts anything after dispose().

import type { Account, ProviderId } from '../../shared/model/providers.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Logger } from '../contracts.ts';
import { checkReason } from './check-result.ts';
import { acpProvider, startAuthentication, type AcpSignInPort } from '../engines/acp/providers.ts';
import type { Engine } from '../engines/types.ts';
import type { AccountRepo } from './repo.ts';
import type { SignInDeps, SignIns } from './sign-in.ts';
import type { SignInOptions, SignInStart } from './sign-in-flows.ts';
import { loginFiles, withPage, type CliHomes } from './cli-homes.ts';
import { loginKey, type DismissedLogins } from './dismissed.ts';

export interface AcpPlanDeps {
  repo: AccountRepo;
  dismissed: DismissedLogins;
  /** Stores and announces an account (AccountService). */
  save(account: Account): Account;
  /** A new account row with the service's defaults (label, priority, id). */
  blank(provider: ProviderId, patch: Partial<Account>): Account;
  /** The account check whose failure shows (the monitor's queue); resolves when it is done. */
  check(id: string): Promise<void>;
  signIns: SignIns;
  /** Who signs in to an account's home (signer.ts); not asked where the login lies in no file, as its end then proves nothing. */
  marks?: Required<Pick<SignInDeps, 'signing' | 'exited' | 'signed'>>;
  /** The ACP engine (its authMethods / authenticate hooks). */
  engine(): unknown;
  /** Takes the CLI's one sign-in on this PC for this company's person; false: it is or may be another person's (home-access.ts claimDefault). */
  claim(provider: ProviderId, signedOut?: boolean): boolean;
  /** AF-024 (Autark-Plus #24): the agent refused the sign-in, in words for the person. */
  failed?(id: string, message: string): void;
  log?: Logger;
}

export class AcpPlans {
  private readonly deps: AcpPlanDeps;
  /** Account id → its running ACP authenticate (ends with the check that follows it). */
  private readonly signingIn = new Map<string, Promise<void>>();
  private disposed = false;

  constructor(deps: AcpPlanDeps) { this.deps = deps; }

  static handles(provider: ProviderId): boolean {
    return acpProvider(provider) !== undefined;
  }

  /**
   * The provider's one account on this PC (its default home), checked; its sign-in starts when it
   * needs one. A terminal sign-in (Copilot CLI) also starts when the check failed otherwise: the CLI
   * may answer a missing sign-in with another error, and its own window shows what is wrong. A new one the gate (claim)
   * refuses leaves nothing.
   */
  async add(provider: ProviderId, label: string, options: SignInOptions = {}): ReturnType<CliHomes['add']> {
    const here = () => this.deps.repo.list().find((a) => a.provider === provider && a.home === undefined);
    const blank = this.deps.blank(provider, { auth: 'cli', label, state: 'unknown' });
    if (!here()) await this.claim(blank, 'added');
    this.deps.dismissed.delete(loginKey(provider)); // added by hand: detection may adopt it again
    const account = here() ?? this.deps.save(blank);
    if (options.fresh) await this.restart(account); // before the check: it would wait in the process the old sign-in holds
    await this.deps.check(account.id);
    const checked = this.deps.repo.get(account.id) ?? account;
    const ownWindow = acpProvider(provider)?.signIn === 'terminal';
    const start = checked.state === 'needs_login' || (checked.state === 'error' && ownWindow) ? await this.login(checked, options) : { started: false };
    return withPage(this.deps.repo.get(account.id) ?? checked, start);
  }

  /**
   * The one gate before a CLI with one sign-in per PC gets an account or a sign-in: refused while the one on this PC is or
   * may be another person's. An account that is here goes on running either way.
   */
  private async claim(account: Account, what: 'added' | 'signed in'): Promise<void> {
    const { provider, label } = account;
    if (acpProvider(provider)?.home || this.deps.claim(provider) || (await this.signedOut(account) && this.deps.claim(provider, true))) return;
    throw new WorkforceError('conflict', `${label} was not ${what}: it has only one sign-in per PC, and the one on this PC is or may be another person's.`);
  }

  /** Whether the CLI itself says nobody is signed in to it here; any other answer does not tell. */
  private async signedOut(account: Account): Promise<boolean> {
    const engine = this.deps.engine() as Partial<Engine> | undefined;
    return (await engine?.checkAccount?.(account).catch(() => undefined))?.state === 'needs_login';
  }

  /**
   * Gemini CLI, Antigravity: ACP authenticate, checked when it ends; Copilot CLI: its own sign-in in a terminal window.
   * `fresh` (the person's own click, Stanislaus 20.12.2026): a sign-in still waiting ends with its agent process and a new
   * one opens the browser again; otherwise a running one is left as it is. `away`: from the phone, finished there.
   */
  async login(account: Account, options: SignInOptions = {}): Promise<SignInStart> {
    const { page = false, away = false, fresh = false, returns, inside, device } = options;
    const spec = acpProvider(account.provider);
    if (!spec) return { started: false };
    await this.claim(account, 'signed in');
    if (away) await this.restart(account);
    if (away || spec.signIn === 'terminal') return this.deps.signIns.login(account, page, away, away && fresh, { returns, inside, device });
    if (this.deps.signIns.busy(account.id)) { // the one started on the phone
      if (!fresh) return { started: true };
      await this.deps.signIns.cancel(account.id);
    }
    if (fresh) await this.restart(account);
    if (this.signingIn.has(account.id)) return { started: true };
    const who = { account: account.id, provider: account.provider };
    const over = (reason?: string) => this.deps.log?.info('sign-in ended', { ...who, result: reason ? 'failed' : 'ok', ...(reason ? { reason: checkReason(reason) } : {}) });
    this.deps.log?.info('sign-in started', who);
    const marks = loginFiles(account.provider).length ? this.deps.marks : undefined;
    marks?.signing(account);
    /** Over, unless a newer one took its place (restart). */
    const leave = (ok: boolean) => {
      if (this.signingIn.get(account.id) !== ended) return;
      this.signingIn.delete(account.id);
      marks?.signed(account, ok, [device], false);
    };
    const started = startAuthentication(this.deps.engine(), account, spec);
    const ended = started
      .then(({ done }) => done)
      .then(async (end) => {
        marks?.exited(account);
        if (this.disposed) return;
        if (!end.ok && end.message) this.deps.failed?.(account.id, end.message);
        await this.deps.check(account.id);
        leave(end.ok && ['ok', 'cooling'].includes(this.deps.repo.get(account.id)?.state ?? ''));
        over(end.ok ? undefined : end.message || 'the agent ended it');
      })
      .catch((error: unknown) => { over(String(error)); })
      .finally(() => leave(false));
    this.signingIn.set(account.id, ended);
    try { await started; } catch (error) {
      leave(false);
      throw error;
    }
    return { started: true };
  }

  /** A sign-in still waiting ends with its agent process (no refusal is announced: it answers 'closed'), so a new one can start. */
  private async restart(account: Account): Promise<void> {
    const runs = this.signingIn.get(account.id);
    if (!runs) return;
    await (this.deps.engine() as Partial<AcpSignInPort> | undefined)?.stopSignIn?.(account);
    if (this.signingIn.get(account.id) !== runs) return; // it ended itself meanwhile (login's leave)
    this.signingIn.delete(account.id);
    this.deps.marks?.signed(account, false, []); // only now: until its process is gone it may still write a login
  }

  /** Sign-out stays with the CLI itself: Workforce only stops using the account (Remove). */
  logout(account: Account): never {
    throw new WorkforceError('bad_request', `${account.label} has no sign-out Autark can start. Remove the account to stop using it.`);
  }

  /** Shutdown: a sign-in that ends later starts no check. */
  dispose(): void {
    this.disposed = true;
  }
}
