// What two of a person's own devices say to each other (My ID, 23.12.2026), as JSON on the encrypted channel (shared/link) that
// has already proved both person keys. Both sides are equal; the order of messages means nothing.
// - {t:'list', v:1, list, card, cards, agents}  the whole signed list, on opening and at each change. `card` is the sender's own
//   name and kind, `cards` what it heard of the others by key, `agents` the agent behind an entry by the entry's id.
// - {t:'have', v:1, h, left?}  after every list: the digest of what the sender holds now. Equal ones: both know the same. With
//   `left: true` it goes to a device that left by itself and says that this is known here, whatever else the sender holds. That is
//   the last word on this line: the device that left closes it, and until then the line stands (links.ts, `#reach`).
// - {t:'notice', v:1, notice}  to a device that is out: its one removal and nothing else, then the line closes.
// - {t:'heard', v:1}  the answer to it, so that nobody has to say it again. It is the last word of the device that is out: whoever
//   gets it closes the line, and until then the line stands (`last`; links.ts, `end`). Closed at once it could be lost on the way.
//   Every other device that is in may be about to say the same removal: each of them gets this answer too (`removed`).
// - {t:'ping', v:1, n, h}  asks for news: `h` is the digest of what the sender holds, `n` is new each time. The answer is
//   {t:'pong', v:1, n, h} with the same `n`. When the two digests differ, both tell their list, the answering side before its pong.
// - {t:'answer', v:1, id, b} or {t:'answer', v:1, id, no}  the answer to an ask of a further kind (talk.ts).
// Every other kind is a further one: {t: kind, v:1, id?, b}. It goes only to a device that is in and counts only from one, and
// talk.ts says who deals with it. A kind nobody here knows is passed over, so that later versions can say more.
// Every message costs its sender something when it comes in, the unknown ones too (patience.ts), and is then dealt with when it is
// that device's turn (turns.ts). No more than MAX_WAITING of them wait: the line ends with the next one, and what waited goes with
// it. A list with too many wrong signatures ends the line: what was right in it is kept, everything beside it counts for nothing.
// One notice for each line is looked at.
// What was new is always passed on, also when something after it fails: nobody else would tell the other devices.
// Owns: these messages. Never: who is in (shared/person decides, through the Speaker), who dials whom (links.ts).

