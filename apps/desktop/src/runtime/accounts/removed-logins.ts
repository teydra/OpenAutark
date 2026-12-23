// The plans a person removed (CEO 23.12.2026: "wenn ich's entferne, dann wird's vom User entfernt … und wenn ich's disable,
// dann wird's nur für die Company disabled"). A plan is its person's, not a company's: their Remove is kept in this PC's
// record of persons (root/home-owners.ts) and every company of theirs drops it – here at once when it runs, else at its
// next start – and so do their other PCs once they hear of it (remote/plan-offers.ts plans.removed).
// What is kept is a key and a time, no address and no login: whose login it is (dismissed.ts whoseKey), or its folder's
// name where the CLI tells no address. A plan added after that time is a new one and stays.
// A plan somebody else brought into the company (devices/sync/employee.ts planFrom) is not this person's to remove everywhere.
// Its sign-in here goes at once, only in a home nobody but this person ever used (home-access.ts) and no company added it
// again since. The home itself stays, as it holds the chats' history, and so does a CLI's own sign-in in its default
// home: that one was made outside Autark.
// Owns: which removals this company has applied, and the sign-ins that go with them. Never: removes a row itself (`drop`
// does), touches another company's rows, or a plan of another person.

import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { PROVIDER_NAMES, type Account, type ProviderId } from '../../shared/model/providers.ts';
import type { Db } from '../db/database.ts';
import type { Logger } from '../contracts.ts';
import { planFrom } from '../devices/sync/employee.ts';
import { removeLoginFiles } from '../devices/sync/login-cleanup.ts';
import { callCompany } from '../root/companies.ts';
import { keepRemoved, removedIn } from '../root/home-owners.ts';
import { bound, owners, recorded } from '../root/person.ts';
import { KvRepo } from '../store/kv.ts';
import { loginStores } from '../system/paths.ts';
import { defaultLogin, loginDir, loginFiles, personLogins, readNote, sameEmail, signedOut, whoseLogin } from './cli-homes.ts';
import { homeKey, otherCompanies, usedByAnotherCompany } from './company-homes.ts';
import { homeLoginKey, loginKey, namesLogin, whoseKey } from './dismissed.ts';
import { exclusiveHome, withdrawHome } from './home-access.ts';
import type { AccountServiceDeps } from './service-shape.ts';

/** One removed plan, as PCs tell each other of it. */
export interface RemovedLogin { key: string; at: number }

const NS = 'accounts';
const APPLIED = 'removed'; // key → the removal's time this company has applied
const DAY = 86_400_000;
const MAX = 200;
const KEY = /^([a-z][a-z-]{0,39}):[\w:.-]{1,150}$/;

export interface RemovedLoginsDeps {
  db: Db;
  app?: AccountServiceDeps['app'];
  accounts: string;
  list(): Account[];
  /** Takes the row out of this company, as Remove in this company alone does. */
  drop(id: string): Promise<void>;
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
  constructor(deps: RemovedLoginsDeps) { this.deps = deps; }

  /** The person of this company, where this PC keeps a record of persons. */
  private person(): { app: NonNullable<AccountServiceDeps['app']>; me: string } | undefined {
    const { app } = this.deps;
    if (!app?.companies) return undefined;
    const who = bound(app);
    return who && !who.failed ? { app, me: who.id } : undefined;
  }

  /** Whose login a row runs on: the address it or its home names, and the workspace where the login says one. */
  private login({ provider, home, email }: Pick<Account, 'provider' | 'home' | 'email'>): { email?: string; who?: string } {
    if (home) return { email: email ?? readNote(home).email, who: whoseLogin(provider, home) };
    const own = defaultLogin(provider, this.deps.env(), this.deps.homeDir());
    return { email, who: sameEmail(email, own.email) ? own.who : undefined };
  }

  private names(key: string, account: Pick<Account, 'provider' | 'home' | 'email'>): boolean {
    const { email, who } = this.login(account);
    return (email !== undefined && namesLogin(key, account.provider, email, who))
      || key === (account.home ? homeLoginKey(account.provider, account.home) : loginKey(account.provider));
  }

