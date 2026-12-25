// "Add to this device" (CEO 23.12.2026): a company the person has on one of their devices is offered on their others and
// lands there only when they tap it. An offer names the company – its public key, name and picture – and the device that has
// it: no key, no sign-in, no data. This PC offers what its other company folders of the same local profile hold, to a live
// device of this company's own person only: their number in the list, and – where another person's device could have put it
// there – a proof kept here (profile-pc.ts proven). It asks that person's other PCs for theirs (account.offers), whose last
// answer is kept: a PC that is off or gives no answer stays named with its companies. No answer is never a "no" (CEO 25.12.2026,
// whose phone sent him to a PC that was off while the one that was on hung): only a company or a PC that refuses is left out.
// The tap brings the device in as that person's, by the company's own rules (standing.ts): one that was never there, left by
// itself or was taken out by its own person comes in at once; one that another person took out needs one Accept there, and
// the offer carries the Company ID for that request. A phone linked to one PC gets a company of another one through the first
// (account.phone) – with its own signature, so no PC adds a device in a phone's name.
// Owns: what is offered to whom, the kept answers, and the way of one tap. Never: brings a company to a device by itself,
// offers one to someone else's device, or decides who may come in (service.ts).
import type { CompanyEntry } from '../../shared/model/companies.ts';
import type { Device } from '../../shared/model/devices.ts';
import type { Added, Offer } from '../../shared/model/remote.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { addOk, isMark } from '../../shared/company/index.ts';
import type { Bus } from '../bus.ts';
import type { Logger } from '../contracts.ts';
import type { DeviceRecord } from '../devices/repo.ts';
import type { PeerHandler } from '../devices/rpc-peer.ts';
import { callCompany, companyRuns, withPictures } from '../root/companies.ts';
import { KvRepo } from '../store/kv.ts';
import { heldKey, sameName, storedPerson } from './company-keys.ts';
import { startCompany } from './follow-lock.ts';
import { GRANT_MS, NOT_ADDED, addingSince, dirOf, followCompany, followedBy, grantForPc, heldHere, ownPc, proven, provenPc, siblings, tidyFollows, type FollowDeps, type Here, type PcGrant } from './profile-pc.ts';
import { grantPhone, ownerOf } from './profile-phone.ts';

/** The device that asks, as this PC's list knows it: `key` its key here, `mark` what it says about itself. */
export interface Asking { kind: 'pc' | 'phone'; name: string; key?: string; mark?: string }
/** How that device stands with a company (standing.ts): it comes in by its tap, or needs an Accept there. */
export interface Standing { as: 'tap' | 'accept'; code?: string }

const KEPT = 'account-offers';
const OFFERS_MAX = 20;
/** The phones cut the PCs an offer names at this length (relay/Offers.java, CompanyOffers.swift). */
const ON_MAX = 80;
/** A company's picture goes along up to this size; a bigger one shows the first letter. */
const ICON_MAX = 48_000;
const ASK_MS = 6_000;
/** A company just started for a tap answers slowly on a busy PC; one that runs is asked only this long for the list. */
const STARTED_MS = 30_000;
const STANDING_MS = 5_000;
/** So long after this runtime's start, an add that a restart broke off is tidied away (profile-pc.ts tidyFollows). */
const TIDY_MS = 30_000;
const KEY = /^[A-Za-z0-9_-]{43}$/;
/** The kinds the app makes itself and the phones show (ui/pwa/phone-companies.ts). */
const ICON = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const errorText = (error: unknown) => String((error as Error)?.message ?? error);
/** Nobody answered – too slow, or the call broke off –, which is no "no": the company, or that PC, still has what it had. */
const silent = (error: unknown): boolean => error instanceof WorkforceError && (error.code === 'timeout' || error.code === 'unavailable');
const isKey = (value: unknown): value is string => typeof value === 'string' && KEY.test(value);

