// The synced folders of this device (CEO 19.12.2026): which of them run here, what is said of them, and the three things one
// can do – set one up, decide a conflict, end one. The records travel with the sync (sync/kinds/folders.ts); for every
// member this device runs (its own folder, or a phone's it reaches) an engine keeps the files in step (engine.ts).
// - A folder is set up while all its devices can be reached: each checks and makes its own place, then the records are
//   written at once. Later a root is never made again: one that is missing rests, it is not an empty folder.
// - A place is refused where a delete must not reach either (files/delete-zones.ts: company data, logins, the app, browser
//   profiles, a whole disk), over another synced folder, and for an agent where it may not write. A phone checks its own place
//   (its app's FolderFiles.java), and the person allows synced folders there, once.
// - A phone's copy is run by the PC the phone hangs off now; when it comes to another one, that one takes over (takePhones).
// - Setting up again, or at another path, makes a new member: nothing known of the old one counts. Ending leaves all files.
// Owns: this service, one per runtime. Never: compares versions (core.ts), reads or writes a synced file.

import { randomBytes } from 'node:crypto';
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { WorkforceError } from '../../../shared/errors.ts';
import type { FolderView } from '../../../shared/model/folders.ts';
import type { RuntimeServices } from '../../contracts.ts';
import '../../contracts/phones.ts';
import { realExisting, refusalOf, samePath, within } from '../../files/delete-zones.ts';
import { KvRepo } from '../../store/kv.ts';
import { zonesFor } from '../../tools/builtin/files-delete.ts';
import { SHA256, errorText } from '../basics.ts';
import { commOnlyDevice } from '../comm-only.ts';
import { localAbsolute } from '../landing.ts';
import { DevicesRepo } from '../repo.ts';
import { selfId } from '../sync/home.ts';
import type { Changed } from '../sync/kinds/kind.ts';
import { Counts, SHOWN } from './counts.ts';
import { diskSource } from './disk.ts';
import { Engine } from './engine.ts';
import { PhoneAway, phoneSource, phoneStep, type PhoneStep } from './phone-source.ts';
import { Pieces } from './pieces.ts';
import { SAID } from './said.ts';
import { FILES, FolderStore, MEMBERS, type Member } from './store.ts';

/** The folder is watched; this look finds what a watch missed. */
const LOOK_MS = 5 * 60_000;
/** A phone's cannot be watched. Its link carries a ping every 30 s anyway, and a look at an unchanged folder is one short answer. */
const PHONE_LOOK_MS = 60_000;
/** How a phone's paths compare: slashes, no difference between upper and lower case. */
const PHONE_PATHS = 'darwin';
const ASK_MS = 60_000;
/** A decision may have to bring a big file first. */
const DECIDE_MS = 10 * 60_000;
const METHOD = 'sync.folder';
/** The PCs that were asked for their records once (sync/kinds/folders.ts pulledFolders). */
const ASKED = 'folders.again';

export interface FolderOptions { everyMs?: number; settleMs?: number }
/** Where a device's copy lies; `through`: the PC that reaches it (a phone's). */
export interface Place { device: string; path: string; through?: string }

const runnerOf = (member: Pick<Member, 'device' | 'through'>): string => member.through ?? member.device;
const newId = (): string => randomBytes(8).toString('hex');
const bad = (message: string) => new WorkforceError('bad_request', message);

const services = new WeakMap<RuntimeServices, FolderSync>();
export function foldersOf(s: RuntimeServices, options?: FolderOptions): FolderSync {
  let one = services.get(s);
  if (!one) services.set(s, (one = new FolderSync(s, options)));
  return one;
}

export class FolderSync {
  readonly store: FolderStore;
  private readonly s: RuntimeServices;
  private readonly kv: KvRepo;
  private readonly options: FolderOptions;
  private readonly pieces: Pieces;
  private readonly counts: Counts;
  /** "<folder>/<member>" → what keeps it in step. */
  private readonly engines = new Map<string, Engine>();
  private readonly asking = new Set<string>();
  /** Phones that came to this PC since the last match. */
  private readonly came = new Set<string>();
  private turn: Promise<void> = Promise.resolve();
  private on = false;

