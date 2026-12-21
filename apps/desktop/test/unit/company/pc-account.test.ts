// The person's companies follow between their own PCs (remote/profile-pc.ts): an Accept of the own My ID with the account
// covers the PC on both sides, and each link-up brings the companies the other PC lacks – each in its own folder of the
// same local profile, admitted by the company that holds it (remote/service.ts linkPc). Two made-up PCs keep their company
// folders in a temp dir; each company that runs is a rig device, and the loopback calls between the companies of one PC
// are answered as rpc/handlers/remote.ts answers them.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { forgetRemoved, removedKeys } from '../../../src/runtime/remote/company-keys.ts';
import {
  approvedPc, covered, dropFollowMark, FOLLOW_FILE, followAccount, followHere, grantForPc, keepPcScope, offered, pcScopeOf,
  servePcAccount, startPcAccount, takeFollow, takeLock, takePc, type FollowDeps,
} from '../../../src/runtime/remote/profile-pc.ts';
import { companyFolder, listCompanies } from '../../../src/runtime/root/companies.ts';
import { createForProfile, localProfile, profileEntries, profileLogins } from '../../../src/runtime/root/profiles.ts';
import { folderOf, REMOVED_FILE, RUNTIME_FILE } from '../../../src/shared/model/companies.ts';
import { recordingBus, silentLog } from '../devices/fakes.ts';
import { World, settle, type Dev } from './rig.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-pc-account-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

type App = { dataDir: string; companies: { first: string; dir: string } };
const pcs: Pc[] = [];
const running = (dir: string): { pc: Pc; dev: Dev } | undefined => {
  for (const pc of pcs) { const dev = pc.devs.get(dir); if (dev) return { pc, dev }; }
  return undefined;
};
const loopback: string[] = [];
const handlers = createHandlerTable();
const owner = { kind: 'owner', person: true, desktop: true };
/** The folder of a company whose linkPc fails, as if it went offline after it said it would admit the PC. */
let linkFails: string | undefined;
/** The loopback RPC between the companies of one PC (root/companies.ts callCompany), answered as rpc/handlers/remote.ts does. */
async function call(dir: string, method: string, params: unknown): Promise<unknown> {
  const at = running(dir);
  if (!at) throw new Error('That company does not run right now.');
  const app = at.pc.app(dir);
  const { ticket, folder, device } = params as { ticket: string; folder: string; device?: unknown };
  loopback.push(method);
  if (method === 'profiles.mayLinkPc') return handlers.get(method)!.handler(params as never, { scope: owner, services: { host: { app } }, extras: { remote: at.dev.remote } } as never);
  if (method === 'profiles.takePc') return takePc(ticket, folder);
  if (method === 'profiles.linkPc' && dir === linkFails) throw new Error('That company does not run right now.');
  if (method === 'profiles.linkPc') return at.dev.remote.linkPc(await approvedPc(app, ticket, folder, call as never));
  if (method === 'profiles.takeFollow') return takeFollow(ticket, folder, device);
  if (method === 'profiles.followPc') {
    const done = await at.dev.remote.followed((self) => followHere(app, ticket, folder, self, call as never));
    dropFollowMark(app);
    return done;
  }
  throw new Error(`unknown method ${method}`);
}
/** Which company a folder holds: read from the company running there (company-keys.ts reads its database). */
const checks = { read: (dir: string) => running(dir)?.dev.company.keys.pub(), call: call as never };

