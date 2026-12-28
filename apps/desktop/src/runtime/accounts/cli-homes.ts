// CLI accounts with homes of their own (Codex, Claude Code, Kimi Code, Gemini CLI – AF-024, Grok Build – #28): adding one creates
// <accounts>/<provider>/<id> (CODEX_HOME, CLAUDE_CONFIG_DIR, KIMI_CODE_HOME, GEMINI_CLI_HOME, GROK_HOME) and starts its sign-in. One that never
// signed in (could not start, stopped after the wait, closed) stays the provider's one entry: the next add signs in to it
// unless it predates a removal (unfinished). 16.11.2026: <accounts> (Paths.accounts) is this
// PC's one folder of plan logins, outside every company's data folder (<Autark Companies>/logins): one home per login,
// shared by every company on this PC that has the same local profile (personLogins). sharedLogins lists them, whichever company made them (accounts/adoption.ts adopts
// one a company has no row for); removing an account drops only its row – the home is the login's, not the row's; signing
// out signs that login out for every company. Each home carries the app's own note (.autark-login.json): the login's
// e-mail, the sign-out mark and who signed in (signer.ts). One e-mail can hold two plans (a personal and a business workspace): where the homes say
// whose login they hold (whoseLogin), two that name different ones are two logins. It also names each CLI's default home
// and the files that hold its login there (devices/sync/kinds/logins.ts copies those between PCs).
// Codex runs only in homes of its own, so nothing of the person's own Codex set-up (config.toml, AGENTS.md, skills, MCP
// servers) reaches an agent: a Codex login found in the default home (~/.codex) becomes an account whose home gets a copy
// of that login (found – the home of that person's login here when another company made it already), and when that copy
// stops working while the default home holds a newer login, it takes that one again (retake – the CLIs rotate refresh
// tokens, so after one side refreshed the other copy fails): never one known to be another's, and where another person may
// run either home only one proven to be the same (take). The default home is only ever read.
// Owns: creating these homes, which entry an add signs in to, the login copies from the default home, those names, the
// homes' notes, whose login a home holds and the sign-out marks. Never: decides who signed in (signer.ts), signs in itself (the service's login does), deletes a home or writes into a
// CLI's default home.

