// The companies of one person on several devices, for the tests of "Add to this device" (remote/company-offers.ts): made-up PCs that
// keep their company folders in a temp dir. Each company that runs is a rig device (rig.ts) with its own AccountOffers, as
// devices/connect.ts makes it, and its RemoveElsewhere; the loopback calls between the companies of one PC are answered as
// rpc/handlers/remote.ts answers them. What a device says about itself (devices/marks.ts) only the company knows that it was said to,
// and only until that one is quit; the hash of it that every PC of the company keeps is one map here, as if each had heard it at a link-up.
// Owns: the rig only.
import { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { sign } from 'node:crypto';
import { addText } from '../../../src/shared/company/index.ts';
import { folderOf, REMOVED_FILE, RUNTIME_FILE } from '../../../src/shared/model/companies.ts';
import type { DeviceElsewhere } from '../../../src/shared/model/devices.ts';
import type { Added, Offer } from '../../../src/shared/model/remote.ts';
import { WorkforceError, type ErrorCode } from '../../../src/shared/errors.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { AccountOffers } from '../../../src/runtime/remote/company-offers.ts';
import { addingHere, approvedPc, dropFollowMark, followHere, takeFollow, takePc, useByHand } from '../../../src/runtime/remote/profile-pc.ts';
import { approvedPhone, takePhone } from '../../../src/runtime/remote/profile-phone.ts';
import { RemoveElsewhere } from '../../../src/runtime/remote/remove-elsewhere.ts';
import { companyFolder, listCompanies } from '../../../src/runtime/root/companies.ts';
import { createForProfile, localProfile, profileEntries, profileLogins } from '../../../src/runtime/root/profiles.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { silentLog } from '../devices/fakes.ts';
import { ask, phoneKeys, type PhoneKeys } from './phone.ts';
import { acceptOn, codeFor, World, settle, type Dev } from './rig.ts';
import { until } from './stage.ts';

export const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-offers-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

export const OWNER = 'Alex Lane';
/** The names of the two more companies on the first PC (twoPcs). */
export const SHOP = 'Side Shop';
export const WINERY = 'Winery';
export const owner = { kind: 'owner', person: true, desktop: true };
export const handlers = createHandlerTable();
type App = { dataDir: string; companies: { first: string; dir: string } };
const pcs: Pc[] = [];
/** What each device key said about itself. */
const kept = new Map<string, string>();
const isKept = (key: string, mark?: string): boolean => mark !== undefined && kept.get(key) === mark;
const markOf = (text: string) => b64url(Buffer.from(text.padEnd(32, '.').slice(0, 32)));
/** The company a device counts as holding: none once it was removed from it (devices/connect.ts ownKey; of a folder that does not run company-keys.ts heldKey). */
const held = (dev: Dev): string | undefined => dev.company.keys.heldPub();
/** The name of the person a device runs for. */
const personOf = (dev: Dev): string | undefined => dev.numbers.user(dev.numbers.self()!.user)?.name;
const running = (dir: string): { pc: Pc; dev: Dev } | undefined => {
  for (const pc of pcs) { const dev = pc.devs.get(dir); if (dev) return { pc, dev }; }
  return undefined;
};

/**
 * The methods the companies of one PC called at each other; the folder of one whose linkPc fails, as if it went offline meanwhile, and of one that refuses to remove a device.
 * `standing`: the company in `dir` answers how a device stands with this error, once `first` has run; every other call still works.
 * `before`: runs before each call, with the time the caller gives it; what it throws is the answer.
 */
export const loopback: { calls: string[]; linkFails?: string; refuses?: string; standing?: { dir: string; code: ErrorCode; first?: () => void }; before?: (method: string, dir: string, ms: number) => void } = { calls: [] };
const REMOVALS = ['profiles.holds', 'profiles.takeRemoval', 'profiles.removeDevice'];
export async function call(dir: string, method: string, params: unknown, options: { timeoutMs?: number } = {}): Promise<unknown> {
  const at = running(dir);
  if (!at) throw new Error('That company does not run right now.');
  const app = at.pc.app(dir);
  const { ticket, folder, device } = params as { ticket: string; folder: string; device?: unknown };
  loopback.calls.push(method);
  loopback.before?.(method, dir, options.timeoutMs ?? 0);
  if (method === 'profiles.standing' && dir === loopback.standing?.dir) {
    loopback.standing.first?.();
    throw new WorkforceError(loopback.standing.code, 'No answer.');
  }
  if (method === 'profiles.standing') return handlers.get(method)!.handler(params as never, { scope: owner, services: { host: { app } }, extras: { remote: at.dev.remote } } as never);
  if (method === 'profiles.removeDevice' && dir === loopback.refuses) throw new Error('This device may not remove another one.');
  if (REMOVALS.includes(method)) return handlers.get(method)!.handler(params as never, { scope: owner, services: { host: { app } }, extras: { remote: at.dev.remote, elsewhere: at.pc.elsewhere(dir) } } as never);
  if (method === 'profiles.takePc') return takePc(ticket, folder);
  if (method === 'profiles.linkPc' || method === 'profiles.repeatPc') {
    if (dir === loopback.linkFails) throw new Error('That company does not run right now.');
    const approval = await approvedPc(app, ticket, folder, call as never);
    if ((method === 'profiles.repeatPc') !== Boolean(approval.repeat)) throw new Error('Wrong PC ticket');
    return at.dev.remote.linkPc(approval);
  }
  if (method === 'profiles.takeFollow') return takeFollow(ticket, folder, device);
  if (method === 'profiles.followPc') {
    const done = await at.dev.remote.followed((self) => followHere(app, ticket, folder, self, call as never));
    dropFollowMark(app);
    return done;
  }
  if (method === 'profiles.takePhone') return takePhone(ticket, folder);
  if (method === 'profiles.linkLater') {
    const { phone, later, about } = await approvedPhone(app, ticket, folder, call as never);
    assert.ok(later, 'a tap, not an Accept');
    const grant = await at.dev.remote.linkPhone(phone, later, about);
    return grant ? { grant } : { grant: null, held: true };
  }
  throw new Error(`unknown method ${method}`);
}

/** One PC: its company folders (`Autark`, `Autark Companies/company-N`); each that runs is a rig device with a runtime file. */
export class Pc {
  readonly companies: { first: string; dir: string };
  readonly devs = new Map<string, Dev>();
  private readonly offered = new Map<string, AccountOffers>();
  private readonly removers = new Map<string, RemoveElsewhere>();
  private readonly dbs = new Map<string, Db>();
  private readonly keys = new Map<string, string | undefined>();
  private readonly persons = new Map<string, string | undefined>();
  /** What devices said about themselves to the company in this folder since it runs (devices/marks.ts saidBy). */
  private readonly said = new Map<string, Map<string, string>>();
  readonly opened: unknown[] = [];
  private port = 47812;
  readonly world: World;
  readonly host: string;
  readonly name: string;
  /** `old`: this PC has a version from before the offers. */
  old = false;
  /** A folder whose database cannot be read now. */
  busy?: string;
  /** The person's other PCs give no answer to what companies they have. */
  silent = false;
  constructor(world: World, label: string, name: string, host: string) {
    this.world = world;
    this.host = host;
    this.name = name;
    const first = path.join(tmp, label, 'Autark');
    this.companies = { first, dir: first + ' Companies' };
    pcs.push(this);
  }
  app(dir: string): App { return { dataDir: dir, companies: this.companies }; }
  dir(id: string | null): string { return companyFolder(this.app(this.companies.first), id)!; }
  /** A company folder as before profiles: profileLogins binds those of one name to one local profile. */
  folder(id: string | null, company = 'First'): string {
    const dir = this.dir(id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ profile: { name: OWNER, company } }));
    return dir;
  }
  /** A company of the person made later here (Connect › "+"). */
  later(company = 'Later'): string {
    const app = this.app(this.companies.first);
    const dir = this.dir(createForProfile(app, profileEntries(app, listCompanies(app)), { company, profileId: localProfile(app)!.id }));
    writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ profile: { name: OWNER, company } })); // its first start writes the name there
    return dir;
  }
  /** Which company a folder holds and whose it is: from the one running there, or as it was when it ran last (company-keys.ts reads its database). */
  readonly checks = {
    read: (dir: string) => { const at = running(dir); return dir === this.busy ? null : at ? held(at.dev) : this.keys.get(dir); },
    person: (dir: string) => { const at = running(dir); return at ? personOf(at.dev) : this.persons.get(dir); },
    runs: (dir: string) => running(dir) !== undefined, // nothing listens on the port its runtime file names
    call: call as never,
  };
  async run(dir: string, options: Pick<NonNullable<Parameters<World['add']>[2]>, 'setUp' | 'owner' | 'companyHost'> = {}): Promise<Dev> {
    const db = this.dbs.get(dir);
    this.said.set(dir, new Map());
    const dev = await this.world.add(this.name, `${this.host}:${this.port++}`, {
      owner: OWNER, ...options, ...(db ? { db } : {}), isDevice: isKept, mark: (key, mark) => { if (mark) this.says(dir, key, mark); },
      adding: () => addingHere(this.app(dir)), byHand: () => useByHand(this.app(dir)),
    });
    this.devs.set(dir, dev);
    this.dbs.set(dir, dev.db);
    this.says(dir, dev.company.selfKey, this.mark);
    writeFileSync(path.join(dir, RUNTIME_FILE), JSON.stringify({ port: 1, token: 'test', pid: process.pid }));
    if (this.old) return dev;
    const offers = new AccountOffers({
      ...this.checks, bus: dev.bus, log: silentLog, mesh: dev.mesh, now: () => dev.clock.now(), startMs: 0,
      time: { now: () => Date.now(), wait: (ms) => delay(ms === 3000 ? 0 : ms) }, // before a company that gave no answer is asked again
      here: () => ({ app: this.app(dir), db: dev.db, numbers: dev.numbers }), name: () => this.name, records: () => dev.repo.list(),
      mark: (key) => this.said.get(dir)?.get(key ?? dev.company.selfKey), isDevice: isKept, ownKey: () => held(dev),
      open: async (input) => { this.opened.push(input); await this.run(this.dir(input.id), input.create ? { setUp: false } : {}); },
      remove: ({ id }) => this.remove(this.dir(id)),
    });
    offers.start();
    this.offered.set(dir, offers);
    this.removers.set(dir, new RemoveElsewhere({
      here: () => ({ app: this.app(dir), db: dev.db, numbers: dev.numbers }), selfKey: dev.company.selfKey, log: silentLog, call: call as never,
      mark: (key) => this.said.get(dir)?.get(key), marked: (key) => kept.has(key), isDevice: isKept,
      away: async () => (this.silent ? await new Promise<string[]>(() => {}) : (await offers.forThisPc()).map(({ name }) => name)),
      removal: { ...removalWays(dev), everywhere: (key) => dev.ownRemovals.remove(key) },
    }));
    return dev;
  }
  get mark(): string { return markOf(this.host); }
  /** A device says over its link to the company in `dir` what it is; the hash goes to every PC of that company. */
  says(dir: string, key: string, mark: string): void { this.said.get(dir)!.set(key, mark); kept.set(key, mark); }
  offers(dir: string): AccountOffers { return this.offered.get(dir)!; }
  elsewhere(dir: string): RemoveElsewhere { return this.removers.get(dir)!; }
  dev(id: string | null): Dev { return this.devs.get(this.dir(id))!; }
  /** The offers for this PC, by company name. */
  async list(dir: string): Promise<Record<string, Offer>> { return Object.fromEntries((await this.offers(dir).forThisPc()).map((offer) => [offer.name, offer])); }

  /** Its app is quit: the folder stays, nothing runs there. */
  quit(dir: string): void {
    const dev = this.devs.get(dir);
    if (dev) { this.keys.set(dir, held(dev)); this.persons.set(dir, personOf(dev)); dev.off = true; for (const row of dev.repo.list()) if (!row.self) dev.mesh.revoke(row.id); }
    this.offered.get(dir)?.stop();
    this.offered.delete(dir);
    this.removers.delete(dir);
    this.devs.delete(dir);
    rmSync(path.join(dir, RUNTIME_FILE), { force: true });
  }
  /** Its app is quit and opened again: what was linked is still linked, as in the app. `quit` alone ends those rows, and a row that ended is a removed device in the lists too. */
  async restart(dir: string): Promise<Dev> {
    const { repo } = this.devs.get(dir)!;
    const linked = repo.list().filter((row) => !row.self);
    this.quit(dir);
    for (const { id } of linked) repo.patch(id, { revokedAt: undefined, status: 'offline' });
    return this.run(dir);
  }
  /** main's company.remove (main/company-remove.ts): the folder is marked, and its company stops and goes off the network. */
  stop(dir: string): void {
    writeFileSync(path.join(dir, REMOVED_FILE), '{}');
    this.quit(dir);
    this.keys.delete(dir);
    this.dbs.delete(dir);
  }
  /** companies.remove in the company itself, as main asks one that runs, which then stops it. */
  async remove(dir: string): Promise<unknown> {
    const dev = this.devs.get(dir);
    const removeCompany = async () => { this.stop(dir); return { ok: true }; };
    return handlers.get('companies.remove')!.handler({ id: dir === this.companies.first ? null : path.basename(dir) } as never, {
      scope: owner, services: { host: { app: this.app(dir), removeCompany } }, extras: { ...(dev ? { remote: dev.remote } : {}), company: { leaveAlone: async () => () => undefined } }, // it never joined: nobody to tell
    } as never);
  }
  /** "Delete from this device" with a device of the company in reach: its goodbye gets there, then the folder goes. */
  async deleteHere(dir: string, holder: Dev): Promise<void> {
    const dev = this.devs.get(dir)!;
    assert.equal(await holder.company.takeGone([dev.company.gones.make(dev.company.rowFor(dev.company.selfKey)!.device.ref)], dev.company.selfKey), 1);
    this.stop(dir);
    await until('the goodbye ends its row', () => holder.numbers.deviceByKey(dev.company.selfKey)?.removedAt !== undefined); // the answer goes out first
  }
  ids(): Array<string | null> { return listCompanies(this.app(this.companies.first)).map((entry) => entry.id); }
  key(id: string | null): string | undefined { return this.devs.get(this.dir(id))?.company.keys.pub(); }
}

