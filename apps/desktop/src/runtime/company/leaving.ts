// What a leave does on this device (21.12.2026, owner: "nur auf diesem Gerät oder auf allen Geräten"); leave.ts says whether
// a leave is trusted and which devices it names, this file acts on it.
// - All my devices (the profile menu's ⋯, or my phone's phone.leave): the leave is signed here and offered first
//   ('company.leave') – to a live PC of another person of the company where there is one (it keeps the leave and passes it
//   on, so a device of mine that is off hears it there later; a CEO's PC also ends a member's access), else to another PC
//   of mine. Only once one answers that it keeps it does anything change here: the live phones it names hear {t:'left'},
//   every live PC gets it, the goodbye 'left' (devices/away.ts), then the company goes off this PC the way companies.remove
//   takes it (main/company-remove.ts: mark, stop, recycle bin). No PC keeps it in time: nothing changes and the person
//   hears why. The company's last PC needs none: its live phones hear it, then it goes.
// - A leave that names this device (from a link, or kept here before the app ended): the same steps, without the offer.
// - A leave of another person: kept and passed on; the live phones it names hear {t:'left'}; a CEO user's PC ends a
//   member's access (people/service.ts revoke). Their devices' rows stay: each of their PCs' goodbye takes its own.
// The only company on a PC stays (main refuses to remove it): this PC says its goodbye, and the person hears it once.
// Owns: these steps and their order. Never: the rules (leave.ts), the removal itself (main), a phone's wipe (the phone app).

import type { Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Leave } from '../../shared/company/index.ts';
import { KvRepo } from '../store/kv.ts';
import { LEFT, type ByeReason } from '../devices/away.ts';
import { names } from './leave.ts';
import { isCeo, isCeoDevice } from './rules.ts';
import type { Company } from './index.ts';

/** How long an offered leave waits for a PC that keeps it. */
export const OFFER_MS = 5_000;
/** A kept leave that names this device is acted on this long after the start (the links come up first). */
export const RESUME_MS = 15_000;

export type LeftHere = 'removed' | 'kept';

export interface LeavingDeps {
  company: Pick<Company, 'leaves' | 'onLeft' | 'offerLeave' | 'linkUp' | 'broadcast' | 'selfKey' | 'self'>;
  numbers(): Numbers | undefined;
  /** The linked PCs (devices/mesh.ts): who is online, and the goodbye to every live link. */
  mesh: { online(deviceId: string): boolean; bye(reason: ByeReason): Promise<void> };
  /** The other devices' rows here (devices/repo.ts): row id, kind and key. */
  rows(): Array<{ id: string; kind: string; key?: string }>;
  /** These phones' live channels hear that they left (devices/rendezvous/phone.ts tellLeft). */
  tellPhones(ids: string[]): void;
  /** Takes the company off this PC (companies.remove's way); 'kept' where it is the only company here. */
  removeHere(): Promise<LeftHere>;
  /** Ends the access of the person with this record id (people/service.ts revoke); absent where there are no people. */
  revoke?(ref: string): void;
  notify(note: { title: string; body: string }): void;
  /** The company's name, for what the person hears. */
  name(): string;
  db: Db;
  log: Logger;
}

const errorText = (error: unknown) => String((error as Error)?.message ?? error);

export class Leaving {
  private readonly deps: LeavingDeps;
  private going?: Promise<LeftHere>;
  private offs: Array<() => void> = [];

  constructor(deps: LeavingDeps) { this.deps = deps; }

  /** Hears every new leave; a kept one that names this device (the app ended before it went) is acted on after `delayMs`. */
  start(delayMs = RESUME_MS): void {
    this.offs.push(this.deps.company.onLeft((leave) => this.heard(leave)));
    if (delayMs <= 0) { this.resume(); return; }
    const timer = setTimeout(() => this.resume(), delayMs);
    timer.unref?.();
    this.offs.push(() => clearTimeout(timer));
  }

  stop(): void { for (const off of this.offs.splice(0)) off(); }

  /** A kept leave names this device: it goes now – unless it went here already and stayed as the only company (told()):
   *  that one the person deletes in the profile menu, as their notice says; it never goes by itself at a later start. */
  resume(): void {
    const numbers = this.deps.numbers();
    const leave = numbers ? this.deps.company.leaves.mine(numbers) : undefined;
    if (leave && !this.told(leave)) void this.go(leave).catch((error: unknown) => this.deps.log.warn('a kept leave was not carried out here', { error: errorText(error) }));
  }

  /**
   * All my devices, step one: the leave signed here, kept by a live PC (see the header) – or none needed on the company's
   * last PC. Throws when no PC keeps it in time: nothing changed. Step two is `commit`.
   */
  async offerAll(): Promise<Leave> {
    const numbers = this.deps.numbers();
    const self = this.deps.company.self();
    if (!numbers || !self) throw new WorkforceError('unavailable', 'This device has no numbers yet, so it cannot leave on all devices.');
    const leave = this.deps.company.leaves.make(numbers, self.user);
    const pcs = numbers.devices().filter((device) => device.kind === 'pc' && device.key !== this.deps.company.selfKey);
    const others = pcs.filter((device) => device.user !== self.user);
    const mine = pcs.filter((device) => device.user === self.user);
    if (!others.length && !mine.length) return leave; // the company's last PC
    if (await this.offer(leave, others.length ? others : mine)) return leave;
    const name = this.deps.name();
    throw new WorkforceError('unavailable', others.length
      ? `No PC of another person in ${name} answered, so nothing changed. Try again when one of them is online.`
      : `None of your other PCs in ${name} answered, so nothing changed. Try again when one of them is online.`);
  }

