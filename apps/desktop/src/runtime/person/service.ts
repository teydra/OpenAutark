// My ID while Autark runs (23.12.2026): takes the lock when this device has a key, keeps the connection and the lines to the
// person's other devices, and does what the person presses. One process per PC speaks; the others only look, and say whose
// window it is. `hand over`: an agent of another company may act too, and its own process signs that itself, so it asks for
// the lock with a file beside it. The holder lets go of the lock; it never signs because another process says that somebody
// pressed something.
// - No key: no lock, no connection. A device that is alone in every company begins by itself (alone.ts); others are asked.
// - `sealed`: tried again when the menu opens or the PC wakes. A new key instead of a silent one is only the person's press.
// Owns: when this device speaks, and the order of leaving and beginning. Never: who may press (own-screen.ts), the words of
// the menu (view.ts), how joining goes (joining.ts, join/*).

import fs from 'node:fs';
import { WorkforceError } from '../../shared/errors.ts';
import type { MyId, MyIdFalls } from '../../shared/model/my-id.ts';
import { longOf, personNumberOf, type ScanCode } from '../../shared/person/index.ts';
import type { Clock, Logger } from '../contracts.ts';
import type { Host } from '../host.ts';
import type { SocketLike } from '../devices/channel.ts';
import { fingerprintOf, fromB64url } from '../devices/keys.ts';
import type { Timers } from '../devices/mesh.ts';
import type { RelayClientDeps } from '../devices/rendezvous/relay-shapes.ts';
import { entryId } from './line.ts';
import type { DeskState, Entered } from './join/desk.ts';
import type { Target } from './join/run.ts';
import { Joining, type NearFind } from './joining.ts';
import { Links, type Way } from './links.ts';
import type { Look } from './look.ts';
import { PersonMeeting } from './meeting.ts';
import type { Near, NearHear } from './near.ts';
import { Notes, type Card } from './notes.ts';
import { isPress, type Press } from './own-screen.ts';
import { Said } from './said.ts';
import type { PersonStore } from './store.ts';
import type { Speaker } from './speaker.ts';
import { fallsOf, viewOf } from './view.ts';

const BUSY_MS = 30_000;
const SEALED_MS = 5_000;
/** How often the holder looks whether another process of this PC wants the lock, and how long that one waits for it. */
const WANTED_MS = 1_000;
const HAND_OVER_MS = 8_000;
/** How long a device that begins anew waits for the others to hear that it left. */
const LEAVE_MS = 5_000;

export interface MyIdDeps {
  store: PersonStore;
  clock: Clock;
  timers: Timers;
  log: Logger;
  /** This company's id, for the other windows; null: the first one of this PC. */
  company: string | null;
  card(): Card;
  /** This device has no other own device beside it in any company (alone.ts). */
  alone(): boolean;
  /** Companies of this person on this device. */
  companies(): number;
  changed(): void;
  /** The own network, when this PC may listen there without a question (near.ts). */
  near?: (hear: NearHear) => Pick<Near, 'way' | 'refresh' | 'stop' | 'places'>;
  /** Who has a number on the own network (join/near-ask.ts). */
  nearFind?: NearFind;
  /** Tells the person that a new device asks while no menu is open (notice.ts). */
  host?: Pick<Host, 'notify' | 'unnotify'>;
  relay?: { url?: string; socket?: RelayClientDeps['socket']; random?: () => number };
}

interface Speaking { speaker: Speaker; links: Links; meeting: PersonMeeting; near?: ReturnType<NonNullable<MyIdDeps['near']>> }

/** Nothing here is signed for a caller that did not go through own-screen.ts. */
function onlyAPress(press: Press): void {
  if (!isPress(press)) throw new WorkforceError('forbidden', 'Only you can do this, in Autark on this PC.');
}

const newer = () => new WorkforceError('conflict', 'A newer version of Autark wrote the list of your devices. Update Autark on this PC.');

export class MyIdService {
  /** What the person said here lately; an agent takes digits and a number from nowhere else. */
  readonly said: Said;
  readonly #deps: MyIdDeps;
  readonly #notes: Notes;
  readonly #joining: Joining;
  #speaking: Speaking | undefined;
  /** Holds the lock for this device's own request while it is in no My ID. */
  #joiner: Speaker | undefined;
  /** Who began that request, and who typed digits here last. */
  #joins: Press | undefined;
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
  #timer: ReturnType<Timers['set']> | undefined;
  #watch: ReturnType<Timers['set']> | undefined;
  /** One change of who speaks at a time: a press waits for the start before it. */
  #turn: Promise<unknown> = Promise.resolve();
  #stopped = false;

