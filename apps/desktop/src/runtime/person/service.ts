// My ID while Autark runs (23.12.2026): takes the lock when this device has a key, keeps the connection and the lines to the
// person's other devices, and does what the person presses. One process speaks. Another can ask for the lock; the holder
// lets go of it but never signs on the other process's word.
// - No key: no lock, no connection. A device that is alone in every company begins by itself (alone.ts); others are asked.
// - `sealed`: tried again when the menu opens or the PC wakes. A new key instead of a silent one is only the person's press.
// Owns: when this device speaks, and the order of leaving and beginning. Never: who may press (own-screen.ts), the words of
// the menu (view.ts), how joining goes (joining.ts, join/*), how the lock is taken and changes hands (holder.ts, hand-over.ts).

import { WorkforceError } from '../../shared/errors.ts';
import type { MyId, MyIdFalls } from '../../shared/model/my-id.ts';
import { longOf, personNumberOf, type ScanCode } from '../../shared/person/index.ts';
import { fingerprintOf, fromB64url } from '../devices/keys.ts';
import { Departure } from './departure.ts';
import type { MyIdDeps } from './deps.ts';
import { HandOver } from './hand-over.ts';
import { healing } from './healing.ts';
import { Holder } from './holder.ts';
import { entryId, signedBy } from './line.ts';
import type { AgentEntered, Entered } from './join/desk.ts';
import type { Target } from './join/run.ts';
import { Joining, staysIn } from './joining.ts';
import { Links, type Way } from './links.ts';
import type { Look } from './look.ts';
import { PersonMeeting } from './meeting.ts';
import { Notes } from './notes.ts';
import { onlyAPress, type Press } from './own-screen.ts';
import { Said, type SaidLine } from './said.ts';
import type { Speaker } from './speaker.ts';
import { fallsOf, joinViewOf, viewOf } from './view.ts';

const BUSY_MS = 30_000;
const SEALED_MS = 5_000;

export type { MyIdDeps };

/** Who began this device's own request, for whom, and whether the person gives up the My ID it is in for that. */
interface Joins { press: Press; to?: Target; instead?: boolean }
interface Speaking { speaker: Speaker; links: Links; meeting: PersonMeeting; near?: ReturnType<NonNullable<MyIdDeps['near']>> }

const closing = () => new WorkforceError('unavailable', 'Autark is closing.');
const newer = () => new WorkforceError('conflict', 'A newer version of Autark wrote the list of your devices. Update Autark on this PC.');

export class MyIdService {
  /** What the person said here lately; an agent takes digits and a number from nowhere else. */
  readonly said: Said;
  readonly #deps: MyIdDeps;
  readonly #notes: Notes;
  readonly #joining: Joining;
  readonly #handOver: HandOver;
  readonly #holder: Holder;
  readonly #departure: Departure;
  #speaking: Speaking | undefined;
  /** Holds the lock for this device's own request while it is in no My ID that it can speak for. */
  #joiner: Speaker | undefined;
  #joins: Joins | undefined;
  /** Who typed digits here last. */
  #types: Press | undefined;
  /** Counts connect, again and cancel: what still waits for its turn is overtaken by the next of them. */
  #asked = 0;
  #sealed: 'sealed' | 'copied' | undefined;
  #sealedAt = 0;
  #busy = false;
  /** How often in a row this process could not speak. */
  #held = 0;
  /** speak() has answered once since the start (view.ts `opened`). */
  #opened = false;
  #timer: ReturnType<MyIdDeps['timers']['set']> | undefined;
  /** One change of who speaks at a time: a press waits for the start before it. */
  #turn: Promise<unknown> = Promise.resolve();
  #stopped = false;

