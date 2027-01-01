// AccountService: unlimited accounts per provider, each with an isolated CLI home (<accounts>/<provider>/<id>
// for Codex, Claude Code and Kimi Code – cli-homes.ts), an encrypted API key reference or a key from this PC's
// environment (connect.ts, env-keys.ts – read in-process when needed, never stored); detection and
// adoption (adoption.ts; removed detected logins stay dismissed until "Add again", dismissed.ts),
// official-CLI login/logout (sign-in.ts – Copilot CLI and Kimi Code in a terminal window), limits, candidates per
// engine and model, usage and turn-reported states. CLI launch/detection share ACP probes (acp-plans.ts); banked resets and endpoint tests are separate services.
// Every CLI the service starts (scan, sign-ins) runs in the empty engine folder, never the process cwd; Copilot CLI's sign-in window, an agent itself, in a new folder below temp each time (sign-in.ts).
// Plan readings stay current through its AccountMonitor (monitor.ts), whose serial queue runs every check.
// AF-024 (Autark-Plus): Gemini CLI accounts have homes of their own too (GEMINI_CLI_HOME), and an agent's refused sign-in
// is announced with its reason (account.sign_in_failed). Google Antigravity is an ACP plan with one sign-in per PC.
// B-051: adding a Codex, Claude Code, Gemini CLI or Antigravity plan installs its missing CLI first (install.ts; a failed install creates nothing); add()/login({ page }) hand back the sign-in page the CLI printed (sign-in.ts, never stored); a plan
// that cannot run agents (Claude Free, cli.ts planBlocked) is 'error' even from a background check.
// B-066: API connections live in settings.json's `providers` section (provider-file.ts): an entry is an account with its
// id, the table keeps its state and limits; add, rename and remove go through the file. Plans stay detected. Its shapes and labels: service-shape.ts.
// A plan's login files travel between the CEO's own PCs in devices/sync/kinds/logins.ts (not here); a sign-out here marks the
// plan (cli-homes.ts signedOut), so no login from a linked PC – nor the default home's (retake) – signs it in again. 07.12.2026: what a check leaves on the account is check-result.ts; a synced plan whose program is not here gets it installed (cli-installs.ts).
// B-091: a check that finds a working Codex/Claude Code plan signed out reports it like a turn would (failure.ts
// reportSignedOut → the sign-in work, relogin.ts); login/add `away` and loginCode let the person finish it on the phone, cancelLogin ends it.
// CLI homes and sign-out are shared locally (twins.ts); Remove reaches all of the person's companies and PCs (removed-logins.ts).
// Owns: the accounts table (via AccountRepo) and account.upserted / account.removed / usage.updated.
// Never: reads provider tokens itself (cli-homes.ts, logins.ts copy login files), stores key values, deletes a plan's home, or rotates mid-turn.

import os from 'node:os';
import type { AccountService as AccountServiceContract } from '../contracts.ts';
import { DECISION_PROVIDER, KEY_GONE, MEDIA_ONLY_PROVIDERS, PROVIDER_NAMES, type Account, type AccountHold, type AccountLimits, type DetectionReport, type EngineId, type InstallableCli, type PhoneCli, type ProviderId, type UsageSummary } from '../../shared/model/providers.ts';
import { keySwapped, newKey } from './new-key.ts';
import { AccountRepo } from './repo.ts';
import { detect as scan, probeLocal, programsChanged, type DetectDeps } from './detect.ts';
import { engineFor, selectCandidates } from './candidates.ts';
import { AccountMonitor } from './monitor.ts';
import { CliInstalls } from './cli-installs.ts';
import { CheckReadings } from './check-result.ts';
import { SignIns } from './sign-in.ts';
import type { SignInOptions, SignInStart } from './sign-in-flows.ts';
import { envKey } from './env-keys.ts';
import { connection, handleId, vaultId } from './connect.ts';
import { DismissedLogins, serverKey } from './dismissed.ts';
import { RemovedLogins, type RemovedLogin, type RemovedRow } from './removed-logins.ts';
import { ProviderFile } from './provider-file.ts';
import { keyFitsPlan } from '../../shared/model/providers-connect.ts';
import { Adoption, CLI_PROVIDERS, type HomeOffer, type OtherPcs } from './adoption.ts';
import { AcpPlans } from './acp-plans.ts';
import { activeShared } from './offer-removal.ts';
import { CliHomes, defaultLogin, planWho, signedOut } from './cli-homes.ts';
import { movedCodexHome, TurnReports } from './turn-reports.ts';
import { heldLogin, Twins } from './twins.ts';
import { AcpLaunches, acpProvider } from '../engines/acp/providers.ts';
import { Resets } from './resets.ts';
import { testEndpoint, type EndpointTestInput, type EndpointTestResult } from './endpoint-test.ts';
import { mediaKeyState } from '../media/providers/key-check.ts'; // B-058 i1
import { reportSignedOut } from './failure.ts';
import { KeyPresence } from './key-presence.ts';
import { isPlanProvider } from '../../shared/model/plan-roles.ts';
import type { AccountServiceDeps, AddAccountInput } from './service-shape.ts';
import type { AwaySignIn, ResetOutcome } from '../../shared/api/methods-providers.ts';
import type { AcpLaunch } from '../engines/acp/process.ts';
import { engineCwd } from '../system/paths.ts';
import { newId } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { applySwitches, firstWord, keepKeychainCheck, noteRemoved, ownAtFirst, reusable } from './switches.ts';
import { offersDefault, SignerMarks } from './signer.ts';
import { claimDefault, recordHome, withdrawHome } from './home-access.ts';
import { companyStarts, plansToBring } from './user-plans.ts';

