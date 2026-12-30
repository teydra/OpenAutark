// What a leave does on this device (21.12.2026, owner: "nur auf diesem Gerät oder auf allen Geräten"); leave.ts says whether
// a leave is trusted and which devices it names, this file acts on it.
// - The person leaves, on all their devices (the profile menu's ⋯, or my phone's phone.leave): it holds from the moment it is asked for, whoever is
//   online (22.12.2026; before, nothing changed while no other PC answered). The leave is signed and kept here first, so an
//   app that ends in between goes on with it at its next start. Then this device goes: the live phones it names hear
//   {t:'left'}, every live PC is offered the leave ('company.leave': it keeps it, acts on it and passes it on; it hears who
//   has it already, so nobody looks for those), and what this PC could not reach – a PC that is off, a phone without a
//   link, and one PC of the other people of the company – is written down beside the companies, where any Autark on this PC
//   goes on telling them (parcels.ts). Then the goodbye 'left' (devices/away.ts), and the company goes off this PC the way
//   companies.remove takes it (main/company-remove.ts: mark, stop, recycle bin).
// - A leave that names this device (from a link, carried here, or kept before the app ended): the same steps.
// - A leave that does not list this PC's key, though this PC's own list says that it is the leaving person's: whose it is
//   may have changed while it was off (company/give.ts), and the new owner's company must stay. So the leave is kept, and a
//   linked CEO's PC that has it says first whose this PC is (devices/sync/lists.ts; whose a device is counts only from a
//   CEO's, and that it is one its own list must say: this PC's may be from before). Until one is linked nothing happens: every link-up brings the leave, and with it the question, again.
// - A leave of another person, or one my phone wished before this PC was added: kept and passed on; the live phones it names
//   hear {t:'left'}; a CEO user's PC ends a member's access (people/service.ts revoke), unless that member was let in again
//   since – then they have a device the leave does not name. Their devices' rows stay: each PC's goodbye takes its own.
// - Once: a leave that went here is done here (leave.ts), so a company put back from the recycle bin stays, and what this
//   PC still had to tell the others about it is taken back.
// - An add that is stopped while it fills (27.12.2026) goes alone too, but its removal is decided before anyone hears the
//   goodbye, in one step with whom it still has to tell (host/stop-mark.ts): an app that ends in between loses neither.
// Where no desktop app runs the company (a headless device) its data stays: it says its goodbye and the person hears it.
// A phone that was given to another person (company/give.ts) may still carry the wish of whom it was with, and says only when
// that was asked for. So its wish counts only when it was asked for clearly after the gift (23.12.2026: else the leave of the
// one before took the new person out of the company on all their devices). Asked for live, without a time, it is refused too:
// the phone apps keep the wish and send it again with its time.
// A PC inside a phone (docs/PHONE_RUNTIME.md) takes no phone's wish: the phone app deletes it with the company, and with it the
// list of whom it still had to tell. The phone keeps its wish and tells the next PC.
// Owns: these steps and their order. Never: the rules (leave.ts), the removal itself (main), a phone's wipe (the phone app).

import type { Logger } from '../contracts.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Gone, Leave } from '../../shared/company/index.ts';
import { LEFT, type ByeReason } from '../devices/away.ts';
import { leaveId, names, SKEW_MS, type Wish } from './leave.ts';
import type { ParcelTarget, Parting } from './parcels.ts';
import { isCeo, isCeoDevice, listedDevices } from './rules.ts';
import type { Company } from './index.ts';

/** How long an offered leave waits for a PC that keeps it. */
export const OFFER_MS = 5_000;
/** A kept leave that names this device is acted on this long after the start (the links come up first). */
export const RESUME_MS = 15_000;

export type LeftHere = 'removed' | 'kept';

