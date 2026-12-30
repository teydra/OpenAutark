// The side that wants in (29.12.2026): it shows four digits, has scanned a QR code or holds a join code. One Asker is one request.
//   const asker = new Asker(tools, carrier, spec);  asker.heard(take) for each `take` under the root it began on
//   const end = await asker.end;
// Anybody may answer a request, since a number is quickly tried out. So up to eight answers are looked at side by side, and an answer
// that is not from the one sought ends only itself. The first right proof wins; three wrong ones end the request. What a device says
// before its proof was right (also `no`) is believed for its own answer only.
// Nothing about this device leaves before that proof, and nothing is kept before checkDone.
// Owns: the asker's steps, their order and times. Never: bytes (proof.ts), sockets, screens, what is stored (`keep`).

import { b64url, hex, type Bytes } from '../../bytes.ts';
import type { Ephemeral } from '../crypto.ts';
import { readB64u, type Ask, type DeviceKind, type Take, type Want, type Word } from '../find/messages.ts';
import { talkRoot, type Meeting } from '../find/roots.ts';
import { checkDone, checkWho, concludeOf, joinText, pointOf, proofHolds, signedText, type Done, type Mine, type Session, type Sought, type Talk, type Taker, type Who } from './proof.ts';
import { ASK_EVERY, ASK_SOON, LINGER, MOST_TAKES, PIECE_WITHIN, REQUEST_FOR, TRIES, type Carrier, type Line, type Self, type Tools } from './rules.ts';

export interface AskerSpec {
  want: Want; kind: DeviceKind;
  /** The nine digits, `qr` or `code`, and the root that belongs to it. */
  place: string; began: Meeting; secret: Bytes; sought: Sought;
  me: Self;
  /** What `mine` says about this device or person beside its proof. */
  about: Pick<Mine, 'name' | 'dev' | 'id' | 'chain'>;
  /** Whether a list held here says this device is out. */
  removed?(taker: Taker): boolean;
  /** Stores what `done` brought, after every check. A throw ends the request. For a friend it gives the word that goes back. */
  keep(done: Done, on: { taker: Taker; session: Session; q: Bytes }): Promise<Done | void>;
  /** A right proof came: from now on only this one counts. */
  found?(taker: Taker): void;
  /** Signs the joining where that takes more than `me`'s key, such as a new key made for it. A throw ends the request. */
  join?(taker: Taker, join: Session['join']): Promise<string>;
  /** Another wrong proof; so many are left. */
  wrong?(left: number): void;
}
/** `silent`: nobody with a right proof within the time. `late`: a right one, but no `done`. `broken`: its `done` did not hold or could not be kept. */
export type AskerEnd = { ok: true; taker: Taker } | { ok: false; why: 'silent' | 'late' | 'wrong' | 'declined' | 'busy' | 'ended' | 'broken' | 'stopped' };

interface One { talk: Talk; ak: string; scalar: Ephemeral; y?: Bytes; line?: Line; state: 'open' | 'reading' | 'over'; cancel(): void }

export class Asker {
  readonly end: Promise<AskerEnd>;
  /** The request number, hex; known once `ready`. */
  q = '';
  readonly ready: Promise<void>;
  private readonly tools: Tools;
  private readonly carrier: Carrier;
  private readonly spec: AskerSpec;
  private reply: Ephemeral | undefined;
  /** This request's public key, there once it is `ready`. */
  rk = '';
  /** Every answer by its key, also those that are over: the same key again is the same answer. */
  private readonly takes = new Map<string, One>();
  private won: { one: One; taker: Taker; session: Session } | undefined;
  private wrongs = 0;
  private keeping = false;
  private over = false;
  private resolve!: (end: AskerEnd) => void;
  private readonly timers = new Set<unknown>();

  constructor(tools: Tools, carrier: Carrier, spec: AskerSpec) {
    this.tools = tools;
    this.carrier = carrier;
    this.spec = spec;
    this.end = new Promise((resolve) => { this.resolve = resolve; });
    this.ready = this.start();
  }

  private async start(): Promise<void> {
    const { want, kind } = this.spec;
    this.reply = await this.tools.fresh.x25519();
    if (this.over) return;
    this.q = hex(this.tools.fresh.bytes(16));
    this.rk = b64url(this.reply.pub);
    const ask: Ask = { t: 'ask', q: this.q, rk: this.rk, kind, want };
    const again = (): void => { if (!this.won) { this.carrier.send(ask); this.later(again, ASK_EVERY); } };
    again();
    // Not once an answer is there: an `ask` goes out before the words of a talk and would hold them up.
    for (const ms of ASK_SOON) this.later(() => { if (!this.won && !this.takes.size) this.carrier.send(ask); }, ms);
    this.later(() => this.finish({ ok: false, why: this.won ? 'late' : 'silent' }), REQUEST_FOR);
  }

  /** The person gave up. */
  stop(): void {
    if (this.won && !this.over) void this.won.one.line?.say({ w: 'no', why: 'ended' });
    this.finish({ ok: false, why: 'stopped' });
  }