import { createHash } from 'node:crypto';
import os from 'node:os';
import * as path from 'node:path';
import { promises as fsp, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { companyFolder, listCompanies } from '../root/companies.ts';
import { profileEntries } from '../root/profiles.ts';
import { loginStores } from '../system/paths.ts';
import { byAddress } from './address-home.ts';
import { homeKey } from './company-homes.ts';
import { claimDefault, claimHome, knownHomes, sharedWithOthers } from './home-access.ts';
import type { AccountServiceDeps } from './service-shape.ts';
import { isPlanProvider } from '../../shared/model/plan-roles.ts';
import type { Account, ProviderId } from '../../shared/model/providers.ts';
import type { Db } from '../db/database.ts';
import { KvRepo } from '../store/kv.ts';
import { acpProvider } from '../engines/acp/providers.ts';
import type { AccountRepo } from './repo.ts';
import type { AwaySignIn } from '../../shared/api/methods-providers.ts';
import type { AwayAsk, SignInStart } from './sign-in-flows.ts';
import { offersDefault, surelyOwn } from './signer.ts';
import { identity, loginEmail, loginIn, sameOwner, takeLogin } from './login-file.ts';
import { writeWholeSync } from '../devices/files/writer.ts';

/** kv namespace of the sign-out marks of plans without a home of their own (a CLI's default home). */
export const SIGNED_OUT = 'accounts.signed-out';
const DISABLED_CHECK = 'accounts.disabled-check';
type CheckedLogin = { id: string; createdAt: number; checkedAt?: number | null; home?: string | null; email?: string | null };
// Only a fingerprint in this company: another row, home, address or check cannot inherit a success.
function fingerprint({ createdAt, checkedAt, home, email }: CheckedLogin): string {
  return createHash('sha256').update(JSON.stringify([createdAt, checkedAt, home, email])).digest('hex');
}
export function hasDisabledCheck(kv: KvRepo, row: CheckedLogin): boolean {
  return row.checkedAt != null && kv.get<string>(DISABLED_CHECK, row.id) === fingerprint(row);
}
/** Disable replaces the state, not the login. Remember only an actual success, never a bare checked_at. */
export function keepKeychainCheck(db: Db, account: Account, enabled: boolean, now: number): void {
  if (account.provider !== 'claude' || account.auth !== 'cli' || (!enabled && !account.enabled && account.state === 'disabled')) return;
  const kv = new KvRepo(db);
  if (!enabled && account.enabled && (account.state === 'ok' || account.state === 'cooling') && account.checkedAt !== undefined && account.email?.trim()) {
    kv.set(DISABLED_CHECK, account.id, fingerprint(account), now);
  } else kv.delete(DISABLED_CHECK, account.id);
}
const NOTE = '.autark-login.json';

/** The app's own note in a home of its own: whose login it is (`who`: the workspace that came with it from another PC, planWho), when the person signed out of it, and whether this person or somebody else signed in (signer.ts; 'open': a sign-in runs, `was` and `stamp` say what was here before it, `pid` and `by` which program of which company runs it), and by what name this person's other devices know it (`line`, remote/own-logins.ts; `at`: since when; `email` and `who`: for which login). A CLI's default home has the same note elsewhere (signer.ts placeOf). */
export interface HomeNote { email?: string; who?: string; signedOut?: number; signer?: 'own' | 'other' | 'unclear' | 'open'; was?: 'own' | 'other' | 'unclear' | 'none'; stamp?: string; pid?: number; by?: string; line?: { id: string; at: number; email?: string; who?: string } }

export function readNote(home: string): HomeNote {
  try {
    const value = JSON.parse(readFileSync(path.join(home, NOTE), 'utf8')) as Record<string, unknown> | null;
    return {
      ...(typeof value?.email === 'string' && value.email ? { email: value.email } : {}),
      ...(typeof value?.who === 'string' && value.who ? { who: value.who } : {}),
      ...(typeof value?.signedOut === 'number' ? { signedOut: value.signedOut } : {}),
      ...(['own', 'other', 'unclear', 'open'].includes(value?.signer as string) ? { signer: value!.signer as 'own' } : {}),
      ...(['own', 'other', 'unclear', 'none'].includes(value?.was as string) ? { was: value!.was as 'own' } : {}),
      ...(typeof value?.stamp === 'string' ? { stamp: value.stamp } : {}),
      ...(typeof value?.pid === 'number' ? { pid: value.pid } : {}), ...(typeof value?.by === 'string' ? { by: value.by } : {}),
      ...(((line) => typeof line?.id === 'string' && typeof line.at === 'number' ? { line: { id: line.id, at: line.at, ...named(line.email, line.who) } } : {})(value?.line as HomeNote['line'])),
    };
  } catch { return {}; }
}

/** Changes the note of `home` (undefined removes a field), written whole; a home that is not there gets none. */
export function writeNote(home: string, patch: { [K in keyof HomeNote]?: HomeNote[K] | undefined }): void {
  const next: Record<string, unknown> = { ...readNote(home), ...patch };
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
  try { writeWholeSync(path.join(home, NOTE), JSON.stringify(next)); } catch { /* no home (yet): nothing to note */ }
}

export const sameEmail = (a: string | undefined, b: string | undefined): boolean => Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());

/**
 * The plans the person signed out of on this PC (accounts.logout): `mark` after the sign-out, `has` before a login from
 * another PC is written (it is not) and before a sign-out counts as unexpected, `clear` once a login works here again or
 * the account is gone. A home of its own carries the mark in its note, so it holds for every company using that login;
 * a plan in a CLI's default home keeps it in this company's kv.
 */
