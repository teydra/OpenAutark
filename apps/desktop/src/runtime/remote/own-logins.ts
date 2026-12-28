// 28.12.2026 (CEO 1.1.4 #86: "If you link the My ID from another PC, you are directly in with all plans"): the plan logins of one person
// between their own devices that share no company, over the line of their My ID. Nothing here knows how a login is read, compared or
// written: that is the company sync's kind (devices/sync/kinds/logins.ts), run over this person's homes instead of a company's rows, with
// its rules – the newer login wins, one newer here goes back, another account's never comes in, one login at a time on this PC.
// A login that went over the line has one name on all of the person's devices, kept in the note of its home (cli-homes.ts `line`): each
// renewal goes to every device that is on, and two that meet again compare first. Only the time is asked; a login leaves when the other lacks it.
// Owns: plan.login, that name, and the home a login gets on its first way here. Never: sends a login that is not surely this person's
// own, or to a device whose removal is in question, brings one nobody asked for, makes an account (accounts/adoption.ts), or puts a login into a log or an error.

import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { newId } from '../../shared/ids.ts';
import type { Account, ProviderId } from '../../shared/model/providers.ts';
import type { DeviceOffer, OwnOffer } from '../accounts/adoption.ts';
import { defaultLogin, loginDir, loginFiles, oneLogin, planWho, readNote, sameEmail, writeNote, type HomeNote, type SharedLogin } from '../accounts/cli-homes.ts';
import { homeKey } from '../accounts/company-homes.ts';
import { homeLoginKey, loginKey } from '../accounts/dismissed.ts';
import { claimHome, sharedWithOthers, withdrawHome } from '../accounts/home-access.ts';
import { loginIn, refreshToken } from '../accounts/login-file.ts';
import { lastRemoval } from '../accounts/offer-removal.ts';
import type { RemovedLogin } from '../accounts/removed-logins.ts';
import { offersDefault, placeOf, surelyOwn } from '../accounts/signer.ts';
import type { Logger, RuntimeServices } from '../contracts.ts';
import type { Ctx, State } from '../devices/sync/kinds/kind.ts';
import { loginsKind, type Login, type LoginDeps } from '../devices/sync/kinds/logins.ts';
import type { Answered, OwnDevices, Told } from '../person/own-devices.ts';
import { firstLogins } from '../system/paths.ts';
import { aloneOnPc } from '../system/pc-lock.ts';
import { offerLogins } from './own-plans.ts';
import type { Here } from './profile-pc.ts';

export interface OwnLoginsDeps {
  own: Pick<OwnDevices, 'sure' | 'ask' | 'on'>;
  here(): Here;
  /** What this PC offers the person's other devices (own-plans.ts personOffers). */
  offered(): OwnOffer[];
  /** This PC's logins folder. */
  folder: string;
  /** This company's accounts: one that runs in a home moves with it and is checked when its login came. */
  accounts: Pick<RuntimeServices['accounts'], 'list' | 'checkNow' | 'forSignIn'>;
  removed(): RemovedLogin[];
  now(): number;
  log?: Logger;
  files?: LoginDeps;
}

const KIND = 'plan.login';
const ASK_MS = 20_000;
/** The line carries few asks of one device at once (person/talk.ts AT_WORK): so often, and after so long, one is made again. */
const BUSY = 6;
const BUSY_MS = 400;
const CLIS = ['claude', 'codex'] as const;
const NAME = /^[\w-]{1,100}$/;

type Name = NonNullable<HomeNote['line']>;
/** A home of this person that holds a login known on the line, by its name there. No `home`: a CLI's default one. */
interface Row { id: string; at: number; line: Name; provider: (typeof CLIS)[number]; home?: string; email?: string; own: boolean }
type Place = Pick<Row, 'provider' | 'home'>;
interface Said { want?: unknown; id?: unknown; at?: unknown; login?: unknown; take?: unknown }

const said = (body: unknown): Said => (body && typeof body === 'object' ? body as Said : {});
/** Whether two logins are one account's, as far as both say whose they are. */
const sameLogin = (a: Pick<Name, 'email' | 'who'>, b: { email: string | undefined; who: string | undefined }) => (!a.email || !b.email || sameEmail(a.email, b.email)) && oneLogin(a.who, b.who);
/** The device is not there now: the next plan would only wait for it too. */
class NoAnswer extends Error {}
const sameHome = (a: Place, b: Place) => a.provider === b.provider && (a.home && b.home ? homeKey(a.home) === homeKey(b.home) : a.home === b.home);

