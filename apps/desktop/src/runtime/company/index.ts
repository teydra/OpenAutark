// The company island's door (identity-sync §3.2–3.3, P5 30.11.2026): the company key (keys.ts), this device's certificate
// – the company key's signature over {device n, user n, device key}, signed here by every key holder for itself –, the two
// codes (Company ID, this device's user's Personal ID), the rows other devices signed about this device (state.ts), trust
// for a device I have not heard of (trust.ts: its row signed by a device of my list), removals (a CEO user's device signs
// them; they reach every linked device and the meeting server), leaves (a person who left on all their devices, leave.ts –
// kept and passed on at every link-up like removals), communication only, and what the meeting server is told
// (relay(): the certificate, the Personal IDs this device answers for, removed fingerprints).
// The company key is made with the company: on a CEO user's device once its first run is done and none came from another
// device – which is also the one-time switch of an installation from before (the next link-up hands it on, state.ts).
// Owns: wiring these parts, the link-up exchange and the cached codes. Never: decides a pairing (runtime/remote does, with
// the person's Accept), or holds the device key (devices/identity.ts signs).

import type { Db } from '../db/database.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { certText, leaveOk, personalIdOf, removalText, rowText, type Cert, type Gone, type Leave, type Removal, type RowBody, type SignedRow } from '../../shared/company/index.ts';
import { b64url, fingerprintOf, fromB64url } from '../devices/keys.ts';
import { EVERY_LINK } from '../devices/mesh-methods.ts';
import { DevicesRepo } from '../devices/repo.ts';
import type { Ask } from './asks.ts';
import { contestsHere, endedLate, inQuestion, noteBrought, restoreHolds, tiesHere } from './heard.ts';
import type { CompanyDeps } from './deps.ts';
import { CompanyKeys } from './keys.ts';
import { CompanyState, STATE_METHOD, type PassedOn } from './state.ts';
import { rowDeviceOf, rowUserOf } from './rows.ts';
import { holdOf } from './held-view.ts';
import { Questions } from './questions.ts';
import { isBack, isCeo, isCeoDevice, listedDevice, listedDevices, liveDevice, mayLead, mayRemove } from './rules.ts';
import { isSeat } from '../devices/sync/home.ts';
import { deviceKey, leftWith, noteGift } from '../devices/sync/kinds/assigned.ts';
import type { DeviceGift, DeviceGiveInput } from '../../shared/api/methods-devices.ts';
import type { DeviceHold } from '../../shared/model/devices.ts';
import { give, giveBack, givenWith, type GiveDeps } from './give.ts';
import { admitByRow } from './trust.ts';
import { LEAVE_METHOD, Leaves } from './leave.ts';
import { GONE_METHOD, Gones, MAX_GONE } from './gone.ts';
import { RoleWords, roleWords } from './role-words.ts';

export type { CompanyDeps } from './deps.ts';
export { STATE_METHOD } from './state.ts';
export { LEAVE_METHOD, names, trusted } from './leave.ts';
export { companyIdOfKey, type KeyGrant } from './keys.ts';
export { mayAccept, mayDecline, mayRemove, mayLead, mayShow, relationOf, isCeo, isCeoDevice, liveDevice, userOfKey, type Relation } from './rules.ts';

/** At most this many Personal IDs a CEO user's device answers for at the meeting server (§3.3). */
export const MAX_ANSWERED = 256;
/** A device that says its own goodbye gets its answer first: ending its row closes the very link it goes out on. */
const ANSWERED_MS = 250;
/** Changes of the list that come together are told on as one. */
const TELL_MS = 1_000;

const errorText = (error: unknown) => String((error as Error)?.message ?? error);

/** What the link to the device with this key carries today (devices/sync/home.ts linkOf, until P6). */
export function linkKindOf(db: Db, key: string): 'ceo' | 'employee' | 'employer' | 'colleague' | undefined {
  const record = new DevicesRepo(db).list().find((entry) => entry.publicKey === key && !entry.self);
  if (!record) return undefined;
  if (record.personId) return 'employee';
  return record.joinedAs === 'employee' ? 'employer' : record.joinedAs === 'colleague' ? 'colleague' : 'ceo';
}