export type { SecretPort } from './connect.ts';
export type { AccountServiceDeps, AddAccountInput } from './service-shape.ts';

export class AccountServiceImpl implements AccountServiceContract {
  private readonly deps: AccountServiceDeps;
  private readonly repo: AccountRepo;
  private readonly dismissed: DismissedLogins;
  private readonly adoption: Adoption;
  private readonly signIns: SignIns;
  private readonly acp: AcpPlans;
  private readonly homes: CliHomes;
  private readonly launches: AcpLaunches;
  private readonly resets: Resets;
  private readonly installs: CliInstalls;
  private readonly readings: CheckReadings;
  private readonly reports: TurnReports;
  /** settings.json's connections (absent without a settings service: tests). */
  private readonly file?: ProviderFile;
  /** Set when the constructor is through: its own sync checks nothing (the engines come later; the monitor reads every account). */
  private checking = false;
  /** Throwaway account id → the typed key while an endpoint test runs (endpoint-test.ts). */
  private readonly testKeys = new Map<string, string>();
  private disposed = false; // set by dispose(): a check that ends during shutdown stores nothing
  /** Accounts the person is signing out of right now (logout()). */
  private readonly signingOut = new Set<string>();
  /** Accounts that took the default home's newer login and wait for the check that reads it: their sign-out reports are stale. */
  private readonly retaking = new Set<string>();
  /** Who signed in to the homes a sign-in runs for (signer.ts). */
  private readonly signers: SignerMarks;
  /** The plans this person removed from themselves, in whichever company or PC of theirs. */
  private readonly removed: RemovedLogins;
  private otherPcs: (OtherPcs & { answer(device: string, mine: boolean): void }) | undefined;
  /** Keeps plan readings current (started by the runtime; explicit calls work without it). */
  readonly monitor: AccountMonitor;

