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
// 24.12.2026: `words` says beside them, per removal, whose word it was on its way and when the teller heard it: a device that is
// out has no say from then on, also where that is heard late (heard.ts). A removal that does not stand is not told on (said).
// 25.12.2026: `listed` and `former` say of each device the sender lists or listed who brought it there and when, `noted` since when
// it writes that down. From this each PC works out for itself which devices wait after a removal (origin.ts): nobody tells
// another one that a device is held. `now` is the sender's clock. Where the two are more than SKEW_MS apart, it puts a removal
// dated ahead where it belongs by the clock here (inTime), and a word about who came when later (origin.ts noteAccount). It only
// ever holds more than the words as written would: nobody gains by making a time up. A message read late looks like a clock that
// is behind; a later one takes that back where `started`, when the sender's machine started by its clock, still reads the same
// (origin.ts runOf). Two faults at once can fool that: a sender whose clock is behind and a machine here that stood still as long.
// A restart on either side keeps what a late message held, until the person keeps it. Apps from before send and read none of it.
// 28.12.2026: a removal that speaks against a kept one ends nothing here (contests.ts): it is noted, the device it names waits
// where it would have counted, and a person is asked (asks.ts). `against` tells those words on, as they were signed first, so that
// the other PCs of a person ask as well; from a device that is out or on hold here they are all that is heard (hearContrary).
// Owns: the message, its rows and removals in kv ('company'/'rows', 'company'/'removals'), and whether an entry from
// elsewhere is of a device taken out (takenOut: the lists exchange, the sync and the row in a hello ask it). Never: takes a
// key, row or removal from a device outside my list.

import type { Db } from '../db/database.ts';
import type { Logger } from '../contracts.ts';
import { heldPairing } from '../numbers/pairing.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';
import { removalOk, rowOk, type Removal, type SignedRow } from '../../shared/company/index.ts';
import { removedHere } from '../devices/removed-here.ts';
import { namesMark, questionedBy } from './asks.ts';
import { againstOf, answered, firstSigner, noteAgainst, takenBack } from './contests.ts';
import { broughtBy, contestsHere, HeardList, noteBefore, noteTold, removalsOf, restoreHolds, type Heard } from './heard.ts';
import type { CompanyKeys } from './keys.ts';
import { SKEW_MS } from './leave.ts';
import { beginNotes, noteAccount, notedOf, originsOf, clocksOf } from './origin.ts';
import { bringsBack, heldDevice, isBack, isCeoDevice, listedDevice, liveDevice, mayRemove } from './rules.ts';
import { MAX_CONTRARY, Telling, type PassedOn, type RemovalWord, type StateMessage } from './telling.ts';

export type { PassedOn, RemovalWord, StateMessage } from './telling.ts';
export const STATE_METHOD = 'company.state';
const NS = 'company';
export const MAX_ROWS = 4;
const MAX_REMOVALS = 256;
/** So many of them may be of keys this device never listed: they take no place from those of real devices. */
const MAX_UNKNOWN = MAX_REMOVALS / 2;
/** So many signatures of its way a removal keeps: the latest, and always the one it began with. */
const MAX_THROUGH = 6;
/** How a removal came: the device that tells it and what it says beside it, `now` by its clock. `all`: with the company itself, on joining – there every key is new. */
export interface ToldBy { from?: string; words?: unknown; listed?: unknown; now?: unknown; all?: boolean }

const time = (value: unknown): number | undefined => (Number.isSafeInteger(value) ? value as number : undefined);
/** By how much the clock of a teller that says `told` is behind the one here (below 0: ahead), where that is more than two clocks may differ. */
const behind = (told: unknown, now: number): number => (Math.abs(now - (time(told) ?? now)) > SKEW_MS ? now - time(told)! : 0);
/** What a teller says beside this removal. */
const wordOn = (removal: Removal, { words }: ToldBy): Partial<RemovalWord> | undefined =>
  (Array.isArray(words) ? words.slice(0, 2 * MAX_REMOVALS) as Array<Partial<RemovalWord> | null> : []).find((one) => one?.key === removal.key && one.at === removal.at) ?? undefined;

