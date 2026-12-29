// What the one process that holds the lock does in this device's name (My ID, 23.12.2026): begins a My ID, joins one, lets a
// device in, removes, leaves, takes and gives lists, and signs for its connections.
// - Every step reads the record anew and is on the disk before its result is handed out. So nobody ever holds a yes of this
//   device that it would not know of after a power cut.
// - R, the key a My ID begins with, signs the first device and lives nowhere but inside `begin`.
// - No private key is ever handed out, and `sign` refuses every text of the list, so no connection can be talked into
//   signing an entry.
// Joining goes: newKey, then the digits (another piece), then joinBy, which gives the new key's word to the device that
// lets it in, then joined with the list that one sends. A device that is in one My ID proves the digits first and leaves only
// then, so a wrong digit costs it nothing: newKey works while it is still in, joinBy does not.
// Owns: the order of those steps and the private keys while the process runs. Never: the rule (shared/person), a connection.

import { WorkforceError } from '../../shared/errors.ts';
import {
  addText, begun, cannotJoin, cannotLetIn, chainOf, entryOk, fallsWith, firstList, firstText, give, hear, isJoin, isKey, joined, joinList, joinText, leaveText,
  meet, openText, proofOf, removalOf, removeText, standingOf, take,
  type Add, type Entries, type Entry, type Leave, type Notice, type NoRoom, type PersonProof, type Remove, type Verify,
} from '../../shared/person/index.ts';
import { findKey, pairRoot } from '../../shared/link/find/roots.ts';
import type { Clock } from '../contracts.ts';
import { b64url, fromB64url, generateEd25519, rawPublic, signEd25519 } from '../devices/keys.ts';
import type { Lock } from './lock.ts';
import { lookOf } from './look.ts';
import { madeKey, signed, verify, type Own } from './own.ts';
import { RecordError, type PersonRecord, type Role, type Snapshot, type Writer } from './record.ts';
import type { Seal } from './seal.ts';

interface Deps { record: PersonRecord; lock: Lock; seal: Seal; clock: Clock; mark?: string }
/** `silent`: why the key in the record cannot speak here, so it does not count as being in. */
interface Keys { now?: Own; next?: Own; silent?: 'sealed' | 'copied' }

const refuse = (message: string) => new WorkforceError('conflict', message);
/** How many signatures stand in a list: an `open` and an `add` have two. */
const signatures = (list: Entries): number => list.reduce((all, { t }) => all + (t === 'open' || t === 'add' ? 2 : 1), 0);

export class Speaker {
  readonly #deps: Deps;
  #keys: Keys;
  #released = false;
  #looks = 0;
  /** The check of what another device sends, counted. */
  readonly #verify: Verify = (key, text, sig) => { this.#looks++; return verify(key, text, sig); };

  constructor(deps: Deps, keys: Keys) {
    this.#deps = deps;
    this.#keys = keys;
  }

