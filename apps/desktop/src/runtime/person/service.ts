// My ID while Autark runs (23.12.2026): takes the lock when this device has a key, keeps the connection and the lines to the
// person's other devices, and does what the person presses. One process per PC speaks; the others only look, and say whose
// window it is. `hand over`: an agent of another company may act too, and its own process signs that itself, so it asks for
// the lock with a file beside it. The holder lets go of the lock; it never signs because another process says that somebody
// pressed something.
// - No key: no lock, no connection. A device that is alone in every company begins by itself (alone.ts); others are asked.
// - `sealed`: tried again when the menu opens or the PC wakes. A new key instead of a silent one is only the person's press.
// Owns: when this device speaks, and the order of leaving and beginning. Never: who may press (own-screen.ts), the words of
// the menu (view.ts), joining (4b).

import fs from 'node:fs';
import { WorkforceError } from '../../shared/errors.ts';
import type { MyId, MyIdFalls } from '../../shared/model/my-id.ts';
import { longOf, personNumberOf } from '../../shared/person/index.ts';
import type { Clock, Logger } from '../contracts.ts';
import type { SocketLike } from '../devices/channel.ts';
import { fingerprintOf, fromB64url } from '../devices/keys.ts';
import type { Timers } from '../devices/mesh.ts';
import type { RelayClientDeps } from '../devices/rendezvous/relay-shapes.ts';
import { entryId } from './line.ts';
import { Links, type Way } from './links.ts';
import type { Look } from './look.ts';
import { PersonMeeting } from './meeting.ts';
import type { Near, NearHear } from './near.ts';
import { Notes, type Card } from './notes.ts';
import { isPress, type Press } from './own-screen.ts';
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
  near?: (hear: NearHear) => Pick<Near, 'way' | 'refresh' | 'stop'>;
  relay?: { url?: string; socket?: RelayClientDeps['socket']; random?: () => number };
}

interface Speaking { speaker: Speaker; links: Links; meeting: PersonMeeting; near?: ReturnType<NonNullable<MyIdDeps['near']>> }

/** Nothing here is signed for a caller that did not go through own-screen.ts. */
function onlyAPress(press: Press): void {
  if (!isPress(press)) throw new WorkforceError('forbidden', 'Only you can do this, in Autark on this PC.');
}

