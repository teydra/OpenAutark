// The plans a person signed in to on their other PCs (2.1.164, CEO 22.12.2026: "alle Pläne, die ich irgendwo hab … auf
// allen Geräten"). Each PC of a company asks the person's other PCs in it which plan logins they could offer this company
// (accounts/adoption.ts, only logins that person signed in to: accounts/signer.ts), and shows them with "Use". Use is asked
// of the PC that holds the login: it makes the plan there, as a click at that PC would, and the plan's row and login come
// here the way a plan of one company reaches the person's PCs (devices/sync, encrypted, the newest login wins) – so this
// file copies no login, and a renewed one keeps reaching every PC that runs on it.
// Who may ask: only the person's own PCs, because an answer tells of their other companies. A plan belongs to its person, not
// to a device, so nobody is asked whose PC it is (CEO 23.12.2026: "Das connectest du direkt"): what proves a PC is theirs is
// what lets it hear of their companies too (profile-pc.ts proven). A PC that is listed as theirs and is not is put right in
// Settings › Devices, and hears nothing from then on; one they once said "not mine" about stays refused (`answer` takes it back).
// Beside another CEO that takes the person's own word on the PC that answers (proven), so there offers may go one way only. A
// member's PC neither asks, answers nor uses (forCeo).
// A plan the person removes goes from their other PCs too (accounts/removed-logins.ts): each is told once, by key and time, when it is
// on (plans.removed), and tells its own other PCs what was new to it. A PC that is only listed as theirs is refused, as with
// offers. For this company alone it is told by the plan's id, and heard (accounts/removed-rows.ts).
// Owns: the three methods between PCs, that refusal per PC key, and the last offers heard from each PC (one that is off is still
// named). Never: sends a login, a path or a token, uses a plan without a person's click, or answers a PC that is not proven.

import { createHash } from 'node:crypto';
import path from 'node:path';
import type { Account, NotMyPc, ProviderId } from '../../shared/model/providers.ts';
import { PROVIDER_NAMES } from '../../shared/model/providers.ts';
import type { Device } from '../../shared/model/devices.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { plainLabel } from '../../shared/text/device-label.ts';
import type { DeviceOffer, HomeOffer, OtherPcs, OwnOffer } from '../accounts/adoption.ts';
import { homeKey, homesOf } from '../accounts/company-homes.ts';
import { removedFrom, type RemovedLogin } from '../accounts/removed-logins.ts';
import { rowsFrom, type RemovedRow } from '../accounts/removed-rows.ts';
import { disown, PC_WORD as WORD } from '../accounts/signer.ts';
import { isCeo } from '../company/rules.ts';
import type { Db } from '../db/database.ts';
import type { DeviceRecord } from '../devices/repo.ts';
import type { PeerHandler } from '../devices/rpc-peer.ts';
import type { Logger } from '../contracts.ts';
import { companyFolder } from '../root/companies.ts';
import { companiesOfUser } from '../root/local-users.ts';
import { KvRepo } from '../store/kv.ts';
import { listedAsOwn, proven, type Here } from './profile-pc.ts';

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
  use(key: string, everyone: boolean): Promise<Account>;
  /** The plans the person removed: by whose login it is, and by their ids in this company. */
  removed(): RemovedLogin[];
  removedRows(): RemovedRow[];
  /** What another PC of theirs says of it; true: one of the logins was new here. */
  takeRemoved(logins: readonly RemovedLogin[], rows: readonly RemovedRow[]): Promise<boolean>;
  now(): number;
  log?: Logger;
}

const HEARD = 'plan-pc.heard'; // PC key → what it answered last
const TOLD = 'plan-pc.told'; // PC key → the removed plans it knows of
const ASK_MS = 4000;
const USE_MS = 30_000;
const MAX = 50;
interface Company { label: string; runs(home: string): boolean }
interface Heard { plans: OwnOffer[] }

/** One address or id without a space, control or invisible character: it stands in a line the person reads, or is compared. */
const plain = (value: unknown, form: RegExp): string | undefined => { const text = short(value, 200); return text && form.test(text) ? text : undefined; };
const ADDRESS = /^[^\s\p{C}@]+@[^\s\p{C}@]+$/u;
const WHOSE = /^[^\p{C}\p{Zl}\p{Zp}]+$/u;

/** A PC accepted anew starts without the answer an earlier one got here. */
export function forgetWord(db: Db, pub: string): void {
  new KvRepo(db).delete(WORD, pub);
}

/** What one PC is told of the removals. */
interface Word { logins: RemovedLogin[]; rows: RemovedRow[] }
/** Which removals that is, whatever their order. */
const markOf = ({ logins, rows }: Word): string => createHash('sha256').update([...logins.map(({ key, at }) => `${key} ${at}`), ...rows.map(({ id, at }) => `${id} ${at}`)].sort().join('\n')).digest('hex');
const deny = (): never => { throw new WorkforceError('forbidden', 'This PC does not share its plans with that one.'); };
const short = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined);