/** An offer from another PC, every field checked; `on` is that PC's name in this one's own list. */
function readOffer(value: unknown, on: string): Offer | undefined {
  const { key, name, icon, ask, code } = (value ?? {}) as Partial<Record<keyof Offer, unknown>>;
  if (!isKey(key) || typeof name !== 'string' || !name.trim()) return undefined;
  return {
    key, name: name.trim().slice(0, 80), on, ...(typeof icon === 'string' && icon.length <= ICON_MAX && ICON.test(icon) ? { icon } : {}),
    ...(ask === true ? { ask: true as const, ...(typeof code === 'string' && /^\d{9}$/.test(code) ? { code } : {}) } : {}),
  };
}
const readOffers = (reply: unknown, on: string): Offer[] => {
  const list = (reply as { offers?: unknown } | null)?.offers;
  return Array.isArray(list) ? list.slice(0, OFFERS_MAX).flatMap((value) => readOffer(value, on) ?? []) : [];
};
const readAdded = (value: unknown): Added => {
  const { grant, ask, code, error } = (value ?? {}) as Record<string, unknown>;
  if (grant && typeof grant === 'object') return { grant };
  if (ask === true && typeof code === 'string' && /^\d{9}$/.test(code)) return { ask: true, code };
  return { error: typeof error === 'string' ? error.slice(0, 200) : NOT_ADDED };
};

export interface OffersDeps extends Omit<FollowDeps, 'mesh' | 'mark' | keyof Here> {
  bus: Bus;
  log: Logger;
  mesh: { register(method: string, handler: PeerHandler, kinds: readonly 'ceo'[]): void; call: FollowDeps['mesh']; online(deviceId: string): boolean };
  here(): Here;
  /** This PC's name in its list. */
  name(): string;
  records(): DeviceRecord[];
  /** What the device with this key said about itself (devices/marks.ts); without a key: this PC. */
  mark(key?: string): string | undefined;
  /** Whether the device with this key is known by this mark here (devices/marks.ts isDevice). */
  isDevice(key: string, mark: string): boolean;
  now(): number;
}

export class AccountOffers {
  private readonly deps: OffersDeps;
  private readonly offs: Array<() => void> = [];
  private readonly linked = new Set<string>();
  private tidy?: ReturnType<typeof setTimeout>;

  constructor(deps: OffersDeps) { this.deps = deps; }

  start(): void {
    const { bus, mesh, log } = this.deps;
    this.tidy = setTimeout(() => void this.tidyNow().catch((error: unknown) => log.warn('broken off adds were not tidied', { error: errorText(error) })), TIDY_MS);
    this.tidy.unref();
    mesh.register('account.offers', (params, from) => this.asked(params, from), ['ceo']);
    mesh.register('account.phone', (params, from) => this.phoneThrough(params, from), ['ceo']);
    mesh.register('account.companies', async () => ({ companies: [] }), ['ceo']); // a PC before 23.12.2026 takes every company named here by itself
    mesh.register('account.grant', (params, from) => this.grant(params, from), ['ceo']);
    this.offs.push(bus.on('link.up', ({ deviceId }) => { this.linked.delete(deviceId); })); // the answer over the link before may be lost: ask again
    this.offs.push(bus.on('device.upserted', (device: Device) => { // the kept list is as new as the last time that PC was here
      if (!device || device.self || device.kind !== 'pc') return;
      if (device.status !== 'online') { this.linked.delete(device.id); return; }
      if (this.linked.has(device.id)) return;
      this.linked.add(device.id);
      void this.fromPc(device.id).catch(() => undefined);
    }));
  }
  stop(): void { clearTimeout(this.tidy); for (const off of this.offs.splice(0)) off(); }
  tidyNow(): Promise<void> { return tidyFollows({ ...this.deps, app: this.deps.here().app }); }

  /** The companies this PC lacks and the person's other PCs have; one that is being added stays in the list until it is here. */
  async forThisPc(): Promise<Offer[]> {
    const { app } = this.deps.here();
    const held = heldHere(app, this.deps.ownKey(), this.deps.read);
    if (!held) throw new WorkforceError('unavailable', 'A company on this PC is busy. Try again in a moment.');
    return (await this.others()).flatMap((offer) => {
      const adding = addingSince(app, offer.key);
      return adding !== undefined ? { ...offer, adding } : held.includes(offer.key) ? [] : offer;
    });
  }

  /** What a linked phone of this company's own person can add: the companies here and on the person's other PCs. */
  async forPhone(deviceId: string, said?: unknown): Promise<Offer[]> {
    const phone = this.phone(deviceId, said);
    if (!phone) return [];
    return merged([await this.local(phone), await this.others(phone)]);
  }