export class MyIdService {
  readonly #deps: MyIdDeps;
  readonly #notes: Notes;
  #speaking: Speaking | undefined;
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
    this.#notes = new Notes(deps.store.notes);
  }

  /** In the background after the start: nothing on the screen waits for it. */
  start(): Promise<void> { return this.#next(() => this.#begin()).catch(() => this.#later(BUSY_MS)); }

  stop(): void {
    this.#stopped = true;
    if (this.#timer !== undefined) this.#deps.timers.clear(this.#timer);
    this.#quiet();
  }

  /** The PC woke, its network changed, or the devices of a company did. */
  wake(): void {
    const now = this.#speaking;
    if (now) { now.meeting.nudge(); now.near?.refresh(); now.links.wake(); } else void this.start();
  }

  /** This device has another name now: its others hear it. */
  renamed(): void { this.#speaking?.links.tell(); }

  async get(): Promise<MyId> {
    if (this.#sealed === 'sealed' && this.#deps.clock.now() - this.#sealedAt > SEALED_MS) void this.start(); // the menu opened: try again
    const { alone, companies, card } = this.#deps;
    const now = this.#speaking;
    const look = this.#look();
    const kept = this.#notes.read();
    const number = look.root && kept.number === look.root ? await personNumberOf(await longOf(look.root)) : undefined;
    return viewOf({
      look, kept, number, card: card(), companies: companies(), alone: alone(),
      silent: this.#sealed, opened: this.#opened, elsewhere: this.#busy && !now, waits: now ? now.meeting.waits : 'soon', online: (key) => now?.links.online(key) ?? false,
    });
  }

  falls(key: string): MyIdFalls[] { return fallsOf(this.#look(), this.#notes.read(), key); }

  /** "Yes, this is my first device", or a new My ID in the place of the present one. */
  first({ instead = false }: { instead?: boolean }, press: Press): Promise<MyId> {
    return this.#next(async () => {
      onlyAPress(press);
      const { is } = this.#look();
      if (is === 'newer') throw new WorkforceError('conflict', 'A newer version of Autark wrote the list of your devices. Update Autark on this PC.');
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

  // ---------------------------------------------------------------- who speaks

  #next<T>(work: () => Promise<T>): Promise<T> {
    const run = this.#turn.then(() => { if (this.#stopped) throw new WorkforceError('unavailable', 'Autark is closing.'); return work(); });
    this.#turn = run.catch(() => undefined);
    return run;
  }

  #look(): Look { return this.#deps.store.look(); }

  /** What this device is decides whether it speaks at all; only a device that is alone begins without a press. */
  async #begin(): Promise<void> {
    if (this.#speaking) return;
    const { is, list, me } = this.#look();
    const kept = this.#notes.read();
    const leaving = is === 'left' && list?.find((entry) => entry.t === 'leave' && entry.by === me);
    const untold = leaving && Object.hasOwn(kept.knows, entryId(leaving));
    if (is !== 'in' && !untold && !(is === 'none' && this.#deps.alone())) return;
    const speaker = await this.#deps.store.speak();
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
    try { if (!this.#stopped && is === 'none' && this.#look().is === 'none') await speaker.begin(); } catch (error) { speaker.release(); throw error; }
    this.#speak(speaker);
  }

  async #lock({ anew = false, wait = false }): Promise<Speaker> {
    const { store, clock } = this.#deps;
    const until = clock.now() + HAND_OVER_MS;
    let speaker = await store.speak({ anew });
    for (; speaker === 'busy' && wait && clock.now() < until; speaker = await store.speak({ anew })) {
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
    notes.change((kept) => { kept.company = this.#deps.company; });
    const noted = () => this.#deps.changed();
    const ways: Way[] = [];
    const links = new Links({
      store, speaker, notes, clock, timers, card, ways, noted, sign: (data) => fromB64url(speaker.sign(data)),
      changed: () => { links.tell(); meeting.refresh(); this.#gone(); noted(); }, // telling the others needs nothing that can fail
      others: () => meeting.refresh(),
    });
    const incoming = (wire: SocketLike) => void links.answer(wire);
    const meeting = new PersonMeeting({
      store, speaker, notes, clock, timers, log, ...relay, incoming, changed: noted,
      pins: () => links.pins(), presence: () => links.wake(),
      other: () => { this.#quiet({ keep: true }); this.#speak(speaker); },
    });
    const { me, root } = this.#look();
    const own = me && root ? near?.({ long: longOf(root), self: fingerprintOf(fromB64url(me)), known: () => links.known(), incoming, found: () => links.wake() }) : undefined;
    if (own) ways.push(own.way);
    ways.push(meeting.way);
    this.#speaking = { speaker, links, meeting, ...(own ? { near: own } : {}) };
    meeting.start();
    links.reach();
    this.#watchFor();
    noted();
  }

  /** Another device removed this one: nothing is left to say, so the lock and the connection go. */
  #gone(): void {
    const { is } = this.#look();
    if (is === 'out' || is === 'finished') this.#deps.timers.set(() => { if (this.#look().is === is) this.#quiet(); }, 0); // after the line has answered
  }

  /** Another process of this PC wants the lock for a press of its own. */
  #watchFor(): void {
    this.#watch = this.#deps.timers.set(() => {
      this.#watch = undefined;
      if (!this.#speaking) return;
      if (fs.existsSync(this.#wanted)) {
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
    now?.near?.stop();
    now?.links.stop();
    now?.meeting.stop();
    if (!keep) now?.speaker.release();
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
      if (there.every((key) => knows.includes(key))) return;
      await new Promise<void>((resolve) => { timers.set(resolve, 100); });
    }
  }
}
