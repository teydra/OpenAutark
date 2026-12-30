// A case of joining, played as the device that is in: the PC's Desk with a record of its own, and the new devices spoken for by the case.
// Owns: the old side's play. Never: a case; a rule of joining.

import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Desk } from '../../src/runtime/person/join/desk.ts';
import { Reach } from '../../src/runtime/person/join/reach.ts';
import { Tries } from '../../src/runtime/person/join/tries.ts';
import { againText } from '../../src/runtime/person/join/words.ts';
import { DigitRequest, openTalk, sealJson, type Box, type Proven } from '../../src/shared/link/index.ts';
import { longOf, personNumberOf, scanText } from '../../src/shared/person/index.ts';
import { add, key as keyOf, said } from '../unit/person/people.ts';
import { BEGIN_AT, boxOf, CounterCipher, hexOf, isEnd, otherByte, playing, requestOf, scalarOf, sha, valueOf, Wire, type Ends, type Play, type Word } from './person-join-base.ts';
import { cardOfOld, NEW_CARD, type Setting } from './person-join-new.ts';
import { device, fpOf, known, nameOf, numbersOf, type Device } from './person-line-base.ts';
import { settle } from './person-line-links.ts';
import { fixedFresh } from './proof.ts';

type Asked = Awaited<ReturnType<DigitRequest['to']>>;
/** A new device in one exchange. */
interface New { wire: Wire; key: string; digits: string; eph: Buffer; asked?: Asked; kind: string; answer?: unknown; proven?: Proven }
export interface Asks { key?: string; digits?: string; kind?: string; address?: string; scan?: 'open' | 'old' | 'wrong'; v?: number; same?: string; bare?: true; broken?: true }
export type NewSays = 'end' | 'join' | { gone: string } | { way: string; of: string } | { word: Word } | Ends;

export class OldSide {
  readonly #play: Play;
  readonly #label: string;
  readonly #me: Device;
  readonly #box: Box;
  readonly #number: string;
  readonly #dir = mkdtempSync(path.join(os.tmpdir(), 'my-id-cases-'));
  readonly #news = new Map<string, New>();
  /** It comes to the server only in the case. Else it has been there for long. */
  readonly #later: boolean;
  #desk!: Desk;
  #reach: Reach | undefined;
  #codes = 0;

  constructor(play: Play, label: string, me: Device, box: Box, number: string, later = false) {
    this.#later = later;
    this.#play = play; this.#label = label; this.#me = me; this.#box = box; this.#number = number;
    play.shows = 'desk';
    this.opens();
  }

