// The sync between linked devices, whole: each device keeps one change list (feed.ts) and the others pull it.
// - "Send me the lines after my position" (`feed.pull`): at most 500 per answer, in order, with what a line points at
//   sent ahead of it. The position is saved after every answer, so a lost link goes on exactly where it was. A full
//   resync is the same request from zero.
// - A line that is newer than the one here (logical time `l`, then `at`, then `by`) is written and noted in this device's list with its own
//   version, so it travels on and comes back nowhere. What could not be written is asked for again with the next request,
//   and so is what the answering device could not read (`skipped`): the position moves past it, the line is never lost.
//   What can never be read or applied as it is waits without being asked for until its cause changes (stuck.ts).
// - feed.changed says "ask me" or carries a fleeting value directly: nothing to store, forward or replay.
// Access is by user (access.ts), never by link. A member's device whose chats changed starts from zero (its list id says so).
// Owns: serving, applying and pulling. Never: decides who may have what (access.ts) or what a kind is (kinds/*).

import type { RuntimeServices } from '../../contracts.ts';
import type { Numbers } from '../../numbers/types.ts';
import { againIn, jittered, PACE } from '../../../shared/flow/again.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import '../../../shared/api/methods-receipts.ts'; // the 'sync.seen' event (module augmentation)
import { KvRepo } from '../../store/kv.ts';
import { DevicesRepo } from '../repo.ts';
import { mayHave, reached, shapeOut, outgoing, type Self } from './access.ts';
import { applyLines, hashState } from './apply.ts';
import { errorText, unref } from '../basics.ts';
import { Feed, hashOf, type Entry } from './feed.ts';
import { selfId } from './home.ts';
import { FeedNotices, HAS_NS } from './notices.ts';
import { filesIn } from './kinds/rows.ts';
import { Unreadable, type Kind, type Peer, type State, type Wire } from './kinds/kind.ts';
import { switchTo, takeLists } from './lists.ts';
import { Stuck } from './stuck.ts';
import { needsSwitch } from './switch.ts';
import { TABLE } from './tables.ts';

export const PULL_METHOD = 'feed.pull';

/**
 * The wait before a broken pull goes again: a dropped link the link pace (1 s doubling to 30 s), spread ±20 %; a refusal
 * of the other device (a 'forbidden' answer – live 17.12.2026: "That device placed this one in the company, but it may
 * not place this device." 921 times, every 30 s) the work pace, 1 min doubling to 30 min – it does not change by asking.
 */
export function pullAgainIn(tries: number, error?: unknown, random?: () => number): number {
  const refused = error instanceof WorkforceError && error.code === 'forbidden';
  return jittered(againIn(tries, refused ? PACE.work : PACE.link), random);
}
/** Quick tries for lines left over before they go ever more rarely. */
const LEFT_QUICK = 5;
/**
 * The wait before lines left over are asked for again: the link pace; `rarely` (every one of a kind that backs off) a few
 * quick tries, then the work pace. A change there, a new link or this PC's restart asks at once all the same.
 */
export function leftAgainIn(tries: number, rarely: boolean, random?: () => number): number {
  return jittered(rarely && tries > LEFT_QUICK ? againIn(tries - LEFT_QUICK, PACE.work) : againIn(tries, PACE.link), random);
}
export { CHANGED_METHOD, HAS_NS, POKE_MS } from './notices.ts';
/** Lines of one answer at most, and its size (the channel takes frames up to 8 MiB). */
export const PAGE = 500;
export const PAGE_CHARS = 1_000_000;
/** kv: where this device is in another's list (by its mesh id), and what another has of this one (by its number). */
export const POSITION_NS = 'sync.pos';
/** What a phone or browser keeps (ui/pwa/units.ts). */
const PAGE_KINDS: ReadonlySet<string> = new Set(['people', 'conversations', 'agents', 'tasks', 'messages', 'reads']);

/** A request for lines, and its answer. */
export interface Ask { after?: number; epoch?: string; retry?: Array<[string, string]> }
/** `skipped`: lines this device could not read for this answer – the asker asks for them again (`retry`). */
export interface Page { rows: Wire[]; next: number; more: boolean; epoch: string; skipped?: Array<[string, string]> }
interface Position { after: number; epoch: string; retry: Array<[string, string]>; first: boolean }
/**
 * `replay`: the peer went back (restored from a backup): lines up to here are sent to it even when it made them.
 * `unread`: lines the last answer to it could not read here (STATUS.md's Sync line names them).
 */
