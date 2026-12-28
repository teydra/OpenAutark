// The fake mesh of the sync tests: in-memory devices (the chat harness each) whose calls pass JSON like the real channel,
// each with the sync (devices/sync/pull.ts) and a small numbers island of its own (FakeNumbers). `link` pairs two devices
// and brings their link up, `settle` waits until nothing is under way. Rows answered to a pull are logged as 'rows'.
// Owns: the rig. Never: a real channel or a real numbers island.

import { EventEmitter } from 'node:events';
import type { FSWatcher } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { harness } from '../chat/harness.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { CHANGED_METHOD, DeviceSync, PULL_METHOD, type Page } from '../../../src/runtime/devices/sync/pull.ts';
import { syncKinds, type KindOptions } from '../../../src/runtime/devices/sync/kinds/index.ts';
import type { Kind, State } from '../../../src/runtime/devices/sync/kinds/kind.ts';
import { servePiece } from '../../../src/runtime/devices/sync/kinds/files.ts';
import { FOLDER_METHOD, pulledFolders, serveFolders } from '../../../src/runtime/devices/sync/kinds/folders.ts';
import { HAD_METHOD, serveHad } from '../../../src/runtime/devices/sync/had-ask.ts';
import { followLists, PLUGINS_METHOD, pulledPlugins, servePlugins } from '../../../src/runtime/devices/sync/kinds/plugin-orders.ts';
import { startLane } from '../../../src/runtime/devices/sync/lane.ts';
import { WakeHandOver, WAKES_METHOD } from '../../../src/runtime/devices/sync/wakes.ts';
import { LISTS_METHOD, receiveLists } from '../../../src/runtime/devices/sync/lists.ts';
import type { DeviceService } from '../../../src/runtime/contracts.ts';
import type { Bus } from '../../../src/runtime/bus.ts';
import type { DeviceEntry, Numbers, Renumbered, UserEntry } from '../../../src/runtime/numbers/types.ts';
import type { Stamp } from '../../../src/shared/stamp.ts';
import type { PcSecurity } from '../../../src/shared/model/security-settings.ts';
import { settleRows } from '../../../src/runtime/company/rows.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';