export class OwnLogins {
  private readonly deps: OwnLoginsDeps;
  private readonly kind: ReturnType<typeof loginsKind>;
  private readonly changes = new Set<() => void>();
  private readonly taking = new Map<string, Promise<SharedLogin>>();
  /** The last "Use" of each device: one after the other. */
  private readonly turns = new Map<string, Promise<unknown>>();
  private readonly off: () => void;
  private stop: (() => void) | undefined;
  private seen = '';

  constructor(deps: OwnLoginsDeps) {
    this.deps = deps;
    this.kind = loginsKind(this.services(), deps.files);
    this.off = deps.own.on(KIND, (told) => this.answer(told));
  }

  close(): void { this.off(); this.listen(undefined); }

  /** What the kind sees: the person's homes known on the line as its plans, and their trusted devices as one user's. */
  private services(): RuntimeServices {
    const { deps } = this;
    const quiet = { info: () => {}, warn: () => {} };
    const device = (key: string) => (deps.own.sure(key) ? { user: 1, key } : undefined);
    return {
      get db() { return deps.here().db; },
      host: { get app() { return deps.here().app; } },
      paths: { accounts: deps.folder },
      clock: { now: () => deps.now() },
      log: deps.log ?? quiet,
      bus: { on: (event: string, heard: () => void) => { if (event === 'account.upserted') this.changes.add(heard); return () => this.changes.delete(heard); } },
      numbers: { self: () => ({ user: 1, device: 1 }), user: () => ({ role: 'ceo' }), device: () => undefined, deviceByRef: () => undefined, deviceByKey: device },
      accounts: {
        list: () => this.rows().map((row) => this.account(row)),
        get: (id: string) => { const row = this.row(id); return row && this.account(row); },
        checkNow: async (id: string) => { const row = this.row(id); const real = row && this.real(row); if (real) await deps.accounts.checkNow?.(real.id); },
        forSignIn: (id: string, to?: { home?: string }) => this.move(id, to?.home),
      },
    } as unknown as RuntimeServices;
  }

  private account({ id, provider, home, email, ...row }: Row): Account {
    return { id, provider, auth: 'cli', state: this.real({ provider, home })?.state ?? 'ok', createdAt: row.at, ...(home ? { home } : {}), ...(email ? { email } : {}) } as Account;
  }

  private real(place: Place): Account | undefined {
    return this.deps.accounts.list().find((a) => a.auth === 'cli' && sameHome({ provider: a.provider as Row['provider'], home: a.home }, place));
  }

  private who({ provider, home }: Place): string | undefined {
    const { env, homeDir } = this.deps.files ?? {};
    return home ? planWho({ provider, home }, env, homeDir) : defaultLogin(provider, env, homeDir).who;
  }

  private login({ provider, home }: Place) {
    const { env, homeDir, platform } = this.deps.files ?? {};
    const file = loginFiles(provider, platform)[0];
    const dir = file ? loginDir({ provider, home }, env, homeDir) : undefined;
    return dir ? loginIn(provider, dir, file) : undefined;
  }

  /** Read anew each time, as every company here may change a home. None after a Remove or a sign-out: a login that comes later must not undo it. */
  private rows(): Row[] {
    const { app } = this.deps.here();
    const homes = offerLogins(app, this.deps.folder);
    const rows: Row[] = [];
    for (const { provider, home, signer } of homes) {
      const { line, email, signedOut } = readNote(home);
      if (!line || signedOut !== undefined || signer === 'other' || signer === 'open') continue;
      if (!sameLogin(line, { email, who: line.who && this.who({ provider, home }) })) continue; // signed in to another account since
      rows.push({ id: line.id, at: line.at, line, provider, home, ...(email ? { email } : {}), own: signer ? signer === 'own' : surelyOwn(app, home) });
    }
    for (const provider of CLIS) {
      const place = placeOf(app, { provider });
      const line = place && readNote(place).line;
      if (!line || !offersDefault(app, provider) || rows.some((row) => row.id === line.id)) continue;
      const login = this.login({ provider });
      if (!login?.at) continue; // signed out of that CLI: it is the person's own program, nothing signs it in again
      // A company here began to use this login: on a copy in a home of its own, which is the one that gets renewed from then on
      const token = refreshToken(provider, login.json);
      const copy = token && homes.find((one) => one.provider === provider && one.signer !== 'other' && refreshToken(provider, this.login(one)?.json ?? {}) === token);
      if (copy) { this.name(copy, line, copy.email); this.name({ provider }, undefined); rows.push({ id: line.id, at: line.at, line, provider, home: copy.home, own: true }); continue; }
      const { env, homeDir } = this.deps.files ?? {};
      const { email, who } = defaultLogin(provider, env, homeDir);
      if (!sameLogin(line, { email, who })) continue;
      rows.push({ id: line.id, at: line.at, line, provider, ...(email ? { email } : {}), own: true });
    }
    const removed = this.deps.removed();
    if (!removed.length) return rows;
    const plans = rows.map((row) => ({ ...row, where: 'other-company' as const, key: row.home ? homeLoginKey(row.provider, row.home) : loginKey(row.provider), who: this.who(row) }));
    const last = lastRemoval(plans, removed);
    return rows.filter((row, index) => last(plans[index]!) < row.at);
  }

