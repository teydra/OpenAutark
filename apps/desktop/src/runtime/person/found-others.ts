// The third way between a person's own devices (My ID, 29.12.2026): over the public relays, with no server of ours. It is the way
// PCs of a company have (devices/rendezvous/pair-way.ts, first-meeting.ts), here under the My ID keys of the list. The key of a
// company is another one, so the two never share a root and stand side by side in the one Finder. The phone app has the same
// (person/FoundOthers.java): the smaller fingerprint offers, whatever kind of device it is, and a device that was taken out stays
// among the pins until it has heard that on a line of its own.
// It runs beside the ways links.ts tries one after another, so a dead one of those holds up nothing here, nor the other way round.
// Owns: one way per device that Links wants a line with, the door for one this device never heard of, why there is no line.
// Never: who gets a line and which of two stays (links.ts), what is said on it (line.ts), what a row is worth (speaker.ts).

import type { Plain } from '../../shared/link/find/messages.ts';
import type { Way as FoundWay, WaySpec } from '../../shared/link/find/way.ts';
import type { MyDevice } from '../../shared/model/my-id.ts';
import { standingOf } from '../../shared/person/index.ts';
import type { Clock, Logger } from '../contracts.ts';
import type { Finding } from '../devices/finding.ts';
import { fromB64url } from '../devices/keys.ts';
import type { Timers } from '../devices/mesh.ts';
import type { PersonWire } from '../devices/person-setup.ts';
import { FirstMeeting } from '../devices/rendezvous/first-meeting.ts';
import { PairWay, type PairDeps, type Reach } from '../devices/rendezvous/pair-way.ts';
import type { PcRtc } from '../devices/rendezvous/pc-rtc.ts';
import type { Texts } from '../devices/rendezvous/texts.ts';
import type { Links } from './links.ts';
import type { Notes } from './notes.ts';
import type { Speaker } from './speaker.ts';
import type { PersonStore } from './store.ts';
import type { Pin } from './whom.ts';

/** The other side takes no more rows than this from one device. */
const MOST_ROWS = 20;
/** Why there is no line is asked again after this long, while somebody looks. */
const ASK_AGAIN = 60_000;

export type FoundRtc = Pick<PcRtc, 'dial' | 'answer' | 'stop'>;
/** Both ends of a line speak as own devices (person-setup.ts). */
type PersonSocket = PersonWire & { person?(mine: boolean): void };

export interface FoundOthersDeps {
  finding: Finding;
  rtc: FoundRtc;
  store: PersonStore;
  speaker: Speaker;
  notes: Notes;
  links: Links;
  clock: Clock;
  timers: Timers;
  log: Logger;
  /** The key this device is in its My ID with. */
  me: string;
  /** A device this one never heard of is in the list now. */
  listed(): void;
  /** Why a device has no line is known now. */
  noted(): void;
  /** Texts for these devices, also without a line; one that was taken out stays a pin for a while, so their reader looks who writes. */
  texts?: Pick<Texts, 'due' | 'onChange' | 'take'>;
}

export class FoundOthers {
  readonly #deps: FoundOthersDeps;
  readonly #finding: Finding;
  readonly #identity: PairDeps['identity'];
  readonly #door: FirstMeeting;
  readonly #pairs = new Map<string, PairWay>();
  /** Heard on the relays since this device speaks; those that ever had a line stand in the notes. */
  readonly #heard = new Set<string>();
  readonly #why = new Map<string, { reach: Reach; at: number }>();
  readonly #asking = new Set<string>();
  readonly #offs: Array<() => void>;
  #open = false;
  #closed = false;
  #looking = false;
  /** False: finding is switched off, so nothing can be said about a device here. */
  #on = false;

