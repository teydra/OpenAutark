// Detection → accounts (split from service.ts): the cached DetectionReport (one scan at a time;
// dismissed entries marked; one that could not tell an installed CLI's login is scanned again on the
// next detect), what a scan found – running local servers become 'detected' accounts unless the person removed them
// (dismissed.ts) –, the checks a scan triggers, and the consent for a plan login.
// 17.11.2026 (Konrad task_bgykyzcx, after the owner's own Codex login on this PC was adopted at once and shared to every PC of
// the company): a plan login – one in a CLI's default home on this PC, or one another company on this PC made (its home in the
// PC's logins folder, cli-homes.ts sharedLogins) – is only OFFERED (DetectionReport.found); no account row exists, so nothing
// uses it and nothing syncs it, until the person says "Use" (useFound – the Codex login then runs on a copy in a home of its
// own, cli-homes.ts found, as before) or "Not here" (declineFound = the dismissal "Add again" undoes). Accounts that exist stay.
// 22.12.2026 (2.1.164): the logins the person's other PCs offer this company stand there too (remote/plan-offers.ts). "Use" of
// one is done by the PC that holds it; its row and login arrive like any plan of the company, and this waits for the row.
// 28.12.2026: in a company whose first run is open, the logins its user runs in their other companies on this PC come without
// that click (bring, user-plans.ts): they said it there, and a new company without plans made them sign in to each one again.
// So do those on their other devices of the same My ID (bringOwn); in their other companies here "Use" brings one, with no sign-in
// (remote/own-logins.ts). Where a login cannot travel (providerSignIn), Use is an ordinary sign-in in ModelSetup.
// Owns: the report cache, the offers and the consent steps. Never: scans itself (detect.ts), signs in or deletes, reads a token.

import { KEY_GONE, foundHere, planLogin, PROVIDER_NAMES, type Account, type DetectionReport, type FoundLogin, type NotMyPc, type ProviderId } from '../../shared/model/providers.ts';
import { isPlanProvider } from '../../shared/model/plan-roles.ts';
import { WorkforceError } from '../../shared/errors.ts';
import path from 'node:path';
import type { Logger } from '../contracts.ts';
import type { AccountRepo } from './repo.ts';
import { homeLoginKey, loginKey, serverKey, whoseKey, type DismissedLogins } from './dismissed.ts';
import { envKey } from './env-keys.ts';
import { endpointFor } from '../engines/http/common.ts';
import { loginUnknown } from './detect.ts';
import { loginFiles, oneLogin, sameEmail, type SharedLogin } from './cli-homes.ts';
import { defaultKey, homeKey } from './company-homes.ts';

/** Providers whose logins live in a CLI home (default or <accounts>/<provider>/<id>; Antigravity and Copilot CLI only one per PC). */
export const CLI_PROVIDERS: ReadonlySet<ProviderId> = new Set<ProviderId>(['codex', 'claude', 'gemini-cli', 'antigravity', 'copilot', 'kimi-cli', 'grok-cli']);

