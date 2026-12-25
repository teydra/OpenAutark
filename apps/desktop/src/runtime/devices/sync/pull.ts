// The sync between linked devices, whole: each device keeps one change list (feed.ts) and the others pull it.
// - "Send me the lines after my position" (`feed.pull`): at most 500 per answer, in order, with what a line points at
//   sent ahead of it. The position is saved after every answer, so a lost link goes on exactly where it was. A full
//   resync is the same request from zero.
// - A line that is newer than the one here (logical time `l`, then `at`, then `by`) is written and noted in this device's list with its own
//   version, so it travels on and comes back nowhere. What could not be written is asked for again with the next request,
//   and so is what the answering device could not read (`skipped`): the position moves past it, the line is never lost.
//   What can never be read or applied as it is waits without being asked for until its cause changes (stuck.ts).
//   What an older app left out here without a word is behind its position, so it is asked for once (position.ts).
// - Both sides say whose the two devices are and with what role (`who`): nothing is sent or written while that differs. The
//   lists (lists.ts) settle it; where they cannot, the run is refused with the reason and goes again later.
// - feed.changed says "ask me" or carries a fleeting value directly: nothing to store, forward or replay.
// Access is by user (access.ts), never by link. A member's device whose chats changed starts from zero (its list id says so).
// Owns: noting changes, pulling and the links. Serving is serve.ts, applying apply.ts, when it looks looks.ts. Never: decides who may have what (access.ts) or what a kind is (kinds/*).

import type { RuntimeServices } from '../../contracts.ts';
import type { Numbers } from '../../numbers/types.ts';
import { againIn, jittered, PACE } from '../../../shared/flow/again.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { KvRepo } from '../../store/kv.ts';
import { DevicesRepo } from '../repo.ts';
import type { Self } from './access.ts';
import { notAgreed, UNAGREED } from './agreement.ts';
import { applyLines, hashState, type Answered } from './apply.ts';
import { errorText, unref } from '../basics.ts';
import { holdChats } from './chat-hold.ts';
import { dropDeletedChats } from './deleted-chats.ts';
import { Feed, type Entry } from './feed.ts';
import { selfId } from './home.ts';
import { FeedNotices } from './notices.ts';
import { keepOne } from './keep-one.ts';
import { ASSIGNED, leftOut } from './kinds/assigned.ts';
import { Unreadable, type Changed, type Kind, type Peer, type State, type Wire } from './kinds/kind.ts';
import { switchTo, takeLists } from './lists.ts';
import { Looks } from './looks.ts';
import { POSITION_NS, positionOf, type Position } from './position.ts';
import { sameWho, servePage, whoOf, wireOf, type Ask, type Page, type Who } from './serve.ts';
import { Stuck } from './stuck.ts';
import { needsSwitch } from './switch.ts';
import { TABLE } from './tables.ts';

export const PULL_METHOD = 'feed.pull';

/** The wait before a broken pull goes again: a dropped link the link pace (1 s doubling to 30 s), spread ±20 %; a refusal
 *  of the other device (a 'forbidden' answer – live 17.12.2026: "That device placed this one in the company, but it may
 *  not place this device." 921 times, every 30 s) the work pace, 1 min doubling to 30 min – it does not change by asking. */
export function pullAgainIn(tries: number, error?: unknown, random?: () => number): number {
  const refused = error instanceof WorkforceError && error.code === 'forbidden';
  return jittered(againIn(tries, refused ? PACE.work : PACE.link), random);
}
/** Quick tries for lines left over before they go ever more rarely. */
const LEFT_QUICK = 5;
/** The wait before lines left over are asked for again: the link pace; `rarely` (every one of a kind that backs off) a few
 *  quick tries, then the work pace. A change there, a new link or this PC's restart asks at once all the same. */
export function leftAgainIn(tries: number, rarely: boolean, random?: () => number): number {
  return jittered(rarely && tries > LEFT_QUICK ? againIn(tries - LEFT_QUICK, PACE.work) : againIn(tries, PACE.link), random);
}
export { CHANGED_METHOD, HAS_NS, POKE_MS } from './notices.ts';
export { POSITION_NS } from './position.ts';
export type { Has, Page } from './serve.ts';
/** Lines of one answer at most. */
export const PAGE = 500;

