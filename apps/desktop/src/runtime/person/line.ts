// What two of a person's own devices say to each other (My ID, 23.12.2026), as JSON on the encrypted channel (shared/link) that
// has already proved both person keys. Both sides are equal; the order of messages means nothing.
// - {t:'list', v:1, list, card, cards, agents}  the whole signed list, on opening and at each change. `card` is the sender's own
//   name and kind, `cards` what it heard of the others by key, `agents` the agent behind an entry by the entry's id.
// - {t:'have', v:1, h}  after every list: the digest of what the sender holds now. Equal ones: both know the same.
// - {t:'notice', v:1, notice}  to a device that is out: its one removal and nothing else, then the line closes.
// - {t:'heard', v:1}  the answer to it, so that nobody has to say it again. It is the last word of the device that is out: whoever
//   gets it closes the line, and until then the line stands (`last`; links.ts, `end`). Closed at once it could be lost on the way.
// Anything else is passed over, so that later versions can say more.
// Every message costs its sender something when it comes in, the unknown ones too (patience.ts), and is then dealt with when it is
// that device's turn (turns.ts). No more than MAX_WAITING of them wait: the line ends with the next one, and what waited goes with
// it. A list with too many wrong signatures ends the line: what was right in it is kept, everything beside it counts for nothing.
// One notice for each line is looked at.
// What was new is always passed on, also when something after it fails: nobody else would tell the other devices.
// Owns: these messages. Never: who is in (shared/person decides, through the Speaker), who dials whom (links.ts).

import { createHash } from 'node:crypto';
import { idOf, standingOf, type Entries, type Entry } from '../../shared/person/index.ts';
import type { SecureChannel } from '../../shared/link/index.ts';
import type { Clock } from '../contracts.ts';
import { b64url } from '../devices/keys.ts';
import { cardOf, plain, type Card, type Notes } from './notes.ts';
import type { Cost, Purse } from './patience.ts';
import type { PersonStore, Speaker } from './index.ts';

export interface LineDeps {
  store: Pick<PersonStore, 'look'>;
  speaker: Pick<Speaker, 'give' | 'take' | 'hear'>;
  notes: Notes;
  clock: Clock;
  /** This device's own name and kind. */
  card(): Card;
  /** The list is another one now: every other line has to tell it. */
  changed(): void;
  /** Only names, times or who has heard what: the screen may ask again. */
  noted(): void;
}

const hash = (text: string): string => b64url(createHash('sha256').update(text).digest());
/** The short name of an entry, for what stands beside the list. */
export const entryId = (entry: Entry): string => hash(idOf(entry));
/** Entries in any order give the same digest: what both sides hold is a set. */
export const digestOf = (list: Entries): string => hash(list.map(entryId).sort().join('\n'));

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const MAX_TOLD = 256;
/** Messages of one line that wait for their turn. An honest device has one or two there, however long its list is: a list is one
 *  message, and it tells the next one only when it is its own turn. A new line begins with the whole list, so nothing gets lost. */
export const MAX_WAITING = 8;

export class Line {
  readonly peer: string;
  /** This device is out and has said `heard` here: the other side closes the line. */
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

