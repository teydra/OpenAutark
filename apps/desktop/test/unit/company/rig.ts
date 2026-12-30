// Test rig for the company island and the one pairing flow (identity-sync P5): devices in one process, each with its
// identity, numbers (fake-numbers.ts, or the real numbers island with `new World({ realNumbers: true })`), DeviceMesh – dials reach the other device's mesh.accept over an in-memory socket
// pair, so handshakes, signed rows in hellos and refusals are real –, Company and RemoteService. Pairing POSTs go straight
// to the other device's handler (JSON round trip, `via` may stand a device in the middle), LAN hello probes to the devices
// that answer them, timers are fired by hand (none fire by themselves).
// Owns: the rig only.

import type { Db } from '../../../src/runtime/db/database.ts';
import type { Bus } from '../../../src/runtime/bus.ts';
import type { Host } from '../../../src/runtime/host.ts';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { fingerprintOf } from '../../../src/runtime/devices/keys.ts';
import { DeviceMesh } from '../../../src/runtime/devices/mesh.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import type { Candidate, HelloAnswer } from '../../../src/runtime/devices/discovery.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { createCompany } from '../../../src/runtime/company/compose.ts';
import { Company } from '../../../src/runtime/company/index.ts';
import { OwnRemovals } from '../../../src/runtime/company/own-removals.ts';
import { admitByRow } from '../../../src/runtime/company/trust.ts';
import { PeopleRepo } from '../../../src/runtime/people/repo.ts';
import { proven } from '../../../src/runtime/remote/profile-pc.ts';
import { RemoteService, type RemoteDeps } from '../../../src/runtime/remote/service.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { toErrorData, type WorkforceErrorData } from '../../../src/shared/errors.ts';
import type { RemoteIncoming, RemoteOutgoing } from '../../../src/shared/model/remote.ts';
import { ManualClock, fakeHost, memoryDb, recordingBus, silentLog } from '../devices/fakes.ts';
import { socketPair } from '../devices/socket-pair.ts';
import { Pairing } from '../../../src/runtime/devices/typed.ts';
import type { Net, Spec } from '../link/find-net.ts';
import { FakeNumbers } from './fake-numbers.ts';
import { createNumbers, giveUser, type Numbers } from '../../../src/runtime/numbers/index.ts';

/** Who can call a runtime of this PC, as the transports mark them. `here`: it is the person at this PC, in the window, in main's picker or with the person's own token. */
export const CALLERS: ReadonlyArray<{ who: string; here: boolean; scope: ClientScope }> = [
  { who: 'the window', here: true, scope: { kind: 'owner', desktop: true, person: true } },
  { who: 'the picker', here: true, scope: { kind: 'owner', main: true, person: true } },
  { who: 'the person\'s token', here: true, scope: { kind: 'owner', person: true } },
  { who: 'an agent', here: false, scope: { kind: 'owner', agentId: 'agt_test' } },
  { who: 'an agent in its run', here: false, scope: { kind: 'agent', agentId: 'agt_test', runId: 'run_test' } },
  { who: 'the launch token', here: false, scope: { kind: 'owner' } },
  { who: 'a phone', here: false, scope: { kind: 'device', deviceId: 'dev_test', secure: true } },
];

/** The services a call is let through by in Trust AI mode, where the person's own steps are open to this company's agents too. */
export const TRUST = {
  security: { current: () => ({ mode: 'trust' }) }, settings: { get: () => ({ profile: {}, security: { mode: 'trust' } }) },
  dispatcher: { activity: () => [] },
};

/** An error as it reaches the caller: what the port or the socket carries of it. */
export const sent = (error: unknown): WorkforceErrorData => JSON.parse(JSON.stringify(toErrorData(error))) as WorkforceErrorData;

/** One-shot timers fired by hand. */
export class HandTimers {
  private next = 1;
  readonly pending = new Map<number, { fn: () => void; ms: number }>();
  set(fn: () => void, ms: number): unknown { const id = this.next++; this.pending.set(id, { fn, ms }); return id; }
  clear(handle: unknown): void { this.pending.delete(handle as number); }
}

