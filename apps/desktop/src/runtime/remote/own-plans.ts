// Between a person's own PCs with no common company, My ID carries only plan offers and removals.
// The company holding the lines answers for this person on the PC. Each of their companies can ask.
// Use starts the provider's regular sign-in here. There is no request for a session, in either direction.
// Owns: plan.offers, plan.removed, the last offers per device and retrying removals. Never: reads a token,
// creates an account or decides which devices are trusted (person/own-devices.ts).

import { createHash } from 'node:crypto';
import path from 'node:path';
import type { Timers } from '../../shared/flow/timers.ts';
import type { ProviderId } from '../../shared/model/providers.ts';
import { plainLabel } from '../../shared/text/device-label.ts';
import type { DeviceOffer, HomeOffer, OwnOffer } from '../accounts/adoption.ts';
import { defaultLogin, loginDir, loginFiles, oneLogin, personLogins, planWho, sameEmail, sharedLogins } from '../accounts/cli-homes.ts';
import { defaultKey, homeKey } from '../accounts/company-homes.ts';
import { homeLoginKey, loginKey } from '../accounts/dismissed.ts';
import { knownHomes } from '../accounts/home-access.ts';
import { loginIn } from '../accounts/login-file.ts';
import { removedFrom, type RemovedLogin } from '../accounts/removed-logins.ts';
import { offersDefault, surelyOwn } from '../accounts/signer.ts';
import type { Logger } from '../contracts.ts';
import type { OwnDevices, Told } from '../person/own-devices.ts';
import { KvRepo } from '../store/kv.ts';
import { keychainOffers } from './keychain-offer.ts';
import { offeredNow, stillOffered } from './offer-life.ts';
import { planCompanies } from './plan-companies.ts';
import { heardFrom } from './plan-offers.ts';
import { dirOf, siblings, type Here } from './profile-pc.ts';

export interface OwnPlansDeps {
  own: Pick<OwnDevices, 'devices' | 'trusts' | 'ask' | 'on' | 'changed'>;
  offered(): OwnOffer[];
  here(): Here;
  timers: Timers;
  now(): number;
  removed(): RemovedLogin[];
  takeRemoved(logins: readonly RemovedLogin[]): Promise<boolean>;
  log?: Logger;
}

const HEARD = 'own-plan.heard';
const TOLD = 'own-plan.told';
const ASK_MS = 4_000;
const REMOVE_MS = 30_000;
export const LOOK_MS = 5_000;
export const AGAIN_MS = 60_000;
const MAX = 50;
const BATCH = 200; // removedFrom
const fields = (body: unknown): Record<string, unknown> => (body && typeof body === 'object' ? body as Record<string, unknown> : {});
const markOf = (logins: RemovedLogin[]): string => createHash('sha256').update(logins.map(({ key, at }) => `${key} ${at}`).sort().join('\n')).digest('hex');

/** A plan may still live in its original company folder. The folder alone never proves ownership. */
function offerLogins(app: Here['app'], accounts: string) {
  const logins = personLogins(accounts, app);
  const family = app.companies && siblings(app);
  if (!family) return logins;
  const { mine } = knownHomes(app);
  const seen = new Set(logins.map(({ provider, id }) => `${provider}:${id}`));
  for (const entry of [family.own, ...family.others]) {
    const dir = entry.current ? app.dataDir : dirOf(app, entry);
    for (const login of sharedLogins(path.join(dir, 'accounts'))) {
      const { provider, id, home } = login;
      const key = `${provider}:${id}`;
      if (seen.has(key) || !mine.has(homeKey(home))) continue;
      seen.add(key);
      logins.push(login);
    }
  }
  return logins;
}