  /** The phone tapped "Add to this device": the company's grant for the new key it made, or what it takes instead. */
  async addToPhone(deviceId: string, input: unknown): Promise<Added> {
    const { company, device, mark, sig } = (input ?? {}) as Record<string, unknown>;
    const phone = this.phone(deviceId, mark);
    const pub = (device as { pub?: unknown } | null)?.pub;
    if (!phone?.key || !isKey(company) || !isKey(pub) || pub === phone.key || !await addOk(phone.key, company, pub, sig)) return { error: 'This phone cannot add companies here.' };
    const own = this.siblingWith(company);
    const now = () => this.phone(deviceId, mark);
    const here = own && await this.bring(own, now, phone.key, pub);
    if (here) return here;
    let on = own !== undefined, off: string | undefined; // `on`: a PC that is on has it, so no other one has to be turned on
    for (const pc of this.pcs()) {
      const kept = this.kept(pc).find((offer) => offer.key === company);
      if (!this.deps.mesh.online(pc.id)) { if (kept) off = orOn(off, kept.on); continue; }
      if (!kept && !(await this.fromPc(pc.id).catch(() => [])).some((offer) => offer.key === company)) continue;
      if (now()?.key !== phone.key) return { error: NOT_ADDED }; // taken out while another one was asked
      try {
        return readAdded(await this.deps.mesh.call(pc.id, 'account.phone', { company, phone: phone.key, device: { pub }, ...(phone.mark ? { mark: phone.mark } : {}), sig }, undefined, GRANT_MS));
      } catch (error) {
        if (silent(error)) on = true;
        this.deps.log.warn('another PC did not add its company to a phone', { error: errorText(error) });
      }
    }
    return off !== undefined && !on ? { off: true, on: off } : { error: NOT_ADDED };
  }

  /** "Add to this device" on this PC: the company is here afterwards, or `ask`: the request it takes. A second tap waits with the first. */
  async addHere(key: string): Promise<{ ok: true; id: string } | { ask: true; code: string }> {
    const { app } = this.deps.here();
    if (addingSince(app, key) !== undefined) return { ok: true, id: await followedBy({ ...this.deps, app }, key) };
    const offer = (await this.forThisPc()).find((one) => one.key === key);
    if (!offer) throw new WorkforceError('not_found', 'None of your devices offers this company now.');
    if (offer.off) throw new WorkforceError('unavailable', `Offline now. Turn on ${offer.on} to add ${offer.name}.`);
    if (offer.ask) {
      if (offer.code) return { ask: true, code: offer.code };
      throw new WorkforceError('unavailable', NOT_ADDED);
    }
    const peer = this.pcs().find((pc) => this.deps.mesh.online(pc.id) && this.kept(pc).some((one) => one.key === key && !one.ask));
    if (!peer) throw new WorkforceError('unavailable', NOT_ADDED);
    const { deps } = this;
    try {
      return { ok: true, id: await followCompany({ ...deps, ...deps.here(), mesh: (...args) => deps.mesh.call(...args) }, peer.id, key) };
    } catch (error) { // it did not run there until this tap, so only now it could say that somebody took this PC out
      const now = (await this.fromPc(peer.id).catch(() => [])).find((one) => one.key === key);
      if (now?.ask && now.code) return { ask: true, code: now.code };
      throw error;
    }
  }

  // ---------------------------------------------------------------- what this PC has

  /** The other companies of this local profile here, each as it stands with that device; one that does not run or gives no answer is offered when it is the same person's, and looks at the tap. */
  private async local(device: Asking): Promise<Offer[]> {
    const { app, numbers } = this.deps.here();
    const { read = heldKey, person: whose = storedPerson, runs = companyRuns } = this.deps;
    const person = numbers?.user(numbers.self()?.user ?? 0)?.name.trim();
    const mine = person ? siblings(app) : undefined;
    if (!mine || !person) return [];
    const pictured = withPictures(app, mine.others.slice(0, OFFERS_MAX));
    const offers = await Promise.all(pictured.map(async (entry): Promise<Offer | undefined> => {
      const dir = dirOf(app, entry);
      const key = read(dir);
      if (!isKey(key)) return undefined;
      const offer: Offer = { key, name: entry.label.slice(0, 80), on: this.deps.name(), ...(entry.logo && entry.logo.length <= ICON_MAX && ICON.test(entry.logo) ? { icon: entry.logo } : {}) };
      const stands = runs(dir) ? await this.standing(entry, mine.own.folder, person, device) : 'silent';
      if (stands === 'silent') return sameName(whose(dir) ?? '') === sameName(person) ? offer : undefined;
      return stands && (stands.as === 'tap' ? offer : { ...offer, ask: true, ...(stands.code ? { code: stands.code } : {}) });
    }));
    return merged([offers.filter((offer): offer is Offer => offer !== undefined)]);
  }