  constructor(deps: MyIdDeps) {
    this.#deps = deps;
    this.said = new Said(deps.clock);
    this.#notes = new Notes(deps.store.notes);
    this.#joining = new Joining(deps, this.#notes, {
      speaker: (resumes) => this.#forJoining(resumes),
      leave: () => this.#next(async () => { if (this.#look().is === 'in') await this.#leave(this.#joins!); }),
      came: () => {
        const speaker = this.#speaking?.speaker ?? this.#joiner!;
        this.#joiner = undefined;
        this.#quiet({ keep: true });
        this.#speak(speaker);
      },
      idle: () => { this.#joiner?.release(); this.#joiner = undefined; },
      signed: (entry) => { if (this.#types) this.#signed(entry, this.#types); },
      listChanged: () => this.#listChanged(),
    });
  }

  /** In the background after the start: nothing on the screen waits for it. */
  start(): Promise<void> { return this.#next(() => this.#begin()).catch(() => this.#later(BUSY_MS)); }

  stop(): void {
    this.#stopped = true;
    if (this.#timer !== undefined) this.#deps.timers.clear(this.#timer);
    this.#joining.run.stop();
    this.#quiet();
    this.#joiner?.release();
    this.#joiner = undefined;
  }

  /** The PC woke, its network changed, or the devices of a company did. */
  wake(): void {
    const now = this.#speaking;
    if (now) { now.meeting.nudge(); now.near?.refresh(); now.links.wake(); this.#joining.wake(); }
    if (!now || this.#look().joining?.by) void this.start();
  }

  /** This device has another name now: its others hear it. */
  renamed(): void { this.#speaking?.links.tell(); }

  /** `window`: the caller is a window of this PC. Only there the two digits may be seen: whoever reads them types them. */
  async get({ window = false }: { window?: boolean } = {}): Promise<MyId> {
    if (this.#sealed === 'sealed' && this.#deps.clock.now() - this.#sealedAt > SEALED_MS) void this.start(); // the menu opened: try again
    const { alone, companies, card } = this.#deps;
    const now = this.#speaking;
    const look = this.#look();
    const kept = this.#notes.read();
    const number = look.root && kept.number === look.root ? await personNumberOf(await longOf(look.root)) : undefined;
    const elsewhere = this.#busy && !now;
    const { quiet, run } = this.#joining;
    // The other window's word that somebody asks there; past its time that window may be gone.
    const there = kept.asking && kept.asking.until > this.#deps.clock.now() ? kept.asking : undefined;
    const asking: DeskState | undefined = elsewhere ? there : this.#joining.asking;
    const { digits, ...joining } = run.state() ?? {};
    const view = viewOf({
      look, kept, number, card: card(), companies: companies(), alone: alone(),
      silent: this.#sealed, opened: this.#opened, elsewhere, waits: now ? now.meeting.waits : 'soon', online: (key) => now?.links.online(key) ?? false,
    });
    return {
      ...view, ...(asking ? { asking: { count: asking.count, kind: asking.kind, until: asking.until, ...(asking.scanned ? { scanned: true } : {}), ...(asking.full ? { full: true } : {}) } } : {}),
      ...(quiet ? { quiet } : {}), ...(run.state() ? { joining: { ...joining, ...(digits && window ? { digits } : {}) } } : {}),
    };
  }

  falls(key: string): MyIdFalls[] { return fallsOf(this.#look(), this.#notes.read(), key); }

  /** "Yes, this is my first device", or a new My ID in the place of the present one. */
  first({ instead = false }: { instead?: boolean }, press: Press): Promise<MyId> {
    return this.#next(async () => {
      onlyAPress(press);
      const { is } = this.#look();
      if (is === 'newer') throw newer();
      if (this.#joining.run.bound) throw new WorkforceError('conflict', 'This device is joining a My ID right now.');
      this.#joining.run.cancel();
      if (is === 'in' && !this.#sealed) {
        if (!instead) throw new WorkforceError('conflict', 'This device already has a My ID.');
        await this.#leave(press);
      }
      this.#quiet();
      const speaker = await this.#lock({ anew: true, wait: press.agent !== undefined });
      try {
        if (is === 'lost' || is === 'damaged') speaker.startOver();
        await speaker.begin();
      } catch (error) { speaker.release(); throw error; }
      this.#sealed = undefined;
      this.#speak(speaker);
      return this.get();
    });
  }

  remove({ key, asked, mine }: { key: string; asked: readonly string[]; mine: readonly string[] }, press: Press): Promise<{ ok: true } | { no: 'changed' | 'full' }> {
    return this.#next(async () => {
      onlyAPress(press);
      if (!this.#speaking) this.#speak(await this.#lock({ wait: press.agent !== undefined }));
      const { speaker, links, meeting } = this.#speaking!;
      const entry = speaker.remove(key, { asked, mine });
      // 'full': one more would finish the My ID, and a finished list goes to nobody: the others would go on trusting the removed one.
      if (entry === 'changed' || entry === 'full') return { no: entry };
      if (entry === 'nothing') throw new WorkforceError('not_found', 'This device is not in your list any more.');
      this.#signed(entryId(entry), press);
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
      const { is, root } = this.#look();
      if (is === 'newer') throw newer();
      if (is === 'in' && !this.#sealed) {
        const own = root && await personNumberOf(await longOf(root));
        if (mine !== this.#asked) return;
        if (own === ('number' in to ? to.number : to.code.number)) throw new WorkforceError('conflict', 'This device is in this My ID already.');
        if (!instead) throw new WorkforceError('conflict', 'This device already has a My ID.');
      }
      this.#joins = press;
      await this.#joining.run.start(to);
    });
  }

  /** "New numbers", or once more for a list that never came. */
  async joinAgain(press: Press): Promise<void> {
    onlyAPress(press);
    const mine = ++this.#asked;
    await this.#next(async () => {
      if (mine !== this.#asked) return;
      this.#joins = press;
      const { joining } = this.#look();
      if (joining?.by) await this.#joining.run.resume(joining); else await this.#joining.run.again();
    });
  }

  /** Also what has not begun yet, because it waits for its turn or for the key. */
  joinCancel(press: Press): void { onlyAPress(press); this.#asked++; this.#joining.run.cancel(); }

  /** Two digits a new device shows, 0-9 (the field turns other scripts' digits into these). */
  async enter(digits: string, press: Press): Promise<Entered> {
    onlyAPress(press);
    if (!/^[0-9]{2}$/.test(digits)) throw new WorkforceError('bad_request', 'Type the two digits.');
    await this.#next(async () => { if (!this.#speaking) this.#speak(await this.#lock({ wait: press.agent !== undefined })); });
    this.#types = press;
    return this.#joining.enter(digits);
  }

  async decline(press: Press): Promise<void> { onlyAPress(press); await this.#joining.decline(); }

  /** A new value for the QR code each time; undefined: this window does not speak, or there is no number yet. */
  openCode(): ScanCode | undefined { return this.#joining.number ? this.#joining.code() : undefined; }
  codeClosed(): void { this.#joining.codeClosed(); }

  async #forJoining(waits = false): Promise<Speaker> {
    if (this.#speaking) return this.#speaking.speaker;
    if (this.#joiner) return this.#joiner;
    const { is } = this.#look();
    const speaker = await this.#lock({ anew: true, waits, wait: this.#joins?.agent !== undefined });
    try { if (is === 'lost' || is === 'damaged') speaker.startOver(); } catch (error) { speaker.release(); throw error; }
    this.#sealed = undefined;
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
    const run = this.#turn.then(() => { if (this.#stopped) throw new WorkforceError('unavailable', 'Autark is closing.'); return work(); });
    this.#turn = run.catch(() => undefined);
    return run;
  }

  #look(): Look { return this.#deps.store.look(); }

  /** What this device is decides whether it speaks at all; only a device that is alone begins without a press. */
  async #begin(): Promise<void> {
    const { is, list, me, joining } = this.#look();
    const joins = joining?.by !== undefined; // its word went out, and no list came
    if (this.#speaking || this.#joiner) { if (joins) await this.#joining.run.resume(joining); return; }
    const kept = this.#notes.read();
    const leaving = is === 'left' && list?.find((entry) => entry.t === 'leave' && entry.by === me);
    const untold = leaving && Object.hasOwn(kept.knows, entryId(leaving));
    if (is !== 'in' && !untold && !joins && !(is === 'none' && this.#deps.alone())) return;
    const goesOn = joins && is !== 'in'; // a silent key in a list stays silent, and one whose word went out is waited for
    const speaker = await this.#deps.store.speak({ anew: goesOn, waits: goesOn });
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
    // The lock is held only now: another process may have begun in the meantime, and two numbers would be two people.
    try { if (!this.#stopped && !joins && is === 'none' && this.#look().is === 'none') await speaker.begin(); } catch (error) { speaker.release(); throw error; }
    if (!joins || is === 'in' || untold) this.#speak(speaker);
    else if (this.#stopped) speaker.release();
    else { this.#opened = true; this.#joiner = speaker; }
    if (joins && !this.#stopped) await this.#joining.run.resume(joining);
  }

  async #lock({ anew = false, waits = false, wait = false }): Promise<Speaker> {
    const { store, clock } = this.#deps;
    const until = clock.now() + HAND_OVER_MS;
    let speaker = await store.speak({ anew, waits });
    for (; speaker === 'busy' && wait && clock.now() < until; speaker = await store.speak({ anew, waits })) {
      try { fs.writeFileSync(this.#wanted, ''); } catch { /* the next round */ }
      await new Promise<void>((resolve) => { this.#deps.timers.set(resolve, WANTED_MS / 4); });
    }
    if (typeof speaker !== 'string') return speaker;
    if (speaker === 'busy') throw new WorkforceError('conflict', 'Another window of Autark on this PC holds your My ID. Open it there.');
    throw new WorkforceError('unavailable', 'The key of this device cannot be opened right now.');
  }

  get #wanted(): string { return this.#deps.store.notes + '.wanted'; }

  #speak(speaker: Speaker): void {
    if (this.#stopped) { speaker.release(); throw new WorkforceError('unavailable', 'Autark is closing.'); } // opening the key takes seconds
    const { store, clock, timers, log, card, relay = {}, near } = this.#deps;
    const notes = this.#notes;
    this.#busy = false;
    this.#opened = true;
    this.#held = 0;
    notes.change((kept) => { kept.company = this.#deps.company; delete kept.asking; }); // left by a window that broke off
    const noted = () => this.#deps.changed();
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
      ask: (knock) => { this.#joining.hear(knock); }, full: this.#joining.full,
      pins: () => links.pins(), presence: () => links.wake(),
      other: () => { this.#quiet({ keep: true }); this.#speak(speaker); },
    });
    const { me, root } = this.#look();
    if (me && root) this.#joining.open({ speaker, meeting, root, me });
    const own = me && root ? near?.({
      asks: this.#joining.asks, long: longOf(root), self: fingerprintOf(fromB64url(me)), known: () => links.known(),
      incoming: (wire) => links.answer(wire, 'near'), found: () => links.wake(),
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
    this.#watch = this.#deps.timers.set(() => {
      this.#watch = undefined;
      if (!this.#speaking) return;
      if (fs.existsSync(this.#wanted) && !this.#joining.run.busy) { // the digits stand on the screen of this window
        try { fs.rmSync(this.#wanted, { force: true }); } catch { /* next time */ }
        this.#quiet();
        this.#busy = true;
        this.#later(BUSY_MS);
        this.#deps.changed();
      } else this.#watchFor();
    }, WANTED_MS);
  }

  #quiet({ keep = false } = {}): void {
    const now = this.#speaking;
    this.#speaking = undefined;
    if (this.#watch !== undefined) this.#deps.timers.clear(this.#watch);
    this.#watch = undefined;
    if (now) this.#joining.close();
    now?.near?.stop();
    now?.links.stop();
    now?.meeting.stop();
    if (keep || !now) return;
    if (this.#joining.run.busy) this.#joiner = now.speaker; else now.speaker.release();
  }

  #later(ms: number): void {
    if (this.#stopped) return;
    if (this.#timer !== undefined) this.#deps.timers.clear(this.#timer);
    this.#timer = this.#deps.timers.set(() => { this.#timer = undefined; void this.start(); }, ms);
  }

  /** What stands beside an entry signed here: who has heard it, and the agent that did it. */
  #signed(id: string, { agent }: Press): void {
    this.#notes.change((kept) => { kept.knows[id] = []; if (agent) kept.agents[id] = agent; });
  }

  /** It says so to every device it reaches within a few seconds, because the old key is gone after the new beginning. */
  async #leave(press: Press): Promise<void> {
    if (!this.#speaking) this.#speak(await this.#lock({ wait: press.agent !== undefined }));
    const { speaker, links } = this.#speaking!;
    const id = entryId(speaker.leave());
    this.#signed(id, press);
    const there = links.pins().filter(({ pub }) => links.online(pub)).map(({ pub }) => pub);
    links.tell();
    const { clock, timers } = this.#deps;
    for (const until = clock.now() + LEAVE_MS; clock.now() < until;) {
      const knows = this.#notes.read().knows[id] ?? [];
      if (there.every((key) => knows.includes(key) || !links.online(key))) return; // whoever hears that this device left ends its line
      await new Promise<void>((resolve) => { timers.set(resolve, 100); });
    }
  }
}
