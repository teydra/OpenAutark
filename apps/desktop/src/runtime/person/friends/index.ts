// Friends of this PC's person (29.12.2026): somebody outside every company, added by My ID. Texts and calls between the two go over the
// public relays, from device to device; no server of ours is asked.
// - One process per local profile speaks for the My ID (speaker.ts). While this one does, `open` holds everything that writes and
//   sends. Every other company's process reads the same files and hands what the person does to the one that speaks (own-devices.ts).
// - A friend's device gets no way, no link and no row in a company: all it can do is have one of three messages read (said.ts).
// - No agent hears of friends: there is no tool, no search and no line in a context.
// Owns: the pieces of friends and the answers to the screen. Never: the lock, the list of the person's own devices.

import * as path from 'node:path';
import { utf8 } from '../../../shared/bytes.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { readQr, type Qr } from '../../../shared/link/find/links.ts';
import type { Plain } from '../../../shared/link/find/messages.ts';
import type {
  Friend, FriendCallName, FriendCalled, FriendChat, FriendCode, FriendEntered, FriendLine, FriendRow, Friends as State,
} from '../../../shared/model/friends.ts';
import { isPersonNumber, longOf, personNumberOf, standingOf } from '../../../shared/person/index.ts';
import type { Clock, Logger } from '../../contracts.ts';
import type { Bus } from '../../bus.ts';
import type { Finding } from '../../devices/finding.ts';
import type { Pairing } from '../../devices/typed.ts';
import type { Timers } from '../../flow/timers.ts';
import type { Host } from '../../host.ts';
import type { NearFind } from '../joining.ts';
import type { Speaker } from '../speaker.ts';
import type { PersonStore } from '../store.ts';
import { Adding } from './adding.ts';
import { AskedHere, type Door } from './asked.ts';
import type { FriendsAt } from './at.ts';
import { BoardIn, BoardOut, type Live } from './board.ts';
import { Calls, isEnd, isStep, type CallOut } from './calls.ts';
import { FriendLines, isLineId, isLineText } from './lines.ts';
import { FriendNotice } from './notice.ts';
import { Owed } from './owed.ts';
import { openPost, type OpenPost, type PostBox } from './post.ts';
import { Said } from './said.ts';
import { FriendBook, present } from './store.ts';

export interface FriendsDeps {
  store: PersonStore;
  bus: Pick<Bus, 'emit'>;
  clock: Clock;
  timers: Timers;
  log: Logger;
  finding?: Finding;
  pairing?: Pairing;
  near?: NearFind;
  host?: Pick<Host, 'notify' | 'unnotify'>;
  /** The person's own name, as a friend reads it. */
  name(): string;
  /** To the process that speaks (own-devices.ts); its answer. */
  call(call: FriendCallName, input: unknown): Promise<unknown>;
  /** How often this window looks for what the speaking one wrote. */
  lookMs?: number;
  post?: OpenPost;
}
export interface OpenWith { speaker: Speaker; me: string; root: string; places(): string[] }
/** What the handler makes a picture of. */
export type CodeTexts = Omit<FriendCode, 'qrDataUrl'> & { qr: string };

interface On { at: FriendsAt; owed: Owed; calls: Calls; board: BoardOut; asked?: AskedHere; adding?: Adding; added?: State['added'] }
type Given = Record<string, unknown>;

const bad = (message: string): WorkforceError => new WorkforceError('bad_request', message);
const text = (value: unknown, what: string): string => { if (typeof value !== 'string' || !value) throw bad(`${what} is missing.`); return value; };

export class Friends {
  readonly #deps: FriendsDeps;
  readonly #book: FriendBook;
  readonly #lines: FriendLines;
  readonly #board: BoardIn;
  readonly #notice: FriendNotice;
  #on: On | undefined;
  #number: { root: string; text: Promise<string> } | undefined;
  #told = false;
  #stopped = false;