  constructor(s: RuntimeServices, options: FolderOptions = {}) {
    this.s = s;
    this.options = options;
    this.kv = new KvRepo(s.db);
    this.store = new FolderStore(s.db, () => s.clock.now());
    this.counts = new Counts(this.store);
    this.pieces = new Pieces({ s, store: this.store, engine: (folder, member) => this.engines.get(`${folder}/${member}`), at: (...ask) => this.at(...ask) });
  }

  /** The sync runs: changes here go out, the folders of this device work. Returns the off switch. */
  listen(changed: Changed): () => void {
    this.store.changed = (kind, key, gone, quiet) => {
      changed(kind, key, gone, quiet);
      const [folder, member] = key.split('/'); // written here: the other copies this PC runs take it now, as other devices do when it arrives there
      for (const [id, engine] of this.here(folder)) {
        if (id === member) continue;
        if (kind === FILES) engine.poke(); else if (!this.rests(folder, member)) engine.resume((one) => one === member);
      }
    };
    this.on = true;
    const off = this.s.bus.on('numbers.changed', ({ list }) => { if (list === 'devices') void this.reconcile(); });
    const offPhones = this.s.bus.on('phoneUse.attached', ({ deviceId, on }) => { // it came or went: no waiting for the next look
      if (on) { this.came.add(deviceId); void this.reconcile(); }
      for (const [key, engine] of this.engines) if (this.store.member(...key.split('/') as [string, string])?.device === deviceId) engine.look();
    });
    const offWays = this.pieces.allowance.listen(() => this.resume());
    void this.reconcile();
    return () => { off(); offPhones(); offWays(); this.on = false; void this.reconcile(); };
  }

  /** Whether this device runs that member. */
  runs(folder: string, member: string): boolean {
    const record = this.store.member(folder, member);
    return record !== undefined && runnerOf(record) === selfId(this.s.db);
  }

  /** Other members' rows of a folder arrived. */
  poke(folder: string): void { for (const [, engine] of this.here(folder)) engine.poke(); }

  /**
   * A transfer that broke off or waited goes on: `peer` was reached just now, or without one a phone can be reached directly.
   * It comes after every exchange with every PC, so only who missed a member of that PC hears it, and not while its copy rests.
   */
  resume(peer?: string): void {
    for (const [key, engine] of this.engines) {
      const [folder] = key.split('/');
      engine.resume(peer === undefined ? undefined : (one) => {
        const member = this.store.member(folder, one);
        return member !== undefined && runnerOf(member) === peer && !this.rests(folder, one);
      });
    }
  }

  /** Whether a member's own device says that its copy rests, so nothing comes from it. */
  private rests(folder: string, member: string): boolean { return this.store.state(folder, member)?.hold !== undefined; }

  /** Starts and stops what the records ask for; one at a time, done when what had to stop has stopped. */
  reconcile(): Promise<void> {
    return (this.turn = this.turn.then(() => this.match()).catch((error) => { this.s.log.warn('synced folders not matched', { error: errorText(error) }); }));
  }

  /** Asks `peer` one thing once in this device's life; what failed is asked again the next time. */
  async once(peer: string, ask: () => Promise<unknown>): Promise<void> {
    if (this.kv.has(ASKED, peer) || this.asking.has(peer)) return;
    this.asking.add(peer);
    try { await ask(); this.kv.set(ASKED, peer, true, this.s.clock.now()); } catch { /* offline, or its app does not know synced folders yet */ } finally { this.asking.delete(peer); }
  }