export interface AdoptionDeps {
  repo: AccountRepo;
  dismissed: DismissedLogins;
  /** Stores and announces an account (AccountService). */
  save(account: Account): Account;
  /** A new account row with the service's defaults (label, priority, id). */
  blank(provider: ProviderId, patch: Partial<Account>): Account;
  /** A found login as its account (cli-homes.ts CliHomes.found: Codex in a home of its own with a copy of the login). */
  found(account: Account): Account;
  /** This PC's plan logins in its logins folder, whichever company made them (cli-homes.ts sharedLogins). */
  shared(): SharedLogin[];
  /** Whether the login in this CLI's default home is this person's (home-access.ts ownsDefault). */
  ownsDefault(provider: ProviderId): boolean;
  /** The person said "Use" to the login in this home (none: the CLI's default one): recorded as theirs (home-access.ts). */
  taken(login: Pick<Account, 'provider' | 'home'>): void;
  log?: Logger;
  /** Whose login a home holds (cli-homes.ts whoseLogin), and the address and workspace of a CLI's default one (defaultLogin). */
  whose(provider: ProviderId, home: string): string | undefined;
  defaultLogin(provider: ProviderId): { email?: string; who?: string };
  /** One check in the account monitor's serial queue. */
  checkOnce(id: string): void;
  scan(): Promise<DetectionReport>;
  /** The scan's look at the local servers alone (detect.ts probeLocal). */
  servers?(): Promise<DetectionReport['localServers']>;
  /** Has an installed CLI of this report left or moved since its scan (detect.ts programsChanged – the periodic check's own lookup, no login round trip). */
  programsChanged(report: DetectionReport): Promise<boolean>;
  env(): NodeJS.ProcessEnv;
  now(): number;
  /** Demo/test mode: an empty report – real logins are never detected. */
  demo?: boolean;
  /** The person's other PCs in this company, once the devices are there (remote/plan-offers.ts). */
  otherPcs?(): OtherPcs | undefined;
  /** The homes (homeKey, defaultKey) of the plans a new company starts with (user-plans.ts); may throw while another company cannot be read. */
  bring?(): ReadonlySet<string>;
  /** Whether this company still starts and so takes its user's plans by itself (user-plans.ts). */
  starts?(): boolean;
  /** How long "Use" waits for the row of a plan another PC made, and a new company for the plans of its user (tests shorten it). */
  arriveMs?: number;
}

/** A plan login a PC could offer this company, and whose it is (cli-homes.ts whoseLogin). */
export type OwnOffer = Pick<FoundLogin, 'key' | 'provider' | 'email' | 'company' | 'declined'> & { where: 'this-pc' | 'other-company'; who?: string; resumedAfter?: number; travels?: true };
/** One of this PC's own with the homes that hold it (company-homes.ts homeKey, defaultKey): they stay on this PC. */
export interface HomeOffer extends OwnOffer { homes: string[] }
/** One that another PC of this person offers; `key` is that PC's own. */
export interface DeviceOffer extends OwnOffer { device: string; name: string; on: boolean; providerSignIn?: true }
export interface OtherPcs {
  /** Throws where this company gets no offers of other PCs: on a member's PC. */
  open(): void;
  refresh(): Promise<void>;
  list(): DeviceOffer[];
  /** "Use" at the PC that holds it, for its user alone or for everyone in the company; the id its row will have here. */
  use(offer: Pick<DeviceOffer, 'device' | 'key'>, everyone: boolean): Promise<string>;
  /** The PCs in their devices that the person said are not theirs. */
  notMine(): NotMyPc[];
  /** Tells them which plans the person removed, those that have not heard it. */
  tellRemoved(): Promise<void>;
}

const ARRIVE_MS = 20_000;
const BRING_MS = 8_000;
const LOOK_MS = 200;
// For My ID, device is already an opaque reference to this exact offer. The key of a home outside
// this company must not go into the company's "Not here" list.
const overMyId = (offer: DeviceOffer): boolean => offer.device.startsWith('own:');
const keyFrom = (offer: DeviceOffer): string => overMyId(offer) ? `device:${offer.device}` : `device:${offer.device}:${offer.key}`;
const tail = (key: string): string => key.slice(key.indexOf(':') + 1);

/** 11.12.2026 (review of #676): the same server whether an account saved it as a root (before 0.3.55) or as root + /v1 – both read through endpointFor. */
export function sameServer(account: Pick<Account, 'provider' | 'baseUrl'>, server: { provider: Account['provider']; baseUrl: string }): boolean {
  if (account.baseUrl === server.baseUrl) return true;
  try { return endpointFor(account) === endpointFor(server); } catch { return false; }
}

/** Only offer crosses the RPC boundary. Use resolves its current home again on this PC. */
interface Candidate { offer: FoundLogin; who?: string; login?: SharedLogin; keys: string[]; homes: string[]; from?: DeviceOffer }