/** An answer as this PC takes it: known providers, keys of that provider, plain short texts. */
export function heardFrom(reply: unknown): Heard {
  const { plans } = (reply ?? {}) as { plans?: unknown };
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
  return { plans: out };
}

export class PlanOffers implements OtherPcs {
  private readonly deps: PlanOffersDeps;
  /** What a PC used here since the start: the same click may come twice, when its login is no longer on offer. */
  private readonly made = new Map<string, Promise<Account>>();
  private readonly linked = new Set<string>(); // the PCs that are on
  constructor(deps: PlanOffersDeps) {
    this.deps = deps;
    deps.mesh.register('plans.offers', (_params, from) => this.answerAsk(from), ['ceo']);
    deps.mesh.register('plans.use', (params, from) => this.useHere(from, (params ?? {}) as { key?: unknown; everyone?: unknown }), ['ceo']);
    deps.mesh.register('plans.removed', (params, from) => this.hearRemoved(from, (params ?? {}) as { logins?: unknown; rows?: unknown }), ['ceo']);
  }

  private kv(): KvRepo { return new KvRepo(this.deps.here().db); }

  /** Whether this PC's person is a CEO of this company, or the company knows of none yet. */
  private forCeo(): boolean {
    const { numbers } = this.deps.here();
    const ceos = (numbers?.users() ?? []).filter(isCeo);
    const me = numbers?.self()?.user;
    return !ceos.length || ceos.some((user) => user.n === me);
  }

  /** Refuses on a member's PC. */
  open(): void {
    if (!this.forCeo()) throw new WorkforceError('forbidden', 'Plans from other PCs can only be used here by a CEO of this company.');
  }

  /** The PC with this row is proven to be this person's own. */
  private isMine(id: string): boolean {
    const here = this.deps.here();
    const pc = listedAsOwn(here, this.deps.device(id));
    return !!pc && proven(here, 'pc', pc.pub);
  }

  /** This user's other companies here with the homes their plans run in: a plan that only another user's company runs is
   * offered without a name (a company that changed users keeps its old homes). */
  private companies(): Company[] {
    const { app } = this.deps.here();
    return companiesOfUser(app).flatMap((entry) => {
      const dir = entry.current ? undefined : companyFolder(app, entry.id);
      if (!dir) return [];
      const at = homeKey(dir);
      let homes = new Set<string>();
      using leases = new DisposableStack();
      try { homes = homesOf(dir, leases); } catch { /* it names nothing then */ }
      // a home inside the company's folder is from before the one logins folder
      return [{ label: entry.label, runs: (home: string) => homes.has(home) || home.startsWith(at + path.sep) }];
    });
  }

  /** What such a PC is offered, each named by a company of this user here that runs it. */
  private offersFor(plans: HomeOffer[]): OwnOffer[] {
    if (!plans.length) return [];
    const list = this.companies();
    return plans.map(({ homes, company: _, ...plan }) => {
      const runs = plan.where === 'other-company' ? list.find((company) => homes.some((home) => company.runs(home))) : undefined;
      return { ...plan, ...(runs ? { company: runs.label } : {}) };
    });
  }

  /** plans.offers, from a linked PC. */
  private async answerAsk(from: string): Promise<Heard> {
    if (!listedAsOwn(this.deps.here(), this.deps.device(from))) return deny();
    const mine = (): boolean => this.forCeo() && this.isMine(from);
    if (!mine()) return { plans: [] };
    const all = await this.deps.own();
    return { plans: mine() ? this.offersFor(all).slice(0, MAX) : [] }; // asked again: it may have gone meanwhile
  }

  /** plans.use: this person's click at their other PC, for a login of this PC that it offers that one, or did a moment ago. Only the account's id goes back. */
  private async useHere(from: string, { key, everyone }: { key?: unknown; everyone?: unknown }): Promise<{ id: string }> {
    if (typeof key !== 'string' || key.length > 200 || !this.isMine(from)) return deny();
    const all = await this.deps.own();
    this.open();
    if (!this.isMine(from)) return deny(); // asked again: that may have changed meanwhile
    const click = `${from} ${key}`;
    if (all.some((plan) => plan.key === key)) {
      const use = this.deps.use(key, everyone === true);
      this.made.set(click, use);
      use.catch(() => { if (this.made.get(click) === use) this.made.delete(click); });
    }
    return { id: (await (this.made.get(click) ?? deny())).id };
  }

  /** The person said here that this PC is not theirs. */
  private refused(pub: string): boolean { return this.kv().get<boolean>(WORD, pub) === false; }

  /** What a PC the list has as this person's is told of their removals: all of it once it is proven to be theirs, else what is of this company alone. */
  private wordFor(id: string): Word { return { logins: this.isMine(id) ? this.deps.removed() : [], rows: this.deps.removedRows() }; }