  /** Sets a folder up, or with `folder` adds devices to it or gives one another path. Returns its id. */
  async set(input: { folder?: string; name?: string; places: Place[]; agentId?: string }): Promise<string> {
    const { places, agentId } = input;
    const known = [...(input.folder ? this.store.members(input.folder) : [])];
    if (input.folder && !known.length) throw new WorkforceError('not_found', 'There is no such synced folder.');
    const name = known[0]?.[1].name ?? input.name?.trim();
    if (!name || name.length > 200) throw bad('A synced folder needs a name.');
    const devices = places.map((place) => place.device);
    if (!devices.length || new Set(devices).size < devices.length) throw bad('Name each device once, with its path.');
    if (new Set([...devices, ...known.map(([, member]) => member.device)]).size < 2) throw bad('A synced folder needs at least two devices.');
    const folder = input.folder ?? newId();
    const ask = (make: boolean) => Promise.all(places.map((place) => this.at(runnerOf(place), { op: 'root', folder, device: place.device, path: place.path, agentId, make }, ASK_MS))) as Promise<Array<{ path: string }>>;
    await ask(false); // every place is looked at before the first one is made
    const roots = await ask(true);
    this.s.db.tx(() => {
      for (const [id, member] of known) if (devices.includes(member.device)) this.leave(folder, id); // before the new one: its device never sees two
      places.forEach(({ device, through }, index) => {
        const id = newId();
        this.store.setMember(folder, id, { name, device, path: roots[index].path, ...(through ? { through } : {}) });
        this.store.changed(MEMBERS, `${folder}/${id}`);
      });
    });
    await this.reconcile();
    return folder;
  }

  /** Ends a folder, or only a device's part in it. With fewer than two devices left it ends whole. The files stay everywhere. */
  async end(folder: string, device?: string): Promise<void> {
    const members = [...this.store.members(folder)];
    const named = members.filter(([, member]) => !device || member.device === device);
    if (!named.length) throw new WorkforceError('not_found', members.length ? 'That device has no part in this folder.' : 'There is no such synced folder.');
    const leaving = members.length - named.length < 2 ? members : named;
    this.s.db.tx(() => { for (const [id] of leaving) this.leave(folder, id); });
    this.counts.forget(folder);
    await this.reconcile();
  }

  /**
   * Decides a conflict as it was shown: `keep` a version (its member) or 'both'. Done on the device that has the kept version
   * when it can be reached, else on one that is part of the folder and can bring it.
   */
  async settle(input: { folder: string; path: string; shown: string; keep: string; agentId?: string }): Promise<void> {
    const members = this.store.members(input.folder);
    if (!members.size) throw new WorkforceError('not_found', 'There is no such synced folder.');
    const kept = members.get(input.keep);
    if (!kept && input.keep !== 'both') throw bad("keep is a version's id, or 'both'.");
    const me = selfId(this.s.db);
    const runners = [...new Set([...(kept ? [runnerOf(kept)] : []), me, ...[...members.values()].map(runnerOf)])]
      .filter((id) => [...members.values()].some((member) => runnerOf(member) === id) && (id === me || this.s.devices.online(id)));
    if (!runners.length) throw new WorkforceError('unavailable', 'No device of this folder can be reached now.');
    try { await this.at(runners[0], { op: 'settle', ...input }, DECIDE_MS); } finally { this.counts.forget(input.folder); } // refused too: what changed since is counted anew
  }

  /** Every synced folder with its devices and what waits for a decision. */
  async list(): Promise<FolderView[]> {
    const views: FolderView[] = [];
    for (const id of this.store.folders().keys()) {
      const view = await this.one(id);
      if (view) views.push(view);
    }
    return views;
  }

  /** One folder as list() shows it, while it has members. */
  async one(id: string): Promise<FolderView | undefined> {
    const members = this.store.members(id);
    return members.size ? this.view(id, members) : undefined;
  }