export interface Has { after: number; at: number; replay?: number; unread?: number }


export class DeviceSync {
  readonly notices: FeedNotices;
  readonly s: RuntimeServices;
  readonly numbers: Numbers;
  readonly feed: Feed;
  readonly kinds = new Map<string, Kind>();
  /** The kind order: what a thing names is applied before it. */
  readonly order: Map<string, number>;
  private readonly pageSize: number;
  /** Lists exchanged on this link. */
  private readonly greeted = new Set<string>();
  private readonly pulls = new Map<string, { again: boolean; done: Promise<boolean> }>();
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
  private ready: Promise<void> = Promise.resolve();
  private warned = false;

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

  // ---------------------------------------------------------------- local changes

  /** Notes every change from now on and what is here already; returns the off switch. */
  attach(): () => void {
    const offs = [this.feed.watch(), this.notices.attach()];
    const kv = new KvRepo(this.s.db);
    offs.push(this.s.bus.on('agent.upserted', (agent) => {
      // A device that became one of an agent's homes gets its home project and sign-ins, although they are older than its position.
      const homes = JSON.stringify([agent.deviceId ?? null, agent.homes ?? []]);
      if (kv.get<string>('sync.homes', agent.id) === homes) return;
      kv.set('sync.homes', agent.id, homes, this.s.clock.now());
      this.feed.bump(['home', 'browser'], agent.id);
      this.poke();
    }));
    const changed = (kind: string, key: string, gone?: boolean) => { void this.touch(kind, key, gone); };
    const known = new Set(this.feed.names());
    for (const kind of this.kinds.values()) {
      // Table rows are noted by their triggers, so the event only says "tell the others". Not for a row that can be kept on
      const table = TABLE.has(kind.name);
      for (const [event, gone, field = 'id'] of kind.events ?? []) {
        offs.push(this.s.bus.on(event, (data: unknown) => {
          if (table) { this.poke(); return; }
          if ((data as { twinOf?: string } | undefined)?.twinOf) return; // a plan's twin row stays here (accounts/twins.ts)
          const value = (data as Record<string, unknown> | undefined)?.[field];
          for (const key of Array.isArray(value) ? value : [value]) changed(kind.name, String(key ?? ''), gone);
        }));
      }
      if (kind.listen) {
        // What a kind reports while it starts, before it has any line, is what was here already: look() notes it at 0.
        let starting = true;
        offs.push(kind.listen((name, key, gone) => { if (!starting || known.has(name)) changed(name, key, gone); }));
        starting = false;
      }
    }
    this.ready = this.look();
    return () => { for (const off of offs) off(); };
  }

  /**
   * The kinds that are no tables: looked through again, what has no line yet noted at 0 (any real change wins). Those that
   * read at once are noted before this returns, so no change that follows gets a first line of its own.
   */
  private look(): Promise<void> {
    const failed = (kind: Kind) => (error: unknown) => this.s.log.warn('sync: not noted', { kind: kind.name, error: errorText(error) });
    const first = (kind: Kind, key: string, state: State | undefined) => {
      if (state && !this.feed.get(kind.name, key)) this.feed.put(kind.name, key, { l: 0, at: 0, by: selfId(this.s.db), h: hashState(kind, state) });
    };
    // What a kind that was looked at before finds new is a change of its own; at its very first look everything is at 0.
    const known = new Set(this.feed.names());
    const changed = (name: string, key: string, gone?: boolean) => { if (known.has(name) || this.feed.get(name, key)) void this.touch(name, key, gone); };
    const later: Kind[] = [];
    for (const kind of this.kinds.values()) {
      if (TABLE.has(kind.name)) continue;
      if (kind.async || kind.refresh) { later.push(kind); continue; }
      try {
        for (const key of kind.keys()) if (!this.feed.get(kind.name, key)) first(kind, key, kind.read(key) as State | undefined);
      } catch (error) {
        failed(kind)(error);
      }
    }
    return (async () => {
      for (const kind of later) {
        try {
          await kind.refresh?.(changed);
        } catch (error) {
          failed(kind)(error);
        }
        for (const key of kind.keys()) {
          if (this.feed.get(kind.name, key)) continue;
          try { // each on its own: one that cannot be read keeps no other from its line
            first(kind, key, await kind.read(key));
            this.stuck.clear('unreadable', kind.name, key);
          } catch (error) {
            if (!this.unreadable(kind.name, key, error)) failed(kind)(error);
          }
        }
      }
      for (const [name, key] of this.stuck.list('unreadable')) if (this.feed.get(name, key)) await this.touch(name, key); // it may read again
    })();
  }

