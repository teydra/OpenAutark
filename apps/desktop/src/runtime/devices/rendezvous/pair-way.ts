// One other device on the public relays (29.12.2026): both know the root of their two keys, knock there, and open one direct
// WebRTC link between them. Not only for the company's list: whoever keeps a list of devices gives each its own PairWay.
//   const pair = new PairWay({ key, fp, role: 'smaller' }, { finding, identity, rtc, linked, link, incoming, ... });
//   pair.seek();                  // no link stands: knock now, and go on until one does
//   pair.up();                    // a link stands, whichever way it came
//   await pair.reach();           // 'linked', or why not
//   await pair.say(word, doc);    // a longer word; true: the other side kept it
//   pair.fresh();                 // deps.due() may hold something new: it is said until the other side confirms it
// A try that found no direct way is followed by one through a PC that passes on, if `through` gives two logins there.
// Until the other side has been heard here once, it may not know this device: each knock then goes to its door too, with one of
// the rows that say who let this device in (rendezvous/first-meeting.ts reads them there).
// Owns: when this pair knocks, one WebRTC try per exchange, what is known of the other side. Never: who is in a list, the
// handshake, which of two links stays (mesh-direct.ts), our server (reach.ts waysTo).

import { hex, random } from '../../../shared/bytes.ts';
import { Knock } from '../../../shared/link/find/knock.ts';
import type { Body, Message, Plain, Word } from '../../../shared/link/find/messages.ts';
import { Words } from '../../../shared/link/find/pieces.ts';
import { doorRoot, inboxPlace } from '../../../shared/link/find/roots.ts';
import { Tries, type Role, type Try } from '../../../shared/link/find/tries.ts';
import type { Way } from '../../../shared/link/find/way.ts';
import type { Finding } from '../finding.ts';
import { b64url, fromB64url } from '../keys.ts';
import type { Passage } from '../pass.ts';
import type { PcRtc } from './pc-rtc.ts';
import type { RtcSocket } from './rtc-socket.ts';
import { UntilGot, type Due } from './until-got.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** Two hellos fit in it; a device that is on has answered one of them. */
const SILENT_AFTER = 8 * SECOND;
/** The direct try and the one through a PC. */
const REACH_FOR = 35 * SECOND;
/** A passage nobody came to ends. */
const PASSAGE_WAITS = 40 * SECOND;
/** After this many failed tries in a row it knocks once a minute, while the other side was heard lately. */
const EAGER = 3;
const LATELY = 10 * MINUTE;
const JUST_NOW = 2 * MINUTE;
const PING_FOR = 2 * SECOND;
const TAKES: readonly Body['t'][] = ['hello', 'offer', 'answer', 'say', 'got', 'old'];

export interface Peer {
  /** Its device key, base64url, and the fingerprint of it. */
  key: string;
  fp: string;
  /** In a company a phone offers to a PC, which `answers`. Two PCs, and all devices of a My ID: `smaller`. */
  role: Role;
}

/** Why there is no link: no relay stands here, the other side says nothing, or it answers and no way to it opens. */
export type Reach = 'linked' | 'relays' | 'silent' | 'network';

export interface PairDeps {
  finding: Finding;
  identity: { readonly publicKey: Uint8Array; pairRoot(theirs: Uint8Array): Promise<Uint8Array> };
  rtc: Pick<PcRtc, 'dial' | 'answer'>;
  /** This device's own addresses as `ip:port`. */
  addresses(): string[];
  linked(): boolean;
  /** Whether the other side answers over the link that stands: it may be gone there. */
  answers(timeoutMs: number): Promise<boolean>;
  /** Runs the handshake over what `open` gives and keeps the link, if it is wanted. */
  link(open: () => Promise<RtcSocket>): Promise<unknown>;
  /** The other side opened this channel; resolves once it proved its key. */
  incoming(socket: RtcSocket): Promise<unknown>;
  /** Two logins at a PC that passes on (pass.ts), for the try after a direct one that failed; undefined: none does now. */
  through?(): Promise<Passage | undefined>;
  /** Addresses of the other side to dial, beside WebRTC. */
  found?(addresses: readonly string[]): void;
  /** Keeps a word. If it throws, the other side sends it again. */
  word?(word: Word): void | Promise<void>;
  /** What the other side has to hear until it confirms it. */
  due?(): readonly Due[];
  /** The rows that say who let this device in, each by itself. */
  rows?(): readonly Plain[];
  /** The other side was heard on the relays once, also in an earlier run. */
  known(): boolean;
  /** It was heard for the first time. */
  heard(): void;
}

