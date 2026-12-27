// The plans a person removed (CEO 23.12.2026: "wenn ich's entferne, dann wird's vom User entfernt … und wenn ich's disable,
// dann wird's nur für die Company disabled"). A plan is its person's, not a company's: their Remove is kept in this PC's
// record of persons (root/home-owners.ts) and every company of theirs drops it – here at once when it runs, else at its
// next start – and so do their other PCs once they hear of it (remote/plan-offers.ts plans.removed).
// What is kept is a key and a time, no address and no login: whose login it is (dismissed.ts whoseKey), or its folder's
// name where the CLI tells no address. A plan added after that time is a new one and stays. So does the second of two plans
// at one address (the person's own and a team's): a removal means the workspace it names. A PC that does not know a login's
// workspace takes it for the removed one only while no second workspace of that address is known where the other side looks.
// A plan that has its home here by its address alone (address-home.ts) names no login: the one in that home may be the person's
// other plan's. Only the folder of its own id means it, here and in its removal, and it leaves a home whose login was removed.
// A plan somebody else brought into the company (devices/sync/employee.ts planFrom) or signed in to (signer.ts) is not this
// person's to remove everywhere.
// Its sign-in here goes at once, only in a home nobody but this person ever used (home-access.ts) and no company added it
// again since – also when its row is gone already, as the sync may bring that first. While it cannot be told who uses the
// home, or a login file cannot be deleted, the removal stays open here and the next look tries again. The home itself
// stays, as it holds the chats' history, and so does a CLI's own sign-in in its default home: that one was made outside Autark.
// Beside this, a removal is told by the plan's id for this company alone (removed-rows.ts). It ends the sign-in here only once the
// sync took the plan's row, and only in a home that no other company here uses, whenever that one added it.
// Owns: which removals this company has applied, and the sign-ins that go with them. Never: removes a row itself (`drop`
// does), touches another company's rows, or a plan of another person.

import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { PROVIDER_NAMES, type Account, type ProviderId } from '../../shared/model/providers.ts';
import type { Db } from '../db/database.ts';
import { severalCeos } from '../company/rules.ts';
import type { Logger } from '../contracts.ts';
import { planFrom } from '../devices/sync/employee.ts';
import { endLogin } from '../devices/sync/login-cleanup.ts';
import { callCompany } from '../root/companies.ts';
import { keepRemoved, removedIn } from '../root/home-owners.ts';
import { bound, owners, recorded, used as wasCompany } from '../root/person.ts';
import { KvRepo } from '../store/kv.ts';
import { loginStores } from '../system/paths.ts';
import { defaultLogin, ownHomes, planWho, readNote, sameEmail, signedOut, storedHomes } from './cli-homes.ts';
import { homeKey, otherCompanies, otherUse } from './company-homes.ts';
import { byAddress } from './address-home.ts';
import { homeLoginKey, loginKey, whoseKey } from './dismissed.ts';
import { exclusiveHome, withdrawHome } from './home-access.ts';
import { RemovedRows, type RemovedRow } from './removed-rows.ts';
import type { AccountServiceDeps } from './service-shape.ts';
import { signedByMe } from './signer.ts';
import { takingOut } from './taking-out.ts';

export type { RemovedRow };
/** One removed plan, as PCs tell each other of it. */
export interface RemovedLogin { key: string; at: number }

const NS = 'accounts';
const APPLIED = 'removed'; // key → the removal's time this company has applied
const DAY = 86_400_000;
const MAX = 200;
const KEY = /^([a-z][a-z-]{0,39}):[\w:.-]{1,150}$/;
type Login = Pick<Account, 'provider' | 'home' | 'email'>;
/** Goes with a removal that names a workspace, from a PC that knows only that one of the address: a login without one is meant too. */
const onlyKey = (provider: ProviderId, email: string): string => `${whoseKey(provider, email)}:only`;