  constructor(deps: AccountServiceDeps) {
    this.deps = deps;
    this.repo = new AccountRepo(deps.db, deps.log);
    this.dismissed = new DismissedLogins(deps.db, () => this.now(), deps.settings);
    this.monitor = new AccountMonitor({ accounts: this, bus: deps.bus, clock: deps.clock, log: deps.log });
    const { data, temp } = deps.paths;
    const cwd = data ? engineCwd({ data }) : temp ?? os.tmpdir(); // never the process cwd, where project config could apply
    const failed = (id: string, message: string) => this.deps.bus.emit('account.sign_in_failed', { id, message }); // AF-024: a refusal or stop, CLI and ACP alike (08.12.2026)
    this.signers = new SignerMarks({ db: deps.db, app: deps.app, numbers: deps.numbers, env: deps.env, homeDir: deps.homeDir, now: () => this.now(), stopped: () => this.disposed, again: (id) => { const now = this.repo.get(id); if (now) this.save(now); } });
    this.signIns = new SignIns({
      finder: deps.finder, supervisor: deps.supervisor, env: deps.env, now: () => this.now(), terminal: deps.terminal, cwd,
      agentRoot: temp ?? os.tmpdir(), mkdir: deps.mkdir, urlWaitMs: deps.signInUrlMs, // Copilot CLI's window: a new folder each time, never the engine folder
      label: (provider) => PROVIDER_NAMES[provider] ?? provider, check: (id) => this.monitor.checkNow(id), state: (id) => this.repo.get(id)?.state, failed, log: deps.log, version: deps.version,
      ...this.signers.hooks,
    });
    this.launches = new AcpLaunches({ finder: deps.finder, supervisor: deps.supervisor, cwd, env: deps.env, promptDir: deps.enginePrompts }); // B-049 F3
    const store = {
      repo: this.repo, dismissed: this.dismissed, save: (account: Account) => this.save(account), blank: this.blank.bind(this),
    };
    this.homes = new CliHomes({ ...store, active: (logins) => activeShared(deps.app, logins, this.removed.list()),
      db: deps.db, accounts: deps.paths.accounts, app: deps.app, env: deps.env, homeDir: deps.homeDir, login: (id, away, fresh, ask) => this.login(id, { page: true, away, fresh, ...ask }), require: (id) => this.require(id), reusable: (account) => reusable(account, deps.numbers), lastRemoval: (provider) => this.removed.lastRemoval(provider), mkdir: deps.mkdir, });
    const scanDeps = (): DetectDeps => ({ finder: deps.finder, supervisor: deps.supervisor, env: deps.env, now: () => this.now(), cwd, launches: this.launches, version: deps.version, phone: deps.phone !== undefined, ...deps.detectDeps });
    this.adoption = new Adoption({
      ...store, found: (account) => this.homes.found(account), shared: () => this.homes.shared(), ownsDefault: (provider) => offersDefault(deps.app, provider), taken: (login) => recordHome(deps.app, login), log: deps.log, checkOnce: (id) => this.monitor.checkOnce(id), programsChanged: (report) => programsChanged(deps.finder, report), env: () => this.env(), now: () => this.now(), demo: deps.demo, otherPcs: () => this.otherPcs, bring: () => plansToBring(deps), starts: () => companyStarts(deps) !== undefined,
      whose: (provider, home) => planWho({ provider, home }), defaultLogin: (provider) => defaultLogin(provider, this.env(), deps.homeDir ?? os.homedir()),
      scan: () => scan(scanDeps()), servers: () => probeLocal(scanDeps()),
    });
    if (!deps.demo) { this.signers.recover(this.repo.list()); for (const account of ownAtFirst(deps, this.repo.list())) this.repo.save(account); } // whose alone the plans from before are
    this.removed = new RemovedLogins({
      db: deps.db, app: deps.demo ? undefined : deps.app, numbers: deps.numbers, accounts: deps.paths.accounts, list: () => this.repo.list(), drop: async (id) => { if (this.repo.get(id)) await this.remove(id); }, move: async (id) => { await this.forSignIn(id, {}); void this.monitor.checkNow(id); },
      env: () => this.env(), homeDir: () => deps.homeDir ?? os.homedir(), now: () => this.now(), log: deps.log, call: deps.callCompany,
    });
    this.acp = new AcpPlans({
      ...store, check: (id) => this.monitor.checkNow(id), signIns: this.signIns, log: deps.log, engine: () => this.deps.engines().get('acp'), marks: this.signers.hooks, failed, claim: (provider, signedOut) => claimDefault(deps.app, provider, signedOut),
    });
    this.readings = new CheckReadings(deps.log);
    this.reports = new TurnReports({
      get: (id) => this.repo.get(id), save: (account) => this.save(account), publish: () => this.monitor.publish(), now: () => this.now(), stopped: () => this.disposed,
      newerLogin: (account) => this.retaking.has(account.id) || this.retake(account),
    });
    this.installs = new CliInstalls({
      ...deps, now: () => this.now(), rescan: () => void this.detect(true).catch(() => undefined), progress: (now) => deps.bus.emit('account.installing', now),
      accounts: () => (this.disposed ? [] : this.repo.list()), check: (id) => void this.monitor.checkNow(id),
    });
    this.resets = new Resets({ get: (id) => this.repo.get(id), engine: () => this.deps.engines().get('codex'), check: (id) => this.monitor.checkNow(id) });
    if (deps.settings) {
      this.file = new ProviderFile({
        ...store, db: deps.db, settings: deps.settings, now: () => this.now(), forget: (account) => this.forget(account),
        check: (id) => { if (this.checking) void this.monitor.checkNow(id); },
      });
      this.file.sync();
      deps.bus.on('settings.updated', () => this.file!.sync());
      this.checking = true;
    }
    const twins = new Twins({
      list: () => this.repo.list().filter((account) => this.homes.itself(account) === account), held: (account) => heldLogin(account, this.env(), deps.homeDir ?? os.homedir()), log: deps.log,
      forget: (twin, keep) => this.forget(twin, { twinOf: keep }), move: (id, home) => { this.save({ ...this.require(id), home }); },
    });
    twins.merge(); // an installation from before may hold them already
    deps.bus.on('account.upserted', (account) => { if (account.auth === 'cli' && account.email) twins.merge(); });
    const keys = new KeyPresence({ // Konrad #1453: a key account whose catalog entry is gone reads as signed out (key-presence.ts)
      list: () => this.repo.list(), secrets: deps.secrets, save: (account) => this.save(account), check: (id) => void this.monitor.checkNow(id),
      publish: () => this.monitor.publish(), now: () => this.now(), log: deps.log,
    });
    keys.match();
    deps.bus.on('secrets.changed', () => keys.match());
    deps.secrets.observe?.((id, swapped) => { if (swapped) { this.repo.countSwap(id); for (const account of keySwapped(this.repo.list(), id)) this.save(account); } }); // 3.1.44, 3.1.42
  }