/** A phone with the app of 23.12.2026: a key per company and what it says about itself. */
export class Phone {
  readonly mark: string;
  readonly keys = new Map<string, PhoneKeys>();
  readonly name: string;
  constructor(name: string) { this.name = name; this.mark = markOf(`phone ${name}`); }
  static pub(keys: PhoneKeys): string { return keys.publicKey.export({ format: 'jwk' }).x!; }
  private info(pub: string) { return { id: `dev_${pub.slice(0, 16).toLowerCase().replace(/[^a-z0-9]/g, '0')}`, pub, kind: 'phone' as const, addresses: [], name: this.name }; }
  /** An Accept in the company of `dev`. */
  async accepted(dev: Dev, keys = phoneKeys()): Promise<string> {
    const pub = Phone.pub(keys);
    await dev.remote.linkPhone(this.info(pub), undefined, { mark: this.mark });
    this.keys.set(dev.company.keys.pub()!, keys);
    await settle(20);
    return dev.numbers.deviceByKey(pub)!.ref!;
  }
  /** Linked again in the company of `dev` with the key it had there: it asks with the My ID, as a Pixel (phone.ts), and gets an Accept. */
  async again(dev: Dev): Promise<void> {
    const before = new Set(dev.shown.map((view) => view.id));
    const asked = await ask(dev, undefined, true, this.keys.get(dev.company.keys.pub()!)!);
    await acceptOn(dev, dev.shown.find((view) => !before.has(view.id))!.id);
    assert.equal((await asked.wait({ mark: this.mark })).status, 'accepted');
    await settle(20);
  }
  /** Its link to the company in `dir` came up again: it says there what it is. */
  linked(pc: Pc, dir: string): void { pc.says(dir, Phone.pub(this.keys.get(pc.devs.get(dir)!.company.keys.pub()!)!), this.mark); }
  /** What the offers of the company `at` show it: its row there is the one with the phone's key. */
  private async offers(pc: Pc, dir: string, mark?: string): Promise<Offer[]> { return pc.offers(dir).forPhone(this.idIn(pc.devs.get(dir)!), mark); }
  async list(pc: Pc, dir: string, mark: string | undefined = this.mark): Promise<Record<string, Offer>> {
    return Object.fromEntries((await this.offers(pc, dir, mark)).map((offer) => [offer.name, offer]));
  }
  /** The offer of one company, by its key. */
  async offer(pc: Pc, dir: string, company: string): Promise<Offer | undefined> { return (await this.offers(pc, dir, this.mark)).find((offer) => offer.key === company); }
  /** Its row there: the live one, where it was linked again with the same key. */
  idIn(dev: Dev): string {
    const pub = Phone.pub(this.keys.get(dev.company.keys.pub()!)!);
    const rows = dev.repo.list({ includeRevoked: true }).filter((row) => row.publicKey === pub);
    return (rows.find((row) => !row.revokedAt) ?? rows[0])?.id ?? 'dev_notlinkedhere';
  }
  /** "Add to this device" over its link with the company at `dir`: a fresh key, signed by the one it has there. */
  async tap(pc: Pc, dir: string, company: string, keys = phoneKeys(), forge: { by?: PhoneKeys; pub?: string; company?: string } = {}): Promise<Added> {
    const dev = pc.devs.get(dir)!;
    const pub = Phone.pub(keys);
    const by = forge.by ?? this.keys.get(dev.company.keys.pub()!)!;
    const sig = b64url(sign(null, Buffer.from(addText(forge.company ?? company, forge.pub ?? pub), 'utf8'), by.privateKey));
    const added = await pc.offers(dir).addToPhone(this.idIn(dev), { company, device: { name: this.name, pub }, mark: this.mark, sig });
    if ('grant' in added) this.keys.set(company, keys);
    await settle(20);
    return added;
  }
}