  private row(id: string): Row | undefined { return this.rows().find((row) => row.id === id); }

  /** Writes the name a home's login has on the line; undefined takes it off. */
  private name(place: Place, line: Name | undefined, email?: string): void {
    const at = placeOf(this.deps.here().app, place);
    if (!at) return;
    mkdirSync(at, { recursive: true, mode: 0o700 });
    writeNote(at, { line, ...(email ? { email } : {}) });
  }

  /** Later than any known Remove, also of a device whose clock is ahead: what the person takes now is wanted. */
  private since(): number { return Math.max(this.deps.now(), ...this.deps.removed().map(({ at }) => at + 1)); }

  /** The kind asks for a home nobody else runs in, or found the login in another home of this person. */
  private async move(id: string, to?: string): Promise<Account> {
    const row = this.row(id);
    if (!row) throw new Error('its plan is not here');
    const real = this.real(row);
    let home = to;
    if (!home && sharedWithOthers(this.deps.here().app, row)) {
      home = real && (await this.deps.accounts.forSignIn?.(real.id))?.home;
      if (!home) throw new Error('another person may use its home');
    } else if (home && real) await this.deps.accounts.forSignIn?.(real.id, { home });
    if (!home || sameHome(row, { ...row, home })) return this.account(row);
    this.name({ provider: row.provider, home }, row.line, row.email);
    this.name(row, undefined);
    return this.account({ ...row, home });
  }

  /** The login as it may leave to `key`: this person's own, for a device surely theirs, now and after reading it. Who signed in where stays here; the other side notes this device. */
  private async read(key: string, id: string): Promise<Login | undefined> {
    const may = () => this.deps.own.sure(key) && this.row(id)?.own;
    if (!may()) return undefined;
    const login = await this.kind.read(id) as unknown as Login | undefined;
    if (!login || !may()) return undefined;
    const { signer: _, ...rest } = login;
    return rest;
  }

  /** Takes a login that came from `key`; the one here when that is newer. */
  private async put(key: string, id: string, state: unknown): Promise<Login | undefined> {
    const row = this.row(id);
    if (!row || !state || typeof state !== 'object') return undefined;
    if (!this.holds(row, state as Login)) return undefined; // signed in to another account since: it stays there
    const from = { device: { key }, user: { role: 'ceo' } };
    const left = await this.kind.write(id, { ...state, signer: key } as unknown as State, { from } as unknown as Ctx, true);
    return left === 'kept' ? this.read(key, id) : undefined;
  }

  private holds(row: Row, login: Login): boolean { return sameLogin(login, { email: row.email, who: this.who(row) }); }

  private async answer({ from, body }: Told): Promise<Said> {
    const { want, id, at, login } = said(body);
    if (!this.deps.own.sure(from)) return {};
    if (typeof want === 'string') return this.hand(from, want);
    if (typeof id !== 'string' || !this.row(id)) return {};
    if (login) { const newer = await this.put(from, id, login); return newer ? { login: newer } : {}; }
    const mine = await this.read(from, id);
    if (mine && (typeof at !== 'number' || mine.at > at)) return { login: mine };
    return mine?.at === at ? {} : { take: true };
  }

  /** A plan this PC offers, for "Use" on the person's other device: its login gets its name on the line now. */
  private async hand(to: string, want: string): Promise<Said> {
    const offer = this.deps.offered().find(({ key }) => key === want);
    if (!offer) return {};
    const { app } = this.deps.here();
    const place: Place | undefined = offerLogins(app, this.deps.folder).find(({ provider, home }) => homeLoginKey(provider, home) === want)
      ?? CLIS.filter((provider) => loginKey(provider) === want && offersDefault(app, provider)).map((provider) => ({ provider }))[0];
    if (!place) return {};
    let row = this.rows().find((one) => sameHome(one, place));
    if (!row) {
      const { email, who } = offer; // a home signed in to another account since gets a new name with it
      this.name(place, { id: randomUUID(), at: this.since(), ...(email ? { email } : {}), ...(who ? { who } : {}) });
      row = this.rows().find((one) => sameHome(one, place));
    }
    const login = row && await this.read(to, row.id);
    this.look();
    return login ? { id: row!.id, login } : {};
  }