/** A run of pulls from one device. `over`: ended, or left behind; `error`: what broke it; `news`: asked again meanwhile, so its chats go first once more; `free`: lets go of the chat list it holds. */
interface Run { again: boolean; over: boolean; done: Promise<boolean>; error?: unknown; news?: boolean; free?: () => void }

export class DeviceSync {
  readonly notices: FeedNotices;
  readonly s: RuntimeServices;
  readonly numbers: Numbers;
  readonly feed: Feed;
  readonly kinds = new Map<string, Kind>();
  /** The kind order: what a thing names is applied before it. */
  readonly order: Map<string, number>;
  readonly pageSize: number;
  /** Lists exchanged on this link; one taken out (apply.ts) exchanges them again before its next pull. */
  readonly greeted = new Set<string>();
  /** What each linked PC and this one last agreed on (agrees). */
  private readonly agreements = new Map<string, string>();
  private readonly waiting = new Map<string, Array<() => void>>();
  private readonly pulls = new Map<string, Run>(); // the last run per device
  private readonly tries = new Map<string, number>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly looking = new Map<string, Promise<void>>();
  /** Lines a kind refused, by their version (apply.ts). */
  readonly refused = new Set<string>();
  /** What waits until its cause changes. */
  readonly stuck: Stuck;
  /** A pull from `peer` reached the end of its list (wakes.ts, accounts/relogin.ts). */
  private readonly listeners = new Set<(peer: string) => void>();
  /** Called after the numbers lists changed by an exchange or a join (lists.ts): each device row's relation follows them. */
  onLists?: () => void;
  private readonly looks = new Looks(() => this.look(), (kind, seconds) => this.s.log.warn('sync: a look takes long, other PCs wait for it', { kind, seconds }),
    (error) => this.s.log.warn('sync: the look did not end', { error: errorText(error) }));
  get ready(): Promise<void> { return this.looks.ready; }
  private warned = false;
  /** Switched off (the app quits): the database closes next, so what still waits for a read ends without it. */
  private stopped = false;

  constructor(s: RuntimeServices, numbers: Numbers, kinds: Kind[], options: { pageSize?: number; pokeMs?: number } = {}) {
    this.s = s;
    this.numbers = numbers;
    this.feed = new Feed(s.db, () => s.clock.now());
    this.stuck = new Stuck(s.db, () => s.clock.now());
    for (const kind of kinds) this.kinds.set(kind.name, kind);
    this.order = new Map(kinds.map((kind, index) => [kind.name, index]));
    this.pageSize = options.pageSize ?? PAGE;
    this.notices = new FeedNotices(this, options.pokeMs);
  }

  // ---------------------------------------------------------------- who is who

  /** This device: its number and user (undefined before numbers gave them). */
  self(): Self | undefined {
    const me = this.numbers.self();
    const device = me ? this.numbers.device(me.device) : undefined;
    const user = me ? this.numbers.user(me.user) : undefined;
    if (!device || !user) {
      if (!this.warned) { this.warned = true; this.s.log.warn('sync waits: this device has no number yet'); }
      return undefined;
    }
    return { id: selfId(this.s.db), device, user };
  }

  /** A linked device by its mesh id: its number (by its key) and its user; undefined when removed or unknown here. */
  peer(id: string): Peer | undefined {
    const record = new DevicesRepo(this.s.db).get(id);
    const device = record?.publicKey ? this.numbers.deviceByKey(record.publicKey) : undefined;
    if (!device || device.removedAt !== undefined) return undefined;
    const user = this.numbers.user(device.user);
    if (!user || user.status === 'removed') return undefined;
    return { id, device, user };
  }