/** How a company here removes a device (devices/connect.ts), but for the signed removal. */
export const removalWays = (dev: Dev) => ({
  list: () => dev.mesh.list().map((device) => { // with the company's number, as its people see it (devices/remove.ts ofCompany)
    const n = dev.numbers.deviceByKey(dev.repo.get(device.id)?.publicKey ?? '')?.n;
    return n === undefined ? device : { ...device, n };
  }),
  keyOf: (id: string) => dev.repo.get(id)?.publicKey,
  phone: async (id: string) => { dev.mesh.revoke(id); }, pc: (id: string) => { dev.mesh.revoke(id); },
});
/** What devices.revoke and devices.elsewhere get in the app (devices/connect.ts, compose/network.ts). */
const removing = (pc: Pc, dir: string, scope: object) => {
  const dev = pc.devs.get(dir)!;
  const ways = removalWays(dev);
  return {
    scope, services: { devices: { list: ways.list }, db: dev.db, numbers: dev.numbers, host: { app: pc.app(dir) } },
    extras: {
      company: { keyOf: ways.keyOf, remove: (key: string, word?: { own?: boolean }) => (word?.own ? dev.ownRemovals : dev.company).remove(key) },
      pwa: { revoke: ways.phone }, mesh: dev.mesh, elsewhere: pc.elsewhere(dir),
    },
  } as never;
};
/** Remove in Settings › Devices of the company at `dir`: pressed by whoever `scope` is, by default this PC's own person. */
export async function pressRemove(pc: Pc, dir: string, id: string, input: { companies?: string[]; scope?: object } = {}): Promise<{ ok: true; failed?: string[] }> {
  const done = await handlers.get('devices.revoke')!.handler({ id, ...(input.companies ? { companies: input.companies } : {}) } as never, removing(pc, dir, input.scope ?? owner));
  await settle(20);
  return done as { ok: true; failed?: string[] };
}
/** What the question about that device asks first. */
export const askElsewhere = async (pc: Pc, dir: string, id: string, scope: object = owner): Promise<DeviceElsewhere | null> =>
  await handlers.get('devices.elsewhere')!.handler({ id } as never, removing(pc, dir, scope)) as DeviceElsewhere | null;