export interface Dev {
  name: string;
  address: string;
  db: Db;
  bus: Bus;
  clock: ManualClock;
  timers: HandTimers;
  identity: DeviceIdentity;
  mesh: DeviceMesh;
  numbers: Numbers;
  company: Company;
  /** Which devices their own person removed (company/own-removals.ts): its `remove` is that person's own press. */
  ownRemovals: OwnRemovals;
  remote: RemoteService;
  /** In a world with `net`: its way to others without the server. */
  pairing?: Pairing;
  repo: DevicesRepo;
  findable: boolean;
  /** Answers LAN probes (the responder's hello) while set. */
  hello?: HelloAnswer;
  /** Off the network: no LAN answer, no POSTs, no dials reach it. */
  off: boolean;
  shown: RemoteIncoming[];
  /** What else hears a request shown here (devices/join-notices.ts tell); set by a test. */
  tell?: (view: RemoteIncoming) => void;
  notes: Array<{ title: string; body: string }>;
  /** Stands another device in the middle of this device's pairing POSTs (a MITM): returns the reply. */
  via?: (address: string, body: Record<string, unknown>) => Promise<Record<string, unknown>>;
  /** Dials this device made that the other side refused. */
  refused: string[];
  /** People an accept marked as joined. */
  joined: string[];
  /** The company keys this device joined by a code entered here (RemoteDeps.rejoined). */
  rejoins: string[];
}

/** The code each asking device shows, by its device id (World.add, phone.ts ask). */
export const shows = new Map<string, () => string>();
const rowOf = (at: Dev, id: string) => at.remote.state().incoming.find((row) => row.id === id);
/** What the person at `at` reads on the device behind this row. */
export function codeFor(at: Dev, id: string): string {
  const row = rowOf(at, id);
  const code = row && shows.get(row.deviceId)?.();
  if (!code) throw new Error(row ? `The test knows no code of ${row.deviceId} ("${row.name}"): whoever asks tells it with shows.set.` : `No request ${id} is open on ${at.name}.`);
  return code;
}
/** The person at `at` types the code the asking device shows into its row there and accepts; a row that is gone is decide's to refuse. */
export const acceptOn = (at: Dev, id: string, extra: Parameters<RemoteService['decide']>[2] = {}): ReturnType<RemoteService['decide']> => at.remote.decide(id, true, { code: extra.code ?? (rowOf(at, id) ? codeFor(at, id) : '0000'), ...extra });

/** A few event-loop turns: the link core's math is asynchronous WebCrypto. */
export const settle = async (rounds = 12): Promise<void> => { for (let i = 0; i < rounds; i++) await new Promise((resolve) => setTimeout(resolve, 5)); };
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value ?? null)) as T;

/** A device on services of its own (chat/harness.ts): its company island is the runtime's (company/compose.ts), its phones a real PwaService's. */
export interface On { s: RuntimeServices; removePhone(deviceId: string, at?: number): void; mergedAway?(key: string): boolean; remote(dev: Dev): Pick<RemoteDeps, 'addPhone' | 'endPhones' | 'twins' | 'mark' | 'mergedAway'> }

const running = new Set<Dev>();
/** Every company started so far stops, as when its app quits: what one still tells the others (company/index.ts TELL_MS) does not reach into the next test. */
export function stopAll(): void { for (const dev of running) dev.company.stop(); running.clear(); }

/** A device's clock in a world with `net`: that one's time. */
class NetClock extends ManualClock {
  private readonly net: Net;
  constructor(net: Net) { super(net.time.at); this.net = net; }
  override now(): number { return this.net.time.at; }
}

export class World {
  readonly devs = new Map<string, Dev>();
  private readonly realNumbers: boolean;
  private readonly net?: Net;
  /** Every device is in a network of its own: no LAN answer, no POST. */
  private readonly apart: boolean;
  /** They find each other in the home network, but no older pairing POST gets through: only the new way is there. */
  private readonly postless: boolean;

  /** `net`: public relays (link/find-net.ts), whose time all devices then share; it moves with net.time.advance. */
  constructor(options: { realNumbers?: boolean; net?: Net; apart?: boolean; postless?: boolean } = {}) { this.postless = options.postless === true; this.realNumbers = options.realNumbers === true; this.net = options.net; this.apart = options.apart === true; }