export const signedOut = {
  mark: (db: Db, account: Pick<Account, 'id' | 'home'>, at: number): void => {
    if (account.home) writeNote(account.home, { signedOut: at });
    else new KvRepo(db).set(SIGNED_OUT, account.id, true, at);
  },
  has: (db: Db, account: Pick<Account, 'id' | 'home'>): boolean =>
    account.home ? readNote(account.home).signedOut !== undefined : new KvRepo(db).get<boolean>(SIGNED_OUT, account.id) === true,
  clear: (db: Db, account: Pick<Account, 'id' | 'home'>): void => {
    if (!account.home) new KvRepo(db).delete(SIGNED_OUT, account.id);
    else if (readNote(account.home).signedOut !== undefined) writeNote(account.home, { signedOut: undefined });
  },
};

/** A plan login in this PC's logins folder, whichever company made it; `signedIn` undefined: its login is no file here (macOS Keychain). */
export interface SharedLogin { provider: 'codex' | 'claude'; id: string; home: string; email?: string; signedIn?: boolean; signer?: HomeNote['signer']; company?: string }

/** The homes Autark made for plans of one CLI in a store, <accounts>/<provider>/<id>; none behind a link. */
export function storedHomes(accounts: string, provider: ProviderId): Array<{ id: string; home: string }> {
  try {
    const dir = path.join(accounts, provider);
    if (!lstatSync(accounts).isDirectory() || !lstatSync(dir).isDirectory()) return [];
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name !== 'default' && /^[\w-]{1,100}$/.test(entry.name))
      .map(({ name }) => ({ id: name, home: path.join(dir, name) }));
  } catch { return []; }
}

/** The Codex and Claude Code homes in <accounts>/<provider>/<id> with their notes and whether their login file is signed in. */
export function sharedLogins(accounts: string, platform: NodeJS.Platform = process.platform): SharedLogin[] {
  const found: SharedLogin[] = [];
  for (const provider of ['codex', 'claude'] as const) {
    for (const { id, home } of storedHomes(accounts, provider)) {
      const note = readNote(home);
      const file = loginFiles(provider, platform)[0];
      const signedIn = note.signedOut !== undefined ? false : file ? (loginIn(provider, home, file)?.at ?? 0) > 0 : undefined;
      found.push({ provider, id, home, ...(note.email ? { email: note.email } : {}), ...(signedIn !== undefined ? { signedIn } : {}), ...(note.signer ? { signer: note.signer } : {}) });
    }
  }
  return found;
}

/**
 * Whose login a home holds where it says so – its login file's account (login-file.ts identity: Codex's workspace), for
 * Claude Code the organisation its .claude.json names – so one e-mail with two plans (a personal and a business workspace)
 * stays two logins. Undefined: the home does not say.
 */
export function whoseLogin(provider: ProviderId, home: string, platform: NodeJS.Platform = process.platform): string | undefined {
  return whoIn(provider, loginDir({ provider, home })!, platform);
}

/** The same, of the folder that holds the login files themselves (loginDir; a CLI's default home). */
export function whoIn(provider: ProviderId, dir: string, platform: NodeJS.Platform = process.platform): string | undefined {
  if (provider === 'claude') return claudeAccount(path.join(dir, '.claude.json')).who;
  const file = loginFiles(provider, platform)[0];
  const login = file ? loginIn(provider, dir, file) : undefined;
  return login ? identity(provider, login.json) : undefined;
}

/** Whose login a CLI's own settings name: the address and the organisation (.claude.json oauthAccount). */
function claudeAccount(file: string): { email?: string; who?: string } {
  try {
    const account = (JSON.parse(readFileSync(file, 'utf8')) as { oauthAccount?: { emailAddress?: unknown; organizationUuid?: unknown } } | null)?.oauthAccount;
    return named(account?.emailAddress, account?.organizationUuid);
  } catch { return {}; }
}

const named = (email: unknown, who: unknown): { email?: string; who?: string } => ({
  ...(typeof email === 'string' && email ? { email } : {}), ...(typeof who === 'string' && who ? { who } : {}),
});