/** Bea is in this company too, as its list says. */
export function withBea(...devs: Dev[]): void {
  for (const dev of devs) dev.numbers.put({ list: 'users', entry: { ...dev.numbers.user(1)!, n: 77, name: 'Bea', ref: 'per_bea0000000', role: 'member' } });
}

/** The devices and users lists of `from` reach `to`, as at each link-up between two PCs of one company (devices/sync/lists.ts). */
export function share(from: Dev, to: Dev): void {
  to.numbers.take(JSON.parse(JSON.stringify({ users: from.numbers.users(), devices: from.numbers.devices({ withRemoved: true }) })));
}

/** Accept on the PC, as Connect's request card sends it. */
export async function accept(pc: Pc, dir: string): Promise<void> {
  const dev = pc.devs.get(dir)!;
  const row = dev.remote.state().incoming[0]!;
  await handlers.get('remote.decide')!.handler({ id: row.id, accept: true, code: codeFor(dev, row.id) } as never, {
    scope: owner, services: { host: { app: pc.app(dir) } }, extras: { remote: dev.remote },
  } as never);
  await settle(20);
}

/**
 * The person's two PCs: on Desk their company and two more of the same local profile (company-2 runs, company-3 was quit),
 * on Laptop the first company, joined by My ID, or by Company ID as the person `as`, or as a CEO of their own (`ceo`). `shopOf`: whose name company-2 has.
 */