  /** Whether `error` says this can never be read as it is; then it waits (stuck.ts), said once in the log. */
  private unreadable(kind: string, key: string, error: unknown): boolean {
    if (!(error instanceof Unreadable)) return false;
    if (this.stuck.mark('unreadable', kind, key)) this.s.log.warn('sync: cannot be read here, not sent until it can', { kind, key, error: errorText(error) });
    return true;
  }

  /** A local change of a thing that is no table row (the reads and the keychain kinds too). */
  touch(name: string, key: string, gone = false): Promise<void> {
    const kind = this.kinds.get(name);
    if (!kind || !key) return Promise.resolve();
    const failed = (error: unknown) => this.s.log.warn('sync change not noted', { kind: name, key, error: errorText(error) });
    if (!kind.async) {
      try { this.note(kind, key, gone, gone ? undefined : kind.read(key) as State | undefined); } catch (error) { failed(error); }
      return Promise.resolve();
    }
    const id = `${name}/${key}`;
    const next = (this.looking.get(id) ?? Promise.resolve()).then(async () => {
      try {
        this.note(kind, key, gone, gone ? undefined : await kind.read(key));
        // It reads again: the others' positions are past its line, so that goes to the end of the list.
        if (this.stuck.clear('unreadable', name, key) && !gone) { this.feed.bump([name], key); this.poke(); }
      } catch (error) {
        if (!this.unreadable(name, key, error)) failed(error);
      }
    });
    this.looking.set(id, next);
    void next.then(() => { if (this.looking.get(id) === next) this.looking.delete(id); });
    return next;
  }

  private note(kind: Kind, key: string, goneHere: boolean, state: State | undefined): void {
    let gone = goneHere;
    if (!gone && !state) {
      const line = this.feed.get(kind.name, key);
      if (!kind.retract || !line || line.gone || !kind.has(key)) return; // it stays here now (a login kept on this device): gone for the others
      gone = true;
    }
    if (state && kind.removal?.(state)) gone = true;
    this.stuck.clear('refused', kind.name, key); // a change here replaces what another device sent
    if (this.feed.touch(kind.name, key, { gone, h: state ? hashState(kind, state) : '', by: selfId(this.s.db) })) this.poke();
  }

  // ---------------------------------------------------------------- serving