export interface LeavingDeps {
  company: Pick<Company, 'leaves' | 'gones' | 'onLeft' | 'offerLeave' | 'offerGone' | 'linkUp' | 'broadcast' | 'selfKey' | 'self' | 'rowFor'>;
  numbers(): Numbers | undefined;
  /** The linked PCs (devices/mesh.ts): who is online, and the goodbye to every live link. */
  mesh: { online(deviceId: string): boolean; bye(reason: ByeReason): Promise<void> };
  /** Takes the lists of the linked PC `deviceId` now: who is in the company and whose each device is (devices/sync/lists.ts). True when that PC is a CEO's by its own list. */
  lists(deviceId: string): Promise<boolean>;
  /** The other devices' rows here (devices/repo.ts): row id, kind and key. */
  rows(): Array<{ id: string; kind: string; key?: string }>;
  /** These phones' live channels hear the leave; answers with those that said they heard it (rendezvous/phone.ts). */
  tellPhones(ids: string[], leave: Leave): Promise<string[]>;
  /**
   * Writes down whom this PC still has to tell, and takes that back (parcels.ts). `decide`: the stop with this claim holds
   * from now on, with the goodbye it owes; throws when it does not. `heard`: that goodbye is told.
   */
  parcels: {
    /** Adds what each of these devices is told with on the public relays, while this PC's key is still here (parcels.ts root). */
    ways?(to: ParcelTarget[]): Promise<ParcelTarget[]>;
    write(leave: Parting, to: ParcelTarget[]): void; withdraw(leave: Parting): void;
    decide(stop: string, gone: Gone | undefined, to: ParcelTarget[]): void; heard(stop: string): void;
  };
  /** Takes the company off this PC (companies.remove's way); 'kept' where no desktop app runs it. */
  removeHere(): Promise<LeftHere>;
  /** This PC was removed from the company (devices/removed-here.ts): the others know, so "Delete from this device" tells nobody. */
  removed?(): boolean;
  /** This PC runs inside a phone (its caps.onPhone). */
  inPhone?(): boolean;
  /** When this device was given to the person it belongs to now (devices/sync/kinds/assigned.ts); undefined for one that never was. */
  givenAt(device: DeviceEntry): number | undefined;
  /** Ends the access of the person with this record id (people/service.ts revoke); absent where there are no people. */
  revoke?(ref: string): void;
  notify(note: { title: string; body: string }): void;
  /** The company's name, for what the person hears. */
  name(): string;
  now(): number;
  log: Logger;
}

const errorText = (error: unknown) => String((error as Error)?.message ?? error);

export class Leaving {
  private readonly deps: LeavingDeps;
  private going?: Promise<LeftHere>;
  private offs: Array<() => void> = [];
  /** The leaves that wait for a CEO's PC to say whose this PC is (leaveId; see the header). */
  private readonly unsure = new Set<string>();

  constructor(deps: LeavingDeps) { this.deps = deps; }

  /** Hears every leave; a kept one that names this device (the app ended before it went) is acted on after `delayMs`. */
  start(delayMs = RESUME_MS): void {
    // A leave that went here, and the company runs: it was put back, so nobody else hears that leave from this PC any more
    for (const leave of this.deps.company.leaves.gone()) this.deps.parcels.withdraw(leave);
    this.offs.push(this.deps.company.onLeft((leave, fresh) => this.heard(leave, fresh)));
    if (delayMs <= 0) { this.resume(); return; }
    const timer = setTimeout(() => this.resume(), delayMs);
    timer.unref?.();
    this.offs.push(() => clearTimeout(timer));
  }

  stop(): void { for (const off of this.offs.splice(0)) off(); }

  /** An open leave names this device: it goes now, or once it is sure whose it is. */
  resume(): void {
    const numbers = this.deps.numbers();
    const mine = numbers ? this.deps.company.leaves.mine(numbers) : [];
    const listed = mine.find((leave) => leave.keys.includes(this.deps.company.selfKey));
    if (listed) this.goes(listed);
    else for (const leave of mine) void this.ask(leave);
  }