  /** plans.removed: this person removed plans at that PC of theirs. */
  private async hearRemoved(from: string, params: { logins?: unknown; rows?: unknown }): Promise<{ ok: true }> {
    const pub = this.forCeo() ? listedAsOwn(this.deps.here(), this.deps.device(from))?.pub : undefined;
    if (!pub || this.refused(pub)) return deny();
    const mine = this.isMine(from);
    const [said, rows] = [removedFrom(params.logins, this.deps.now()), rowsFrom(params.rows, this.deps.now())];
    const fresh = await this.deps.takeRemoved(mine ? said : [], rows);
    const word = this.wordFor(from);
    if (mine && !word.rows.length && markOf({ logins: said, rows: [] }) === markOf(word)) this.kv().set(TOLD, pub, markOf(word), this.deps.now());
    if (fresh) void this.tellRemoved();
    if (!mine && (said.length || !rows.length)) return deny(); // so that PC says it again: by then it may be proven here
    return { ok: true };
  }

  /** Tells each PC of this person that is on and does not know it yet; one that is off hears it once it is on again (came). Never throws. */
  async tellRemoved(): Promise<void> {
    try { await this.tell(); } catch (error) { this.deps.log?.warn('removed plans not told to the other PCs yet', { error: String(error) }); }
  }

  private async tell(): Promise<void> {
    if (!this.forCeo()) return;
    await Promise.all(this.pcs().filter((pc) => pc.on && !this.refused(pc.pub)).map(async (pc) => {
      const word = this.wordFor(pc.id);
      const mark = markOf(word);
      if ((!word.logins.length && !word.rows.length) || this.kv().get<string>(TOLD, pc.pub) === mark) return;
      try {
        await this.deps.mesh.call(pc.id, 'plans.removed', word, undefined, USE_MS);
        this.kv().set(TOLD, pc.pub, mark, this.deps.now());
      } catch { /* refused, off again or from before this: it is told the next time */ }
    }));
  }

  /** A device's row changed (device.upserted): a PC that just came on hears what it missed. */
  came(device: Pick<Device, 'id' | 'kind' | 'self' | 'status'> | undefined): void {
    if (!device || device.self || device.kind !== 'pc') return;
    if (device.status !== 'online') this.linked.delete(device.id);
    else if (!this.linked.has(device.id)) { this.linked.add(device.id); void this.tellRemoved(); }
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
    for (const ns of [HEARD, WORD, TOLD]) for (const { key } of kv.list(ns)) if (numbers?.deviceByKey(key)?.removedAt !== undefined) kv.delete(ns, key);
  }

  /** Asks the PCs that are on; one that does not answer in time keeps what it said last. */
  async refresh(): Promise<void> {
    if (!this.forCeo()) return;
    const pcs = this.pcs();
    const kv = this.kv();
    if (this.deps.here().numbers?.self()) { // no longer this person's: nothing said about it holds on
      for (const ns of [HEARD, WORD, TOLD]) for (const { key } of kv.list(ns)) if (!pcs.some((pc) => pc.pub === key)) kv.delete(ns, key);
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
    if (!this.forCeo()) return [];
    const kv = this.kv();
    return this.pcs().sort((a, b) => Number(b.on) - Number(a.on))
      .flatMap((pc) => (kv.get<Heard>(HEARD, pc.pub)?.plans ?? []).map((plan) => ({ ...plan, device: pc.id, name: pc.name, on: pc.on })));
  }

  /** "Use" of another PC's offer: made there; the id its row has here once it arrived. */
  async use(offer: Pick<DeviceOffer, 'device' | 'key'>, everyone: boolean): Promise<string> {
    this.open();
    const pc = this.pcs().find((entry) => entry.id === offer.device);
    if (!pc) throw new WorkforceError('not_found', 'That sign-in is not offered any more.');
    if (!pc.on) throw new WorkforceError('unavailable', `${pc.name} is off. Turn it on, then choose Use again.`);
    const reply = await this.deps.mesh.call(pc.id, 'plans.use', { key: offer.key, ...(everyone ? { everyone } : {}) }, undefined, USE_MS);
    const id = short((reply as { id?: unknown } | null)?.id, 100);
    if (!id) throw new WorkforceError('unavailable', `${pc.name} gave no answer. Try again.`);
    return id;
  }

  /** The PCs in their devices that this person said here are not theirs, so that they can take it back. */
  notMine(): NotMyPc[] {
    const kv = this.kv();
    return this.pcs().filter((pc) => kv.get<boolean>(WORD, pc.pub) === false).map(({ id, name }) => ({ device: id, name }));
  }
  /** The person's word, said at this PC, about a PC the list has as theirs. "Not mine" also ends that logins signed in there count as theirs here. */
  answer(device: string, mine: boolean): void {
    const pc = this.pcs().find((entry) => entry.id === device);
    if (!pc) throw new WorkforceError('not_found', 'That PC is not in your devices any more.');
    this.kv().set(WORD, pc.pub, mine, this.deps.now());
    if (!mine) disown(this.deps.here(), pc.pub, this.deps.now());
  }
}