export interface RemovedLoginsDeps {
  db: Db;
  app?: AccountServiceDeps['app'];
  numbers?: AccountServiceDeps['numbers'];
  accounts: string;
  list(): Account[];
  /** Takes the row out of this company, as Remove in this company alone does. */
  drop(id: string): Promise<void>;
  /** Moves the plan to a home of its own with no sign-in in it. */
  move(id: string): Promise<void>;
  env(): NodeJS.ProcessEnv;
  homeDir(): string;
  now(): number;
  log?: Logger;
  /** One call into another company on this PC (root/companies.ts; tests: their own). */
  call?: typeof callCompany;
}

/** What another PC of this person says they removed, as this PC takes it. A default home's key names a login by its PC, so it holds for no other. */
export function removedFrom(value: unknown, now: number): RemovedLogin[] {
  return (Array.isArray(value) ? value : []).slice(-MAX).flatMap((entry) => {
    const { key, at } = (entry ?? {}) as { key?: unknown; at?: unknown };
    const provider = typeof key === 'string' ? KEY.exec(key)?.[1] : undefined;
    if (!provider || !Object.hasOwn(PROVIDER_NAMES, provider) || key === loginKey(provider as ProviderId)) return [];
    return Number.isSafeInteger(at) && (at as number) > 0 ? [{ key: key as string, at: (at as number) > now + DAY ? now : at as number }] : [];
  });
}

export class RemovedLogins {
  private readonly deps: RemovedLoginsDeps;
  private running: Promise<unknown> = Promise.resolve();
  /** The same removals by the plan's id, for this company alone. */
  readonly rows: RemovedRows;
  constructor(deps: RemovedLoginsDeps) {
    this.deps = deps;
    this.rows = new RemovedRows(deps.db, () => deps.now());
  }

  /** The person of this company, where this PC keeps a record of persons. */
  private person(): { app: NonNullable<AccountServiceDeps['app']>; me: string } | undefined {
    const { app } = this.deps;
    if (!app?.companies) return undefined;
    const who = bound(app);
    return who && !who.failed ? { app, me: who.id } : undefined;
  }

  /** Whose login a row runs on: the address it or its home names, and the workspace where one is known here. */
  private login({ provider, home, email }: Login): { email?: string; who?: string } {
    const address = email ?? (home ? readNote(home).email : undefined);
    return { email: address, who: address && planWho({ provider, home, email: address }, this.deps.env(), this.deps.homeDir()) };
  }

  /** The homes Autark made on this PC, whichever company they are for. */
  private made(): Array<Login & { home: string }> {
    return loginStores(this.deps.accounts).flatMap((store) => (Object.keys(PROVIDER_NAMES) as ProviderId[]).filter(ownHomes)
      .flatMap((provider) => storedHomes(store, provider).map(({ home }) => ({ provider, home, email: undefined }))));
  }

  /** No two workspaces of this address are known here: a login that names none is taken for the one plan there is. */
  private single(provider: ProviderId, email: string): boolean {
    const made = this.made().filter(({ home }) => readNote(home).signedOut === undefined);
    const known = [...this.deps.list(), ...made].filter((plan) => plan.provider === provider).map((plan) => this.login(plan));
    return new Set(known.flatMap(({ email: other, who }) => (who && sameEmail(email, other) ? [who] : []))).size < 2;
  }

  /** Whether the removal `key` means this login; with `id`: this plan, whose home here may be by its address alone. */
  private names(key: string, account: Login & { id?: string }): boolean {
    const { provider, home, id } = account;
    if (id !== undefined && byAddress.has(this.deps.db, { id, home })) return key === homeLoginKey(provider, id);
    if (key === (home ? homeLoginKey(provider, home) : loginKey(provider))) return true;
    const { email, who } = this.login(account);
    if (!email) return false;
    return key === whoseKey(provider, email, who) || (who ? key === whoseKey(provider, email) && this.single(provider, email) : key === onlyKey(provider, email));
  }