  /** What another device (or this one) asks of a folder here: a place, a piece of a file, a decision. */
  async serve(ask: Record<string, unknown>, from: string): Promise<unknown> {
    const { op, folder, member, path: given } = ask;
    if (typeof folder !== 'string') throw bad('Unknown folder request.');
    const agentId = ask.agentId === undefined ? undefined : String(ask.agentId);
    if (op === 'root' && typeof given === 'string') {
      const place = { device: typeof ask.device === 'string' ? ask.device : selfId(this.s.db), path: given };
      return { path: await (place.device === selfId(this.s.db) ? this.root(given, folder, ask.make === true, agentId) : this.phoneRoot(place, folder, ask.make === true, agentId)) };
    }
    if (![...this.store.members(folder).values()].some((one) => runnerOf(one) === from)) throw new WorkforceError('forbidden', 'That device has no part in this folder.');
    if (op === 'piece' && typeof member === 'string' && typeof ask.sha === 'string' && SHA256.test(ask.sha) && Number.isSafeInteger(ask.offset) && (ask.offset as number) >= 0 && Number.isSafeInteger(ask.size)) {
      const piece = await this.pieces.hand({ folder, member, sha: ask.sha, offset: ask.offset as number, size: ask.size as number }, from);
      if (!piece) throw new WorkforceError('not_found', 'That version is not here.');
      return piece === 'later' ? { later: true } : piece;
    }
    if (op === 'settle' && typeof given === 'string' && typeof ask.shown === 'string' && typeof ask.keep === 'string') {
      const here = this.here(folder);
      const [id, engine] = here.find(([one]) => one === ask.keep) ?? here[0] ?? [];
      const place = id && this.store.member(folder, id);
      if (place) this.letAgent(agentId, place.device === selfId(this.s.db) ? place.path : undefined);
      const why = engine ? await engine.settle(given, ask.shown, ask.keep) : SAID.idle;
      if (why) throw new WorkforceError(why === SAID.anew ? 'conflict' : 'unavailable', why);
      return { ok: true };
    }
    throw bad('Unknown folder request.');
  }

  private here(folder: string): Array<[string, Engine]> {
    return [...this.engines].filter(([key]) => key.startsWith(`${folder}/`)).map(([key, engine]) => [key.slice(folder.length + 1), engine]);
  }

  /** Asks the device that runs a place or a member; this one answers itself. */
  private async at(runner: string, ask: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
    if (runner === selfId(this.s.db)) return this.serve(ask, runner);
    if (!this.s.devices.online(runner)) throw new WorkforceError('unavailable', `${this.nameOf(runner)} cannot be reached now.`);
    try {
      return await this.s.devices.call(runner, METHOD, ask, undefined, timeoutMs);
    } catch (error) {
      if (/unknown (peer )?method/i.test(errorText(error))) throw new WorkforceError('unavailable', `The Autark app on ${this.nameOf(runner)} does not know synced folders yet: update it first.`);
      throw error;
    }
  }

  private nameOf(device: string): string { return new DevicesRepo(this.s.db).get(device)?.name ?? 'a device not linked here'; }

  /** What a folder's devices are called where one picks between them: those of one name with their number, "Laptop (2)". */
  private labels(members: Map<string, Member>): Map<string, string> {
    const repo = new DevicesRepo(this.s.db);
    const names = [...members.values()].map(({ device }) => this.nameOf(device));
    return new Map([...members].map(([id, { device }], index) => {
      const n = names.filter((one) => one === names[index]).length > 1 ? repo.get(device)?.n : undefined;
      return [id, n === undefined ? names[index] : `${names[index]} (${n})`];
    }));
  }

  /** A member goes: first every device hears it, then all that is known of it here. Inside a transaction. */
  private leave(folder: string, member: string): void {
    this.store.changed(MEMBERS, `${folder}/${member}`, true);
    this.store.dropMember(folder, member);
  }

  /** The place for a folder on this device: checked, and made with `make`. */
  private async root(given: string, folder: string, make: boolean, agentId?: string): Promise<string> {
    const root = localAbsolute(given) ? path.resolve(given) : given;
    const why = this.refusal({ device: selfId(this.s.db), path: root }, folder);
    if (why) throw bad(why);
    this.letAgent(agentId, root);
    const there = await stat(root).catch(() => undefined);
    if (there && !there.isDirectory()) throw bad(`${root} is a file.`);
    if (!there && !(await stat(path.dirname(root)).catch(() => undefined))?.isDirectory()) throw bad(`${path.dirname(root)} does not exist.`);
    if (!there && make) await mkdir(root, { recursive: true }); // recursive: another set-up may make it at the same moment
    return root;
  }