/** One PC: its company folders (`Autark`, `Autark Companies/company-N`); each that runs is a rig device with a runtime file. */
class Pc {
  readonly companies: { first: string; dir: string };
  readonly devs = new Map<string, Dev>();
  readonly opened: unknown[] = [];
  private port = 47812;
  readonly world: World;
  readonly host: string;
  constructor(world: World, label: string, host: string) {
    this.world = world;
    this.host = host;
    const first = path.join(tmp, label, 'Autark');
    this.companies = { first, dir: first + ' Companies' };
    pcs.push(this);
  }
  app(dir: string): App { return { dataDir: dir, companies: this.companies }; }
  dir(id: string | null): string { return companyFolder(this.app(this.companies.first), id)!; }
  /** A company folder as before profiles: profileLogins binds those of one name to one local profile. */
  folder(id: string | null, name = 'Alex Lane'): string {
    const dir = this.dir(id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ profile: { name, company: id ?? 'First' } }));
    return dir;
  }
  /** A company of the account made later here (Connect › "+"). */
  later(): string {
    const app = this.app(this.companies.first);
    const id = createForProfile(app, profileEntries(app, listCompanies(app)), { company: 'Later', profileId: localProfile(app)!.id });
    return this.dir(id);
  }
  async run(dir: string, options: { setUp?: boolean } = {}): Promise<Dev> {
    const dev = await this.world.add('Alex', `${this.host}:${this.port++}`, options); // every company's owner: "Alex's owner"
    this.devs.set(dir, dev);
    writeFileSync(path.join(dir, RUNTIME_FILE), JSON.stringify({ port: 1, token: 'test', pid: process.pid }));
    servePcAccount(dev.mesh, () => this.here(dir), (id) => dev.repo.get(id), checks); // as devices/connect.ts
    return dev;
  }
  here(dir: string) { const dev = this.devs.get(dir)!; return { app: this.app(dir), db: dev.db, numbers: dev.numbers }; }
  /** main's company.remove (main/company-remove.ts): the folder is marked, and its company stops and goes off the network. */
  stop(dir: string): void {
    writeFileSync(path.join(dir, REMOVED_FILE), '{}');
    rmSync(path.join(dir, RUNTIME_FILE), { force: true });
    const dev = this.devs.get(dir);
    if (dev) dev.off = true;
    this.devs.delete(dir);
  }
  /** What devices/connect.ts hands followAccount when `peer` comes online. */
  deps(dir: string): FollowDeps {
    const dev = this.devs.get(dir)!;
    return {
      ...this.here(dir), ...checks, startMs: 0, log: silentLog, ownKey: () => dev.company.keys.pub(), mesh: (...args) => dev.mesh.call(...args),
      open: async (input) => { this.opened.push(input); await this.run(this.dir(input.id), { setUp: false }); },
      remove: ({ id }) => this.remove(this.dir(id)),
    };
  }
  /** companies.remove in the company itself, as main asks one that runs (main/company-remove.ts), which then stops it. */
  async remove(dir: string): Promise<unknown> {
    const dev = this.devs.get(dir);
    const removeCompany = async () => { this.stop(dir); return { ok: true }; };
    return handlers.get('companies.remove')!.handler({ id: dir === this.companies.first ? null : path.basename(dir) } as never, {
      scope: owner, services: { host: { app: this.app(dir), removeCompany } }, extras: dev ? { remote: dev.remote } : {},
    } as never);
  }
  async follow(dir: string, peer: Dev, deps = this.deps(dir)): Promise<number> {
    const n = await followAccount(deps, peer.identity.deviceId, this.devs.get(dir)!.repo.get(peer.identity.deviceId));
    await settle(20);
    return n;
  }
  ids(): Array<string | null> { return listCompanies(this.app(this.companies.first)).map((entry) => entry.id); }
  key(id: string | null): string | undefined { return this.devs.get(this.dir(id))?.company.keys.pub(); }
}

const decide = handlers.get('remote.decide')!;
/** Accept on the PC, as Connect's request card sends it (`folders`: the account's companies chosen, none – "This company only"). */
async function accept(pc: Pc, dir: string, folders?: string[]): Promise<void> {
  const dev = pc.devs.get(dir)!;
  const row = dev.remote.state().incoming[0]!;
  const openCompany = async ({ id }: { id: string }) => { pc.opened.push({ id, woken: true }); await pc.run(pc.dir(id)); return { ok: true }; };
  await decide.handler({ id: row.id, accept: true, ...(folders ? { folders } : {}) } as never, {
    scope: owner, services: { host: { app: pc.app(dir), openCompany } }, extras: { remote: dev.remote },
  } as never);
  await settle(20);
}

/**
 * The person's two PCs: on the first their company and two more of the same local profile (company-2 runs, company-3 was
 * quit), on the second the first company asks to join – by My ID, or by Company ID as the person `as`.
 */