export class PairWay {
  readonly peer: Peer;
  private readonly deps: PairDeps;
  private way: Way | undefined;
  private door: Way | undefined;
  private tries: Tries | undefined;
  private words: Words | undefined;
  private knock: Knock | undefined;
  private telling: UntilGot | undefined;
  private closed = false;
  private seeking = false;
  private heardAt = -Infinity;
  private failedAt = -Infinity;
  private silentAt = -Infinity;
  private fails = 0;
  private turn = 0;
  private running: Try | undefined;
  /** Asked for here, and no link runs through it yet. */
  private passage: Passage | undefined;
  private readonly docs = new Map<string, string>();
  private readonly waiting = new Set<(reach: Reach) => void>();
  /** Settles when the way is open, or cannot be. */
  readonly ready: Promise<void>;

  constructor(peer: Peer, deps: PairDeps) {
    this.peer = peer;
    this.deps = deps;
    this.ready = this.open();
  }

  private async open(): Promise<void> {
    const { finding, identity } = this.deps, theirs = fromB64url(this.peer.key);
    const [root, mine, place] = await Promise.all([identity.pairRoot(theirs), inboxPlace(identity.publicKey), inboxPlace(theirs)]);
    if (this.closed) return;
    const way = finding.way({ root: Uint8Array.from(root), mine, theirs: place, takes: TAKES, answersOld: true, read: (message) => this.read(message) });
    if (!way) return;
    this.way = way;
    this.words = new Words(way, (word) => this.deps.word?.(word));
    this.tries = new Tries(way, {
      role: this.peer.role,
      addresses: () => this.deps.addresses(),
      began: (one) => {
        this.running = one;
        one.onEnd(() => { if (this.running === one) this.running = undefined; });
        if (one.a.length && !this.deps.linked()) this.deps.found?.(one.a);
      },
      dial: (one, exchange) => this.dial(one, exchange),
      answer: (one, offer) => this.answer(one, offer),
      failed: (one) => {
        if (one.attempt === 1 && this.deps.through) void this.second(one, this.deps.through); else this.failed();
      },
    });
    this.knock = new Knock(way, () => this.ring());
    if (this.seeking) this.knock.start();
    this.telling = new UntilGot(way, this.words, () => this.deps.due?.() ?? []);
    this.telling.fresh();
  }

  // ---------------------------------------------------------------- what its owner says

  /** No link stands and one is wanted. `anew`: a person waits for it, so a pair that knocks only now and then knocks at once. */
  seek(anew = false): void {
    if (this.closed || this.deps.linked() || (this.seeking && !anew)) return;
    if (anew && (this.way?.now() ?? 0) - this.silentAt < 30 * SECOND) return;
    this.seeking = true;
    this.silentAt = -Infinity;
    this.knock?.start();
  }
  /** A link stands. */
  up(): void {
    this.seeking = false;
    this.fails = 0;
    this.failedAt = this.silentAt = -Infinity;
    this.knock?.look(false);
    this.knock?.stop();
    this.leave();
    this.settle('linked');
  }
  close(): void {
    this.closed = true;
    this.knock?.stop();
    this.way?.close();
    this.door?.close();
    this.leave();
    this.settle('relays');
  }
  /** The one way to say something longer to this device; false: nobody confirmed it. `doc`: the same if it is said again later. */
  async say(word: Word, doc?: string): Promise<boolean> {
    await this.ready;
    return this.closed || !this.words ? false : this.words.say(word, doc);
  }

  /** Something new may be due. */
  fresh(): void { this.telling?.fresh(); }
  /** Runs in `ms`, or as soon as this way ends. */
  after(run: () => void, ms: number): void {
    let ran = false;
    const once = (): void => { if (!ran) { ran = true; run(); } };
    if (!this.way || this.closed) { once(); return; }
    this.way.later(once, ms);
    this.way.onEnd(once);
  }

  /** Knocks and waits for what comes of it, at most 35 s. A device that was silent is not waited for again until it is heard or sought anew. */
  async reach(): Promise<Reach> {
    this.seek();
    await this.ready;
    const { way } = this;
    if (this.deps.linked()) return 'linked';
    if (this.closed || !way) return 'relays';
    const now = way.now();
    if (this.heardAt < this.silentAt) return way.stands() ? 'silent' : 'relays';
    return new Promise((resolve) => {
      const timers = [
        way.later(() => { if (this.heardAt < now) { this.silentAt = way.now(); done(way.stands() ? 'silent' : 'relays'); } }, SILENT_AFTER),
        way.later(() => done('network'), REACH_FOR),
      ];
      const done = (reach: Reach): void => {
        for (const cancel of timers) cancel();
        this.waiting.delete(done);
        resolve(reach);
      };
      this.waiting.add(done);
    });
  }
  /** It answered a short time ago, but no way to it opened. */
  blocked(): boolean {
    const now = this.way?.now() ?? 0;
    return !this.deps.linked() && now - this.failedAt < JUST_NOW && now - this.heardAt < JUST_NOW;
  }

