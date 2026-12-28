// Joining with two digits, as the service has it (My ID, 24.12.2026): this device's own request, the requests of new devices that
// wait here, and the rounds in which it makes itself known to a device that was off when it came in. The three of them share the
// counts on the disk, the way to the server and the own network, and what happens when the list changes.
// Owns: putting join/* together for whoever speaks now. Never: who speaks (service.ts), a rule of joining (join/*), who may press.

import { WorkforceError } from '../../shared/errors.ts';
import { boxSigned, boxText, type Box } from '../../shared/link/index.ts';
import { utf8 } from '../../shared/bytes.ts';
import { longOf, personNumberOf, standingOf } from '../../shared/person/index.ts';
import { fingerprintOf, fromB64url } from '../devices/keys.ts';
import { Desk, type AgentEntered, type Entered, type Knocked } from './join/desk.ts';
import { Introduce } from './join/introduce.ts';
import { askList, type ListAnswer } from './join/list-ask.ts';
import { Reach } from './join/reach.ts';
import type { Found } from './join/request.ts';
import { JoinRun, type Came, type Target, type Word } from './join/run.ts';
import { ServerLine } from './join/server-line.ts';
import { Tries } from './join/tries.ts';
import { entryId } from './line.ts';
import type { PersonMeeting } from './meeting.ts';
import type { Near, NearAsks } from './near.ts';
import { Notice } from './notice.ts';
import type { Card, Notes } from './notes.ts';
import type { SaidLine } from './said.ts';
import type { MyIdDeps } from './deps.ts';
import type { Speaker } from './speaker.ts';

/** Who has that number on the own network (join/near-ask.ts). */
export type NearFind = (to: { number: string; at?: string[] }, found: (found: Found) => void) => Promise<void>;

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

/** Why a device that speaks for the My ID `root` does not ask `to`: its own number leads nowhere, and another one takes its place
 *  only when the person says so. */
export async function staysIn(root: string | undefined, to: Target, instead = false): Promise<WorkforceError | undefined> {
  const own = root && await personNumberOf(await longOf(root));
  if (own === ('number' in to ? to.number : to.code.number)) return new WorkforceError('conflict', 'This device is in this My ID already.');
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
  #reach: Reach | undefined;
  #introduce: Introduce | undefined;

  constructor(deps: MyIdDeps, notes: Notes, host: JoiningHost) {
    this.#deps = deps;
    this.#notes = notes;
    this.#host = host;
    const { clock, timers, log, card, nearFind, relay } = deps;
    const tries = this.#tries = new Tries(`${deps.store.notes}.tries`, clock);
    this.run = new JoinRun({
      clock, timers, log, tries, card,
      speaker: (resumes) => host.speaker(resumes),
      line: (speaker, key) => new ServerLine({ key, sign: (data) => speaker.sign(data, 'next'), log, timers, ...(relay ? { relay } : {}) }),
      ...(nearFind ? { near: (to, found) => nearFind('code' in to ? { number: to.code.number, at: to.code.at } : to, found) } : {}),
      leave: () => host.leave(),
      came: (came) => this.#came(came),
      idle: () => host.idle(),
      changed: deps.changed,
    });
  }

  /** The service speaks for `me` now. `near` comes a moment later, because it is told of requests from its first moment. */
  open({ speaker, meeting, root, me }: Omit<Open, 'digits' | 'near'>): void {
    this.close();
    const { store, clock, timers, card, changed, host } = this.#deps;
    const open: Open = this.#open = { speaker, meeting, root, me, digits: longOf(root).then(personNumberOf) };
    void open.digits.then((digits) => { if (this.#open === open) this.#number = digits; });
    const notice = new Notice(this.#notes, host);
    const reach = this.#reach = new Reach({ clock, timers });
    const desk = this.#desk = new Desk({
      speaker, store, tries: this.#tries, reach, clock, timers, card,
      box: () => meeting.box,
      place: () => { const number = this.number; return number ? { number, device: fingerprintOf(fromB64url(me)), at: this.#open?.near?.places() ?? [] } : undefined; },
      events: {
        changed: () => { notice.look(desk.state()); changed(); },
        ring: (kind) => notice.ring(kind),
        came: (add, other) => {
          this.#host.signed(entryId(add)); // before the others hear of it, so that they hear which agent it was
          if (other) this.#notes.change((kept) => { kept.cards[add.key] = other; }, `named ${add.key}`);
          this.#host.listChanged();
        },
        met: () => this.#host.listChanged(),
      },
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
    this.#reach?.stop();
    this.#introduce?.stop();
    this.#desk = this.#reach = this.#introduce = this.#open = this.#number = undefined;
  }

  /** The nine digits, once the server has said yes: before, they may be somebody else's as well. */
  get number(): string | undefined { return this.#open && this.#notes.read().number === this.#open.root ? this.#number : undefined; }

  /** The server took this device for its number, or the connection to it is gone. */
  reached = (at: boolean): void => { this.#reach?.reached(at); };
  listed(): void { this.#desk?.listed(); this.#introduce?.look(); }
  wake(): void { this.#introduce?.wake(); }

  // ---------------------------------------------------------------- the older device

  get asking(): ReturnType<Desk['state']> { return this.#desk?.state(); }
  get entry() { return this.#desk?.entry; }
  /** No digits stand on this window, and no typed ones wait or are tried here: another process of this PC would know of neither. */
  get free(): boolean { const { run, entry } = this; return !run.busy && !entry?.waiting && !entry?.checking; }
  cancelEntry(waiting: string): void { this.#desk?.cancelEntry(waiting); }
  get quiet(): boolean { return this.#desk?.quiet ?? false; }
  async enter(digits: string): Promise<Entered> {
    return this.#desk ? this.#desk.enter(digits) : { no: 'none' };
  }
  async agentEnters(digits: string, line: SaidLine): Promise<AgentEntered> {
    return this.#desk ? this.#desk.agentEnters(digits, line) : { no: 'none' };
  }
  get onlyTyped(): boolean { return this.#tries.onlyTyped; }
  async decline(): Promise<void> { await this.#desk?.decline(); }
  code(): ReturnType<Desk['openCode']> | undefined { return this.#desk?.openCode(); }
  codeClosed(): void { this.#desk?.codeClosed(); }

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
