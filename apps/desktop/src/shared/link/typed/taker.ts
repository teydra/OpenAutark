// The side that lets somebody in (29.12.2026). One Taker is one request it has heard; with a QR code or a join code it goes on at
// once, with four digits only once a person has typed them. Until then nothing leaves, so nobody learns that this device is there.
//   const taker = new Taker(tools, carrier, spec);
//   if (!(await taker.take(digitsSecret(typed)))) ...   // did not match, or nothing came back: ask again while `left` > 0
//   const end = await taker.end;
// Every `take` is a guess for whoever answers it, so each one without a right `mine` counts, and the third ends the request.
// `admit` runs once, after every check; the same device with the right proof gets its answer again until the time is over.
// Owns: the taker's steps, their order and times. Never: bytes (proof.ts), sockets, screens, who may let whom in.

import { b64url, fromB64url, type Bytes } from '../../bytes.ts';
import type { Ephemeral } from '../crypto.ts';
import { readB64u, type Ask, type FriendNote, type Plain, type Take, type Word } from '../find/messages.ts';
import { talkRoot, type Meeting } from '../find/roots.ts';
import { checkMine, concludeOf, noteHolds, pointOf, signedText, type Done, type Mine, type Session, type Talk, type Taker as Named } from './proof.ts';
import { LINGER, REQUEST_FOR, TAKE_AGAIN, TAKE_FOR, TRIES, type Carrier, type Line, type Self, type Tools } from './rules.ts';

export interface TakerSpec {
  ask: Ask;
  /** The nine digits, `qr` or `code`, and the root that belongs to it. */
  place: string; began: Meeting;
  me: Self;
  /** R or the company key, and what leads from it to this device's key. */
  id: string; chain: Plain[];
  /** Lets the device or person in, or says why not. Called once. */
  admit(mine: Mine, on: { taker: Named; session: Session; q: Bytes }): Promise<Omit<Done, 'w'> | 'declined' | 'busy' | 'ended'>;
  /** The friend's note came back and holds. */
  back?(note: FriendNote): void;
  lasts?: number;
}
export type TakerEnd = { ok: true; key: string } | { ok: false; why: 'wrong' | 'late' | 'declined' | 'busy' | 'ended' | 'stopped' };

interface Try { talk: Talk; ak: string; scalar: Ephemeral; line: Line; askerY?: string; session?: Session; pointed: boolean; over: boolean; cancel(): void; done(right: boolean): void }

export class Taker {
  readonly end: Promise<TakerEnd>;
  /** Tries that are left. */
  left = TRIES;
  /** Whose proof was right: from then on the request no longer needs its `ask`. */
  key: string | undefined;
  private readonly tools: Tools;
  private readonly carrier: Carrier;
  private readonly spec: TakerSpec;
  private now: Try | undefined;
  private starting = false;
  private answer: Done | undefined;
  private over = false;
  private resolve!: (end: TakerEnd) => void;
  private readonly timers = new Set<unknown>();

  constructor(tools: Tools, carrier: Carrier, spec: TakerSpec) {
    this.tools = tools;
    this.carrier = carrier;
    this.spec = spec;
    this.end = new Promise((resolve) => { this.resolve = resolve; });
    this.later(() => { this.finish({ ok: false, why: 'late' }); this.now?.line.close(); }, spec.lasts ?? REQUEST_FOR);
  }

  /** One try with this secret; true once a right proof came back. While one runs, another is not begun. */
  async take(secret: Bytes): Promise<boolean> {
    if (this.over || this.key || this.starting || (this.now && !this.now.over)) return false;
    this.starting = true;
    try { return await (await this.begin(secret)); } catch { this.finish({ ok: false, why: 'ended' }); return false; } finally { this.starting = false; }
  }
  private async begin(secret: Bytes): Promise<boolean> {
    const { ask: { q, rk, kind, want }, place, began } = this.spec;
    const { fresh } = this.tools;
    const [reply, scalar] = [await fresh.x25519(), await fresh.x25519()];
    const talk: Talk = { q: Uint8Array.from(q.match(/../g)!, (two) => parseInt(two, 16)), rk: readB64u(rk, 32)!, ak: reply.pub, kind, want, place };
    const meeting = await talkRoot(reply.privateKey, talk.rk, talk.q, began);
    if (this.over) return false;
    return new Promise<boolean>((done) => {
      const one = { talk, ak: b64url(reply.pub), scalar, pointed: false, over: false, cancel: () => {}, done } as unknown as Try;
      this.now = one;
      one.line = this.carrier.talk(meeting, (word) => this.word(one, word, secret), () => this.wait(one));
      const take: Take = { t: 'take', q, ak: one.ak };
      const again = (at: number): void => {
        if (one.pointed || one.over || this.over) return;
        this.carrier.send(take);
        if (at < TAKE_AGAIN.length) this.later(() => again(at + 1), TAKE_AGAIN[at]! - (TAKE_AGAIN[at - 1] ?? 0));
      };
      again(0);
      this.wait(one);
    });
  }