import { createHash, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { idOf, standingOf, type Entries, type Entry, type Remove } from '../../shared/person/index.ts';
import type { SecureChannel } from '../../shared/link/index.ts';
import type { Clock } from '../contracts.ts';
import { b64url } from '../devices/keys.ts';
import { cardOf, plain, type Card, type Notes } from './notes.ts';
import { OPENING, type Cost, type Purse } from './patience.ts';
import type { Look } from './look.ts';
import type { PersonStore, Speaker } from './index.ts';

/** What goes over a line beside the list (talk.ts). */
export interface Further {
  /** A message came in. What this gives is called when the message is dealt with and has left nothing open between the two lists. */
  came(line: Line): (() => void) | undefined;
  /** The list of a device that is in was dealt with. `fine`: whatever was right in it is kept now. */
  listed(line: Line, fine: boolean): void;
  /** A pong, an answer or a message of a further kind, from a device that is in. */
  take(line: Line, message: Record<string, unknown>): void;
}

export interface LineDeps {
  store: Pick<PersonStore, 'look'>;
  speaker: Pick<Speaker, 'give' | 'take' | 'hear' | 'trusts'>;
  further?: Further;
  warn?(from: string, given: unknown): number;
  notes: Notes;
  clock: Clock;
  /** This device's own name and kind. */
  card(): Card;
  /** The list is another one now: every other line has to tell it. */
  changed(): void;
  /** Only names, times or who has heard what: the screen may ask again. */
  noted(): void;
  /** A removed device has heard it. It no longer needs to be found. */
  heard?(): void;
}

const hash = (text: string): string => b64url(createHash('sha256').update(text).digest());
/** The short name of an entry, for what stands beside the list. */
export const entryId = (entry: Entry): string => hash(idOf(entry));
/** The removals and the leaving that `me` signed: beside each of them the notes say who has heard it. */
export const signedBy = (me: string | undefined, list: Entries = []): string[] =>
  list.filter((entry) => (entry.t === 'remove' || entry.t === 'leave') && entry.by === me).map(entryId);
/** It went by itself, and nobody took it out as well. */
export const wentItself = (list: Entries, key: string): boolean =>
  list.some((entry) => entry.t === 'leave' && entry.by === key) && !list.some((entry) => entry.t === 'remove' && entry.out.includes(key));
/** Entries in any order give the same digest: what both sides hold is a set. */
export const digestOf = (list: Entries): string => hash(list.map(entryId).sort().join('\n'));

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const MAX_TOLD = 256;
/** The longest `n` of a ping and `id` of an ask that is said back. */
export const MAX_ID = 64;
/** Messages of one line that wait for their turn. An honest device has one or two there, however long its list is: a list is one
 *  message, and it tells the next one only when it is its own turn. A new line begins with the whole list, so nothing gets lost. */
export const MAX_WAITING = 8;

export class Line {
  readonly peer: string;
  /** This device has said its last word here, `heard` or `have` to one that left by itself: the other side closes the line. */
  last = false;
  readonly #channel: SecureChannel;
  readonly #deps: LineDeps;
  readonly #purse: Purse;
  /** This device ended it: what still waits for its turn counts for nothing. A line the other side closed is heard to its end. */
  #over = false;
  /** What waits for its turn, the next one first. */
  readonly #waits: unknown[] = [];
  /** The digest of what this device told last, and how often it told again since both held the same. */
  #told = '';
  #again = 0;
  #noticed = false;
  /** This device is out by this removal and heard it on another line: here it only answers it. */
  #removal: Remove | undefined;
  /** The `n` of the last ping, until its pong is here. */
  #pinged: string | undefined;
  #met = false;
  #introduced = false;
  #nonce: string | undefined;

  /** This side's challenge for adding a company. Never carried across a reconnect, not even to the same device. */
  companyNonce(): string | undefined {
    if (!this.#met || !this.#introduced || this.last || this.#removal || this.#over) return undefined;
    return this.#nonce ??= randomBytes(16).toString('base64url');
  }

  /** `turn` does a thing when it is this device's turn. */
  constructor(channel: SecureChannel, deps: LineDeps, purse: Purse, turn: (work: () => void) => void) {
    this.#channel = channel;
    this.#deps = deps;
    this.#purse = purse;
    this.peer = b64url(channel.peerPub);
    channel.onMessage((message) => {
      if (this.#over) return;
      if (!purse.spend({})) { this.close(); return; }
      if (this.last) return;
      if (this.#removal) { this.#repeat(message); return; }
      if (this.#waits.push(message) > MAX_WAITING) { this.close(); return; }
      const heard = deps.further?.came(this);
      turn(() => {
        if (this.#over || this.#removal) return;
        let cost: Cost;
        try {
          const { open, ...rest } = this.#hear(this.#waits.shift());
          cost = rest;
          if (!open && cost.how !== 'stopped' && cost.how !== 'failed') heard?.();
        } catch { cost = { how: 'failed' }; } // the record cannot be read or written now: the next line tries again
        if (!purse.spend({ messages: 0, ...cost })) this.close();
      });
    });
  }

  close(): void { this.#over = true; this.#waits.length = 0; this.#channel.close(); }
  onClose(listener: () => void): void { this.#channel.onClose(() => listener()); }

  /** This device is out by `removal`. Nothing counts here any more but that same removal, and the answer to it is the last word.
   *  What waits for its turn is looked at now, because no turn comes any more (links.ts, `end`). */
  removed(removal: Remove): void {
    if (this.#over || this.last) return;
    this.#removal = removal;
    for (const message of this.#waits.splice(0)) this.#repeat(message);
  }

  #repeat(message: unknown): void {
    if (this.#over || this.last || !isRecord(message) || message.t !== 'notice' || !isRecord(message.notice)) return;
    if (isDeepStrictEqual(message.notice.removal, this.#removal)) this.#known();
  }

  /** The last word of a device that is out. */
  #known(): void { this.#say({ t: 'heard', v: 1 }); this.last = true; }

  /** Says what this device knows: the list to one that is in, its own removal to one that is out, to one that left by itself only
   *  that this is known here, nothing to anybody else. */
  tell(): void {
    if (this.last || this.#removal) return;
    const given = this.#deps.speaker.give(this.peer);
    if (!given || 'notice' in given) {
      const look = this.#deps.store.look();
      if (this.#left(look)) { this.#answer(look); return; }
    }
    if (!given) { this.close(); return; }
    if ('notice' in given) { this.#say({ t: 'notice', v: 1, notice: given.notice }); return; }
    const { cards, agents } = this.#deps.notes.read();
    const keys = new Set(given.list.flatMap((entry) => entry.t === 'open' || entry.t === 'add' ? [entry.key] : []));
    const ids = new Set(given.list.map(entryId));
    this.#told = digestOf(given.list);
    this.#introduced = true;
    this.#say({
      t: 'list', v: 1, list: given.list, card: this.#deps.card(),
      cards: Object.fromEntries(Object.entries(cards).filter(([key]) => keys.has(key)).slice(0, MAX_TOLD).map(([key, { name, kind }]) => [key, { name, kind }])),
      agents: Object.fromEntries(Object.entries(agents).filter(([id]) => ids.has(id)).slice(-MAX_TOLD)),
    });
  }

  /** Asks the other device for news. */
  ping(n: string): boolean {
    this.#pinged = n;
    return this.say({ t: 'ping', v: 1, n, h: digestOf(this.#deps.store.look().list ?? []) });
  }

  /** Everything beside the list goes out here, and only to a device that is in at this moment. False: it did not go. */
  say(message: object): boolean {
    if (this.#over || this.last || this.#removal || !this.#deps.speaker.trusts(this.peer)) return false;
    this.#say(message);
    return !this.#over;
  }

  /** Whether this is the digest of what this device holds. */
  same(h: unknown): boolean { return h === digestOf(this.#deps.store.look().list ?? []); }

  #say(message: object): void { try { this.#channel.send(message); } catch { this.close(); } }

  /** The other device left by itself, and this one is still in. */
  #left({ is, list = [] }: Look): boolean { return is === 'in' && wentItself(list, this.peer); }

  /** The answer to a list, and the last word to a device that left. */
  #answer(look: Look): void {
    const left = this.#left(look);
    const h = digestOf(look.list ?? []);
    this.#introduced = true;
    this.#say({ t: 'have', v: 1, h, ...(left ? { left } : {}) });
    this.last = left;
  }

  /** What it cost beside the message itself. After the last word nothing counts any more. `open`: after this message nobody can
   *  say that this device knows all that the other one does. */
  #hear(message: unknown): Cost & { open?: boolean } {
    if (this.last || !isRecord(message)) return { open: true };
    if (message.t === 'list' || message.t === 'notice') {
      if (!this.#purse.may()) { this.close(); return { open: true }; }
      return message.t === 'list' ? this.#list(message) : { ...this.#notice(message.notice), open: true };
    }
    if (message.t === 'have' && typeof message.h === 'string') return { open: !this.#have(message.h, message.left === true) };
    if (message.t === 'heard') { this.#heard(); return { open: true }; }
    if (!this.#deps.speaker.trusts(this.peer)) return { open: true };
    if (message.t === 'pong') {
      if (this.#pinged === undefined || message.n !== this.#pinged) return { open: true };
      this.#pinged = undefined;
    }
    const digest = message.t === 'ping' || message.t === 'pong'; // every other kind says nothing about the list
    const differs = digest && !this.same(message.h);
    if (message.t === 'ping') {
      if (differs) this.tell(); // first, so that the pong is the last of what this device had to say
      if (typeof message.n === 'string' && message.n.length <= MAX_ID) this.say({ t: 'pong', v: 1, n: message.n, h: digestOf(this.#deps.store.look().list ?? []) });
    } else {
      this.#deps.further?.take(this, message);
      if (differs) this.tell();
    }
    return { open: !digest || differs, ...(differs ? { messages: OPENING - 1 } : {}) }; // it brings the whole list, as a new line does
  }

  #list(message: Record<string, unknown>): Cost {
    const taken = this.#deps.speaker.take(this.peer, message.list);
    if (!taken) {
      const useless = this.#deps.warn?.(this.peer, message.list) ?? 0;
      this.tell();
      return { useless };
    } // it is out here: it hears that and nothing else
    const { useless, news, refused, stopped } = taken;
    let how: Cost['how'] = stopped ? 'stopped' : useless > 0 ? undefined : 'fine'; // a newer version's entries are no fault
    let noted = false;
    if (!stopped) try { noted = this.#beside(message, refused); } catch { how = 'failed'; }
    if (!stopped && how !== 'failed') this.#met = true;
    this.#deps.further?.listed(this, how === 'fine' || how === undefined);
    if (news > 0) this.#deps.changed(); else if (noted) this.#deps.noted();
    return { useless, ...(how ? { how } : {}) };
  }

  /** What stands beside a list, and the answer to it. True: something is different now. */
  #beside(message: Record<string, unknown>, refused: number): boolean {
    const { notes, store, clock } = this.#deps;
    const look = store.look();
    const { list = [], me: mine } = look;
    const { ever } = standingOf(list);
    const signers = new Map(list.map((entry) => [entryId(entry), 'by' in entry ? entry.by : entry.key]));
    // Only what is taken along, not the message: the note may have to wait (missed.ts).
    const [peer, at, card] = [this.peer, clock.now(), cardOf(message.card)];
    const cards = rowsOf(message.cards).flatMap(([key, value]) => {
      const other = cardOf(value);
      return other && key !== mine && key !== peer && ever.has(key) ? [{ key, other }] : [];
    });
    const agents = rowsOf(message.agents).flatMap(([id, value]) => {
      const [agent, signer] = [plain(value), signers.get(id)];
      return agent && signer && signer !== mine ? [{ id, agent, own: signer === peer }] : [];
    });
    const there = refused === 0 && Array.isArray(message.list) ? holds(message.list, mine) : undefined;
    const noted = notes.change((kept) => {
      kept.heard[peer] = at;
      if (card) kept.cards[peer] = { ...card, own: true };
      for (const { key, other } of cards) if (!kept.cards[key]?.own) kept.cards[key] = other;
      for (const { id, agent, own } of agents) if (own || !kept.agents[id]) kept.agents[id] = agent;
      if (there) knows(kept.knows, peer, (removal) => there.has(removal));
    }, `${there ? 'list' : 'part'} ${peer}`);
    this.#answer(look);
    return noted;
  }

  /** The other side holds exactly what this one does, so it knows every removal made here. Otherwise it hears the list once more.
   *  A device that left takes no list any more, so theirs may stay another one for good: `left` says that they know of its leaving.
   *  Then it has nothing more to say and closes the line; the other side waits for it. True: both hold the same. */
  #have(h: string, left: boolean): boolean {
    const { store, notes, clock } = this.#deps;
    const { is, me, list = [] } = store.look();
    const mine = digestOf(list);
    const leaving = is === 'left' ? list.find((entry) => entry.t === 'leave' && entry.by === me) : undefined;
    const same = h === mine;
    if (same) this.#met = true;
    if (same || (leaving && left)) {
      this.#again = 0;
      const [peer, at, word] = [this.peer, clock.now(), leaving && entryId(leaving)];
      if (notes.change((kept) => { kept.heard[peer] = at; knows(kept.knows, peer, (own) => same || own === word); }, `${same ? 'have' : 'left'} ${peer}`)) this.#deps.noted();
      if (leaving) this.close();
    } else if (this.#told !== mine && this.#again++ < 3) this.tell();
    return same;
  }

  #notice(notice: unknown): Cost {
    if (this.#noticed) return {};
    this.#noticed = true;
    const { holds, news, useless, stopped } = this.#deps.speaker.hear(this.peer, notice);
    if (holds) this.#known();
    if (holds || news > 0) this.#deps.changed();
    const warned = holds ? 0 : this.#deps.warn?.(this.peer, [(notice as { removal?: unknown } | null)?.removal]) ?? 0;
    return { useless: useless + warned, ...(stopped ? { how: 'stopped' } : {}) };
  }

  /** Counts only from one that is out here; a device that is in cannot make this one forget to tell it. */
  #heard(): void {
    const given = this.#deps.speaker.give(this.peer);
    if (!given || !('notice' in given)) return;
    const { notes, clock } = this.#deps;
    const [peer, at] = [this.peer, clock.now()];
    if (notes.change((kept) => { kept.told[peer] = at; }, `told ${peer}`)) {
      this.#deps.heard?.();
      this.#deps.noted();
    }
    this.close();
  }
}

function knows(kept: Record<string, string[]>, peer: string, does: (removal: string) => boolean): void {
  for (const [removal, keys] of Object.entries(kept)) if (!keys.includes(peer) && does(removal)) kept[removal] = [...keys, peer];
}

/** Of the entries that `me` signed, those in the list the other side sent. Only called for a list of which nothing was refused. */
const holds = (given: unknown[], me: string | undefined): Set<string> => new Set(given.flatMap((entry) => {
  if (!isRecord(entry) || entry.by !== me) return [];
  try { return [entryId(entry as unknown as Entry)]; } catch { return []; }
}));

const rowsOf = (told: unknown): [string, unknown][] => isRecord(told) ? Object.entries(told).slice(0, MAX_TOLD) : [];