export const record = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({
  id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, publicKey: `key_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra,
});

/** A numbers island in memory: its own copy of the two lists (they travel by sync) and this device's counter. */
export class FakeNumbers implements Numbers {
  readonly userList = new Map<number, UserEntry>();
  readonly deviceList = new Map<number, DeviceEntry>();
  private readonly counters = new Map<number, number>();
  me: { user: number; device: number };
  private readonly bus: Bus;
  constructor(bus: Bus, me: { user: number; device: number }) { this.bus = bus; this.me = me; }
  self() { return this.me; }
  next(user = this.me.user): Stamp {
    const counter = (this.counters.get(user) ?? 0) + 1;
    this.counters.set(user, counter);
    return `${user}.${this.me.device}.${counter}`;
  }
  counter(user = this.me.user) { return this.counters.get(user) ?? 0; }
  users() { return [...this.userList.values()]; }
  user(n: number) { return this.userList.get(n); }
  userOf(ref: string) { return this.users().find((user) => user.ref === ref); }
  devices(options: { withRemoved?: boolean } = {}) { return [...this.deviceList.values()].filter((device) => options.withRemoved || (device.removedAt === undefined && !this.held(device))); }
  private holds: ReadonlyMap<string, { ref?: string }> = new Map();
  hold(devices: ReadonlyMap<string, { ref?: string }>) { this.holds = devices; }
  held(device: Pick<DeviceEntry, 'key'>) { return this.holds.has(device.key); }
  device(n: number) { return this.deviceList.get(n); }
  /** One that came back under its key speaks for it, not its removed entry. */
  deviceByKey(key: string) { const all = [...this.deviceList.values()].filter((device) => device.key === key); return all.find((device) => device.removedAt === undefined) ?? all[0]; }
  deviceByRef(ref: string) { const all = [...this.deviceList.values()].filter((device) => device.ref === ref || device.key === `key_${ref}`); return all.find((device) => device.removedAt === undefined) ?? all[0]; }
  deviceNow(id: string) { return this.deviceByKey(id) ?? this.deviceByRef(id); }
  /** The highest counter of each user seen elsewhere for this device (atLeast). */
  readonly seen: string[] = [];
  atLeast(stamp: Stamp) { this.seen.push(stamp); const [u, d, c] = stamp.split('.').map(Number); if (d === this.me.device && c > (this.counters.get(u) ?? 0)) this.counters.set(u, c); }
  /** The rig's lists are one company's already: nothing moves (the real merge: runtime/numbers/lists.ts). */
  take(theirs: { users: UserEntry[]; devices: DeviceEntry[] }): Renumbered { for (const user of theirs.users) if (!this.userList.has(user.n)) this.userList.set(user.n, user); for (const device of theirs.devices) if (!this.deviceList.has(device.n)) this.deviceList.set(device.n, device); return { users: [], devices: [], added: { users: 0, devices: 0 }, restamped: 0, ids: [] }; }
  /** P5's join: this device becomes `me` of the lists it takes (the rig's lists are one company's already). */
  join(theirs: { users: UserEntry[]; devices: DeviceEntry[] }, me: { user: number; device: number }, along?: () => void): Renumbered { this.me = me; along?.(); return this.take(theirs); }
  setCommOnly(n: number, on: boolean): void {
    const device = this.deviceList.get(n);
    if (!device || device.commOnly === on) return;
    this.deviceList.set(n, { ...device, commOnly: on });
    this.bus.emit('numbers.changed', { list: 'devices', n });
  }
  setSecurity(n: number, security: PcSecurity, at?: number): void {
    const device = this.deviceList.get(n);
    if (!device || JSON.stringify(device.security) === JSON.stringify(security)) return;
    this.deviceList.set(n, { ...device, security, ...(at !== undefined ? { securityAt: at } : {}) });
    this.bus.emit('numbers.changed', { list: 'devices', n });
  }
  put(input: { list: 'users'; entry: UserEntry } | { list: 'devices'; entry: DeviceEntry }): undefined {
    if (input.list === 'users') this.userList.set(input.entry.n, input.entry); else this.deviceList.set(input.entry.n, input.entry);
    this.bus.emit('numbers.changed', { list: input.list, n: input.entry.n });
  }
  /** Knows an entry without announcing it (what pairing put here, as P5 will). */
  know(input: { list: 'users'; entry: UserEntry } | { list: 'devices'; entry: DeviceEntry }): void {
    if (input.list === 'users') this.userList.set(input.entry.n, input.entry); else this.deviceList.set(input.entry.n, input.entry);
  }
}

export const OWNER: UserEntry = { n: 1, kind: 'human', name: 'Owner', role: 'ceo', ref: 'human', status: 'active' };

export class Net {
  readonly pcs = new Map<string, Pc>();
  up = true;
  readonly calls: Array<{ from: string; to: string; method: string; params: unknown }> = [];
  /** Pairs of devices whose link is down ('a|b', both orders) while the rest of the net is up. */
  readonly apart = new Set<string>();
  /** Takes the link between two devices down (`together` brings it back; the link-ups are the test's to start). */
  part(a: { id: string }, b: { id: string }): void { this.apart.add(`${a.id}|${b.id}`); this.apart.add(`${b.id}|${a.id}`); for (const [x, y] of [[a.id, b.id], [b.id, a.id]]) this.pcs.get(x)?.sync.core.offline(y); }
  together(a: { id: string }, b: { id: string }): void { this.apart.delete(`${a.id}|${b.id}`); this.apart.delete(`${b.id}|${a.id}`); }
  readonly users = new Map<number, UserEntry>([[1, OWNER]]);
  readonly devices = new Map<string, DeviceEntry>();
  /** A member user for a person id (made once). */
  member(person: string, name = person): UserEntry {
    const known = [...this.users.values()].find((user) => user.ref === person);
    if (known) return known;
    const user: UserEntry = { n: this.users.size + 1, kind: 'human', name, role: 'member', ref: person, status: 'active' };
    this.users.set(user.n, user);
    for (const pc of this.pcs.values()) pc.numbers.know({ list: 'users', entry: user });
    return user;
  }
}

export type Pc = ReturnType<typeof makePc>;

/** A folder watch that never fires (the logins kind watches the plans' homes). */
export const quietWatch = () => Object.assign(new EventEmitter(), { close() {} }) as unknown as FSWatcher;
/** The kinds' options when a test gives none: no CLI's default home of this machine is ever read, written or watched. */
const SAFE: KindOptions = { logins: { homeDir: path.join(os.tmpdir(), 'autark-rig-no-home'), env: {}, watch: quietWatch } };

/** A promise and what ends it. */
export function gate() {
  let open = () => {};
  const passed = new Promise<void>((resolve) => { open = resolve; });
  return { passed, open };
}

/** A kind that is no table row; `over` replaces what a test is about. */
export function slow(name: string, over: Partial<Kind>): Kind {
  return {
    name, async: true, keys: () => ['one'], has: () => true, read: async () => ({ v: 1 }) as unknown as State,
    write: async () => true, drop: async () => undefined, emit: () => undefined, ...over,
  };
}

/** One device on `net`; `kind` 'phone' or 'web' pulls only by itself; `dataDir`: a folder for the files beside its companies; `more`: kinds beside the real ones. */
export function makePc(net: Net, id: string, options: { kind?: DeviceEntry['kind']; user?: number; kinds?: KindOptions; pageSize?: number; dataDir?: string; file?: string; more?: Kind[] } = {}) {
  options = { ...options, kinds: { ...SAFE, ...options.kinds } };
  const h = harness(options.file ? { db: new Db(options.file) } : {});
  if (options.dataDir) Object.assign(h.services.host, { app: { dataDir: options.dataDir } });
  const repo = new DevicesRepo(h.db);
  repo.upsert(record(id, { self: true }));
  const device: DeviceEntry = { n: net.devices.size + 1, user: options.user ?? 1, kind: options.kind ?? 'pc', name: id, key: `key_${id}`, commOnly: false, addedAt: h.clock.now() };
  net.devices.set(id, device);
  const numbers = new FakeNumbers(h.bus, { user: device.user, device: device.n });
  for (const user of net.users.values()) numbers.know({ list: 'users', entry: user });
  numbers.know({ list: 'devices', entry: device });
  h.services.numbers = numbers;
  const handlers = new Map<string, (params: unknown, from: string) => Promise<unknown>>();
  h.services.devices = {
    self: () => repo.self()!,
    list: () => repo.list(),
    online: (peer: string) => net.up && net.pcs.has(peer) && !net.apart.has(`${id}|${peer}`),
    call: async (peer: string, method: string, params: unknown) => {
      const target = net.pcs.get(peer);
      if (!net.up || !target || net.apart.has(`${id}|${peer}`)) throw new WorkforceError('unavailable', 'offline');
      const copy = JSON.parse(JSON.stringify(params ?? null)) as unknown;
      net.calls.push({ from: id, to: peer, method, params: copy });
      const handler = target.handlers.get(method);
      if (!handler) throw new WorkforceError('not_found', `Unknown peer method ${method}.`);
      inflight++;
      let answer: unknown;
      try { answer = await handler(copy, id); } finally { inflight--; }
      if (!net.up) throw new WorkforceError('unavailable', 'offline'); // the answer was lost on the way back
      const back = JSON.parse(JSON.stringify(answer ?? null)) as unknown;
      if (method === PULL_METHOD && (back as Page).rows.length) net.calls.push({ from: peer, to: id, method: 'rows', params: back });
      return back;
    },
  } as unknown as DeviceService;
  const started = startSync(h, numbers, handlers, options.kinds, options.pageSize, options.more);
  h.scheduler.start();
  const pc = {
    id, h, repo, handlers, numbers, device, sync: started.sync, detach: started.detach,
    /** The device restarts: its sync stops and starts again on the same database (links come up when asked); a service a test added brings its kind. */
    restart: (kinds: KindOptions | undefined = options.kinds, more: Kind[] | undefined = options.more) => { pc.detach(); const again = startSync(h, numbers, handlers, kinds, options.pageSize, more); pc.sync = again.sync; pc.detach = again.detach; return again.sync; },
  };
  net.pcs.set(id, pc);
  nets.set(pc, net);
  return pc;
}

/** The sync of one device on its harness: the change list, the wakes' hand-over and the peer methods. */
function startSync(h: ReturnType<typeof harness>, numbers: FakeNumbers, handlers: Map<string, (params: unknown, from: string) => Promise<unknown>>, options?: KindOptions, pageSize?: number, more: Kind[] = []) {
  const core = new DeviceSync(h.services, numbers, [...syncKinds(h.services, numbers, options), ...more], { pokeMs: 0, ...(pageSize ? { pageSize } : {}) });
  cores.add(core);
  const wakes = new WakeHandOver(h.services, core);
  handlers.set(PULL_METHOD, async (params, from) => core.serve(params, from));
  handlers.set(CHANGED_METHOD, async (params, from) => core.notices.changed(params, from));
  handlers.set(HAD_METHOD, async (params, from) => { await core.agree(from); return serveHad(h.services, params, from); });
  handlers.set(LISTS_METHOD, async (params, from) => receiveLists(core, params, from));
  handlers.set(WAKES_METHOD, async (params, from) => wakes.receive(params, from));
  handlers.set('sync.file', async (params, from) => servePiece(h.services, params, from));
  if (h.services.paths) handlers.set(FOLDER_METHOD, async (params, from) => serveFolders(core, params, from));
  handlers.set(PLUGINS_METHOD, async (params, from) => servePlugins(core, params, from));
  const offs = [core.attach(), wakes.attach(), core.onPulled((peer) => { wakes.resume(peer); if (h.services.paths) void pulledFolders(core, peer); void pulledPlugins(core, peer); }),
    startLane(core), followLists(h.services, numbers, core)];
  const sync = {
    core,
    wakes,
    /** Brings the link to `peer` up (again) and waits until what it has is here. */
    catchUp: async (peer: string, _since?: number): Promise<boolean> => { core.online(peer); await core.pull(peer); await settle(); return h.services.devices.online(peer); },
    /** `peer`'s link-up reached its wakes. */
    resume: (peer: string) => wakes.resume(peer),
    /** Lines as `from` would answer them, applied here. */
    receive: async (rows: unknown[], from: string) => core.apply(rows, core.peer(from)!, false),
    /** A stored file's row as it travels, and taking one (paths.ts FileRows). */
    item: (fileId: string) => core.itemOf('files', fileId),
    take: (item: unknown, from: string) => core.apply([item], core.peer(from)!, false),
  };
  return { sync, detach: () => { for (const off of offs) off(); core.stop(); cores.delete(core); } };
}

const nets = new WeakMap<object, Net>();

/** `b` joins `a` (as an employee of `person` when given); both know each other's number, and the link comes up. */
export function link(a: Pc, b: Pc, person?: string): void {
  const net = nets.get(a);
  if (person && net) {
    const user = net.member(person);
    b.device.user = user.n;
    b.numbers.me = { user: user.n, device: b.device.n };
  }
  a.repo.upsert(record(b.id, person ? { personId: person } : {}));
  b.repo.upsert(record(a.id, { joinedAs: person ? 'employee' : 'ceo', pairedAt: b.h.clock.now() }));
  for (const pc of [a, b]) for (const other of [a, b]) pc.numbers.know({ list: 'devices', entry: other.device });
  if (net) for (const pc of [a, b]) for (const user of net.users.values()) pc.numbers.know({ list: 'users', entry: user });
  a.sync.core.online(b.id);
  b.sync.core.online(a.id);
}

/**
 * `pc` joins `a`'s company as `person`'s – left out: as the owner's own –, as a PC does today (remote/grant.ts): the
 * company's lists come in through the real numbers door, each PC of the company dated when the company added it – here long
 * before `pc` had anything. `by`: the PC that accepted it, when that is another one of the person's (`mine`: those the
 * company knows already); `at`: the time on that PC's clock, when it is not this one's. The links are the test's to bring up (relink).
 */
export function joinToday(a: Pc, pc: Pc, person?: string, options: { by?: Pc; mine?: Pc[]; at?: number } = {}): void {
  const net = nets.get(a)!;
  const { bus, db, clock, services } = pc.h;
  const user = person ? net.member(person) : OWNER;
  const hers = (options.mine ?? []).map((other) => {
    const own = other.h.db.get<{ at: number; by: number | null }>('SELECT added_at AS at, added_by AS by FROM devices WHERE self = 1')!;
    return { ...other.device, user: user.n, ref: other.id, addedAt: Number(own.at), addedBy: Number(own.by ?? a.device.n) };
  });
  const theirs = [{ ...a.device, ref: a.id, addedAt: 1000 }, { ...a.device, n: 90, name: 'Office', key: 'key_office', ref: 'dev_office', addedAt: 2000 }, ...hers];
  const me = { ...pc.device, user: user.n, ref: pc.id, addedAt: options.at ?? clock.now(), addedBy: (options.by ?? a).device.n };
  const numbers = createNumbers({ bus, db, clock, stampIds: true });
  numbers.join({ users: [...net.users.values()], devices: [...theirs, me] }, { user: user.n, device: me.n });
  settleRows(db, numbers, theirs, services.log);
  const rows = (): string[] => db.all<{ id: string; at: number }>(`SELECT id, paired_at AS at FROM devices WHERE self = 0 AND json_extract(allow, '$.joinedAs') IS ${person ? '' : 'NOT '}'employee' ORDER BY id`).map((row) => `${row.id} ${row.at}`);
  const joined = rows();
  if (joined.join() !== 'dev_a 1000,dev_office 2000') throw new Error(`the company's PCs came in otherwise: ${joined.join()}`);
  net.part(a, pc);
  link(a, pc, person); // the rig's link dates the row now; a join leaves the company's date
  db.run('UPDATE devices SET paired_at = 1000 WHERE id = ?', [a.id]);
  a.h.db.run('UPDATE devices SET added_by = ? WHERE id = ?', [(options.by ?? a).device.n, pc.id]); // the list there names who accepted it
  if (rows().join() !== joined.join()) throw new Error('the rig changed what the join wrote');
  net.together(a, pc);
}

/** Every link of every device goes down and comes up again. */
export function relink(net: Net): void {
  for (const pc of net.pcs.values()) for (const other of net.pcs.keys()) if (other !== pc.id) pc.sync.core.offline(other);
  for (const pc of net.pcs.values()) for (const record of pc.repo.list({ kinds: ['pc'] })) if (!record.self && net.pcs.has(record.id)) pc.sync.core.online(record.id);
}

/** The pulls that brought rows (of `kind`, when given; 'rows': any but the numbers lists), as 'from>to' of the rows. */
export function unitCalls(net: Net, kind?: string): string[] {
  const counts = (k: string) => !kind || (kind === 'rows' ? k !== 'users' && k !== 'devices' : k === kind);
  return net.calls.filter((call) => call.method === 'rows' && (call.params as Page).rows.some((row) => counts(row.k))).map((call) => `${call.from}>${call.to}`);
}

/** The rows of `kind` one answer carried (their states, in the order sent). */
export function unitsIn(call: { params: unknown }, kind: string): Array<Record<string, unknown> | null> {
  return ((call.params as { rows?: Page['rows'] }).rows ?? []).filter((row) => row.k === kind).map((row) => row.s);
}

/** Calls on their way on any net (settle waits until none is). */
let inflight = 0;

/** Every sync of the rig (settle waits while one of them has something under way). */
const cores = new Set<DeviceSync>();

/** Until no call is on its way and nothing is under way for a few timer rounds. */
export const settle = async (): Promise<void> => {
  for (let i = 0, quiet = 0; i < 400 && (quiet < 4 || i < 6); i++) {
    await new Promise((resolve) => setTimeout(resolve, i < 20 ? 0 : 2));
    quiet = inflight === 0 && ![...cores].some((core) => core.busy) ? quiet + 1 : 0;
  }
};