  /** Whether a plan is this person's to remove everywhere. Two CEOs' PCs do not mark whose plan they bring each other
   * (devices/sync/access.ts), so with several of them a plan whose signer is not known goes from this company only. */
  private hers(app: NonNullable<AccountServiceDeps['app']>, account: Account): boolean {
    const { db, numbers } = this.deps;
    const mine = byAddress.has(db, account) ? undefined : signedByMe(app, account); // who signed in to a home found by address says nothing of this plan
    return !planFrom(db, account.id) && (mine ?? !(numbers && severalCeos(numbers)));
  }

  /**
   * Keeps that the person removed this plan. False: there is nothing of theirs to remove beyond this company – no plan,
   * nobody signed in, or somebody else's. Throws, with nothing removed, when it cannot be kept.
   */
  note(account: Account): boolean {
    if (account.auth !== 'cli' || (account.state === 'needs_login' && !account.email)) return false;
    const itself = byAddress.itself(this.deps.db, account);
    const { email, who } = itself === account ? this.login(account) : {};
    try {
      const person = this.person();
      if (!person || !this.hers(person.app, account)) return false;
      const { provider, home } = itself;
      const keys = !email ? [home ? homeLoginKey(provider, home) : loginKey(provider)]
        : [whoseKey(provider, email, who), ...(who && this.single(provider, email) ? [onlyKey(provider, email)] : [])];
      owners(person.app, (db) => {
        const known = removedIn(db, person.me);
        const at = Math.max(this.deps.now(), account.createdAt, ...keys.map((key) => (known.get(key) ?? 0) + 1));
        keepRemoved(db, person.me, keys.map((key) => [key, at] as const));
      });
      this.say(account.id, Math.max(this.deps.now(), account.createdAt), true);
      return true;
    } catch (error) {
      this.deps.log?.warn('removed plan not recorded', { id: account.id, error: String(error) });
      throw new WorkforceError('unavailable', 'This could not be removed everywhere, so nothing was removed. Try again in a moment.');
    }
  }

  /** That plan is removed from this company as of `at`, and stays so (removed-rows.ts); `clicked`: by the person, just now. */
  private say(id: string, at: number, clicked = false): void {
    try { this.rows[clicked ? 'clicked' : 'say']({ id, at }); } catch (error) { this.deps.log?.warn('removed plan not kept by its id', { id, error: String(error) }); } // its login is
  }

  /** The sync takes this plan from here (service.ts remove: its row goes in the same step). Never throws, as the sync's own write is under way. */
  taken(account: Account): void {
    try {
      const person = this.person();
      if (!person || account.auth !== 'cli' || !account.home || byAddress.has(this.deps.db, account) || !this.hers(person.app, account)) return;
      this.rows.take(account, account.home);
      if (this.rows.due().length) void this.settle();
    } catch (error) { this.deps.log?.warn('plan the sync took not kept in mind', { id: account.id, error: String(error) }); }
  }

  /** When this person last removed the login that lies in a CLI's default home here; undefined: never. Their own CLI stays signed in there. */
  defaultRemoved(provider: ProviderId): number | undefined {
    const person = this.person();
    if (!person) return undefined;
    const { email } = defaultLogin(provider, this.deps.env(), this.deps.homeDir());
    const times = [...recorded(person.app, (db) => removedIn(db, person.me))].flatMap(([key, at]) => (this.names(key, { provider, home: undefined, email }) ? [at] : []));
    return times.length ? Math.max(...times) : undefined;
  }

  /** At Add the address is not known yet: the new sign-in must follow any removal of this provider we already heard.
   *  A record that cannot be read stops no Add. */
  lastRemoval(provider: ProviderId): number {
    const person = this.person();
    if (!person) return 0;
    let latest = 0;
    try {
      for (const [key, at] of recorded(person.app, (db) => removedIn(db, person.me))) if (key.startsWith(`${provider}:`)) latest = Math.max(latest, at);
    } catch (error) { this.deps.log?.warn('removed plans not read for a new one', { provider, error: String(error) }); }
    return latest;
  }