  /** 'feed.pull': the lines after the asker's position that its user may have. */
  async serve(params: unknown, id: string): Promise<Page> {
    const peer = this.peer(id);
    if (!peer) throw new WorkforceError('forbidden', 'This device takes no sync from that device.');
    await this.ready;
    const self = this.self();
    if (!self) throw new WorkforceError('unavailable', 'This device has no number yet.');
    const ask = (params ?? {}) as Ask;
    const epoch = this.epochFor(self, peer);
    const latest = this.feed.latest();
    const after = ask.epoch === epoch && Number.isSafeInteger(ask.after) && ask.after! >= 0 && ask.after! <= latest ? ask.after! : 0;
    const replay = this.has(peer, after);
    const rows: Wire[] = [];
    const out: Wire[] = [];
    const added = new Set<string>();
    const skipped: Array<[string, string]> = [];
    let chars = 0;
    const add = async (kind: string, key: string, line = this.feed.get(kind, key)): Promise<void> => {
      if (!line || added.has(`${kind}/${key}`) || (peer.device.kind !== 'pc' && !PAGE_KINDS.has(kind))) return;
      if (kind === 'area' && !mayHave(this.s, { k: kind, id: key, s: null }, self, peer)) return;
      added.add(`${kind}/${key}`);
      let wire: Wire | undefined;
      try {
        wire = await this.wireOf(line);
      } catch (error) { // the position moves past it: the asker keeps it and asks for it again – unless that can change nothing
        if (this.unreadable(kind, key, error)) return;
        this.s.log.warn('sync: not read, asked for again', { kind, key, peer: id, error: errorText(error) });
        skipped.push([kind, key]);
        return;
      }
      if (!wire) return;
      wire = outgoing(this.s, wire, self, peer);
      if (!mayHave(this.s, wire, self, peer)) return;
      for (const [parent, parentKey] of needs(wire)) await add(parent, parentKey);
      const shaped = shapeOut(this.s, wire, self, peer);
      chars += JSON.stringify(shaped).length;
      rows.push(shaped);
      out.push(wire);
    };
    for (const pair of Array.isArray(ask.retry) ? ask.retry.slice(0, this.pageSize) : []) if (Array.isArray(pair)) await add(String(pair[0]), String(pair[1]));
    let next = after;
    for (const line of this.feed.after(after, this.pageSize)) {
      next = line.seq;
      if (after > 0 && line.by === id && line.seq > replay) continue; // the asker made this change itself
      await add(line.kind, line.id, line);
      if (chars > PAGE_CHARS) break;
    }
    if (out.length) reached(this.s, out, self, peer);
    if (skipped.length) { // has() wrote this answer's position without a count: none is the default
      const kv = new KvRepo(this.s.db);
      const now = kv.get<Has>(HAS_NS, String(peer.device.n));
      if (now) kv.set(HAS_NS, String(peer.device.n), { ...now, unread: skipped.length } satisfies Has, this.s.clock.now());
    }
    return { rows, next, more: next < this.feed.latest(), epoch, ...(skipped.length ? { skipped: skipped.slice(0, this.pageSize) } : {}) };
  }

  /** This list's id for `peer`: a member's device starts over when its chats changed (old lines of a chat it joined). */
  private epochFor(self: Self, peer: Peer): string {
    if (self.user.role === 'member' && peer.user.role === 'ceo') return this.feed.epoch() + '.areas';
    if (peer.user.role === 'ceo' || peer.user.n === self.user.n) return this.feed.epoch();
    const chats = this.s.db.all<{ id: string }>('SELECT conversation_id AS id FROM members WHERE member_id = ? AND left_at IS NULL ORDER BY 1', [peer.user.ref]);
    return `${this.feed.epoch()}.${hashOf(chats.map((chat) => chat.id)).slice(0, 12)}`;
  }

  /** Keeps what `peer` has of this list (the delivery ticks and STATUS.md read it); returns how far lines are replayed to it. */
  private has(peer: Peer, after: number): number {
    const kv = new KvRepo(this.s.db);
    const before = kv.get<Has>(HAS_NS, String(peer.device.n));
    const replay = before && after < before.after ? this.feed.latest() : before?.replay ?? 0;
    kv.set(HAS_NS, String(peer.device.n), { after, at: this.s.clock.now(), ...(replay > after ? { replay } : {}) } satisfies Has, this.s.clock.now());
    if (after > (before?.after ?? 0)) this.s.bus.emit('sync.seen', {});
    return replay;
  }

  /** A line's state as it is here now; undefined: it stays here. */
  private async wireOf(line: Entry): Promise<Wire | undefined> {
    const kind = this.kinds.get(line.kind);
    if (!kind) return undefined;
    const state = line.gone && !kind.removal ? null : (await kind.read(line.id)) ?? null;
    if (!state && !line.gone && !(kind.retract && kind.has(line.id))) return undefined;
    return { k: line.kind, id: line.id, l: line.l, at: line.at, by: line.by, s: state };
  }

  /** One thing as it travels, noted first when it never was (a media tab of another device takes a stored file's row along, paths.ts). */
  async itemOf(name: string, key: string): Promise<Wire | undefined> {
    if (!TABLE.has(name)) await this.touch(name, key);
    const line = this.feed.get(name, key);
    return line && !line.gone ? this.wireOf(line) : undefined;
  }

  // ---------------------------------------------------------------- applying

  /** Writes the lines of an answer that are newer than what is here; returns those that did not work (apply.ts). */
  apply(incoming: readonly unknown[], from: Peer, first: boolean): Promise<Array<[string, string]>> {
    return applyLines(this, incoming, from, first);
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
    this.ready = this.ready.then(() => this.look()); // files and home projects saved without an event here
    if (peer.device.kind === 'pc') void this.pull(id);
    this.poke();
  }