  /** "Use" of a plan on the person's device `key`: its login in a home of this PC. A second click waits with the first, another plan of that device for its turn. */
  take(key: string, offer: Pick<DeviceOffer, 'key' | 'name'>): Promise<SharedLogin> {
    const ref = `${key} ${offer.key}`;
    const running = this.taking.get(ref);
    if (running) return running;
    const since = this.since(); // a Remove from here on holds, also for a login on its way
    const run = (this.turns.get(key) ?? Promise.resolve()).then(() => this.fetch(key, offer, since)).finally(() => this.taking.delete(ref));
    this.taking.set(ref, run);
    this.turns.set(key, run.catch(() => undefined));
    return run;
  }

  private async fetch(key: string, { key: want, name }: Pick<DeviceOffer, 'key' | 'name'>, since: number): Promise<SharedLogin> {
    const { no, body } = await this.said(key, { want });
    if (no) throw new WorkforceError('unavailable', `${name} cannot be reached now. Turn it on and try again.`);
    const { id, login } = said(body);
    const provider = (login as Login | undefined)?.provider as ProviderId;
    const cli = CLIS.find((one) => one === provider);
    if (typeof id !== 'string' || !NAME.test(id) || !cli) throw this.failed(name);
    const lock = path.join(firstLogins(this.deps.folder) ?? this.deps.folder, '.line.lock');
    return aloneOnPc(lock, async () => { // another company of the person here may ask for the same plan
      const { app } = this.deps.here();
      let made: string | undefined;
      try {
        const { email, who } = login as Login;
        const known = this.row(id);
        if (known && !this.holds(known, login as Login)) throw this.failed(name); // never another account's plan in its place
        if (!known) {
          made = claimHome(app, this.deps.folder, cli, newId('acc'), true);
          this.name({ provider: cli, home: made }, { id, at: since, ...(email ? { email } : {}), ...(who ? { who } : {}) }, email);
        }
        await this.put(key, id, login);
        const row = this.row(id);
        if (!row?.home || !this.login(row)?.at) throw this.failed(name);
        if (made && homeKey(row.home) === homeKey(made)) made = undefined;
        this.look();
        return { provider: cli, id: path.basename(row.home), home: row.home, signedIn: true, ...(row.email ? { email: row.email } : {}) };
      } finally {
        if (made) { rmSync(made, { recursive: true, force: true }); withdrawHome(app, made); } // nothing came into it
      }
    });
  }

  private failed(name: string): WorkforceError {
    return new WorkforceError('unavailable', `The sign-in of this plan did not come from ${name}. Try again, or add the plan and sign in here.`);
  }

  /** Brings the logins both devices know to the newer one of each. Throws when the other did not answer; one with an older Autark knows none. */
  async meet(key: string): Promise<void> {
    const failed: unknown[] = [];
    for (const { id } of this.rows()) {
      if (!this.deps.own.sure(key)) return;
      try {
        const mine = await this.read(key, id);
        let reply = await this.ask(key, { id, ...(mine ? { at: mine.at } : {}) });
        if (!reply) return;
        if (reply.take && mine) reply = await this.ask(key, { id, login: await this.read(key, id) }) ?? {};
        const newer = reply.login ? await this.put(key, id, reply.login) : undefined;
        if (newer) await this.ask(key, { id, login: newer });
      } catch (error) {
        if (error instanceof NoAnswer) throw error;
        failed.push(error); // the plans after it still meet
      }
    }
    if (failed.length) throw failed[0];
  }

  private async ask(key: string, body: Said): Promise<Said | undefined> {
    const { no, body: reply } = await this.said(key, body);
    if (no === 'unknown') return undefined;
    if (no === 'failed') throw new Error('the other device could not do it');
    if (no) throw new NoAnswer('the other device did not answer');
    return said(reply);
  }

  private async said(key: string, body: Said): Promise<Answered> {
    for (let left = BUSY; ; left--) {
      const given = await this.deps.own.ask(key, KIND, body, ASK_MS);
      if (given.no !== 'busy' || left <= 0) return given;
      await new Promise<void>((resolve) => { setTimeout(resolve, BUSY_MS); });
    }
  }

  /** Watches the homes while a device of the person is on (`changed`: a login was renewed); undefined ends it. */
  listen(changed: (() => void) | undefined): void {
    if (Boolean(changed) === Boolean(this.stop)) return;
    this.stop?.();
    this.stop = changed && this.kind.listen!(() => changed());
  }

  /** Another company here may have taken, moved or removed a plan since. */
  look(): void {
    if (!this.stop) return;
    const now = JSON.stringify(this.rows().map(({ id, home }) => [id, home]));
    if (now === this.seen) return;
    this.seen = now;
    for (const heard of this.changes) heard();
  }
}
