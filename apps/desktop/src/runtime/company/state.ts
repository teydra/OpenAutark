// What two linked devices of a company tell each other at every link-up and on a change (identity-sync P5, 30.11.2026):
// 'company.state' carries the company key (the private half inside the channel – every device holds it), the receiver's
// own list row signed by the sender (so the receiver can show it to a device that has not heard of it yet), and the signed
// removals the sender keeps. This is also the one-time switch of an installation from before: the CEO device that made
// the key hands it to every device it links with, and each device signs its own certificate with it (index.ts).
// Taking in: a key of a higher generation (a new Company ID) only from a CEO user's device, else the winning key
// (keys.ts wins); rows about this device signed by the sender, at most MAX_ROWS signers kept; removals signed by any
// device of my list (rules.ts mayRemove) – the removed device's links end here and its fingerprint goes to the meeting server.
// identity-sync P6 (merged 01.12.2026): the devices list travels as units of the version-vector sync (lists first); this
// message stays for the key, the rows (per receiver, needed at the handshake before any sync) and the signed removals (any
// device passes one on, each receiver checks its signer – a unit's access checks the sender). Who signed one may be out
// itself by the time it is passed on, or be no CEO's, which an older app does not believe: the sender vouches (index.ts confirmed).
// `vouched` (23.12.2026): where a member's device leaves a CEO's removal as it is, for those older apps, its own signature for
// the same key and time goes beside it: the receiver may not know that CEO's device yet, and would keep the removed one in.
// 23.12.2026: the removal of this very device is heard too (takeOwn) – not beside a row about it, which the sender signs
// only for a device it lists: a device that was added again under its key gets its old removal with every message.
// 24.12.2026: `words` says beside them, per removal, whose word it was on its way and when the teller heard it, `listed` since when
// it lists its devices: a device that is out has no say from then on, also where that is heard late (heard.ts). Apps from
// before read neither. A removal that does not stand is not told on (said).
// Owns: the message, its rows and removals in kv ('company'/'rows', 'company'/'removals'), and whether an entry from
// elsewhere is of a device taken out (takenOut: the lists exchange, the sync and the row in a hello ask it). Never: takes a
// key, row or removal from a device outside my list.

import type { Db } from '../db/database.ts';
import type { Logger } from '../contracts.ts';
import { heldPairing } from '../numbers/pairing.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';
import { removalOk, rowOk, type Removal, type SignedRow } from '../../shared/company/index.ts';
import { broughtBy, broughtOf, HeardList, noteBefore, noteBrought, noteTold, originsOf, removalsOf, restoreHolds, standsFor, waitForOrigin, type Dated, type Heard } from './heard.ts';
import type { CompanyKeys } from './keys.ts';
import { SKEW_MS } from './leave.ts';
import { bringsBack, isBack, isCeoDevice, liveDevice, mayRemove } from './rules.ts';

export const STATE_METHOD = 'company.state';
const NS = 'company';
export const MAX_ROWS = 4;
const MAX_REMOVALS = 256;
/** So many of them may be of keys this device never listed: they take no place from those of real devices. */
const MAX_UNKNOWN = MAX_REMOVALS / 2;
/** So many signatures of its way a removal keeps: the latest, and always the one it began with. */
const MAX_THROUGH = 6;

/** What goes beside the removal of `key` at `at`: when the teller heard it, and whose word it was (heard.ts Heard.words). */
export interface RemovalWord { key: string; at: number; heard?: number; through?: Removal[] }

/** `earlier`: removals the same devices were out by before (heard.ts Heard.first), signed and taken like every other one. */
export interface StateMessage { key?: unknown; rows?: unknown[]; earlier?: unknown[]; removed?: unknown[]; vouched?: unknown[]; words?: unknown[]; listed?: unknown; former?: unknown }

/** How a removal came: the device that tells it and what it says beside it. `all`: with the company itself, on joining – there every key is new. */
export interface ToldBy { from?: string; words?: unknown; listed?: unknown; all?: boolean }

/** A kept removal the way others hear it from here (index.ts passedOn). */
export interface PassedOn { removed: Removal; vouched?: Removal }

