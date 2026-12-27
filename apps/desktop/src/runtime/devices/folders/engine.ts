// Keeps one member's copy in step with what its rows say: looks at the source, writes down what changed there, and brings and
// places the versions that won. It knows the rules (core.ts), a source (source.ts) and the records (store.ts) – no device, no
// network, no folder of its own kind. Everything runs in one queue: a look, a placement and a decision never overlap.
// - A change counts when two looks SETTLE_MS apart see the same; what cannot be read is never taken for gone; a root that is
//   missing, lost its mark or got another folder's rests with a reason; one whose files are all gone is linked anew, so they come back.
// - The mark in the root changes with every pass that wrote rows. One the records do not know – a restored backup of the
//   folder or of the database – links anew as well: linking loses and deletes nothing. When both came back together they fit;
//   what is changed then counts under this run's own name, so it stays beside what had been made after the backup.
//   It also names the member: of two devices on the very same folder (a network share) the one set up later has it.
// - A renamed file arrives as a deletion and a new name: its content moves on from where the deletion set it aside.
// - Before a file moves, a note says what is about to happen; the next look finishes or undoes what broke off.
// Owns: this loop. Never: decides a conflict, or compares times.

import { randomBytes } from 'node:crypto';
import { WorkforceError } from '../../../shared/errors.ts';
import { errorText, givingWay, unref } from '../basics.ts';
import type { Piece } from '../files/index.ts';
import { decided, found, lost, secondName, step, token, type Count, type Head, type Row } from './core.ts';
import { Bringer, RETRY_MS, type BringOptions } from './bring.ts';
import { Looks, remains } from './looks.ts';
import { foreign, shut } from './mark.ts';
import { SAID } from './said.ts';
import { hidden, type Listing } from './source.ts';
import type { Note } from './store.ts';
import { Troubles } from './troubles.ts';

/** One pass hashes or brings for this long, then looks and the other files have their turn. */
const SLICE_MS = 30_000;
/** How often what is left over goes although nothing moved. */
const TIDY_MS = 60 * 60_000;
/** From here on reading what is new takes a while, and is said. */
const MUCH = { files: 200, bytes: 200_000_000 };

export interface EngineOptions extends BringOptions {
  /** Stands in the mark, so one folder's copy is never taken for another's. */
  id: string;
  nameOf(member: string): string;
  /** How long between the regular looks. */
  everyMs: number;
  settleMs?: number;
}

const random = () => randomBytes(8).toString('hex');
const now = () => performance.now(); // never the clock of the wall

export class Engine {
  /** Why the folder rests; undefined: it works. `away`: only because its phone is not connected. */
  hold: string | undefined;
  private away = false;
  private readonly o: EngineOptions;
  private readonly looks: Looks;
  private readonly bringer: Bringer;
  private queue: Promise<unknown> = Promise.resolve();
  private timer: NodeJS.Timeout | undefined;
  private unwatch: (() => void) | undefined;
  private stopped = false;
  private lookAt = 0;
  /** When finding out what has to come is due: `actAt` whatever rests, `wishAt` not before `walkAt`. */
  private actAt = Infinity;
  private wishAt = Infinity;
  private rested = 0; // the earliest next look: a big folder is not read without a pause
  private began = 0; // when this pass began to hash, or to place
  private listing: Listing | undefined;
  /** The source changed, and its list had no room on the way here. */
  private behind = false;
  /** Why a version could not be brought or placed, and how long one that failed rests. */
  private readonly troubles = new Troubles();
  private wrote = false;
  private broke = 0; // passes in a row that broke off and left a look due
  /** Linked anew, and not every file has been read since. */
  private fresh = false;
  private took = 0; // duration of the last whole look
  /** How long finding out what has to come took last, and until when it rests: with thousands of files that wait it takes seconds. */
  private walk = 0;
  private walkAt = 0;
  private tidyAt = 0;
  /** Contents others' versions still want here, and where one of them was set aside a moment ago. */
  private wants: ReadonlySet<string> = new Set();
  private spare = new Map<string, string>();
  /** Contents on their way here: not tried yet in this pass, or its time ran out before they were whole. */
  private coming = new Set<string>();
  /** What the last change made here counted as (core.ts Count). Never written down: what comes back from a backup would count on from there. */
  private counted: Count;

  constructor(options: EngineOptions) {
    this.o = options;
    this.bringer = new Bringer(options, (atOnce) => this.stopped || (!atOnce && now() - this.began > SLICE_MS), (ms) => this.poke(ms));
    this.counted = this.newCount();
    this.looks = new Looks(options.settleMs ?? 2000);
    this.arm();
  }