  /**
   * Keeps that the person removed this plan. False: there is nothing of theirs to remove beyond this company – no plan,
   * nobody signed in, or somebody else's. Throws, with nothing removed, when it cannot be kept.
   */
  note(account: Account): boolean {
    if (account.auth !== 'cli' || (account.state === 'needs_login' && !account.email) || planFrom(this.deps.db, account.id)) return false;
    const { email, who } = this.login(account);
    try {
      const person = this.person();
      if (!person) return false;
      const key = email ? whoseKey(account.provider, email, who) : account.home ? homeLoginKey(account.provider, account.home) : loginKey(account.provider);
      owners(person.app, (db) => keepRemoved(db, person.me, [[key, Math.max(this.deps.now(), account.createdAt, (removedIn(db, person.me).get(key) ?? 0) + 1)]]));
      return true;
    } catch (error) {
      this.deps.log?.warn('removed plan not recorded', { id: account.id, error: String(error) });
      throw new WorkforceError('unavailable', 'This could not be removed everywhere, so nothing was removed. Try again in a moment.');
    }
  }

  /** What this person's other PCs are told. */
  list(): RemovedLogin[] {
    try {
      const person = this.person();
      if (!person) return [];
      return [...recorded(person.app, (db) => removedIn(db, person.me))].filter(([key]) => !key.endsWith(':default')).map(([key, at]) => ({ key, at }));
    } catch { return []; }
  }

  /** Another PC of this person says what they removed: it goes here too, in every company of theirs. True: something was new here. */
  async hear(logins: readonly RemovedLogin[]): Promise<boolean> {
    if (!this.take(logins)) return false;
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
    if (!person) return false;
    const fresh = (known: Map<string, number>) => logins.filter(({ key, at }) => at > (known.get(key) ?? 0));
    if (!fresh(recorded(person.app, (db) => removedIn(db, person.me))).length) return false;
    owners(person.app, (db) => keepRemoved(db, person.me, fresh(removedIn(db, person.me)).map(({ key, at }) => [key, at] as const)));
    return true;
  }

  /** Applies every removal this company has not applied yet; true: there was one. `gone`: rows that were just taken out. One run at a time. */
  settle(gone: readonly Account[] = []): Promise<boolean> {
    const run = this.running.then(() => this.apply(gone)).catch((error: unknown) => {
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
    for (const account of this.deps.list()) {
      if (account.auth !== 'cli' || planFrom(db, account.id) || !news.some(([key, at]) => account.createdAt <= at && this.names(key, account))) continue;
      await this.deps.drop(account.id);
      out.push(account);
    }
    await this.signOut(person.app, news, out);
    kv.set(NS, APPLIED, Object.fromEntries(removed), this.deps.now());
    return true;
  }

  /** Ends the sign-ins of the removed plans in the homes Autark made here, unless an account added since runs on one. */
  private async signOut(app: NonNullable<AccountServiceDeps['app']>, news: ReadonlyArray<readonly [string, number]>, out: readonly Account[]): Promise<void> {
    const { accounts, list, now, db, log } = this.deps;
    const homes = new Map<string, { provider: ProviderId; home: string; at: number }>();
    for (const { provider, home, email } of [...out, ...personLogins(accounts, app)]) {
      const at = home ? Math.max(0, ...news.flatMap(([key, when]) => (this.names(key, { provider, home, email }) ? [when] : []))) : 0;
      if (home && at) homes.set(homeKey(home), { provider, home, at });
    }
    const stores = loginStores(accounts).map((store) => homeKey(store) + path.sep);
    const used = new Set(list().flatMap(({ home }) => (home ? [homeKey(home)] : [])));
    for (const [key, login] of homes) {
      if (used.has(key) || !stores.some((store) => key.startsWith(store))) continue;
      if (!exclusiveHome(app, login.home)) { withdrawHome(app, login.home); continue; } // it may be another person's too: it is offered to this one no more
      using leases = new DisposableStack();
      if (usedByAnotherCompany(app, login.home, leases, undefined, login.at)) continue; // added again there; what is older goes as that company looks
      await removeLoginFiles(loginFiles(login.provider).map((name) => path.join(loginDir(login)!, name)));
      signedOut.mark(db, { id: '', home: login.home }, now()); // also where the login is no file (macOS Keychain): it is not offered any more
      log?.info('removed plan signed out here', { provider: login.provider });
    }
  }

  /** The other companies on this PC look too; one that does not run does at its next start. */
  private nudge(): void {
    const { app, call = callCompany } = this.deps;
    if (!app?.companies) return;
    try { for (const dir of otherCompanies(app)) call(dir, 'accounts.detect', {}, { timeoutMs: 60_000 }).catch(() => undefined); } catch { /* one is being replaced: they look at their next start */ }
  }
}