export class Company {
  readonly keys: CompanyKeys;
  readonly state: CompanyState;
  /** The leaves this device keeps and passes on (leave.ts; what they do here is leaving.ts'). */
  readonly leaves: Leaves;
  /** The goodbyes of single devices this device keeps and passes on (gone.ts). */
  readonly gones: Gones;
  private readonly roles: RoleWords;
  private readonly questions: Questions;
  private readonly deps: CompanyDeps;
  readonly selfKey: string;
  private myId?: { of: string; code: string };
  private readonly listeners = new Set<() => void>();
  private readonly leftListeners = new Set<(leave: Leave, fresh: boolean) => Promise<void> | void>();
  private offs: Array<() => void> = [];
  /** Who was held and what was said of who came how, by the last change of the list (listChanged). */
  private last = { held: '', says: '' };
  private telling?: ReturnType<typeof setTimeout>;

  constructor(deps: CompanyDeps) {
    this.deps = deps;
    this.selfKey = b64url(deps.identity.publicKey);
    this.keys = new CompanyKeys({ db: deps.db, host: deps.host, clock: deps.clock, log: deps.log, reserved: deps.reserved });
    this.state = new CompanyState({
      db: deps.db, log: deps.log, keys: this.keys, numbers: () => deps.numbers(), selfKey: this.selfKey,
      removeHere: (key, at) => deps.removeHere(key, at), removedHere: (removal, first) => deps.removedHere?.(removal, first), linkKind: (key) => linkKindOf(deps.db, key),
      now: () => deps.clock.now(), uptime: deps.clock.uptime?.bind(deps.clock), signed: (key, at) => this.signedRemoval(key, at),
    });
    const own = { db: deps.db, selfKey: this.selfKey, now: () => deps.clock.now(), sign: (text: string) => b64url(deps.identity.sign(Buffer.from(text, 'utf8'))) };
    this.questions = new Questions({
      db: deps.db, bus: deps.bus, clock: deps.clock, state: this.state, selfKey: this.selfKey, numbers: () => deps.numbers(), show: (id) => deps.mesh.show?.(id),
      backHere: () => deps.backHere?.(), mergedAway: (key) => deps.mergedAway?.(key) ?? false, letIn: (key) => this.letIn(key), takeOut: (key, at) => this.takeOut(key, at, true),
      changed: () => { this.changed(); this.broadcast(); },
    });
    this.leaves = new Leaves(own);
    this.gones = new Gones({ ...own, removeHere: (key, at, soon) => { if (soon) setTimeout(() => this.endHere(key, at), ANSWERED_MS); else this.endHere(key, at); } });
    this.roles = new RoleWords({ ...own, bus: deps.bus, log: deps.log, numbers: () => deps.numbers(), write: (ref, role) => deps.writeRole?.(ref, role), tell: (taken) => { if (taken) this.changed(); this.broadcast(); } });
  }

  /** Loads the key, makes it where this is a CEO user's company without one, and hands it on at every link-up. */
  async start(): Promise<void> {
    this.state.start();
    this.last = this.listNow();
    this.offs.push(this.deps.bus.on('numbers.changed', ({ list }) => { if (list === 'devices') this.listChanged(); }), this.roles.listen());
    await this.keys.load();
    this.deps.mesh.register(STATE_METHOD, async (params, from) => { await this.hear(params, this.keyOf(from) ?? ''); return { ok: true }; }, EVERY_LINK);
    // 21.12.2026: a leave from a PC that goes now; the answer says whether this one has it (an older PC does not know this method)
    this.deps.mesh.register(LEAVE_METHOD, async (params, from) => {
      const { left, told } = (params ?? {}) as { left?: unknown; told?: unknown };
      return { ok: true, kept: await this.takeLeave(left, this.keyOf(from) ?? '', told) };
    }, EVERY_LINK);
    // 23.12.2026: a PC of the person takes the company off itself only; an older PC does not know this method and hears the goodbye LEFT
    this.deps.mesh.register(GONE_METHOD, async (params, from) => ({ ok: true, kept: (await this.takeGone([(params as { gone?: unknown } | null)?.gone], this.keyOf(from) ?? '')) > 0 }), EVERY_LINK);
    this.offs.push(
      this.keys.onChange(() => this.changed()),
      this.deps.bus.on('device.upserted', (device) => { if (device && !device.self && device.kind === 'pc' && device.status === 'online') void this.linkUp(device.id); }),
      this.deps.bus.on('settings.updated', () => { void this.ensureKey(); }),
    );
    await this.ensureKey();
    this.changed();
    await this.takeGone(this.gones.list()); // this app ended between a goodbye and the end of that row
  }