  /** Whose this device and `id` are and their roles, as it is here (serve.ts Who, this device asking). */
  private who(id: string): Who | undefined {
    const peer = this.peer(id);
    const self = this.self();
    return peer && self && whoOf(self, peer);
  }
  /** `id` just said the same of us two as this device does. */
  agreed(id: string): void {
    if (this.agrees(id)) return;
    this.agreements.set(id, String(this.who(id)));
    for (const go of this.waiting.get(id) ?? []) go();
    this.waiting.delete(id);
    this.notices.agreed(id);
  }
  /** Whether that still holds: only then something a person may not see goes to another PC, or is taken from it. */
  agrees(id: string): boolean { return this.agreements.has(id) && this.agreements.get(id) === String(this.who(id)); }
  /** Waits until it holds, before a PC's request that only an own PC may make is served or a wake goes there; refused when it does not. */
  async agree(id: string): Promise<void> {
    if (this.agrees(id) || this.peer(id)?.device.kind !== 'pc') return;
    await Promise.race([this.pull(id), new Promise<void>((go) => { this.waiting.set(id, [...(this.waiting.get(id) ?? []), go]); })]);
    if (!this.agrees(id)) throw notAgreed(this.pulls.get(id)?.error);
  }

  // ---------------------------------------------------------------- local changes

  /** Notes every change from now on and what is here already; returns the off switch. */
  attach(): () => void {
    this.stopped = false;
    const offs = [this.feed.watch(), this.notices.attach()];
    dropDeletedChats(this.s, this.feed);
    const kv = new KvRepo(this.s.db);
    offs.push(this.s.bus.on('agent.upserted', (agent) => {
      // A device that became one of an agent's homes gets its home project and sign-ins, although they are older than its position.
      const homes = JSON.stringify([agent.deviceId ?? null, agent.homes ?? []]);
      if (kv.get<string>('sync.homes', agent.id) === homes) return;
      kv.set('sync.homes', agent.id, homes, this.s.clock.now());
      this.feed.bump(['home', 'browser'], agent.id);
      this.poke();
    }));
    const changed: Changed = (kind, key, gone, quiet) => { void this.touch(kind, key, gone, quiet); };
    const known = new Set(this.feed.names());
    for (const kind of this.kinds.values()) {
      const table = TABLE.has(kind.name); // its rows are noted by their triggers, so the event only says "tell the others"
      for (const [event, gone, field = 'id'] of kind.events ?? []) {
        offs.push(this.s.bus.on(event, (data: unknown) => {
          const row = data as Record<string, unknown> | undefined; // with `twinOf` a plan's twin row, which went here only (accounts/twins.ts)
          if (table) { if (row?.twinOf) this.feed.hereOnly(kind.name, String(row.id)); else this.poke(); return; }
          const value = row?.twinOf ? [] : row?.[field];
          for (const key of Array.isArray(value) ? value : [value]) changed(kind.name, String(key ?? ''), gone);
        }));
      }
      if (kind.listen) {
        // What a kind reports while it starts, before it has any line, is what was here already: look() notes it at 0.
        let starting = true;
        offs.push(kind.listen((name, key, gone, quiet) => { if (!starting || known.has(name)) changed(name, key, gone, quiet); }));
        starting = false;
      }
    }
    this.looks.start();
    return () => { this.stopped = true; this.looks.stop(); for (const off of offs) off(); };
  }

  /**
   * The kinds that are no tables: looked through again, what has no line yet noted at 0 (any real change wins). Those that
   * read at once are noted before this returns, so no change that follows gets a first line of its own.
   */
  private look(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    const failed = (kind: Kind) => (error: unknown) => this.s.log.warn('sync: not noted', { kind: kind.name, error: errorText(error) });
    const first = (kind: Kind, key: string, state: State | undefined) => {
      if (state && !this.feed.get(kind.name, key)) this.feed.put(kind.name, key, { ...this.firstOf(kind, key, false), h: hashState(kind, state) });
    };
    // What a kind that was looked at before finds new is a change of its own; at its very first look everything is at 0.
    const known = new Set(this.feed.names());
    const changed = (name: string, key: string, gone?: boolean) => { if (known.has(name) || this.feed.get(name, key)) void this.touch(name, key, gone); };
    const later: Kind[] = [];
    for (const kind of this.kinds.values()) {
      if (TABLE.has(kind.name)) continue;
      if (kind.async || kind.refresh) { later.push(kind); continue; }
      try {
        for (const key of this.feed.unlisted(kind)) first(kind, key, kind.read(key) as State | undefined);
      } catch (error) {
        failed(kind)(error);
      }
    }
    return (async () => {
      for (const kind of later) {
        this.looks.at(kind.name);
        try { await kind.refresh?.(changed); } catch (error) { if (!this.stopped) failed(kind)(error); }
        if (this.stopped) return;
        try {
          for (const key of this.feed.unlisted(kind)) {
            if (this.feed.get(kind.name, key)) continue; // it got one meanwhile
            try { // each on its own: one that cannot be read keeps no other from its line
              const state = await kind.read(key);
              if (this.stopped) return;
              first(kind, key, state);
              this.stuck.clear('unreadable', kind.name, key);
            } catch (error) {
              if (this.stopped) return;
              if (!this.unreadable(kind.name, key, error)) failed(kind)(error);
            }
          }
        } catch (error) { // a kind that cannot list its things keeps no other kind from its lines
          failed(kind)(error);
        }
      }
      for (const [name, key] of this.stuck.list('unreadable')) { // it may read again
        if (this.feed.get(name, key)) { this.looks.at(name); await this.touch(name, key); }
        if (this.stopped) return;
      }
    })();
  }