  /** The current key still did not open on this PC when the person chose to begin anew. */
  get silent(): 'sealed' | 'copied' | undefined { return this.#keys.silent; }

  /** Lets another process speak. Nothing works here afterwards. */
  release(): void {
    this.#released = true;
    this.#keys = {};
    this.#deps.lock.release();
  }

  // ---------------------------------------------------------------- beginning and joining

  /**
   * A new My ID with this device as its first one. Not while it is in another: it leaves that one first. `another`: the number
   * of the one just begun belongs to somebody else, so a new one takes its place while no other device was ever in it.
   */
  async begin({ another = false } = {}): Promise<void> {
    this.#free(this.#read(), another);
    const begin = await this.prepareBeginning(another);
    begin();
  }

  /** Seal and test the new key before giving up an existing one. The caller can check the profile again right before writing. */
  async prepareBeginning(another = false): Promise<() => void> {
    this.#held();
    const { own, row } = await madeKey(this.#deps.seal, this.#deps.mark);
    const r = generateEd25519(); // its private half is gone when this function ends
    const root = b64url(rawPublic(r.publicKey));
    const { key } = own;
    const open = { t: 'open', root, key, yes: signed(r.privateKey, openText(root, key)), sig: signed(own.private, firstText(root, key)) } as const;
    return () => {
      this.#change((snapshot, write) => {
        this.#free(snapshot, another);
        write.key('now', { ...row, root });
        write.key('next', undefined);
        write.keep(begun(open), this.#today(() => false));
      });
      this.#keys = { now: own };
    };
  }

  /** The person's word that a lost or damaged record is to be put aside. The other devices still list this one's old key. */
  startOver(): void {
    this.#held();
    const { is } = this.#deps.record.look();
    if (is !== 'lost' && is !== 'damaged') throw refuse('The list of your devices on this PC is fine.');
    this.#deps.record.putAside(String(this.#deps.clock.now()));
    this.#keys = {};
  }

  /** A new key to join with; its public half. Each try needs a new one, because a key comes into a list once and never again. */
  async newKey(): Promise<string> {
    this.#held();
    const { own, row } = await madeKey(this.#deps.seal, this.#deps.mark);
    this.#change((_, write) => write.key('next', row));
    this.#keys = { ...this.#keys, next: own };
    return own.key;
  }

  /**
   * The new key's word that it comes into the My ID `root` through the device `by`. The same question gets the same answer;
   * another one needs a new key. 'removed', 'finished': by what this device still holds of that My ID, `joined` would say so
   * afterwards; so it gives no word, and the other device lets in no key that nobody will use.
   */
  joinBy({ root, by, join }: { root: string; by: string; join: string }): { sig: string } | 'removed' | 'finished' {
    if (!isKey(root) || !isKey(by) || !isJoin(join) || root === by) throw new WorkforceError('bad_request', 'The other device sent something unreadable.');
    const { next } = this.#keys;
    const why = this.#change((snapshot, write) => {
      this.#free(snapshot);
      const held = snapshot.lists.get(root)?.list;
      const no = held && cannotJoin(held, by);
      if (no) return no;
      const row = snapshot.next;
      if (!next || row?.key !== next.key || [root, by].includes(next.key)) throw refuse('There is no key to join with.');
      if (row.root && (row.root !== root || row.by !== by || row.join !== join)) throw refuse('This key is already on its way to another device.');
      write.key('next', { ...row, root, by, join });
      return undefined;
    });
    return why ?? { sig: signed(next!.private, joinText(root, by, next!.key, join)) };
  }