  stop(): void {
    for (const off of this.offs.splice(0)) off();
    clearTimeout(this.telling);
    this.telling = undefined;
  }

  private listNow(): { held: string; says: string } {
    const numbers = this.deps.numbers();
    const { listed, former } = this.state.listed();
    const says = Object.entries({ ...former, ...listed }).map(([key, note]) => (note ? [key, note.at, ...note.by] : [key]).join(' ')); // not what others say of that: two would answer each other for long
    return { held: [...contestsHere(numbers), ...tiesHere(numbers)].map(([key, tie]) => `${key} ${tie.ref ?? ''}`).sort().join(), says: says.sort().join() };
  }

  /** A device came, went or changed: who is held is worked out again (heard.ts), and the linked devices hear who came how – they may hold one for want of it. */
  private listChanged(): void {
    const numbers = this.deps.numbers();
    if (!numbers) return;
    restoreHolds(this.deps.db, numbers);
    const before = this.last;
    this.last = this.listNow();
    if (this.last.held !== before.held) this.changed();
    this.questions.show();
    if (this.last.says === before.says || this.telling) return;
    this.telling = setTimeout(() => { this.telling = undefined; this.broadcast(); }, TELL_MS);
    this.telling.unref?.();
  }

  /** The device with this key is in the list by a decision made on this device – an Accept, or Keep for one that is held. The others hear that from here. */
  letIn(key: string): void {
    const numbers = this.deps.numbers();
    if (!numbers) return;
    noteBrought(this.deps.db, numbers, key, [this.selfKey], this.deps.clock.now(), true);
    this.listChanged();
    this.broadcast();
  }

  /** Keep, pressed by a person for a device that is held here (held-view.ts), or that they are asked about (questions.ts). */
  keep(deviceId: string): void { this.questions.keep(this.keyOf(deviceId)); }
  /** The removals a PC showed that is not let in here. */
  hearHello(values: readonly unknown[]): Promise<void> { return this.questions.hear(values); }
  /** What Settings › Devices says of the device with this key: it waits here, or a person is asked about it. */
  holdOf(key: string): DeviceHold | undefined { return holdOf(this.deps.numbers(), this.selfKey, key, () => this.questions.of(key)); }
  /** Everyone a person is asked about here, by key. */
  asks(): ReadonlyMap<string, Ask> { return this.questions.all(); }

  /** Called for each leave this device takes in, and again when a device brings one it has (`fresh`: it is new here); leaving.ts decides what it does. */
  onLeft(listener: (leave: Leave, fresh: boolean) => Promise<void> | void): () => void {
    this.leftListeners.add(listener);
    return () => { this.leftListeners.delete(listener); };
  }

  /**
   * A leave from the device with key `from`: kept when trusted (leave.ts), its listeners hear it; whether it is kept here,
   * once they know what it means for this PC: `from` may be about to go, and they may have to ask it something (leaving.ts).
   * `told`: the devices that have it already, as far as `from` knows – that one among them.
   */
  async takeLeave(value: unknown, from: string, told?: unknown): Promise<boolean> {
    const numbers = this.deps.numbers();
    return this.tookLeave(numbers ? await this.leaves.take(numbers, value, from) : undefined, [from, ...(Array.isArray(told) ? told : [])]);
  }