  /** A device; `ceo`: its user (1, the owner) is a CEO and its company exists (it makes the company key). */
  async add(name: string, address: string, options: { setUp?: boolean; db?: Db; /** the services this device runs with */ on?: On; companyHost?: Pick<Host, 'encrypt' | 'decrypt'>; /** where its pairing writes the log */ log?: RemoteDeps['log']; /** an Autark from before the ways without the server */ old?: boolean; /** how it stands in `net` */ spec?: Spec } & Pick<RemoteDeps, 'lanOpen' | 'linkingWindow' | 'handed' | 'alreadyHere' | 'trustAi' | 'terms' | 'timezone' | 'joinedCompany' | 'mergedAway' | 'isDevice' | 'mark' | 'adding' | 'byHand' | 'meeting'> & { /** the person's name, when it is not the device's */ owner?: string } = {}): Promise<Dev> {
    const db = options.on?.s.db ?? options.db ?? memoryDb(); // `db`: the same device started again (5.1.7)
    const bus = options.on?.s.bus ?? recordingBus().bus;
    const clock = (options.on?.s.clock as ManualClock | undefined) ?? (this.net ? new NetClock(this.net) : new ManualClock());
    const identity = await DeviceIdentity.load({ db, host: fakeHost(), clock, name });
    const timers = new HandTimers();
    const dev = { name, address, db, bus, clock, timers, identity, findable: true, off: false, shown: [], notes: [], refused: [], joined: [], rejoins: [], repo: new DevicesRepo(db) } as unknown as Dev;
    dev.mesh = new DeviceMesh({ db, identity, clock, log: silentLog, bus, timers, random: () => 0.5, dial: async (target) => this.dial(dev, target) });
    dev.mesh.updateSelf({ addresses: [address] });
    const owner = options.owner ?? `${name}'s owner`;
    const fake = this.realNumbers ? undefined : new FakeNumbers(db, owner);
    dev.numbers = fake ?? createNumbers({ db, clock, ...(options.on ? { bus } : {}), ownerName: () => owner });
    const setUp = options.setUp ?? true;
    const on = options.on;
    if (on) Object.assign(on.s, { numbers: dev.numbers, devices: dev.mesh });
    dev.company = on ? createCompany({ s: on.s, identity, mesh: dev.mesh, setUp: () => setUp, removePhone: on.removePhone, ...(on.mergedAway ? { mergedAway: on.mergedAway } : {}) }) : new Company({
      db, host: options.companyHost ?? fakeHost(), clock, log: silentLog, bus, identity, numbers: () => dev.numbers, setUp: () => setUp,
      mesh: { register: (method, handler, kinds) => dev.mesh.register(method, handler, kinds), call: (id, method, params) => dev.mesh.call(id, method, params), online: (id) => dev.mesh.online(id) },
      removeHere: (key, at) => { const record = dev.repo.list().find((entry) => entry.publicKey === key && !entry.self); if (record) dev.mesh.revoke(record.id, at); },
    });
    if (!on) dev.mesh.setCompany({ rows: () => dev.company.state.rows(), admit: (rows, key, id) => admitByRow({ db, numbers: dev.numbers, log: silentLog }, rows, key, id, 'pc') });
    running.add(dev);
    if (on) await settle(); else await dev.company.start(); // createCompany starts it
    dev.ownRemovals = new OwnRemovals({ db, clock, log: silentLog, bus, numbers: () => dev.numbers, company: dev.company, mesh: dev.mesh, person: (ref) => new PeopleRepo(db).get(ref), proven: (key) => proven({ db, numbers: dev.numbers }, 'pc', key) });
    dev.ownRemovals.start();
    const { net } = this;
    if (net && !options.old) {
      const finder = net.finder(name, options.spec);
      dev.pairing = new Pairing({ finding: { way: (spec) => finder.way(spec), seconds: () => Math.floor(net.time.at / 1000), onChange: () => () => {} }, timers: net.time.timers, now: () => net.time.at });
    }
    dev.remote = new RemoteService({
      db, identity, clock, bus, log: options.log ?? silentLog, company: dev.company, numbers: () => dev.numbers, mesh: dev.mesh, timers: net?.time.timers ?? timers,
      ...(dev.pairing ? { pairing: dev.pairing, seal: fakeHost() } : {}),
      companyName: () => `${name} Co`,
      joinedCompany: options.joinedCompany ?? (() => undefined),
      joinedWith: (personId) => { dev.joined.push(personId); },
      rejoined: (key) => { dev.rejoins.push(key); },
      createPerson: (person) => {
        const id = `per_${Math.random().toString(36).slice(2, 12)}`;
        if (fake) { fake.addUser(id, person.name, person.role === 'ceo' ? 'ceo' : 'member'); return id; }
        db.run(`INSERT INTO people (id, name, status, scopes, created_at, updated_at) VALUES (?, ?, 'invited', ?, ?, ?)`, [id, person.name, JSON.stringify(person.role === 'ceo' ? { role: 'ceo' } : {}), clock.now(), clock.now()]);
        giveUser(db, id, 'human', clock.now()); // people.save does the same (runtime/people/service.ts)
        return id;
      },
      addPhone: ({ id, name: phone, publicKey, personId, user }) => {
        dev.repo.upsert({ id, name: phone, kind: 'phone', role: 'client', fingerprint: fingerprintOf(Buffer.from(publicKey, 'base64url')), publicKey, addresses: [], caps: {}, status: 'online', self: false, pairedAt: clock.now(), ...(personId ? { personId } : {}), ...(user !== undefined ? { user } : {}) });
        return { deviceId: id };
      },
      ...on?.remote(dev),
      ownRemoval: (row) => dev.ownRemovals.by(row),
      findable: () => dev.findable && !dev.off,
      forLoad: () => ({ connected: !dev.off, gone: false, setup: setUp }),
      responder: { answer: (hello) => { dev.hello = hello; } },
      ...(options.lanOpen ? { lanOpen: options.lanOpen } : {}), ...(options.linkingWindow ? { linkingWindow: options.linkingWindow } : {}), ...(options.handed ? { handed: options.handed } : {}),
      ...(options.alreadyHere ? { alreadyHere: options.alreadyHere } : {}), ...(options.trustAi ? { trustAi: options.trustAi } : {}), ...(options.terms ? { terms: options.terms } : {}), ...(options.timezone ? { timezone: options.timezone } : {}),
      ...(options.mergedAway ? { mergedAway: options.mergedAway } : {}), ...(options.isDevice ? { isDevice: options.isDevice } : {}), ...(options.mark ? { mark: options.mark } : {}),
      ...(options.adding ? { adding: options.adding } : {}), ...(options.byHand ? { byHand: options.byHand } : {}), ...(options.meeting ? { meeting: options.meeting } : {}),
      lan: async () => [...this.devs.values()].filter((other) => !this.apart && other !== dev && !other.off && other.hello).map((other) => other.hello!()).filter((found): found is Candidate => Boolean(found)).map((found) => json(found)),
      notify: (view) => { dev.shown.push(view); dev.tell?.(view); },
      linked: (note) => dev.notes.push(note),
      post: async (target, body) => {
        if (dev.via) return dev.via(target, json(body as Record<string, unknown>));
        return this.post(dev, target, body as Record<string, unknown>);
      },
    });
    dev.remote.refresh();
    this.devs.set(address, dev);
    shows.set(identity.deviceId, () => dev.remote.state().outgoing?.code ?? '');
    return dev;
  }