  /** The person said no, or the request left the screen. Before a right proof nothing goes out. */
  stop(): void {
    if (this.over) return;
    if (this.key) void this.now!.line.say({ w: 'no', why: 'ended' });
    this.finish({ ok: false, why: 'stopped' });
  }

  private async word(one: Try, word: Word, secret: Bytes): Promise<void> {
    if (one.over) return;
    if (word.w === 'point' && !one.pointed) { one.pointed = true; await this.who(one, word.y, secret); }
    if (word.w === 'mine' && one.session) await this.mine(one, word);
    if (word.w === 'no' && !this.answer) { if (word.why === 'wrong' && !this.key) this.miss(one); else this.finish({ ok: false, why: 'ended' }); }
    if (word.w === 'done' && this.answer?.note && noteHolds(word.note, this.answer.note.them, this.spec.id, this.key!, this.tools.verify)) this.spec.back?.(word.note!);
  }

  private async who(one: Try, askerY: string, secret: Bytes): Promise<void> {
    const { ask: { q, rk }, me, id, chain } = this.spec;
    const y = await pointOf(secret, one.talk, one.scalar);
    const session = await concludeOf(one.talk, one.scalar, fromB64url(askerY), y, 'taker', { id, key: me.key }).catch(() => undefined);
    if (one.over || this.over) return;
    if (!session) { this.refuse(one); return; }
    const sig = await me.sign(signedText('who', q, rk, one.ak, b64url(y)));
    if (one.over || this.over) return;
    one.askerY = askerY;
    one.session = session;
    void one.line.say({ w: 'who', y: b64url(y), proof: b64url(session.takerProof), id, key: me.key, sig, chain });
  }

  private async mine(one: Try, mine: Mine): Promise<void> {
    const { ask: { q, rk, want }, me, id, admit } = this.spec;
    const taker: Named = { id, key: me.key };
    const session = one.session!;
    const no = checkMine(mine, { q, rk, ak: one.ak, want, y: one.askerY!, taker, session }, this.tools.verify);
    if (this.key) { if (!no && mine.key === this.key && this.answer) void one.line.say(this.answer); return; }
    if (this.over) return;
    if (no === 'proof') { this.refuse(one); return; }
    if (no) { void one.line.say({ w: 'no', why: 'ended' }); this.finish({ ok: false, why: 'ended' }); return; }
    this.key = mine.key;
    one.cancel();
    one.done(true);
    // Not awaited: a person may have to accept first, and the asker should know that its word came.
    void admit(mine, { taker, session, q: one.talk.q }).catch(() => 'ended' as const).then((said) => {
      if (this.over) return;
      if (typeof said === 'string') { void one.line.say({ w: 'no', why: said }); this.finish({ ok: false, why: said }); return; }
      this.answer = { w: 'done', ...said };
      void one.line.say(this.answer);
      this.finish({ ok: true, key: mine.key });
    });
  }

  private refuse(one: Try): void { void one.line.say({ w: 'no', why: 'wrong' }); this.miss(one); }
  private miss(one: Try): void {
    if (one.over) return;
    one.over = true;
    one.cancel();
    this.tools.timers.set(() => one.line.close(), LINGER);
    this.left--;
    if (!this.left) this.finish({ ok: false, why: 'wrong' });
    one.done(false);
  }

  private wait(one: Try): void {
    if (one.over || this.key) return;
    one.cancel();
    one.cancel = this.later(() => this.miss(one), TAKE_FOR);
  }
  private later(run: () => void, ms: number): () => void {
    const timer = this.tools.timers.set(() => { this.timers.delete(timer); run(); }, ms);
    this.timers.add(timer);
    return () => { this.timers.delete(timer); this.tools.timers.clear(timer); };
  }
  /** After a yes the line stands until the time is over, for a `done` that got lost. */
  private finish(end: TakerEnd): void {
    if (this.over) return;
    this.over = true;
    const one = this.now;
    if (!end.ok) {
      for (const timer of this.timers) this.tools.timers.clear(timer);
      this.timers.clear();
      if (one && !one.over) { one.over = true; one.done(false); this.tools.timers.set(() => one.line.close(), LINGER); }
    }
    this.resolve(end);
  }
}