export interface StateDeps {
  db: Db;
  log: Logger;
  keys: CompanyKeys;
  numbers(): Numbers | undefined;
  /** This device's own key (base64url). */
  selfKey: string;
  /** A removal taken: the removed device's links end here (devices/connect.ts wires mesh.revoke / the phone's tokens). */
  removeHere(key: string, at: number): void;
  /** This very device was removed, as the device with key `first` said first (removed.ts here). */
  removedHere?(removal: Removal, first: string): void;
  /** What the link to the device with this key carries today (index.ts linkKindOf). */
  linkKind(key: string): 'ceo' | 'employee' | 'employer' | 'colleague' | undefined;
  now?(): number;
  /** Ms since this machine started, sleep included, whatever the clock is set to. os.uptime() where not given. */
  uptime?: (() => number) | undefined;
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
  private readonly telling: Telling;
  constructor(deps: StateDeps) {
    this.deps = deps;
    this.telling = new Telling({ db: deps.db, keys: deps.keys, selfKey: deps.selfKey, numbers: () => deps.numbers(), clocks: () => this.clocks() });
  }

  /** Before any message is taken: who came how is written down from now on, and who waited when the app ended waits again. */
  start(): void {
    beginNotes(this.deps.db, this.now());
    const numbers = this.deps.numbers();
    if (numbers) restoreHolds(this.deps.db, numbers);
  }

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

  /** What this device tells of it (telling.ts). */
  said(): Removal[] { return this.telling.said(); }
  message(row: SignedRow | undefined, passedOn: (removal: Removal) => PassedOn): StateMessage { return this.telling.message(row, passedOn); }
  wordFor(removal: Removal): RemovalWord { return this.telling.wordFor(removal); }
  heardAt(removal: Removal): number { return this.telling.heardAt(removal); }
  hello(): Removal[] { return this.telling.hello(); }
  listed(): ReturnType<Telling['listed']> { return this.telling.listed(); }

  private now(): number { return this.deps.now?.() ?? Date.now(); }