  constructor(deps: MyIdDeps) {
    this.#deps = deps;
    this.said = new Said(deps.clock);
    this.#notes = new Notes(deps.store.notes, healing(deps, () => this.#speaking, () => this.#noted()));
    this.#departure = new Departure(deps, this.#notes, () => this.#quiet());
    this.#handOver = new HandOver(deps.store.notes + '.wanted', deps.clock, deps.timers);
    this.#holder = new Holder(deps.store, this.#notes, this.#handOver);
    this.#joining = new Joining(deps, this.#notes, {
      speaker: (resumes) => this.#forJoining(resumes),
      leave: () => this.#next(async () => { if (this.#look().is === 'in' && !this.#joiner?.silent) await this.#leave(this.#joins?.press.agent); }),
      came: () => {
        const speaker = this.#speaking?.speaker ?? this.#joiner!;
        this.#joiner = undefined;
        this.#quiet({ keep: true });
        this.#speak(speaker);
      },
      idle: () => {
        if (!this.#joiner) return;
        this.#holder.release(this.#joiner);
        this.#joiner = undefined;
        const look = this.#look();
        // A look at the old key that came due meanwhile found the lock in use and set no next one.
        if (!look.joining?.by && (look.is === 'in' || this.#departure.pending(look))) void this.start();
      },
      signed: (entry) => { if (this.#types) this.#notes.signed(entry, this.#types.agent); },
      listChanged: () => this.#listChanged(),
    });
  }

  /** In the background after the start: nothing on the screen waits for it. */
  start(): Promise<void> { return this.#next(() => this.#begin()).catch(() => this.#later(BUSY_MS)); }

  stop(): void {
    this.#stopped = true;
    this.#asked++;
    if (this.#timer !== undefined) this.#deps.timers.clear(this.#timer);
    this.#joining.run.stop();
    this.#quiet();
    this.#holder.release(this.#joiner);
    this.#joiner = undefined;
  }

  /** The PC woke, its network changed, or the devices of a company did. */
  wake(): void {
    this.#departure.check();
    const now = this.#speaking;
    if (now) { now.meeting.nudge(); now.near?.refresh(); now.links.wake(); this.#joining.wake(); }
    if (!now || this.#look().joining?.by) void this.start();
  }

  /** This device has another name now: its others hear it. */
  renamed(): void { this.#speaking?.links.tell(); }

  /** `window`: the caller is a window of this PC. Only there the two digits are seen. */
  async get({ window = false }: { window?: boolean } = {}): Promise<MyId> {
    const { alone, companies, card } = this.#deps;
    const now = this.#speaking;
    const look = this.#look();
    const { run } = this.#joining;
    const joins = look.joining?.by ? run.state() !== undefined : run.busy; // a request of its own has the lock, or says why it stopped
    if (this.#sealed === 'sealed' && !joins && this.#deps.clock.now() - this.#sealedAt > SEALED_MS) void this.start(); // the menu opened: try again
    const kept = this.#notes.read();
    const number = look.root && kept.number === look.root ? await personNumberOf(await longOf(look.root)) : undefined;
    const elsewhere = this.#busy && !now;
    const view = viewOf({
      look, kept, number, card: card(), companies: companies(), alone: alone(),
      silent: this.#sealed, opened: this.#opened, elsewhere, waits: now ? now.meeting.waits : 'soon', online: (key) => now?.links.online(key) ?? false,
    });
    return { ...view, ...joinViewOf(this.#joining, window, elsewhere, kept, this.#deps.clock.now()) };
  }

  falls(key: string): MyIdFalls[] { return fallsOf(this.#look(), this.#notes.read(), key); }

  /** "Yes, this is my first device", or a new My ID in the place of the present one. */
  first({ instead = false }: { instead?: boolean }, press: Press): Promise<MyId> {
    return this.#next(async () => {
      onlyAPress(press);
      const { is, me } = this.#look();
      if (is === 'newer') throw newer();
      if (!instead && this.#sealed === 'sealed' && is !== 'none') throw new WorkforceError('unavailable', 'The key of this device can\'t be opened right now. Try again in a minute.');
      if (!instead && is === 'in') throw new WorkforceError('conflict', 'This device already has a My ID.');
      if (this.#joining.run.bound) throw new WorkforceError('conflict', 'This device is joining a My ID right now.');
      this.#joining.run.cancel();
      if (is === 'in' && this.#speaking) await this.#leave(press.agent);
      this.#quiet();
      const speaker = await this.#holder.take({ anew: true, wait: press.agent !== undefined });
      try {
        if (is === 'lost' || is === 'damaged') speaker.startOver();
        // This window had no lines. If the key opens now, leave with it before beginning anew.
        const now = this.#look();
        if (now.is === 'in') {
          if (!instead || me !== now.me) throw new WorkforceError('conflict', 'This device already has a My ID.');
          if (!speaker.silent) this.#notes.signed(entryId(speaker.leave()), press.agent);
        }
        await speaker.begin();
      } catch (error) { this.#holder.release(speaker); throw error; }
      this.#speak(speaker);
      return this.get();
    });
  }

  remove({ key, asked, mine }: { key: string; asked: readonly string[]; mine: readonly string[] }, press: Press): Promise<{ ok: true } | { no: 'changed' | 'full' }> {
    return this.#next(async () => {
      onlyAPress(press);
      if (!this.#speaking) this.#speak(await this.#holder.take({ wait: press.agent !== undefined }));
      const { speaker, links, meeting } = this.#speaking!;
      const entry = speaker.remove(key, { asked, mine });
      // 'full': one more would finish the My ID, and a finished list goes to nobody: the others would go on trusting the removed one.
      if (entry === 'changed' || entry === 'full') return { no: entry };
      if (entry === 'nothing') throw new WorkforceError('not_found', 'This device is not in your list any more.');
      this.#notes.signed(entryId(entry), press.agent);
      links.tell();
      meeting.refresh(); // still whom it was: those that are out have to hear it
      this.#deps.changed();
      return { ok: true };
    });
  }

  // ---------------------------------------------------------------- joining

  /** This device asks to join the My ID typed or scanned. It comes back at once; the digits and the rest show in `get`. */
  async join(to: Target, { instead = false }: { instead?: boolean }, press: Press): Promise<void> {
    onlyAPress(press);
    const mine = ++this.#asked;
    await this.#next(async () => {
      if (mine !== this.#asked) return;
      if (this.#look().is === 'newer') throw newer();
      const joins = { press, to, instead };
      const no = await this.#stays(joins);
      if (mine !== this.#asked) return;
      if (no) throw no;
      this.#joins = joins;
      await this.#joining.run.start(to);
    });
  }

  async #stays({ to, instead }: Joins): Promise<WorkforceError | undefined> {
    const { is, root } = this.#look();
    return is === 'in' && !this.#sealed && to ? staysIn(root, to, instead) : undefined;
  }

  /** "New numbers", or once more for a list that never came. */
  async joinAgain(press: Press): Promise<void> {
    onlyAPress(press);
    const mine = ++this.#asked;
    await this.#next(async () => {
      if (mine !== this.#asked) return;
      this.#joins = { ...this.#joins, press };
      const { joining } = this.#look();
      if (joining?.by) await this.#joining.run.resume(joining); else await this.#joining.run.again();
    });
  }

  /** With a wait named, take back just that entry. Otherwise end this device's own request, even before its turn. */
  joinCancel(press: Press, waiting?: string): void {
    onlyAPress(press);
    if (waiting !== undefined) return this.#joining.cancelEntry(waiting);
    this.#asked++; this.#joining.run.cancel();
  }

  /** Two digits a new device shows, 0-9 (the field turns other scripts' digits into these). */
  async enter(digits: string, press: Press, group = this.#joining.entry?.group): Promise<Entered> {
    if (press.agent !== undefined) throw new WorkforceError('forbidden', 'An agent enters only what the person said to it.');
    await this.#toEnter(digits, press);
    if (group !== this.#joining.entry?.group) return { no: 'none' };
    this.#types = press;
    return this.#joining.enter(digits);
  }
  /** The same by an agent of this device, with the line in which the person said them to it. */
  async agentEnters(digits: string, line: SaidLine, press: Press): Promise<AgentEntered> {
    const group = this.#joining.entry?.group;
    await this.#toEnter(digits, press);
    if (group !== this.#joining.entry?.group) return { no: 'none' };
    this.#types = press;
    return this.#joining.agentEnters(digits, line);
  }

  /** An agent's entry was wrong: the next digits count only when the person types them here. */
  get onlyTyped(): boolean { return this.#joining.onlyTyped; }

  async #toEnter(digits: string, press: Press): Promise<void> {
    onlyAPress(press);
    if (!/^[0-9]{2}$/.test(digits)) throw new WorkforceError('bad_request', 'Type the two digits.');
    await this.#next(async () => { if (!this.#speaking) this.#speak(await this.#holder.take({ wait: press.agent !== undefined })); });
  }

  async decline(press: Press): Promise<void> { onlyAPress(press); await this.#joining.decline(); }

  /** A new value for the QR code each time; undefined: this window does not speak, or there is no number yet. */
  openCode(): ScanCode | undefined { return this.#joining.number ? this.#joining.code() : undefined; }
  codeClosed(): void { this.#joining.codeClosed(); }

  async #forJoining(waits = false): Promise<Speaker> {
    if (this.#stopped) throw closing();
    if (this.#speaking) return this.#speaking.speaker;
    if (this.#joiner) return this.#joiner;
    const speaker = await this.#holder.take({ anew: true, waits, wait: this.#joins?.press.agent !== undefined });
    let is: Look['is'];
    try {
      if (this.#stopped || (!waits && !this.#joining.run.busy)) throw closing();
      ({ is } = this.#look());
      if (is === 'lost' || is === 'damaged') speaker.startOver();
    } catch (error) { this.#holder.release(speaker); throw error; }
    if (is !== 'in' || speaker.silent) return this.#join(speaker, is);
    // Another process held the lock at the start, or its key opens again: it speaks for the My ID it is in, and leaves that one like any other.
    this.#speak(speaker);
    const no = waits ? undefined : await this.#stays(this.#joins!);
    if (no) throw no;
    return speaker;
  }

  /** It holds the lock and has no lines. A silent key goes on saying why until a new one takes its place. */
  #join(speaker: Speaker, is: Look['is']): Speaker {
    this.#busy = false;
    this.#opened = true;
    this.#sealed = is === 'in' ? speaker.silent : undefined;
    return this.#joiner = speaker;
  }

  #listChanged(): void {
    const now = this.#speaking;
    if (!now) return;
    if (!this.#gone()) {
      now.links.tell();
      now.meeting.refresh();
      now.links.wake();
      this.#joining.listed();
    }
    this.#deps.changed();
  }

  // ---------------------------------------------------------------- who speaks

  #next<T>(work: () => Promise<T>): Promise<T> {
    const run = this.#turn.then(() => { if (this.#stopped) throw closing(); return work(); });
    this.#turn = run.catch(() => undefined);
    return run;
  }

  #look(): Look { return this.#deps.store.look(); }

  /** What this device is decides whether it speaks at all; only a device that is alone begins without a press. */
  async #begin(): Promise<void> {
    const look = this.#look();
    const { is, joining } = look;
    const joins = joining?.by !== undefined; // its word went out, and no list came
    if (this.#speaking || this.#joiner) { if (joins) await this.#joining.run.resume(joining); return; }
    const leaving = this.#departure.pending(look);
    if (is !== 'in' && !joins && !(is === 'none' && this.#deps.alone()) && !leaving) return;
    if (leaving === 'unread' && !joins) { this.#later(BUSY_MS); return; }
    // A silent key in a list stays silent. Once the word of a new one is out, that one is waited for, and the old one is not in its way.
    const speaker = await this.#holder.speak({ anew: joins, waits: joins });
    if (this.#stopped) { if (typeof speaker !== 'string') this.#holder.release(speaker); return; }
    if (typeof speaker === 'string') {
      const before = `${this.#busy} ${this.#sealed} ${this.#opened}`;
      this.#opened = true;
      this.#busy = speaker === 'busy';
      if (speaker !== 'busy') { this.#sealed = speaker; this.#sealedAt = this.#deps.clock.now(); }
      if (`${this.#busy} ${this.#sealed} ${this.#opened}` !== before) this.#deps.changed();
      if (speaker !== 'copied') this.#later(this.#held++ ? BUSY_MS : SEALED_MS); // the other process may only be looking at the key itself
      return;
    }
    this.#sealed = undefined;
    let now: Look;
    // The lock is held only now: another process may have begun in the meantime, and two numbers would be two people.
    try {
      if (!joins && is === 'none' && this.#look().is === 'none') await speaker.begin();
      now = this.#look();
      if (now.is === 'in' || now.is === 'left') this.#notes.mend(signedBy(now.me, now.list)); // Autark can end between an entry and its note
    } catch (error) { this.#holder.release(speaker); throw error; }
    if (this.#stopped) { this.#holder.release(speaker); return; }
    if (!speaker.silent && (now.is === 'in' || this.#departure.start(now))) this.#speak(speaker);
    else if (!joins) { this.#holder.release(speaker); return; }
    else this.#join(speaker, now.is);
    if (joins && !this.#stopped) await this.#joining.run.resume(joining);
  }

  #speak(speaker: Speaker): void {
    if (this.#stopped) { this.#holder.release(speaker); throw closing(); } // opening the key takes seconds
    const { store, clock, timers, log, card, relay = {}, near } = this.#deps;
    const notes = this.#notes;
    this.#busy = false;
    this.#sealed = undefined;
    this.#opened = true;
    this.#held = 0;
    if (this.#timer !== undefined) timers.clear(this.#timer);
    this.#timer = undefined;
    notes.change((kept) => { kept.company = this.#deps.company; delete kept.asking; }, 'company'); // left by a window that broke off
    const noted = () => this.#noted();
    const ways: Way[] = [];
    const links = new Links({
      store, speaker, notes, clock, timers, card, ways, noted, sign: (data) => fromB64url(speaker.sign(data)),
      changed: () => {
        if (!this.#gone()) { links.tell(); meeting.refresh(); this.#joining.listed(); }
        noted();
      },
      others: () => meeting.refresh(),
    });
    const meeting = new PersonMeeting({
      store, speaker, notes, clock, timers, log, ...relay, incoming: (wire) => { void links.answer(wire, 'meeting'); }, changed: noted,
      ask: (knock) => { this.#joining.hear(knock); }, full: this.#joining.full, reached: this.#joining.reached,
      pins: () => links.pins(), presence: () => links.wake(),
      other: () => { this.#quiet({ keep: true }); this.#speak(speaker); },
    });
    const { me, root, is } = this.#look();
    if (me && root && is === 'in') this.#joining.open({ speaker, meeting, root, me });
    const own = me && root ? near?.({
      asks: { ...this.#joining.asks, take: links.takeAsk }, long: longOf(root), self: fingerprintOf(fromB64url(me)), known: () => links.known(),
      incoming: (wire, address) => links.answer(wire, 'near', address), found: (fp) => links.found(fp),
    }) : undefined;
    this.#joining.near(own);
    if (own) ways.push(own.way);
    ways.push(meeting.way);
    this.#speaking = { speaker, links, meeting, ...(own ? { near: own } : {}) };
    meeting.start();
    links.reach();
    this.#watchFor();
    noted();
  }

  /** Only names, times or who has heard what: the screen may ask again. */
  #noted(): void { this.#departure.check(); this.#deps.changed(); }

  /** Another device removed this one: it has nothing left to tell and lets nobody in. True: so it is. The lock and the connection go
   *  as soon as its last word is with the other side (links.ts, `end`); whatever the person does here meanwhile ends that at once. */
  #gone(): boolean {
    const { is } = this.#look();
    if (is !== 'out' && is !== 'finished') return false;
    const now = this.#speaking;
    const soon = (work: () => void) => { this.#deps.timers.set(() => { if (this.#speaking === now) work(); }, 0); }; // whoever calls this goes on first
    soon(() => this.#joining.close());
    now?.links.end(() => soon(() => this.#quiet()));
    return true;
  }

  /** Another process of this PC wants the lock for a press of its own. */
  #watchFor(): void {
    const free = () => { // not while digits stand on this window, or typed ones wait or are tried here: the other process knows of neither
      const { run, entry } = this.#joining;
      return !run.busy && !entry?.waiting && !entry?.checking;
    };
    this.#handOver.watch(free, () => {
      this.#quiet();
      this.#busy = true;
      this.#later(BUSY_MS);
      this.#deps.changed();
    });
  }

  #quiet({ keep = false } = {}): void {
    const now = this.#speaking;
    this.#speaking = undefined;
    this.#departure.stop();
    this.#handOver.stop();
    if (now) this.#joining.close();
    now?.near?.stop();
    now?.links.stop();
    now?.meeting.stop();
    if (keep || !now) return;
    if (this.#joining.run.busy) this.#joiner = now.speaker; else this.#holder.release(now.speaker);
  }

  #later(ms: number): void {
    if (this.#stopped) return;
    if (this.#timer !== undefined) this.#deps.timers.clear(this.#timer);
    this.#timer = this.#deps.timers.set(() => { this.#timer = undefined; void this.start(); }, ms);
  }

  /** It says so to every device it reaches within a few seconds, because the old key is gone after the new beginning. */
  async #leave(agent: string | undefined): Promise<void> {
    if (!this.#speaking) this.#speak(await this.#holder.take({ wait: agent !== undefined }));
    const { speaker, links } = this.#speaking!;
    this.#notes.signed(entryId(speaker.leave()), agent);
    this.#joining.close();
    if (this.#departure.start(this.#look())) await this.#departure.tell(links);
    else this.#quiet();
  }
}