  /**
   * "Delete from this device" (gone.ts): this PC signs its goodbye and hands it to the PCs that are online; one that has it
   * passes it on. With none reached the goodbye waits beside the companies for the first PC of this one that comes online.
   * The company itself goes next (rpc/handlers/companies.ts). Answers how to take the goodbye back when it stays after all.
   * `stop`: the claim of an add that is stopped (see the header); once this resolves, it goes.
   */
  async alone(stop?: string): Promise<() => void> {
    const removed = this.deps.removed?.() === true;
    if (removed && !stop) return () => undefined;
    const { company, mesh, parcels, log } = this.deps;
    const pcs = (this.deps.numbers()?.devices() ?? []).filter((device) => device.kind === 'pc' && device.key && device.key !== company.selfKey);
    const ref = company.rowFor(company.selfKey)?.device.ref;
    const gone = !removed && ref && pcs.length ? company.gones.make(ref) : undefined;
    const to = await this.withWays(pcs.map(({ key }): ParcelTarget => ({ key, kind: 'pc', any: true })));
    if (stop) parcels.decide(stop, gone, to);
    if (removed) return () => undefined;
    if (gone) {
      const heard = await Promise.all(this.deps.rows().filter((row) => row.kind === 'pc' && mesh.online(row.id)).map((row) => company.offerGone(row.id, gone, OFFER_MS)));
      if (stop) {
        if (heard.includes(true)) try { parcels.heard(stop); } catch (error) { log.warn('a goodbye that was heard is told again', { error: errorText(error) }); }
      } else if (!heard.includes(true)) {
        try { parcels.write(gone, to); } catch (error) { log.warn('the other devices do not hear that this one left', { error: errorText(error) }); }
      }
    }
    await mesh.bye(LEFT); // an older PC knows only this
    return () => { if (gone && !stop) parcels.withdraw(gone); };
  }

  /** The person leaves on all their devices, this one now (see the header). Resolves once the company goes here. */
  async leaveAll(): Promise<LeftHere> {
    const numbers = this.deps.numbers();
    const self = this.deps.company.self();
    if (!numbers || !self) throw new WorkforceError('unavailable', 'This device has no numbers yet, so it cannot leave on all devices.');
    const leave = this.deps.company.leaves.make(numbers, self.user);
    this.deps.company.leaves.keep(leave);
    return this.go(leave);
  }

  /**
   * A phone's "Remove <person> from <company>" (phone.leave) for its person: on a PC of that same person as above; on a CEO's PC for a
   * member, signed and kept here and passed on like a heard one. `at`: when the person asked, for a wish the phone kept
   * while no PC answered – the devices added since are not in it. `answer` replies to the phone once the leave is kept,
   * before its channel closes. Throws, with nothing changed, otherwise – also for a wish that may be of the person who had
   * this phone before (see the header).
   */
  async forPhone(key: string, answer: () => void, at?: number): Promise<void> {
    const numbers = this.deps.numbers();
    const phone = numbers?.deviceByKey(key);
    const self = this.deps.company.self();
    if (!numbers || !phone || phone.kind !== 'phone' || phone.removedAt !== undefined || !self) throw new WorkforceError('forbidden', 'This phone is not in the devices list here.');
    if (this.deps.inPhone?.()) throw new WorkforceError('unavailable', 'This PC runs inside a phone and goes with it. Another PC has to take this.');
    const given = this.deps.givenAt(phone);
    // not 'unavailable': the phone would ask this PC again and again instead of the next one
    if (given !== undefined && !(at !== undefined && at >= given + SKEW_MS && at <= this.deps.now() + SKEW_MS)) throw new WorkforceError('conflict', 'This phone was given to another person, and this may be the wish of whoever had it before.');
    // a phone's clock may be off: its wish is no older than this phone's own row (added again, it has a new key), nor in the future
    const wish = at === undefined ? undefined : { at: Math.max(Math.min(at, this.deps.now()), phone.addedAt), key };
    if (phone.user !== self.user) {
      const leave = this.leaveFor(phone.user, wish);
      answer();
      this.passOnFor(leave);
      return;
    }
    const leave = this.deps.company.leaves.make(numbers, self.user, wish);
    this.deps.company.leaves.keep(leave);
    answer();
    if (names(numbers, leave, this.deps.company.selfKey)) await this.go(leave, key);
    else this.stayed(numbers, leave);
  }