  /** Looks at the folder soon. */
  look(ms = 0): void { this.lookAt = Math.min(this.lookAt, now() + ms); this.arm(); }
  /** Other members' rows arrived, or one can be reached again. With `ms`: then, even while finding out what has to come rests. */
  poke(ms?: number): void {
    if (ms === undefined) this.wishAt = Math.min(this.wishAt, now() + 200); else this.actAt = Math.min(this.actAt, now() + ms);
    this.arm();
  }
  /** No waiting for the next try: one of these members can be reached, and could not in the last pass. Without `of`: a phone has a better way now. */
  resume(of?: (member: string) => boolean): void {
    if (of) { if (this.bringer.missed(of)) this.poke(); return; }
    if (this.behind) { this.rested = 0; this.look(); }
    if ([...this.troubles.values()].some((why) => why === SAID.away || why === SAID.internet)) this.poke();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.queue;
    this.unwatch?.(); // last: a pass that was under way may have begun to watch just now
  }

  /** Paths that do not travel or could not be placed, each with the reason. */
  problems(): Map<string, string> {
    return new Map([...(this.listing?.unread ?? []).map((rel) => [rel, SAID.unreadable] as const), ...(this.listing?.problems ?? []), ...this.troubles]);
  }

  brings(sha: string): boolean { return !this.hold && this.coming.has(sha); }

  /** A piece of a content this member holds. Throws when none of its files can be had now, so that nobody asks for each of them. */
  async piece(sha: string, offset: number): Promise<Piece | undefined> {
    const { id, store, source } = this.o;
    const closed = async () => shut(await source.mark(), id, store.me);
    let why = this.hold && await closed(); // looked at anew: a drive that is back serves before the next pass
    if (!why) {
      for (const rel of store.holding(sha)) {
        const piece = await source.read(rel, offset).catch(() => undefined);
        if (piece) return piece;
      }
      why = await closed();
    }
    if (why) throw new WorkforceError('unavailable', why);
    return undefined;
  }

  /**
   * Decides the conflict at `rel` as it was shown (`shown`: core.ts token): `keep` a member's version, or both. Done here at
   * once, the others take it like any change. Returns why it did not happen.
   */
  settle(rel: string, shown: string, keep: string): Promise<string | undefined> {
    return this.run(async () => {
      this.bringer.anew();
      const { store, source } = this.o;
      if (!await this.enter()) return this.hold;
      const rows = store.rows(rel);
      const todo = step(rows, store.me);
      if (todo.do !== 'wait' || token(rows) !== shown || store.notes().has(rel)) return (store.notes().has(rel) && this.troubles.get(rel)) || SAID.anew;
      const files = todo.heads.filter((head) => head.sha);
      const both = keep === 'both';
      if (both && files.length < 2) return SAID.oneFile;
      const head = both ? files[0] : todo.heads.find((one) => one.members.includes(keep));
      if (!head) return SAID.anew;
      for (const other of both ? files.slice(1) : []) {
        const why = await this.second(rel, secondName(rel, this.o.nameOf(other.members[0]), other.at), other);
        if (why) return why;
      }
      const mine = rows.get(store.me)?.sha ?? '';
      const row = { sha: head.sha, size: head.size, at: head.at, vv: decided(rows, this.count(), head.sha) };
      if (mine !== head.sha) {
        const why = (head.sha ? await this.bringer.bring(rel, head, true) : undefined) ?? await this.put(rel, mine, row, 'lost');
        if (why !== undefined) return why || SAID.away;
      } else {
        const here = mine ? await source.hash(rel) : undefined;
        if (mine && here?.sha !== mine) { this.look(); return SAID.anew; }
        store.put(rel, row, here?.entry.stamp ?? '');
        this.wrote = true;
      }
      this.poke(0);
      return undefined;
    });
  }

