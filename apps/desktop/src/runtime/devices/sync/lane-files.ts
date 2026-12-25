// The files that wait for their way, one piece after the other (the rule and its reasons: lane.ts).
// Owns: the waiting files, their bytes so far and their order. Never: says which file has to wait, and never writes a sealed
// one (a browser's sign-ins) to the disk.

import { createHash } from 'node:crypto';
import { appendFile, chmod, copyFile, mkdir, readdir, rm, stat, truncate, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setImmediate as breath } from 'node:timers/promises';
import type { RuntimeServices } from '../../contracts.ts';
import { KvRepo } from '../../store/kv.ts';
import { againIn } from '../../../shared/flow/again.ts';
import { errorText, unref } from '../basics.ts';
import { PIECE, Pace, hashFile, pullPiece } from '../files/index.ts';
import { allowanceOf, limited, type Allowance } from '../folders/allowance.ts';
import { linkLost } from '../send-resume.ts';
import type { Wire } from './kinds/kind.ts';
import { fileActivity } from './lane-activity.ts';
import { tunnelAt, visitFiles, watchVisits, type Visit } from './lane-visit.ts';
import { candidates, miss, source, type Sources, type Want } from './lane-sources.ts';
export type { Want } from './lane-sources.ts';
import type { DeviceSync } from './pull.ts';

const NS = 'sync.lane';
/** The largest piece over the tunnel. */
const FAR_PIECE = 256 * 1024;
/** What is here of an older version is worth asking about from this size on. */
const WORTH = 4 * 1024;
/** After a piece that failed for its file (not for the link). */
const AGAIN = { first: 30_000, max: 60 * 60_000 };
/** A device whose link dropped, and one that said its share of the day is used up, is asked again after this. */
const LOST_MS = 30_000;
const LIMITED_MS = 10 * 60_000;
/** How often what waits is looked at when nothing calls for it, and how often it is gone through for what is settled. */
const LOOK_MS = 10 * 60_000;
const SWEEP_MS = 5 * 60_000;
/** A file that waits no longer than this is on its way; what the person sees changes at most this often while files come. */
const SHOWN_MS = 60_000;
const TELL_MS = 30_000;

/** A waiting file as STATUS.md names it, and what is still to come of it. `failed`: at its last try something else than the way was wrong (a full disk, another file there). */
export interface WaitingFile { name: string; left: number; failed?: true }

/** What is kept of a waiting file: its line to apply again (a kind without `arrived`) and where that came from, and the version the bytes here belong to. */
interface Kept extends Sources { wire?: Wire; from?: string; at: number; since: number; of?: string; plain?: true }
interface Item extends Kept {
  /** The bytes here (of the version `of`), a sealed one's themselves, and the file's size as its holder says it. */
  have: number;
  held?: Buffer;
  size?: number;
  /** Its holder said that a version did not go on from the older one: the next ones will not either. */
  rewritten?: true;
  /** What it took so far: a file that changes faster than it comes steps back behind the others. */
  spent: number;
  /** Only a transfer from offset zero from one PC tells us whose bytes were wrong. */
  sole?: string;
  mixed?: boolean;
  tries: number;
  next: number;
}
interface Next { item: Item; peer?: string; far: boolean }
class MixedBytes extends Error {}

const keyOf = (want: Pick<Want, 'kind' | 'id'>): string => `${want.kind}/${want.id}`;
const newer = (a: Pick<Wire, 'l' | 'at' | 'by'>, b: Pick<Wire, 'l' | 'at' | 'by'>): boolean => (a.l !== b.l ? a.l > b.l : a.at !== b.at ? a.at > b.at : a.by > b.by);
const begun = (item: Item): boolean => item.of === item.want.sha;
const sizeOf = (item: Item): number | undefined => item.want.size ?? item.size;
const whole = (item: Item): boolean => begun(item) && item.have >= (sizeOf(item) ?? Infinity);
/** What is still to come; one that is not begun may go on from the older version here. */
const restOf = (item: Item): number => {
  const size = sizeOf(item) ?? PIECE;
  const here = begun(item) ? [item.have] : item.plain || item.rewritten ? [] : [item.have, item.want.old ?? 0];
  return size - Math.max(0, ...here.filter((bytes) => bytes <= size));
};

/** The same for people: only what is really here counts. */
const leftOf = (item: Item): number => Math.max(0, (sizeOf(item) ?? 0) - (begun(item) ? item.have : 0));
const titleOf = ({ sealed, ask }: Want): string => (sealed ? `browser sign-ins of ${ask.agentId}` : `${ask.rel}${ask.agentId ? ` (home project of ${ask.agentId})` : ''}`);