  /** undefined: that company says no, or names nobody here as the person. */
  private async standing(entry: CompanyEntry, folder: string, person: string, device: Asking, timeoutMs = STANDING_MS): Promise<Standing | 'silent' | undefined> {
    try {
      const reply = await (this.deps.call ?? callCompany)(dirOf(this.deps.here().app, entry), 'profiles.standing', { folder, person, device }, { timeoutMs }) as Partial<Standing> | null;
      return reply?.as === 'tap' || reply?.as === 'accept' ? { as: reply.as, ...(reply.code ? { code: reply.code } : {}) } : undefined;
    } catch (error) { return silent(error) ? 'silent' : undefined; }
  }

  private siblingWith(company: string): CompanyEntry | undefined {
    const { app } = this.deps.here();
    const { read = heldKey } = this.deps;
    return siblings(app)?.others.find((entry) => read(dirOf(app, entry)) === company);
  }

  /** A company here that does not run starts for the tap: only it decides who comes in. */
  private async started(entry: CompanyEntry): Promise<void> {
    const { runs = companyRuns, startMs, time, open } = this.deps;
    await startCompany(dirOf(this.deps.here().app, entry), { runs, open: () => open({ id: entry.id, background: true }), startMs, time });
  }

  /**
   * A company of this PC for the phone's new key, as it stands there. `now`: the phone with `key` as this list has it at that
   * moment – that company may take minutes to start, and a phone (or the PC it came through) taken out meanwhile gets nothing.
   * undefined: that company gives no answer, and nobody comes in without one.
   */
  private async bring(entry: CompanyEntry, now: () => Asking | undefined, key: string, pub: string): Promise<Added | undefined> {
    const wanted = () => now()?.key === key;
    try {
      await this.started(entry);
      const { app, numbers } = this.deps.here();
      const mine = siblings(app);
      const person = numbers?.user(numbers.self()?.user ?? 0)?.name.trim();
      const phone = now();
      if (!mine || !person || phone?.key !== key) return { error: NOT_ADDED };
      const stands = await this.standing(entry, mine.own.folder, person, phone, STARTED_MS);
      if (stands === 'silent') return undefined;
      if (stands?.as === 'accept') return stands.code ? { ask: true, code: stands.code } : { error: NOT_ADDED };
      const grant = stands?.as === 'tap' && await grantPhone(app, entry, { name: phone.name, pub }, { person, key }, phone.mark, this.deps.call, wanted);
      return grant ? { grant } : { error: NOT_ADDED };
    } catch (error) {
      this.deps.log.warn('a company was not added to a phone', { error: errorText(error) });
      return { error: NOT_ADDED };
    }
  }

  // ---------------------------------------------------------------- the person's other PCs

  /** account.offers: one of this person's own PCs asks, for itself or for a phone of theirs linked to it. */
  private async asked(params: unknown, from: string): Promise<{ offers: Offer[] }> {
    const { phone, mark } = (params ?? {}) as { phone?: unknown; mark?: unknown };
    const pc = provenPc(this.deps.here(), this.record(from));
    if (!pc) return { offers: [] };
    const device = phone === undefined ? { kind: 'pc' as const, name: pc.name, key: pc.pub, ...this.known(pc.pub, mark) } : this.phoneBy(phone, mark);
    return { offers: device ? await this.local(device) : [] };
  }

  /** account.grant: the person tapped a company of this PC on their other one, and its new folder asks for its place. */
  private async grant(params: unknown, from: string): Promise<PcGrant> {
    const { company } = (params ?? {}) as { company?: unknown };
    const entry = isKey(company) && provenPc(this.deps.here(), this.record(from)) ? this.siblingWith(company) : undefined;
    if (entry) await this.started(entry);
    return grantForPc(this.deps.here(), this.record(from), params, this.deps);
  }

  /** account.phone: a phone of this person linked to another of their PCs tapped a company of this one. */
  private async phoneThrough(params: unknown, from: string): Promise<Added> {
    const { company, phone: key, device, mark, sig } = (params ?? {}) as Record<string, unknown>;
    const pub = (device as { pub?: unknown } | null)?.pub;
    const now = () => (provenPc(this.deps.here(), this.record(from)) ? this.phoneBy(key, mark) : undefined);
    const phone = now();
    if (!phone?.key || !isKey(company) || !isKey(pub) || pub === phone.key || !await addOk(phone.key, company, pub, sig)) return { error: NOT_ADDED };
    const entry = this.siblingWith(company);
    return (entry && await this.bring(entry, now, phone.key, pub)) ?? { error: NOT_ADDED };
  }