export async function twoPcs(label: string, input: { as?: string; ceo?: string; old?: boolean; shopOf?: string } = {}) {
  const world = new World({ realNumbers: true });
  const one = new Pc(world, `${label}-1`, 'Desk', 'http://10.0.0.1');
  const two = new Pc(world, `${label}-2`, 'Laptop', 'http://10.0.0.2');
  one.old = input.old === true;
  const [a1Dir, b1Dir, c1Dir] = [one.folder(null), one.folder('company-2', SHOP), one.folder('company-3', WINERY)];
  profileLogins(one.app(a1Dir));
  const a1 = await one.run(a1Dir);
  const b1 = await one.run(b1Dir, input.shopOf === undefined ? {} : { owner: input.shopOf });
  await one.run(c1Dir);
  const c = one.key('company-3')!;
  one.quit(c1Dir);
  const a2Dir = two.folder(null);
  profileLogins(two.app(a2Dir));
  const a2 = await two.run(a2Dir, { setUp: false });
  await settle();
  const as = input.as ?? input.ceo;
  await world.ask(a2, as === undefined ? a1.company.ids().myId! : a1.company.ids().companyId!, as);
  await accept(one, a1Dir);
  if (input.ceo !== undefined) {
    const entry = { ...a1.numbers.users().find((user) => user.name === input.ceo)!, role: 'ceo' as const };
    a1.db.run(`UPDATE people SET scopes = json_set(scopes, '$.role', 'ceo') WHERE id = ?`, [entry.ref]); // where her record is, it says so
    a2.numbers.put({ list: 'users', entry });
  }
  assert.equal(a2.remote.state().outgoing?.status, 'accepted');
  await settle(20);
  return { world, one, two, a1, b1, a2, a1Dir, b1Dir, c1Dir, a2Dir, b: b1.company.keys.pub()!, c };
}

