// Joining with two digits, as the service has it (My ID, 24.12.2026): this device's own request, the requests of new devices that
// wait here, and the rounds in which it makes itself known to a device that was off when it came in. The three of them share the
// counts on the disk, the way to the server and the own network, and what happens when the list changes.
// Owns: putting join/* together for whoever speaks now. Never: who speaks (service.ts), a rule of joining (join/*), who may press.

import { WorkforceError } from '../../shared/errors.ts';
import { boxSigned, boxText, type Box } from '../../shared/link/index.ts';
import { utf8 } from '../../shared/bytes.ts';
import { longOf, personNumberOf, standingOf, type Add } from '../../shared/person/index.ts';
import { fingerprintOf, fromB64url } from '../devices/keys.ts';
import { Twins } from '../devices/typed-twins.ts';
import { Desk } from './join/desk.ts';
import type { AgentEntered, DeskState, Entered, Knocked } from './join/desk-types.ts';
import { Introduce } from './join/introduce.ts';
import { askList, type ListAnswer } from './join/list-ask.ts';
import { Reach } from './join/reach.ts';
import type { NearTo, Target } from './join/lanes.ts';
import type { Found } from './join/request.ts';
import { JoinRun, type Came, type Word } from './join/run.ts';
import { ServerLine } from './join/server-line.ts';
import { Taking } from './join/taking.ts';
import { Tries } from './join/tries.ts';
import { entryId } from './line.ts';
import type { PersonMeeting } from './meeting.ts';
import type { Near, NearAsks } from './near.ts';
import { Notice } from './notice.ts';
import type { Card, Notes } from './notes.ts';
import type { SaidLine } from './said.ts';
import type { Look } from './look.ts';
import type { MyIdDeps } from './deps.ts';
import type { Speaker } from './speaker.ts';

/** Who has that number on the own network (join/near-ask.ts). */
export type NearFind = (to: NearTo, found?: (found: Found) => void, place?: (at: string) => void) => Promise<void>;

export interface JoiningHost {
  /** Who signs for this device's own request; it takes the lock when nobody has it. */
  speaker(resumes?: boolean): Promise<Speaker>;
  leave(): Promise<void>;
  /** This device is in: it speaks from now on. */
  came(): void;
  idle(): void;
  /** An entry was signed here. */
  signed(entry: string): void;
  /** The list is another one: the others hear it, and the server whom to meet. */
  listChanged(): void;
}

/** What a linked device says to come into the My ID `root` (linked.ts). */
export type LetIn = Omit<Word, 'card'> & { root: string; card?: Card };

interface Open { speaker: Speaker; meeting: PersonMeeting; root: string; me: string; digits: Promise<string>; near?: Pick<Near, 'places'> }

/** Why a device that speaks for a My ID (`root`, its `list`) does not ask `to`: its own number, and the code of one of
 *  its devices, lead nowhere, and another one takes its place only when the person says so. */
export async function staysIn({ root, list = [] }: Pick<Look, 'root' | 'list'>, to: Target, instead = false): Promise<WorkforceError | undefined> {
  const own = 'qr' in to ? [...standingOf(list).in].some((key) => fingerprintOf(fromB64url(key)) === Buffer.from(to.qr.fingerprint).toString('hex'))
    : root !== undefined && await personNumberOf(await longOf(root)) === ('number' in to ? to.number : to.code.number);
  if (own) return new WorkforceError('conflict', 'This device is in this My ID already.');
  return instead ? undefined : new WorkforceError('conflict', 'This device already has a My ID.');
}

export class Joining {
  readonly run: JoinRun;
  readonly #deps: MyIdDeps;
  readonly #notes: Notes;
  readonly #host: JoiningHost;
  readonly #tries: Tries;
  #open: Open | undefined;
  #number: string | undefined;
  #desk: Desk | undefined;
  /** Requests that come without the server; missing where nothing can carry them. */
  #taking: Taking | undefined;
  #twins: Twins | undefined;
  #reach: Reach | undefined;
  #introduce: Introduce | undefined;