  /**
   * The offers of the person's other PCs: one that is linked is asked now, one that is off or gives no answer counts as it was
   * last heard. What was kept is about this PC, so for a phone (`device`) it says only which companies are there: the tap asks.
   */
  private async others(device?: Asking): Promise<Offer[]> {
    const lists = await Promise.all(this.pcs().map(async (pc) => {
      if (this.deps.mesh.online(pc.id)) {
        try { return await this.fromPc(pc.id, device); } catch (error) { if (!silent(error)) return []; } // an older version does not know the question, and a refusal is a no
      }
      const off = !this.deps.mesh.online(pc.id);
      return this.kept(pc).map(({ ask, code, ...offer }): Offer => ({ ...offer, ...(off ? { off: true } : ask && !device ? { ask, ...(code ? { code } : {}) } : {}) }));
    }));
    return merged(lists);
  }

  private async fromPc(id: string, phone?: Asking): Promise<Offer[]> {
    const pc = ownPc(this.deps.here(), this.record(id));
    if (!pc) return [];
    const mark = phone ? phone.mark : this.deps.mark();
    const offers = readOffers(await this.deps.mesh.call(id, 'account.offers', { ...(phone ? { phone: phone.key } : {}), ...(mark ? { mark } : {}) }, undefined, ASK_MS), pc.name);
    if (!phone) new KvRepo(this.deps.here().db).set(KEPT, pc.pub, offers, this.deps.now());
    return offers;
  }

  private kept(pc: { publicKey?: string; name: string }): Offer[] {
    return pc.publicKey ? readOffers({ offers: new KvRepo(this.deps.here().db).get(KEPT, pc.publicKey) }, pc.name) : [];
  }

  /** The person's other PCs. The list holds this one too: asked again, it gave the same silence as an answer, and the tap ended there. */
  private pcs(): DeviceRecord[] {
    const here = this.deps.here();
    return this.deps.records().filter((record) => !record.self && ownPc(here, record) !== undefined);
  }
  private record(id: string): DeviceRecord | undefined { return this.deps.records().find((record) => record.id === id); }

  // ---------------------------------------------------------------- the person's phones

  /** A phone on its own link here; one that asks through a PC is vouched for by that PC (provenPc). */
  private phone(deviceId: string, mark: unknown): Asking | undefined {
    const key = this.record(deviceId)?.publicKey;
    return key && proven(this.deps.here(), 'phone', key) ? this.phoneBy(key, mark) : undefined;
  }
  /** A live phone of this company's own person, by its key: its name is the list's, its mark what it says – or said on its link. */
  private phoneBy(key: unknown, said: unknown): Asking | undefined {
    const { numbers } = this.deps.here();
    if (!isKey(key) || !ownerOf(numbers, key)) return undefined;
    const row = numbers?.deviceByKey(key);
    const mark = this.deps.mark(key);
    return row?.kind === 'phone' ? { kind: 'phone', name: row.name, key, ...(mark ? { mark } : this.known(key, said)) } : undefined;
  }

  /** A mark brought by another way than the device's own link counts only when this company knows the device by it. */
  private known(key: string, mark: unknown): { mark?: string } { return isMark(mark) && this.deps.isDevice(key, mark) ? { mark } : {}; }
}

/** The PCs that have a company, as one line names them: each once and whole, so one that no longer fits is left out. */
function orOn(on: string | undefined, other: string): string {
  if (on === undefined) return other;
  const both = `${on} or ${other}`;
  return on.split(' or ').includes(other) || both.length > ON_MAX ? on : both;
}

/** One entry per company: a device that is on comes before one that is off, and one that adds at once before one that asks. When all are off, each is named. */
export function merged(lists: Offer[][]): Offer[] {
  const best = new Map<string, Offer>();
  const rank = (offer: Offer) => (offer.off ? 2 : offer.ask ? 1 : 0);
  for (const offer of lists.flat()) {
    const held = best.get(offer.key);
    if (!held || rank(offer) < rank(held)) best.set(offer.key, offer);
    else if (held.off && offer.off) best.set(offer.key, { ...held, on: orOn(held.on, offer.on) });
  }
  return [...best.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'));
}
