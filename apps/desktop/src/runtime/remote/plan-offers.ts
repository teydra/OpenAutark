// The plans a person signed in to on their other PCs (2.1.164, CEO 22.12.2026: "alle Pläne, die ich irgendwo hab … auf
// allen Geräten"). Each PC of a company asks the person's other PCs in it which plan logins they could offer this company
// (accounts/adoption.ts, only logins that person signed in to: accounts/signer.ts), and shows them with "Use". Use is asked
// of the PC that holds the login: it makes the plan there, as a click at that PC would, and the plan's row and login come
// here the way a plan of one company reaches the person's PCs (devices/sync, encrypted, the newest login wins) – so this
// file copies no login, and a renewed one keeps reaching every PC that runs on it.
// Who may ask: the devices list is no proof that a PC is this person's (a member's PC can add an entry to it), and an
// answer tells of the person's other companies. So this PC answers only a PC it has its person's word for: accepted for
// the account (profile-pc.ts covered, without the companies left out there), or "It is mine" said here once (`answer`).
// Until then the asking PC gets no plan, only that the word is missing, and this PC shows the question.
// In a company with another CEO than this PC's person nothing of this is offered yet: neither PC asks, answers or uses (only).
// Owns: the two methods between PCs, that word per PC key, and the last offers heard from each PC (one that is off is still
// named). Never: sends a login, a path or a token, uses a plan without a person's click, or answers a PC without the word.

import path from 'node:path';
import type { Account, PlanPcs, ProviderId } from '../../shared/model/providers.ts';
import { PROVIDER_NAMES } from '../../shared/model/providers.ts';
import type { Device } from '../../shared/model/devices.ts';
import { folderOf } from '../../shared/model/companies.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { plainLabel } from '../../shared/text/device-label.ts';
import type { DeviceOffer, HomeOffer, OtherPcs, OwnOffer } from '../accounts/adoption.ts';
import { homeKey, homesOf, otherCompanies } from '../accounts/company-homes.ts';
import { disown, PC_WORD as WORD } from '../accounts/signer.ts';
import { isCeo } from '../company/rules.ts';
import type { Db } from '../db/database.ts';
import type { DeviceRecord } from '../devices/repo.ts';
import type { PeerHandler } from '../devices/rpc-peer.ts';
import { companyFolder, listCompanies } from '../root/companies.ts';
import { KvRepo } from '../store/kv.ts';
import { covered, listedAsOwn, type Here } from './profile-pc.ts';

export interface PlanOffersDeps {
  here(): Here;
  device(id: string): DeviceRecord | undefined;
  mesh: {
    list(): Device[];
    online(id: string): boolean;
    call(id: string, method: string, params: unknown, signal?: AbortSignal, timeoutMs?: number): Promise<unknown>;
    register(method: string, handler: PeerHandler, kinds: readonly 'ceo'[]): void;
  };
  /** This PC's own offers for this company, and "Use" of one of them (accounts/adoption.ts). */
  own(): Promise<HomeOffer[]>;
  use(key: string): Promise<Account>;
  now(): number;
}

const ASKED = 'plan-pc.asked'; // PC key → it asked while the word was missing
const HEARD = 'plan-pc.heard'; // PC key → what it answered last
const ASK_MS = 4000;
const USE_MS = 30_000;
const MAX = 50;
interface Company { folder: string; label: string; runs(home: string): boolean }
interface Heard { plans: OwnOffer[]; ask?: true }

/** One address or id without a space, control or invisible character: it stands in a line the person reads, or is compared. */
const plain = (value: unknown, form: RegExp): string | undefined => { const text = short(value, 200); return text && form.test(text) ? text : undefined; };
const ADDRESS = /^[^\s\p{C}@]+@[^\s\p{C}@]+$/u;
const WHOSE = /^[^\p{C}\p{Zl}\p{Zp}]+$/u;

/** A PC accepted anew starts without the answer an earlier one got here. */
export function forgetWord(db: Db, pub: string): void {
  const kv = new KvRepo(db);
  for (const ns of [WORD, ASKED]) kv.delete(ns, pub);
}

const deny = (): never => { throw new WorkforceError('forbidden', 'This PC does not share its plans with that one.'); };
const short = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined);

/** An answer as this PC takes it: known providers, keys of that provider, plain short texts. */
export function heardFrom(reply: unknown): Heard {
  const { plans, ask } = (reply ?? {}) as { plans?: unknown; ask?: unknown };
  const out: OwnOffer[] = [];
  for (const value of (Array.isArray(plans) ? plans : []).slice(0, MAX)) {
    const plan = (value ?? {}) as Record<string, unknown>;
    const provider = short(plan.provider, 40) as ProviderId | undefined;
    const key = short(plan.key, 200);
    if (!provider || !Object.hasOwn(PROVIDER_NAMES, provider) || !key?.startsWith(`${provider}:`)) continue;
    const email = plain(plan.email, ADDRESS);
    const who = plain(plan.who, WHOSE);
    const company = plainLabel(short(plan.company, 80) ?? '');
    out.push({
      key, provider, where: plan.where === 'this-pc' ? 'this-pc' : 'other-company',
      ...(email ? { email } : {}), ...(who ? { who } : {}), ...(company ? { company } : {}), ...(plan.declined === true ? { declined: true as const } : {}),
    });
  }
  return { plans: out, ...(ask === true ? { ask: true as const } : {}) };
}