  opens(): void {
    const { time, clock } = this.#play;
    this.#reach = this.#later ? new Reach({ clock, timers: time.timers }) : undefined;
    const desk = this.#desk = new Desk({
      twins: { of: () => 'shown' }, reach: this.#reach ?? { is: 'there', from: 0, changed: () => {} },
      speaker: this.#me.speaker, store: this.#me.store, tries: new Tries(path.join(this.#dir, 'tries'), clock), clock, timers: time.timers,
      box: async () => this.#box, card: () => cardOfOld(this.#me.me.name), place: () => ({ number: this.#number, device: fpOf(this.#me.me), at: [] }),
      events: {
        changed: () => {}, ring: (kind) => this.#play.tells({ rings: kind }),
        came: (entry, card, kind) => this.#play.tells({ came: { key: nameOf(entry.key), kind, ...(card ? { card } : {}) } }),
        met: (key) => this.#play.tells({ met: nameOf(key) }),
      },
    });
    this.#play.look = () => { const state = desk.state(); return state && { ...state, until: state.until - BEGIN_AT }; };
  }
  ends(): void { this.#desk.stop(); this.#reach?.stop(); rmSync(this.#dir, { recursive: true, force: true, maxRetries: 5 }); }

  // ---------------------------------------------------------------- what a case can let happen

  /** A new device asks. `address`: it comes over the own network, from there. `same`: the request of another exchange, by another way. */
  asks(at: number, x: string, { key = 'K', digits = '47', kind = 'phone', address, scan, v = 1, same, bare, broken }: Asks = {}): Promise<void> {
    const play = this.#play;
    const name = this.#me.me.name;
    const whom = this.#whomOf(x, key);
    const first = same === undefined ? undefined : this.#news.get(same)!;
    const given = { asks: x, ...(same === undefined ? { key, digits, kind } : { same }), ...(address === undefined ? {} : { address }), ...(scan ? { scan } : {}), ...(v === 1 ? {} : { v }), ...(bare ? { bare } : {}), ...(broken ? { broken } : {}) };
    return play.act(at, given, async () => {
      const value = scan === 'wrong' ? sha('no code').subarray(0, 16) : valueOf(this.#label, scan === 'old' ? this.#codes - 2 : Math.max(0, this.#codes - 1));
      const [request, scalar, eph] = [requestOf(this.#label, whom), scalarOf(this.#label, whom, 0), scalarOf(this.#label, whom, 1)];
      const one: New = { wire: new Wire(play, x, (word) => { if (word.t === 'answer') one.answer = word.answer; }), key: first?.key ?? key, digits, eph, kind: first?.kind ?? kind };
      one.asked = first?.asked ?? await new DigitRequest({ digits, root: known('R').pub, key: known(key).pub, ...(scan ? { scanned: value } : {}) }, fixedFresh(scalar, request)).to(this.#me.me.pub);
      const { e, cipher } = await openTalk(this.#box.pub, fixedFresh(eph));
      play.draws[whom] = { request: hexOf(request), x25519: [hexOf(scalar), hexOf(eph)] };
      one.wire.cipher = cipher;
      this.#news.set(x, one);
      const word = { v, kind: one.kind, ...(bare ? {} : { ask: one.asked.ask }) };
      const sealed = await sealJson(cipher, word);
      const c = broken ? otherByte(sealed) : sealed;
      play.whom = `${name} old`;
      this.#desk.hear({ talk: one.wire.talk, e, c, ...(address === undefined ? {} : { address }) });
      return play.exact ? { e, text: JSON.stringify(word), c } : {};
    });
  }

  /** What it draws is told apart by whom it asks; the first key that asks draws as the new side of a talk does. */
  #whomOf(x: string, key: string): string {
    const { name } = this.#me.me;
    const [first] = this.#news.values();
    return !first || first.key === key ? name : `${name}, ${x}`;
  }

  /** A device that was let in asks for the list. `wrong`: it signs for another question. `twice`: with the first word of that exchange. */
  asksAgain(at: number, x: string, { key, kind = 'phone', wrong, twice }: { key: string; kind?: string; wrong?: true; twice?: string }): Promise<void> {
    const play = this.#play;
    const { name, pub } = this.#me.me;
    const whom = this.#whomOf(x, key);
    return play.act(at, { asks: x, again: key, ...(wrong ? { wrong } : {}), ...(twice === undefined ? {} : { twice }) }, async () => {
      const drawn = (play.draws[whom] ??= {}).x25519 ??= [];
      const eph = twice === undefined ? scalarOf(this.#label, whom, drawn.length) : this.#news.get(twice)!.eph;
      if (twice === undefined) drawn.push(hexOf(eph));
      const one: New = { wire: new Wire(play, x, () => {}), key, digits: '', eph, kind };
      const { e, cipher } = await openTalk(this.#box.pub, fixedFresh(eph));
      one.wire.cipher = cipher;
      this.#news.set(x, one);
      const own = known(key);
      const word = { v: 1, kind, again: { key: own.pub, sig: own.sign(againText(known('R').pub, pub, own.pub, wrong ? otherByte(e) : e)) } };
      const c = await sealJson(cipher, word);
      play.whom = `${name} old`;
      this.#desk.hear({ talk: one.wire.talk, e, c });
      return play.exact ? { e, text: JSON.stringify(word), c } : {};
    });
  }

  /** The person types two digits on this device. */
  enters(at: number, digits: string): Promise<void> {
    return this.#play.act(at, { enters: digits }, () => {
      void this.#desk.enter(digits).then(
        (is) => this.#play.entered('ok' in is ? { ...is, key: nameOf(is.key) } : is),
        (error: { code?: string }) => this.#play.entered({ error: error.code ?? 'unknown' }),
      );
    });
  }
  /** Only the time passes. */
  after(at: number): Promise<void> { return this.#play.pass(at); }
  declines(at: number): Promise<void> { return this.#play.act(at, { declines: true }, () => this.#desk.decline()); }
  /** The code goes onto the screen. */
  code(at: number): Promise<void> {
    return this.#play.act(at, { opens: true }, () => {
      const code = scanText(this.#desk.openCode());
      this.#codes++;
      this.#play.tells({ code: this.#play.exact ? code : this.#codes });
    });
  }
  codeCloses(at: number): Promise<void> { return this.#play.act(at, { closes: true }, () => this.#desk.codeClosed()); }
  /** The server had no place left for one more request. */
  full(at: number): Promise<void> { return this.#play.act(at, { full: true }, () => this.#desk.full()); }
  restart(at: number): Promise<void> { return this.#play.act(at, { restart: true }, async () => { this.#desk.stop(); this.#reach?.stop(); await settle(); this.opens(); }); }
  /** The server took this device for its number, or the connection to it is gone. */
  reached(at: number, is: boolean): Promise<void> { return this.#play.act(at, { reached: is }, () => this.#reach!.reached(is)); }
  /** Entries came from another of the person's devices. */
  learns(at: number, from: string, list: string): Promise<void> {
    const entries = said(list);
    return this.#play.act(at, { learns: numbersOf(entries) }, () => { this.#me.speaker.take(known(from).pub, entries); this.#desk.listed(); });
  }

  /** The new device goes on, or ends the exchange. `wrong`: a proof, or a word, that is not right. */
  from(at: number, x: string, says: NewSays, { wrong }: { wrong?: true } = {}): Promise<void> {
    return this.#play.act(at, { from: x }, async () => {
      const one = this.#news.get(x)!;
      if (isEnd(says)) { one.wire.talk.ended(says.ends); return { ends: says.ends ?? null }; }
      if (typeof says === 'object' && 'word' in says) return { says: says.word.t, word: says.word, ...await one.wire.say(says.word) };
      if (typeof says === 'object' && 'gone' in says) return { says: 'gone', key: says.gone, ...await one.wire.say({ t: 'gone', key: known(says.gone).pub }) };
      if (typeof says === 'object') {
        const list = said(says.way);
        const other = await device(known(says.of), list, this.#play.clock);
        const way = other.speaker.way()!;
        other.end();
        return { says: 'way', way: numbersOf(way), ...await one.wire.say({ t: 'way', way }) };
      }
      const given = { says, ...(wrong ? { wrong } : {}) };
      if (says === 'end') {
        if (wrong) return { ...given, ...await one.wire.say({ t: 'end', end: { proof: sha('no proof').toString('base64url') } }) };
        const { end, proven } = await one.asked!.check(one.answer);
        const more = await one.wire.say({ t: 'end', end });
        one.proven = proven;
        one.wire.cipher = new CounterCipher(proven.send, proven.receive);
        return { ...given, ...more };
      }
      const made = add(known('R'), this.#me.me, known(one.key), wrong ? sha('no join').subarray(0, 16).toString('base64url') : one.proven!.join);
      return { ...given, ...await one.wire.say({ t: 'join', sig: made.sig, card: NEW_CARD }) };
    });
  }
}

/** One case on the device `me` that is in. */
export function asOld({ name, guards, exact, label = name, inside = 'R:A', later }: Setting, work: (side: OldSide) => Promise<void>, me = 'A'): Promise<object> {
  return playing(label, { ...(exact ? { exact } : {}) }, async (play) => {
    const list = said(inside);
    const one = await device(known(me), list, play.clock);
    const side = new OldSide(play, label, one, await boxOf(me), await personNumberOf(await longOf(keyOf('R').pub)), later);
    try {
      await work(side);
      await settle();
    } finally { side.ends(); one.end(); }
    return { name, ...(guards ? { guards } : {}), side: 'old', me, inside: numbersOf(list), ...(play.exact ? { draws: play.draws } : {}), steps: play.steps };
  });
}