/**
 * A member of another person's company with two PCs in it, both let in on that CEO's PC under the member's name. On Desk is a
 * company of the member's own too (company-2). `own`: the Laptop asked with the member's My ID instead, and they pressed Accept on Desk.
 */
export async function memberPcs(label: string, input: { own?: boolean } = {}) {
  const world = new World({ realNumbers: true });
  const [office, desk, laptop] = ['Office', 'Desk', 'Laptop'].map((name, i) => new Pc(world, `${label}-${i}`, name, `http://10.0.1.${i + 1}`)) as [Pc, Pc, Pc];
  const ceoDir = office.folder(null);
  const ceo = await office.run(ceoDir, { owner: 'Bea' });
  const [firstDir, shopDir, lapDir] = [desk.folder(null), desk.folder('company-2', SHOP), laptop.folder(null)];
  for (const [pc, dir] of [[desk, firstDir], [laptop, lapDir]] as const) profileLogins(pc.app(dir));
  const first = await desk.run(firstDir, { setUp: false });
  const shop = await desk.run(shopDir);
  await settle();
  await world.ask(first, ceo.company.ids().companyId!, OWNER);
  await accept(office, ceoDir);
  const lap = await laptop.run(lapDir, { setUp: false });
  await settle();
  if (input.own) await world.ask(lap, first.company.ids().myId!); else await world.ask(lap, ceo.company.ids().companyId!, OWNER);
  await accept(...(input.own ? [desk, firstDir] as const : [office, ceoDir] as const));
  assert.equal(lap.remote.state().outgoing?.status, 'accepted');
  share(ceo, first);
  await settle(20);
  return { world, office, desk, laptop, ceo, first, shop, lap, firstDir, shopDir, lapDir, b: shop.company.keys.pub()! };
}