export class PlanOffers implements OtherPcs {
  private readonly deps: PlanOffersDeps;
  /** What a PC used here since the start: the same click may come twice, when its login is no longer on offer. */
  private readonly made = new Map<string, Promise<Account>>();
  constructor(deps: PlanOffersDeps) {
    this.deps = deps;
    deps.mesh.register('plans.offers', (_params, from) => this.answerAsk(from), ['ceo']);
    deps.mesh.register('plans.use', (params, from) => this.useHere(from, (params as { key?: unknown } | null)?.key), ['ceo']);
  }

  private kv(): KvRepo { return new KvRepo(this.deps.here().db); }

  /** Whether no other user of this company is a CEO. */
  private only(): boolean {
    const { numbers } = this.deps.here();
    const me = numbers?.self()?.user;
    return !(numbers?.users() ?? []).some((user) => user.n !== me && isCeo(user));
  }

  /** Refuses while the company has another CEO. */
  open(): void {
    if (!this.only()) throw new WorkforceError('forbidden', 'This company has another CEO, so plans from your other PCs cannot be used here yet.');
  }

  /** The company folders whose plans the PC with this row may not hear of; undefined without this person's word for it. */
  private leftOut(id: string): string[] | undefined {
    const here = this.deps.here();
    const record = this.deps.device(id);
    const pc = listedAsOwn(here, record);
    const word = pc && this.kv().get<boolean>(WORD, pc.pub);
    if (!pc || word === false) return undefined;
    return covered(here, record)?.except ?? (word === true ? [] : undefined);
  }

  /** The other companies here with the homes their plans run in; `all`: every one of them could be read. */
  private companies(): { all: boolean; list: Company[] } {
    const { app } = this.deps.here();
    const list: Company[] = [];
    let all = true;
    let dirs: string[] = [];
    try { dirs = otherCompanies(app).map(homeKey); } catch { all = false; }
    for (const entry of listCompanies(app)) {
      const dir = entry.current ? undefined : companyFolder(app, entry.id);
      if (!dir) continue;
      const at = homeKey(dir);
      dirs = dirs.filter((other) => other !== at);
      let homes = new Set<string>();
      using leases = new DisposableStack();
      try { homes = homesOf(dir, leases); } catch { all = false; }
      // a home inside the company's folder is from before the one logins folder
      list.push({ folder: folderOf(entry), label: entry.label, runs: (home) => homes.has(home) || home.startsWith(at + path.sep) });
    }
    return { all: all && !dirs.length, list };
  }

  /**
   * What such a PC may be offered, each named by a company here that runs it: nothing that only companies left out run. With
   * any left out, one that no company is known to run counts as theirs, unless it is a CLI's own and every company was read.
   */
  private offersFor(plans: HomeOffer[], except: string[]): OwnOffer[] {
    if (!plans.length) return [];
    const { all, list } = this.companies();
    return plans.flatMap(({ homes, company: _, ...plan }) => {
      const runs = list.filter((company) => homes.some((home) => company.runs(home)));
      const free = runs.find(({ folder }) => !except.includes(folder));
      if (!free && except.length && (runs.length || !all || plan.where !== 'this-pc')) return [];
      return [{ ...plan, ...(free && plan.where === 'other-company' ? { company: free.label } : {}) }];
    });
  }

  /** plans.offers, from a linked PC. */
  private async answerAsk(from: string): Promise<Heard> {
    const pc = listedAsOwn(this.deps.here(), this.deps.device(from));
    if (!pc) return deny();
    if (!this.only()) return { plans: [] };
    const except = this.leftOut(from);
    if (except) {
      const all = await this.deps.own();
      return { plans: this.only() ? this.offersFor(all, except).slice(0, MAX) : [] };
    }
    if (this.kv().get<boolean>(WORD, pc.pub) === false) return { plans: [] };
    this.kv().insert(ASKED, pc.pub, true, this.deps.now());
    return { plans: [], ask: true };
  }

  /** plans.use: this person's click at their other PC, for a login of this PC that it offers that one, or did a moment ago. Only the account's id goes back. */
  private async useHere(from: string, key: unknown): Promise<{ id: string }> {
    if (typeof key !== 'string' || key.length > 200 || !this.leftOut(from)) return deny();
    const all = await this.deps.own();
    this.open();
    const except = this.leftOut(from); // read again: the word may have gone meanwhile
    if (!except) return deny();
    const click = `${from} ${key}`;
    if (this.offersFor(all, except).some((plan) => plan.key === key)) {
      const use = this.deps.use(key);
      this.made.set(click, use);
      use.catch(() => { if (this.made.get(click) === use) this.made.delete(click); });
    }
    return { id: (await (this.made.get(click) ?? deny())).id };
  }