export interface StateDeps {
  db: Db;
  log: Logger;
  keys: CompanyKeys;
  numbers(): Numbers | undefined;
  /** This device's own key (base64url). */
  selfKey: string;
  /** A removal taken: the removed device's links end here (devices/connect.ts wires mesh.revoke / the phone's tokens). */
  removeHere(key: string, at: number): void;
  /** This very device was removed (removed.ts here). */
  removedHere?(removal: Removal): void;
  /** What the link to the device with this key carries today (index.ts linkKindOf). */
  linkKind(key: string): 'ceo' | 'employee' | 'employer' | 'colleague' | undefined;
  now?(): number;
  /** The removal of `key` at `at`, signed by this device. Without it nothing is ended here in this device's own name. */
  signed?(key: string, at: number): Removal;
}

/** `words`, the latest first, cut to MAX_THROUGH. */
const chain = (words: Removal[]): Removal[] => (words.length > MAX_THROUGH ? [...words.slice(0, MAX_THROUGH - 1), words.at(-1)!] : words);

const errorText = (error: unknown) => String((error as Error)?.message ?? error);

/**
 * Whether an entry in use, brought from elsewhere, is of a key that was taken out (signed) and does not bring it back
 * (rules.ts bringsBack). A pairing held here already speaks for itself: one that ended stays ended.
 */
export function takenOut(db: Db, numbers: Numbers, entry: DeviceEntry): boolean {
  if (!entry.key || entry.removedAt !== undefined) return false;
  const removal = removalsOf(db).find((one) => one.key === entry.key);
  return removal !== undefined && !bringsBack(entry, removal.at) && !heldPairing(numbers, entry) && !isBack(numbers, entry.key, removal.at);
}

export class CompanyState {
  private readonly deps: StateDeps;
  constructor(deps: StateDeps) { this.deps = deps; }

  /** Restore local company decisions before accepting any state messages. */
  start(): void { const numbers = this.deps.numbers(); if (numbers) restoreHolds(this.deps.db, numbers); }

  /**
   * Rows about this device, signed by other devices (shown in the hello to a device that does not know this one). One that
   * names another user than my list does, or that user with another role, was signed before this device went to another
   * person (give.ts) or their role changed: not shown, a device that does not know them would take it as it stands.
   */
  rows(): SignedRow[] {
    const numbers = this.deps.numbers();
    const device = numbers?.deviceByKey(this.deps.selfKey);
    const role = device && numbers?.user(device.user)?.role;
    return this.kept().filter((row) => !device || (row.device.user === device.user && (!row.user || row.user.role === role)));
  }

  private kept(): SignedRow[] { return new KvRepo(this.deps.db).get<SignedRow[]>(NS, 'rows') ?? []; }

  /** The signed removals this device keeps. */
  removals(): Removal[] { return removalsOf(this.deps.db); }

  /** Those of them it tells on, on every way: not what a device said that was out itself by then (heard.ts late). */
  said(): Removal[] {
    const list = new HeardList(this.deps.db, this.deps.numbers());
    return list.removals.filter((removal) => !list.late(removal));
  }

  private now(): number { return this.deps.now?.() ?? Date.now(); }

  /** Keeps a row about this device (from the pairing grant or a linked device); the newest per signer, at most MAX_ROWS. */
  keepRow(row: SignedRow): boolean {
    if (row.device.key !== this.deps.selfKey) return false;
    const before = this.kept();
    const next = [row, ...before.filter((entry) => entry.by !== row.by)].slice(0, MAX_ROWS);
    if (JSON.stringify(next) === JSON.stringify(before)) return false;
    new KvRepo(this.deps.db).set(NS, 'rows', next, Date.now());
    return true;
  }