  /**
   * The same for a leave that was carried here by a device this one has no link to (devices/rendezvous/courier.ts). `rows`:
   * about its signer, signed by devices of my list – one that joined while this device was off (trust.ts). It is kept at
   * once and acted on when `answered` ends: going from here ends the very connection the answer goes out on.
   */
  async takeCarried(value: unknown, rows?: unknown, told?: unknown, answered?: Promise<void>): Promise<boolean> {
    if (await this.takeGone([value])) return true; // the goodbye of one device comes the same way
    const numbers = this.deps.numbers();
    const leave = numbers ? await leaveOk(value) : undefined;
    if (!numbers || !leave) return false;
    for (const row of (Array.isArray(rows) ? rows : []).slice(0, 8) as Array<Partial<SignedRow> | null>) {
      if (row?.device?.key === leave.by && typeof row.device.ref === 'string') await admitByRow({ db: this.deps.db, numbers, log: this.deps.log, clock: this.deps.clock }, [row], leave.by, row.device.ref, 'pc');
    }
    return this.tookLeave(await this.leaves.carried(numbers, leave), told, answered);
  }

  /**
   * Goodbyes of single devices (gone.ts), brought by the listed device with key `from`, or by nobody of the list (a phone
   * that says its own, one that was carried here): how many of them are about a device that is off the list now, or were heard before. Those
   * that are new here or ended a row go on to every link (gone.ts take).
   */
  async takeGone(values: unknown, from?: string): Promise<number> {
    const numbers = this.deps.numbers();
    if (!numbers || !Array.isArray(values)) return 0;
    let off = 0;
    let ended = false;
    for (const value of values.slice(0, MAX_GONE)) {
      const own = from !== undefined && from === (value as { key?: unknown } | null)?.key;
      const took = await this.gones.take(numbers, value, own ? 'itself' : from !== undefined && liveDevice(numbers, from)?.kind === 'pc' ? 'pc' : undefined);
      if (took) off++;
      ended ||= took === 'ended';
    }
    if (ended) { this.changed(); this.broadcast(); }
    return off;
  }

  /** What the listed device with key `from` says over its link, or as the word `gone` on the public relays (gone-words.ts). */
  async hear(params: unknown, from: string): Promise<void> {
    const changed = await this.state.receive(params, from);
    if (changed.key || changed.rows || changed.removed) this.changed();
    // a key that won here goes on to my other links; so does a removal: the PC it came from may have no link to them, and an older app waits for a CEO's signature
    if (changed.key || changed.removed) this.broadcast();
    this.questions.show();
    const { left, told, gone, roles } = (params ?? {}) as { left?: unknown; told?: unknown; gone?: unknown; roles?: unknown }; // after the rows: a leave's signer may have come with them
    await this.roles.takeAll(roles, from); await this.takeGone(gone, from);
    for (const [index, value] of (Array.isArray(left) ? left : []).slice(0, 64).entries()) await this.takeLeave(value, from, Array.isArray(told) ? told[index] : undefined);
  }

  private endHere(key: string, at: number): void {
    try { this.deps.removeHere(key, at); } catch (error) { this.deps.log.warn('a device that left was not ended here', { error: errorText(error) }); }
  }

  /** Whether this row of the list was ended by its device's own goodbye, not by somebody who took it out. */
  wentItself(row: Pick<DeviceEntry, 'ref' | 'key' | 'addedAt'>): boolean { return this.gones.itself(row, this.state.removals()); }

  /** Offers this device's own goodbye to the linked PC `deviceId`: whether it answers that this device is off its list now. */
  async offerGone(deviceId: string, gone: Gone, timeoutMs: number): Promise<boolean> {
    try { return ((await this.deps.mesh.call(deviceId, GONE_METHOD, { gone }, timeoutMs)) as { kept?: unknown } | null)?.kept === true; } catch { return false; }
  }