/** One offer per login, not per folder; prefer a company that uses it. No path, session or company permission leaves this PC. */
export function personOffers(
  { app, db, env, homeDir }: Here & { env?: NodeJS.ProcessEnv; homeDir?: string },
  accounts: string, removed: RemovedLogin[], defaultRemoved: (provider: ProviderId) => number | undefined,
): OwnOffer[] {
  const companies = planCompanies(app, { own: true });
  const keychain = keychainOffers({ app, db });
  const all: HomeOffer[] = [];
  const add = (provider: ProviderId, home: string | undefined, email?: string, who?: string) => {
    const at = home ? homeKey(home) : defaultKey(provider);
    const company = companies.find(({ runs }) => runs(at))?.label;
    all.push({ homes: [at],
      key: home ? homeLoginKey(provider, home) : loginKey(provider), provider, where: home ? 'other-company' : 'this-pc',
      ...(email ? { email } : {}), ...(who ? { who } : {}), ...(company ? { company } : {}),
    });
  };
  for (const { provider, home, signer, signedIn, email: noted } of offerLogins(app, accounts)) {
    if (!(signer ? signer === 'own' : surelyOwn(app, home))) continue;
    if (signedIn === false) continue;
    const email = noted ?? defaultLogin(provider, { CODEX_HOME: home, CLAUDE_CONFIG_DIR: home }).email;
    if (!signedIn && !keychain({ provider, home, email, signedIn })) continue;
    add(provider, home, email, planWho({ provider, home, email }, env, homeDir));
  }
  for (const provider of ['claude', 'codex'] as const) {
    if (!offersDefault(app, provider)) continue;
    const file = loginFiles(provider)[0];
    const dir = file ? loginDir({ provider }, env, homeDir) : undefined;
    if (file && (!dir || !loginIn(provider, dir, file)?.at)) continue;
    // Remove leaves the person's own CLI signed in. Do not offer it again until they use it anew.
    const after = defaultRemoved(provider);
    if (after !== undefined && !planCompanies(app, { own: true, after }).some(({ runs }) => runs(defaultKey(provider)))) continue;
    const { email, who } = defaultLogin(provider, env, homeDir);
    if (!file && !keychain({ provider, email, after })) continue;
    add(provider, undefined, email, who);
  }
  const out: OwnOffer[] = [];
  const live = offeredNow(app, all, removed);
  for (const { homes: _, ...plan } of live.sort((a, b) => Number(Boolean(b.company)) - Number(Boolean(a.company)))) {
    if (!out.some((one) => one.provider === plan.provider && sameEmail(one.email, plan.email) && oneLogin(one.who, plan.who))) out.push(plan);
  }
  return out;
}

export class OwnPlans {
  private readonly deps: OwnPlansDeps;
  private readonly off: Array<() => void>;
  private readonly on = new Set<string>();
  private readonly steps = new Map<string, boolean>();
  private readonly again = new Map<string, number>();
  private seen = '';
  private timer: unknown;
  private closed = false;

  constructor(deps: OwnPlansDeps) {
    this.deps = deps;
    const { own } = deps;
    this.off = [
      own.on('plan.offers', () => ({ plans: deps.offered().slice(0, MAX) })),
      own.on('plan.removed', (told) => this.hearRemoved(told)),
      own.changed(() => this.meet()),
    ];
    this.meet();
  }

  close(): void {
    this.closed = true;
    for (const end of this.off.splice(0)) end();
    this.on.clear();
    if (this.timer !== undefined) this.deps.timers.clear(this.timer);
  }

  private kv(): KvRepo { return new KvRepo(this.deps.here().db); }

  /** An offline PC keeps its last offers. A removal invalidates them, even if they arrive after the click. */
  async refresh(): Promise<void> {
    const { own } = this.deps;
    const devices = own.devices();
    const kv = this.kv();
    for (const { key } of kv.list(HEARD)) if (!devices.some((device) => device.key === key)) kv.delete(HEARD, key);
    if (!devices.length) return;
    await Promise.all(devices.filter(({ online }) => online !== false).map(async ({ key }) => {
      const { no, body } = await own.ask(key, 'plan.offers', {}, ASK_MS);
      if (this.closed || no || !own.trusts(key)) return;
      const plans = heardFrom(body).plans.filter(({ provider }) => provider === 'claude' || provider === 'codex');
      kv.set(HEARD, key, { plans }, this.deps.now());
    }));
  }