/** Whose login a CLI's default home holds, where it says so – the offer for it names the address (accounts/adoption.ts). */
export function defaultLogin(provider: ProviderId, env: NodeJS.ProcessEnv = process.env, homeDir = os.homedir()): { email?: string; who?: string } {
  const home = defaultHome(provider, env, homeDir);
  if (!home) return {};
  // Claude Code keeps this file beside its default folder, and inside a folder CLAUDE_CONFIG_DIR names
  if (provider === 'claude') return claudeAccount(path.join(env.CLAUDE_CONFIG_DIR ? home : homeDir, '.claude.json'));
  if (provider === 'codex' || provider === 'grok-cli') {
    const login = loginIn(provider, home, 'auth.json')?.json;
    return login ? named(loginEmail(provider, login), identity(provider, login)) : {};
  }
  try { return named((JSON.parse(readFileSync(path.join(home, 'google_accounts.json'), 'utf8')) as { active?: unknown } | null)?.active, undefined); } catch { return {}; }
}

/**
 * Which workspace a plan's login is for, to tell two plans of one address apart: what came with the login from another PC
 * (devices/sync/kinds/logins.ts: a Claude Code login file names none, and its .claude.json stays where it was signed in),
 * else what its home says. Undefined: not known here.
 */
export function planWho({ provider, home, email }: Pick<Account, 'provider' | 'home' | 'email'>, env?: NodeJS.ProcessEnv, homeDir?: string): string | undefined {
  if (home) return readNote(home).who ?? whoseLogin(provider, home);
  const own = defaultLogin(provider, env, homeDir);
  return sameEmail(email, own.email) ? own.who : undefined;
}

/** Two logins of one e-mail are one login: neither says whose it is, or both name the same. */
export const oneLogin = (a: string | undefined, b: string | undefined): boolean => !a || !b || a === b;

/**
 * The logins this company's person may run here: those this PC's record names them for (home-access.ts), in whichever
 * store they are – persons once shared the first one, so a home's place does not say whose it is. Unknown ones: nobody's.
 */
export function personLogins(accounts: string, app?: AccountServiceDeps['app']): SharedLogin[] {
  if (!app?.companies) return sharedLogins(accounts);
  const { mine } = knownHomes(app);
  return loginStores(accounts).flatMap((store) => sharedLogins(store)).filter((login) => mine.has(homeKey(login.home)));
}

/** The home here that holds the login of `email` (its note says so); undefined: none yet. */
export function sharedHome(accounts: string, provider: ProviderId, email: string | undefined, app?: AccountServiceDeps['app']): string | undefined {
  return email ? personLogins(accounts, app).find((login) => login.provider === provider && sameEmail(login.email, email))?.home : undefined;
}

/** Whether accounts of `provider` get homes of their own (CODEX_HOME, CLAUDE_CONFIG_DIR, KIMI_CODE_HOME, GEMINI_CLI_HOME, GROK_HOME); else one sign-in per PC in the default home. */
export function ownHomes(provider: ProviderId): boolean {
  return provider === 'codex' || provider === 'claude' || Boolean(acpProvider(provider)?.home);
}

/**
 * A login of which each PC has one, so two PCs' are the same account without an e-mail to compare: a CLI without homes of
 * its own, and – AF-024 (Autark-Plus) – Gemini CLI's login in its default home (it reports no e-mail). `own`: whether
 * that account has a home of its own.
 */
export function onePerPc(provider: ProviderId, own: boolean): boolean {
  return !ownHomes(provider) || (provider === 'gemini-cli' && !own);
}

/**
 * The home here of a plan that arrives from a linked PC. `own`: it is no one-per-PC login there. The one home of that login
 * on this PC (by its note's e-mail), else a new one; null: the CLI's default home – undefined when that may be another
 * person's and the CLI has no other. A sign-out of that home stays until a login shows that it is this plan's (kinds/logins.ts).
 */
export function arrivingHome(app: AccountServiceDeps['app'], accounts: string, { id, provider, email }: Pick<Account, 'id' | 'provider' | 'email'>, own: boolean): string | null | undefined {
  if (!own && claimDefault(app, provider)) return null;
  if (!own && !ownHomes(provider)) return undefined;
  return (own ? sharedHome(accounts, provider, email, app) : undefined) ?? claimHome(app, accounts, provider, id, true);
}