  private async tookLeave(taken: { leave: Leave; fresh: boolean } | undefined, told: unknown, answered?: Promise<void>): Promise<boolean> {
    if (!taken) return false;
    this.leaves.addTold(taken.leave, [taken.leave.by, ...(Array.isArray(told) ? told : [])]);
    const act = async () => {
      for (const listener of [...this.leftListeners]) { try { await listener(taken.leave, taken.fresh); } catch (error) { this.deps.log.warn('a leave was not acted on', { error: errorText(error) }); } }
    };
    if (answered) void answered.then(act); else await act();
    return true;
  }

  /** Offers `leave` to the linked PC `deviceId`: whether it answers that it keeps it within `timeoutMs`. */
  async offerLeave(deviceId: string, leave: Leave, timeoutMs: number): Promise<boolean> {
    try { return ((await this.deps.mesh.call(deviceId, LEAVE_METHOD, { left: leave, told: this.leaves.told(leave) }, timeoutMs)) as { kept?: unknown } | null)?.kept === true; } catch { return false; }
  }

  /** Called when the codes, the certificate or the rows change (the meeting server registration and the UI follow). */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** This device's user and device number, once it has them. */
  self(): { user: number; device: number } | undefined { try { return this.deps.numbers()?.self(); } catch { return undefined; } }

  /** The Company ID and this device's user's Personal ID (My ID), once the key and the numbers are here. */
  ids(): { companyId?: string; myId?: string } {
    const companyId = this.keys.companyId();
    const pub = this.keys.pub();
    const self = this.self();
    const of = pub && self ? `${pub}|${self.user}` : '';
    if (of && this.myId?.of !== of) void personalIdOf(pub!, self!.user).then((code) => { this.myId = { of, code }; this.changed(); }).catch(() => undefined);
    return { ...(companyId ? { companyId } : {}), ...(of && this.myId?.of === of ? { myId: this.myId.code } : {}) };
  }

  /** The certificate of the device with this key and numbers, signed with the company key now. */
  certFor(device: number, user: number, key: string): Cert {
    const body = { company: this.keys.pub()!, device, user, key };
    return { ...body, sig: this.keys.sign(certText(body)) };
  }

  /** This device's own certificate (undefined until the key and the numbers are here). */
  cert(): Cert | undefined {
    const self = this.self();
    return this.keys.has() && self ? this.certFor(self.device, self.user, this.selfKey) : undefined;
  }

  /** A list row signed by this device's key. */
  sign(body: RowBody): SignedRow {
    return { ...body, by: this.selfKey, sig: b64url(this.deps.identity.sign(Buffer.from(rowText(body, this.selfKey), 'utf8'))) };
  }

  /** A row about the listed device with key `key` (with its user's row), signed here; undefined for one I do not know. */
  rowFor(key: string): SignedRow | undefined {
    const numbers = this.deps.numbers();
    const device = numbers ? liveDevice(numbers, key) : undefined;
    const user = device ? numbers!.user(device.user) : undefined;
    const ref = device?.ref ?? (device ? new DevicesRepo(this.deps.db).list().find((record) => record.publicKey === key)?.id : undefined);
    if (!device || !ref) return undefined;
    return this.sign({ device: rowDeviceOf(device, ref), ...(user ? { user: rowUserOf(user) } : {}) });
  }

  /** What the meeting server is told (§3.3): the certificate, the users this device answers for, removed fingerprints. */
  relay(): { cert?: Cert; users: number[]; removed: string[]; shifted?: true } {
    const numbers = this.deps.numbers();
    const self = numbers?.self(); // an error goes to who asks: "no certificate" would be an answer the server believes (5.1.9)
    const cert = self && this.keys.has() ? this.certFor(self.device, self.user, this.selfKey) : undefined;
    const me = self && numbers ? numbers.user(self.user) : undefined;
    const users = !numbers || !self ? [] : isCeo(me) ? numbers.users().filter((user) => user.status !== 'removed').map((user) => user.n).slice(0, MAX_ANSWERED) : [self.user];
    const back = (removal: Removal) => numbers !== undefined && liveDevice(numbers, removal.key) !== undefined && isBack(numbers, removal.key, removal.at);
    const removed = new Set(this.state.said().filter((removal) => !back(removal)).map((removal) => fingerprintOf(fromB64url(removal.key))));
    // a phone paired again under its key keeps its old row, removed: the key is in use, so it is not one that left
    const asked = inQuestion(numbers); // told on by no way, as in said()
    for (const device of numbers?.devices({ withRemoved: true }) ?? []) if (device.removedAt !== undefined && device.key && !asked.has(device.key) && !listedDevice(numbers!, device.key) && !endedLate(this.deps.db, numbers!, device.key)) removed.add(fingerprintOf(fromB64url(device.key)));
    return { ...(cert ? { cert } : {}), ...(this.keys.shifted() && { shifted: true }), users, removed: [...removed].slice(0, MAX_ANSWERED) };
  }