  /** My phone asked a CEO's PC to leave for its member person (phone.leave): signed and kept here, then as a heard one. */
  leaveFor(n: number, wish?: Wish): Leave {
    const numbers = this.deps.numbers();
    const user = numbers?.user(n);
    if (!numbers || !user || !isCeoDevice(numbers, this.deps.company.selfKey) || isCeo(user)) throw new WorkforceError('forbidden', 'Only a CEO\'s PC leaves for a member.');
    const leave = this.deps.company.leaves.make(numbers, n, wish);
    this.deps.company.leaves.keep(leave);
    return leave;
  }

  /** A leave another person's device made (leaveFor) goes on here: phones, access, links. */
  passOnFor(leave: Leave): void {
    const numbers = this.deps.numbers();
    if (numbers) this.stayed(numbers, leave);
  }

  /** `fresh`: it is new here. A known one that comes again matters only while this PC is not sure whose it is. */
  private async heard(leave: Leave, fresh: boolean): Promise<void> {
    const numbers = this.deps.numbers();
    const { leaves, selfKey } = this.deps.company;
    if (!numbers) return;
    if (!names(numbers, leave, selfKey)) {
      if (this.unsure.delete(leaveId(leave)) || fresh) this.stayed(numbers, leave);
    } else if (leave.keys.includes(selfKey)) {
      if (fresh) this.goes(leave);
    } else if (leaves.mine(numbers).some((open) => leaveId(open) === leaveId(leave))) await this.ask(leave);
  }

  /** Only this PC's own list says that `leave` names it (see the header): a linked CEO's PC that has the leave is asked first. */
  private async ask(leave: Leave): Promise<void> {
    const id = leaveId(leave);
    const { leaves, selfKey } = this.deps.company;
    this.unsure.add(id);
    const has = new Set(leaves.told(leave));
    for (const row of this.deps.rows()) {
      const before = this.deps.numbers();
      if (!before || row.kind !== 'pc' || !row.key || !has.has(row.key) || !isCeoDevice(before, row.key) || !this.deps.mesh.online(row.id)) continue;
      try { if (!await this.deps.lists(row.id)) continue; } catch (error) {
        this.deps.log.debug('whose this PC is was not told', { deviceId: row.id, error: errorText(error) });
        continue;
      }
      const numbers = this.deps.numbers();
      if (!numbers || !this.unsure.delete(id)) return; // answered in the meantime
      if (names(numbers, leave, selfKey)) this.goes(leave);
      else this.stayed(numbers, leave);
      return;
    }
  }

  private goes(leave: Leave): void {
    void this.go(leave).catch((error: unknown) => this.deps.log.warn('a leave was not carried out here', { error: errorText(error) }));
  }

  /** This device leaves, once (see the header); `asker`: the phone whose wish this is – it has its answer. */
  private go(leave: Leave, asker?: string): Promise<LeftHere> {
    if (!this.going) {
      this.going = this.steps(leave, asker);
      this.going.catch(() => { this.going = undefined; }); // a later start tries again
    }
    return this.going;
  }

  private async steps(leave: Leave, asker?: string): Promise<LeftHere> {
    const numbers = this.deps.numbers();
    const { leaves } = this.deps.company;
    if (numbers) {
      await this.reach(numbers, leave, asker);
      const missing = this.missing(numbers, leave, new Set(leaves.told(leave)));
      if (missing.length) {
        try { this.deps.parcels.write(leave, await this.withWays(missing)); } catch (error) { this.deps.log.warn('the devices that are off do not hear this leave from this PC', { error: errorText(error) }); }
      }
    }
    await this.deps.mesh.bye(LEFT);
    leaves.markDone(leave, true); // before: main ends this runtime right after its answer
    let result: LeftHere;
    try { result = await this.deps.removeHere(); } catch (error) { // the leave is kept: the next start finishes it
      leaves.markDone(leave, false);
      this.deps.log.warn('left, but the company is still on this PC', { error: errorText(error) });
      throw new WorkforceError('unavailable', `You left ${this.deps.name()} on all your devices. This PC could not remove it yet; it does so at the next start.`);
    }
    this.deps.log.info('left the company on this device', { result });
    if (result === 'kept') {
      leaves.markStayed(leave); // it went, its data did not: nothing was put back when it starts again
      this.deps.notify({
        title: 'You left the company',
        body: `You left ${this.deps.name()} on all your devices. Autark runs without its app here, so the company's data stays on this device until you delete its folder.`,
      });
    }
    return result;
  }