/** A CLI's default home, where a login this PC finds lives; undefined: none known. */
export function defaultHome(provider: ProviderId, env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string | undefined {
  if (provider === 'codex') return env.CODEX_HOME || path.join(home, '.codex');
  if (provider === 'claude') return env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  if (provider === 'grok-cli') return env.GROK_HOME || path.join(home, '.grok'); // #28 (Autark-Plus)
  return provider === 'gemini-cli' ? path.join(home, '.gemini') : undefined;
}

/**
 * AF-024 (Autark-Plus): the folder that holds an account's login files (loginFiles). An account with a home of its own keeps
 * them there – except Gemini CLI, whose GEMINI_CLI_HOME is the root it creates its `.gemini` folder in; one without a
 * home: the CLI's default home (for Gemini CLI that is the `.gemini` folder itself).
 */
export function loginDir(account: Pick<Account, 'provider' | 'home'>, env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string | undefined {
  if (!account.home) return defaultHome(account.provider, env, home);
  return account.provider === 'gemini-cli' ? path.join(account.home, '.gemini') : account.home;
}

/**
 * The files that hold a CLI plan's login in its home, the deciding one first. Claude Code on macOS keeps its login
 * in the Keychain, Copilot CLI and Kimi Code keep theirs in no file known here: none.
 */
export function loginFiles(provider: ProviderId, platform: NodeJS.Platform = process.platform): readonly string[] {
  if (provider === 'codex' || provider === 'grok-cli') return ['auth.json'];
  if (provider === 'claude') return platform === 'darwin' ? [] : ['.credentials.json'];
  return provider === 'gemini-cli' ? ['oauth_creds.json', 'google_accounts.json'] : [];
}

/** An account as accounts.add hands it back: with the page its sign-in printed and how the person finishes it there. */
export const withPage = (account: Account, { started: _started, url, ...how }: SignInStart): Account & { signInUrl?: string } & AwaySignIn =>
  (url ? { ...account, signInUrl: url, ...how } : account);

export interface CliHomeDeps {
  accounts: string; // the accounts folder (Paths.accounts)
  db: Db;
  app?: AccountServiceDeps['app'];
  /** The env and the user's home folder the CLIs' default homes are found by (CODEX_HOME, else <homeDir>/.codex). */
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  repo: AccountRepo;
  /** Stores and announces an account (AccountService). */
  save(account: Account): Account;
  /** A new account row with the service's defaults (label, priority, id). */
  blank(provider: ProviderId, patch: Partial<Account>, after?: number): Account;
  /** The service's sign-in; `url`: the sign-in page it printed. */
  login(id: string, away: boolean, fresh?: boolean, ask?: AwayAsk): Promise<SignInStart>;
  require(id: string): Account;
  /** Whether an entry nobody signed in to yet may take this person's next sign-in (switches.ts); without it Claude and Codex start new ones. */
  reusable?(account: Account): boolean;
  lastRemoval?(provider: ProviderId): number;
  /** Exclude copies still waiting for cleanup, both for offers and when choosing a home for the default login. */
  active(logins: SharedLogin[]): SharedLogin[];
  mkdir?: (dir: string) => Promise<void>;
}

export class CliHomes {
  private readonly deps: CliHomeDeps;
  /** Per home: the e-mail its note holds (written once per change, not at every save). */
  private readonly noted = new Map<string, string>();

  constructor(deps: CliHomeDeps) { this.deps = deps; }

  /** One add at a time picks or makes its entry: a second click while the first one waits (its install, its home) finds that entry. */
  private picking: Promise<unknown> = Promise.resolve();

  /**
   * Its own home, then its sign-in – or the sign-in of the entry that never signed in (`chosenLabel` renames it); `signInUrl`: the page the sign-in printed.
   * `fresh`: the person's own click – a sign-in of that entry still running ends and a new one opens the browser again (sign-in.ts).
   */
  async add(provider: ProviderId, chosenLabel: string | undefined, label: string, away = false, fresh = false, ask?: AwayAsk): Promise<Account & { signInUrl?: string } & AwaySignIn> {
    const picked = this.picking.then(() => this.entry(provider, chosenLabel, label));
    this.picking = picked.catch(() => undefined);
    const account = await picked;
    const started = await this.deps.login(account.id, away, fresh, ask);
    return withPage(this.deps.require(account.id), started);
  }

  private async entry(provider: ProviderId, chosenLabel: string | undefined, label: string): Promise<Account> {
    // Check an unfinished entry against the same removal time as a new one.
    const after = isPlanProvider(provider) ? this.deps.lastRemoval?.(provider) ?? 0 : 0;
    const pending = this.unfinished(provider, after);
    if (pending) return this.deps.save({ ...pending, label: chosenLabel ?? pending.label });
    const account = this.deps.blank(provider, { auth: 'cli', label, state: 'needs_login' }, after);
    account.home = this.homeFor(provider, account.id);
    await this.mkdir(account.home);
    return this.deps.save(account);
  }

  /**
   * The provider's entry added here that never signed in: still signed out, no address on it or in its home's note, no
   * sign-out mark (an entry the person signed out stays as it is) and no login file in its home.
   */
  private unfinished(provider: ProviderId, after: number): Account | undefined {
    const file = loginFiles(provider)[0];
    return this.deps.repo.list().find((account) => {
      if (account.provider !== provider || account.auth !== 'cli' || account.state !== 'needs_login' || account.detected || account.email || !account.home) return false;
      if (after && account.createdAt <= after) return false;
      if (this.deps.reusable ? !this.deps.reusable(account) : isPlanProvider(provider)) return false;
      const note = readNote(account.home);
      return !note.email && note.signedOut === undefined && !(file && loginIn(provider, loginDir(account)!, file));
    });
  }

  /** The account to sign in: from a home that is another's (isAnothers) it moves to one of its own first. `synced`: for a sign-in a linked PC sent, which finds out itself whose login lies there (devices/sync/kinds/logins.ts). */
  async forSignIn(account: Account, synced = false): Promise<Account> {
    return account.auth === 'cli' && ownHomes(account.provider) && (synced ? sharedWithOthers(this.deps.app, account) : this.isAnothers(account)) ? this.leave(account, synced) : account;
  }

  /** Whether another person may run the account's home too, or it may hold the login of another plan at its address (address-home.ts). */
  isAnothers(account: Account): boolean { return sharedWithOthers(this.deps.app, account) || byAddress.has(this.deps.db, account); }

  /** The account as its removal may name it: not by a home its address alone led to (address-home.ts); any other account is itself. */
  itself(account: Account): Account { return byAddress.itself(this.deps.db, account); }

  /** The account moves to `home`, else to a new one of its own with no sign-in in it yet; the one it ran in stays as it is. */
  async leave(account: Account, synced = false, home = this.homeFor(account.provider, account.id, synced)): Promise<Account> {
    await this.mkdir(home);
    // As it is now, for a sync may have changed it meanwhile or taken it out; `detected`: no longer the sign-in found on this PC (retake).
    const moved = this.deps.save({ ...this.deps.require(account.id), home, detected: false });
    byAddress.clear(this.deps.db, account.id);
    return moved;
  }

  private homeFor(provider: ProviderId, id: string, synced = false): string {
    return claimHome(this.deps.app, this.deps.accounts, provider, id, synced);
  }

  private mkdir(dir: string): Promise<void> {
    return (this.deps.mkdir ?? ((folder) => fsp.mkdir(folder, { recursive: true }).then(() => undefined)))(dir);
  }

  /** Codex runs on a copy of the default login. Reuse an eligible home of that login, never one awaiting cleanup. */
  found(account: Account): Account {
    if (account.provider !== 'codex' || account.home) return account;
    const from = defaultHome('codex', this.deps.env ?? process.env, this.deps.homeDir ?? os.homedir());
    const login = from ? loginIn('codex', from, loginFiles('codex')[0])?.json : undefined;
    const used = new Set(this.deps.repo.list().flatMap((other) => (other.home ? [homeKey(other.home)] : [])));
    const mine = this.eligible(personLogins(this.deps.accounts, this.deps.app)).find((shared) => shared.provider === 'codex' && sameEmail(shared.email, login && loginEmail('codex', login))
      && !used.has(homeKey(shared.home)) && sameOwner('codex', login, loginIn('codex', shared.home, loginFiles('codex')[0])?.json) !== false);
    const home = mine?.home ?? this.homeFor('codex', account.id);
    if (!this.take(home) && !mine) void this.mkdir(home).catch(() => undefined); // its sign-in runs there
    return { ...account, home, detected: true };
  }

  /** The logins to offer this company: only those its person signed in to, whoever else shares theirs with a company here (signer.ts). */
  shared(): SharedLogin[] { return this.eligible(this.inReach()); }

  private eligible(logins: SharedLogin[]): SharedLogin[] {
    const { app } = this.deps;
    const mine = logins.filter((login) => login.signer === 'own' || (!login.signer && (!app?.companies || surelyOwn(app, login.home))));
    return this.deps.active(mine);
  }

  /** Current plan homes are profile-wide. Older companies can still hold their own under accounts/. */
  private inReach(): SharedLogin[] {
    const { app } = this.deps;
    const logins = personLogins(this.deps.accounts, app);
    if (!app?.companies) return logins;
    const entries = profileEntries(app, listCompanies(app));
    const own = entries.find((entry) => entry.current)?.profile;
    if (!own) return logins;
    const { others, whole } = knownHomes(app);
    if (!whole) return logins;
    for (const entry of entries) {
      if (entry.current || entry.profile?.id !== own.id) continue;
      const root = path.join(companyFolder(app, entry.id)!, 'accounts');
      for (const login of sharedLogins(root)) {
        if (login.signedIn === false || others.has(homeKey(login.home)) || logins.some((row) => row.id === login.id)) continue;
        // A pre-profile home can predate our note. Read the CLI's account label from that folder only.
        const email = login.email ?? defaultLogin(login.provider, { CODEX_HOME: login.home, CLAUDE_CONFIG_DIR: login.home }).email;
        if (login.signedIn || email) logins.push({ ...login, email, company: entry.label });
      }
    }
    return logins;
  }

  /** Keeps the note of the account's home naming the login's e-mail (another company adopts by it); a home left empty by a sign-out gets no name of a login it never had. */
  note(account: Account): void {
    if (!account.home || !account.email || account.auth !== 'cli' || !ownHomes(account.provider) || this.noted.get(account.home) === account.email) return;
    const has = readNote(account.home);
    if (has.signedOut !== undefined && !has.email) return;
    if (has.email !== account.email) writeNote(account.home, { email: account.email });
    if (readNote(account.home).email === account.email) this.noted.set(account.home, account.email); // a home not made yet: the next save
  }

  /** A found Codex login whose copy failed: the default home's login again when it is newer (take); true when taken. */
  retake({ provider, home, detected }: Account): boolean {
    return provider === 'codex' && Boolean(detected && home) && this.take(home!);
  }

  /**
   * The default Codex home's login into `home` when it is newer there (login-file.ts takeLogin); false when nothing was
   * copied. Where another person may run either of the two, only a login proven to be the one in `home`. Whose it is comes
   * with it (signer.ts): unclear until it is there, then what holds for the default home.
   */
  private take(home: string): boolean {
    const { app, env = process.env, homeDir = os.homedir() } = this.deps;
    const from = defaultHome('codex', env, homeDir);
    const shared = sharedWithOthers(app, { provider: 'codex' }) || sharedWithOthers(app, { provider: 'codex', home });
    const { signer } = readNote(home);
    if (!from || signer === 'open') return false; // a sign-in runs there: it brings its own login
    const [file] = loginFiles('codex');
    const before = loginIn('codex', home, file)?.json;
    try {
      const taken = takeLogin('codex', loginFiles('codex'), from, home, shared, () => {
        writeNote(home, { signer: 'unclear' });
        if (readNote(home).signer !== 'unclear') throw new Error('its note cannot be written');
      });
      const kept = signer !== undefined && sameOwner('codex', before, loginIn('codex', home, file)?.json) === true;
      if (taken) writeNote(home, { signer: kept ? signer : offersDefault(app, 'codex') ? 'own' : 'unclear' });
      return taken;
    } catch { return false; }
  }
}