export class Adoption {
  private readonly deps: AdoptionDeps;
  private report: DetectionReport | undefined;
  private detecting: Promise<DetectionReport> | undefined;
  /** Offers of other PCs used from here, and the account each became. */
  private readonly brought = new Map<string, string>();

  constructor(deps: AdoptionDeps) { this.deps = deps; }

  /** The last scan's report (no scan), dismissed logins and servers marked like detect(); undefined before the first. */
  cached(): DetectionReport | undefined { return this.report && this.view(this.report); }

  /** The report as readers get it: dismissed entries marked and the plan logins on offer now (computed per read: a click changes them). */
  private view(report: DetectionReport): DetectionReport {
    const notMine = this.deps.demo ? [] : this.deps.otherPcs?.()?.notMine() ?? [];
    return { ...this.deps.dismissed.mark(report), found: this.offers(report).map(({ offer }) => offer), ...(notMine.length ? { notMine } : {}) };
  }

  /**
   * The cached report (a new scan when forced, none yet, or the last one could not tell an installed
   * CLI's login – detect.ts loginUnknown, e.g. a status command that timed out – or an installed CLI is gone or moved –
   * programsChanged), dismissed logins and servers marked.
   */
  async detect(force: boolean): Promise<DetectionReport> {
    const [report] = await Promise.all([this.scan(force), this.deps.demo ? undefined : this.deps.otherPcs?.()?.refresh()]);
    this.bring(report);
    await this.bringOwn(report);
    return this.view(report);
  }

  /**
   * 01.01.2027 (3.1.125): only this PC's local servers again, without the programs and logins – cheap enough for an open
   * model page to ask every few seconds, so an Ollama started after Autark shows up by itself. An account that failed is
   * checked again once its server is back or got its first model.
   */
  async servers(): Promise<DetectionReport> {
    if (!this.report || this.detecting || this.deps.demo || !this.deps.servers) return this.detect(false);
    const localServers = await this.deps.servers();
    const before = new Set(this.report.localServers.filter((server) => server.models.length).map((server) => serverKey(server.provider, server.baseUrl)));
    this.report = { ...this.report, localServers };
    this.adoptServers(localServers);
    const ready = localServers.filter((server) => server.models.length && !before.has(serverKey(server.provider, server.baseUrl)));
    for (const account of this.deps.repo.list()) {
      if (!account.enabled || (account.state !== 'error' && account.state !== 'unreachable')) continue;
      if (ready.some((server) => server.provider === account.provider && sameServer(account, server))) this.deps.checkOnce(account.id);
    }
    return this.view(this.report);
  }