  private run<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private arm(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.stopped) return;
    const at = Math.min(this.actAt, Math.max(this.wishAt, this.walkAt), Math.max(this.lookAt, this.rested), Math.max(this.looks.at, this.looks.rested));
    this.timer = unref(setTimeout(() => { void this.run(() => this.pass(at)); }, Math.max(0, at - now())));
  }

  /** Judge as the pass starts: many may have lined up while one worked. A hint alone never asks to walk all rows. */
  private async pass(at = Infinity): Promise<void> {
    if (this.stopped) return;
    const acts = Math.max(at, now()) >= Math.min(this.actAt, Math.max(this.wishAt, this.walkAt));
    if (acts) this.actAt = this.wishAt = Infinity;
    try {
      if (await this.enter()) {
        const first = !this.listing, whole = first || now() >= Math.max(this.lookAt, this.rested);
        if (whole || now() >= Math.max(this.looks.at, this.looks.rested)) await this.lookNow(!whole);
        if (acts || first || now() >= Math.max(this.wishAt, this.walkAt)) { this.wishAt = Infinity; await this.act(); }
        await this.remark();
        this.lookAt = Math.min(this.lookAt, now() + Math.max(this.o.everyMs, 60 * this.took));
        if (this.troubles.size) this.actAt = Math.min(this.actAt, now() + Math.max(RETRY_MS, 60 * this.walk));
      } else this.lookAt = now() + RETRY_MS;
      this.broke = 0;
    } catch (error) { // a source that broke off: what it left is put right by the next look
      this.o.log('folder sync: a pass broke off', { error: errorText(error) });
      this.looks.rested = now() + RETRY_MS;
      this.broke = this.lookAt <= now() ? this.broke + 1 : 0;
      this.lookAt = Math.min(this.broke > 1 ? Infinity : this.lookAt, now() + RETRY_MS); // one still due, perhaps asked for meanwhile, is tried at once, but not again and again
    }
    if (this.stopped) return;
    this.say();
    this.arm();
  }

  /** Tells every device how this member stands. */
  private say(): void {
    const pending = this.looks.pending;
    const bytes = this.fresh || pending.size > MUCH.files ? 0 : [...pending.keys()].reduce((sum, rel) => sum + (this.listing?.files.get(rel)?.size ?? 0), 0);
    const hold = this.hold ?? (this.behind ? SAID.lists : undefined);
    const reading = !hold && (this.fresh || pending.size > MUCH.files || bytes > MUCH.bytes) ? pending.size : 0;
    try {
      this.o.store.say({ ...(hold ? { hold } : {}), ...(this.away ? { away: true } : {}), ...(reading ? { reading } : {}), problems: this.problems().size - this.troubles.size, ...this.troubles.said() });
    } catch (error) { this.o.log('folder sync: its state was not written', { error: errorText(error) }); } // a full disk: said with the next pass
  }

  /** Whether the root is there and is the one that was linked; links it when it is new here or came back from a backup. */
  private async enter(): Promise<boolean> {
    const root = await this.o.source.mark();
    const link = this.o.store.link();
    const why = 'missing' in root ? root.missing : !link ? undefined : root.text === undefined ? SAID.noMark : foreign(root.text, this.o.id, this.o.store.me);
    this.hold = why;
    this.away = 'missing' in root && root.away === true;
    if (why || 'missing' in root) {
      this.unwatch?.();
      this.unwatch = this.listing = undefined;
      this.looks.reset();
      this.troubles.again();
      return false;
    }
    if (!link || !link.marks.includes(root.text!)) await this.linkAnew();
    this.unwatch ??= this.o.source.watch((rel, named) => {
      const was = this.looks.at;
      if (!this.looks.touch(rel, named)) { if (this.lookAt > now() + 500) this.look(500); }
      else if (was !== this.looks.at) this.arm();
    });
    return true;
  }

  private newMark = (): string => `${this.o.id} ${this.o.store.me} ${random()}`;
  private newCount = (): Count => ({ name: `${this.o.store.me.slice(0, 8)}${random()}`, n: 1 });
  private count(): Count { return this.counted = { ...this.counted, n: this.counted.n + 1 }; }

  /** The root gets its mark first: when it breaks off here, the mark is unknown and it is linked once more. */
  private async linkAnew(): Promise<void> {
    const mark = this.newMark();
    await this.o.source.setMark(mark);
    this.counted = this.newCount(); // the rows go, so every file is born once more
    this.o.store.relink({ marks: [mark] });
    this.looks.reset();
    this.fresh = true;
    this.listing = undefined;
    this.look();
  }

  /** A new mark after rows were written; until it stands, the old one counts too. */
  private async remark(): Promise<void> {
    if (!this.wrote) return;
    const link = this.o.store.link()!;
    const mark = this.newMark();
    this.o.store.setLink({ marks: [mark, ...link.marks] });
    await this.o.source.setMark(mark);
    this.o.store.setLink({ marks: [mark] });
    this.wrote = false;
  }

  private async lookNow(part: boolean): Promise<void> {
    const { store, source } = this.o;
    const began = now(), due = this.lookAt;
    this.lookAt = Infinity;
    const list = await source.list(this.looks.take(part ? this.listing : undefined));
    this.behind = !list;
    if (!list) { this.rested = this.looks.rested = now() + this.o.everyMs; return; }
    if (list.at) {
      this.lookAt = Math.min(due, this.lookAt);
      this.looks.rested = now() + 5 * (now() - began);
    } else {
      this.listing = list;
      this.took = Math.min(now() - began, 2 * this.took + 100); // one slow answer is no large folder
      this.rested = this.looks.rested = now() + 5 * this.took;
      await this.finishNotes(list);
    }
    const mine = store.mine(list.at), notes = store.notes();
    if (!list.at) this.bringer.own(mine);
    const { old, ready, changed } = this.looks.compare(this.listing, list, mine, notes);
    const pending = this.looks.pending;
    if (!list.at && ready.length && !list.files.size) return this.linkAnew(); // only a whole look proves all of it is gone
    if (ready.length) this.say();
    this.began = now(); // the list is no part of the time to hash
    let checked = !list.at;
    for (const rel of ready) {
      if (this.stopped || now() - this.began > SLICE_MS) break;
      if (notes.has(rel)) { this.looks.later(rel); continue; }
      if (pending.get(rel)!.stamp === 'gone') {
        if (!checked && !await remains(source, this.listing!)) { this.looks.rested = this.rested; this.look(); break; }
        checked = true;
        this.record(rel, { sha: '', size: 0, at: Date.now() }, '');
      } else {
        const read = await source.hash(rel);
        if (!read?.entry.stamp) { this.looks.later(rel); continue; }
        if (read.sha === mine.get(rel)?.sha) store.seen(rel, read.entry.stamp);
        else this.record(rel, { sha: read.sha, size: read.entry.size, at: read.entry.at }, read.entry.stamp);
      }
      pending.delete(rel);
    }
    if (!pending.size) this.fresh = false;
    this.looks.schedule();
    if (!list.at || changed || this.looks.released(old, store, this.wants)) this.wishAt = Math.min(this.wishAt, now());
  }

  /** What was found at a path is this member's version now. */
  private record(rel: string, content: Omit<Row, 'vv'>, stamp: string): void {
    const { store } = this.o;
    store.tx(() => store.put(rel, { ...content, vv: found(store.rows(rel), store.me, this.count(), content.sha) }, stamp));
    this.bringer.have(content.sha);
    this.wrote = true;
  }

  /** Placements that broke off: finished when the new content stands there, else the old one goes back. */
  private async finishNotes(listing: Listing): Promise<void> {
    const { store, source } = this.o;
    for (const [rel, note] of store.notes()) {
      if (listing.files.has(rel)) {
        const read = await source.hash(rel);
        if (read?.sha === note.sha) this.placed(rel, note, read.entry.stamp); else if (read) store.note(rel, undefined);
      } else if (hidden(this.listing!, rel)) continue;
      else if (!note.sha) this.placed(rel, note, '');
      else {
        const why = note.expect ? await source.back(rel, note.aside, note.expect).then(() => undefined, (error: unknown) => errorText(error) || SAID.busy) : undefined;
        if (why) this.look(RETRY_MS); else store.note(rel, undefined); // the other files have their turn meanwhile
        if (why && this.troubles.news(rel, why)) this.o.log('folder sync: what was set aside did not go back', { rel, error: why });
      }
    }
  }

  private placed(rel: string, { sha, size, at, vv }: Row, stamp: string): void {
    this.o.store.tx(() => { this.o.store.put(rel, { sha, size, at, vv }, stamp); this.o.store.note(rel, undefined); });
    this.bringer.placed(sha);
    this.wrote = true;
  }

  /** Removes and takes what the rows say: removals first, they make room for names; then the small files before the large. */
  private async act(): Promise<void> {
    if (!this.listing) return;
    const { store, source } = this.o;
    const giveWay = givingWay(); // files that only wait cost no real wait, and there may be thousands
    const notes = store.notes();
    const todo: Array<{ rel: string; size: number; sha: string; holders: string[] }> = [];
    const wanted = new Map<string, string>();
    const began = now();
    for (const open of store.open()) {
      await giveWay(); // also past a stretch where nothing is open
      if (this.stopped) return;
      for (const [rel, rows] of open) {
        await giveWay();
        if (this.stopped) return;
        const next = step(rows, store.me);
        if (next.do !== 'take' && next.do !== 'remove') continue;
        const { sha, size } = next.head;
        wanted.set(rel, sha);
        if (this.looks.pending.has(rel) || notes.has(rel) || hidden(this.listing!, rel)) continue;
        todo.push(next.do === 'take' ? { rel, size, sha, holders: this.bringer.holders(rows, sha) } : { rel, size: -1, sha, holders: [] });
      }
    }
    this.walk = Math.min(now() - began, 2 * this.walk + 100); // like a look: whole only when it stays slow
    this.walkAt = now() + 5 * this.walk;
    this.troubles.keep(new Set([...notes.keys(), ...todo.map(({ rel }) => rel)]), wanted); // the others stay said until their turn
    this.wants = new Set(wanted.values());
    this.coming = new Set(todo.flatMap(({ rel }) => wanted.get(rel) || []));
    for (const sha of this.spare.keys()) if (!this.wants.has(sha)) this.spare.delete(sha);
    this.bringer.begin(this.wants);
    let moved = false;
    this.began = now(); // gathering is no part of the time to place: where it takes longer than that, nothing would ever arrive
    for (const { rel, size, sha, holders } of todo.sort((a, b) => a.size - b.size)) {
      await giveWay();
      if (this.stopped) return;
      if (now() - this.began > SLICE_MS) { this.poke(0); return; }
      // What this pass knows already is said without the records and the disk: thousands may wait for the same member.
      const waits = size >= 0 && !this.spare.has(sha) && !this.bringer.has(sha) ? this.bringer.waits({ sha, size }, holders) : undefined;
      const why = this.troubles.rest(rel) ?? waits ?? await this.place(rel).catch((error: unknown) => {
        const text = errorText(error) || SAID.busy;
        if (this.troubles.fail(rel, sha, text)) this.o.log('folder sync: a placement broke off', { rel, error: text });
        this.look(); // its note is looked at first, and at once: what was set aside goes back
        return text;
      });
      if (why) this.troubles.set(rel, why);
      else {
        this.troubles.delete(rel);
        if (store.rows(rel).get(store.me)?.sha !== sha) continue;
        moved = wanted.delete(rel);
      }
      this.coming.delete(sha);
    }
    if (!moved && now() < this.tidyAt) return; // a look at a phone's folder stays one short answer, also while something waits
    await source.tidy(new Set(wanted.values()));
    this.tidyAt = now() + TIDY_MS;
  }

  private async place(rel: string): Promise<string | undefined> {
    const { store } = this.o;
    const want = step(store.rows(rel), store.me);
    if (want.do !== 'take' && want.do !== 'remove') return undefined;
    const from = want.do === 'take' ? this.spare.get(want.head.sha) : undefined;
    const why = want.do === 'take' && !from ? await this.bringer.bring(rel, want.head) : undefined;
    if (why !== undefined) return why || undefined;
    const rows = store.rows(rel); // more may have arrived meanwhile
    const still = step(rows, store.me);
    if (still.do !== want.do || !('head' in still) || still.head.sha !== want.head.sha) { this.poke(); return undefined; }
    const mine = rows.get(store.me)?.sha ?? '';
    const { sha, size, at, vv } = still.head;
    return this.put(rel, mine, { sha, size, at, vv }, mine && lost(still.head, mine) ? 'lost' : sha ? 'replaced' : 'deleted', from);
  }

  /** Moves `row`'s content (`from`: set aside a moment ago) to where exactly `expect` is now, and writes the row. Returns why not; '' = at once once more. */
  private async put(rel: string, expect: string, row: Row, why: 'replaced' | 'deleted' | 'lost', from?: string): Promise<string | undefined> {
    const { store, source } = this.o;
    const note: Note = { ...row, expect, aside: expect ? await source.aside(rel, why, expect) : '' };
    store.note(rel, note);
    this.spare.delete(row.sha); // it serves once; whatever comes of it, the next try brings the content the usual way
    const made = await source.put(rel, { expect, sha: row.sha, at: row.at, aside: note.aside, ...(from ? { from } : {}) });
    if (typeof made === 'object' && 'done' in made) {
      if (this.wants.has(expect)) this.spare.set(expect, note.aside);
      this.placed(rel, row, made.entry?.stamp ?? '');
      return undefined;
    }
    store.note(rel, undefined); // nothing moved
    if (made === 'gone') { this.poke(0); return ''; }
    if (made === 'changed') { this.troubles.fail(rel, row.sha, SAID.broken); this.look(); return SAID.anew; }
    return made === 'later' ? SAID.busy : made.problem;
  }

  /** The second file when both versions are kept; the same one is there already when another device decided alike. */
  private async second(from: string, rel: string, head: Head): Promise<string | undefined> {
    const { store } = this.o;
    const rows = store.rows(rel);
    const mine = rows.get(store.me)?.sha;
    if (mine) return mine === head.sha ? undefined : SAID.taken;
    const { sha, size, at } = head;
    const why = await this.bringer.bring(from, head, true);
    return why ?? this.put(rel, '', { sha, size, at, vv: found(rows, store.me, this.count(), sha) }, 'replaced');
  }
}