async function twoPcs(label: string, as?: string) {
  const world = new World({ realNumbers: true });
  const one = new Pc(world, `${label}-1`, 'http://10.0.0.1');
  const two = new Pc(world, `${label}-2`, 'http://10.0.0.2');
  const [a1Dir] = [one.folder(null), one.folder('company-2'), one.folder('company-3')];
  profileLogins(one.app(a1Dir));
  const a1 = await one.run(a1Dir);
  const b1 = await one.run(one.dir('company-2'));
  const a2Dir = two.folder(null);
  profileLogins(two.app(a2Dir));
  const a2 = await two.run(a2Dir, { setUp: false });
  await settle();
  await world.ask(a2, as === undefined ? a1.company.ids().myId! : a1.company.ids().companyId!, as);
  return { world, one, two, a1, b1, a2, a1Dir, a2Dir };
}

const pub = (seed: number) => b64url(Buffer.alloc(32, seed));
const newPc = (seed: number) => ({ id: `dev_pcnew00000${seed}`, pub: pub(seed), kind: 'pc' as const, addresses: [], name: 'Notebook' });
const refused = /cannot take/;

test('a PC joining by My ID with "all": each company of the account follows into its own folder of the same profile, once', async () => {
  const { one, two, a1, b1, a2, a1Dir, a2Dir } = await twoPcs('all');
  await accept(one, a1Dir, ['company-2', 'company-3']);
  assert.equal(a2.remote.state().outgoing?.status, 'accepted');
  assert.deepEqual(one.opened, [{ id: 'company-3', woken: true }], 'the chosen company that was quit runs again, so it is offered');
  assert.deepEqual([pcScopeOf(a1.db, a2.company.selfKey), pcScopeOf(a2.db, a1.company.selfKey)], [[], []], 'both PCs keep the account link');

  const counts = await Promise.all([two.follow(a2Dir, a1), two.follow(a2Dir, a1)]); // two rounds at once: one folder per company still
  assert.equal(counts[0] + counts[1], 2);
  assert.deepEqual(two.ids(), [null, 'company-2', 'company-3']);
  assert.deepEqual([two.key('company-2'), two.key('company-3')].sort(), [b1.company.keys.pub(), one.key('company-3')].sort());
  assert.deepEqual(two.opened.map((input) => JSON.stringify(input)).sort(), ['company-2', 'company-3'].map((id) => JSON.stringify({ id, create: true, start: 'join', background: true })));
  for (const id of ['company-2', 'company-3']) {
    const dir = two.dir(id);
    assert.equal(localProfile(two.app(dir))?.id, localProfile(two.app(a2Dir))?.id, 'bound to the same local profile');
    assert.equal(existsSync(path.join(dir, FOLLOW_FILE)), false, 'joined: its mark is gone');
    const dev = two.devs.get(dir)!;
    assert.equal(dev.numbers.self()!.user, 1, 'the same user: the owner');
    const holder = id === 'company-2' ? b1 : one.devs.get(one.dir('company-3'))!;
    assert.ok(holder.mesh.online(dev.identity.deviceId), 'linked with its company on the first PC');
    assert.equal(holder.repo.get(dev.identity.deviceId)?.personId, undefined, 'the person\'s own device, no employee\'s');
    assert.deepEqual(pcScopeOf(dev.db, holder.company.selfKey), [], 'and covered both ways');
  }
  assert.equal(await two.follow(a2Dir, a1), 0, 'the next link-up brings nothing twice');
  assert.equal(two.opened.length, 2);
});

test('"This company only" and a Company ID join get none of the account\'s companies, now or later', async () => {
  for (const as of [undefined, 'Bea']) {
    const { one, two, a1, a2, a1Dir, a2Dir } = await twoPcs(as ? 'company-id' : 'only', as);
    if (as) await assert.rejects(accept(one, a1Dir, ['company-2']), /own My ID/, 'a Company ID join cannot be given the account');
    await accept(one, a1Dir, as ? undefined : []);
    assert.equal(a2.remote.state().outgoing?.status, 'accepted');
    assert.deepEqual([pcScopeOf(a1.db, a2.company.selfKey), pcScopeOf(a2.db, a1.company.selfKey)], [undefined, undefined]);
    one.later();
    two.later();
    assert.deepEqual([await two.follow(a2Dir, a1), await one.follow(a1Dir, a2)], [0, 0]);
    assert.deepEqual([two.opened, two.ids()], [[], [null, 'company-2']], 'nothing made for it');
    assert.deepEqual(await offered(one.here(a1Dir), a1.repo.get(a2.identity.deviceId), [], checks), []);
  }
});

