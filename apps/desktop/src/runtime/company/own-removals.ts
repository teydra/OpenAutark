// Whether a device that is out was taken out by its own person (24.12.2026). Stanislaus, on his own phone that asked for an
// Accept: "That's my own phone." So a device its own person removed comes back with one tap through another company of theirs
// (remote/standing.ts); one that another person took out, or of which nobody can say who did, still asks for an Accept.
// A signed removal names only the PC that signed it, and a PC that passes one on signs it again under its own key: neither says
// who pressed Remove. So the person's own word is noted where they press it (rpc/handlers/devices.ts), with the removed key and
// the time of that very removal: a removal before or after it is not covered. The person's other PCs hear the note over the link,
// because the tap is often answered there; a PC of anybody else neither gets it nor is believed.
// Without a note the answer is yes only where nobody else can have done it: no other person was in the company then or since.
// Agents are no person. Whoever left counts for as long as they may have been in; whoever was invited and never had a device
// could press nothing and does not count.
// Owns: kv 'company'/'own-removals' (the newest MAX_NOTES), the link method that carries them, and this one answer.
// Never: removes or lets in a device by itself, says anything about another person's device, changes a removal (state.ts).

import type { Bus } from '../bus.ts';
import type { Clock, Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { DeviceMesh } from '../devices/mesh.ts';
import { DevicesRepo } from '../devices/repo.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';
import type { Removal } from '../../shared/company/index.ts';
import type { Person } from '../../shared/model/people.ts';
import { HeardList, removalsOf, SKEW_MS } from './heard.ts';
import { liveDevice } from './rules.ts';

/** The person's own removals, told to their other PCs. */
export const OWN_REMOVALS_METHOD = 'company.ownRemovals';
const NS = 'company', KEY = 'own-removals';
export const MAX_NOTES = 64;
const TELL_MS = 5_000;

/** The person themselves took the device with this key out, by the removal of this time. */
export type OwnRemoval = Pick<Removal, 'key' | 'at'>;

export interface OwnRemovalsDeps {
  db: Db;
  clock: Clock;
  log: Logger;
  bus: Bus;
  numbers(): Numbers | undefined;
  company: { readonly selfKey: string; remove(key: string): void };
  mesh: Pick<DeviceMesh, 'register' | 'call' | 'online'>;
  /** The company's person with this record id, for who left and who never joined; not known: they count. */
  person(ref: string): Person | undefined;
  /** Whether that PC of the list really is its person's (remote/profile-pc.ts proven): only such a one hears the notes and is believed. */
  proven(key: string): boolean;
}

const isNote = (value: unknown): value is OwnRemoval => {
  const { key, at } = (value ?? {}) as Partial<OwnRemoval>;
  return typeof key === 'string' && /^[\w-]{43}$/.test(key) && Number.isSafeInteger(at) && at! > 0;
};
const same = (a: OwnRemoval, b: OwnRemoval): boolean => a.key === b.key && a.at === b.at;

export class OwnRemovals {
  private readonly deps: OwnRemovalsDeps;
  /** What each of the person's PCs that is online heard last. */
  private readonly told = new Map<string, string>();
  private off?: () => void;
  constructor(deps: OwnRemovalsDeps) { this.deps = deps; }

  start(): void {
    this.deps.mesh.register(OWN_REMOVALS_METHOD, async (params, from) => ({ ok: true, kept: this.hear((params as { removals?: unknown } | null)?.removals, from) }), ['ceo']);
    this.off = this.deps.bus.on('device.upserted', (device) => {
      if (!device || device.self || device.kind !== 'pc') return;
      if (device.status === 'online') void this.tell(device.id); else this.told.delete(device.id);
    });
  }

  stop(): void { this.off?.(); this.off = undefined; }

  /** Removes the device with this key from the company as its own person's word: call it only where they pressed Remove themselves. */
  remove(key: string): void {
    const { company, db } = this.deps;
    const numbers = this.deps.numbers();
    const own = numbers && liveDevice(numbers, key)?.user === numbers.self()?.user;
    const kept = () => removalsOf(db).find((one) => one.key === key);
    const before = kept();
    company.remove(key);
    const removal = kept();
    // only the removal this very call signed: where a later one of somebody else is kept, that one counts
    if (!own || !removal || removal.by !== company.selfKey || (before && same(before, removal))) return;
    this.keep([removal]);
    this.tellAll();
  }

  /** Whether this device of this PC's own person, which is out, was taken out by nobody but that person (see the header). */
  by(row: DeviceEntry): boolean {
    const numbers = this.deps.numbers();
    const user = numbers?.self()?.user;
    if (!numbers || user === undefined || row.user !== user || row.removedAt === undefined) return false;
    const heard = new HeardList(this.deps.db, numbers);
    const kept = heard.of(row.key);
    // of a phone that was paired again only what came after that pairing is about this entry
    const about = [kept && { removal: kept, words: heard.note(row.key)?.words }, kept && heard.note(row.key)?.first]
      .flatMap((one) => (one && one.removal.at >= row.addedAt ? [one] : []));
    const removals = about.map((one) => one.removal);
    const earliest = Math.min(...removals.map((one) => one.at));
    const notes = this.notes();
    // a row that ended before the first of them was ended by a word that nobody signed
    if (removals.length > 0 && row.removedAt >= earliest && removals.every((removal) => notes.some((note) => same(note, removal)))) return true;
    const signers = about.flatMap((one) => [one.removal, ...(one.words ?? [])]).map((word) => word.by);
    return signers.every((key) => numbers.deviceByKey(key)?.user === user) && this.alone(numbers, user, Math.min(row.removedAt, earliest));
  }

  /** Whether no other person can have been in this company at `at` or since. */
  private alone(numbers: Numbers, user: number, at: number): boolean {
    const users = numbers.users();
    const rows = numbers.devices({ withRemoved: true });
    if (rows.some((row) => !users.some((one) => one.n === row.user))) return false; // a device of somebody the list no longer names
    return users.every((one) => {
      if (one.n === user || one.kind !== 'human') return true;
      const person = this.deps.person(one.ref);
      const theirs = rows.filter((row) => row.user === one.n);
      if (!person) return false;
      if (!theirs.length && person.status === 'invited' && person.joinedAt === undefined) return true;
      const before = (time: number | undefined) => time !== undefined && time + SKEW_MS < at;
      return person.status === 'revoked' && before(person.revokedAt) && theirs.every((row) => before(row.removedAt));
    });
  }

  /** The kept notes, the newest first; one of a phone that was paired again since is over. */
  private notes(): OwnRemoval[] {
    const numbers = this.deps.numbers();
    const kept = new KvRepo(this.deps.db).get<OwnRemoval[]>(NS, KEY) ?? [];
    return kept.filter((note) => { const live = numbers && liveDevice(numbers, note.key); return !live || live.addedAt <= note.at; });
  }

  /** Every PC keeps the same ones, the newest by the removal's own time; whether something new stays. */
  private keep(more: readonly OwnRemoval[]): boolean {
    const before = this.notes();
    const added = more.filter((note, i) => !before.some((one) => same(one, note)) && more.findIndex((one) => same(one, note)) === i);
    if (!added.length) return false;
    const all = [...before, ...added.map(({ key, at }) => ({ key, at }))].sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1)).slice(0, MAX_NOTES);
    new KvRepo(this.deps.db).set(NS, KEY, all, this.deps.clock.now());
    const stays = this.notes();
    return added.some((note) => stays.some((one) => same(one, note)));
  }

  /** What a linked PC says; believed only from a PC that this company's list gives to this PC's own person. */
  private hear(said: unknown, from: string): boolean {
    if (!Array.isArray(said) || !this.isOwnPc(from)) return false;
    const fresh = this.keep(said.slice(0, MAX_NOTES).filter(isNote));
    if (fresh) this.tellAll(); // one of the person's PCs may be linked only with this one
    return fresh;
  }

  private isOwnPc(deviceId: string): boolean {
    const numbers = this.deps.numbers();
    const user = numbers?.self()?.user;
    const key = new DevicesRepo(this.deps.db).get(deviceId)?.publicKey;
    const listed = numbers && user !== undefined && key !== this.deps.company.selfKey ? liveDevice(numbers, key) : undefined;
    return key !== undefined && listed?.kind === 'pc' && listed.user === user && this.deps.proven(key);
  }

  private tellAll(): void {
    for (const record of new DevicesRepo(this.deps.db).list({ kinds: ['pc'] })) if (!record.self) void this.tell(record.id);
  }

  /** Tells one PC of the person what is noted here; one that did not hear it is told at the next link-up. */
  private async tell(deviceId: string): Promise<void> {
    const { mesh, log } = this.deps;
    const removals = this.notes();
    const text = JSON.stringify(removals);
    if (!removals.length || this.told.get(deviceId) === text || !mesh.online(deviceId) || !this.isOwnPc(deviceId)) return;
    this.told.set(deviceId, text);
    try { await mesh.call(deviceId, OWN_REMOVALS_METHOD, { removals }, undefined, TELL_MS); }
    catch (error) {
      if (this.told.get(deviceId) === text) this.told.delete(deviceId);
      log.info('the person\'s other PC did not hear which devices they removed themselves', { error: String((error as Error)?.message ?? error) });
    }
  }
}