  /** Removes the device with key `key` everywhere: signed here (any device of the company), applied, passed to every link. */
  remove(key: string): void {
    const numbers = this.deps.numbers();
    const refusal = numbers ? mayRemove(numbers, this.selfKey) : 'This device has no numbers yet.';
    if (refusal) throw new WorkforceError('forbidden', refusal);
    if (key === this.selfKey) throw new WorkforceError('bad_request', 'This device cannot remove itself.');
    const device = listedDevice(numbers!, key);
    this.questions.leaveOut(key);
    // never before it was added, also when this clock runs behind: such a removal is taken for an old one (state.ts takeOwn), and only a pairing after it brings a phone back; nor before the oldest of as many as are kept, which no other PC would hear of (state.ts from)
    this.takeOut(key, Math.max(this.deps.clock.now(), (device?.addedAt ?? 0) + 1, this.state.from(key)));
    this.questions.show();
  }

  /** Signed here: the device with this key is out as of `at`. `since`: dated back on purpose (state.ts keepOwn). */
  private takeOut(key: string, at: number, since = false): void {
    const numbers = this.deps.numbers();
    const device = listedDevice(numbers!, key);
    if (device) noteGift(this.deps.db, deviceKey(device), { keep: leftWith(numbers!, device.user, new Set([device.n])) }, at); // what their person had left then (devices/sync/keep-one.ts)
    this.state.keepOwn(numbers!, this.signedRemoval(key, at), since);
    this.deps.removeHere(key, at);
    this.changed();
    this.broadcast();
  }

  private signedRemoval(key: string, at: number): Removal {
    const body = { key, at, by: this.selfKey };
    return { ...body, sig: b64url(this.deps.identity.sign(Buffer.from(removalText(body), 'utf8'))) };
  }

  /**
   * A kept removal the way others hear it from here, the removed device too (removed.ts): under this device's own signature,
   * at the time it has – they may not know who signed it first, or have that one out by now. A member's device passes on a
   * CEO's as it is: an older app believes no other.
   */
  confirmed(removal: Removal): Removal {
    const numbers = this.deps.numbers();
    if (!numbers || removal.by === this.selfKey || mayRemove(numbers, this.selfKey)) return removal;
    return !isCeoDevice(numbers, this.selfKey) && isCeoDevice(numbers, removal.by) ? removal : this.signedRemoval(removal.key, removal.at);
  }

  /** The same, and – where it stays as another device signed it – this device's own signature beside it (state.ts vouched): who hears it knows this one. */
  passedOn(removal: Removal): PassedOn {
    const removed = this.confirmed(removal);
    const numbers = this.deps.numbers();
    return removed.by === this.selfKey || !numbers || mayRemove(numbers, this.selfKey) ? { removed } : { removed, vouched: this.signedRemoval(removal.key, removal.at) };
  }

  /** A new Company ID (owner 30.11.2026, answer 1: for someone who left on bad terms): a new key, handed to every link. */
  async newCompanyId(): Promise<string | undefined> {
    const numbers = this.deps.numbers();
    const refusal = numbers ? mayLead(numbers, this.selfKey) : 'This device has no numbers yet.';
    if (refusal) throw new WorkforceError('forbidden', refusal);
    await this.keys.ready(); // 5.1.7: the next generation counts from the stored key, loaded or not (keys.make)
    await this.keys.make();
    this.broadcast();
    return this.keys.companyId(); // a new-format replacement still needs its own reservation
  }