/** Bea joins the first company of `rig` with a PC of her own; the lists of `knows` name her. */
export async function beaJoins(rig: Awaited<ReturnType<typeof twoPcs>>, ...knows: Dev[]): Promise<Dev> {
  const bea = await rig.world.add('Office', 'http://10.0.0.9:1', { owner: 'Bea', setUp: false });
  await settle();
  await rig.world.ask(bea, rig.a1.company.ids().companyId!, 'Bea');
  await accept(rig.one, rig.a1Dir);
  assert.equal(bea.remote.state().outgoing?.status, 'accepted');
  for (const dev of [bea, ...knows]) share(rig.a1, dev);
  return bea;
}
/** A third PC of the person, in the company at `dir` of their first PC. */
export async function tower(world: World, label: string, one: Pc, dir: string): Promise<Dev> {
  const pc = new Pc(world, `${label}-3`, 'Tower', 'http://10.0.0.3');
  const dev = await pc.run(pc.folder(null), { setUp: false });
  await settle();
  await world.ask(dev, one.devs.get(dir)!.company.ids().myId!);
  await accept(one, dir);
  assert.equal(dev.remote.state().outgoing?.status, 'accepted');
  share(one.devs.get(dir)!, dev);
  await settle(20);
  return dev;
}

export interface Call { to: string; method: string; params: unknown }
/** Every call `dev` makes over its links goes through `change`; `calls` holds them. Undone by the answer. */
export function between(dev: Dev, change: (call: Call) => unknown = ({ params }) => params) {
  const calls: Call[] = [];
  const mesh = dev.mesh as unknown as { call: (to: string, method: string, params: unknown, ...rest: unknown[]) => Promise<unknown> };
  const real = Object.getPrototypeOf(dev.mesh).call as typeof mesh.call;
  mesh.call = async (to, method, params, ...rest) => {
    calls.push({ to, method, params });
    return real.call(dev.mesh, to, method, change({ to, method, params }), ...rest);
  };
  return { calls, undo: () => { delete (dev.mesh as unknown as { call?: unknown }).call; } };
}
export const cut = (): never => { throw new Error('unreachable'); };
/** The link from `dev` to `other` came up (again). */
export async function linkUp(dev: Dev, other: Dev): Promise<void> {
  dev.bus.emit('device.upserted', { ...dev.repo.get(other.identity.deviceId)!, status: 'online' } as never);
  await dev.company.linkUp(other.identity.deviceId);
  await settle();
}

/** The live devices of `kind` in a company's list, by name. */
export const listed = (dev: Dev, kind: 'pc' | 'phone'): string[] => dev.numbers.devices().filter((row) => row.kind === kind).map((row) => row.name).sort();
export const hasMark = (pc: Pc, id: string): boolean => existsSync(path.join(pc.dir(id), REMOVED_FILE));
export const FIRST = folderOf({ id: null });
