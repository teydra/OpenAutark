// Plan logins as a kind of the version-vector sync (identity-sync P6b; sign in on one PC, the plan works on all of them;
// owner 22.11.2026: plans "für alle in der Firma aktiviert … auf jedem PC verwendet werden können … Token müssen wirklich
// schnell da sein"). One unit per CLI plan account: the files that hold its login (accounts/cli-homes.ts loginFiles –
// Codex and Grok Build auth.json, Claude Code .credentials.json, Gemini CLI oauth_creds.json and google_accounts.json), read at send time
// like a secret's value – never in the unit index (only a digest counts as the change), a log or the kv store – and
// travelling only inside the encrypted, key-pinned mesh channel; the login's own time (Codex last_refresh, Claude Code's
// and Gemini CLI's token expiry, Grok Build's create_time, else the file's mtime) travels with it. Who gets which plan: access.ts planShared (the
// root logins:<plan> of the file engine, plan-peers.ts). A login with nothing to refresh with (an emptied one), one kept in
// the macOS Keychain, one of a plan kept "Only on this PC" and one whose refresh token another plan's home on this PC holds
// (one login in two accounts – the next refresh signed both out) never travels. A CLI rewrites its file when it
// refreshes: a watch on each home's folder (and every account change) makes that a change within a second.
// The merge rule is in the write (files/hooks.ts newerToken): a login replaces the one here only when it is newer by its
// own time, never one the two files show to be another user's or account's; one newer here travels back ('kept'). It is
// written into no home another person here may run too unless both prove to be that person's same login (accounts/
// login-file.ts sameOwner): the plan moves to a home of its own first (accounts/home-access.ts). It is written whole (files/writer.ts: temp beside it, mode 0600) into the plan's home here – its own <accounts>/<provider>/<id>,
// or a CLI's default home for a login found there – or into this PC's own account of the same login (provider and e-mail).
// A plan the person signed out of here takes no login until one is made here again; one login is checked and written at a
// time on this PC, whichever company it came to (system/pc-lock.ts); the account is checked when it is not signed in yet.
// 16.11.2026: a plan's home is this PC's one home of that login, shared by every company here – each company's kind reads and writes the same file whole, the newer login wins.
// A CLI may renew a login the moment it arrives: what was written is noted, not what a later look finds, so that renewal
// goes to the others too (kind.ts Written `left`).
// With it travels which workspace a Claude Code login is for (two plans of one address stay two, accounts/removed-logins.ts:
// a login of another account id goes only into the plan of its own workspace, and never says whose that plan is; a plan
// whose home here was found by its address alone leaves it when its login is not the one there, accounts/address-home.ts;
// a login this person's home of another company here has already is that home's, and the plan moves into it)
// and which device it was signed in on, so a plan somebody else shares is never taken for the person's own; one
// that comes while a sign-in to its plan runs here waits for that one's end (accounts/signer.ts).
// Owns: reading and writing these files as units. Never: logs, journals or returns their content, or shows them to an
// agent, a tool or the UI.