  /** The same on a phone this PC reaches; its path starts in the shared storage, however it was named. */
  private async phoneRoot({ device, path: given }: Place, folder: string, make: boolean, agentId?: string): Promise<string> {
    this.letAgent(agentId);
    const root = given.normalize('NFC').replace(/^\/?(sdcard|storage\/emulated\/0)\//, '').replace(/\/+$/, '');
    const why = this.refusal({ device, path: root }, folder);
    if (why) throw bad(why);
    await phoneStep(this.phone(device), root, 'root', { make });
    return root;
  }

  /** An agent's step: only where agents may work, and in a folder of this device only where they may change files. */
  private letAgent(agentId: string | undefined, root?: string): void {
    if (agentId === undefined) return;
    const here = this.nameOf(selfId(this.s.db));
    if (commOnlyDevice(this.s.db)) throw new WorkforceError('forbidden', `Agents may not work on ${here}.`);
    if (root === undefined || !this.s.security) return;
    let verdict = 'ask';
    try { verdict = this.s.security.check({ agentId, capability: 'write', path: root, fingerprint: '' }); } catch { /* no answer is no */ }
    if (verdict !== 'open') throw new WorkforceError('forbidden', `Changing files in ${root} is closed to agents on ${here} (Settings › Security there).`);
  }

  private phone(device: string): PhoneStep {
    return async (args, limitMs) => {
      const { phones } = this.s;
      if (!phones?.files || !phones.useOf(device)) throw new PhoneAway(`${this.nameOf(device)} is not connected to ${this.nameOf(selfId(this.s.db))} through the Autark app now.`);
      const answer = await phones.files(device, args, limitMs);
      if (args.do === 'append') this.pieces.sent(device, args.data);
      return answer;
    };
  }

  /** Why `root` cannot hold `folder` on that device: this one, or a phone it reaches. */
  private refusal({ device, path: root }: Place, folder: string): string | undefined {
    const here = device === selfId(this.s.db);
    if (here && !localAbsolute(root)) return `${root} is no whole path of a folder on ${this.nameOf(device)}.`;
    const closed = here ? refusalOf(root, zonesFor({ services: this.s })) : undefined;
    if (closed) return `${closed}: it cannot be synced.`;
    const platform = here ? process.platform : PHONE_PATHS;
    const realOf = (one: string): string => (here ? realExisting(one) : one);
    const real = realOf(root);
    for (const [other, members] of this.store.folders()) {
      for (const member of members.values()) {
        if (other === folder || member.device !== device) continue;
        const there = realOf(member.path);
        if (samePath(platform, real, there) || within(platform, real, there) || within(platform, there, real)) return `${root} overlaps with ${member.path}, which is synced already (${member.name}).`;
      }
    }
    return undefined;
  }

  /**
   * A phone's copies are run by the PC it hangs off: the one it just came to takes them over, or the one it is at while the
   * other says it is away. Never only because it is here: for a moment two PCs can both hold its link, and would take turns.
   */
  private takePhones(): void {
    const me = selfId(this.s.db);
    for (const [folder, members] of this.store.folders()) {
      for (const [id, { device, through }] of members) {
        if (!through || through === me || !this.s.phones?.useOf(device)) continue;
        if (this.came.has(device) || this.store.state(folder, id)?.away) this.store.takeOver(folder, id, me);
      }
    }
    this.came.clear();
  }

  private async match(): Promise<void> {
    if (this.on) this.takePhones();
    const want = this.on ? this.wanted() : new Map<string, Member>();
    const me = selfId(this.s.db);
    const over = [...this.engines].filter(([key]) => !want.has(key));
    for (const [key] of over) this.engines.delete(key);
    await Promise.all(over.map(([, engine]) => engine.stop()));
    for (const [key, member] of want) {
      if (this.engines.has(key)) continue;
      const [folder, id] = key.split('/');
      const store = this.store.of(folder, id);
      const why = this.refusal(member, folder);
      if (why) { store.say({ hold: why, problems: 0 }); continue; }
      this.engines.set(key, new Engine({
        id: folder, store, source: member.device === me ? diskSource(member.path) : phoneSource(member.path, this.phone(member.device), this.pieces.way(member.device)),
        fetch: (from, sha, offset, size) => this.pieces.take({ folder, member: from, sha, offset, size }),
        nearest: (members) => this.pieces.nearest(folder, members),
        ...(member.device === me ? {} : { room: (size: number) => this.pieces.allowance.why(member.device, size) }),
        nameOf: (one) => this.nameOf(this.store.member(folder, one)?.device ?? ''),
        everyMs: this.options.everyMs ?? (member.device === me ? LOOK_MS : PHONE_LOOK_MS),
        ...(this.options.settleMs !== undefined ? { settleMs: this.options.settleMs } : {}),
        log: (message, data) => this.s.log.warn(message, { ...data, folder }),
      }));
    }
  }

  /** The members this device runs. What belongs to a device that was removed from the company goes first. */
  private wanted(): Map<string, Member> {
    const me = selfId(this.s.db);
    const removed = new Set(new DevicesRepo(this.s.db).list({ includeRevoked: true })
      .filter((record) => record.publicKey !== undefined && this.s.numbers?.deviceByKey(record.publicKey)?.removedAt !== undefined).map((record) => record.id));
    const want = new Map<string, Member>();
    for (const [folder, members] of this.store.folders()) {
      if (removed.has(me)) { for (const id of members.keys()) this.store.dropMember(folder, id); continue; } // no part of it any more: nothing to say to the others
      const mine = new Map<string, string[]>();
      for (const [id, member] of members) {
        if (removed.has(member.device) || removed.has(runnerOf(member))) this.s.db.tx(() => this.leave(folder, id));
        else if (runnerOf(member) === me) mine.set(member.device, [...(mine.get(member.device) ?? []), id]);
      }
      // Two set-ups at once on two devices gave one device two members: the one that is linked stays, else the first.
      for (const ids of mine.values()) {
        const stays = ids.find((id) => this.store.linked(folder, id)) ?? ids.sort()[0];
        for (const id of ids) if (id === stays) want.set(`${folder}/${id}`, members.get(id)!); else this.s.db.tx(() => this.leave(folder, id));
      }
    }
    return want;
  }

  private async view(id: string, members: Map<string, Member>): Promise<FolderView> {
    const { files, waiting, conflicts, conflictCount } = await this.counts.of(id, [...members.keys()]);
    const me = selfId(this.s.db);
    const labels = this.labels(members);
    return {
      id, name: [...members.values()][0].name,
      members: [...members].sort(([a], [b]) => labels.get(a)!.localeCompare(labels.get(b)!)).map(([member, record]) => {
        const state = this.store.state(id, member);
        return {
          id: member, device: record.device, name: labels.get(member)!, path: record.path,
          online: !state?.away && (runnerOf(record) === me || this.s.devices.online(runnerOf(record))),
          ...(state?.hold ? { hold: state.hold } : {}), ...(!state || state.reading ? { reading: state?.reading ?? 0 } : {}), files: files.get(member) ?? 0, waiting: waiting.get(member) ?? 0, ...(state?.stuck && waiting.has(member) ? { stuck: state.stuck } : {}), problems: state?.problems ?? 0,
        };
      }),
      conflicts: conflicts.map(({ path: at, shown, versions }) => ({
        path: at, shown,
        versions: versions.map((head) => ({ keep: head.members[0], devices: head.members.map((one) => labels.get(one)!), size: head.size, at: head.at, ...(head.sha ? {} : { deleted: true as const }) })),
      })),
      conflictCount,
      problems: this.here(id).flatMap(([, engine]) => [...engine.problems()].map(([at, why]) => ({ path: at, why }))).slice(0, SHOWN),
    };
  }
}