  /** What this person's other PCs are told. */
  list(): RemovedLogin[] {
    try {
      const person = this.person();
      if (!person) return [];
      return [...recorded(person.app, (db) => removedIn(db, person.me))].filter(([key]) => !key.endsWith(':default')).map(([key, at]) => ({ key, at }));
    } catch { return []; }
  }

  /** Another PC of this person says what they removed: `logins` go here too, in every company of theirs, `rows` count for this
   * company alone. True: one of the logins was new here. */
  async hear(logins: readonly RemovedLogin[], rows: readonly RemovedRow[] = []): Promise<boolean> {
    this.rows.hear(rows);
    if (!logins.length || !this.take(logins)) {
      if (rows.length) await this.settle();
      return false;
    }
    await this.spread();
    return true;
  }

  /** What was removed goes here first, then the other companies on this PC look too. */
  async spread(gone: readonly Account[] = []): Promise<void> {
    await this.settle(gone);
    this.nudge();
  }

  private take(logins: readonly RemovedLogin[]): boolean {
    const person = this.person();
    if (!person) throw new WorkforceError('unavailable', 'Whose company this is cannot be read now.'); // the other PC tells it again
    const fresh = (known: Map<string, number>) => logins.filter(({ key, at }) => at > (known.get(key) ?? 0));
    if (!fresh(recorded(person.app, (db) => removedIn(db, person.me))).length) return false;
    owners(person.app, (db) => keepRemoved(db, person.me, fresh(removedIn(db, person.me)).map(({ key, at }) => [key, at] as const)));
    return true;
  }

  /** Applies every removal this company has not applied yet; true: something of it happened now. `gone`: rows that were just taken out. One run at a time. */
  settle(gone: readonly Account[] = []): Promise<boolean> {
    const run = this.running.then(async () => {
      const some = await this.apply(gone);
      await this.applyRows();
      return some;
    }).catch((error: unknown) => {
      this.deps.log?.warn('removed plans not applied yet', { error: String(error) }); // the next look tries again
      return false;
    });
    this.running = run;
    return run;
  }

  private async apply(gone: readonly Account[]): Promise<boolean> {
    const person = this.person();
    if (!person) return false;
    const { db } = this.deps;
    const kv = new KvRepo(db);
    const removed = recorded(person.app, (record) => removedIn(record, person.me));
    const applied = kv.get<Record<string, number>>(NS, APPLIED) ?? {};
    const news = [...removed].filter(([key, at]) => !((applied[key] ?? 0) >= at));
    if (!news.length) return false;
    const out = [...gone];
    const open = await takingOut(db, news.map(([key]) => KEY.exec(key)?.[1] as ProviderId), async () => {
      // all of them first: whether an address has a second plan is asked before the first one goes
      const plans = this.deps.list().filter((account) => account.auth === 'cli');
      const guests = plans.filter((account) => byAddress.has(db, account) && news.some(([key]) => this.names(key, { provider: account.provider, home: account.home })));
      const meant = plans.flatMap((account) => {
        const times = news.filter(([key, at]) => account.createdAt <= at && this.names(key, account)).map(([, at]) => at);
        return times.length && this.hers(person.app, account) ? [{ account, at: Math.max(...times) }] : [];
      });
      for (const { account, at } of meant) {
        this.say(account.id, at); // as of the removal, not of now: another PC may have added the plan again since
        await this.deps.drop(account.id);
        out.push(account);
      }
      for (const { id } of guests) if (!meant.some(({ account }) => account.id === id)) await this.deps.move(id); // else the removed login would stay for a plan it may not be of
      return this.signOut(person.app, news, out);
    });
    const done = news.some(([key]) => !open.has(key));
    if (done) kv.set(NS, APPLIED, Object.fromEntries([...removed].map(([key, at]) => [key, open.has(key) ? applied[key] ?? 0 : at])), this.deps.now());
    return done || out.length > gone.length;
  }