test('an employee\'s PC and a removed PC get none, whatever scope was kept for them', async () => {
  const employee = await twoPcs('employee', 'Bea');
  await accept(employee.one, employee.a1Dir);
  const record = () => employee.a1.repo.get(employee.a2.identity.deviceId);
  keepPcScope(employee.a1.db, employee.a2.company.selfKey, [], 0); // as if: the person check holds on its own
  assert.equal(covered(employee.one.here(employee.a1Dir), record()), undefined);
  assert.deepEqual(await offered(employee.one.here(employee.a1Dir), record(), [], checks), []);
  await assert.rejects(grantForPc(employee.one.here(employee.a1Dir), record(), { company: employee.b1.company.keys.pub(), device: newPc(1) }, checks), refused);

  const { one, b1, a1, a2, a1Dir } = await twoPcs('removed');
  await accept(one, a1Dir, ['company-2', 'company-3']);
  const here = one.here(a1Dir);
  assert.equal((await offered(here, a1.repo.get(a2.identity.deviceId), [], checks)).length, 2);
  a1.repo.patch(a2.identity.deviceId, { revokedAt: a1.clock.now(), status: 'revoked' });
  assert.deepEqual(await offered(here, a1.repo.get(a2.identity.deviceId), [], checks), []);
  await assert.rejects(grantForPc(here, a1.repo.get(a2.identity.deviceId), { company: b1.company.keys.pub(), device: newPc(2) }, checks), refused);
});

test('a company made later on either PC follows at the next link-up; what the Accept left out stays out', async () => {
  const { one, two, a1, a2, a1Dir, a2Dir } = await twoPcs('later');
  await accept(one, a1Dir, ['company-2']); // company-3 left out
  assert.deepEqual(pcScopeOf(a1.db, a2.company.selfKey), ['company-3']);
  assert.equal(await two.follow(a2Dir, a1), 1);
  const later1 = one.later();
  await one.run(later1);
  assert.equal(await two.follow(a2Dir, a1), 1, 'the first PC\'s new company comes to the second');
  assert.deepEqual(two.ids(), [null, 'company-2', 'company-3']);
  assert.equal(two.key('company-3'), one.devs.get(later1)!.company.keys.pub());

  const later2 = two.later();
  const made = await two.run(later2);
  assert.equal(await one.follow(a1Dir, a2), 1, 'the second PC\'s new company comes to the first');
  const here = one.devs.get(one.dir('company-5'))!;
  assert.equal(here.company.keys.pub(), made.company.keys.pub());
  assert.ok(made.mesh.online(here.identity.deviceId));
  assert.equal(one.ids().includes('company-3'), true, 'the left-out company stays on the first PC');
  assert.equal(await one.follow(a1Dir, a2), 0);
  assert.equal(await two.follow(a2Dir, a1), 0, 'and is never offered');
});

test('a company that would refuse the PC is not offered; a follow that fails later takes its new folder off again', async () => {
  const { one, two, b1, a1, a2, a1Dir, a2Dir } = await twoPcs('refused');
  await accept(one, a1Dir, ['company-2', 'company-3']);
  b1.findable = false; // company-2 on the first PC admits nobody now: the second PC makes nothing for it
  assert.equal(await two.follow(a2Dir, a1), 1);
  assert.deepEqual(two.ids(), [null, 'company-2']);
  assert.equal(two.key('company-2'), one.key('company-3'));
  assert.ok(loopback.includes('profiles.mayLinkPc'), 'asked before it was offered');

  b1.findable = true;
  linkFails = one.dir('company-2'); // it said yes, then its grant failed: the new folder that never joined goes again
  try {
    assert.equal(await two.follow(a2Dir, a1), 0);
  } finally { linkFails = undefined; }
  assert.deepEqual(two.ids(), [null, 'company-2'], 'no empty company in the menu');
  assert.ok(existsSync(path.join(two.dir('company-3'), REMOVED_FILE)));
  assert.equal(two.devs.has(two.dir('company-3')), false, 'nor running in the background');
  assert.deepEqual(removedKeys(two.app(a2Dir)), [], 'and its company is not kept out: the person removed nothing');
  assert.equal(await two.follow(a2Dir, a1), 1);
  assert.equal(two.key('company-4'), b1.company.keys.pub());
});