  private clocks(): ReturnType<typeof clocksOf> { return clocksOf(this.now(), this.deps.uptime); }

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
    const gone = list.gone(removal.key);
    const out = gone && list.out(removal.key) === gone ? gone : undefined; // a held one that comes in between is about another device
    const kept = this.keepRemoval(removal, before !== undefined && list.late(before));
    if (kept !== 'kept') return kept;
    const { first: _, ...note }: Heard = out ? { at: out.at, words: [out], ...list.note(out.key), whose: this.whose(list.note(out.key) ?? { at: out.at }, heard) } : heard;
    const dated = [gone && list.note(gone.key)?.first, out && out.by !== out.key ? { removal: out, at: note.at, ...(note.words ? { words: note.words } : {}) } : undefined];
    const first = dated.flatMap((one) => (one && one.removal.at < removal.at && !list.late(one.removal, one) ? [one] : [])).sort((a, b) => a.removal.at - b.removal.at)[0];
    list.write(removal, { ...note, ...(first ? { first } : {}) });
    restoreHolds(this.deps.db, numbers);
    // As in learn: hearing it another way may have put the earlier signer on hold. The new word then
    // stands on its own, without borrowing either the way or the date of the one that fell.
    if (out) {
      const next = new HeardList(this.deps.db, numbers);
      if (next.late(removal) && !next.late(removal, heard)) {
        next.write(removal, first && !next.late(first.removal, first) ? { ...heard, first } : heard);
        restoreHolds(this.deps.db, numbers);
      }
    }
    return kept;
  }

  /**
   * Who signed a removal on every way it was heard here, now that it is heard as `heard` says (heard.ts Heard.whose). One kept
   * before this PC wrote down who came how names nobody, also later: nobody waits for it.
   */
  private whose(note: Heard, heard: Heard): string[] | undefined {
    if (note.whose) return heard.whose ? note.whose.filter((one) => heard.whose!.includes(one)) : note.whose;
    return (note.told?.at ?? note.at) >= (notedOf(this.deps.db) ?? Infinity) ? heard.whose : undefined;
  }

  /** Keeps a removal made here. `since`: dated back on purpose (asks.ts), so what came after that time still did. */
  keepOwn(numbers: Numbers, removal: Removal, since = false): void {
    if (!since) noteBefore(this.deps.db, removal.at);
    this.keep(numbers, removal, { at: this.now(), whose: [this.deps.selfKey] });
  }

  /** A person here says that the device with this key is still theirs (asks.ts): the removal kept of it goes, with what is known about it. */
  forget(key: string): void {
    new KvRepo(this.deps.db).set(NS, 'removals', this.removals().filter((entry) => entry.key !== key), Date.now());
  }

  /** The earliest time a removal of `key` can have to be among those kept here: an older one no other PC would hear of. */
  from(key: string): number {
    const others = this.removals().filter((entry) => entry.key !== key);
    return others.length < MAX_REMOVALS ? 0 : Math.min(...others.map((entry) => entry.at)) + 1;
  }

  /** 'company.state' from the linked device with key `from`; returns what changed here. */
  async receive(params: unknown, from: string): Promise<{ key: boolean; rows: number; removed: number }> {
    const numbers = this.deps.numbers();
    const message = (params ?? {}) as StateMessage;
    const out = { key: false, rows: 0, removed: 0 };
    if (!numbers) return out;
    const said = [message.earlier, message.removed, message.vouched].flatMap((list) => (Array.isArray(list) ? list.slice(0, MAX_REMOVALS) : []));
    if (!liveDevice(numbers, from)) { // only a device of my list is heard; of one that is out or waits, what speaks against a kept removal
      out.removed = await this.hearContrary(said, { from, words: message.words, now: message.now });
      return out;
    }
    out.key = await this.takeKey(numbers, message.key, from);
    let listed = false; // the sender lists this device
    for (const value of (Array.isArray(message.rows) ? message.rows : []).slice(0, MAX_ROWS)) {
      const row = await rowOk(value);
      if (row?.by === from && row.device.key === this.deps.selfKey) listed = true;
      if (row && row.by === from && this.keepRow(row)) out.rows++;
    }
    const told: ToldBy = { from, words: message.words, listed: message.listed, now: message.now };
    const { now, started } = this.clocks();
    noteAccount(this.deps.db, from, message, now, behind, started);
    noteTold(this.deps.db, from, message.listed, message.former);
    const tells = new Set(said.map((value) => (value as Partial<Removal> | null)?.key));
    takenBack(this.deps.db, from, (key) => Object.hasOwn(message.listed ?? {}, key) && !tells.has(key));
    restoreHolds(this.deps.db, numbers); // before its removals: what it says of others may settle or hold their signers
    for (const value of said) {
      if (await this.takeRemoval(numbers, value, told) || (!listed && await this.takeOwn(numbers, value, told))) out.removed++;
    }
    out.removed += await this.hearContrary(Array.isArray(message.against) ? message.against : [], { from, words: message.words, now: message.now });
    return out;
  }

  /**
   * Signed removals that are not taken, whoever shows them: of one that speaks against a kept removal a person is asked, on every PC
   * where it comes; also on one that was taken out itself. It ends nothing here, holds nothing and lets nobody back. How many are new here.
   */
  async hearContrary(values: readonly unknown[], told: ToldBy): Promise<number> {
    const { db, selfKey } = this.deps;
    const numbers = this.deps.numbers();
    if (!numbers) return 0;
    let news = 0;
    // Where this very PC was taken out: what speaks against those that said so. Else the signer is out here, or waits.
    const mark = removedHere(db);
    const asks = (value: unknown): boolean => {
      const { key, by, at } = (value ?? {}) as Partial<Removal>;
      if (typeof key !== 'string' || typeof by !== 'string' || key === selfKey || by === selfKey || !listedDevice(numbers, key) || !this.wasListed(numbers, by)) return false;
      return mark ? namesMark(db, numbers, mark, { key, by, at: at! }) : !liveDevice(numbers, by);
    };
    for (const value of values.filter(asks).slice(0, MAX_CONTRARY)) {
      const removal = await removalOk(value);
      if (!removal) continue;
      const heard = await this.heardAs(removal, told);
      if (answered(db, numbers, removal, heard.words) || (!mark && !new HeardList(db, numbers).contradicted(removal, heard).length)) continue;
      if (this.dispute(numbers, removal, heard, false)) news++;
    }
    return news;
  }

  /** Whether the device with this key is or was a PC of somebody in the company. */
  private wasListed(numbers: Numbers, key: string): boolean {
    return numbers.devices({ withRemoved: true }).some((device) => device.key === key && device.kind === 'pc' && (numbers.user(device.user)?.status ?? 'removed') !== 'removed');
  }

  /** Writes down a word that speaks against a kept one (contests.ts); `hold`: it would have counted, so the device it names waits. True: news here. */
  private dispute(numbers: Numbers, removal: Removal, heard: Heard, hold: boolean): boolean {
    const { db, selfKey } = this.deps;
    const news = noteAgainst(db, numbers, removal, heard, hold, questionedBy({ db, numbers, selfKey }));
    const others = restoreHolds(db, numbers);
    return news || others;
  }

  /** What is known about a removal that comes now: when it was heard, whose word it was, who tells it. */
  private async heardAs(removal: Removal, told: ToldBy): Promise<Heard> {
    const now = this.now();
    const word = wordOn(removal, told);
    const through = (await Promise.all((Array.isArray(word?.through) ? word.through : []).slice(0, MAX_THROUGH).map((one) => removalOk(one)))).flatMap((one) => (one && one.sig !== removal.sig ? [one] : []));
    const heard = [removal, ...through].every((one) => one.by === told.from) ? undefined : time(word?.heard); // when its own word was heard no device says itself
    const brought = this.speaksForItself(removal, told.from) ? undefined : originsOf(told.listed, [removal, ...through].map((one) => one.by), now);
    // by its own word a device takes nobody along; an app from before does not say whose word it is
    const whose = removal.by === removal.key || (told.from !== undefined && !told.all && !Array.isArray(told.words)) ? undefined
      : [...new Set([removal, ...(told.all ? [] : through)].flatMap((one) => (one.key === removal.key ? [one.by] : [])))];
    return { at: Math.min(heard ?? now, now), ...(brought ? { brought } : {}), ...(whose ? { whose } : {}), ...(through.length ? { words: chain([removal, ...through]) } : {}), ...(told.from ? { told: { by: told.from, at: now } } : {}) };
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
   * by then (heard.ts late); what the removed device brought in since is held (origin.ts). One that speaks against a kept removal
   * is noted instead (dispute), and one a person here said to be false stays that. True: news for my other links.
   */
  async takeRemoval(numbers: Numbers, value: unknown, told: ToldBy = {}): Promise<boolean> {
    const signed = await removalOk(value);
    if (!signed || signed.key === this.deps.selfKey || mayRemove(numbers, signed.by)) return false;
    return this.apply(numbers, signed, await this.heardAs(signed, told), told);
  }

  /** A device waits no more: what it said against another one, noted here meanwhile (contests.ts), counts now where nothing speaks against it any longer. True: news for my other links. */
  settle(numbers: Numbers): boolean {
    let news = false;
    for (const { removal, heard } of againstOf(this.deps.db)) {
      if (!listedDevice(numbers, removal.key) || mayRemove(numbers, removal.by)) continue;
      if (this.apply(numbers, removal, heard, {})) news = true;
    }
    return news;
  }

  private apply(numbers: Numbers, signed: Removal, heard: Heard, told: ToldBy): boolean {
    if (answered(this.deps.db, numbers, signed, heard.words)) return false;
    const list = new HeardList(this.deps.db, numbers);
    const late = list.late(signed, heard);
    if (!told.all && listedDevice(numbers, signed.key) && list.contradicted(signed, heard).length) return this.dispute(numbers, signed, heard, !late);
    if (late) return false;
    const before = list.of(signed.key);
    if (!told.all && before?.at !== signed.at && heard.words?.some((word) => contestsHere(numbers).has(word.by))) return false; // whose word it is waits: it comes again once that is settled
    if (before && !list.late(before) && this.saysNothingNew(list, before, signed, numbers)) return this.learn(numbers, before, signed, heard, told);
    if (!before && !told.all && this.tooManyUnknown(numbers, list, signed.key)) return false;
    const removal = this.inTime(numbers, signed, told);
    const kept = this.keep(numbers, removal, removal === signed ? heard : { words: [signed], ...heard });
    if (kept === 'known' || (kept === 'full' && !liveDevice(numbers, removal.key) && !heldDevice(numbers, removal.key))) return false;
    if (isBack(numbers, removal.key, removal.at)) return kept === 'kept'; // that phone was paired again after it
    this.end(removal);
    restoreHolds(this.deps.db, numbers);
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
   * word it was, and who has it out on every way. Where a signer of the kept one is held by that, this one takes its place.
   * True: news for my other links. One that adds nothing changes no hold either: those are worked out from what is kept alone.
   */
  private learn(numbers: Numbers, before: Removal, signed: Removal, heard: Heard, told: ToldBy): boolean {
    const { db } = this.deps;
    const list = new HeardList(db, numbers);
    const note = list.note(before.key);
    const adopts = heard.words !== undefined && note?.words === undefined && before.by === told.from && before.at === signed.at;
    const out = signed.by !== signed.key && list.gone(before.key) !== undefined && !list.back(before.key, signed.at);
    // the kept one itself, dated anew on its way by a PC whose clock is behind: no earlier removal
    const same = [before, note?.first?.removal].some((one) => one && signed.at < one.at && heard.words?.some((word) => word.key === one.key && word.at === one.at));
    const earlier = out && !same && signed.at < list.wordSince(before);
    const first = earlier ? { removal: signed, at: heard.at, ...(heard.words ? { words: heard.words } : {}) } : note?.first;
    const had = note ?? { at: before.at };
    const whose = this.whose(had, heard);
    if (!adopts && !earlier && whose?.join() === had.whose?.join()) return false;
    list.write(before, { ...(adopts ? heard : had), whose, ...(first ? { first } : {}) });
    const others = restoreHolds(db, numbers);
    const next = new HeardList(db, numbers);
    const replaced = out && next.late(before) && !next.late(signed, heard) && this.keep(numbers, signed, heard) === 'kept';
    return earlier || others || replaced;
  }

  private tooManyUnknown(numbers: Numbers, list: HeardList, key: string): boolean {
    const known = new Set(numbers.devices({ withRemoved: true }).map((device) => device.key));
    return !known.has(key) && list.removals.filter((one) => !known.has(one.key)).length >= MAX_UNKNOWN;
  }

  /**
   * A removal dated later than now can be counts from now on, in this device's name: kept with that time it would keep a phone out
   * that is paired again. Where the teller's clock is ahead of this one, from when it was made or heard there by this clock: what the
   * removed device let in since then would else seem to have been here before.
   */
  private inTime(numbers: Numbers, signed: Removal, told: ToldBy): Removal {
    const now = this.now();
    if (signed.at <= now + SKEW_MS || !this.deps.signed) return signed;
    const off = behind(told.now, now);
    const there = signed.by === told.from ? signed.at : time(wordOn(signed, told)?.heard);
    const from = off < 0 && there !== undefined ? Math.min(now, Math.max(there + off, this.from(signed.key))) : now;
    return this.deps.signed(signed.key, Math.min(signed.at, Math.max(from, ((liveDevice(numbers, signed.key) ?? heldDevice(numbers, signed.key))?.addedAt ?? 0) + 1)));
  }

  /** The removal of this very device: believed from a signer my list allows, unless this device was added again since, or a kept removal speaks against it. */
  async takeOwn(numbers: Numbers, value: unknown, told: ToldBy = {}): Promise<boolean> {
    const removal = await removalOk(value);
    if (!removal || removal.key !== this.deps.selfKey || mayRemove(numbers, removal.by)) return false;
    const added = numbers.deviceByKey(this.deps.selfKey)?.addedAt ?? 0;
    if (removal.at <= added) return false;
    const heard = await this.heardAs(removal, told);
    const list = new HeardList(this.deps.db, numbers);
    if (answered(this.deps.db, numbers, removal, heard.words) || list.late(removal, heard) || list.contradicted(removal, heard).length) return false;
    // whose word it was: none from before this device was added, which is about the device it was then
    this.deps.removedHere?.(removal, firstSigner(numbers, removal, heard.words?.filter((word) => word.at > added)));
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
