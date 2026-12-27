// The device marks of this company (2.1.163, 22.12.2026): by which key which device came in, so that one device is one entry.
// A device says its mark (shared/company/about.ts: a hash of what its system gives it) when it pairs and at each link; this
// PC says its own (own-mark.ts). What is kept is that mark hashed again with the company's private key: two companies hold
// different values for one phone and cannot find out that it is the same, and the mark as said is never stored or passed on.
// Beside it stand when the device was last linked and, for an entry that went, which one took its place (`into`) and which
// pairing that was said of (`about`): one paired again under its key since and then taken out was taken out by a person.
// The company's PCs tell each other at every link-up and when something changed (company.marks): from a CEO's device
// everything counts, from another one only what it says about its own person's devices. A phone that stands twice is told of
// at each link that begins, and before the later of two entries ends, every PC that may end one is asked (agreed). twins.ts
// decides; the rows that end go by the company's own removal (removals.ts), so their keys and numbers are never given again.
// A member's device ends only that member's own phones. The PC inside a phone (caps.onPhone) has no mark, is never merged,
// and follows its phone's entry – to another key only by the same mark: what a person accepted in a phone's place may be
// another phone.
// That it leaves with a phone a person took out is for the one who does so to say (remove.ts), never to be read from a removal:
// the word that the entry was only merged into another may still be on its way, or lost at a PC on an older version.
// Owns: the kept marks, their exchange, and acting on twins.ts. Never: a name as proof, or a raw mark in the database.