test('a follow that broke off without main\'s remove uses its folder again; a company here already is never brought twice', async () => {
  const { one, two, b1, a1, a2, a1Dir, a2Dir } = await twoPcs('again');
  await accept(one, a1Dir, ['company-2', 'company-3']);
  const { remove: _remove, ...cannot } = two.deps(a2Dir); // a host that cannot remove a company
  linkFails = one.dir('company-2');
  try {
    assert.equal(await two.follow(a2Dir, a1, cannot), 1);
  } finally { linkFails = undefined; }
  assert.deepEqual(two.ids(), [null, 'company-2', 'company-3']);
  const broken = two.ids().find((id) => id && two.key(id) === undefined)!;
  assert.ok(existsSync(path.join(two.dir(broken), FOLLOW_FILE)), 'the folder keeps what it was made for');
  assert.equal(await two.follow(a2Dir, a1), 1);
  assert.deepEqual(two.ids(), [null, 'company-2', 'company-3'], 'no third folder');
  assert.equal(two.key(broken), b1.company.keys.pub());
  assert.equal(two.opened.length, 2, 'it was started once');

  const lies = { ...two.deps(a2Dir), mesh: async () => ({ companies: [a1.company.keys.pub(), b1.company.keys.pub(), two.key('company-3')] }) };
  assert.equal(await followAccount(lies, a1.identity.deviceId, a2.repo.get(a1.identity.deviceId)), 0, 'a key held here is skipped, whatever the other PC says');
  assert.deepEqual([two.ids(), two.opened.length], [[null, 'company-2', 'company-3'], 2]);
});

test('a company admits the other PC\'s new folder only as its own person\'s, with that person\'s name; a lost answer gives the same place', async () => {
  const { b1 } = await twoPcs('admit');
  const link = (seed: number, person = 'Alex\'s owner') => b1.remote.linkPc({ pc: newPc(seed), person, except: [] });
  await assert.rejects(link(3, 'Isa'), /cannot link/);
  await assert.rejects(link(3, ''), /cannot link/);
  await assert.rejects(b1.remote.linkPc({ pc: { ...newPc(3), kind: 'phone' }, person: 'Alex\'s owner', except: [] }), /cannot link/);
  const first = await link(3, ' alex\'s  OWNER') as { grant: { me: unknown; account: unknown }; holder: { pub: string } };
  assert.equal(first.grant.account, true);
  assert.equal(first.holder.pub, b1.company.selfKey);
  const again = await link(3) as typeof first;
  assert.deepEqual(again.grant.me, first.grant.me, 'the same place again, no second row');
  assert.equal(b1.repo.list().filter((record) => record.publicKey === pub(3)).length, 1);
  assert.equal(b1.numbers.deviceByKey(pub(3))?.user, 1, 'the person\'s own PC');
  assert.deepEqual(pcScopeOf(b1.db, pub(3)), [], 'covered: a company made later there follows here too');
});