  /** The same for the logins on their other devices. What takes longer than a look may wait comes after it, and stays an offer once the company is set up. */
  private async bringOwn(report: DetectionReport): Promise<void> {
    if (this.deps.demo || !this.deps.starts?.()) return;
    const items = this.offers(report).filter(({ offer, from }) => from && overMyId(from) && !offer.providerSignIn && !offer.off && !offer.declined);
    if (!items.length) return;
    const all = Promise.all(items.map(async ({ offer, from }) => {
      try {
        const login = await this.arrived(from!);
        const now = this.offers(report).filter((item) => item.offer.key === offer.key || item.login?.id === login.id);
        if (now.length && !now.some((item) => item.offer.declined) && this.deps.starts?.()) this.brought.set(offer.key, this.takeShared(login).id);
      } catch (error) { this.deps.log?.warn('a plan of the user was not brought', { error: String(error) }); }
    }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([all, new Promise<void>((resolve) => { timer = setTimeout(resolve, this.deps.arriveMs ?? BRING_MS); })]);
    clearTimeout(timer);
  }

  /** The login of an offer over My ID, in its home on this PC. */
  private async arrived(from: DeviceOffer): Promise<SharedLogin> {
    const id = await this.deps.otherPcs!()!.use(from, false);
    const login = this.deps.shared().find((one) => one.id === id && one.provider === from.provider);
    if (!login) throw new WorkforceError('unavailable', `The plan did not arrive from ${from.name}. Try again.`);
    return login;
  }

  /** A new company starts with its user's plans: what "Use" does, for each login they run in another company here. One that fails stays an offer. */
  private bring(report: DetectionReport): void {
    const failed = (error: unknown): void => this.deps.log?.warn('a plan of the user was not brought', { error: String(error) });
    try {
      const homes = this.deps.bring?.();
      if (!homes?.size) return;
      for (const { offer, homes: at } of this.here(report)) {
        const home = offer.declined ? undefined : at.find((key) => homes.has(key)); // the very home they use, not another copy of that login
        if (home === undefined) continue;
        const login = this.deps.shared().find((shared) => homeKey(shared.home) === home);
        try {
          if (login) this.takeShared(login);
          else if (home === defaultKey(offer.provider)) this.takeDefault(offer.provider);
        } catch (error) { failed(error); }
      }
    } catch (error) { failed(error); }
  }

  /** This PC's own offers, for the person's other PCs in this company: never one it only heard of, or whose login is no file here and so cannot travel. */
  async own(): Promise<HomeOffer[]> {
    return this.here(await this.scan(false)).filter(({ offer }) => loginFiles(offer.provider).length > 0).map(({ offer, who, homes }) => ({
      homes, key: offer.key, provider: offer.provider, where: offer.where === 'this-pc' ? 'this-pc' : 'other-company',
      ...(offer.email ? { email: offer.email } : {}), ...(who ? { who } : {}), ...(offer.company ? { company: offer.company } : {}), ...(offer.declined ? { declined: true as const } : {}),
    }));
  }

  private async scan(force: boolean): Promise<DetectionReport> {
    if (this.report && !force && !loginUnknown(this.report) && !(await this.deps.programsChanged(this.report))) return this.report; // 11.12.2026: a program removed meanwhile is not shown installed
    if (this.deps.demo) return (this.report = { clis: [], localServers: [], envKeys: [], found: [], checkedAt: this.deps.now() });
    if (!this.detecting) {
      this.detecting = this.deps.scan()
        .then((report) => { this.report = report; this.adopt(report); return report; })
        .finally(() => { this.detecting = undefined; });
    }
    return this.detecting;
  }

  /**
   * Creates 'detected' accounts for running local servers (idempotent), except dismissed ones – a plan login is only offered
   * (`offers`), the person's word makes it an account (in a new company the one they gave in another: `bring`). One check each (the monitor's queue): a detected login whose
   * sign-in changed outside Workforce (signed out → needs_login), an 'error' account whose CLI is
   * installed again and an environment key that is set again; a key that is gone is 'needs_login'.
   */
  adopt(report: DetectionReport): void {
    const existing = this.deps.repo.list();
    for (const cli of report.clis) {
      if (!CLI_PROVIDERS.has(cli.provider as ProviderId)) continue;
      const provider = cli.provider as ProviderId;
      const own = existing.find((a) => a.provider === provider && foundHere(a));
      const signInChanged = own?.enabled && cli.loggedIn !== undefined && cli.loggedIn === (own.state === 'needs_login');
      if (own && signInChanged) this.deps.checkOnce(own.id);
    }
    this.adoptServers(report.localServers);
    const installed = new Set<string>(report.clis.filter((cli) => cli.path).map((cli) => cli.provider)); // a CLI missing at a failed turn may be back
    for (const account of existing.filter((a) => a.state === 'error' && a.enabled && installed.has(a.provider))) this.deps.checkOnce(account.id);
    for (const account of existing.filter((a) => a.auth === 'env' && a.enabled)) { // the variable may be gone or back since the last start
      const set = envKey(account, this.deps.env()) !== undefined;
      if (!set && account.state !== 'needs_login') this.deps.save({ ...account, state: 'needs_login', checkMessage: KEY_GONE });
      else if (set && account.state === 'needs_login') this.deps.checkOnce(account.id);
    }
  }

  /** A running server becomes an account once, except a dismissed one. One without a model cannot answer: its check says so. */
  private adoptServers(servers: DetectionReport['localServers']): void {
    const existing = this.deps.repo.list();
    const gone = new Set(this.deps.dismissed.list());
    for (const server of servers) {
      if (gone.has(serverKey(server.provider, server.baseUrl)) || existing.some((a) => a.provider === server.provider && sameServer(a, server))) continue;
      const account = this.deps.save(this.deps.blank(server.provider, { auth: 'local', baseUrl: server.baseUrl, state: 'ok', detected: true }));
      if (!server.models.length) this.deps.checkOnce(account.id);
    }
  }

  /** Whether a plan of this company runs on this login. */
  private used(rows: Account[], provider: ProviderId, email?: string, who?: string): boolean {
    return rows.some((a) => a.provider === provider && a.auth === 'cli' && sameEmail(a.email, email)
      && oneLogin(a.home ? this.deps.whose(provider, a.home) : this.deps.defaultLogin(provider).who, who));
  }

  /**
   * This PC's offers, then those of the person's other PCs for logins neither used nor found here. None whose login is no file on
   * this PC (it could not arrive), or with an address used here, on the company route. For a My ID offer
   * compare workspaces, not the name of a folder on an unrelated PC.
   */
  private offers(report: DetectionReport): Candidate[] {
    const out = this.here(report);
    if (this.deps.demo) return out;
    const rows = this.deps.repo.list();
    const gone = new Set(this.deps.dismissed.list());
    for (const from of this.deps.otherPcs?.()?.list() ?? []) {
      const { provider, email, who } = from;
      if (!overMyId(from)) {
        if (!loginFiles(provider).length || rows.some((a) => a.provider === provider && a.auth === 'cli' && sameEmail(a.email, email))) continue;
        const id = tail(from.key);
        if (rows.some((a) => a.id === id || (a.home !== undefined && path.basename(a.home) === id))) continue;
      }
      if (this.used(rows, provider, email, who)) continue;
      if (out.some((item) => item.offer.provider === provider && sameEmail(item.offer.email, email) && oneLogin(item.who, who))) continue;
      const key = keyFrom(from);
      if (rows.some((a) => a.id === this.brought.get(key) && !(a.email && email))) continue; // a login may name no address; two that do are told apart above, as its home there may be signed in to another account since
      const declined = from.declined || gone.has(key) || (email && this.deps.dismissed.hasLogin(provider, email, who));
      out.push({ offer: {
        key, provider, where: 'other-device', device: from.name, ...(from.where === 'this-pc' ? { cli: true as const } : from.company ? { company: from.company } : {}),
        ...(email ? { email } : {}), ...(declined ? { declined: true as const } : {}), ...(from.providerSignIn ? { providerSignIn: true as const } : from.on ? {} : { off: true as const }),
      }, ...(who ? { who } : {}), keys: [key], homes: [], from });
    }
    return out;
  }

  /** One offer per login, not per folder: prefer a shared home over a second copy in a CLI's default folder. */
  private here(report: DetectionReport): Candidate[] {
    if (this.deps.demo) return [];
    const rows = this.deps.repo.list();
    const gone = new Set(this.deps.dismissed.list());
    const out: Candidate[] = [];
    const add = (provider: ProviderId, email?: string, who?: string, login?: SharedLogin) => {
      if (this.used(rows, provider, email, who)) return;
      const key = login ? homeLoginKey(provider, login.home) : loginKey(provider);
      const declined = gone.has(key) || (email && this.deps.dismissed.hasLogin(provider, email, who));
      const offer: FoundLogin = { key, provider, where: login ? 'other-company' : 'this-pc' };
      if (email) offer.email = email;
      if (login?.company) offer.company = login.company;
      if (declined) offer.declined = true;
      const same = out.find((item) => item.offer.provider === provider && sameEmail(item.offer.email, email) && oneLogin(item.who, who));
      const home = login ? homeKey(login.home) : defaultKey(provider);
      if (!same) { out.push({ offer, who, login, keys: [key], homes: [home] }); return; }
      same.keys.push(key);
      if (declined) same.offer.declined = true;
      // The first home must always be the one Use will take, not another copy at the same address.
      if (login && gone.has(key) && !gone.has(same.offer.key)) {
        same.homes.unshift(home);
        Object.assign(same, { offer, who, login });
      } else same.homes.push(home);
    };
    for (const login of this.deps.shared()) {
      if (login.signedIn === false || rows.some((a) => a.id === login.id || (a.home && homeKey(a.home) === homeKey(login.home)))) continue;
      add(login.provider, login.email, this.deps.whose(login.provider, login.home), login);
    }
    for (const cli of report.clis) {
      const provider = cli.provider;
      if (!CLI_PROVIDERS.has(provider) || !planLogin(cli) || rows.some((a) => a.provider === provider && foundHere(a)) || !this.deps.ownsDefault(provider)) continue;
      const { email, who } = this.deps.defaultLogin(provider);
      add(provider, email, who);
    }
    return out;
  }

  private async find(key: string) {
    return this.offers(await this.scan(false)).find((item) => item.offer.key === key);
  }

  /**
   * "Use": the offered login becomes an account here – a default-home one switched on and checked (a Codex login on a copy in a
   * home of its own), another company's one on its home, switched on and checked – one login, one home, every company.
   * A declined offer works too (the person changed their mind). Idempotent: a second click returns the account.
   * Another PC's (`device:…`) is made there, `everyone` with it: its row may come later than this waits. Over My ID the login itself comes.
   */
  async useFound(key: string, everyone = false): Promise<Account> {
    const item = await this.find(key);
    if (item?.from?.providerSignIn) throw new WorkforceError('unavailable', 'Sign in with the provider on this PC to use that plan.');
    if (item?.from) return this.takeFrom(item, item.from, everyone);
    if (!item) {
      const brought = this.deps.repo.get(this.brought.get(key) ?? '');
      if (brought) return brought;
      const existing = this.deps.repo.list().find((a) => a.provider === key.split(':')[0] && (key.endsWith(':default') ? foundHere(a) : a.home !== undefined && path.basename(a.home) === key.slice(key.indexOf(':') + 1)));
      if (existing) return existing; // the same click came twice
      if (key.startsWith('device:')) this.deps.otherPcs?.()?.open();
      throw new WorkforceError('not_found', 'That sign-in is not offered any more.');
    }
    const { offer, login, who } = item;
    const added = login ? this.takeShared(login) : this.takeDefault(offer.provider);
    for (const alias of item.keys) this.deps.dismissed.delete(alias);
    if (offer.email) this.deps.dismissed.deleteLogin(offer.provider, offer.email, who);
    return added;
  }

  /** "Not here": the offered login is dismissed in this company, on all its PCs (it stays on the PC; "Add again" or a later "Use" brings it back). */
  async declineFound(key: string): Promise<void> {
    const item = await this.find(key);
    if (!item) throw new WorkforceError('not_found', 'That sign-in is not offered any more.');
    const { offer, who } = item;
    this.deps.dismissed.add(key, true); // the person's word for the company: every PC hears it (settings.preferences.declinedLogins)
    if (offer.email) this.deps.dismissed.add(whoseKey(offer.provider, offer.email, who), true);
  }

  /** A login another PC holds: that PC makes the account, whose row comes here with the company's sync. */
  private async takeFrom(item: Candidate, from: DeviceOffer, everyone: boolean): Promise<Account> {
    const own = overMyId(from) ? await this.arrived(from) : undefined;
    const id = own ? this.takeShared(own).id : await this.deps.otherPcs!()!.use(from, everyone);
    for (const alias of item.keys) this.deps.dismissed.delete(alias);
    if (from.email) this.deps.dismissed.deleteLogin(from.provider, from.email, item.who);
    for (let left = Math.ceil((this.deps.arriveMs ?? ARRIVE_MS) / LOOK_MS); ; left--) {
      const row = this.deps.repo.get(id);
      if (row) { this.brought.set(item.offer.key, id); return row; }
      if (left <= 0) throw new WorkforceError('unavailable', `The plan is on its way from ${from.name}. It appears here in a moment.`);
      await new Promise<void>((resolve) => { setTimeout(resolve, LOOK_MS); });
    }
  }

  /** Whose login it is gets recorded before its account exists. When that fails nothing is added, and the person hears what to do. */
  private record(login: Pick<Account, 'provider' | 'home'>): void {
    try { this.deps.taken(login); } catch (error) {
      this.deps.log?.warn('found sign-in not recorded', { provider: login.provider, error: String(error) });
      throw new WorkforceError('unavailable', `The ${PROVIDER_NAMES[login.provider]} sign-in was not added, because Autark could not save on this PC whose it is. Try again in a moment. If it happens again, check that the disk has free space and restart Autark.`, { cause: error });
    }
  }

  /** The default-home login as an account (the Codex one on a copy in a home of its own); the one that exists when there is one. */
  private takeDefault(provider: ProviderId): Account {
    const own = this.deps.repo.list().find((a) => a.provider === provider && foundHere(a));
    if (own) return own;
    if (!this.deps.ownsDefault(provider)) throw new WorkforceError('not_found', `The ${PROVIDER_NAMES[provider]} sign-in on this PC may be another person's. Add the plan and sign in to it yourself.`);
    this.record({ provider });
    const adopted = this.deps.save(this.deps.found(this.deps.blank(provider, { auth: 'cli', state: 'ok', detected: true })));
    if (isPlanProvider(provider)) this.deps.checkOnce(adopted.id);
    return adopted;
  }

  /** Another company's plan login on this PC as an account here (its id the home's folder name), switched on, then checked. */
  private takeShared(login: SharedLogin): Account {
    const rows = this.deps.repo.list();
    const existing = rows.find((a) => a.id === login.id || (a.home && homeKey(a.home) === homeKey(login.home)));
    if (existing) return existing;
    const same = rows.filter((a) => a.provider === login.provider).length;
    const label = PROVIDER_NAMES[login.provider]!;
    this.record(login);
    const adopted = this.deps.save({ ...this.deps.blank(login.provider, { auth: 'cli', state: 'unknown', home: login.home, label: same ? `${label} ${same + 1}` : label, ...(login.email ? { email: login.email } : {}) }), id: login.id });
    this.deps.checkOnce(adopted.id);
    return adopted;
  }

  /** "Add again": the dismissed default-home login becomes an account again if this PC still has it (the person's click). */
  async addAgain(provider: ProviderId, label: string): Promise<Account> {
    if (!CLI_PROVIDERS.has(provider)) throw new WorkforceError('bad_request', 'Only a sign-in found on this PC can be added again.');
    const { email, who } = this.deps.defaultLogin(provider);
    const signedIn = (report: DetectionReport | undefined) => report?.clis.some((cli) => cli.provider === provider && planLogin(cli)) === true;
    const report = signedIn(this.report) ? this.report! : await this.detect(true);
    if (!signedIn(report)) throw new WorkforceError('not_found', `No ${label} sign-in was found on this PC.`);
    const added = this.takeDefault(provider);
    this.deps.dismissed.delete(loginKey(provider));
    if (email) this.deps.dismissed.deleteLogin(provider, email, who);
    return added;
  }
}