  /** Whether `error` says this can never be read as it is; then it waits (stuck.ts), said once in the log. */
  unreadable(kind: string, key: string, error: unknown): boolean {
    if (!(error instanceof Unreadable)) return false;
    if (this.stuck.mark('unreadable', kind, key)) this.s.log.warn('sync: cannot be read here, not sent until it can', { kind, key, error: errorText(error) });
    return true;
  }

  /** A local change of a thing that is no table row (the reads and the keychain kinds too); `quiet`: see kinds/kind.ts Changed. */
  touch(name: string, key: string, gone = false, quiet = false): Promise<void> {
    const kind = this.kinds.get(name);
    if (!kind || !key) return Promise.resolve();
    const failed = (error: unknown) => this.s.log.warn('sync change not noted', { kind: name, key, error: errorText(error) });
    if (!kind.async) {
      try { this.note(kind, key, gone, gone ? undefined : kind.read(key) as State | undefined, quiet); } catch (error) { failed(error); }
      return Promise.resolve();
    }
    const id = `${name}/${key}`;
    const next = (this.looking.get(id) ?? Promise.resolve()).then(async () => {
      if (this.stopped) return;
      try {
        const state = gone ? undefined : await kind.read(key);
        if (this.stopped) return;
        this.note(kind, key, gone, state, quiet);
        // It reads again: the others' positions are past its line, so that goes to the end of the list.
        if (this.stuck.clear('unreadable', name, key) && !gone) { this.feed.bump([name], key); this.poke(); }
      } catch (error) {
        if (!this.stopped && !this.unreadable(name, key, error)) failed(error);
      }
    });
    this.looking.set(id, next);
    void next.then(() => { if (this.looking.get(id) === next) this.looking.delete(id); });
    return next;
  }

  private note(kind: Kind, key: string, goneHere: boolean, state: State | undefined, quiet: boolean): void {
    let gone = goneHere;
    if (!gone && !state) {
      const line = this.feed.get(kind.name, key);
      if (!kind.retract || !line || line.gone || !kind.has(key)) return; // it stays here now (a login kept on this device): gone for the others
      gone = true;
    }
    if (state && kind.removal?.(state)) gone = true;
    this.stuck.clear('refused', kind.name, key); // a change here replaces what another device sent
    const h = state ? hashState(kind, state) : '';
    if (quiet) { this.feed.settle(kind.name, key, h); return; }
    const by = selfId(this.s.db);
    const own = kind.since && ((old?: Entry) => (old ? { l: Math.max(2, old.l + 1, leftOut(this.s.db, key) + 1), at: this.s.clock.now(), by } : this.firstOf(kind, key, true)));
    if (this.feed.touch(kind.name, key, { gone, h, by }, own)) this.poke();
  }

  /** The version of a thing's first line: 0, so any real change wins – or 1 for the decision a kind knows of (Kind.since); one made here is never below 2 (note). */
  private firstOf(kind: Kind, key: string, heard: boolean): { l: number; at: number; by: string } {
    const since = kind.since?.(key, heard);
    return since ? { l: 1, ...since } : { l: 0, at: 0, by: selfId(this.s.db) };
  }