  /** All my devices, step two: the leave is kept here and this device goes (see the header). */
  commit(leave: Leave): Promise<LeftHere> {
    this.deps.company.leaves.keep(leave);
    return this.go(leave);
  }

  /**
   * A phone's "All my devices" (phone.leave) for its person: on a PC of that same person as above (offered, then this PC
   * goes too); on a CEO's PC for a member, signed and kept here and passed on like a heard one. `answer` replies to the
   * phone once the leave holds, before its channel closes. Throws, with nothing changed, otherwise.
   */
  async forPhone(key: string, answer: () => void): Promise<void> {
    const numbers = this.deps.numbers();
    const phone = numbers?.deviceByKey(key);
    const self = this.deps.company.self();
    if (!numbers || !phone || phone.kind !== 'phone' || phone.removedAt !== undefined || !self) throw new WorkforceError('forbidden', 'This phone is not in the devices list here.');
    if (phone.user === self.user) {
      const leave = await this.offerAll();
      answer();
      await this.commit(leave);
      return;
    }
    const leave = this.leaveFor(phone.user);
    answer();
    this.passOnFor(leave);
  }

  /** My phone asked a CEO's PC to leave for its member person (phone.leave): signed and kept here, then as a heard one. */
  leaveFor(n: number): Leave {
    const numbers = this.deps.numbers();
    const user = numbers?.user(n);
    if (!numbers || !user || !isCeoDevice(numbers, this.deps.company.selfKey) || isCeo(user)) throw new WorkforceError('forbidden', 'Only a CEO\'s PC leaves for a member.');
    const leave = this.deps.company.leaves.make(numbers, n);
    this.deps.company.leaves.keep(leave);
    return leave;
  }

  /** A leave another person's device made (leaveFor) goes on here: phones, access, links. */
  passOnFor(leave: Leave): void {
    const numbers = this.deps.numbers();
    if (numbers) this.stayed(numbers, leave);
  }

  private heard(leave: Leave): void {
    const numbers = this.deps.numbers();
    if (!numbers) return;
    if (names(numbers, leave, this.deps.company.selfKey)) {
      void this.go(leave).catch((error: unknown) => this.deps.log.warn('a leave was not carried out here', { error: errorText(error) }));
    } else this.stayed(numbers, leave);
  }

  /** Whether a live PC among `devices` keeps the leave (each one asked at once, OFFER_MS each). */
  private async offer(leave: Leave, devices: DeviceEntry[]): Promise<boolean> {
    const keys = new Set(devices.map((device) => device.key));
    const live = this.deps.rows().filter((row) => row.kind === 'pc' && row.key !== undefined && keys.has(row.key) && this.deps.mesh.online(row.id));
    const answers = await Promise.all(live.map((row) => this.deps.company.offerLeave(row.id, leave, OFFER_MS)));
    return answers.some(Boolean);
  }

  /** This device leaves, once: its phones hear it, every live PC gets the leave, the goodbye, then the company goes here. */
  private go(leave: Leave): Promise<LeftHere> {
    if (!this.going) {
      this.going = this.steps(leave);
      this.going.catch(() => { this.going = undefined; }); // a later start tries again
    }
    return this.going;
  }

  private async steps(leave: Leave): Promise<LeftHere> {
    const numbers = this.deps.numbers();
    if (numbers) this.tell(numbers, leave);
    await Promise.all(this.livePcs().map((id) => this.deps.company.linkUp(id))); // they keep it before my goodbye drops me
    await this.deps.mesh.bye(LEFT);
    let result: LeftHere;
    try { result = await this.deps.removeHere(); } catch (error) { // the leave holds and is kept: the next start finishes it
      this.deps.log.warn('left, but the company is still on this PC', { error: errorText(error) });
      throw new WorkforceError('unavailable', `You left ${this.deps.name()} on all your devices. This PC could not remove it yet; it does so at the next start.`);
    }
    this.deps.log.info('left the company on this device', { result });
    if (result === 'kept' && this.firstTold(leave)) {
      this.deps.notify({
        title: 'You left the company',
        body: `You left ${this.deps.name()} on all your devices. It is the only company on this PC, so its data stays here until you add another company; then delete it in the profile menu (⋯).`,
      });
    }
    return result;
  }

  private stayed(numbers: Numbers, leave: Leave): void {
    this.tell(numbers, leave); // before the end of their access closes those channels
    const subject = numbers.userOf(leave.user);
    if (this.deps.revoke && subject?.kind === 'human' && !isCeo(subject) && isCeoDevice(numbers, this.deps.company.selfKey)) {
      try { this.deps.revoke(leave.user); } catch (error) { this.deps.log.warn('a person who left keeps their access here', { error: errorText(error) }); }
    }
    this.deps.company.broadcast();
  }

  /** The live phones the leave names hear {t:'left'}. */
  private tell(numbers: Numbers, leave: Leave): void {
    const ids = this.deps.rows().filter((row) => row.kind === 'phone' && names(numbers, leave, row.key)).map((row) => row.id);
    if (ids.length) this.deps.tellPhones(ids);
  }

  private livePcs(): string[] { return this.deps.rows().filter((row) => row.kind === 'pc' && this.deps.mesh.online(row.id)).map((row) => row.id); }

  /** True the first time for this leave (the only company's notice comes once, not at every start). */
  private firstTold(leave: Leave): boolean {
    if (this.told(leave)) return false;
    new KvRepo(this.deps.db).set('company', 'left-told', `${leave.user}|${leave.at}`, Date.now());
    return true;
  }

  /** This leave went here and the company stayed as the only one (the person was told). */
  private told(leave: Leave): boolean { return new KvRepo(this.deps.db).get<string>('company', 'left-told') === `${leave.user}|${leave.at}`; }
}