  /**
   * The list that `by` sent after it let the new key in. `told`: what other devices answered when asked for removals. 'in':
   * from now on this device is in, and its old key is gone. 'refused': that is no list with both in it. 'removed': one of
   * the two is out by a removal. 'finished': that My ID takes nobody any more. Nothing changes unless it is 'in'.
   */
  joined(given: unknown, told: readonly unknown[] = []): 'in' | 'refused' | 'removed' | 'finished' {
    const { next } = this.#keys;
    const answer = this.#change((snapshot, write) => {
      const list = this.#listFor(snapshot, given, told);
      if (typeof list === 'string') return list; // said also while it is still in another My ID: that one is not left for such a list
      this.#free(snapshot);
      const { by: _by, join: _join, ...row } = snapshot.next!;
      write.key('now', row);
      write.key('next', undefined);
      write.keep(list, this.#today((entry) => !(entry.t === 'add' && entry.key === row.key)));
      return 'in';
    });
    if (answer === 'in') this.#keys = { now: next };
    return answer;
  }

  /** The key of the My ID this device is in opened again after the new one gave its word, and this list holds: `leave` comes before
   *  `joined`. While it is false, nothing is to be left. */
  leavesFor(given: unknown, told: readonly unknown[] = []): boolean {
    const snapshot = this.#read();
    return this.#stays(snapshot) && typeof this.#listFor(snapshot, given, told) !== 'string';
  }

  /** The list this device would stand in with its new key, or why there is none. */
  #listFor({ next: row, lists }: Snapshot, given: unknown, told: readonly unknown[]): Entries | 'refused' | 'removed' | 'finished' {
    const { next } = this.#keys;
    if (!next || row?.key !== next.key || !row.root || !row.by) throw refuse('There is no key to join with.');
    const who = { me: next.key, by: row.by };
    const first = firstList(given, { root: row.root, ...who }, verify);
    return first ? joinList(first, who, { held: lists.get(row.root)?.list, told }, verify) : 'refused';
  }

  // ---------------------------------------------------------------- what the person presses

  /** Lets the device `key` in; `sig` is its word (joinBy). The entry, or why not; 'refused': that word does not hold. */
  letIn({ key, join, sig }: { key: string; join: string; sig: string }): Add | NoRoom | 'refused' {
    return this.#asMe((list, me, keep) => {
      const root = this.#root(list);
      const why = cannotLetIn(list, me.key, key);
      if (why) return why;
      if (!isKey(key) || !isJoin(join)) return 'refused';
      const entry = entryOk({ t: 'add', root, by: me.key, key, join, yes: signed(me.private, addText(root, me.key, key, join)), sig }, verify);
      if (entry?.t !== 'add') return 'refused';
      keep(joined(list, [entry]));
      return entry;
    });
  }

  /**
   * Removes `target`. `asked`: the devices the person was shown as falling with it (fallsWith); `mine`: those of them that
   * stay. 'changed': others would fall by now, so the person has to be asked again. 'nothing': there is nothing to remove.
   * 'full': this device has signed as many removals as one may; another device can still do it.
   */
  remove(target: string, { mine, asked }: { mine: readonly string[]; asked: readonly string[] }): Remove | 'changed' | 'nothing' | 'full' {
    return this.#asMe((list, me, keep) => {
      const falls = new Set(fallsWith(list, me.key, target).map(({ key }) => key));
      if (falls.size !== new Set(asked).size || asked.some((key) => !falls.has(key))) return 'changed';
      const what = removalOf(list, me.key, target, mine);
      if (!what) return 'nothing';
      if (what === 'full') return 'full';
      const root = this.#root(list);
      const entry: Remove = { t: 'remove', root, by: me.key, ...what, sig: signed(me.private, removeText(root, me.key, what.out, what.stay)) };
      keep(joined(list, [entry]));
      return entry;
    });
  }

  /** This device goes. Its key stays until a new one replaces it, so that it can still say so to the others (`give`). */
  leave(): Leave {
    return this.#asMe((list, me, keep) => {
      const { root, in: there, finished } = standingOf(list);
      if (finished || !there.has(me.key)) throw refuse('This device is in no My ID.');
      const entry: Leave = { t: 'leave', root, by: me.key, sig: signed(me.private, leaveText(root, me.key)) };
      keep(joined(list, [entry]));
      return entry;
    });
  }

  // ---------------------------------------------------------------- with another device; the connection has proved its key

  /** How many signatures of other devices were checked so far. Each takes milliseconds. */
  get looks(): number { return this.#looks; }

  /**
   * Takes the list of the device `from`. `news`: how many entries were new here; undefined: nothing is taken from that one.
   * `stopped`: too many signatures in it did not hold, so the rest was not looked at. What held is kept all the same.
   * `useless`: how many signatures were checked that brought nothing.
   */
  take(from: string, given: unknown): { news: number; refused: number; newer: boolean; stopped?: true; useless: number } | undefined {
    return this.#asMe((list, me, keep) => {
      const before = this.#looks;
      const taken = take(list, { me: me.key, from }, given, this.#verify);
      if (!taken) return undefined;
      keep(taken.entries);
      return { news: taken.entries.length - list.length, refused: taken.refused, newer: taken.newer, useless: this.#looks - before - signatures(taken.entries) + signatures(list), ...(taken.stopped ? { stopped: true } : {}) };
    });
  }

  /**
   * `from` says that this device is out. `holds`: it does, and this device is out from now on. When `from` is in by the own list,
   * the way down to the signer is first taken like any list of that device: what is right in it stays, whatever becomes of the
   * notice, and is not checked again with the next one.
   */
  hear(from: string, notice: unknown): { holds: boolean; news: number; useless: number; stopped?: true } {
    return this.#asMe((list, me, keep) => {
      const before = this.#looks;
      const who = { me: me.key, from };
      const way = take(list, who, (notice as { chain?: unknown } | null | undefined)?.chain, this.#verify);
      const wider = way?.entries ?? list;
      const next = way?.stopped ? undefined : hear(wider, who, notice, this.#verify);
      const kept = next ?? wider;
      keep(kept);
      return { holds: next !== undefined, news: kept.length - list.length, useless: this.#looks - before - signatures(kept) + signatures(list), ...(way?.stopped ? { stopped: true } : {}) };
    });
  }

  /** Why this device could not come into `root` through `by`, as far as it knows by itself; asked before it leaves another My ID. */
  mayJoin({ root, by }: { root: string; by: string }): 'removed' | 'finished' | undefined {
    const held = this.#read().lists.get(root)?.list;
    return held && cannotJoin(held, by);
  }

  /** The steps from the first device to this one, for a device that never heard of it (`meet` there); undefined: it is not in. */
  way(): Entries | undefined {
    const { list, me } = this.#mine(this.#read());
    const { in: there, finished } = standingOf(list);
    return !finished && there.has(me.key) ? chainOf(list, me.key) : undefined;
  }

  /** The device `from` stands nowhere in the list here and shows its way. What it gets for it; undefined: that way does not hold. */
  meet(from: string, way: unknown): { list: Entries } | { notice: Notice } | undefined {
    return this.#asMe((list, me, keep) => {
      const wider = meet(list, { me: me.key, from }, way, this.#verify);
      const given = wider && give(wider, { me: me.key, to: from });
      if (wider && given && 'list' in given) keep(wider); // one that is out changes nothing here
      return given;
    });
  }

  /** What the device `to` gets from this one. */
  give(to: string): { list: Entries } | { notice: Notice } | undefined {
    const { list, me } = this.#mine(this.#read());
    return give(list, { me: me.key, to });
  }

  /** Whether `key` is another device of this person right now. Only such a one may ever be given a company. */
  trusts(key: string): boolean {
    const { list, me } = this.#mine(this.#read());
    const { in: there, finished } = standingOf(list);
    return !finished && key !== me.key && there.has(me.key) && there.has(key);
  }

  /** What shows the meeting server and a new device that this one was let in; undefined: it is not in. */
  proof(): PersonProof | undefined {
    const { list, me } = this.#mine(this.#read());
    const { in: there, finished } = standingOf(list);
    return !finished && there.has(me.key) ? proofOf(list, me.key) : undefined;
  }

  /** The secret this device shares with an own one, for finding each other over the public relays (shared/link/find). */
  async pairRoot(theirs: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
    const { me } = this.#mine(this.#read());
    const seed = Buffer.from(String(me.private.export({ format: 'jwk' }).d), 'base64url');
    try { return await pairRoot((await findKey(seed)).privateKey, fromB64url(me.key), theirs); } finally { seed.fill(0); }
  }

  /** Signs what a connection needs, with the key this device is in with or the one it joins with. Never an entry of a list. */
  sign(data: Uint8Array, as: Role = 'now'): string {
    this.#held();
    const own = this.#keys[as];
    if (!own) throw refuse('There is no key to sign with.');
    if (Buffer.from(data).subarray(0, 10).toString('latin1') === 'wf-person-') throw new WorkforceError('forbidden', 'This text is not for a connection.');
    return b64url(signEd25519(own.private, data));
  }

  // ---------------------------------------------------------------- how every step runs

  #held(): void { if (this.#released) throw refuse('Another part of Autark speaks for this device now.'); }

  /** The record as it is now; an empty one when there is none yet. */
  #read(): Snapshot {
    this.#held();
    const looked = this.#deps.record.look();
    if (looked.is === 'here') return looked.snapshot;
    if (looked.is === 'none') return { lists: new Map() };
    throw new RecordError(looked.is);
  }

  #change<T>(work: (snapshot: Snapshot, write: Writer) => T): T {
    this.#held();
    return this.#deps.record.change(work);
  }

  #asMe<T>(work: (list: Entries, me: Own, keep: (list: Entries) => void) => T): T {
    return this.#change((snapshot, write) => {
      const { list, me } = this.#mine(snapshot);
      return work(list, me, (next) => write.keep(next, this.#today(() => false)));
    });
  }

  /** This device's key and list, when it is the key this process opened and may speak with. */
  #mine({ now, lists }: Snapshot): { list: Entries; me: Own } {
    const me = this.#keys.now;
    if (!me || now?.key !== me.key) throw refuse('This device has no My ID that it can speak for.');
    return { list: lists.get(now.root!)!.list, me };
  }

  /** Throws while this device is in a My ID with a key that works: there it leaves first, or the others would list it for good. */
  #free(snapshot: Snapshot, another = false): void {
    if (another && lookOf({ is: 'here', snapshot }).list?.length === 1) return; // only its own first entry: nobody else can list it
    if (this.#stays(snapshot)) throw refuse('This device is in a My ID. It has to leave it first.');
  }
  #stays(snapshot: Snapshot): boolean { return !this.#keys.silent && lookOf({ is: 'here', snapshot }).is === 'in'; }

  #root(list: Entries): string { return standingOf(list).root; }

  #today(before: (entry: Entry) => boolean): (entry: Entry) => { seen: number; before: boolean } {
    const seen = this.#deps.clock.now();
    return (entry) => ({ seen, before: before(entry) });
  }
}