  constructor(deps: FriendsDeps) {
    this.#deps = deps;
    const { store, bus, clock, log, host, lookMs = 1_500 } = deps;
    this.#book = new FriendBook(store.friends, { log, ever: (key) => { const { list } = store.look(); return !!list && standingOf(list).ever.has(key); } });
    this.#lines = new FriendLines(store.friends);
    this.#notice = new FriendNotice(host, (id) => bus.emit('myId.friendShow', id === undefined ? {} : { id }));
    this.#board = new BoardIn(this.#boardFile, {
      now: () => clock.now(), everyMs: lookMs, speaks: () => !!this.#on,
      seen: { changed: () => this.#tell(), wrote: (id) => bus.emit('myId.friendLine', { id }), called: (step) => bus.emit('myId.friendCall', step) },
    });
  }

  // ---------------------------------------------------------------- while this process speaks

  /** Who asks on the own number (join/taking.ts); undefined while nobody can be let in. */
  get door(): Door | undefined { return this.#on?.asked; }
  /** Nobody is being added just now. */
  get free(): boolean { return !this.#on?.asked?.state && !this.#on?.adding?.runs; }

  /** This process speaks from now on. `box`: the ways of the person's own devices carry the same texts (found-others.ts). */
  open({ speaker, me, root, places }: OpenWith): { box?: PostBox; close(): void } | undefined {
    this.close();
    if (this.#stopped || !this.#book.ready(root)) return undefined;
    const { store, bus, clock, timers, log, finding, pairing, near, name } = this.#deps;
    let on!: On;
    const post = (this.#deps.post ?? openPost)({
      folder: store.friends, ...(finding ? { finding } : {}), me, speaker, pairs: () => on.owed.pairs(), seconds: () => Math.floor(clock.now() / 1000), log,
    });
    const board = new BoardOut(this.#boardFile, { now: () => clock.now(), timers, log, live: () => this.#live(), rings: () => on.calls.rings() });
    const at: FriendsAt = {
      root, me, book: this.#book, lines: this.#lines, post, own: () => store.look().list, sign: (said) => speaker.sign(utf8(said)), now: () => clock.now(),
      changed: () => { if (this.#on === on) { board.changed(); if (!on.asked?.state) this.#notice.asksOver(); this.#tell(); } },
      wrote: (id) => { if (this.#on === on) { board.wrote(id); bus.emit('myId.friendLine', { id }); this.#tell(); } },
    };
    const owed = new Owed(at);
    const calls = new Calls(at, owed, {
      called: (step) => { board.called(step); bus.emit('myId.friendCall', step); },
      rings: (friend) => this.#notice.rings(friend), quiet: (friend, missed) => { board.changed(); this.#notice.quiet(friend, missed); },
    }, timers);
    const said = new Said(at, owed, {
      line: (friend, words) => this.#notice.line(friend, words), call: (friend, device, body) => calls.come(friend, device, body), gone: (id) => this.#gone(id),
    });
    on = { at, owed, calls, board };
    const chain = (): Plain[] => (speaker.way() ?? []) as unknown as Plain[];
    const added = (row: FriendRow): void => {
      on.added = { id: row.id, name: row.name };
      owed.anew(row.id);
      owed.look();
      owed.again(row.id);
      at.changed();
    };
    if (pairing) {
      on.asked = new AskedHere({ at, pairing, name, chain, places, timers, added, rings: () => this.#notice.asks(), noted: () => owed.look() });
      on.adding = new Adding({ at, pairing, number: () => this.#numberOf(root), name, chain, timers, added, ...(near ? { near } : {}) });
    }
    post.reads((from, message) => said.read(from, message));
    this.#on = on;
    owed.look();
    owed.again();
    board.changed();
    return { ...(post.box ? { box: post.box } : {}), close: () => { if (this.#on === on) this.close(); } };
  }

  /** The person's list may be another now. */
  look(): void { this.#on?.owed.look(); }

  close(): void {
    const on = this.#on;
    if (!on) return;
    this.#on = undefined;
    on.asked?.stop();
    on.adding?.stop();
    on.calls.stop();
    on.at.post.close();
    on.board.close();
    this.#notice.asksOver();
    this.#tell();
  }

  stop(): void { this.#stopped = true; this.close(); this.#board.stop(); }

  // ---------------------------------------------------------------- what the screen asks

  /** From this window. What only has to be read is read here, the rest goes to the process that speaks. */
  async ask(call: FriendCallName, input: unknown): Promise<unknown> {
    if (call === 'friends') {
      const state = await this.#state();
      this.#deps.timers.set(() => { for (const step of this.#rings()) this.#deps.bus.emit('myId.friendCall', step); }, 0);
      return state;
    }
    if (call === 'friendChat') return this.#chat(input);
    if (this.#on) return this.do(call, input);
    if (call === 'friendCall') this.#board.fast(); // the answers come by the file
    return this.#deps.call(call, input);
  }

  /** In the process that speaks, for the window of any company on this PC. */
  async do(call: FriendCallName, input: unknown): Promise<State | FriendEntered | CodeTexts | FriendChat | FriendLine | Record<string, never>> {
    const given = (typeof input === 'object' && input !== null ? input : {}) as Given;
    const on = this.#on;
    if (call === 'friends') return this.#state();
    if (call === 'friendChat') return this.#chat(given);
    if (!on) throw new WorkforceError('unavailable', 'Friends are not ready on this PC yet. Try again in a moment.');
    switch (call) {
      case 'friendAdd': {
        const to = whom(given);
        delete on.added;
        this.#able(on.asked).loud();
        await this.#able(on.adding).ask(to);
        break;
      }
      case 'friendStop':
        if (on.adding?.runs) on.adding.stop();
        else { delete on.added; on.adding?.stop(); on.at.changed(); }
        break;
      case 'friendEnter': return this.#able(on.asked).enter(text(given.digits, 'digits'));
      case 'friendNo': on.asked?.decline(); break;
      case 'friendTap': await this.#able(on.asked).answer(text(given.id, 'id'), given.yes === true); break;
      case 'friendCode': return this.#able(on.asked).code();
      case 'friendCodeOff': on.asked?.codeClosed(); return {};
      case 'friendSend': return this.#send(on, given);
      case 'friendRead': this.#read(on, text(given.id, 'id')); return {};
      case 'friendRemove': this.#remove(on, text(given.id, 'id')); break;
      case 'friendCall': on.calls.out(this.#step(on, given)); return {};
    }
    return this.#state();
  }

  #able<T>(piece: T | undefined): T {
    if (!piece) throw new WorkforceError('unavailable', 'Nobody can be added on this PC just now. Check the connection and try again.');
    return piece;
  }

  #send(on: On, given: Given): FriendLine {
    const { id } = this.#friend(on, given.id);
    const { line, text: words } = given;
    if (!isLineId(line)) throw bad('line is missing.');
    if (!isLineText(words)) throw bad('This text is empty or too long.');
    const written: FriendLine = { id: line, at: on.at.now(), text: words, mine: true };
    if (!this.#lines.add(id, written)) return this.#lines.has(id, line) ?? written;
    on.owed.line(id, written);
    on.at.wrote(id);
    return written;
  }

  #read({ at }: On, id: string): void {
    const last = this.#lines.lastOfTheirs(id)?.id;
    this.#notice.read(id);
    if (!last || at.book.read(at.root).seen[id] === last) return;
    at.book.change(at.root, ({ seen }) => { seen[id] = last; });
    at.changed();
  }

  #remove({ at, owed }: On, id: string): void {
    const row = at.book.read(at.root).friends.get(id);
    if (!row || row.gone) return;
    at.book.change(at.root, ({ friends }) => { friends.set(id, { ...row, n: row.n + 1, at: at.now(), gone: true }); });
    this.#gone(id);
    owed.look(); // from here on nothing of theirs is read, and nothing that waited for them goes out
    at.changed();
  }
  #gone(id: string): void {
    const on = this.#on;
    on?.calls.gone(id);
    if (on?.added?.id === id) delete on.added;
    this.#notice.read(id);
  }

  #step(on: On, given: Given): CallOut {
    const { id } = this.#friend(on, given.id);
    const { call, do: step, sdp, why, to } = given;
    if (!isLineId(call) || !isStep(step) || why !== undefined && !isEnd(why)) throw bad('This step of a call is unknown.');
    if (sdp !== undefined && typeof sdp !== 'string' || to !== undefined && typeof to !== 'string') throw bad('This step of a call is unknown.');
    return { id, call, do: step, ...(sdp !== undefined ? { sdp } : {}), ...(why !== undefined ? { why } : {}), ...(to !== undefined ? { to } : {}) };
  }

  #friend({ at }: On, id: unknown): FriendRow {
    const row = at.book.read(at.root).friends.get(text(id, 'id'));
    if (!row || row.gone) throw new WorkforceError('not_found', 'This friend is not here any more.');
    return row;
  }

  // ---------------------------------------------------------------- what the screen sees

  get #boardFile(): string { return path.join(this.#deps.store.friends, 'board.json'); }

  #live(): Live {
    const on = this.#on;
    if (!on) return this.#board.live();
    const [adding, asking] = [on.adding?.state, on.asked?.state];
    return { ...(adding ? { adding } : {}), ...(asking ? { asking } : {}), ...(on.added ? { added: on.added } : {}) };
  }
  #rings(): FriendCalled[] { return this.#on ? this.#on.calls.rings() : this.#board.rings(); }

  async #state(): Promise<State> {
    const { is, root } = this.#deps.store.look();
    if (is !== 'in' || !root) return { is: 'no', friends: [] };
    const number = await this.#numberOf(root);
    const book = this.#book.read(root);
    const friends = present(book).map((row): { friend: Friend; at: number } => {
      let [last, unread]: [FriendLine | undefined, number] = [undefined, 0];
      try { last = this.#lines.last(row.id); unread = this.#lines.unread(row.id, book.seen[row.id]); } catch { /* this chat cannot be read now; the friend is still there */ }
      return {
        friend: {
          id: row.id, name: row.name, ...(last ? { last: { at: last.at, text: last.text, ...(last.mine ? { mine: true as const } : {}) } } : {}),
          ...(unread ? { unread } : {}),
        },
        at: Math.max(last?.at ?? 0, row.at),
      };
    });
    return { is: 'in', number, friends: friends.sort((a, b) => b.at - a.at).map(({ friend }) => friend), ...this.#live() };
  }

  #chat(input: unknown): FriendChat {
    const { id, before } = (input ?? {}) as Given;
    const { is, root } = this.#deps.store.look();
    const row = is === 'in' && root ? this.#book.read(root).friends.get(text(id, 'id')) : undefined;
    if (!row || row.gone) throw new WorkforceError('not_found', 'This friend is not here any more.');
    return this.#lines.page(row.id, typeof before === 'string' ? before : undefined);
  }

  #numberOf(root: string): Promise<string> {
    if (this.#number?.root !== root) this.#number = { root, text: longOf(root).then(personNumberOf) };
    return this.#number!.text;
  }

  /** What changes in one go is told once. */
  #tell(): void {
    if (this.#told || this.#stopped) return;
    this.#told = true;
    this.#deps.timers.set(() => {
      this.#told = false;
      if (!this.#stopped) void this.#state().then((state) => this.#deps.bus.emit('myId.friends', state), () => {});
    }, 0);
  }
}

/** Nine digits, however they were typed, or a friend's code or copied link. */
function whom({ number, url }: Given): { number: string } | { qr: Qr } {
  if (url !== undefined) {
    const qr = readQr(typeof url === 'string' ? url.trim() : url);
    if (!qr || qr.want !== 'person') throw bad('This is not the code of a person. Ask your friend for the one under "Friends".');
    return { qr };
  }
  const typed = typeof number === 'string' ? number.replace(/[\s-]/g, '') : '';
  if (!isPersonNumber(typed)) throw bad('This is no My ID. It has nine digits.');
  return { number: typed };
}