import { createHash } from 'node:crypto';
import type { Clock, Logger, RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { CompanyKeys } from '../company/keys.ts';
import { isCeo, liveDevice, saysRemoved } from '../company/rules.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { MARKS_NS } from '../numbers/merged.ts';
import { pairingOf, tookLater, tookPlace, type Pairing, type Took } from '../numbers/pairing.ts';
import { KvRepo } from '../store/kv.ts';
import { isMark } from '../../shared/company/index.ts';
import { EVERY_LINK, type DeviceMesh } from './mesh.ts';
import type { DevicesRepo } from './repo.ts';
import { cameLater, mergesOf, staysBeside, type TwinRow } from './twins.ts';

export const MARKS_METHOD = 'company.marks';
/** How many entries one message carries, and how many about unknown keys wait for the lists. */
const MOST = 256;
/** A row seen only this shortly after it was made was seen by its pairing, not by a link. */
const PAIRING_MS = 60_000;
/** How long after the other PCs were asked about two entries they are asked about them again. */
const ASK_AGAIN_MS = 60_000;

/**
 * What is kept for a device key, by this PC's clock; `at`: when the mark was said, `linkedAt`: when it was last known to be
 * linked – for a phone when that link began, because a dead one may look open for hours –, `seenAt`: when a phone's link last
 * looked open on another PC, `knownAt`: when this PC first heard anything about the key.
 */
export interface MarkEntry extends Took { mark?: string; at?: number; linkedAt?: number; seenAt?: number; knownAt?: number }
interface Told extends MarkEntry { key: string }
/** The same on the wire: how long ago instead of when, because two PCs' clocks may be hours apart; `begunAgo`: where a phone's link looked open until `linkedAgo`, when it began. */
interface Sent extends Took { key: string; mark?: string; saidAgo?: number; linkedAgo?: number; begunAgo?: number }

export interface MarksDeps {
  db: Db;
  clock: Clock;
  log: Logger;
  bus: RuntimeServices['bus'];
  numbers(): Numbers | undefined;
  repo: Pick<DevicesRepo, 'get' | 'list' | 'self'>;
  selfKey: string;
  keys: Pick<CompanyKeys, 'has' | 'sign' | 'onChange'>;
  mesh: Pick<DeviceMesh, 'register' | 'call' | 'online' | 'updateSelf'>;
  /** Ends these rows for the whole company (removals.ts endEverywhere). */
  end(ids: readonly string[]): void;
  /** The agents at home on a PC's row that ends go to the row that stays; false: they did not, so the row stays too. */
  agentsFollow(from: string, to: string): boolean;
  /** This PC's own mark (own-mark.ts); undefined: it has none. */
  own?(): Promise<string | undefined>;
}

const isKey = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const isAge = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** A pairing as another PC names it; undefined: none. */
function readPairing(value: unknown): Pairing | undefined {
  const { n, ref, addedAt } = (value ?? {}) as Record<keyof Pairing, unknown>;
  if (!isAge(n) || !isAge(addedAt)) return undefined;
  return { n, addedAt, ...(typeof ref === 'string' && ref.length <= 64 ? { ref } : {}) };
}

/** An entry from another PC, every field checked; undefined: none. */
function readTold(value: unknown, now: number): Told | undefined {
  const { key, mark, saidAgo, linkedAgo, begunAgo, into, about } = (value ?? {}) as Record<keyof Sent, unknown>;
  const pairing = readPairing(about);
  if (!isKey(key)) return undefined;
  const [linkedAt, begunAt] = [linkedAgo, begunAgo].map((ago) => (isAge(ago) && ago < now ? now - ago : undefined));
  return {
    key, ...(isMark(mark) ? { mark, at: isAge(saidAgo) ? Math.max(0, now - saidAgo) : 0 } : {}),
    ...(linkedAt === undefined ? {} : begunAt === undefined ? { linkedAt } : { linkedAt: begunAt, seenAt: linkedAt }),
    ...(isKey(into) && into !== key ? { into, ...(pairing ? { about: pairing } : {}) } : {}),
  };
}

export class DeviceMarks {
  private readonly deps: MarksDeps;
  /** The marks said to this PC since it started, as said: hashed again when the company key comes or changes. */
  private readonly said = new Map<string, string>();
  /** Entries about keys the lists do not hold yet, with the PC that told them. */
  private readonly early = new Map<string, { entry: Told; from: string }>();
  private readonly linkedPcs = new Set<string>();
  /** When the other PCs were last asked whether an entry may end, since the last new link: `end|into` → that time. */
  private readonly asked = new Map<string, number>();
  private readonly offs: Array<() => void> = [];
  private looking = false;
  private stopped = false;

  constructor(deps: MarksDeps) { this.deps = deps; }

  start(): void {
    const { bus, keys, mesh } = this.deps;
    mesh.register(MARKS_METHOD, async (params, from) => { this.hear(params, from); return { ok: true, ...this.word((params as { ask?: unknown } | null)?.ask) }; }, EVERY_LINK);
    this.offs.push(
      bus.on('link.up', ({ deviceId }) => { this.linkedPcs.delete(deviceId); this.asked.clear(); }), // what went last over the link before may be lost, marks and questions: all again
      bus.on('device.upserted', (device) => {
        if (device.self || device.kind !== 'pc') return;
        const online = mesh.online(device.id);
        if (online === this.linkedPcs.has(device.id)) return;
        if (online) this.linkedPcs.add(device.id); else this.linkedPcs.delete(device.id);
        this.linked(this.deps.repo.get(device.id)?.publicKey);
        this.linked(this.deps.selfKey);
        if (online) this.send([device.id], this.all());
        this.look();
      }),
      bus.on('numbers.changed', () => this.look()),
      keys.onChange(() => { for (const [key, mark] of [...this.said]) this.keep(key, mark); }),
    );
    void this.deps.own?.().then((mark) => { if (mark && !this.stopped) this.says(this.deps.selfKey, mark); })
      .catch((error: unknown) => this.deps.log.warn('this PC\'s device mark could not be read', { error: String((error as Error)?.message ?? error) }));
    this.look();
  }

  stop(): void {
    this.stopped = true;
    for (const off of this.offs.splice(0)) off();
  }

  /** The mark the device with this key said to this PC since it started, as said; without a key: this PC's own. */
  saidBy(key = this.deps.selfKey): string | undefined { return this.said.get(key); }

  /** Whether the row with this key is the device that says this mark. */
  isDevice(key: string, mark: string): boolean { return isMark(mark) && this.deps.keys.has() && this.of(key).mark === this.hash(mark); }

  /** Whether a mark of the row with this key is kept, so that `isDevice` can say no as well as yes. */
  marked(key: string): boolean { return this.deps.keys.has() && this.of(key).mark !== undefined; }

  private hash(mark: string): string { return createHash('sha256').update(this.deps.keys.sign(`wf-mark-v1|${mark}`)).digest('base64url'); }

  of(key: string): MarkEntry { return new KvRepo(this.deps.db).get<MarkEntry>(MARKS_NS, key) ?? {}; }

  /** The device with this key says its mark: at its pairing, or on its own link. */
  says(key: string | undefined, mark: string | undefined): void {
    if (!key || !isMark(mark)) return;
    this.said.delete(key);
    this.said.set(key, mark);
    if (this.said.size > MOST) this.said.delete(this.said.keys().next().value!);
    this.keep(key, mark);
  }

  /** A phone's link with this PC began or ended. Only the begin shows that the phone uses this entry: an end may be noticed hours late. */
  phone(deviceId: string, online: boolean): void {
    const key = online ? this.deps.repo.get(deviceId)?.publicKey : undefined;
    this.linked(key);
    if (key && this.sameDevice(key).filter((device) => device.removedAt === undefined).length > 1) this.tell(key); // before another PC ends it as unused
    this.look();
  }

  /** The rows a person replaced at the Accept of the phone with this key ("Replace the old …"). */
  replaced(ids: readonly string[], by: string): void {
    for (const id of ids) {
      const key = this.deps.repo.get(id)?.publicKey;
      if (!key || key === by) continue;
      this.went(key, by, this.deps.numbers()?.deviceByRef(id));
    }
  }

  /** Whether the row with this key went because another one took its place – not because a person took the device out. */
  mergedAway(key: string): boolean { return this.into(this.deps.numbers(), key) !== undefined; }

  private rows(numbers: Numbers, key: string): DeviceEntry[] { return numbers.devices({ withRemoved: true }).filter((device) => device.key === key); }

  /** When this key first came in: one paired again under it is no later entry, because another PC may not have heard of that yet. */
  private came(numbers: Numbers, key: string): { key: string; addedAt: number } { return { key, addedAt: Math.min(...this.rows(numbers, key).map((row) => row.addedAt)) }; }

  /** The key of the row that took the place of this key's present one, listed here or not. */
  private into(numbers: Numbers | undefined, key: string): string | undefined {
    const kept = this.of(key);
    const row = kept.into ? numbers?.deviceByKey(key) : undefined;
    return row ? tookPlace(kept, row, this.rows(numbers!, key)) : kept.into;
  }

  /** Keeps and tells that `by` took the place of this key's row `row`. */
  private went(key: string, by: string, row: DeviceEntry | undefined): void {
    this.put(key, { ...this.of(key), into: by, about: row && pairingOf(row) });
    this.tell(key);
  }

  /** The rows of the device behind this key, removed ones too, that one first: of the key itself, else only by the same mark. */
  private sameDevice(key: string): DeviceEntry[] {
    const { mark } = this.of(key);
    return (this.deps.numbers()?.devices({ withRemoved: true }) ?? [])
      .filter((device) => device.key === key || (mark !== undefined && device.key !== undefined && this.of(device.key).mark === mark))
      .sort((a, b) => Number(b.key === key) - Number(a.key === key) || b.addedAt - a.addedAt);
  }

  /**
   * The keys this phone had here before its present one, for the account's other companies (remote/profile-phone.ts): only
   * rows that went and had its mark. One it replaced without that proof may be another phone, and stays listed there.
   */
  earlier(key: string): string[] {
    return this.sameDevice(key).filter((device) => device.kind === 'phone' && device.key !== key && device.removedAt !== undefined)
      .map((device) => device.key!).slice(0, 20);
  }

  /**
   * Another company of this account on this PC names its phone's mark and the keys the phone had there before. The phone of
   * this PC's person with that key has the mark; an earlier key's row takes it only while nothing else is known of it – it
   * has no mark of its own and never linked.
   */
  sibling(key: string, mark: string, was: readonly string[]): void {
    const numbers = this.deps.numbers();
    const user = numbers?.self()?.user;
    const mine = (one: string) => { const device = numbers && liveDevice(numbers, one); return device?.kind === 'phone' && device.user === user ? device : undefined; };
    if (mine(key)) this.says(key, mark);
    for (const one of was) {
      const device = mine(one);
      if (!device || one === key || this.of(one).mark) continue;
      const row = this.row(device);
      if (!row.online && row.linkedAt === undefined && row.seenAt === undefined) this.says(one, mark);
    }
  }

  // ---------------------------------------------------------------- keeping and telling

  private put(key: string, entry: MarkEntry): void {
    const now = this.deps.clock.now();
    new KvRepo(this.deps.db).set(MARKS_NS, key, { knownAt: now, ...entry }, now);
  }

  private linked(key: string | undefined): void { if (key) this.put(key, { ...this.of(key), linkedAt: this.deps.clock.now() }); }

  /** Keeps a mark as this company knows it; without the company key it waits for it (keys.onChange). */
  private keep(key: string, mark: string): void {
    if (!this.deps.keys.has()) return;
    const kept = this.hash(mark);
    const before = this.of(key);
    if (before.mark !== kept) {
      this.put(key, { ...before, mark: kept, at: this.deps.clock.now() });
      this.tell(key);
    }
    this.look();
  }

  /** The entries of the list, live rows first. */
  private all(): Sent[] {
    const devices = [...this.deps.numbers()?.devices({ withRemoved: true }) ?? []].sort((a, b) => (b.removedAt ?? Infinity) - (a.removedAt ?? Infinity) || b.n - a.n);
    const told: Sent[] = [];
    for (const device of devices) {
      if (!device.key || told.length >= MOST) continue;
      const entry = this.told(device.key, device);
      if (entry) told.push(entry);
    }
    return told;
  }

  private told(key: string, device = this.deps.numbers()?.deviceByKey(key)): Sent | undefined {
    const { mark, at = 0, linkedAt, seenAt, into, about } = this.of(key);
    if (!mark && !linkedAt && !into) return undefined;
    const now = this.deps.clock.now();
    const online = device?.ref !== undefined && device.removedAt === undefined && this.deps.mesh.online(device.ref);
    const last = online ? now : Math.max(linkedAt ?? 0, seenAt ?? 0);
    const ago = (time: number) => Math.max(0, now - time);
    return {
      key, ...(mark ? { mark, saidAgo: ago(at) } : {}), ...(into ? { into, ...(about ? { about } : {}) } : {}),
      ...(last ? { linkedAgo: ago(last) } : {}), ...(device?.kind === 'phone' && linkedAt && linkedAt < last ? { begunAgo: ago(linkedAt) } : {}),
    };
  }

  private tell(key: string): void {
    const entry = this.told(key);
    if (entry) this.send([...this.linkedPcs].filter((id) => this.deps.mesh.online(id)), [entry]);
  }

  private send(to: readonly string[], marks: Sent[]): void {
    if (marks.length) for (const id of to) void this.deps.mesh.call(id, MARKS_METHOD, { marks }).catch(() => undefined); // an older PC does not know it
  }

  private hear(params: unknown, from: string): void {
    const marks = (params as { marks?: unknown } | null)?.marks;
    if (!Array.isArray(marks)) return;
    for (const value of marks.slice(0, MOST)) {
      const entry = readTold(value, this.deps.clock.now());
      if (entry) this.take(entry, from);
    }
    this.look();
  }

  /** What a linked PC told about a key, as far as its word goes. */
  private take(entry: Told, from: string): void {
    const numbers = this.deps.numbers();
    const teller = numbers?.deviceByRef(from);
    if (!numbers || !teller || teller.removedAt !== undefined || entry.key === this.deps.selfKey) return; // about itself this PC knows more
    const device = numbers.deviceByKey(entry.key);
    if (!device) { this.wait(entry, from); return; }
    if (!isCeo(numbers.user(teller.user)) && teller.user !== device.user) return;
    const before = this.of(entry.key);
    const next: MarkEntry = { ...before };
    if (entry.mark && !this.said.has(entry.key) && (!before.mark || entry.at! > (before.at ?? 0))) { next.mark = entry.mark; next.at = entry.at!; }
    if (entry.linkedAt && entry.linkedAt > (before.linkedAt ?? 0)) next.linkedAt = entry.linkedAt;
    if (entry.seenAt && entry.seenAt > (before.seenAt ?? 0)) next.seenAt = entry.seenAt;
    const took = tookLater(entry, before, this.rows(numbers, entry.key));
    if (took) Object.assign(next, { into: entry.into, about: entry.about });
    if (JSON.stringify(next) !== JSON.stringify(before)) this.put(entry.key, next);
  }

  /** An entry about a key the lists do not hold yet waits for them (merge). */
  private wait(entry: Told, from: string): void {
    this.early.set(entry.key, { entry, from });
    if (this.early.size > MOST) this.early.delete(this.early.keys().next().value!);
  }

  // ---------------------------------------------------------------- acting

  /** Looks at the list once, after the step that changed it. */
  private look(): void {
    if (this.looking || this.stopped) return;
    this.looking = true;
    queueMicrotask(() => {
      this.looking = false;
      if (this.stopped) return;
      try { this.merge(); } catch (error) { this.deps.log.warn('the devices list was not looked through for one device twice', { error: String((error as Error)?.message ?? error) }); }
    });
  }

  /**
   * A PC linked here now is in use now. A phone's link that looks open keeps its own row (`online`, `seenAt`), but against
   * another row only its begin counts: the phone may have been installed again long before this PC notices the dead link.
   */
  private row(device: DeviceEntry): TwinRow {
    const { mark, at = 0, linkedAt, seenAt: open = 0, knownAt } = this.of(device.key!);
    const record = device.ref ? this.deps.repo.get(device.ref) : undefined;
    const here = record?.lastSeenAt !== undefined && record.lastSeenAt > device.addedAt + PAIRING_MS ? record.lastSeenAt : 0;
    const seenAt = Math.max(here, open) || undefined;
    const self = device.key === this.deps.selfKey;
    const online = !self && device.ref !== undefined && this.deps.mesh.online(device.ref);
    return {
      key: device.key!, user: device.user, kind: device.kind as TwinRow['kind'], addedAt: device.addedAt, self, online,
      ...(mark ? { mark, saidAt: at } : {}), ...(seenAt !== undefined ? { seenAt } : {}), ...(knownAt !== undefined ? { knownAt } : {}),
      ...(online && (device.kind === 'pc' || linkedAt === undefined) ? { linkedAt: this.deps.clock.now() } : linkedAt !== undefined ? { linkedAt } : {}),
    };
  }

  /**
   * Whether the later of two entries of one device may end now. This PC may not know that the device uses it on another PC,
   * which then ends the earlier one, and none would be left. So every PC that may end one of the two is asked for its word
   * first, and `merge` runs once more when all of them gave it. One that is away or on an older version gives none: both stay.
   */
  private agreed(numbers: Numbers, old: DeviceEntry, kept: DeviceEntry): boolean {
    const others = numbers.devices().filter((pc) => pc.kind === 'pc' && pc.key !== this.deps.selfKey
      && [old, kept].some((device) => saysRemoved(numbers.user(pc.user), device)));
    if (!others.length) return true;
    const pair = `${old.key}|${kept.key}`;
    const now = this.deps.clock.now();
    if (Math.abs(now - (this.asked.get(pair) ?? -Infinity)) < ASK_AGAIN_MS || !others.every((pc) => pc.ref !== undefined && this.deps.mesh.online(pc.ref))) return false;
    this.asked.set(pair, now);
    void Promise.all(others.map((pc) => this.ask(pc.ref!, old.key!, kept.key!))).then((words) => {
      if (words.every(Boolean) && !this.stopped) this.merge(pair);
    }).catch((error: unknown) => this.deps.log.debug('one device keeps both entries for now', { error: String((error as Error)?.message ?? error) }));
    return false;
  }

  /** Another PC's word that it keeps `into` whatever comes; what it knows of the two is taken in first. */
  private async ask(pc: string, end: string, into: string): Promise<boolean> {
    const marks = [this.told(end), this.told(into)].filter((entry) => entry !== undefined);
    const answer = await this.deps.mesh.call(pc, MARKS_METHOD, { marks, ask: [end, into] }) as { keeps?: unknown } | null;
    this.hear(answer, pc);
    return answer?.keeps === true;
  }

  /** This PC's word to one that asks whether `end` may go for `into`; nothing: it did not ask. */
  private word(asked: unknown): { keeps?: boolean; marks?: Sent[] } {
    if (!Array.isArray(asked)) return {};
    const numbers = this.deps.numbers();
    const [end, into] = asked.map((key: unknown) => (numbers && isKey(key) ? liveDevice(numbers, key) : undefined));
    if (!end?.key || !into?.key) return { keeps: false };
    return {
      keeps: staysBeside(this.row(into), this.row(end), this.deps.clock.now()),
      marks: [this.told(end.key), this.told(into.key)].filter((entry) => entry !== undefined),
    };
  }

  /** `agreed`: the pair (`end|into`) every other PC just gave its word on. */
  private merge(agreed?: string): void {
    const numbers = this.deps.numbers();
    const self = numbers?.self();
    if (!numbers || !self) return;
    for (const [key, { entry, from }] of [...this.early]) if (numbers.deviceByKey(key)) { this.early.delete(key); this.take(entry, from); }
    const rows = numbers.devices()
      .filter((device) => device.key && (device.kind === 'phone' || (device.kind === 'pc' && this.deps.repo.get(device.ref ?? '')?.caps.onPhone === undefined)))
      .map((device) => this.row(device));
    for (const { end, into } of mergesOf(rows)) {
      const old = liveDevice(numbers, end);
      const kept = liveDevice(numbers, into);
      if (!old?.ref || !kept?.ref || !saysRemoved(numbers.user(self.user), old)) continue; // a CEO's device does it
      if (cameLater(this.came(numbers, end), this.came(numbers, into)) && agreed !== `${end}|${into}` && !this.agreed(numbers, old, kept)) continue;
      if (old.kind === 'pc' && !this.deps.agentsFollow(old.ref, kept.ref)) continue;
      if (this.into(numbers, end) !== into) this.went(end, into, old);
      this.deps.log.info('one device had two entries: the one it no longer uses ends', { kind: old.kind, ended: old.n, stays: kept.n });
      this.deps.end([old.ref]);
    }
    this.follow(numbers);
  }

  /**
   * The PC inside a phone names its phone's row; when that one went it names the live one of the same device, once its mark is
   * here. Never the one a person replaced it by ("Replace the old …") on that word alone: it may be another phone, and whoever
   * took that one out would sign this PC out with it (remove.ts).
   */
  private follow(numbers: Numbers): void {
    const phone = this.deps.repo.self()?.caps.onPhone;
    const before = phone ? numbers.deviceByRef(phone) : undefined;
    if (!before?.key || before.removedAt === undefined) return;
    const now = this.sameDevice(before.key).find((device) => device.removedAt === undefined && device.kind === 'phone' && device.user === before.user);
    if (now?.ref && now.ref !== phone) this.deps.mesh.updateSelf({ caps: { onPhone: now.ref } });
  }
}