  /** `turn` does a thing when it is this device's turn. */
  constructor(channel: SecureChannel, deps: LineDeps, purse: Purse, turn: (work: () => void) => void) {
    this.#channel = channel;
    this.#deps = deps;
    this.#purse = purse;
    this.peer = b64url(channel.peerPub);
    channel.onMessage((message) => {
      if (this.#over) return;
      if (!purse.spend({}) || this.#waits.push(message) > MAX_WAITING) { this.close(); return; }
      turn(() => {
        if (this.#over) return;
        let cost: Cost;
        try { cost = this.#hear(this.#waits.shift()); } catch { cost = { how: 'failed' }; } // the record cannot be read or written now: the next line tries again
        if (!purse.spend({ messages: 0, ...cost })) this.close();
      });
    });
  }

  close(): void { this.#over = true; this.#waits.length = 0; this.#channel.close(); }
  onClose(listener: () => void): void { this.#channel.onClose(() => listener()); }

  /** Says what this device knows: the list to one that is in, its own removal to one that is out, nothing to anybody else. */
  tell(): void {
    const given = this.#deps.speaker.give(this.peer);
    if (!given) { this.close(); return; }
    if ('notice' in given) { this.#say({ t: 'notice', v: 1, notice: given.notice }); return; }
    const { cards, agents } = this.#deps.notes.read();
    const keys = new Set(given.list.flatMap((entry) => entry.t === 'open' || entry.t === 'add' ? [entry.key] : []));
    const ids = new Set(given.list.map(entryId));
    this.#told = digestOf(given.list);
    this.#say({
      t: 'list', v: 1, list: given.list, card: this.#deps.card(),
      cards: Object.fromEntries(Object.entries(cards).filter(([key]) => keys.has(key)).slice(0, MAX_TOLD).map(([key, { name, kind }]) => [key, { name, kind }])),
      agents: Object.fromEntries(Object.entries(agents).filter(([id]) => ids.has(id)).slice(-MAX_TOLD)),
    });
  }

  #say(message: object): void { try { this.#channel.send(message); } catch { this.close(); } }

  /** What it cost beside the message itself. */
  #hear(message: unknown): Cost {
    if (!isRecord(message)) return {};
    if (message.t === 'list' || message.t === 'notice') {
      if (!this.#purse.may()) { this.close(); return {}; }
      return message.t === 'list' ? this.#list(message) : this.#notice(message.notice);
    }
    if (message.t === 'have' && typeof message.h === 'string') this.#have(message.h);
    else if (message.t === 'heard') this.#heard();
    return {};
  }

  #list(message: Record<string, unknown>): Cost {
    const taken = this.#deps.speaker.take(this.peer, message.list);
    if (!taken) { this.tell(); return {}; } // it is out here: it hears that and nothing else
    const { useless, news, refused, stopped } = taken;
    let how: Cost['how'] = stopped ? 'stopped' : useless > 0 ? undefined : 'fine'; // a newer version's entries are no fault
    let noted = false;
    if (!stopped) try { noted = this.#beside(message, refused); } catch { how = 'failed'; }
    if (news > 0) this.#deps.changed(); else if (noted) this.#deps.noted();
    return { useless, ...(how ? { how } : {}) };
  }

  /** What stands beside a list, and the answer to it. True: something is different now. */
  #beside(message: Record<string, unknown>, refused: number): boolean {
    const { notes, store, clock } = this.#deps;
    const { list = [], me: mine } = store.look();
    const { ever } = standingOf(list);
    const signers = new Map(list.map((entry) => [entryId(entry), 'by' in entry ? entry.by : entry.key]));
    const noted = notes.change((kept) => {
      kept.heard[this.peer] = clock.now();
      const card = cardOf(message.card);
      if (card) kept.cards[this.peer] = { ...card, own: true };
      for (const [key, value] of isRecord(message.cards) ? Object.entries(message.cards).slice(0, MAX_TOLD) : []) {
        const other = cardOf(value);
        if (other && key !== mine && key !== this.peer && ever.has(key) && !kept.cards[key]?.own) kept.cards[key] = other;
      }
      for (const [id, value] of isRecord(message.agents) ? Object.entries(message.agents).slice(0, MAX_TOLD) : []) {
        const agent = plain(value);
        const signer = signers.get(id);
        if (agent && signer && signer !== mine && (signer === this.peer || !kept.agents[id])) kept.agents[id] = agent;
      }
      knows(kept.knows, this.peer, (removal) => refused === 0 && Array.isArray(message.list) && holds(message.list, removal));
    });
    this.#say({ t: 'have', v: 1, h: digestOf(list) });
    return noted;
  }

  /** The other side holds exactly what this one does, so it knows every removal made here. Otherwise it hears the list once more. */
  #have(h: string): void {
    const { store, notes, clock } = this.#deps;
    const mine = digestOf(store.look().list ?? []);
    if (h === mine) {
      this.#again = 0;
      if (notes.change((kept) => { kept.heard[this.peer] = clock.now(); knows(kept.knows, this.peer, () => true); })) this.#deps.noted();
    } else if (this.#told !== mine && this.#again++ < 3) this.tell();
  }

  #notice(notice: unknown): Cost {
    if (this.#noticed) return {};
    this.#noticed = true;
    const { holds, news, useless, stopped } = this.#deps.speaker.hear(this.peer, notice);
    if (holds) { this.#say({ t: 'heard', v: 1 }); this.last = true; }
    if (holds || news > 0) this.#deps.changed();
    return { useless, ...(stopped ? { how: 'stopped' } : {}) };
  }

  /** Counts only from one that is out here; a device that is in cannot make this one forget to tell it. */
  #heard(): void {
    const given = this.#deps.speaker.give(this.peer);
    if (!given || !('notice' in given)) return;
    const { notes, clock } = this.#deps;
    if (notes.change((kept) => { kept.told[this.peer] = clock.now(); })) this.#deps.noted();
    this.close();
  }
}

function knows(kept: Record<string, string[]>, peer: string, does: (removal: string) => boolean): void {
  for (const [removal, keys] of Object.entries(kept)) if (!keys.includes(peer) && does(removal)) kept[removal] = [...keys, peer];
}

/** The list the other side sent holds this very entry. Only called for a list of which nothing was refused. */
const holds = (given: unknown[], id: string): boolean => given.some((entry) => { try { return entryId(entry as Entry) === id; } catch { return false; } });