  constructor(deps: FoundOthersDeps) {
    this.#deps = deps;
    const { finding, speaker, store, log } = deps;
    this.#finding = {
      way: (spec: WaySpec): FoundWay | undefined => { const way = finding.way(spec); this.#on = way !== undefined; return way; },
      seconds: () => finding.seconds(), onChange: (run) => finding.onChange(run),
    };
    this.#identity = { publicKey: fromB64url(deps.me), pairRoot: (theirs) => speaker.pairRoot(theirs) };
    this.#door = new FirstMeeting({
      finding: this.#finding, identity: this.#identity, log,
      knows: (key) => key === deps.me || standingOf(store.look().list ?? []).ever.has(key),
      admit: async (rows, key) => this.#admit(rows, key),
      free: () => this.look(),
    });
    this.#offs = [finding.onChange(() => this.#anew()), ...(deps.texts ? [deps.texts.onChange(() => { for (const pair of this.#pairs.values()) pair.fresh(); })] : [])];
  }

  /** The list, the pins or a line changed; many changes at once are one look. */
  look(): void {
    if (this.#closed || this.#looking) return;
    this.#looking = true;
    queueMicrotask(() => {
      this.#looking = false;
      if (this.#closed) return;
      try { this.#compare(); } catch (error) { this.#deps.log.debug('the list cannot be read now', { error: String(error) }); } // the next look reads it again
    });
  }

  /** Why this device has no line with that one; undefined: it has one, or finding is off. Whoever asks keeps it fresh. */
  state(key: string): MyDevice['link'] {
    const pair = this.#pairs.get(key);
    if (!pair || !this.#on || this.#deps.links.online(key)) return undefined;
    const why = this.#why.get(key);
    if (!why || Math.abs(this.#deps.clock.now() - why.at) > ASK_AGAIN) this.#ask(key, pair);
    if (pair.blocked()) return 'network';
    return !why || why.reach === 'linked' ? 'connecting' : why.reach;
  }

  /** No new line from here on. Those that stand go on to their end. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const off of this.#offs.splice(0)) off();
    this.#door.close();
    for (const pair of this.#pairs.values()) pair.close();
    this.#pairs.clear();
  }

  stop(): void {
    this.close();
    this.#deps.rtc.stop();
  }

  /** Finding went on or off: every way from before is closed. */
  #anew(): void {
    if (this.#closed) return;
    for (const pair of this.#pairs.values()) pair.close();
    this.#pairs.clear();
    this.#why.clear();
    this.#door.close();
    this.#open = this.#on = false;
    this.look();
    this.#deps.noted();
  }

  #compare(): void {
    const { links, store } = this.#deps;
    const isIn = store.look().is === 'in';
    if (isIn !== this.#open) {
      this.#open = isIn;
      if (isIn) void this.#door.open(); else this.#door.close();
    }
    const pins = new Map(links.pins().map((pin) => [pin.pub, pin]));
    for (const [key, pair] of this.#pairs) {
      if (pins.has(key)) continue;
      pair.close();
      this.#pairs.delete(key);
      this.#why.delete(key);
    }
    for (const [key, pin] of pins) {
      if (!this.#pairs.has(key) && !this.#door.holds(key)) this.#pairs.set(key, this.#way(pin));
      const pair = this.#pairs.get(key);
      if (!links.online(key)) { pair?.seek(); continue; }
      this.#why.delete(key);
      pair?.up();
    }
  }

  #way({ pub: key, fp }: Pin): PairWay {
    const { links, notes, log, texts } = this.#deps;
    const pair = new PairWay({ key, fp, role: 'smaller' }, {
      finding: this.#finding, identity: this.#identity, rtc: this.#deps.rtc,
      addresses: () => [], // near.ts has the own network
      linked: () => links.online(key),
      answers: (ms) => links.answers(key, ms),
      link: (open) => links.over(key, async () => {
        const socket: PersonSocket = await open();
        socket.person?.(true);
        return socket;
      }),
      incoming: async (socket: PersonSocket) => {
        socket.person?.(false);
        if (!await links.answer(socket, 'meeting')) throw new Error('no line with this device');
      },
      rows: () => this.#rows(),
      known: () => this.#heard.has(key) || notes.read().heard[key] !== undefined, // whoever had a line knows this device
      heard: () => { this.#heard.add(key); },
      word: async (word) => { if (word.w === 'text') await texts?.take(key, word); },
      due: () => texts?.due(key) ?? [],
    });
    pair.ready.catch((error: unknown) => log.warn('no way over the public relays to an own device', { error: String(error) }));
    return pair;
  }

  /** The steps that let this device in, for one that has not heard of it. */
  #rows(): Plain[] {
    try { return (this.#deps.speaker.way() ?? []).filter(({ t }) => t === 'add').slice(-MOST_ROWS) as unknown as Plain[]; } catch { return []; } // not now: they come with the next knock
  }

  #admit(rows: readonly unknown[], key: string): boolean {
    const { store, speaker, listed } = this.#deps;
    const { is, root } = store.look();
    const first = rows[0] as { root?: unknown } | null | undefined;
    if (this.#closed || is !== 'in' || first?.root !== root) return false; // another list: no signature of a stranger is checked for it
    const given = speaker.meet(key, rows);
    if (!given || !('list' in given)) return false;
    listed();
    return true;
  }

  #ask(key: string, pair: PairWay): void {
    const { links } = this.#deps;
    if (this.#asking.has(key)) return;
    this.#asking.add(key);
    void pair.reach().catch((): Reach => 'relays').then((reach) => {
      this.#asking.delete(key);
      if (this.#closed || this.#pairs.get(key) !== pair) return;
      const before = this.#why.get(key)?.reach;
      this.#why.set(key, { reach, at: this.#deps.clock.now() });
      if (reach !== before) this.#deps.noted();
      // A screen that is still open asks again then; where none is, this was the last time.
      if (reach !== 'linked') this.#deps.timers.set(() => { if (!this.#closed && !links.online(key)) this.#deps.noted(); }, ASK_AGAIN + 1);
    });
  }
}