  /** The device switch "Agents may work on this device" for row id `ref` (`on`: agents off there; 17.12.2026). It always
   *  takes: agents at home there wait until it is on again, and STATUS.md names them. */
  setCommOnly(ref: string, on: boolean): void {
    const numbers = this.deps.numbers();
    const device = numbers && listedDevices(numbers).find((entry) => entry.ref === ref);
    if (!numbers || !device) throw new WorkforceError('not_found', 'This device is not in the devices list.');
    numbers.setCommOnly(device.n, on);
    this.changed();
  }

  /** Devices go to another person of the company, or back (give.ts); once it is done My ID, the links and the lists follow. */
  give(input: DeviceGiveInput): void { this.moved(give(this.giving(), input)); }
  giveBack(ref: string): void { this.moved(giveBack(this.giving(), ref)); }
  given(ref: string): DeviceGift { return givenWith(this.giving(), ref); }

  private giving(): GiveDeps {
    const numbers = this.deps.numbers();
    const people = this.deps.people?.();
    if (!numbers || !people) throw new WorkforceError('unavailable', 'This device has no numbers yet.');
    return { db: this.deps.db, clock: this.deps.clock, bus: this.deps.bus, numbers, people };
  }

  private moved(refs: string[]): void {
    this.changed();
    for (const ref of refs) this.deps.mesh.show?.(ref);
    this.broadcast(); // the rows signed about my devices name their person
  }

  /** A link came up: the other device hears the key, a row about it signed here, my removals, my leaves and who is a CEO. */
  async linkUp(deviceId: string): Promise<void> {
    const key = this.keyOf(deviceId);
    if (!key || !this.deps.mesh.online(deviceId)) return;
    const left = this.leaves.open();
    const gone = this.gones.list();
    try { await this.deps.mesh.call(deviceId, STATE_METHOD, { ...this.state.message(this.rowFor(key), (removal) => this.passedOn(removal)), ...(left.length ? { left, told: left.map((leave) => this.leaves.told(leave)) } : {}), ...(gone.length ? { gone } : {}), roles: roleWords(this.deps.db) }); } catch (error) {
      this.deps.log.debug('company state not sent', { deviceId, error: errorText(error) });
    }
  }

  /** The key, my rows and removals to every online linked device (after a change here). */
  broadcast(): void {
    for (const record of new DevicesRepo(this.deps.db).list({ kinds: ['pc'] })) if (!record.self && this.deps.mesh.online(record.id)) void this.linkUp(record.id);
  }

  /**
   * Makes the company key where this is a company of a CEO user without one (made with the company; the one-time switch).
   * Never on an employee's PC from before (a link to its employer's PC): it takes the company's key at that link-up.
   */
  private async ensureKey(): Promise<void> {
    if (this.keys.has()) return;
    // 5.1.7 (04.12.2026): a stored key the keychain has not opened (yet) is loaded again, never replaced by a new one –
    // a new key here is a new Company ID for every device and every code handed out.
    if (this.keys.hasStoredRow()) { void this.keys.ready(); return; }
    if (!this.deps.setUp() || isSeat(this.deps.db, 'ever')) return;
    const numbers = this.deps.numbers();
    const self = this.self();
    if (!numbers || !self || !isCeo(numbers.user(self.user))) return; // a member's device waits for the company's key
    try {
      if (!await this.keys.makeInitial()) void this.keys.ready();
    } catch (error) { this.deps.log.warn('company key not made', { error: errorText(error) }); }
  }

  private keyOf(deviceId: string): string | undefined { return new DevicesRepo(this.deps.db).get(deviceId)?.publicKey; }

  /** Something changed here: My ID is worked out again when it moved (asynchronous – a second change follows), the listeners hear it. */
  changed(): void {
    this.ids();
    for (const listener of [...this.listeners]) { try { listener(); } catch { /* a listener's failure stays its own */ } }
  }
}