  /** A `take` under the root this began on, from whomever. */
  heard({ q, ak }: Take): void {
    if (this.over || this.won || !this.reply || q !== this.q) return;
    if (this.takes.has(ak) || [...this.takes.values()].filter((one) => one.state !== 'over').length >= MOST_TAKES) return;
    const { want, kind, place } = this.spec;
    const one = { talk: { q: Uint8Array.from(q.match(/../g)!, (two) => parseInt(two, 16)), rk: this.reply.pub, ak: readB64u(ak, 32)!, kind, want, place }, ak, state: 'open', cancel: () => {} } as unknown as One;
    this.takes.set(ak, one);
    this.wait(one);
    void this.open(one).catch(() => this.drop(one));
  }

  private async open(one: One): Promise<void> {
    one.scalar = await this.tools.fresh.x25519();
    one.y = await pointOf(this.spec.secret, one.talk, one.scalar);
    const meeting = await talkRoot(this.reply!.privateKey, one.talk.ak, one.talk.q, this.spec.began);
    if (this.over || this.won || one.state === 'over') return;
    one.line = this.carrier.talk(meeting, (word) => this.word(one, word).catch(() => this.drop(one)), () => this.wait(one));
    void one.line.say({ w: 'point', y: b64url(one.y) });
  }

  private async word(one: One, word: Word): Promise<void> {
    if (this.over || one.state === 'over') return;
    const won = this.won?.one === one;
    if (word.w === 'who' && one.state === 'open') { one.state = 'reading'; one.cancel(); await this.who(one, word); }
    if (word.w === 'no') { if (won) this.finish({ ok: false, why: word.why === 'wrong' ? 'broken' : word.why }); else if (one.state === 'open') this.drop(one); }
    if (word.w === 'done' && won && !this.keeping) await this.done(word);
  }

  private async who(one: One, who: Who): Promise<void> {
    const { want, sought, removed } = this.spec;
    const taker: Taker = { id: who.id, key: who.key };
    if (await checkWho(who, { q: this.q, rk: this.rk, ak: one.ak, want, sought }, this.tools.verify) || removed?.(taker)) { this.drop(one); return; }
    const session = await concludeOf(one.talk, one.scalar, one.y!, readB64u(who.y, 32)!, 'asker', taker).catch(() => undefined);
    if (this.over || this.won) return;
    if (!session || !proofHolds(session.takerProof, who.proof)) { this.miss(one); return; }
    this.won = { one, taker, session };
    for (const other of this.takes.values()) if (other !== one) this.drop(other);
    this.spec.found?.(taker);
    await this.mine(one, taker, session);
  }

  private miss(one: One): void {
    this.wrongs++;
    one.state = 'over';
    const { line } = one;
    void line!.say({ w: 'no', why: 'wrong' }).finally(() => line!.close());
    if (this.wrongs >= TRIES) this.finish({ ok: false, why: 'wrong' });
    else this.spec.wrong?.(TRIES - this.wrongs);
  }

  private async mine(one: One, taker: Taker, session: Session): Promise<void> {
    const { want, me, about } = this.spec;
    try {
      const sig = await me.sign(signedText('mine', this.q, this.rk, one.ak, b64url(one.y!)));
      const joinSig = want === 'device' ? await (this.spec.join?.(taker, session.join) ?? me.sign(joinText(taker.id, taker.key, me.key, session.join))) : undefined;
      const mine: Mine = { w: 'mine', proof: b64url(session.askerProof), key: me.key, sig, ...(joinSig ? { joinSig } : {}), ...about };
      // Said again until `done`: the taker gives the same answer to the same key, also when its first one got lost.
      const again = (): void => { if (!this.over && !this.keeping) void one.line!.say(mine).then(() => { if (!this.over) this.later(again, 2 * PIECE_WITHIN); }); };
      again();
    } catch { this.finish({ ok: false, why: 'broken' }); }
  }

  private async done(done: Done): Promise<void> {
    this.keeping = true;
    const { one, taker, session } = this.won!;
    const { want, me, about } = this.spec;
    if (checkDone(done, { want, taker, me: me.key, ...(about.id ? { myId: about.id } : {}), join: session.join }, this.tools.verify)) { this.finish({ ok: false, why: 'broken' }); return; }
    try {
      const back = await this.spec.keep(done, { taker, session, q: one.talk.q });
      if (back) void one.line!.say(back);
      this.finish({ ok: true, taker });
    } catch { this.finish({ ok: false, why: 'broken' }); }
  }

  /** From here on a piece must come within 15 s, until `who` is there. */
  private wait(one: One): void {
    if (one.state !== 'open') return;
    one.cancel();
    one.cancel = this.later(() => this.drop(one), PIECE_WITHIN);
  }
  private drop(one: One): void {
    if (one.state === 'over' || this.won?.one === one) return;
    one.state = 'over';
    one.cancel();
    one.line?.close();
  }

  private later(run: () => void, ms: number): () => void {
    const timer = this.tools.timers.set(() => { this.timers.delete(timer); run(); }, ms);
    this.timers.add(timer);
    return () => { this.timers.delete(timer); this.tools.timers.clear(timer); };
  }
  private finish(end: AskerEnd): void {
    if (this.over) return;
    this.over = true;
    for (const timer of this.timers) this.tools.timers.clear(timer);
    this.timers.clear();
    for (const one of this.takes.values()) this.drop(one);
    const line = this.won?.one.line;
    if (line) this.tools.timers.set(() => line.close(), LINGER);
    this.resolve(end);
  }
}