  /** The person's other PCs (remote/other-pcs.ts), once the devices are up: only then can they hear what was removed before. */
  setOtherPcs(pcs: OtherPcs & { answer(device: string, mine: boolean): void }): void {
    this.otherPcs = pcs;
    void this.removed.settle().then(() => pcs.tellRemoved());
  }

  /** The plans this person removed, for their other PCs, and what those say of theirs (remote/plan-offers.ts). */
  removedPlans(): RemovedLogin[] { return this.removed.list(); }
  removedRows(): RemovedRow[] { return this.removed.rows.said(); }
  defaultRemoved(provider: ProviderId): number | undefined { return this.removed.defaultRemoved(provider); }
  takeRemoved(logins: readonly RemovedLogin[], rows?: readonly RemovedRow[]): Promise<boolean> { return this.removed.hear(logins, rows); }

  /** This PC's plan logins on offer in this company, for the person's other PCs (remote/plan-offers.ts). */
  ownOffers(): Promise<HomeOffer[]> { return this.adoption.own(); }

  /** The person's word at this PC: whether that PC is theirs too and may hear of the plans they signed in to here. */
  planPc(device: string, mine: boolean): void {
    if (!this.otherPcs) throw new WorkforceError('unavailable', 'This device is not connected to other PCs yet.');
    this.otherPcs.answer(device, mine);
  }

  /** The ACP engine's resolver (createEngineRegistry `acp`): the agent an ACP plan account starts; undefined when its CLI is missing. */
  readonly acpLaunch = (account: Account): Promise<AcpLaunch | undefined> => this.launches.resolve(account);

  private now(): number { return this.deps.clock.now(); }
  private env(): NodeJS.ProcessEnv { return this.deps.env ?? process.env; }
  list(): Account[] { return this.repo.list(); }
  get(id: string): Account | undefined { return this.repo.get(id); }

  private require(id: string): Account {
    const account = this.repo.get(id);
    if (!account) throw new WorkforceError('not_found', 'This account does not exist.');
    return account;
  }

  private save(input: Account): Account {
    const account = input.state === 'error' || input.checkMessage === undefined ? input : { ...input, checkMessage: undefined }; // a reason lasts as long as the failing
    this.homes.note(account); // the home's note names the login's e-mail: another company adopts it by that
    const stored = this.repo.save(account);
    this.deps.bus.emit('account.upserted', stored);
    return stored;
  }

  /** Also checks terminal sign-ins whose window may still be open (Settings asks when the person comes back). */
  async detect(force = false): Promise<DetectionReport> {
    await this.signIns.recheck();
    if (await this.removed.settle()) void this.otherPcs?.tellRemoved();
    return this.adoption.detect(force);
  }

  /** Only the local servers looked at again (an open model page asks every few seconds). */
  detectLocal(): Promise<DetectionReport> { return this.adoption.servers(); }

  /** 17.11.2026: "Use" for a plan login on offer (DetectionReport.found) – only now it is an account here. */
  async useFound(key: string, everyone = false): Promise<Account> {
    const account = await this.adoption.useFound(key, everyone);
    // their click says who gets it (CEO 23.12.2026); a PC from before that made it for its user alone
    return everyone && account.thisPcOnly ? this.update(account.id, { thisPcOnly: false }) : account;
  }