  /** Ends the sign-ins of the removed plans in the homes Autark made here, unless an account added since runs on one. Returns the
   * keys of the removals that could not end theirs now. */
  private async signOut(app: NonNullable<AccountServiceDeps['app']>, news: ReadonlyArray<readonly [string, number]>, out: readonly Account[]): Promise<Set<string>> {
    const homes = new Map<string, { provider: ProviderId; home: string; removals: Map<string, number> }>();
    for (const { provider, home, email } of [...out, ...this.made()]) {
      for (const [key, at] of home ? news : []) {
        if (!this.names(key, { provider, home, email })) continue;
        const entry = homes.get(homeKey(home!)) ?? { provider, home: home!, removals: new Map<string, number>() };
        entry.removals.set(key, at);
        homes.set(homeKey(home!), entry);
      }
    }
    const open = new Set<string>();
    for (const { provider, home, removals } of homes.values()) {
      if (!this.free(app, { provider, home })) continue;
      if (!exclusiveHome(app, home)) { // it may be another person's too: it is offered to this one no more
        withdrawHome(app, home);
        this.deps.log?.info('removed plan stays signed in here: another person may use it too', { provider });
        continue;
      }
      // Added again in another company here since: it stays; what is older goes as that company looks. While it is not known who
      // signed in, any plan on it there counts, as that company may keep it (hers): the last to drop it ends it.
      const last = Math.max(...removals.values());
      if (!await this.end(app, { provider, home }, last, signedByMe(app, { provider, home }) ? last : undefined)) for (const key of removals.keys()) open.add(key);
    }
    return open;
  }

  /** The same for the removals by a plan's id. They are this company's alone, so any plan on that home in another one here keeps the sign-in. */
  private async applyRows(): Promise<void> {
    const due = this.rows.due();
    const person = due.length ? this.person() : undefined;
    if (!person) return;
    await takingOut(this.deps.db, due.map(({ provider }) => provider), async () => {
      for (const row of due) {
        if (!this.free(person.app, row) || !exclusiveHome(person.app, row.home) || await this.end(person.app, row, row.at)) this.rows.done(row);
      }
    });
  }

  /** Whether a removal may end the sign-in in this home: Autark made it here, no plan of this company runs on it, nobody else signed in. */
  private free(app: NonNullable<AccountServiceDeps['app']>, { provider, home }: { provider: ProviderId; home: string }): boolean {
    const at = homeKey(home);
    return !this.deps.list().some((plan) => plan.home && homeKey(plan.home) === at)
      && loginStores(this.deps.accounts).some((store) => at.startsWith(homeKey(store) + path.sep)) && signedByMe(app, { provider, home }) !== false;
  }

  /** Ends that sign-in as of `at`, unless a plan in another company here runs on it (`after`: only one added later counts). False: not now. */
  private async end(app: NonNullable<AccountServiceDeps['app']>, { provider, home }: { provider: ProviderId; home: string }, at: number, after?: number): Promise<boolean> {
    using leases = new DisposableStack();
    const used = otherUse(app, home, leases, (folder) => !wasCompany(folder), after); // a folder that never was a company has no say
    if (used) return true;
    if (used === undefined || !(await endLogin({ provider, home }))) {
      this.deps.log?.warn('removed plan not signed out here yet', { provider, reason: used === undefined ? 'a company here cannot be read' : 'a login file cannot be deleted' });
      return false;
    }
    // As of the removal, not of now: a PC that was off takes a plan added since (kinds/logins.ts). Also where the login is no
    // file (macOS Keychain): it is not offered any more.
    signedOut.mark(this.deps.db, { id: '', home }, at);
    this.deps.log?.info('removed plan signed out here', { provider });
    return true;
  }

  /** The other companies on this PC look too; one that does not run does at its next start. */
  private nudge(): void {
    const { app, call = callCompany } = this.deps;
    if (!app?.companies) return;
    try { for (const dir of otherCompanies(app)) call(dir, 'accounts.detect', {}, { timeoutMs: 60_000 }).catch(() => undefined); } catch { /* one is being replaced: they look at their next start */ }
  }
}
