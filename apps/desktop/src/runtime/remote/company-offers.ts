// "Add to this device" (CEO 23.12.2026): a company the person has on one of their devices is offered on their others and
// lands there only when they tap it. An offer names the company – its public key, name and picture – and the device that has
// it: no key, no sign-in, no data. This PC offers what its other company folders of the same local profile hold, to a live
// device of this company's own person only: their number in the list, and – where another person's device could have put it
// there – a proof kept here (profile-pc.ts proven). It asks that person's other PCs for theirs (account.offers), whose last
// answer is kept: a PC that is off or gives no answer stays named with its companies. No answer is never a "no" (CEO 25.12.2026,
// whose phone sent him to a PC that was off while the one that was on hung): only a company or a PC that refuses is left out.
// What was answered just now comes first, then what was last heard from one that is on, then the ones that are off; a tap asks
// them in the same order, goes on where it gets no company, and a phone has its one answer within TAP_MS.
// The tap brings the device in as that person's, by the company's own rules (standing.ts): one that was never there, left by
// itself or was taken out by its own person comes in at once; one that another person took out needs one Accept there, and
// the offer carries the code for that request – on this PC as the pair link with the company's key, so that it asks this
// company. A phone linked to one PC gets a company of another one through the first (account.phone) – with its own
// signature, so no PC adds a device in a phone's name.
// Owns: what is offered to whom, the kept answers, and the way of one tap. Never: brings a company to a device by itself,
// offers one to someone else's device, or decides who may come in (service.ts).
import type { CompanyEntry } from '../../shared/model/companies.ts';
import type { Device } from '../../shared/model/devices.ts';
import type { Added, Offer } from '../../shared/model/remote.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { addOk, codeLink, isMark } from '../../shared/company/index.ts';
import type { Bus } from '../bus.ts';
import type { Logger } from '../contracts.ts';
import type { DeviceRecord } from '../devices/repo.ts';
import type { PeerHandler } from '../devices/rpc-peer.ts';
import { callCompany, companyAnswers, companyRuns, withPictures } from '../root/companies.ts';
import { KvRepo } from '../store/kv.ts';
import { heldKey, offeredKey, sameName, storedPerson } from './company-keys.ts';
import { START_MS, askAgain, startCompany } from './follow-lock.ts';
import { BACK_MS, FOLLOW_MS, GRANT_MS, NOT_ADDED, addingSince, dirOf, followCompany, followedBy, grantForPc, heldHere, ownPc, proven, provenPc, siblings, tidyFollows, type FollowDeps, type Here, type PcGrant } from './profile-pc.ts';
import { loadRows, retryOf } from './load-rows.ts';
import { AskedCompanies, type Answer } from './asked-company.ts';
import { bound } from '../root/person.ts';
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
/**
 * A phone's tap has its answer within this, however many PCs are asked: every wait gets what is left of it, and after it nothing
 * is granted. The phones wait 7 minutes (TAP_MS in relay/Offers.java, tapMs in CompanyOffers.swift): the rest is the way there and back.
 */
const TAP_MS = 390_000;
/** With less left than this nobody more is asked: a PC says what it has within ASK_MS, and its company needs a moment to let a phone in. */
const LEAST_MS = 10_000;
/** A tap on this PC ends within what one PC alone may take, however many are asked: every wait gets what is left of it. */
export const ADD_MS = START_MS + FOLLOW_MS;
/** With less left than this no further PC is asked: the company has to start there and here. */
const LEAST_ADD_MS = 120_000;
/** So long after this runtime's start, an add that a restart broke off is tidied away (profile-pc.ts tidyFollows). */
const TIDY_MS = 30_000;
/** While a folder was busy or still fills it is looked at again, each time after twice as long, up to this. */
const TIDY_MAX_MS = 10 * 60_000;
const KEY = /^[A-Za-z0-9_-]{43}$/;
/** The kinds the app makes itself and the phones show (ui/pwa/phone-companies.ts). */
const ICON = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const errorText = (error: unknown) => String((error as Error)?.message ?? error);
/** Nobody answered – too slow, or the call broke off –, which is no "no": the company, or that PC, still has what it had. A PC that unlinked this one (mesh.ts dial) or links only for an update (floor.ts) did say no. */
const silent = (error: unknown): boolean => error instanceof WorkforceError && (error.code === 'timeout' || error.code === 'unavailable') && !error.details?.refused && !error.details?.outdated;
const isKey = (value: unknown): value is string => typeof value === 'string' && KEY.test(value);