export class Lane {
  private readonly sync: DeviceSync;
  private readonly s: RuntimeServices;
  private readonly kv: KvRepo;
  private readonly dir: string;
  private readonly allowance: Allowance;
  private readonly items = new Map<string, Item>();
  private readonly paces = new Map<string, { far: boolean; pace: Pace }>();
  /** Devices not asked for a while, for what has at least `rest` bytes to come. */
  private readonly pauses = new Map<string, { until: number; rest: number }>();
  /** How each device was reached last. */
  private readonly ways = new Map<string, string>();
  private readonly loaded: Promise<void>;
  private readonly off: () => void;
  private counted?: { at: number; by: Map<string, { files: number; bytes: number }> };
  private told = new Map<string, number>();
  private toldAt = 0;
  private sweptAt = -Infinity;
  private turn = 0;
  /** The moment the last look at what waits went by: what was not due then gets the next timer, also when it is due by now. */
  private looked = { now: 0, clock: 0 };
  private busy = false;
  private stopped = false;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(sync: DeviceSync) {
    this.sync = sync;
    this.s = sync.s;
    this.kv = new KvRepo(this.s.db);
    this.dir = path.join(this.s.paths.data, 'share', 'waiting');
    this.allowance = allowanceOf(this.s);
    for (const { key, value } of this.kv.list<Kept>(NS)) this.items.set(key, { ...value, ...(value.want.sealed ? { of: undefined } : {}), have: 0, spent: 0, tries: 0, next: 0 });
    this.loaded = this.load();
    const off = this.s.bus.on('device.upserted', (device) => this.reached(device.id, device.status === 'online' ? device.via ?? 'direct' : ''));
    const unwatch = watchVisits(this.s, () => this.wake());
    this.off = () => { off(); unwatch(); };
    this.wake();
  }

  stop(): void {
    this.stopped = true;
    this.off();
    clearTimeout(this.timer);
  }

  get transferring(): boolean { return this.busy; }

  filesAt(): number | undefined { return this.items.size ? visitFiles(this.s, this.visits(), false, this.looked.clock) : undefined; }

  private *visits(): Iterable<Visit> {
    for (const item of this.items.values()) {
      if (whole(item)) continue;
      const peers = candidates(item);
      if (!peers.length) continue;
      const rest = restOf(item);
      yield { peers, at: tunnelAt(item, rest), rest, settled: () => this.settled(item) };
    }
  }

  /** Whether exactly this version waits here. */
  has(want: Want): boolean { return this.items.get(keyOf(want))?.want.sha === want.sha; }

  /** Notes a file that waits, or that one more device has it; a newer version takes the older one's place. */
  wait(want: Want, wire?: Wire, from?: string): void {
    const now = this.s.clock.now();
    const old = this.items.get(keyOf(want));
    if (old?.wire && wire && newer(old.wire, wire)) return;
    const item: Item = old ?? { want, at: now, since: now, have: 0, spent: 0, tries: 0, next: 0 };
    const same = old !== undefined && old.want.sha === want.sha;
    const peers = same ? [...new Set([...old.want.peers, ...want.peers])] : want.peers;
    const known = same && peers.length === old.want.peers.length && (!wire || old.wire?.l === wire.l);
    if (!same) Object.assign(item, { at: now, tries: 0, next: 0, plain: undefined, size: undefined, failed: undefined, missed: undefined, mixed: undefined, prefer: undefined });
    else if (peers.length > item.want.peers.length) {
      if (item.failed && !item.missed && item.want.peers.length === 1) item.missed = [...item.want.peers];
      Object.assign(item, { failed: undefined, tries: 0, next: 0 });
    }
    item.want = { ...want, peers };
    if (wire) Object.assign(item, { wire, from });
    this.items.set(keyOf(want), item);
    if (!known) this.save(item);
    this.wake();
  }

