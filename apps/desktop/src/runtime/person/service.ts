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
import { beginAlone, beginOnPress, newer, unreadable } from './beginning.ts';
import { Departure } from './departure.ts';
import type { MyIdDeps } from './deps.ts';
import { HandOver } from './hand-over.ts';
import { healing } from './healing.ts';
import { Holder } from './holder.ts';
import { entryId, signedBy } from './line.ts';
import type { AgentEntered, Entered } from './join/desk.ts';
import type { Target } from './join/run.ts';
import { Joining, staysIn } from './joining.ts';
import type { Links } from './links.ts';
import type { Look } from './look.ts';
import { Notes, type Kept } from './notes.ts';
import { onlyAPress, type Press } from './own-screen.ts';
import { Said, type SaidLine } from './said.ts';
import type { Speaker } from './speaker.ts';
import { speakingOf, type Speaking } from './speaking.ts';
import { fallsOf, joinViewOf, viewOf } from './view.ts';

const BUSY_MS = 30_000;
const SEALED_MS = 5_000;

export type { MyIdDeps };

/** Who began this device's own request, for whom, and whether the person gives up the My ID it is in for that. */
interface Joins { press: Press; to?: Target; instead?: boolean }

const closing = () => new WorkforceError('unavailable', 'Autark is closing.');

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
  readonly #loads = new Set<symbol>();

  /** The window that was pressed needs the lines before it can ask. */
  async forLoad(press: Press): Promise<void> {
    onlyAPress(press);
    await this.#next(async () => { if (!this.#speaking) this.#speak(await this.#holder.take({ wait: true })); });
  }
  /** Give a tap a short head start over a voluntary change of speaker. Never delay a removal. */
  holdLoad(): () => void {
    const id = Symbol();
    this.#loads.add(id);
    const timer = this.#deps.timers.set(() => { this.#loads.delete(id); }, 5_000);
    return () => { this.#loads.delete(id); this.#deps.timers.clear(timer); };
  }
  /** Who typed digits here last. */
  #types: Press | undefined;
  /** Counts connect, again and cancel: what still waits for its turn is overtaken by the next of them. */
  #asked = 0;
  #sealed: 'sealed' | 'copied' | undefined;
  #sealedAt = 0;
  #busy = false;
  #replacing = false;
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
  start(): Promise<void> { return this.#next(() => this.#begin()).catch((error: unknown) => this.#later(error instanceof WorkforceError && error.code === 'conflict' ? SEALED_MS : BUSY_MS)); }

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

  /** The lines to its others; undefined while another process holds them, or none does (own-devices.ts). */
  get links(): Links | undefined { return this.#speaking?.links; }

  /** For the two halves of a company tie and for the ask to load a company, only here while this process speaks. */
  sign(data: Uint8Array): string {
    if (!this.#speaking) throw new Error('This window does not hold My ID.');
    return this.#speaking.speaker.sign(data);
  }
  /** Names, and which company of this PC speaks. */
  kept(): Kept { return this.#notes.read(); }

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
    const byItself = alone();
    // A company we couldn't read at startup may be back when the person tries again.
    if (window && byItself && look.is === 'none' && !joins && !look.joining?.by && this.#timer === undefined) void this.start();
    const view = viewOf({
      look, kept, number, card: card(), companies: companies(), alone: byItself,
      silent: this.#sealed, opened: this.#opened, elsewhere, waits: now ? now.meeting.waits : 'soon', online: (key) => now?.links.online(key) ?? false,
    });
    const profiles = window ? this.#profiles() : {};
    return { ...view, ...(view.is !== 'in' || profiles.incomplete ? profiles : {}), ...this.#deps.home?.(), ...joinViewOf(this.#joining, window, elsewhere, kept, this.#deps.clock.now()) };
  }

  falls(key: string): MyIdFalls[] { return fallsOf(this.#look(), this.#notes.read(), key); }

  /** "Yes, this is my first device", or a new My ID in the place of the present one. `apart`: the profiles on this PC whose My ID
   *  the person said is not theirs. One that has a My ID and was not asked about stops it: one person has one. */
  first({ instead = false, apart = [] }: { instead?: boolean; apart?: readonly string[] }, press: Press): Promise<MyId> {
    return this.#next(async () => {
      onlyAPress(press);
      const speaker = await beginOnPress(this.#deps, {
        holder: this.#holder, notes: this.#notes, joining: this.#joining,
        current: () => this.#speaking?.speaker, sealed: () => this.#sealed === 'sealed',
        ensureOpen: () => { if (this.#stopped) throw closing(); },
        leave: async () => {
          this.#replacing = true;
          try { await this.#leave(press.agent); } finally { this.#replacing = false; }
        },
        quiet: () => this.#quiet({ keep: true }),
      }, { instead, apart }, press.agent);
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
      if (this.#profiles().incomplete === 'current') throw unreadable();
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
      if (!joining?.by && this.#profiles().incomplete === 'current') throw unreadable();
      if (joining?.by) await this.#joining.run.resume(joining); else await this.#joining.run.again();
    });
  }

  /** With a wait named, take back just that entry. Otherwise end this device's own request, even before its turn. */
  joinCancel(press: Press, waiting?: string): boolean {
    onlyAPress(press);
    if (waiting !== undefined) { this.#joining.cancelEntry(waiting); return true; }
    // A word already given continues even after restart. Back must not clear its setup intent.
    if (this.#joining.run.bound || this.#look().joining?.by) return false;
    this.#asked++; this.#joining.run.cancel();
    return true;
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
      if (!waits && this.#profiles().incomplete === 'current') throw unreadable();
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
  #profiles(): Pick<MyId, 'others' | 'incomplete'> { return this.#deps.profiles?.() ?? {}; }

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
      if (!joins && is === 'none') await beginAlone(this.#deps, speaker, () => this.#stopped);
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
    const { timers, company } = this.#deps;
    this.#busy = false;
    this.#sealed = undefined;
    this.#opened = true;
    this.#held = 0;
    if (this.#timer !== undefined) timers.clear(this.#timer);
    this.#timer = undefined;
    this.#notes.change((kept) => { kept.company = company; delete kept.asking; }, 'company'); // left by a window that broke off
    const now = this.#speaking = speakingOf(this.#deps, {
      speaker, notes: this.#notes, joining: this.#joining, gone: () => this.#gone(), noted: () => this.#noted(),
      other: () => { this.#quiet({ keep: true }); this.#speak(speaker); },
    });
    now.meeting.start();
    now.links.reach();
    this.#watchFor();
    this.#noted();
  }

  /** Only names, times or who has heard what: the screen may ask again. */
  #noted(): void { this.#departure.check(); this.#deps.changed(); }

  /** Another device removed this one: it has nothing left to tell and lets nobody in. True: so it is. The lock and the connection go
   *  as soon as its last word is with the other side (links.ts, `end`); whatever the person does here meanwhile ends that at once. */
  #gone(): boolean {
    const look = this.#look();
    if (look.is !== 'out' && look.is !== 'finished') return false;
    const now = this.#speaking;
    const soon = (work: () => void) => { this.#deps.timers.set(() => { if (this.#speaking === now) work(); }, 0); }; // whoever calls this goes on first
    soon(() => this.#joining.close());
    now?.links.end(look, () => soon(() => this.#quiet()));
    return true;
  }

  /** Another process of this PC wants the lock for a press of its own. */
  #watchFor(): void {
    // Not while a company is being loaded, or while this device is just changing its My ID.
    this.#handOver.watch(() => !this.#loads.size && !this.#replacing && this.#joining.free, () => {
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
    if (keep || this.#replacing || !now) return;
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