  /** "Not here": the offered plan login stays on the PC and unused in this company. */
  declineFound(key: string): Promise<void> { return this.adoption.declineFound(key); }

  /** The last detection's report without a new scan (RT7: readers that follow every rescan), dismissed entries marked; undefined before the first. */
  lastDetection(): DetectionReport | undefined { return this.adoption.cached(); }

  // created_at is fixed on insert. Add, Add again and Use all follow a known Remove even if the other clock is ahead.
  private blank(provider: ProviderId, patch: Partial<Account>, after = patch.auth === 'cli' && isPlanProvider(provider) ? this.removed.lastRemoval(provider) : 0): Account {
    const samePriority = this.repo.list().filter((a) => a.provider === provider).length;
    return {
      id: newId('acc', this.now()), provider, label: PROVIDER_NAMES[provider] ?? provider, auth: 'none', state: 'unknown',
      priority: samePriority, enabled: true, detected: false, createdAt: after ? Math.max(this.now(), after + 1) : this.now(),
      // U14: a new plan is its user's alone (all of their PCs) until they choose "Everyone".
      ...(patch.auth === 'cli' ? firstWord(this.deps, this.now()) : {}), ...patch,
    };
  }

  /** `signInUrl`: the sign-in page the CLI printed within a few seconds – handed back, never stored; `away`: see login(). */
  async add(input: AddAccountInput, options: Omit<SignInOptions, 'page'> & { as?: string } = {}): Promise<Account & { signInUrl?: string } & AwaySignIn> {
    const provider = input.provider;
    if (!PROVIDER_NAMES[provider]) throw new WorkforceError('bad_request', 'Choose a supported provider.');
    if (input.detected) return this.adoption.addAgain(provider, PROVIDER_NAMES[provider]!);
    const same = this.repo.list().filter((a) => a.provider === provider);
    const label = input.label?.trim().slice(0, 80) || (same.length ? `${PROVIDER_NAMES[provider]} ${same.length + 1}` : PROVIDER_NAMES[provider]!);
    // Kimi Code and Grok Build have a home variable: each added account gets its own home like Codex (cli-homes.ts).
    if (AcpPlans.handles(provider) && !acpProvider(provider)?.home && input.envVar === undefined) {
      if (provider === 'antigravity') await this.installs.ensure(provider); // the Google plan: one click installs it too
      if (provider === 'copilot') await this.installs.forPlan(provider);
      return this.acp.add(provider, label, { ...options, page: true });
    }
    if (CLI_PROVIDERS.has(provider) && input.envVar === undefined) {
      if (provider === 'codex' || provider === 'claude' || provider === 'gemini-cli' || provider === 'grok-cli' || provider === 'kimi-cli') await this.installs.forPlan(provider); // B-051 L3 (AF-024, #28): install first, else nothing is created
      return this.homes.add(provider, input.label?.trim() ? label : undefined, label, options.away === true, options.fresh === true, { returns: options.returns, inside: options.inside, device: options.device });
    }
    const plan = input.planAccountId ? this.repo.get(input.planAccountId) : undefined;
    // 15.12.2026: a key shown under one plan login – checked before its key reaches the vault; display only, no routing.
    if (input.planAccountId && (plan?.auth !== 'cli' || !this.file || input.envVar !== undefined || !input.apiKey)) throw new WorkforceError('bad_request', 'A key can only stand under a plan login of this PC.');
    if (plan && !keyFitsPlan(plan.provider, { provider, baseUrl: input.baseUrl?.trim() || undefined })) throw new WorkforceError('bad_request', `This key is not for the ${PROVIDER_NAMES[plan.provider]} plan.`);
    const connected = await connection({ ...input, label }, { env: this.env(), secrets: this.deps.secrets, as: options.as });
    const found = connected.auth === 'env' ? same.find((a) => a.auth === 'env' && a.envVar === connected.envVar) : undefined;
    if (found) return found; // one account per environment variable
    if (connected.auth === 'local' && connected.baseUrl) this.dismissed.delete(serverKey(provider, connected.baseUrl)); // added by hand again
    if (this.file && connected.auth !== 'env' && !input.demoEngine) return this.file.add({ provider, label, planAccountId: plan?.id }, connected);
    const account = this.save(this.blank(provider, { ...connected, label, ...(input.demoEngine ? { detected: true } : {}) }));
    void this.monitor.checkNow(account.id); // in the monitor's serial queue
    return account;
  }