  // ---------------------------------------------------------------- the relays

  private read(message: Message): void {
    // Its version speaks another language: nothing can be agreed here, so it counts as never heard.
    if (message.t === 'old') return;
    this.heardAt = this.way!.now();
    if (!this.deps.known()) { this.deps.heard(); this.door?.close(); this.door = undefined; }
    this.tries!.read(message);
    this.words!.read(message);
    this.telling?.heard();
  }
  private ring(): void {
    if (this.deps.linked()) { this.up(); return; }
    if (this.way!.now() - this.heardAt > LATELY) this.knock!.look(false);
    this.tries!.ring();
    if (!this.deps.known()) void this.introduce().catch(() => undefined);
  }
  /** One row per knock: they are single rows of different signers, and the other side may know only one of those. */
  private async introduce(): Promise<void> {
    const rows = this.deps.rows?.() ?? [];
    if (!rows.length) return;
    const { root, place } = await doorRoot(fromB64url(this.peer.key));
    if (this.closed || this.deps.known()) return;
    this.door ??= this.deps.finding.way({ root, theirs: place, takes: [], read: () => undefined });
    void this.door?.send({ t: 'meet', key: b64url(this.deps.identity.publicKey) });
    const row = rows[this.turn++ % rows.length]!, text = JSON.stringify(row);
    const doc = this.docs.get(text) ?? hex(random(8));
    this.docs.set(text, doc);
    void this.words!.say({ w: 'row', rows: [row] }, doc);
  }

  // ---------------------------------------------------------------- one try

  private async dial(one: Try, exchange: (sdp: string) => Promise<string>): Promise<void> {
    // It knocks although a link seems to stand here: a dead one is replaced, a live one stays.
    if (this.deps.linked() && await this.deps.answers(PING_FOR)) { one.done(); return; }
    const stop = new AbortController();
    one.onEnd(() => stop.abort());
    await this.deps.link(async () => this.opened(one, await this.deps.rtc.dial((sdp) => exchange(sdp), stop.signal, one.pass)));
    one.done();
  }
  private answer(one: Try, offer: string): Promise<string> {
    return new Promise((give, refuse) => {
      one.onEnd(() => refuse(new Error('the try is over')));
      this.deps.rtc.answer(this.peer.fp, {
        sdp: offer,
        // The channel opens later, so the answer always counts as sent; the try ends by itself if it was not.
        reply: (mine) => { if (mine === undefined) refuse(new Error('no answer')); else give(mine); return true; },
        pass: one.pass,
        accept: (socket) => { this.deps.incoming(this.opened(one, socket)).then(() => one.done(), () => socket.close()); },
      });
    });
  }
  /** No direct way: once more, through a PC that passes on. The other side may be quicker with one of its own. */
  private async second(one: Try, through: NonNullable<PairDeps['through']>): Promise<void> {
    const passage = this.closed || this.deps.linked() ? undefined : await through().catch(() => undefined);
    if (this.closed || this.deps.linked() || this.running?.attempt === 2) { passage?.end(); return; }
    if (!passage) { this.failed(); return; }
    this.leave();
    this.passage = passage;
    this.tries!.second(one, passage.logins);
    this.knock!.start(); // that hello may be lost too
    this.way!.later(() => { if (this.passage === passage && !this.running) this.leave(); }, PASSAGE_WAITS);
  }
  /** The passage ends with the link that runs through it, and at once if this one runs another way. */
  private opened(one: Try, socket: RtcSocket): RtcSocket {
    const { passage } = this;
    if (passage && one.pass === passage.logins[0] && socket.way === 'pc') {
      this.passage = undefined;
      socket.onClose(() => passage.end());
    }
    this.leave();
    return socket;
  }
  private leave(): void { this.passage?.end(); this.passage = undefined; }
  private failed(): void {
    this.leave();
    if (this.closed || this.deps.linked()) return;
    this.failedAt = this.way!.now();
    this.fails++;
    this.settle('network');
    if (this.fails <= EAGER) this.knock!.start(); else this.knock!.look(true);
  }
  private settle(reach: Reach): void { for (const done of [...this.waiting]) done(reach); }
}