  offline(id: string): void {
    this.notices.offline(id);
    this.greeted.delete(id);
    this.tries.delete(id);
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
  }

  onPulled(listener: (peer: string) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** A pull, a change being noted or a notice is under way. */
  get busy(): boolean { return this.pulls.size > 0 || this.looking.size > 0 || this.notices.busy; }

  /** Takes what `id` has new, to the end; one run per device, and once more when asked meanwhile. A broken run goes again (false). */
  pull(id: string): Promise<boolean> {
    const running = this.pulls.get(id);
    if (running) { running.again = true; return running.done; }
    const run = { again: false, done: Promise.resolve(true) };
    this.pulls.set(id, run);
    clearTimeout(this.timers.get(id)); // this run is what it waited for; a long wait must not hold back the next one's
    this.timers.delete(id);
    run.done = (async () => {
      try {
        let left: Position['retry'] = [];
        do { run.again = false; left = await this.pullAll(id); } while (run.again);
        // What could not be written is asked for again, ever more rarely.
        if (left.length) this.later(id, (tries) => leftAgainIn(tries, left.every(([kind]) => this.kinds.get(kind)?.backsOff))); else this.tries.delete(id);
        return true;
      } catch (error) {
        this.s.log.info('sync not complete', { peer: id, error: errorText(error) });
        this.later(id, (tries) => pullAgainIn(tries, error));
        return false;
      } finally {
        this.pulls.delete(id);
      }
    })();
    return run.done;
  }

  /** Returns the lines that could not be written. */
  private async pullAll(id: string): Promise<Position['retry']> {
    await this.ready;
    const peer = this.peer(id);
    if (!peer || peer.device.kind !== 'pc') return [];
    if (!this.greeted.has(id)) { await takeLists(this, id); this.greeted.add(id); } // the numbers lists first (lists.ts)
    const kv = new KvRepo(this.s.db);
    let position = kv.get<Position>(POSITION_NS, id) ?? { after: 0, epoch: '', retry: [], first: true };
    for (;;) {
      const page = (await this.s.devices.call(id, PULL_METHOD, { after: position.after, epoch: position.epoch, retry: position.retry } satisfies Ask)) as Page;
      if (!Array.isArray(page?.rows) || !Number.isSafeInteger(page.next)) throw new Error('no list from that device');
      const failed = await this.apply(page.rows, this.peer(id) ?? peer, position.first);
      const skipped = (Array.isArray(page.skipped) ? page.skipped : []).filter(Array.isArray).map(([kind, key]) => [String(kind), String(key)] as [string, string]);
      // The end: nothing more, and that answer moved nothing – so the other side knows this position too.
      const done = !page.more && page.next === position.after && page.epoch === position.epoch;
      position = { after: page.next, epoch: page.epoch, retry: [...failed, ...skipped].slice(0, this.pageSize), first: position.first && page.more };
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
    if (this.timers.has(id) || !this.s.devices.online(id)) return;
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

/** What a row points at, sent ahead of it: its chat, parent task, manager, space and the stored files it names. */
function needs(wire: Wire): Array<[string, string]> {
  const row = wire.s;
  if (!row || !TABLE.has(wire.k)) return [];
  const out: Array<[string, string]> = [];
  const add = (kind: string, key: unknown) => { if (typeof key === 'string' && key) out.push([kind, key]); };
  if (wire.k === 'messages' || wire.k === 'tasks' || wire.k === 'chat_notes') add('conversations', row.conversation_id);
  if (wire.k === 'tasks') add('tasks', row.parent_id);
  if (wire.k === 'calendar_events') add('tasks', row.task_id);
  if (wire.k === 'agents') add('agents', row.manager_id);
  if (wire.k === 'agents' || wire.k === 'conversations') add('spaces', row.space_id);
  if (wire.k !== 'files') for (const file of filesIn(row)) add('files', file);
  return out;
}

/** The running sync of each runtime (rpc/handlers/receipts.ts serves a phone's or browser's requests). */
export const running = new WeakMap<object, DeviceSync>();