  /** `credits` (B-083): a plan's monthly API credits; on an API key it frees the key of the paid lock (repo.ts), so rpc/handlers/providers.ts decides who sets it. */
  update(id: string, patch: Partial<Pick<Account, 'label' | 'priority' | 'enabled' | 'credits' | 'extraUsage' | 'reservePercent' | 'thisPcOnly'>> & { ceos?: boolean }): Account {
    const account = this.require(id);
    const next: Account = { ...account };
    if (typeof patch.label === 'string' && patch.label.trim()) {
      next.label = patch.label.trim().slice(0, 80);
      if (this.file?.has(id)) this.file.rename(id, next.label);
    }
    if (typeof patch.priority === 'number' && Number.isFinite(patch.priority)) next.priority = Math.round(patch.priority);
    applySwitches(account, next, patch, this.deps, this.now()); // credits, extra usage, who uses a plan (switches.ts)
    if (typeof patch.enabled === 'boolean') keepKeychainCheck(this.deps.db, account, patch.enabled, this.now());
    if (typeof patch.enabled === 'boolean') { next.enabled = patch.enabled; if (!patch.enabled) next.state = 'disabled'; else if (next.state === 'disabled') next.state = 'unknown'; }
    const saved = this.save(next);
    if (account.state === 'disabled' && saved.enabled) void this.monitor.checkNow(id); // 'unknown' until the check answers – Settings says "Checking…"
    return saved;
  }
  replaceKey(id: string, apiKey: string): Promise<Account> { return newKey({ env: this.env(), secrets: this.deps.secrets, file: this.file, get: (x) => this.require(x), save: (a) => this.save(a), check: (x) => void this.monitor.checkNow(x) }, id, apiKey); } // 24.4.82

  /**
   * Starts the official sign-in under the account's home (Codex/Claude/Gemini CLI open the browser, Copilot CLI/Kimi Code/Grok Build a terminal).
   * `page` (B-051 L4, only for the person's own UI – accounts.login/add): also the sign-in page the CLI printed. Agent tools
   * never ask for it: their output is stored with the run, and the page must stay in memory.
   * B-091, 2.1.110 `away`: the person started it on their phone and finishes it there, with every plan (sign-in-flows.ts).
   */
  async login(id: string, options: SignInOptions = {}): Promise<SignInStart> {
    const account = await this.homes.forSignIn(this.require(id));
    return AcpPlans.handles(account.provider) ? await this.acp.login(account, options) : await this.signIns.login(account, options.page === true, options.away === true, options.fresh === true, { returns: options.returns, inside: options.inside, device: options.device });
  }

  /** The account before a linked PC's other sign-in goes into its home: never one another person may run too (cli-homes.ts), nor, with `other`, the one it has now. */
  forSignIn(id: string, other?: { home?: string }): Promise<Account> { return other ? this.homes.leave(this.require(id), true, other.home) : this.homes.forSignIn(this.require(id), true); }

  /** What a phone answers its away sign-in with (B-091 the page's code, 2.1.110 the page's own answer), and the one it still has to; ok = signed in. */
  async loginCode(id: string, code: string, device?: string): Promise<{ ok: boolean }> { this.require(id); return this.signIns.code(id, code, device); }
  async loginReturn(id: string, query: string, device?: string): Promise<{ ok: boolean }> { this.require(id); return this.signIns.returned(id, query, device); }
  pendingLogin(device: string): ({ id: string; url: string } & AwaySignIn) | undefined { return this.signIns.pending(device); }
  async cancelLogin(id: string, device?: string): Promise<{ ended: boolean }> { this.require(id); return this.signIns.leave(id, device); } // 3.1.93: that sheet was closed; the account stays

  /**
   * Signs out through the CLI (Codex, Claude Code), or without it here (sign-in.ts); ACP plans have none Workforce could start. A home of its own is the
   * login's on this PC, so this signs it out for every company using it; it stays signed out: no login from a linked PC comes back.
   * One another person may run too, or that may be another plan's, stays signed in: only this company's account leaves it, for a home of its own.
   * The row keeps its address and tier (28.12.2026): a nameless one stayed on every PC, and its Remove did not reach them all (removed-logins.ts note).
   */
  async logout(id: string): Promise<void> {
    let account = this.require(id);
    if (AcpPlans.handles(account.provider)) this.acp.logout(account);
    this.signingOut.add(id); // a check meanwhile sees the CLI signed out: the person's own, no sign-in work (check)
    try {
      if (this.homes.isAnothers(account)) account = await this.homes.leave(account);
      else if (await this.signIns.logout(account) === 'window') return;
      signedOut.mark(this.deps.db, account, this.now());
      this.save({ ...this.require(id), state: 'needs_login', limits: undefined });
    } finally { this.signingOut.delete(id); }
  }