  /** The other PCs the list has as this person's. */
  private pcs(): Array<{ id: string; name: string; pub: string; on: boolean }> {
    const here = this.deps.here();
    return this.deps.mesh.list().flatMap((device) => {
      const pc = device.self || device.kind !== 'pc' ? undefined : listedAsOwn(here, this.deps.device(device.id));
      return pc ? [{ id: device.id, name: plainLabel(device.name) || 'Another PC', pub: pc.pub, on: this.deps.mesh.online(device.id) }] : [];
    });
  }

  /** A PC the list has as removed loses what was said about it, at once: accepted again, also at another PC, it starts anew. */
  forgetRemoved(): void {
    const kv = this.kv();
    const { numbers } = this.deps.here();
    for (const ns of [HEARD, WORD, ASKED]) for (const { key } of kv.list(ns)) if (numbers?.deviceByKey(key)?.removedAt !== undefined) kv.delete(ns, key);
  }

  /** Asks the PCs that are on; one that does not answer in time keeps what it said last. */
  async refresh(): Promise<void> {
    if (!this.only()) return;
    const pcs = this.pcs();
    const kv = this.kv();
    if (this.deps.here().numbers?.self()) { // no longer this person's: nothing said about it holds on
      for (const ns of [HEARD, WORD, ASKED]) for (const { key } of kv.list(ns)) if (!pcs.some((pc) => pc.pub === key)) kv.delete(ns, key);
    }
    await Promise.all(pcs.filter((pc) => pc.on).map(async (pc) => {
      try {
        kv.set(HEARD, pc.pub, heardFrom(await this.deps.mesh.call(pc.id, 'plans.offers', {}, undefined, ASK_MS)), this.deps.now());
      } catch (error) {
        const code = (error as { code?: unknown } | null)?.code;
        if (code === 'forbidden' || code === 'not_found') kv.delete(HEARD, pc.pub); // it shares nothing, or is from before
      }
    }));
  }

  /** The offers of this person's other PCs as last heard, those of PCs that are on first. */
  list(): DeviceOffer[] {
    if (!this.only()) return [];
    const kv = this.kv();
    return this.pcs().sort((a, b) => Number(b.on) - Number(a.on))
      .flatMap((pc) => (kv.get<Heard>(HEARD, pc.pub)?.plans ?? []).map((plan) => ({ ...plan, device: pc.id, name: pc.name, on: pc.on })));
  }

  /** "Use" of another PC's offer: made there; the id its row has here once it arrived. */
  async use(offer: Pick<DeviceOffer, 'device' | 'key'>): Promise<string> {
    this.open();
    const pc = this.pcs().find((entry) => entry.id === offer.device);
    if (!pc) throw new WorkforceError('not_found', 'That sign-in is not offered any more.');
    if (!pc.on) throw new WorkforceError('unavailable', `${pc.name} is off. Turn it on, then choose Use again.`);
    const reply = await this.deps.mesh.call(pc.id, 'plans.use', { key: offer.key }, undefined, USE_MS);
    const id = short((reply as { id?: unknown } | null)?.id, 100);
    if (!id) throw new WorkforceError('unavailable', `${pc.name} gave no answer. Try again.`);
    return id;
  }

  /** Which PCs wait for this person's word here (`asks`), which have it (`said`), and which wait for it at that PC (`waits`, their names). */
  words(): PlanPcs | undefined {
    const kv = this.kv();
    const pcs = this.pcs();
    const only = this.only(); // else no question: the answer would offer nothing
    const asks = pcs.filter((pc) => only && kv.has(ASKED, pc.pub) && !this.leftOut(pc.id) && kv.get<boolean>(WORD, pc.pub) !== false).map(({ id, name }) => {
      const added = this.deps.device(id)?.pairedAt;
      return { device: id, name, ...(added ? { added } : {}) };
    });
    const said = pcs.flatMap(({ id, name, pub }) => { const mine = kv.get<boolean>(WORD, pub); return mine === undefined ? [] : [{ device: id, name, mine }]; });
    const waits = pcs.filter((pc) => only && kv.get<Heard>(HEARD, pc.pub)?.ask).map(({ name }) => name);
    return asks.length || waits.length || said.length ? { asks, waits, ...(said.length ? { said } : {}) } : undefined;
  }

  /** The person's word, said at this PC, about a PC the list has as theirs. "Not mine" also ends that logins signed in there count as theirs here. */
  answer(device: string, mine: boolean): void {
    const pc = this.pcs().find((entry) => entry.id === device);
    if (!pc) throw new WorkforceError('not_found', 'That PC is not in your devices any more.');
    this.kv().set(WORD, pc.pub, mine, this.deps.now());
    this.kv().delete(ASKED, pc.pub);
    if (!mine) disown(this.deps.here(), pc.pub, this.deps.now());
  }
}