/** An offer from another PC, every field checked; `on` is that PC's name in this one's own list. */
function readOffer(value: unknown, on: string): Offer | undefined {
  const { key, name, icon, ask, code, shifted } = (value ?? {}) as Partial<Record<keyof Offer, unknown>>;
  if (!isKey(key) || typeof name !== 'string' || !name.trim()) return undefined;
  return {
    key, ...(shifted === true ? { shifted: true as const } : {}), name: name.trim().slice(0, 80), on, ...(typeof icon === 'string' && icon.length <= ICON_MAX && ICON.test(icon) ? { icon } : {}),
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

/** What one of the person's other PCs has; `late`: it gave no answer now, so this is what it said last. */
interface Theirs { pc: DeviceRecord; offer: Offer; late: boolean }
/** A phone's tap under way: its `key` here and the new one it made for the company (`pub`), when its time ends, and the phone as this list has it now – undefined once it was taken out or the time is over. */
interface Tap { key: string; pub: string; end: number; now(): Asking | undefined }

export class AccountOffers {
  private readonly deps: OffersDeps;
  private readonly offs: Array<() => void> = [];
  private readonly linked = new Set<string>();
  private tidy?: ReturnType<typeof setTimeout>;

  private readonly making: AskedCompanies;

  constructor(deps: OffersDeps) {
    this.deps = deps;
    this.making = new AskedCompanies({
      app: deps.here().app, log: deps.log, open: (id) => deps.open({ id, background: true }),
      person: () => { const who = bound(deps.here().app); return who?.written && !who.failed ? who.id : undefined; },
    });
  }

  start(): void {
    const { bus, mesh } = this.deps;
    this.tidyIn(TIDY_MS);
    mesh.register('account.offers', (params, from) => this.asked(params, from), ['ceo']);
    mesh.register('account.phone', (params, from) => this.phoneThrough(params, from), ['ceo']);
    mesh.register('account.companies', async () => ({ companies: [] }), ['ceo']); // a PC before 23.12.2026 takes every company named here by itself
    mesh.register('account.grant', (params, from) => this.grant(params, from), ['ceo']);
    mesh.register('account.repeatPc', (params, from) => this.grant(params, from, true), ['ceo']);
    this.offs.push(bus.on('link.up', ({ deviceId }) => { this.linked.delete(deviceId); })); // the answer over the link before may be lost: ask again
    this.offs.push(bus.on('device.upserted', (device: Device) => { // the kept list is as new as the last time that PC was here
      if (!device || device.self || device.kind !== 'pc') return;
      if (device.status !== 'online') { this.linked.delete(device.id); return; }
      if (this.linked.has(device.id)) return;
      this.linked.add(device.id);
      void this.fromPc(device.id).catch(() => undefined);
    }));
  }
  stop(): void { clearTimeout(this.tidy); this.tidy = undefined; for (const off of this.offs.splice(0)) off(); }
  async tidyNow(): Promise<boolean> { return tidyFollows({ ...this.deps, app: this.deps.here().app }); }
  private tidyIn(ms: number): void {
    const timer = setTimeout(() => void this.tidyNow().catch((error: unknown) => {
      this.deps.log.warn('broken off adds were not tidied', { error: errorText(error) });
      return true;
    }).then((again) => { if (again && this.tidy === timer) this.tidyIn(Math.min(ms * 2, TIDY_MAX_MS)); }), ms);
    timer.unref();
    this.tidy = timer;
  }

  /** The companies this PC lacks and the person's other PCs have; one that is being added stays in the list until it is here. */
  async forThisPc(withLoads = false): Promise<Offer[]> {
    const theirs = await this.theirs();
    const missing = this.missing(theirs);
    return withLoads ? loadRows(this.deps.here().app, missing, listOf(theirs),
      (key, peer) => theirs.find(({ pc, offer }) => pc.id === peer && offer.key === key)?.offer) : missing;
  }
  private missing(theirs: Theirs[]): Offer[] {
    const { app } = this.deps.here();
    const held = heldHere(app, this.deps.ownKey(), this.deps.read);
    if (!held) throw new WorkforceError('unavailable', 'A company on this PC is busy. Try again in a moment.');
    return listOf(theirs).flatMap((offer) => {
      const adding = addingSince(app, offer.key);
      return adding !== undefined ? { ...offer, adding } : held.includes(offer.key) ? [] : offer;
    });
  }

  /** What a linked phone of this company's own person can add: the companies here and on the person's other PCs. */
  async forPhone(deviceId: string, said?: unknown): Promise<Offer[]> {
    const phone = this.phone(deviceId, said);
    if (!phone) return [];
    const here = await this.local(phone);
    return listOf(await this.theirs(phone), here);
  }

  /** The phone asks for a new company: made for the user of this PC, and only when the phone is that person's own. */
  createForPhone(deviceId: string, input: unknown): Answer {
    return this.phone(deviceId, (input as { mark?: unknown } | null)?.mark)?.key ? this.making.ask(input) : { no: 'refused' };
  }

  /** The phone tapped "Add to this device": the company's grant for the new key it made, or what it takes instead – within TAP_MS. */
  async addToPhone(deviceId: string, input: unknown): Promise<Added> {
    const end = this.deps.now() + TAP_MS, left = () => end - this.deps.now();
    const { company, device, mark, sig } = (input ?? {}) as Record<string, unknown>;
    const phone = this.phone(deviceId, mark);
    const pub = (device as { pub?: unknown } | null)?.pub;
    if (!phone?.key || !isKey(company) || !isKey(pub) || pub === phone.key || !await addOk(phone.key, company, pub, sig)) return { error: 'This phone cannot add companies here.' };
    const own = this.siblingWith(company), now = () => (left() > 0 ? this.phone(deviceId, mark) : undefined);
    const ask = async (entry = this.siblingWith(company)) => entry && this.bring(entry, { key: phone.key!, pub, end, now });
    const here = await ask(own);
    if (here) return here;
    let on = own !== undefined, off: string | undefined; // `on`: a PC that is on has it, so no other one has to be turned on
    for (const { pc, offer } of left() < LEAST_MS ? [] : await this.theirs(phone)) {
      if (offer.key !== company) continue;
      if (offer.off) { off = orOn(off, offer.on); continue; }
      if (left() < LEAST_MS || now()?.key !== phone.key) return { error: NOT_ADDED }; // too late for one more, or taken out while another one was asked
      if (!this.deps.mesh.online(pc.id)) { on = true; continue; } // its link broke meanwhile: dialing has no part in this time, and the next tap knows whether it is off
      try {
        const added = readAdded(await this.deps.mesh.call(pc.id, 'account.phone', { company, phone: phone.key, device: { pub }, ...(phone.mark ? { mark: phone.mark } : {}), sig, ms: left() - BACK_MS }, undefined, left()));
        if (!('error' in added)) return added;
        on = true; // it offers the company and could not give it now: the next one may
      } catch (error) {
        if (silent(error)) on = true;
        this.deps.log.warn('another PC did not add its company to a phone', { error: errorText(error) });
      }
    }
    if (off !== undefined && !on) return { off: true, on: off };
    return await askAgain(ask, () => left() >= LEAST_MS && now()?.key === phone.key, this.deps.time) ?? { error: NOT_ADDED };
  }

  /** "Add to this device" on this PC: the company is here afterwards, or `ask`: the request it takes, `code` as the pair link of exactly this company. A second tap waits with the first. */
  async addHere(key: string): Promise<{ ok: true; id: string } | { ask: true; code: string }> {
    const end = this.deps.now() + ADD_MS, left = () => end - this.deps.now();
    const { app } = this.deps.here();
    if (addingSince(app, key) !== undefined) return { ok: true, id: await followedBy({ ...this.deps, app }, key) };
    const theirs = await this.theirs();
    const { asked: previous, retryHint, awaitingPlace } = retryOf(app, key);
    if (retryHint) throw new WorkforceError('unavailable', retryHint);
    const offer = this.missing(previous ? theirs.filter(({ pc }) => pc.id === previous) : theirs).find((one) => one.key === key);
    if (!offer) throw new WorkforceError('not_found', 'None of your devices offers this company now.');
    if (offer.off) throw new WorkforceError('unavailable', `Offline now. Turn on ${offer.on} to add ${offer.name}.`);
    if (offer.ask) {
      if (previous || awaitingPlace) throw new WorkforceError('unavailable', NOT_ADDED);
      if (offer.code) return { ask: true, code: codeLink(offer.code, key) };
      throw new WorkforceError('unavailable', NOT_ADDED);
    }
    const { deps } = this;
    let failed: unknown = new WorkforceError('unavailable', NOT_ADDED);
    for (const { pc: peer, offer: its } of theirs) {
      if (previous && peer.id !== previous) continue;
      if (its.key !== key || its.ask || !deps.mesh.online(peer.id)) continue;
      if (left() < LEAST_ADD_MS) break;
      let gave = true;
      let refused: string | undefined;
      const mesh: FollowDeps['mesh'] = (...args) => deps.mesh.call(...args).catch(async (error: unknown) => {
        gave = false;
        if (args[1] === 'account.repeatPc') throw error; // no fallback to a new join
        // A PC just started for this tap may only now say that it took this device out. Ask before releasing
        // the lock: this refusal ends this tap, never a later one (nor another window's).
        const now = (await this.fromPc(peer.id).catch(() => [])).find((one) => one.key === key);
        if (error instanceof WorkforceError && error.code === 'forbidden' && now?.ask && now.code) {
          refused = now.code;
          throw new WorkforceError('forbidden', NOT_ADDED);
        }
        throw error;
      });
      try {
        return { ok: true, id: await followCompany({ ...deps, ...deps.here(), mesh, left }, peer.id, key) };
      } catch (error) { // it did not run there until this tap, so only now it could say that somebody took this PC out
        if (error instanceof WorkforceError && error.details?.stopped) throw error;
        if (retryOf(app, key).asked) throw error; // only the original PC can repeat an outstanding grant
        if (refused) return { ask: true, code: codeLink(refused, key) };
        if (gave) throw error; // what failed is on this PC: no other one can help
        failed = error;
      }
    }
    throw failed;
  }

  // ---------------------------------------------------------------- what this PC has

  /** The other companies of this local profile here, each as it stands with that device; one that does not run or gives no answer is offered when it is the same person's, and looks at the tap. */
  private async local(device: Asking): Promise<Offer[]> {
    const { app, numbers } = this.deps.here();
    const { read, person: whose = storedPerson, runs = companyRuns } = this.deps;
    const person = numbers?.user(numbers.self()?.user ?? 0)?.name.trim();
    const mine = person ? siblings(app) : undefined;
    if (!mine || !person) return [];
    const pictured = withPictures(app, mine.others.slice(0, OFFERS_MAX));
    const offers = await Promise.all(pictured.map(async (entry): Promise<Offer | undefined> => {
      const dir = dirOf(app, entry);
      const source = read ? { key: read(dir) } : offeredKey(dir);
      if (!source || !isKey(source.key)) return undefined;
      const offer: Offer = { ...source, key: source.key, name: entry.label.slice(0, 80), on: this.deps.name(), ...(entry.logo && entry.logo.length <= ICON_MAX && ICON.test(entry.logo) ? { icon: entry.logo } : {}) };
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
  private async started(entry: CompanyEntry, left = START_MS): Promise<void> {
    const { runs = companyAnswers, startMs = START_MS, time, open } = this.deps;
    await startCompany(dirOf(this.deps.here().app, entry), { runs, open: () => open({ id: entry.id, background: true }), startMs: Math.min(startMs, left), time });
  }

  /**
   * A company of this PC for the phone's new key, as it stands there. That company may take minutes to start, and a phone (or
   * the PC it came through) taken out meanwhile gets nothing, nor does one whose time is over: `now` is asked again as it
   * lets the phone in. undefined: that company does not start or gives no answer, and nobody comes in without one.
   */
  private async bring(entry: CompanyEntry, { key, pub, end, now }: Tap): Promise<Added | undefined> {
    const wanted = () => now()?.key === key, left = () => end - this.deps.now();
    try {
      await this.started(entry, left());
      const { app, numbers } = this.deps.here();
      const mine = siblings(app);
      const person = numbers?.user(numbers.self()?.user ?? 0)?.name.trim();
      const phone = now();
      if (!mine || !person || phone?.key !== key) { this.deps.log.warn('a phone asked for a company this PC cannot give it now', { mine: !!mine, person: !!person, phone: phone?.key === key }); return { error: NOT_ADDED }; }
      const stands = await this.standing(entry, mine.own.folder, person, phone, Math.min(STARTED_MS, left()));
      if (stands === 'silent') return undefined;
      if (stands?.as === 'accept') return stands.code ? { ask: true, code: stands.code } : { error: NOT_ADDED };
      const grant = stands?.as === 'tap' && wanted() && await grantPhone(app, entry, { name: phone.name, pub }, { person, key }, phone.mark, this.deps.call, wanted, left());
      if (!grant) this.deps.log.warn('a company gave a phone no place', { as: stands?.as });
      return grant ? { grant } : { error: NOT_ADDED };
    } catch (error) {
      this.deps.log.warn('a company was not added to a phone', { error: errorText(error) });
      return undefined;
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

  /** account.grant: the person tapped a company of this PC on their other one, and its new folder asks for its place. `ms`: how long that PC still waits for it; an older one does not say so and waits GRANT_MS. */
  private async grant(params: unknown, from: string, repeat = false): Promise<PcGrant> {
    const { company, ms } = (params ?? {}) as { company?: unknown; ms?: unknown };
    const end = this.deps.now() + (typeof ms === 'number' ? Math.min(ms, GRANT_MS - BACK_MS) : GRANT_MS - BACK_MS);
    const left = () => end - this.deps.now();
    const entry = isKey(company) && provenPc(this.deps.here(), this.record(from)) ? this.siblingWith(company) : undefined;
    if (entry) await this.started(entry, left());
    return grantForPc(this.deps.here(), this.record(from), params, { ...this.deps, left, repeat });
  }

  /** account.phone: a phone of this person linked to another of their PCs tapped a company of this one. `ms`: how long that PC still waits for it; an older one does not say so and waits GRANT_MS. */
  private async phoneThrough(params: unknown, from: string): Promise<Added> {
    const { company, phone: key, device, mark, sig, ms } = (params ?? {}) as Record<string, unknown>;
    const end = this.deps.now() + (typeof ms === 'number' ? Math.min(ms, TAP_MS) : GRANT_MS - BACK_MS);
    const pub = (device as { pub?: unknown } | null)?.pub;
    const now = () => (this.deps.now() < end && provenPc(this.deps.here(), this.record(from)) ? this.phoneBy(key, mark) : undefined);
    const phone = now();
    if (!phone?.key || !isKey(company) || !isKey(pub) || pub === phone.key || !await addOk(phone.key, company, pub, sig)) return { error: NOT_ADDED };
    const entry = this.siblingWith(company);
    if (!entry) return { error: NOT_ADDED };
    const added = await this.bring(entry, { key: phone.key, pub, end, now });
    if (!added) throw new WorkforceError('unavailable', NOT_ADDED); // passed on as the silence it is: the PC that asks goes on to the next one
    return added;
  }

  /**
   * What the person's other PCs offer, in the order a tap asks them (rank): one that is linked is asked now, one that is off or
   * gives no answer counts as it was last heard. What was kept is about this PC, so for a phone (`device`) it says only which
   * companies are there: the tap asks.
   */
  private async theirs(device?: Asking): Promise<Theirs[]> {
    const lists = await Promise.all(this.pcs().map(async (pc): Promise<Theirs[]> => {
      if (this.deps.mesh.online(pc.id)) {
        try { return (await this.fromPc(pc.id, device)).map((offer) => ({ pc, offer, late: false })); } catch (error) { if (!silent(error)) return []; } // an older version does not know the question, and a refusal is a no
      }
      const off = !this.deps.mesh.online(pc.id);
      return this.kept(pc).map(({ ask, code, ...offer }) => ({ pc, late: true, offer: { ...offer, ...(off ? { off: true as const } : ask && !device ? { ask, ...(code ? { code } : {}) } : {}) } }));
    }));
    return lists.flat().sort((a, b) => rank(a.offer, a.late) - rank(b.offer, b.late));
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

  /** The person's other PCs. The list holds this one too: asked again, it gives the same silence once more, and the time of the tap goes by. */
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
    return row?.kind === 'phone' && !numbers?.held?.(row) ? { kind: 'phone', name: row.name, key, ...(mark ? { mark } : this.known(key, said)) } : undefined;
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

/** The lower, the sooner: what was answered just now, then what one that is on said last (`late`), then one that is off; and one that adds at once before one that asks. */
const rank = (offer: Offer, late: boolean): number => (offer.off ? 4 : (late ? 2 : 0) + (offer.ask ? 1 : 0));

/** The companies of the other PCs, with those `here` before them. */
const listOf = (theirs: Theirs[], here: Offer[] = []): Offer[] => merged([here, theirs.map(({ offer }) => offer)], new Set(theirs.flatMap(({ offer, late }) => (late ? offer : []))));

/** One entry per company, the best one (rank). When all are off, each is named. */
export function merged(lists: Offer[][], late: ReadonlySet<Offer> = new Set()): Offer[] {
  const best = new Map<string, Offer>();
  const of = (offer: Offer) => rank(offer, late.has(offer));
  for (const offer of lists.flat()) {
    const held = best.get(offer.key);
    if (!held || of(offer) < of(held)) best.set(offer.key, offer);
    else if (held.off && offer.off) best.set(offer.key, { ...held, on: orOn(held.on, offer.on) });
  }
  return [...best.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'));
}