  /** The leave to every live phone it names, then to every live PC, which hears who has it by then; those that answer are noted (leave.ts told). */
  private async reach(numbers: Numbers, leave: Leave, asker?: string): Promise<void> {
    const { leaves } = this.deps.company;
    const rows = this.deps.rows();
    const phones = this.phones(numbers, leave).filter((id) => asker === undefined || rows.find((row) => row.id === id)?.key !== asker);
    const heard = new Set(phones.length ? await this.deps.tellPhones(phones, leave) : []);
    leaves.addTold(leave, [leave.by, this.deps.company.selfKey, ...(asker ? [asker] : []), ...rows.filter((row) => heard.has(row.id)).map((row) => row.key)]);
    const pcs = rows.filter((row) => row.kind === 'pc' && this.deps.mesh.online(row.id));
    const kept = await Promise.all(pcs.map(async (row) => {
      if (await this.deps.company.offerLeave(row.id, leave, OFFER_MS)) return row.key;
      await this.deps.company.linkUp(row.id); // one that does not know the offer hears it as at every link-up
      return undefined;
    }));
    leaves.addTold(leave, kept);
  }

  private async withWays(to: ParcelTarget[]): Promise<ParcelTarget[]> { return await this.deps.parcels.ways?.(to) ?? to; }

  /** The person's devices nobody told yet, held ones too, and – while no other person's PC has it – those PCs that have a say: one of them is enough. */
  private missing(numbers: Numbers, leave: Leave, reached: ReadonlySet<string>): ParcelTarget[] {
    const listed = listedDevices(numbers).filter((device) => device.key && device.key !== this.deps.company.selfKey);
    const kinds = new Map(listed.map((device) => [device.key, device.kind]));
    const own = [...new Set([...leave.keys, ...listed.map((device) => device.key)])]
      .filter((key) => key !== this.deps.company.selfKey && kinds.get(key) !== 'web' && !reached.has(key) && names(numbers, leave, key) && numbers.deviceByKey(key)?.removedAt === undefined)
      .map((key): ParcelTarget => ({ key, kind: kinds.get(key) === 'phone' ? 'phone' : 'pc' }));
    const others = listed.filter((device) => device.kind === 'pc' && !numbers.held?.(device) && !names(numbers, leave, device.key) && numbers.user(device.user)?.ref !== leave.user);
    return others.some((device) => reached.has(device.key)) ? own : [...own, ...others.map((device): ParcelTarget => ({ key: device.key, kind: 'pc', any: true }))];
  }

  private stayed(numbers: Numbers, leave: Leave): void {
    const phones = this.phones(numbers, leave);
    if (phones.length) void this.deps.tellPhones(phones, leave); // before the end of their access closes those channels
    const subject = numbers.userOf(leave.user);
    const back = subject !== undefined && listedDevices(numbers).some((device) => device.user === subject.n && device.key && !names(numbers, leave, device.key));
    if (this.deps.revoke && subject?.kind === 'human' && !back && !isCeo(subject) && isCeoDevice(numbers, this.deps.company.selfKey)) {
      try { this.deps.revoke(leave.user); } catch (error) { this.deps.log.warn('a person who left keeps their access here', { error: errorText(error) }); }
    }
    this.deps.company.broadcast();
  }

  private phones(numbers: Numbers, leave: Leave): string[] {
    return this.deps.rows().filter((row) => row.kind === 'phone' && names(numbers, leave, row.key)).map((row) => row.id);
  }
}