  /** The whole file, copied to `temp`, when its bytes are here. */
  async file(want: Want, temp: string): Promise<string | undefined> {
    const item = this.items.get(keyOf(want));
    if (!item || item.want.sha !== want.sha || !whole(item) || want.sealed) return undefined;
    try {
      await copyFile(this.partOf(want), temp);
      if (await hashFile(temp) === want.sha) return temp; // checked on the copy: a newer version may take the part's place meanwhile
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
    await rm(temp, { force: true }).catch(() => undefined);
    return undefined;
  }

  /** The bytes of a sealed one, when they are here. */
  bytes(want: Want): Buffer | undefined {
    const item = this.items.get(keyOf(want));
    return item?.held && item.want.sha === want.sha && whole(item) && shaOf(item.held) === want.sha ? item.held : undefined;
  }

  /** What waits longer than a moment for its way, per device that has it. */
  waiting(fresh = false): Map<string, { files: number; bytes: number }> {
    if (!fresh && this.counted && performance.now() - this.counted.at < 1000) return this.counted.by;
    const by = new Map<string, { files: number; bytes: number }>();
    for (const item of this.shown()) {
      if (item.failed) continue;
      for (const peer of item.want.peers) {
        const sum = by.get(peer) ?? { files: 0, bytes: 0 };
        by.set(peer, { files: sum.files + 1, bytes: sum.bytes + leftOf(item) });
      }
    }
    this.counted = { at: performance.now(), by };
    return by;
  }

  /** The files `device` has that wait here longer than a moment, the failed ones too, the oldest first. */
  files(device: string): WaitingFile[] {
    return this.shown().filter(({ want }) => want.peers.includes(device))
      .map((item) => ({ name: titleOf(item.want), left: leftOf(item), ...(item.failed ? { failed: true as const } : {}) }));
  }

  private shown(): Item[] {
    const now = this.s.clock.now();
    return [...this.items.values()].filter(({ since }) => now - since >= SHOWN_MS);
  }

  // ---------------------------------------------------------------- one piece after the other

  private wake(): void { void this.work().catch((error) => this.s.log.info('waiting files rest', { error: errorText(error) })); }

  private async work(): Promise<void> {
    if (this.busy || this.stopped) return;
    this.busy = true;
    try {
      await this.loaded;
      if (performance.now() - this.sweptAt > SWEEP_MS) await this.sweep();
      for (let next: Next | undefined; !this.stopped && (next = this.pick());) {
        const { item, peer, far } = next;
        const { want } = item;
        try {
          if (this.settled(item)) { await this.forget(item); continue; }
          if (!whole(item)) await this.fetch(item, want, peer!, far);
          if (!this.stopped && whole(item)) { await this.deliver(item, item.want); fileActivity(this.s); }
        } catch (error) {
          if (!this.stopped) await this.failed(item, want, peer, error);
        }
        if (performance.now() - this.toldAt > TELL_MS) this.tell();
      }
    } finally {
      this.busy = false;
      this.plan();
    }
    if (!this.stopped) this.tell();
  }

  /** What comes next: one whose bytes are here; else sign-ins, then a straight way before the tunnel, there what the day's share allows. */
  private pick(): Next | undefined {
    const [now, clock] = [performance.now(), this.s.clock.now()];
    this.looked = { now, clock };
    const devices = this.s.devices.list();
    const ways = new Map<string, 'near' | 'far' | undefined>();
    const wayTo = (id: string) => {
      if (!ways.has(id)) ways.set(id, !this.s.devices.online(id) ? undefined : this.allowance.far(id, devices) ? 'far' : 'near');
      const pause = this.pauses.get(id);
      return (rest: number) => (pause && pause.until > now && rest >= pause.rest ? undefined : ways.get(id));
    };
    const oldest = ++this.turn % 4 === 0;
    let best: { next: Next; rank: number[] } | undefined;
    for (const item of this.items.values()) {
      const retry = item.next <= now;
      if (!retry && (whole(item) || item.failed || item.mixed || !item.missed?.length)) continue;
      if (whole(item)) return { item, far: false };
      const rest = restOf(item);
      const chosen = source(item, (id) => wayTo(id)(rest), () => clock >= tunnelAt(item, rest) && this.allowance.room(rest), retry);
      if (!chosen) continue;
      const size = Math.ceil(Math.log2(Math.max(1, (rest + item.spent) / (64 * 1024))));
      const rank = [item.want.sealed ? 0 : 1, chosen.far ? 1 : 0, item.held ? 0 : 1, ...(oldest ? [item.since] : [size, -item.at])]; // a sealed one that began is finished first: it stands in memory
      if (!best || before(rank, best.rank)) best = { next: { item, ...chosen }, rank };
    }
    return best?.next;
  }

  /** Asks `peer` for the next piece of `want` and puts it where it belongs. */
  private async fetch(item: Item, want: Want, peer: string, far: boolean): Promise<void> {
    const part = this.partOf(want);
    const goesOn = item.of === want.sha;
    const older = goesOn || item.plain || want.sealed ? undefined : await this.older(item, want);
    const piece = await pullPiece(async (offset, ask) => {
      const answer = await this.s.devices.call(peer, 'sync.file', { ...want.ask, offset, ...ask, lane: 1 }) as { data?: unknown } | undefined;
      const bytes = typeof answer?.data === 'string' ? answer.data.length * 0.75 : 0;
      item.spent += bytes;
      this.allowance.carried(peer, bytes);
      return answer;
    }, goesOn ? item.have : 0, this.paceOf(peer, far), older && { size: older.size, sha: older.sha });
    if (this.stopped) return;
    if (older && piece.at === 0) item.rewritten = true;
    const size = want.size ?? piece.size;
    // Larger there than asked: it grew since, and its beginning may still be what was asked for (the hash tells).
    if (piece.size < size || (item.plain && piece.size > size)) throw new Error('another file is there');
    const bytes = piece.bytes.subarray(0, Math.max(0, size - piece.at));
    if (!bytes.length && piece.at < size) throw new Error('it ended early there');
    if (want.sealed) {
      item.held = goesOn && item.held ? Buffer.concat([item.held, bytes]) : bytes;
    } else {
      await mkdir(this.dir, { recursive: true }); // also for one that goes on: somebody may have emptied the folder
      if (older && piece.at === older.size) {
        if (older.file !== part) { await copyFile(older.file, part); await chmod(part, 0o600); }
        await truncate(part, older.size);
      } else if (!goesOn) {
        await writeFile(part, '', { mode: 0o600 });
      }
      await appendFile(part, bytes);
    }
    fileActivity(this.s);
    item.sole = piece.at === 0 || (goesOn && item.sole === peer) ? peer : undefined;
    item.have = piece.at + bytes.length;
    if (item.want.sha === want.sha) item.size = size;
    if (goesOn) return; // one piece does not prove a previously missing copy is good
    item.of = want.sha;
    this.save(item);
  }

  /** The most that is here of an older version: what came of it, or the file on this disk. */
  private async older(item: Item, want: Want): Promise<{ file: string; size: number; sha: string } | undefined> {
    const base = want.base ? { file: want.base, size: (await stat(want.base).catch(() => undefined))?.size ?? 0 } : undefined;
    const best = [{ file: this.partOf(want), size: item.have }, ...(base ? [base] : [])]
      .filter(({ size }) => size >= WORTH && size <= (want.size ?? Infinity))
      .sort((a, b) => b.size - a.size)[0];
    const sha = best && await hashFile(best.file, best.size).catch(() => undefined);
    return sha ? { ...best, sha } : undefined;
  }

  /** The bytes are here: the kind writes it now. What it does not take keeps them and is tried again. */
  private async deliver(item: Item, want: Want): Promise<void> {
    let left = true;
    if (item.wire) {
      const from = [item.from!, ...want.peers].map((id) => this.sync.peer(id)).find(Boolean);
      if (!from) throw new Error('the device it came from is not known here');
      left = (await this.sync.apply([item.wire], from, false)).length > 0;
    } else {
      await this.sync.kinds.get(want.kind)!.arrived!(want.id);
    }
    if (this.stopped || item.want.sha !== want.sha) return;
    if (this.settled(item)) return this.forget(item);
    if ((item.held ? shaOf(item.held) : await hashFile(this.partOf(want))) !== want.sha) {
      Object.assign(item, { have: 0, held: undefined, of: undefined, plain: true });
      if (!item.sole) throw new MixedBytes('other bytes arrived from several sources');
      throw new Error('other bytes arrived');
    }
    if (left) throw new Error('it could not be put in place yet');
    await this.forget(item); // nothing here wants it any more
  }

  /** A lost link or a full tunnel pauses the device. A failure only counts against the PC we actually asked. */
  private async failed(item: Item, want: Want, peer: string | undefined, error: unknown): Promise<void> {
    const now = performance.now();
    if (peer && linkLost(error)) { this.pauses.set(peer, { until: now + LOST_MS, rest: 0 }); return; }
    if (peer && limited(error)) { this.pauses.set(peer, { until: now + LIMITED_MS, rest: restOf(item) }); return; }
    if (item.want.sha !== want.sha) return;
    if (!want.sealed && item.have) item.have = (await stat(this.partOf(want)).catch(() => undefined))?.size ?? 0;
    if (item.want.sha !== want.sha) return;
    item.mixed = error instanceof MixedBytes;
    if (item.mixed) {
      // Even a PC that had no copy before has just sent the tail. Give it a clean turn.
      item.prefer = peer;
      if (peer) {
        item.missed = item.missed?.filter((id) => id !== peer);
        item.failed = undefined;
      }
    } else miss(item, peer);
    this.save(item);
    item.next = now + againIn(++item.tries, AGAIN); // pick still lets an untried source through
    this.s.log.info('waiting file not taken', { kind: want.kind, error: errorText(error) });
  }

  // ---------------------------------------------------------------- what waits

  /** Whether nothing is left to do: the kind waits for another version or none, or its line here is as new. */
  private settled({ want, wire }: Item): boolean {
    if (!wire) return this.sync.kinds.get(want.kind)?.waits?.(want.id) !== want.sha;
    const line = this.sync.feed.get(wire.k, wire.id);
    return line !== undefined && (line.l !== 0 || wire.l !== 0) && !newer(wire, line); // two from before any sync: the write decides (apply.ts newer)
  }

  private async forget(item: Item): Promise<void> {
    this.items.delete(keyOf(item.want));
    this.kv.delete(NS, keyOf(item.want));
    if (item.have && !item.want.sealed) await rm(this.partOf(item.want), { force: true }).catch(() => undefined);
  }

  /** Lets go what came another way meanwhile and what no device here has any more. */
  private async sweep(): Promise<void> {
    this.sweptAt = performance.now();
    const known = new Set(this.s.devices.list().map(({ id }) => id));
    let looked = 0;
    for (const item of [...this.items.values()]) {
      if (++looked % 200 === 0) await breath();
      if (this.stopped) return;
      if (this.items.get(keyOf(item.want)) === item && (this.settled(item) || !item.want.peers.some((id) => known.has(id)))) await this.forget(item);
    }
  }

  /** What is on the disk of the files that wait; the rest there belongs to none. */
  private async load(): Promise<void> {
    const items = new Map([...this.items].map(([key, item]) => [nameOf(key), item]));
    for (const name of await readdir(this.dir).catch(() => [])) {
      const item = items.get(name);
      const file = path.join(this.dir, name);
      if (item) item.have = (await stat(file).catch(() => undefined))?.size ?? 0;
      else if (name.endsWith('.part')) await rm(file, { force: true }).catch(() => undefined);
    }
  }

  private save({ want, wire, from, at, since, of, failed, missed, plain, prefer }: Item): void { this.kv.set(NS, keyOf(want), { want, wire, from, at, since, of, failed, missed, plain, prefer } satisfies Kept, this.s.clock.now()); }

  private partOf(want: Want): string { return path.join(this.dir, nameOf(keyOf(want))); }

  private paceOf(peer: string, far: boolean): Pace {
    const known = this.paces.get(peer);
    if (known?.far === far) return known.pace;
    const pace = new Pace(far ? FAR_PIECE : PIECE);
    this.paces.set(peer, { far, pace });
    return pace;
  }

  /** A device came, went or is reached another way: what it has is tried at once. */
  private reached(id: string, way: string): void {
    if (this.ways.get(id) === way) return;
    this.ways.set(id, way);
    if (!way) return;
    this.pauses.delete(id);
    for (const item of this.items.values()) if (item.tries < 3 && item.want.peers.includes(id)) item.next = 0; // one that keeps failing waits its time, however often the link comes back
    this.wake();
  }

  /** The next look: when a file or a device is due again, or a new one waits long enough to be told. */
  private plan(): void {
    clearTimeout(this.timer);
    if (this.stopped || !this.items.size) return;
    const [now, clock] = [performance.now(), this.s.clock.now()];
    let ms = LOOK_MS;
    try { ms = Math.min(ms, (visitFiles(this.s, this.visits(), true, this.looked.clock) ?? Infinity) - clock); }
    catch (error) { this.s.log.info('file visit deferred', { error: errorText(error) }); } // keep normal retries
    for (const { until } of this.pauses.values()) if (until > this.looked.now) ms = Math.min(ms, until - now);
    for (const { next, since } of this.items.values()) {
      if (next > this.looked.now) ms = Math.min(ms, next - now);
      if (clock - since < SHOWN_MS) ms = Math.min(ms, SHOWN_MS);
    }
    this.timer = unref(setTimeout(() => this.wake(), Math.max(1000, ms)));
  }

  /** Whoever shows the devices hears that another number of files waits for one. */
  private tell(): void {
    this.toldAt = performance.now();
    const now = new Map([...this.waiting(true)].map(([id, { files }]) => [id, files]));
    const changed = [...new Set([...now.keys(), ...this.told.keys()])].filter((id) => now.get(id) !== this.told.get(id));
    this.told = now;
    if (changed.length) for (const device of this.s.devices.list()) if (changed.includes(device.id)) this.s.bus.emit('device.upserted', device);
  }
}

const shaOf = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const nameOf = (key: string): string => `${createHash('sha256').update(key).digest('hex')}.part`;
const before = (a: readonly number[], b: readonly number[]): boolean => {
  const at = a.findIndex((value, index) => value !== b[index]);
  return at >= 0 && a[at] < b[at];
};