  /**
   * Drops this company's row; a plan's home stays – it is the login's, which other companies on this PC may use (it is
   * dismissed here). `synced`: a linked PC took the account back, so the dismissal stays this PC's own. `everywhere`: the
   * person removed their plan – every company and PC of theirs drops it, and its sign-ins there end (removed-logins.ts).
   */
  async remove(id: string, options: { synced?: boolean; everywhere?: boolean } = {}): Promise<void> {
    const account = this.require(id);
    if (this.file?.has(id)) { this.file.remove(id); return; } // the file's sync takes the account out; its key stays in the catalog
    const everywhere = options.everywhere === true && this.removed.note(account); // first: when that cannot be kept, nothing is removed
    const ended = this.signIns.cancel(id); if (!options.synced) await ended; // a synced one goes within the sync's own write (apply.ts), else its line would say this PC removed it
    // the account's own typed key goes with it; a catalog entry it only names (a handle) stays the person's
    if (account.secretId && !handleId(account.secretId)) { try { this.deps.secrets.remove(account.secretId); } catch { /* already gone */ } }
    if (options.synced && account.home) { // first, and whether or not its files can go (devices/sync/login-cleanup.ts)
      try { withdrawHome(this.deps.app, this.homes.itself(account).home!); } catch (error) { this.deps.log?.warn('withdrawn sign-in not recorded', { id, error: String(error) }); }
    }
    this.forget(account, options);
    await (everywhere ? this.removed.spread([account]).then(() => void this.otherPcs?.tellRemoved()) : ended);
  }

  /** `twinOf`: the row that stays for this login (twins.ts) – no linked PC loses its row. */
  private forget(account: Account, { twinOf, synced }: { twinOf?: string; synced?: boolean } = {}): void {
    this.resets.forget(account.id); if (synced) this.removed.taken(account); // before the row goes: it still says which home it ran on
    this.repo.remove(account.id); if (!synced && !twinOf) noteRemoved(this.deps, account.id);
    // detection must not add it back; a twin's login is the kept row's
    this.dismissed.addAccount(this.homes.itself(account), twinOf ? undefined : { who: () => planWho(account, this.env(), this.deps.homeDir), everywhere: !synced });
    this.deps.bus.emit('account.removed', { id: account.id, ...(twinOf ? { twinOf } : {}) });
  }

  /** AF-024 (Autark-Plus #24): answers once the CLI is there; the rescan (every CLI's status and ACP start) runs behind it. */
  async install(provider: InstallableCli | PhoneCli, options?: { newest?: boolean }): Promise<void> { await this.installs.ensure(provider, options); }
  newer(provider: PhoneCli): Promise<boolean> { return this.installs.newer(provider); }

  useReset(id: string, creditId?: string): Promise<ResetOutcome> { return this.resets.use(id, creditId); }

  test(input: EndpointTestInput, as?: string): Promise<EndpointTestResult> {
    return testEndpoint(input, { engine: (id) => this.deps.engines().get(id), keys: this.testKeys, secrets: this.deps.secrets, now: () => this.now(), demo: this.deps.demo, chatModel: this.deps.chatModel }, as);
  }

  candidates(engine: EngineId, model?: string): Account[] {
    return selectCandidates(this.repo.list(), engine, this.now(), model);
  }

  markLimited(id: string, until: number, limits?: AccountLimits): void { this.reports.limited(id, until, limits); }
  markUnavailable(id: string, state: 'needs_login' | 'key_refused' | 'error' | 'unreachable'): boolean { return this.reports.unavailable(id, state); }
  setHold(id: string, hold?: AccountHold): boolean { return this.reports.hold(id, hold); }
  updateLimits(id: string, limits: AccountLimits, source?: Pick<Account, 'provider' | 'home'>): void { this.reports.limits(id, limits, source); }