test('a forged, reused or stale ticket is refused, and the methods answer local runtimes only', async () => {
  const { one, two, a1, b1, a2, a1Dir, a2Dir } = await twoPcs('tickets');
  await accept(one, a1Dir, ['company-2', 'company-3']);
  const record = a1.repo.get(a2.identity.deviceId);
  const here = one.here(a1Dir);
  assert.throws(() => takePc('0'.repeat(64), 'company-2'), refused);
  let seen = '';
  await assert.rejects(grantForPc(here, record, { company: b1.company.keys.pub(), device: newPc(4) }, { ...checks, call: (async (dir: string, method: string, params: { ticket: string; folder: string }) => {
    assert.equal(method, 'profiles.linkPc');
    assert.equal(dir, one.dir('company-2'));
    seen = params.ticket;
    assert.throws(() => takePc(params.ticket, params.folder), refused, 'only the company it was handed to redeems it');
    assert.equal(takePc(params.ticket, 'company-2').pc.pub, pub(4));
    assert.throws(() => takePc(params.ticket, 'company-2'), refused, 'once');
    throw new Error('offline');
  }) as never }), /offline/);
  assert.throws(() => takePc(seen, 'company-2'), refused, 'stale');
  await assert.rejects(grantForPc(here, record, { company: b1.company.keys.pub(), device: { ...newPc(5), pub: a2.company.selfKey } }, checks), refused, 'not for the PC\'s own key');
  await assert.rejects(grantForPc(here, record, { company: b1.company.keys.pub(), device: { ...newPc(5), kind: 'phone' } }, checks), refused);
  await assert.rejects(approvedPc(one.app(one.dir('company-2')), seen, 'company-9', (async () => assert.fail('no call')) as never), refused, 'an issuer that is no sibling');

  await assert.rejects(takeFollow('0'.repeat(64), 'company-2', newPc(6)), refused);
  const [folder] = [two.later(), two.later()]; // company-2 made for a company of the first PC, company-3 its sibling
  writeFileSync(path.join(folder, FOLLOW_FILE), JSON.stringify({ key: b1.company.keys.pub(), from: folderOf({ id: null }) }));
  const self = newPc(7);
  const other = { grant: { company: { key: { pub: pub(8) } } }, holder: newPc(8) };
  await assert.rejects(followHere(two.app(folder), 't', 'company-3', self, (async () => assert.fail('no call')) as never), refused, 'only from the sibling its mark names');
  await assert.rejects(followHere(two.app(folder), 't', folderOf({ id: null }), self, (async () => other) as never), refused, 'only a grant of the company it was made for');

  const table = createHandlerTable();
  for (const method of ['profiles.takePc', 'profiles.linkPc', 'profiles.takeFollow', 'profiles.followPc', 'profiles.mayLinkPc']) {
    const params = method === 'profiles.mayLinkPc' ? { folder: 'company-2', person: 'Alex\'s owner' } : { ticket: 't', folder: 'company-2', ...(method === 'profiles.takeFollow' ? { device: newPc(9) } : {}) };
    await assert.rejects(async () => table.get(method)!.handler(params as never, {
      scope: { kind: 'agent', agentId: 'agt_x' }, services: { host: { app: two.app(a2Dir) } }, extras: { remote: a2.remote },
    } as never), /Local runtimes only/, method);
  }
  const ask = (folder: string) => table.get('profiles.mayLinkPc')!.handler({ folder, person: 'Alex\'s owner' } as never, {
    scope: owner, services: { host: { app: one.app(one.dir('company-2')) } }, extras: { remote: b1.remote },
  } as never);
  assert.deepEqual(await ask(folderOf({ id: null })), { ok: true });
  await assert.rejects(async () => ask('company-9'), /cannot link/, 'only a sibling asks');
});

test('a company the person removed on a PC stays off it at each link-up, until they join it there themselves', async () => {
  const { one, two, b1, a1, a2, a1Dir, a2Dir } = await twoPcs('removed-here');
  await accept(one, a1Dir, ['company-2', 'company-3']);
  assert.equal(await two.follow(a2Dir, a1), 2);
  const gone = two.ids().find((id) => id && two.key(id) === b1.company.keys.pub())!;
  await two.remove(two.dir(gone)); // its Remove › "Only on this device"
  assert.deepEqual(removedKeys(two.app(a2Dir)), [b1.company.keys.pub()]);
  assert.equal(await two.follow(a2Dir, a1), 0, 'it does not come back');
  assert.equal(await two.follow(a2Dir, a1), 0);
  assert.deepEqual([two.ids().length, two.opened.length], [2, 2]);
  // a join by a code entered there takes it off the list (devices/connect.ts rejoined); a follow is no such join
  assert.deepEqual(a2.rejoins, [a1.company.keys.pub()]);
  assert.deepEqual([...two.devs.values()].filter((dev) => dev !== a2).map((dev) => dev.rejoins), [[]]);
  forgetRemoved(two.app(a2Dir), b1.company.keys.pub()!);
  assert.equal(await two.follow(a2Dir, a1), 1, 'joined there again: it follows again');
});