import { createHash } from 'node:crypto';
import { watch as fsWatch, type FSWatcher } from 'node:fs';
import { lstat, mkdir, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { RuntimeServices } from '../../../contracts.ts';
import type { Account } from '../../../../shared/model/providers.ts';
import { loginDir, loginFiles, oneLogin, onePerPc, personLogins, planWho, readNote, sameEmail, sharedLogins, signedOut, writeNote } from '../../../accounts/cli-homes.ts';
import { byAddress, homeOfLogin } from '../../../accounts/address-home.ts';
import { homeKey } from '../../../accounts/company-homes.ts';
import { markAgain, signerOf, takeArrived } from '../../../accounts/signer.ts';
import { firstLogins, loginStores } from '../../../system/paths.ts';
import { aloneOnPc } from '../../../system/pc-lock.ts';
import { loginTime, parseLogin, refreshToken, sameOwner, signedIn, type Json } from '../../../accounts/login-file.ts';
import { ROOTS, newerToken, writeWhole } from '../../files/index.ts';
import type { Changed, Ctx, Kind, State, Written } from './kind.ts';
import '../../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { unref } from '../../basics.ts';

const LOGINS = ROOTS.logins;

interface LoginFile { name: string; data: string }
/** One account's login as it travels (`data`: the file's bytes, base64); `own` (AF-024): the sender's account has a home of its own; `signer`: the public key of the device it was signed in on (accounts/signer.ts); `who`: the workspace of a Claude Code login, which its file does not name (accounts/cli-homes.ts planWho). */
export interface Login { provider: string; email?: string; at: number; files: LoginFile[]; own?: boolean; signer?: string; who?: string }

export interface LoginDeps {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  /** The user's home folder (the CLIs' default homes lie below it). */
  homeDir?: string;
  watch?: (dir: string, listener: (event: string, name: string | Buffer | null) => void) => FSWatcher;
}

/** How long a home's change gathers before its login is read (a CLI writes in steps). */
const SETTLE_MS = 500;
const SETTLED: ReadonlySet<string> = new Set(['ok', 'cooling', 'disabled']);

const digestOf = (files: unknown) => createHash('sha256').update(JSON.stringify(files ?? null)).digest('hex');

function loginOf(state: State): Login | undefined {
  const login = state as unknown as Login;
  const ok = typeof login.provider === 'string' && typeof login.at === 'number' && Array.isArray(login.files) && login.files.length > 0 && login.files.length <= 4
    && login.files.every((file) => typeof file?.name === 'string' && LOGINS.carries(file.name) && typeof file.data === 'string' && file.data.length <= LOGINS.maxBytes * 2)
    && new Set(login.files.map((file) => file.name)).size === login.files.length;
  return ok && [login.signer, login.who].every((value) => value === undefined || typeof value === 'string') ? login : undefined;
}

export function loginsKind(s: RuntimeServices, deps: LoginDeps = {}): Kind {
  const platform = deps.platform ?? process.platform;
  /** The CLI plans whose login is a file this PC knows (who gets it: plan-peers.ts). */
  const plans = () => s.accounts.list().filter((account) => account.auth === 'cli' && loginFiles(account.provider, platform).length > 0);
  /** The folder with the account's login files here (AF-024: a Gemini CLI home of its own keeps them in .gemini). */
  const homeOf = (account: Account) => loginDir(account, deps.env ?? process.env, deps.homeDir ?? os.homedir());
  /** This device's user is a CEO (the numbers list): only between CEO users' PCs may a login find another plan of the same login. */
  const selfCeo = (): boolean => { const me = s.numbers?.self(); return me !== undefined && s.numbers?.user(me.user)?.role === 'ceo'; };
  /** Where the marks of who signed in are kept (accounts/signer.ts). */
  const marks = () => ({ db: s.db, app: s.host?.app, numbers: s.numbers, env: deps.env, homeDir: deps.homeDir });
  let applying: Promise<unknown> = Promise.resolve();
  /** The lock on what arrives in this PC's logins folders: a login reaches several companies at once, and each looks first whether another has it here. */
  const arriving = () => (s.paths?.accounts ? path.join(firstLogins(s.paths.accounts) ?? s.paths.accounts, '.arriving.lock') : undefined);

  /** Another home of the provider here that holds the refresh token of `file`: a plan's of this company (`row`), or any in this PC's logins folders, whoever's. */
  const heldElsewhere = async (account: Account, file: Json): Promise<{ id: string; home: string; row?: true } | undefined> => {
    const token = refreshToken(account.provider, file);
    const home = homeOf(account);
    if (!token || !home) return undefined;
    const homes = new Map<string, { id: string; home: string; row?: true }>();
    for (const other of plans()) {
      const there = other.provider === account.provider ? homeOf(other) : undefined;
      if (there) homes.set(homeKey(there), { id: other.id, home: there, row: true });
    }
    for (const shared of s.paths?.accounts ? loginStores(s.paths.accounts).flatMap((root) => sharedLogins(root, platform)) : []) {
      if (shared.provider === account.provider && !homes.has(homeKey(shared.home))) homes.set(homeKey(shared.home), { id: shared.id, home: shared.home }); // cli-homes.ts SHARED_CLIS only: home = login folder
    }
    homes.delete(homeKey(home));
    for (const other of homes.values()) {
      const bytes = await readFile(path.join(other.home, loginFiles(account.provider, platform)[0])).catch(() => undefined);
      const json = bytes && parseLogin(bytes);
      if (json && refreshToken(account.provider, json) === token) return other;
    }
    return undefined;
  };

  /** The login of `account` as it travels; undefined when there is none (no file, emptied, half written, held by another plan). */
  const read = async (account: Account): Promise<Login | undefined> => {
    const home = homeOf(account);
    const names = loginFiles(account.provider, platform);
    if (!home || !names.length || byAddress.has(s.db, account)) return undefined; // marked: what lies there may be another plan's
    const files: LoginFile[] = [];
    const signer = signerOf(marks(), account); // before and after: a login put here meanwhile must not leave under another's name
    let at = 0;
    for (const [index, name] of names.entries()) {
      const file = path.join(home, name);
      const info = await lstat(file).catch(() => undefined);
      if (!info?.isFile() || info.size > LOGINS.maxBytes) { if (index === 0) return undefined; continue; }
      const bytes = await readFile(file);
      const json = parseLogin(bytes);
      if (!json || (index === 0 && !signedIn(account.provider, json))) return undefined;
      if (index === 0 && await heldElsewhere(account, json)) return undefined; // whose it is stays unclear: it stays here
      if (index === 0) at = loginTime(account.provider, json, info.mtimeMs);
      files.push({ name, data: bytes.toString('base64') });
    }
    const own = account.provider === 'gemini-cli' && account.home ? { own: true } : {};
    const who = account.provider === 'claude' ? whoOf(account) : undefined;
    return { provider: account.provider, ...(account.email ? { email: account.email } : {}), at, files, ...own, ...(signer && signer === signerOf(marks(), account) ? { signer } : {}), ...(who ? { who } : {}) };
  };

  /** The login file in the home here with its time (0: no login in it, e.g. emptied). */
  const loginHere = async (account: Account, file: string): Promise<{ json: Json; at: number } | undefined> => {
    const info = await lstat(file).catch(() => undefined);
    if (!info?.isFile()) return undefined;
    const json = parseLogin(await readFile(file)) ?? {};
    return { json, at: signedIn(account.provider, json) ? loginTime(account.provider, json, info.mtimeMs) : 0 };
  };

  /** Which workspace the login of a plan here is for, where it is known. */
  const whoOf = (account: Account) => planWho(account, deps.env, deps.homeDir);

  /** The plan here a login of account `id` belongs to: the same account, else (from a CEO user's PC) the same login – provider and e-mail, of several there the one of its workspace; any, for a CLI with one sign-in per PC. */
  const targetOf = (id: string, login: Login, ctx: Ctx): Account | undefined => {
    const all = s.accounts.list().filter((account) => account.auth === 'cli' && account.provider === login.provider);
    const same = all.find((account) => account.id === id);
    if (ctx.from.user.role !== 'ceo' || !selfCeo()) return same; // from a member's PC (or the company toward a member) only that very plan
    if (same) return same;
    const there = all.filter((account) => (onePerPc(account.provider, Boolean(account.home)) && onePerPc(account.provider, login.own === true)) || (Boolean(login.email) && account.email === login.email));
    return (login.who ? there.find((account) => whoOf(account) === login.who) : undefined) ?? there[0];
  };

  /** What a write of `login` left in `account`'s home; 'kept': the CLI there renewed it already, and that goes back. */
  const leftBy = async (account: Account, state: State, at: number, files: ReadonlyArray<{ name: string; bytes: Buffer }>): Promise<Written> => {
    const now = await read(account).catch(() => undefined);
    if (!now) return { left: state };
    const same = files.every((file) => now.files.some((there) => there.name === file.name && there.data === file.bytes.toString('base64')));
    // not newer by this PC's clock: the others would not take it, so it is what stands here, and the next renewal travels
    return same || now.at <= at ? { left: now as unknown as State } : 'kept';
  };

  /** Notes which workspace the login now in this plan's home is for; undefined: nobody says. While a sign-in runs there it stays out of its note. */
  const noteWho = ({ home, provider }: Account, who: string | undefined): void => {
    if (!home || provider !== 'claude') return;
    const note = readNote(home);
    if (note.signer !== 'open' && note.who !== who) writeNote(home, { who });
  };

  /** Whether that home, which no plan of this company runs in, is this person's for the plan's address: the login it holds is the plan's, so the plan belongs in it. */
  const itsHome = ({ email }: Account, twin: { home: string; row?: true }): boolean => !twin.row && personLogins(s.paths.accounts, s.host?.app)
    .some((there) => homeKey(there.home) === homeKey(twin.home) && there.signedIn === true && (!there.email || sameEmail(there.email, email)));

  const write = async (id: string, state: State, ctx: Ctx): Promise<Written> => {
    const login = loginOf(state);
    if (!login) throw new Error('not a login');
    let target = targetOf(id, login, ctx);
    if (!target) throw new Error('its plan is not here'); // its row comes first in the kind order; sent again (engine retry)
    let home = homeOf(target);
    const names = loginFiles(target.provider, platform);
    if (!home || login.files[0].name !== names[0]) return undefined; // kept in the Keychain here
    const files = login.files.filter((file) => names.includes(file.name)).map((file) => ({ name: file.name, bytes: Buffer.from(file.data, 'base64') }));
    const first = parseLogin(files[0].bytes);
    if (!first || !signedIn(target.provider, first) || files.some((file) => !parseLogin(file.bytes))) return undefined;
    const before = home;
    let here = await loginHere(target, path.join(home, names[0]));
    let same = sameOwner(target.provider, here?.json, first);
    const found = target.id === id && byAddress.has(s.db, target);
    const proven = () => same === true || (login.who !== undefined && login.who === whoOf(target!));
    if (found && !proven()) { // another plan's home, as far as can be told: also one without a login whose workspace nobody names
      // an older one can as well be this home's own, renewed here since: in a home of its own it would be a used-up copy. The next renewal tells
      if (same === undefined && here && here.at >= login.at && oneLogin(login.who, whoOf(target))) return undefined;
      target = await s.accounts.forSignIn?.(id, { home: homeOfLogin(s.paths.accounts, s.host?.app, target, first, login.who) }) ?? target;
      home = homeOf(target)!;
      here = await loginHere(target, path.join(home, names[0]));
      same = sameOwner(target.provider, here?.json, first);
    } else if (found && here?.at) byAddress.clear(s.db, id); // its own login lies there
    // the same plan added again after its sign-out here ends that; another one at its address never does
    if (found && target.home && proven() && target.createdAt > (readNote(target.home).signedOut ?? Infinity)) signedOut.clear(s.db, target);
    if (signedOut.has(s.db, target)) {
      s.log.info('login of a plan signed out here not taken', { account: target.id });
      if (home !== before) void s.accounts.checkNow?.(target.id); // moved: what it shows was the login it left
      return undefined;
    }
    // found by its address alone: of two plans at one address it is this one only when both name the same workspace
    const another = target.id !== id && same !== true && login.who !== undefined && login.who !== whoOf(target);
    const verdict = another ? 'other' : newerToken(here?.at, login.at, same);
    const arrived = { signer: login.signer, from: ctx.from.device.key };
    const token = refreshToken(target.provider, first);
    if (verdict === 'older' && here && token && refreshToken(target.provider, here.json) === token) {
      markAgain(marks(), target, arrived, s.clock.now());
      if (login.who && target.id === id && !whoOf(target)) noteWho(target, login.who);
    }
    if (verdict === 'older') return here && here.at > login.at && target.id === id && same !== false ? 'kept' : undefined; // newer here: it goes back, another user's never
    if (verdict === 'other') { s.log.info('login of another account kept', { account: target.id }); return undefined; }
    const twin = await heldElsewhere(target, first);
    const held = twin && planWho({ provider: target.provider, home: twin.home });
    const itsPlan = oneLogin(login.who, whoOf(target)) && oneLogin(held, whoOf(target)); // no word of another workspace: a mix-up on that PC stays there
    if (twin && itsPlan && target.id === id && target.home && itsHome(target, twin)) { // one login has one home: another company of this person has it here
      target = await s.accounts.forSignIn?.(id, { home: twin.home }) ?? target;
      if (login.who && !whoOf(target)) noteWho(target, login.who);
      s.log.info('plan moved to the home its login has here', { account: id });
      void s.accounts.checkNow?.(id);
      return undefined;
    }
    if (twin) {
      s.log.warn('login of another plan here not taken', { account: target.id, holder: twin.id });
      if (home !== before) void s.accounts.checkNow?.(target.id); // moved: what it shows was the login it left
      return undefined;
    }
    if (!same) { // nothing proves it is the one here: not where another person may run
      target = await s.accounts.forSignIn?.(target.id) ?? target;
      home = homeOf(target)!;
    }
    await mkdir(home, { recursive: true });
    const put = async () => { for (const file of files) await writeWhole(path.join(home!, file.name), file.bytes, { mode: 0o600 }); };
    const stands = async () => { // what lies there now is this login, or proves to be its renewal
      const now = await readFile(path.join(home!, files[0].name)).catch(() => undefined);
      return now !== undefined && (now.equals(files[0].bytes) || sameOwner(target!.provider, parseLogin(now), first) === true);
    };
    // AF-024: a new .gemini folder is watched from the next account change, which the check below brings
    await takeArrived(marks(), target, arrived, same === true, s.clock.now(), put, stands);
    const told = same && target.id !== id ? undefined : login.who; // the same login under another account id: this plan keeps the workspace it knows
    if (await stands()) {
      noteWho(target, told || (same && target.home ? readNote(target.home).who : undefined)); // a PC with an older version names none
      if (found) byAddress.clear(s.db, id);
    }
    s.log.info('login taken from a linked device', { account: target.id });
    const left = target.id === id ? await leftBy(target, state, login.at, files) : undefined;
    if (home !== before || !SETTLED.has(target.state)) void s.accounts.checkNow?.(target.id); // moved: what it shows was the login it left
    return left;
  };

  return {
    name: 'logins',
    async: true,
    read: async (id) => {
      const account = plans().find((plan) => plan.id === id);
      const out = account && signedOut.has(s.db, account); // before the read: a sign-out made while it runs stays
      const login = account ? await read(account).catch(() => undefined) : undefined;
      if (login && out) signedOut.clear(s.db, account); // a login here ends a sign-out mark: the person signed in here again
      return login as unknown as State | undefined;
    },
    compared: ({ files, who: _who, ...rest }) => ({ ...rest, digest: digestOf(files) }), // the workspace is told along, no change of its own
    has: (id) => Boolean(s.accounts.get(id)),
    keys: () => plans().map((account) => account.id),
    write: (id, state, ctx) => {
      const missed = () => s.log.info('login checked without the lock of this PC', { account: id });
      const run = applying.then(() => aloneOnPc(arriving(), () => write(id, state, ctx), { missed })); // one login checked and written at a time
      applying = run.catch(() => undefined);
      return run;
    },
    drop: () => {}, // a login never leaves another PC
    emit: () => {},
    events: [['account.upserted', false]],
    listen: (changed: Changed) => {
      const watchers = new Map<string, { account: string; watcher: FSWatcher }>();
      const timers = new Map<string, ReturnType<typeof setTimeout>>();
      const soon = (id: string) => {
        if (timers.has(id)) return;
        const timer = setTimeout(() => { timers.delete(id); changed('logins', id); }, SETTLE_MS);
        unref(timer);
        timers.set(id, timer);
      };
      const watchHomes = () => {
        const want = new Map<string, Account>();
        try { for (const account of plans()) { const home = homeOf(account); if (home) want.set(home, account); } } catch { return; }
        for (const [dir, { account, watcher }] of watchers) if (want.get(dir)?.id !== account) { watcher.close(); watchers.delete(dir); }
        for (const [dir, account] of want) {
          if (watchers.has(dir)) continue;
          const names = loginFiles(account.provider, platform);
          try {
            const watcher = (deps.watch ?? fsWatch)(dir, (_event, name) => { if (!name || names.some((file) => String(name).startsWith(file))) soon(account.id); });
            watcher.on('error', () => { watcher.close(); watchers.delete(dir); });
            watchers.set(dir, { account: account.id, watcher });
          } catch { /* no folder yet: the next account change looks again */ }
        }
      };
      const offs = [
        s.bus.on('account.upserted', () => watchHomes()),
        s.bus.on('account.removed', ({ id }) => { signedOut.clear(s.db, { id }); byAddress.clear(s.db, id); watchHomes(); }), // a home's mark stays: it is the login's
      ];
      watchHomes();
      return () => {
        for (const off of offs) off();
        for (const { watcher } of watchers.values()) watcher.close();
        watchers.clear();
        for (const timer of timers.values()) clearTimeout(timer);
        timers.clear();
      };
    },
  };
}