  /**
   * Keeps a removal (made here or taken in): of a key the latest, and in all the latest MAX_REMOVALS, the same ones on every PC
   * whatever came first – two PCs that kept different ones would tell each other for good. 'full': too old to be among them.
   * `over`: the one kept so far does not stand, whatever its time.
   */
  keepRemoval(removal: Removal, over = false): 'kept' | 'known' | 'full' {
    const before = this.removals();
    if (!over && before.some((entry) => entry.key === removal.key && entry.at >= removal.at)) return 'known';
    const next = [removal, ...before.filter((entry) => entry.key !== removal.key)]
      .sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1)).slice(0, MAX_REMOVALS);
    if (!next.includes(removal)) return 'full';
    new KvRepo(this.deps.db).set(NS, 'removals', next, Date.now());
    return 'kept';
  }

  /** The same with what is known about it. Where the device was out already, it stays out since then and by that word. */
  private keep(numbers: Numbers, removal: Removal, heard: Heard): 'kept' | 'known' | 'full' {
    const list = new HeardList(this.deps.db, numbers);
    const before = list.of(removal.key);
    const [gone, out] = [list.gone(removal.key), list.out(removal.key)];
    const kept = this.keepRemoval(removal, before !== undefined && list.late(before));
    if (kept !== 'kept') return kept;
    const { first: _, ...note }: Heard = out ? { at: out.at, words: [out], ...list.note(out.key) } : heard;
    const dated = [gone && list.note(gone.key)?.first, out && out.by !== out.key ? { removal: out, at: note.at, ...(note.words ? { words: note.words } : {}) } : undefined, heard.first];
    const first = dated.flatMap((one) => (one && one.removal.at < removal.at && !list.late(one.removal, one) ? [one] : [])).sort((a, b) => a.removal.at - b.removal.at)[0];
    list.write(removal, { ...note, ...(first ? { first } : {}) });
    return kept;
  }

  /** Keeps a removal made here. */
  keepOwn(numbers: Numbers, removal: Removal): void {
    noteBefore(this.deps.db, removal.at);
    this.keep(numbers, removal, { at: this.now() });
  }

  /** The earliest time a removal of `key` can have to be among those kept here: an older one no other PC would hear of. */
  from(key: string): number {
    const others = this.removals().filter((entry) => entry.key !== key);
    return others.length < MAX_REMOVALS ? 0 : Math.min(...others.map((entry) => entry.at)) + 1;
  }

  /** The message for a linked device: the key, a row about it signed here (`row`), and the removals told on as `passedOn` says them. */
  message(row: SignedRow | undefined, passedOn: (removal: Removal) => PassedOn): StateMessage {
    const key = this.deps.keys.grant();
    const list = new HeardList(this.deps.db, this.deps.numbers());
    const kept = this.said();
    // The same word can be both kept itself and the reason another device went. Tell it first, keeping the hearing
    // of that signed word just as we do when it only travels under 'earlier'. Never lend that time to another signature.
    const dated = kept.flatMap((one) => list.note(one.key)?.first ?? []).filter(({ removal, ...heard }) => !list.late(removal, heard));
    const roots = new Map(dated.map((one) => [one.removal.sig, one]));
    kept.sort((a, b) => Number(roots.has(b.sig)) - Number(roots.has(a.sig)));
    const said = kept.map(passedOn);
    const vouched = said.flatMap((one) => one.vouched ?? []);
    const told = new Set(kept.map((removal) => `${removal.key} ${removal.at}`));
    const first = dated.filter(({ removal }) => {
      const name = `${removal.key} ${removal.at}`;
      return !told.has(name) && told.add(name);
    });
    const earlier = first.map((one) => passedOn(one.removal)).flatMap((one) => [one.removed, ...(one.vouched ? [one.vouched] : [])]);
    const words = [...first.map((one) => this.wordOf(one.removal, one)), ...kept.map((removal) => {
      const word = this.wordFor(removal, list);
      const root = roots.get(removal.sig);
      return root && root.at < word.heard! ? { ...word, heard: root.at } : word;
    })];
    return {
      ...(key ? { key } : {}), ...(row ? { rows: [row] } : {}), ...(earlier.length ? { earlier } : {}), removed: said.map((one) => one.removed), ...(vouched.length ? { vouched } : {}),
      ...(kept.length ? { words } : {}), ...this.listed(kept),
    };
  }

  /** What goes beside a kept removal: whose word it was, and when this device heard it – what others said about that stays here. */
  wordFor(removal: Removal, list = new HeardList(this.deps.db, this.deps.numbers())): RemovalWord {
    return this.wordOf(removal, list.note(removal.key));
  }

  private wordOf(removal: Removal, note: Partial<Heard> | undefined): RemovalWord {
    const through = note?.words ?? [removal];
    const heard = note?.told?.at ?? note?.at ?? removal.at; // no note: kept by an app from before
    return { key: removal.key, at: removal.at, heard, ...(through.some((one) => one.by !== this.deps.selfKey) ? { through } : {}) };
  }

  /** A source is still useful once its row ended, but no longer stands for that row. Older readers see live rows only. */
  private listed(kept: readonly Removal[]): Pick<StateMessage, 'listed' | 'former'> {
    const brought = broughtOf(this.deps.db);
    const live = new Set((this.deps.numbers()?.devices() ?? []).flatMap((device) => device.key ?? []));
    const listed = Object.fromEntries([...live].map((key) => [key, brought[key]?.waiting ? 0 : brought[key] ?? 0]));
    const former = kept.flatMap(({ key }) => {
      if (live.has(key) || !Object.hasOwn(brought, key)) return [];
      const { at, by, sure, told } = brought[key];
      return [[key, { at, by, sure, told }]];
    });
    return { listed, ...(former.length ? { former: Object.fromEntries(former) } : {}) };
  }

  /** 'company.state' from the linked device with key `from`; returns what changed here. */
  async receive(params: unknown, from: string): Promise<{ key: boolean; rows: number; removed: number }> {
    const numbers = this.deps.numbers();
    const message = (params ?? {}) as StateMessage;
    const out = { key: false, rows: 0, removed: 0 };
    if (!numbers || !liveDevice(numbers, from)) return out; // only a device of my list is heard
    out.key = await this.takeKey(numbers, message.key, from);
    let listed = false; // the sender lists this device
    for (const value of (Array.isArray(message.rows) ? message.rows : []).slice(0, MAX_ROWS)) {
      const row = await rowOk(value);
      if (row?.by === from && row.device.key === this.deps.selfKey) listed = true;
      if (row && row.by === from && this.keepRow(row)) out.rows++;
    }
    const said = [message.earlier, message.removed, message.vouched].flatMap((list) => (Array.isArray(list) ? list.slice(0, MAX_REMOVALS) : []));
    const told: ToldBy = { from, words: message.words, listed: message.listed };
    noteTold(this.deps.db, from, message.listed, message.former);
    for (const value of said) {
      if (await this.takeRemoval(numbers, value, told) || (!listed && await this.takeOwn(numbers, value, told))) out.removed++;
    }
    return out;
  }

  /** What is known about a removal that comes now: when it was heard, whose word it was, who tells it. */
  private async heardAs(removal: Removal, told: ToldBy): Promise<Heard> {
    const now = this.now();
    const words = Array.isArray(told.words) ? told.words.slice(0, 2 * MAX_REMOVALS) as Array<Partial<RemovalWord> | null> : [];
    const word = words.find((one) => one?.key === removal.key && one.at === removal.at);
    const through = (await Promise.all((Array.isArray(word?.through) ? word.through : []).slice(0, MAX_THROUGH).map((one) => removalOk(one)))).flatMap((one) => (one && one.sig !== removal.sig ? [one] : []));
    const time = (value: unknown): number | undefined => (Number.isSafeInteger(value) ? value as number : undefined);
    const heard = !through.length && removal.by === told.from ? undefined : time(word?.heard); // when its own word was heard no device says itself
    const brought = this.speaksForItself(removal, told.from) ? undefined : originsOf(told.listed, [removal, ...through].map((one) => one.by), now);
    return { at: Math.min(heard ?? now, now), ...(brought ? { brought } : {}), ...(through.length ? { words: chain([removal, ...through]) } : {}), ...(told.from ? { told: { by: told.from, at: now } } : {}) };
  }

  /** Whether the device `from` is the one this removal has out, or goes with it: what it says about who took it out does not count. */
  private speaksForItself(removal: Removal, from: string | undefined): boolean {
    const { db } = this.deps;
    const numbers = this.deps.numbers();
    if (from === undefined || from === removal.key) return from !== undefined;
    return numbers !== undefined && broughtBy(db, numbers, removal.key, removal.at).includes(from);
  }

  /**
   * A removal from elsewhere: kept and applied when a device of my list signed it, unless it is the word of one that was out
   * by then (heard.ts late); what the removed device brought in since goes too. True: news for my other links.
   */
  async takeRemoval(numbers: Numbers, value: unknown, told: ToldBy = {}): Promise<boolean> {
    const signed = await removalOk(value);
    if (!signed || signed.key === this.deps.selfKey || mayRemove(numbers, signed.by)) return false;
    const heard = await this.heardAs(signed, told);
    const list = new HeardList(this.deps.db, numbers);
    if (list.late(signed, heard)) return false;
    const before = list.of(signed.key);
    if (before && !list.late(before) && this.saysNothingNew(list, before, signed, numbers)) return this.learn(numbers, before, signed, heard, told);
    if (!before && !told.all && this.tooManyUnknown(numbers, list, signed.key)) return false;
    const removal = this.inTime(numbers, signed);
    const mine = removal === signed ? heard : { words: [signed], ...heard };
    const kept = this.keep(numbers, removal, mine);
    if (kept === 'known' || (kept === 'full' && !liveDevice(numbers, removal.key))) return false;
    if (isBack(numbers, removal.key, removal.at)) return kept === 'kept'; // that phone was paired again after it
    this.end(removal);
    this.goesWith(numbers, removal, mine, told);
    return kept === 'kept';
  }

  private end(removal: Removal): void {
    try { this.deps.removeHere(removal.key, removal.at); } catch (error) { this.deps.log.warn('a removal was not applied here', { error: errorText(error) }); }
  }

  /** Whether `before`, kept here, says the same or more: a later time, this very word dated right, or one dated ahead about a device that is out. */
  private saysNothingNew(list: HeardList, before: Removal, signed: Removal, numbers: Numbers): boolean {
    const words = list.note(before.key)?.words ?? [];
    return before.at >= signed.at || words.some((one) => one.key === signed.key && one.at === signed.at)
      || (signed.at > this.now() + SKEW_MS && !isBack(numbers, before.key, before.at));
  }

  /**
   * What a removal still adds to the one kept: that the device was out earlier, from the device whose signature is kept whose
   * word it was, and what goes with it by this word (goesWith). True: news for my other links.
   */
  private learn(numbers: Numbers, before: Removal, signed: Removal, heard: Heard, told: ToldBy): boolean {
    const list = new HeardList(this.deps.db, numbers);
    const note = list.note(before.key);
    const adopts = heard.words !== undefined && note?.words === undefined && before.by === told.from && before.at === signed.at;
    const out = signed.by !== signed.key && !liveDevice(numbers, before.key) && !isBack(numbers, before.key, signed.at);
    const earlier = out && signed.at < list.since(before);
    const first = earlier ? { removal: signed, at: heard.at, ...(heard.words ? { words: heard.words } : {}) } : note?.first;
    if (adopts || earlier) list.write(before, { ...(adopts ? heard : note ?? { at: before.at }), ...(first ? { first } : {}) });
    return (out && this.goesWith(numbers, signed, heard, told)) || earlier;
  }

  /**
   * What the device of `removal` brought in after that goes with it, at every telling: who is spared differs (endBrought). Where
   * one of those whose word the kept removal is goes too, this one takes its place. True: something changed.
   */
  private goesWith(numbers: Numbers, removal: Removal, heard: Heard, told: ToldBy): boolean {
    const ended = this.endBrought(numbers, { removal, at: heard.at, words: heard.words ?? [removal] }, told);
    const list = new HeardList(this.deps.db, numbers);
    const kept = ended ? list.of(removal.key) : undefined;
    if (kept && list.late(kept)) this.keep(numbers, removal, heard);
    return ended;
  }

  private tooManyUnknown(numbers: Numbers, list: HeardList, key: string): boolean {
    const known = new Set(numbers.devices({ withRemoved: true }).map((device) => device.key));
    return !known.has(key) && list.removals.filter((one) => !known.has(one.key)).length >= MAX_UNKNOWN;
  }

  /** A removal dated later than now can be counts from now on, in this device's name: kept with that time it would keep a phone out that is paired again. */
  private inTime(numbers: Numbers, signed: Removal): Removal {
    const now = this.now();
    if (signed.at <= now + SKEW_MS || !this.deps.signed) return signed;
    return this.deps.signed(signed.key, Math.min(signed.at, Math.max(now, (liveDevice(numbers, signed.key)?.addedAt ?? 0) + 1)));
  }

  /**
   * The device of `first` is out by it: those it brought in after that go too (heard.ts broughtBy), each by a removal signed
   * here that says for whose word. Two stay: one the teller stands for (heard.ts standsFor; where it cannot say so yet, only
   * until the next telling), and the one whose word this is: a
   * new PC takes the old one out that let it in, and a PC that was off hears of both at once. Whoever only copied the time of
   * the real removal does not stand in the words of the others who tell it, and goes then. Not by the device's own word, nor
   * by an app from before, which does not say whose word it is. True: one went.
   */
  private endBrought(numbers: Numbers, first: Dated & { words: Removal[] }, told: ToldBy): boolean {
    const { db, signed, selfKey } = this.deps;
    const { key, by } = first.removal;
    const since = first.removal.at;
    if (!signed || by === key || (told.from && !Array.isArray(told.words))) return false;
    const whose = new Set(first.words.filter((one) => one.key === key).map((one) => one.by));
    const all = broughtBy(db, numbers, key, since, (one) => whose.has(one));
    if (!all.length) return false;
    const now = this.now();
    const not = new Set([key, selfKey, ...all]);
    const known = new Set(numbers.devices().flatMap((one) => one.key ?? []));
    const listed = (told.from && !not.has(told.from) && told.listed && typeof told.listed === 'object' ? told.listed : {}) as Record<string, unknown>;
    const stands = new Map(all.map((one) => [one, numbers.deviceByKey(one)?.removedAt === undefined && Object.hasOwn(listed, one) ? standsFor(listed[one], since, whose, not, known) : false] as const));
    const gone = broughtBy(db, numbers, key, since, (one) => whose.has(one) || (stands.has(one) && stands.get(one) !== false)).filter((one) => one !== selfKey);
    for (const [one, sure] of stands) {
      if (one === selfKey) continue;
      if (sure === true) noteBrought(db, numbers, one, [told.from!], now, true);
      else if (sure !== false) waitForOrigin(db, numbers, one, sure === 'hold');
    }
    let went = false;
    for (const one of gone) {
      const device = numbers.deviceByKey(one);
      if (!device || device.removedAt !== undefined) { this.wentWith(numbers, one, first); continue; }
      const removal = signed(one, Math.max(now, device.addedAt + 1));
      if (this.keep(numbers, removal, { at: now, words: first.words, first, ...(told.from ? { told: { by: told.from, at: now } } : {}) }) === 'known') continue;
      this.deps.log.info('a device went with the one that brought it', { n: device.n });
      this.end(removal);
      went = true;
    }
    return went;
  }

  /** The device with key `key` is out already, and was since `first`: what it said after that does not stand. */
  private wentWith(numbers: Numbers, key: string, first: Dated): void {
    const list = new HeardList(this.deps.db, numbers);
    const kept = list.gone(key);
    if (kept && first.removal.at < list.since(kept)) list.write(kept, { ...(list.note(key) ?? { at: kept.at }), first });
  }

  /** The removal of this very device: believed from a signer my list allows, unless this device was added again since. */
  async takeOwn(numbers: Numbers, value: unknown, told: ToldBy = {}): Promise<boolean> {
    const removal = await removalOk(value);
    if (!removal || removal.key !== this.deps.selfKey || mayRemove(numbers, removal.by)) return false;
    if (removal.at <= (numbers.deviceByKey(this.deps.selfKey)?.addedAt ?? 0)) return false;
    if (new HeardList(this.deps.db, numbers).late(removal, await this.heardAs(removal, told))) return false;
    this.deps.removedHere?.(removal);
    return true;
  }

  /**
   * The sender's key: on an employee's PC from before, its employer's key always (the company's); from a device that is no
   * CEO user's – an employee's PC, or (one company, 02.12.2026) a member's own PC that has not switched yet and still holds
   * its old company's key – only while I have none; a new Company ID (a higher generation than mine) only from a CEO user's
   * device; else the rule.
   */
  private async takeKey(numbers: Numbers, value: unknown, from: string): Promise<boolean> {
    const grant = value as { gen?: unknown } | undefined;
    if (!grant) return false;
    const gen = Number.isSafeInteger(grant.gen) ? grant.gen as number : 0;
    const kind = this.deps.linkKind(from);
    const has = this.deps.keys.has() || this.deps.keys.hasStoredRow();
    if (kind === 'colleague' || (has && kind !== 'employer' && !isCeoDevice(numbers, from))) return false;
    if (has && kind !== 'employer' && gen > this.deps.keys.gen() && !isCeoDevice(numbers, from)) return false;
    try { return await this.deps.keys.take(value, kind === 'employer'); } catch (error) {
      this.deps.log.warn('company key from a linked device not kept', { error: errorText(error) });
      return false;
    }
  }
}