  // ---------------------------------------------------------------- serving

  /** 'feed.pull': the lines after the asker's position that its user may have (serve.ts). */
  serve(params: unknown, id: string): Promise<Page> { return servePage(this, params, id); }

  /** One thing as it travels, noted first when it never was (a media tab of another device takes a stored file's row along, paths.ts). */
  async itemOf(name: string, key: string): Promise<Wire | undefined> {
    if (!TABLE.has(name)) await this.touch(name, key);
    const line = this.feed.get(name, key);
    return line && !line.gone ? wireOf(this, line) : undefined;
  }

  // ---------------------------------------------------------------- applying

  /** Writes the lines of an answer that are newer than what is here; returns those that did not work (apply.ts). */
  apply(incoming: readonly unknown[], from: Peer, first: boolean, answered?: Answered): Promise<Array<[string, string]>> {
    return applyLines(this, incoming, from, first, answered);
  }

  // ---------------------------------------------------------------- links

  /** A device's link came up: a PC is asked for what it has new, and told to ask; a phone or browser is only told. */
  online(id: string): void {
    const peer = this.peer(id);
    if (!peer) {
      if (this.self() && needsSwitch(this, id)) void switchTo(this, id).then((joined) => { if (joined) this.online(id); else this.later(id); }); // a PC from before takes the company's lists first
      else this.s.log.info('sync skips a device without a number', { peer: id });
      return;
    }
    if (peer.device.n === this.self()?.device.n) return;
    this.notices.online(id);
    this.greeted.delete(id);
    this.looks.again(); // files and home projects saved without an event here
    if (peer.device.kind === 'pc') void this.pull(id);
    this.poke();
  }

  offline(id: string): void {
    this.notices.offline(id);
    this.greeted.delete(id);
    this.agreements.delete(id);
    this.tries.delete(id);
    clearTimeout(this.timers.get(id)); this.timers.delete(id);
  }