  constructor(deps: MyIdDeps, notes: Notes, host: JoiningHost) {
    this.#deps = deps;
    this.#notes = notes;
    this.#host = host;
    const { clock, timers, log, card, nearFind, relay, pairing } = deps;
    const tries = this.#tries = new Tries(`${deps.store.notes}.tries`, clock);
    this.run = new JoinRun({
      clock, timers, log, tries, card,
      speaker: (resumes) => host.speaker(resumes),
      line: (speaker, key) => new ServerLine({ key, sign: (data) => speaker.sign(data, 'next'), log, timers, ...(relay ? { relay } : {}) }),
      ...(nearFind ? { near: nearFind } : {}),
      ...(pairing ? { pairing } : {}),
      leave: () => host.leave(),
      came: (came) => this.#came(came),
      idle: () => host.idle(),
      changed: deps.changed,
    });
  }

  /** The service speaks for `me` now. `near` comes a moment later, because it is told of requests from its first moment. */
  open({ speaker, meeting, root, me }: Omit<Open, 'digits' | 'near'>): void {
    this.close();
    const { store, clock, timers, card, host, pairing } = this.#deps;
    const open: Open = this.#open = { speaker, meeting, root, me, digits: longOf(root).then(personNumberOf) };
    const notice = new Notice(this.#notes, host);
    const events = {
      changed: () => { notice.look(this.asking); this.#deps.changed(); },
      ring: () => notice.ring(),
      came: (add: Add, other: Card | undefined) => {
        this.#host.signed(entryId(add)); // before the others hear of it, so that they hear which agent it was
        if (other) this.#notes.change((kept) => { kept.cards[add.key] = other; }, `named ${add.key}`);
        this.#host.listChanged();
      },
    };
    const twins = this.#twins = pairing && new Twins(timers, () => this.#desk?.twins());
    void open.digits.then((number) => {
      if (this.#open !== open) return;
      this.#number = number;
      if (pairing && twins) this.#taking = new Taking({ pairing, twins, speaker, root, me, number, tries: this.#tries, clock, timers, card, places: () => open.near?.places() ?? [], events, ...((door) => (door ? { friends: door } : {}))(this.#deps.friends?.door) });
      this.#deps.changed();
    });
    const reach = this.#reach = new Reach({ clock, timers });
    this.#desk = new Desk({
      speaker, store, tries: this.#tries, twins: twins ?? { of: () => 'shown' }, reach, clock, timers, card,
      box: () => meeting.box,
      place: () => { const number = this.number; return number ? { number, device: fingerprintOf(fromB64url(me)), at: this.#open?.near?.places() ?? [] } : undefined; },
      events: { ...events, met: () => this.#host.listChanged() },
    });
    this.#introduce = new Introduce({
      clock, timers,
      unheard: () => {
        const { heard } = this.#notes.read();
        return [...standingOf(store.look().list ?? []).in].filter((key) => key !== me && heard[key] === undefined);
      },
      find: () => this.#find(open),
      ask: (found, pub) => askList({
        found, pub, kind: card().kind, key: me, timers, sign: (data) => speaker.sign(data, 'now'),
        ...((way) => (way ? { way } : {}))(speaker.way()),
      }),
      took: (pub, answer) => this.#took(open, pub, answer),
    });
    this.#introduce.look();
  }

  near(near: Pick<Near, 'places'> | undefined): void { if (this.#open && near) this.#open.near = near; }

  /** The requests that wait here and the rounds end; this device's own request goes on. */
  close(): void {
    this.#desk?.stop();
    this.#taking?.stop();
    this.#twins?.stop();
    this.#taking = this.#twins = undefined;
    this.#reach?.stop();
    this.#introduce?.stop();
    this.#desk = this.#reach = this.#introduce = this.#open = this.#number = undefined;
  }

  /** The nine digits. They follow from this My ID alone, so they stand with or without a server. */
  get number(): string | undefined { return this.#open && this.#number; }

  /** The server took this device for its number, or the connection to it is gone. */
  reached = (at: boolean): void => { this.#reach?.reached(at); };
  /** The list is another now, by a word of another device or by what the person did here. */
  listed(): void { this.#desk?.listed(); this.#introduce?.look(); this.#deps.friends?.look(); }
  wake(): void { this.#introduce?.wake(); }

  // ---------------------------------------------------------------- the older device

  get asking(): DeskState | undefined { return this.#taking?.state() ?? this.#desk?.state(); }
  get entry(): Desk['entry'] | undefined { return this.#taking?.entry ?? this.#desk?.entry; }
  /** No digits stand on this window, and no typed ones wait or are tried here: another process of this PC would know of neither. */
  get free(): boolean { const { run, entry } = this; return !run.busy && !entry?.waiting && !entry?.checking && (this.#deps.friends?.free ?? true); }
  cancelEntry(waiting: string): void { this.#desk?.cancelEntry(waiting); }
  get quiet(): boolean { return this.#desk?.quiet ?? false; }
  async enter(digits: string): Promise<Entered> {
    return (this.#four(digits) ?? this.#desk)?.enter(digits) ?? { no: 'none' };
  }
  async agentEnters(digits: string, line: SaidLine): Promise<AgentEntered> {
    return (this.#four(digits) ?? this.#desk)?.agentEnters(digits, line) ?? { no: 'none' };
  }
  /** Four digits stand on a device that asks without the server, two on one that asks through it. */
  #four(digits: string): Taking | undefined { return digits.length === 2 ? undefined : this.#taking; }
  get onlyTyped(): boolean { return this.#tries.onlyTyped; }
  async decline(): Promise<void> { if (this.#taking?.state()) this.#taking.decline(); else await this.#desk?.decline(); }
  async answer(id: string, yes: boolean): Promise<Entered> { return this.#taking ? this.#taking.answer(id, yes) : { no: 'none' }; }
  /** What the QR code says, and the link that is copied; undefined: this device has no My ID yet. */
  async code(): Promise<string | undefined> { this.#desk?.loud(); return this.#taking?.code(); }
  codeClosed(): void { this.#taking?.codeClosed(); }
  async link(): Promise<string | undefined> { return this.#taking?.link(); }

  /** A device that a company knows as this person's own: linked.ts checked that. One that is in already gets the list once more. */
  letIn({ root, key, join, sig, card }: LetIn): { list: unknown; card: Card } | undefined {
    const open = this.#open;
    if (!open || open.root !== root) return undefined;
    const add = open.speaker.letIn({ key, join, sig });
    if (typeof add === 'string') { if (add !== 'known') return undefined; }
    else {
      this.#notes.signed(entryId(add));
      if (card) this.#notes.change((kept) => { kept.cards[add.key] = card; }, `named ${add.key}`);
      this.#host.listChanged();
    }
    const given = open.speaker.give(key); // for one that was removed it is the notice
    return given && 'list' in given ? { list: given.list, card: this.#deps.card() } : undefined;
  }

  hear(knocked: Knocked): void { if (this.#desk) this.#desk.hear(knocked); else knocked.talk.end('unavailable'); }
  full = (): void => { this.#desk?.full(); };

  /** What the own network asks (near.ts). */
  readonly asks: NearAsks = {
    number: () => this.number,
    me: async () => {
      const open = this.#open;
      const proof = open?.speaker.proof();
      if (!open || !proof) return undefined;
      const box: Box = await open.meeting.box;
      const boxSig = open.speaker.sign(utf8(boxText(box.pub)), 'now');
      return await boxSigned(open.me, box.pub, boxSig) ? { root: open.root, entries: [{ pub: open.me, links: proof.links, box: box.pub, boxSig }] } : undefined;
    },
    knock: (asked, address) => this.hear({ ...asked, address }),
    full: (address) => { this.#desk?.full(address); },
  };

  // ---------------------------------------------------------------- the new device

  #came({ by, card }: Came): void {
    this.#met(by, card);
    this.#host.came();
  }

  /** That device was heard just now, and this is what it is called. */
  #met(key: string, card: Card | undefined): void {
    const at = this.#deps.clock.now();
    this.#notes.change((kept) => { kept.heard[key] = at; if (card) kept.cards[key] = card; }, `${card ? 'card' : 'heard'} ${key}`);
  }

  async #find({ digits, meeting }: Open): Promise<Found[]> {
    const number = await digits;
    const all: Found[] = [];
    const near = this.#deps.nearFind?.({ number }, (found) => all.push(found)).catch(() => {});
    try { const found = await meeting.find(number); if (found) all.push(found); } catch { /* no server now */ }
    await near;
    return all;
  }

  #took({ speaker }: Open, pub: string, answer: ListAnswer): void {
    if (answer.is === 'list') {
      if (!speaker.take(pub, answer.list)) return;
      this.#met(pub, answer.card);
    } else if (answer.is === 'notice') speaker.hear(pub, answer.notice);
    else return;
    this.#host.listChanged();
  }
}