  /**
   * Runs the engine's official status check and stores what it read (check-result.ts). `background` (the monitor): a
   * check that failed changes no state, except for what is certain; `details`: Codex reads its banked resets' credit
   * details too (else the count, monitor.ts).
   * An environment key that is not set is 'needs_login'; a set one without an engine (model data) is 'ok'.
   */
  async check(id: string, background = false, details = false): Promise<Account> {
    const account = this.require(id);
    const env = account.auth === 'env' && account.enabled ? envKey(account, this.env()) !== undefined : undefined;
    if (env === false) return this.save({ ...account, state: 'needs_login', checkMessage: KEY_GONE, checkedAt: this.now() });
    const engine = this.deps.demo && account.provider === 'compatible' ? 'fake' : engineFor(account.provider);
    const mediaKey = account.enabled && account.auth === 'api_key' && Boolean(account.secretId) && MEDIA_ONLY_PROVIDERS.includes(account.provider); // B-058: no engine
    if (mediaKey) { // B-058 i1: one free authenticated GET of the provider (media/providers/key-check.ts); unknown keeps a rejected key rejected, else 'ok'
      const state = await mediaKeyState(account, () => this.deps.secrets.read(vaultId(account.secretId!)), this.deps.detectDeps?.fetch);
      const fresh = this.require(id);
      return this.disposed ? fresh : this.save({ ...fresh, state: fresh.enabled ? state : 'disabled', checkedAt: this.now() });
    }
    // no engine: a set environment key, or a decision connection (accounts.try asks it one question), reads as connected
    if (!engine) return env || (account.provider === DECISION_PROVIDER && account.enabled) ? this.save({ ...account, state: 'ok', checkedAt: this.now() }) : account;
    const result = await this.deps.engines().get(engine).checkAccount(account, { details, background });
    if (this.disposed) return account; // shutdown: a check whose process was stopped stores nothing
    const fresh = this.require(id);
    if (movedCodexHome(account, fresh)) return fresh;
    this.retaking.delete(id);
    if (result.state === 'needs_login' && this.retake(fresh)) return fresh; // the default home's newer login, checked next
    this.installs.follow(fresh, result);
    const next = this.readings.after(fresh, result.missing && signedOut.has(this.deps.db, fresh) ? { ...result, state: 'needs_login' } : result, background, this.now()); // no program here to say it: the person's sign-out stands
    if (!next) return fresh;
    const saved = this.save(next);
    if (result.state === 'ok') signedOut.clear(this.deps.db, saved); // a login works here again: the sign-out mark ends
    // B-091: a plan that worked and is signed out now – the sign-in work, like a turn that met the sign-out (failure.ts);
    // not when the person signed it out (here, or in another company using the same home)
    const usable = fresh.state === 'ok' || fresh.state === 'cooling';
    const unexpected = !this.signingOut.has(id) && !signedOut.has(this.deps.db, saved);
    if (usable && saved.state === 'needs_login' && saved.auth === 'cli' && isPlanProvider(saved.provider) && unexpected) reportSignedOut({ accounts: this }, saved);
    return saved;
  }

  /** A found Codex login whose copy is signed out takes the default home's newer one (cli-homes.ts retake), and its check is asked for – never after the person signed out here. */
  private retake(account: Account): boolean {
    if (this.signingOut.has(account.id) || signedOut.has(this.deps.db, account) || !this.homes.retake(account)) return false;
    this.retaking.add(account.id);
    void this.monitor.checkNow(account.id);
    return true;
  }

  /** A check in the monitor's queue whose result shows – a login that arrived from a linked PC (devices/sync/kinds/logins.ts). */
  checkNow(id: string): Promise<void> { return this.monitor.checkNow(id); }
  reading(id: string): boolean { return this.monitor.reading(id); }

  /** Quota summaries; explicit refresh and activity share the automatic provider cadence (a window brought to the front is the person back: the working cadence, also while no turn runs). */
  async usage(refresh = false): Promise<UsageSummary[]> {
    if (refresh) await this.monitor.refreshAll();
    else this.monitor.activity(true);
    return this.monitor.publish(); // sent too when it is new: no window holds an answer the others never got
  }

  /** In-process only (HTTP engines, model data): the vault's key, or the environment variable's value at this moment. */
  async apiKey(id: string): Promise<string | undefined> {
    const tested = this.testKeys.get(id);
    if (tested !== undefined) return tested;
    const account = this.repo.get(id);
    if (account?.auth === 'env') return envKey(account, this.env());
    if (!account?.secretId) return undefined;
    return this.deps.secrets.read(vaultId(account.secretId));
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.acp.dispose();
    await this.signIns.dispose();
  }
}