test('a PC keeps the account link only from a grant that checked out, and only when it joined by its own My ID', async () => {
  const { world, one, b1, a1, a2, a1Dir } = await twoPcs('forged', 'Bea');
  const holder = a1.remote as unknown as { link(accepted: unknown): Promise<object> };
  const link = holder.link.bind(holder);
  holder.link = async (accepted) => ({ ...(await link(accepted)), account: true }); // a company that says `account` to a Company ID join
  await accept(one, a1Dir);
  assert.equal(a2.remote.state().outgoing?.status, 'accepted');
  assert.equal(pcScopeOf(a2.db, a1.company.selfKey), undefined, 'a Company ID join is never covered');

  const other = await b1.remote.linkPc({ pc: newPc(12), person: 'Alex\'s owner', except: [] }); // a real grant with `account`, for another PC's key
  const fresh = await world.add('Alex', 'http://10.0.0.3:47900', { setUp: false });
  await assert.rejects(fresh.remote.followed(async () => other));
  assert.equal(pcScopeOf(fresh.db, b1.company.selfKey), undefined, 'a grant that did not check out covers nothing');
});

test('while a company folder here cannot be read, nothing follows – it may hold one of them already', async () => {
  const { one, two, b1, a1, a2Dir, a1Dir } = await twoPcs('busy');
  await accept(one, a1Dir, ['company-2', 'company-3']);
  assert.equal(await two.follow(a2Dir, a1), 2);
  const busy = two.dir(two.ids().find((id) => id && two.key(id) === b1.company.keys.pub())!);
  const deps = two.deps(a2Dir);
  const asked: string[] = [];
  const unreadable: FollowDeps = { ...deps, read: (dir) => (dir === busy ? null : checks.read(dir)), mesh: (...args) => { asked.push(args[1]); return deps.mesh(...args); } };
  assert.equal(await two.follow(a2Dir, a1, unreadable), 0);
  assert.deepEqual(asked, [], 'the other PC is not even asked');
  assert.equal(two.ids().length, 3, 'no second copy');
});

test('a Decline starts none of the companies it named', async () => {
  const { one, a1, a2, a1Dir } = await twoPcs('decline');
  const row = a1.remote.state().incoming[0]!;
  const openCompany = async ({ id }: { id: string }) => { one.opened.push({ id }); return { ok: true }; };
  await decide.handler({ id: row.id, accept: false, folders: ['company-3'] } as never, {
    scope: owner, services: { host: { app: one.app(a1Dir), openCompany } }, extras: { remote: a1.remote },
  } as never);
  await settle(20);
  assert.deepEqual(one.opened, []);
  assert.notEqual(a2.remote.state().outgoing?.status, 'accepted');
});

test('a follow lock a crash left is taken over once; a fresh one stays', () => {
  const file = path.join(tmp, 'follow-test.lock');
  writeFileSync(file, '1');
  assert.equal(takeLock(file), false, 'another company here follows now');
  const old = new Date(Date.now() - 11 * 60_000);
  utimesSync(file, old, old);
  assert.equal(takeLock(file), true);
  assert.equal(takeLock(file), false, 'now this one holds it');
  assert.deepEqual(readdirSync(tmp).filter((name) => name.startsWith('follow-test.lock.')), [], 'nothing left aside');
});

test('each time a PC of mine comes online its round runs once; a phone, this PC and a round still running start none', async () => {
  const { bus } = recordingBus();
  const asked: string[] = [];
  let release = () => {};
  const off = startPcAccount({ bus, log: silentLog, follow: async (peer) => { asked.push(peer); await new Promise<void>((resolve) => { release = resolve; }); } });
  const upsert = (id: string, status: string, extra: object = {}) => bus.emit('device.upserted', { id, kind: 'pc', status, self: false, ...extra } as never);
  upsert('dev_pc0000000001', 'online');
  upsert('dev_pc0000000001', 'online');
  upsert('dev_phone0000001', 'online', { kind: 'phone' });
  upsert('dev_self00000001', 'online', { self: true });
  assert.deepEqual(asked, ['dev_pc0000000001']);
  upsert('dev_pc0000000001', 'offline');
  upsert('dev_pc0000000001', 'online');
  assert.deepEqual(asked, ['dev_pc0000000001'], 'its round still runs');
  release();
  await settle(1);
  upsert('dev_pc0000000001', 'offline');
  upsert('dev_pc0000000001', 'online');
  assert.deepEqual(asked, ['dev_pc0000000001', 'dev_pc0000000001']);
  off();
  release();
  await settle(1);
  upsert('dev_pc0000000001', 'offline');
  upsert('dev_pc0000000001', 'online');
  assert.equal(asked.length, 2, 'stopped');
});