  /** A pairing POST reaching the device at `target` (JSON round trip). */
  async post(from: Dev, target: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const other = [...this.devs.values()].find((entry) => entry.address === target);
    if (!other || other.off || from.off || this.apart || this.postless) throw new Error('unreachable');
    return json(await other.remote.handle(json(body), { address: from.address.replace(/^http:\/\/|:\d+$/g, '') }) as Record<string, unknown>);
  }

  private readonly held = new Map<Dev, Promise<void>>();
  /** From now on this device's dials stop in their handshake, so the other PC's dial links first; the returned function lets them go on. */
  hold(dev: Dev): () => void {
    let go!: () => void;
    this.held.set(dev, new Promise((resolve) => { go = resolve; }));
    return () => { this.held.delete(dev); go(); };
  }

  /** A mesh dial: a socket pair whose other end the target's mesh accepts (a refusal closes it with 4003). */
  private async dial(from: Dev, target: string): Promise<ReturnType<typeof socketPair>[0]> {
    const other = [...this.devs.values()].find((entry) => target.startsWith(entry.address));
    if (!other || other.off || from.off) throw new Error('unreachable');
    const [mine, theirs] = socketPair();
    void other.mesh.accept(theirs).catch(() => { from.refused.push(other.name); });
    const held = this.held.get(from);
    return held ? { ...mine, onMessage: (listener) => mine.onMessage((data, isText) => { void held.then(() => listener(data, isText)); }) } : mine;
  }

  /** "Enter a code" on `dev`: its request once remote2 ran, with the code it shows. */
  async ask(dev: Dev, code: string, name?: string): Promise<RemoteOutgoing> {
    const out = await dev.remote.connect({ code, ...(name ? { name } : {}) });
    await settle();
    return dev.remote.state().outgoing ?? out;
  }
}

/** The ids of the linked, not removed PCs a device keeps. */
export const linkedIds = (dev: Dev): string[] => dev.repo.list({ kinds: ['pc'] }).filter((device) => !device.self && device.status !== 'revoked').map((device) => device.id);