  onPulled(listener: (peer: string) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Another link to `id` took over: a run that may still wait for an answer over the one before is left behind, the next one starts anew. */
  relinked(id: string): void { const run = this.pulls.get(id); if (run) { run.over = true; run.free?.(); } }

  /** A pull, a change being noted or a notice is under way. */
  get busy(): boolean { return [...this.pulls.values()].some((run) => !run.over) || this.looking.size > 0 || this.notices.busy; }

  /** Takes what `id` has new, to the end; one run per device, and once more when asked meanwhile. A broken run goes again (false). */
  pull(id: string): Promise<boolean> {
    const running = this.pulls.get(id);
    if (running && !running.over) { running.again = running.news = true; return running.done; }
    const run: Run = { again: false, over: false, done: Promise.resolve(true), error: undefined };
    this.pulls.set(id, run);
    clearTimeout(this.timers.get(id)); this.timers.delete(id); // this run is what it waited for; a long wait must not hold back the next one's
    const current = () => !run.over; // else left behind (relinked): then the run after it says whether all is here
    const after = () => (this.pulls.get(id) === run ? false : this.pulls.get(id)!.done);
    run.done = (async () => {
      try {
        let left: Position['retry'] = [];
        do { run.again = false; left = await this.pullAll(id, run, current); } while (run.again && current());
        if (!current()) return after();
        // What could not be written is asked for again, ever more rarely.
        if (left.length) this.later(id, (tries) => leftAgainIn(tries, left.every(([kind]) => this.kinds.get(kind)?.backsOff))); else this.tries.delete(id);
        return true;
      } catch (error) {
        if (!current()) return after();
        run.error = error;
        this.s.log.info('sync not complete', { peer: id, error: errorText(error) });
        this.later(id, (tries) => pullAgainIn(tries, error));
        return false;
      } finally { run.over = true; run.free?.(); }
    })();
    return run.done;
  }

  /** Returns the lines that could not be written. */
  private async pullAll(id: string, run: Run, current: () => boolean): Promise<Position['retry']> {
    const peer = this.peer(id);
    if (!peer || peer.device.kind !== 'pc') return [];
    if (!this.greeted.has(id)) { await takeLists(this, id); this.greeted.add(id); } // the numbers lists first (lists.ts)
    const kv = new KvRepo(this.s.db);
    let position = positionOf(kv, peer, this.numbers.users().filter((user) => user.kind === 'human').map((user) => user.ref), this.self()?.user, this.s.db);
    let chats = true; // the chats first, until they are all here, and what is new of them meanwhile (chats-first.ts)
    let whole = false; // all there was came in one answer, so in its order too
    for (let asked = false; ;) {
      const who = current() ? this.who(id) : undefined;
      if (!who) return [];
      if (run.news) { run.news = false; chats = true; }
      const page = (await this.s.devices.call(id, PULL_METHOD, { after: position.after, epoch: position.epoch, retry: position.retry, who, deviceUse: true, ...(chats ? { chats: position.chats ?? { epoch: '', since: 0 } } : {}) } satisfies Ask)) as Page;
      if (!Array.isArray(page?.rows) || !Number.isSafeInteger(page.next)) throw new Error('no list from that device');
      const now = this.who(id);
      if (!now || !sameWho(page.who, now)) { // one of us decided what the other has not heard: the lists once more, and no row until both say the same
        this.agreements.delete(id);
        if (asked) throw new WorkforceError('forbidden', UNAGREED);
        asked = true;
        await takeLists(this, id);
        continue;
      }
      asked = false;
      this.agreed(id);
      chats = Boolean(page.chats?.next);
      const missing = page.chats ? chats : page.more && !position.chats; // an older app sends the chats among all the rest
      if (missing) run.free ??= holdChats(this.s, true);
      if (!page.chats || page.rows.some((row) => !TABLE.has(row?.k) && row?.k !== 'reads')) await this.ready; // tables and read marks are noted as they change
      const from = this.peer(id) ?? peer;
      whole ||= position.first && !position.after && !page.more;
      const failed = await this.apply(page.rows, from, position.first, { inOrder: Boolean(page.chats), marks: Boolean(page.chats ?? position.chats ?? whole) && from.user.n === this.self()?.user.n });
      if (!current()) return []; // the run after it asks from the saved position
      if (page.rows.some((row) => row?.k === 'devices' || row?.k === ASSIGNED)) keepOne(this);
      if (!missing) { run.free?.(); run.free = undefined; }
      if (page.chats) { // that position stays: the ordinary lines follow, with what did not work here
        position = { ...position, chats: page.chats };
        kv.set(POSITION_NS, id, position, this.s.clock.now());
        continue;
      }
      const skipped = (Array.isArray(page.skipped) ? page.skipped : []).filter(Array.isArray).map(([kind, key]) => [String(kind), String(key)] as [string, string]);
      // The end: nothing more, and that answer moved nothing – so the other side knows this position too.
      const done = !page.more && page.next === position.after && page.epoch === position.epoch;
      position = { ...position, after: page.next, epoch: page.epoch, retry: [...position.retry.slice(this.pageSize), ...failed, ...skipped].slice(0, 20 * this.pageSize), first: position.first && page.more };
      kv.set(POSITION_NS, id, position, this.s.clock.now());
      if (done) break;
    }
    for (const listener of this.listeners) {
      try { listener(id); } catch (error) { this.s.log.warn('sync listener failed', { peer: id, error: errorText(error) }); }
    }
    return position.retry;
  }

  /** A broken or refused run goes again after a growing pause while the device is online. */
  private later(id: string, wait: (tries: number) => number = pullAgainIn): void {
    if (this.stopped || this.timers.has(id) || !this.s.devices.online(id)) return; // stopped: a run that still ended sets no new clock
    const tries = (this.tries.get(id) ?? 0) + 1;
    this.tries.set(id, tries);
    const timer = setTimeout(() => {
      this.timers.delete(id);
      if (!this.s.devices.online(id)) return;
      if (this.notices.linked.has(id)) void this.pull(id); else this.online(id);
    }, wait(tries));
    unref(timer);
    this.timers.set(id, timer);
  }

  poke(): void { this.notices.poke(); }

  stop(): void {
    this.notices.stop();
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
}

/** The running sync of each runtime (rpc/handlers/receipts.ts serves a phone's or browser's requests). */
export const running = new WeakMap<object, DeviceSync>();