  list(): DeviceOffer[] {
    const devices = this.deps.own.devices();
    if (!devices.length) return [];
    const kv = this.kv();
    const removed = this.deps.removed();
    // Only the opaque offer reference goes to the window and the company-wide "Not here" list.
    const { numbers } = this.deps.here();
    const scope = [numbers?.device(1)?.key, numbers?.self()?.user];
    return devices.flatMap(({ key, name, online }) => {
      if (!this.deps.own.trusts(key)) return [];
      const last = kv.get<{ plans: OwnOffer[] }>(HEARD, key);
      if (!last) return [];
      return stillOffered(last.plans, removed).map((plan): DeviceOffer => ({
        ...plan, device: 'own:' + createHash('sha256').update(JSON.stringify([...scope, key, plan.key])).digest('hex').slice(0, 32),
        name: plainLabel(name ?? '') || 'Another PC', on: online === true, providerSignIn: true,
      }));
    });
  }

  /** One sender for all companies. Their removal record is shared, so the line holder also checks it on each tick. */
  async tellRemoved(): Promise<void> {
    if (this.closed || !this.on.size) return;
    this.seen = markOf(this.deps.removed());
    await Promise.all([...this.on].map((key) => this.step(key)));
  }

  /** A change during a send needs one more look when the answer comes. */
  private async step(key: string): Promise<void> {
    if (this.steps.has(key)) { this.steps.set(key, true); return; }
    do {
      this.steps.set(key, false);
      this.again.delete(key);
      try { await this.tell(key); } catch {
        this.later(key);
        this.deps.log?.warn('plan removals not sent to another own device yet');
      }
    } while (!this.closed && this.steps.get(key));
    this.steps.delete(key);
  }

  private async tell(key: string): Promise<void> {
    const logins = this.deps.removed();
    if (!logins.length) return;
    const mark = markOf(logins);
    if (this.kv().get<string>(TOLD, key) === mark) return;
    for (let i = 0; i < logins.length; i += BATCH) {
      if (this.closed) return;
      if (!this.deps.own.trusts(key)) { this.later(key); return; }
      const { no, body } = await this.deps.own.ask(key, 'plan.removed', { logins: logins.slice(i, i + BATCH) }, REMOVE_MS);
      if (no || fields(body).ok !== true) { if (no !== 'unknown') this.later(key); return; }
    }
    if (!this.closed) this.kv().set(TOLD, key, mark, this.deps.now());
  }

  private later(key: string): void {
    if (this.on.has(key)) this.again.set(key, this.deps.now() + AGAIN_MS);
  }

  /** Keep the same time as the company route. Retiming at each hop would turn an echo into another removal. */
  private async hearRemoved({ body }: Told): Promise<{ ok: true }> {
    const said = removedFrom(fields(body).logins, this.deps.now());
    if (said.length && await this.deps.takeRemoved(said)) void this.tellRemoved();
    return { ok: true };
  }

  /** Only the process with online devices needs to look again. */
  private meet(): void {
    if (this.closed) return;
    const on = new Set(this.deps.own.devices().filter(({ online }) => online).map(({ key }) => key));
    for (const key of this.on) if (!on.has(key)) { this.on.delete(key); this.again.delete(key); }
    if (!this.on.size && on.size) this.seen = markOf(this.deps.removed());
    for (const key of on) if (!this.on.has(key)) { this.on.add(key); void this.step(key); }
    if (this.on.size) this.timer ??= this.deps.timers.set(() => this.tick(), LOOK_MS);
    else if (this.timer !== undefined) { this.deps.timers.clear(this.timer); this.timer = undefined; }
  }

  private tick(): void {
    this.timer = undefined;
    if (this.closed || !this.on.size) return;
    this.look();
    this.timer = this.deps.timers.set(() => this.tick(), LOOK_MS);
  }

  /** Another company may have removed a plan while the company holding the lines stayed open. */
  look(): void {
    if (this.closed || !this.on.size) return;
    const mark = markOf(this.deps.removed());
    const now = this.deps.now();
    for (const key of this.on) if (mark !== this.seen || (this.again.get(key) ?? Infinity) <= now) void this.step(key);
    this.seen = mark;
  }
}
