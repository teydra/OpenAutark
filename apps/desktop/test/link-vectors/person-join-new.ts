// A case of joining, played as the new device: the PC's JoinRun with everything below it, and the older devices spoken for by the case.
// Owns: the new side's play. Never: a case; a rule of joining.

import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { askList } from '../../src/runtime/person/join/list-ask.ts';
import type { First, Found } from '../../src/runtime/person/join/request.ts';
import { JoinRun, type JoinRunDeps, type Target } from '../../src/runtime/person/join/run.ts';
import { goneOf } from '../../src/runtime/person/join/told.ts';
import { Tries } from '../../src/runtime/person/join/tries.ts';
import type { Speaker } from '../../src/runtime/person/index.ts';
import { PersonStore } from '../../src/runtime/person/store.ts';
import { answerTalk, hearAsk, openJson, type Box, type Cipher, type HeardAsk, type Proven } from '../../src/shared/link/index.ts';
import { longOf, personNumberOf, readScan, scanText, type Entry } from '../../src/shared/person/index.ts';
import { key, listOf, remove, said } from '../unit/person/people.ts';
import { seal } from '../unit/person/pcs.ts';
import { BEGIN_AT, boxOf, CounterCipher, hexOf, inWords, isEnd, personOf, playing, scalarOf, valueOf, Wire, type Ends, type Play, type Seen, type Word } from './person-join-base.ts';
import { device, fpOf, known, nameOf, numbersOf } from './person-line-base.ts';
import { settle } from './person-line-links.ts';
import { fixedFresh } from './proof.ts';

/** The end of the older device `name` in one talk. It draws no X25519 key for it. */
const olderEnd = async (play: Play, name: string, box: Box, e: string): Promise<Cipher> => (await answerTalk(box, e, fixedFresh(new Uint8Array(32), play.drawsR(`${name} old`))))!;

export const NEW_CARD = { name: 'New phone', kind: 'phone' } as const;
export const cardOfOld = (name: string): { name: string; kind: 'pc' } => ({ name: `Laptop ${name}`, kind: 'pc' });

export interface Setting extends Seen {
  /** Cases with the same label draw the same. */
  label?: string;
  /** What the older devices hold when the case begins, in the letters of people.ts. */
  inside?: string;
  digits?: string;
  /** The keys the new device draws, one for each request. */
  keys?: string[];
  /** The new side searches at the server itself; the old side is not at the server when the case begins. */
  later?: true;
}
const numberOfRoot = async (root: string): Promise<string> => personNumberOf(await longOf(known(root).pub));

/** An older device in one exchange. */
interface Old { wire: Wire; root: string; asked?: unknown; heard?: HeardAsk; finish?(end: unknown): Promise<Proven>; proven?: Proven; join?: Word; gone?: string }
type Server = 'answers' | 'waits' | 'offline' | { code: string; wait?: number };
export type Says = 'here' | 'declined' | { answer: string } | { gone: string; about?: string } | { list: 'whole' | 'without the new device' } | 'notice' | 'unknown' | { word: Word; broken?: true } | Ends;

/** One answer of the server for several devices of one My ID. */
function together(ones: Found[]): Found | undefined {
  const [first] = ones;
  if (!first) return undefined;
  const same = ones.filter(({ person }) => person.root === first.person.root);
  return {
    person: { root: first.person.root, devices: same.flatMap(({ person }) => person.devices) },
    ask: (fp, words) => same.find(({ person }) => person.devices.some((one) => one.fp === fp))!.ask(fp, words),
  };
}

export class NewSide {
  readonly #play: Play;
  readonly #label: string;
  readonly #dir = mkdtempSync(path.join(os.tmpdir(), 'my-id-cases-'));
  readonly #olds = new Map<string, Old>();
  readonly #stands = new Map<string, () => void>();
  /** What the older devices hold by now. */
  #list: Entry[];
  #speaker!: Speaker;
  #run!: JoinRun;
  /** It asks the server itself, and the case says whom that names (the group `later`). Else the case says who was found. */
  readonly #searches: boolean;
  #searched = false;
  #found: ((found: Found) => void) | undefined;
  /** Whom the server has named so far: it names them again in every later search. */
  #named: Found[] = [];
  #all: (() => void) | undefined;
  #server: Server = 'answers';
  #answered: ((server: Server) => void) | undefined;
  #there: Array<[string, { refuses?: { code: string } }]> = [];
  /** The value in the code it scanned. */
  #value: Uint8Array | undefined;

  constructor(play: Play, label: string, list: Entry[], searches = false) { this.#play = play; this.#label = label; this.#list = list; this.#searches = searches; }

  async opens(): Promise<void> {
    const speaker = await new PersonStore({ dir: this.#dir, person: 'legacy', seal, clock: this.#play.clock }).speak();
    if (typeof speaker === 'string') throw new Error(`cannot speak: ${speaker}`);
    this.#speaker = speaker;
    const { time, clock } = this.#play;
    const run: JoinRun = this.#run = new JoinRun({
      clock, timers: time.timers, tries: new Tries(path.join(this.#dir, 'tries'), clock),
      log: { warn: (_: string, more: unknown) => this.#play.warned(more) } as unknown as JoinRunDeps['log'],
      card: () => NEW_CARD, speaker: async () => speaker,
      line: () => ({ ready: async () => this.#server !== 'offline', find: () => this.#find(), stop: () => {} }) as unknown as ReturnType<JoinRunDeps['line']>,
      near: async (_, found) => {
        if (run.bound) { for (const [name, how] of this.#there) found?.(await this.#foundOf(name, how)); return; }
        if (this.#found || this.#searches) return; // a later search: a case says itself whom the own network brings
        this.#found = found;
        await new Promise<void>((resolve) => { this.#all = resolve; });
      },
      leave: async () => this.#play.tells({ leaves: true }),
      came: ({ root, by, card }) => this.#play.tells({ in: { root: nameOf(root), by: nameOf(by), ...(card ? { card } : {}) } }),
      idle: () => {}, changed: () => {},
    });
    this.#play.look = () => {
      const state = run.state();
      if (!state) return undefined;
      const { until, again, ...more } = state;
      return { ...more, ...(until === undefined ? {} : { until: until - BEGIN_AT }), ...(again === undefined ? {} : { again: again - BEGIN_AT }) };
    };
  }
  ends(): void { this.#run.stop(); this.#speaker.release(); rmSync(this.#dir, { recursive: true, force: true, maxRetries: 5 }); }

  async #find(): Promise<Found | undefined> {
    const list = this.#run.bound; // it is in and wants the list: near says whom it asks for that
    const first = !this.#searched;
    this.#searched = true;
    if (this.#searches && !list) this.#play.tells({ searches: true });
    const server = this.#server === 'waits' ? await new Promise<Server>((resolve) => { this.#answered = resolve; }) : this.#server;
    if (typeof server === 'object') throw Object.assign(new Error('no'), { details: server });
    if (server === 'offline') throw new Error('no');
    if (list) return undefined;
    if (!this.#searches) return first ? undefined : together(this.#named);
    const there: Found[] = [];
    for (const [name, how] of this.#there) there.push(await this.#foundOf(name, how));
    return together(there);
  }
  /** A new run finds everybody anew. */
  #anew(): void { this.#searched = false; this.#found = undefined; this.#named = []; }

  async #foundOf(name: string, { root = 'R', refuses, later, near }: { root?: string; refuses?: object; later?: true; near?: true } = {}): Promise<Found> {
    const box = await boxOf(name);
    const play = this.#play;
    play.whom = name;
    return {
      person: await personOf(name, root) as Found['person'],
      ...(near ? { near } : {}),
      ask: async (_, { e, c, scanned }: First) => {
        const old: Old = { root, wire: new Wire(play, name, (word) => this.#heard(old, word)) };
        old.wire.cipher = await olderEnd(play, name, box, e);
        const word = await openJson(old.wire.cipher, c) as Word;
        play.says(name, { ...(scanned ? { scanned } : {}), ...(play.exact ? { e, text: JSON.stringify(word), c } : inWords(word)) });
        if (word.ask) { old.asked = word.ask; old.heard = await hearAsk(word.ask, { root: known(root).pub, key: known(name).pub, ...(this.#value ? { scanned: this.#value } : {}) }, fixedFresh(scalarOf(this.#label, `${name} old`, 0))); }
        if (refuses) throw Object.assign(new Error('no'), { details: refuses });
        this.#olds.set(name, old);
        if (later) await new Promise<void>((resolve) => { this.#stands.set(name, resolve); });
        return old.wire.talk;
      },
    };
  }

  async #heard(old: Old, word: Word): Promise<void> {
    if (word.t === 'end' && old.finish) {
      old.proven = await old.finish(word.end);
      old.wire.cipher = new CounterCipher(old.proven.send, old.proven.receive);
    }
    if (word.t === 'join') old.join = word;
    if (word.t === 'gone') old.gone = String(word.key);
  }

  // ---------------------------------------------------------------- what a case can let happen

  /** The person asks: with the number of `root`, or with the code device `code` shows. */
  start(at: number, to: { number: string } | { code: string; root?: string }, server: Server = 'answers'): Promise<void> {
    return this.#play.act(at, {}, async () => {
      this.#server = server;
      this.#anew();
      const given = server === 'answers' ? {} : { server };
      let target: Target;
      this.#value = 'code' in to ? valueOf(this.#label, 0) : undefined;
      if ('number' in to) target = { number: await numberOfRoot(to.number) };
      else target = { code: readScan(scanText({ number: await numberOfRoot(to.root ?? 'R'), device: fpOf(known(to.code)), value: valueOf(this.#label, 0), at: [] }))! };
      await this.#run.start(target);
      return { start: 'code' in target ? { scan: scanText(target.code) } : target, ...given };
    });
  }
  /** "New numbers" for the same My ID. */
  again(at: number): Promise<void> { return this.#play.act(at, { again: true }, () => { this.#anew(); return this.#run.again(); }); }
  /** Only the time passes. */
  after(at: number): Promise<void> { return this.#play.pass(at); }
  /** The clock of the device is set to another time, `by` ms away. */
  sets(at: number, by: number): Promise<void> { return this.#play.act(at, { clock: by }, () => { this.#play.off += by; }); }
  cancel(at: number): Promise<void> { return this.#play.act(at, { cancel: true }, () => this.#run.cancel()); }
  /** The server says who has the number, or why not. */
  server(at: number, server: Server): Promise<void> { return this.#play.act(at, { server }, () => { this.#server = server; this.#answered?.(server); }); }
  /** A device of that number is there; `near`: on the own network, else at the server. */
  finds(at: number, name: string, { root = 'R', refuses, later, near }: { root?: string; refuses?: { code: string; wait?: number }; later?: true; near?: true } = {}): Promise<void> {
    return this.#play.act(at, { finds: name, ...(root === 'R' ? {} : { root }), ...(refuses ? { refuses } : {}), ...(later ? { later } : {}), ...(near ? { near } : {}) }, async () => {
      const found = await this.#foundOf(name, { root, ...(refuses ? { refuses } : {}), ...(later ? { later } : {}), ...(near ? { near } : {}) });
      if (!near) this.#named.push(found);
      this.#found!(found);
    });
  }
  /** The request that was on its way lies with that device now. */
  stands(at: number, name: string): Promise<void> { return this.#play.act(at, { stands: name }, () => this.#stands.get(name)!()); }
  /** Nobody else is expected to answer for the number. */
  all(at: number): Promise<void> { return this.#play.act(at, { all: true }, () => this.#all!()); }
  /** Who is there from now on when it asks for the list, or searches itself. `refuses`: a question to them does not get through. */
  there(at: number, names: string[], how: { refuses?: { code: string } } = {}): Promise<void> { return this.#play.act(at, { there: names, ...how }, () => { this.#there = names.map((name) => [name, how]); }); }
  /** The app is closed and opened again; what it had written down is all it has. */
  restart(at: number): Promise<void> { return this.#play.act(at, { restart: true }, async () => { this.#run.stop(); this.#speaker.release(); await settle(); await this.opens(); }); }
  /** It goes on with what is written down. */
  resume(at: number, name: string, by: string): Promise<void> {
    return this.#play.act(at, { resume: { key: name, root: 'R', by } }, () => this.#run.resume({ key: known(name).pub, root: known('R').pub, by: known(by).pub }));
  }

  /** An older device says something, or ends the exchange. */
  from(at: number, name: string, says: Says): Promise<void> {
    return this.#play.act(at, { from: name }, async () => {
      const old = this.#olds.get(name)!;
      if (isEnd(says)) { old.wire.talk.ended(says.ends); return { ends: says.ends ?? null }; }
      const { t, word, ...more } = await this.#wordOf(old, name, says);
      const broken = typeof says === 'object' && 'broken' in says;
      return { says: t, ...more, ...(broken ? { broken } : {}), ...await old.wire.say(word as Word, broken) };
    });
  }

  async #wordOf(old: Old, name: string, says: Exclude<Says, Ends>): Promise<{ t: string; word: Word; [more: string]: unknown }> {
    if (says === 'here' || says === 'declined' || says === 'unknown') return { t: says, word: { t: says } };
    if (says === 'notice') return { t: says, word: { t: says, ...await this.#given(name) } };
    if ('word' in says) return { t: String(says.word.t), ...(this.#play.exact ? {} : { whole: says.word }), word: says.word };
    if ('answer' in says) {
      (this.#play.draws[`${name} old`] ??= {}).x25519 = [hexOf(scalarOf(this.#label, `${name} old`, 0))];
      const { answer, finish } = await old.heard!.answer(says.answer);
      old.finish = finish;
      return { t: 'answer', digits: says.answer, word: { t: 'answer', answer } };
    }
    if ('gone' in says) {
      const about = says.about === undefined ? old.gone! : known(says.about).pub;
      const list = goneOf(listOf(said(says.gone)), about);
      return { t: 'gone', list: numbersOf(list), word: { t: 'gone', list } };
    }
    if (says.list !== 'whole') {
      const list = this.#list.filter((entry) => !('key' in entry) || entry.key !== this.#key());
      return { t: 'list', list: numbersOf(list), word: { t: 'list', list, card: cardOfOld(name) } };
    }
    if (old.join && old.proven) await this.#letIn(name, old);
    return { t: 'list', word: { t: 'list', ...await this.#given(name), card: cardOfOld(name) } };
  }

  /** The device `name` lets the new one in, as its word asks it to. */
  async letIn(at: number, name: string): Promise<void> { await this.#play.act(at, { lets: name }, () => this.#letIn(name, this.#olds.get(name)!)); }
  async #letIn(name: string, old: Old): Promise<void> {
    const one = await device(key(name), this.#list, this.#play.clock);
    try {
      const { peer, join } = old.proven!;
      if (this.#list.some((entry) => entry.t === 'add' && entry.key === peer)) return;
      const is = one.speaker.letIn({ key: peer, join, sig: String(old.join!.sig) });
      if (typeof is !== 'object') throw new Error(`${name} did not let it in`);
      this.#list = [...this.#list, is as Entry];
    } finally { one.end(); }
  }
  /** What `name` answers a device with the new key. */
  async #given(name: string): Promise<object> {
    const one = await device(key(name), this.#list, this.#play.clock);
    try { return one.speaker.give(this.#key())!; } finally { one.end(); }
  }
  #key(): string { return [...this.#olds.values()].map((old) => (old.asked as Word | undefined)?.key ?? old.proven?.peer).filter((one) => one !== undefined).at(-1) as string ?? this.lastKey; }
  /** For a case that begins with a word that is out already. */
  lastKey = known('K').pub;
  /** The device `by` removes the new one again. */
  removed(at: number, by: string): Promise<void> {
    return this.#play.act(at, { removes: 'K', by }, () => { this.#list = [...this.#list, remove(known('R'), known(by), [known('K')])]; });
  }
}

/** One case on the new side. */
export function asNew({ name, guards, exact, label = name, inside = 'R:A', digits = '47', keys = ['K'], later }: Setting, work: (side: NewSide) => Promise<void>): Promise<object> {
  for (const one of keys) known(one);
  return playing(label, { ...(exact ? { exact } : {}), digits, keys }, async (play) => {
    const list = said(inside);
    const side = new NewSide(play, label, list, later);
    await side.opens();
    try {
      await work(side);
      await settle();
    } finally { side.ends(); }
    return { name, ...(guards ? { guards } : {}), side: 'new', inside: numbersOf(list), digits, keys, ...(play.exact ? { draws: play.draws } : {}), steps: play.steps };
  });
}

/** A device that is in and was let in while `to` was off: it asks `to` for the list and shows its way. */
export function asIn({ name, guards, exact, label = name, inside = 'R:A A+B B+C' }: Setting, { me, to }: { me: string; to: string }, answers: (say: (at: number, says: 'unknown' | 'list' | 'notice' | Ends, list?: string) => Promise<void>) => Promise<void>): Promise<object> {
  return playing(label, { ...(exact ? { exact } : {}) }, async (play) => {
    const one = await device(known(me), said(inside), play.clock);
    play.whom = to;
    const box = await boxOf(to);
    const wire = new Wire(play, to, () => {});
    const found: Found = {
      person: await personOf(to, 'R') as Found['person'],
      ask: async (_, { e, c }) => {
        wire.cipher = await olderEnd(play, to, box, e);
        const word = await openJson(wire.cipher, c) as Word;
        play.says(to, play.exact ? { e, text: JSON.stringify(word), c } : inWords(word));
        return wire.talk;
      },
    };
    try {
      await play.act(0, { asks: to }, () => {
        void askList({ found, pub: known(to).pub, kind: 'pc', key: known(me).pub, sign: (data) => one.speaker.sign(data, 'now'), timers: play.time.timers, way: one.speaker.way()! })
          .then((answer) => play.tells({ is: answer.is }));
      });
      await answers((at, says, list = inside) => play.act(at, { from: to }, async () => {
        if (typeof says === 'object') { wire.talk.ended(says.ends); return { ends: says.ends ?? null }; }
        const other = says === 'unknown' ? undefined : await device(known(to), said(list), play.clock);
        const word: Word = { t: says, ...(other ? other.speaker.give(known(me).pub) : {}), ...(says === 'list' ? { card: cardOfOld(to) } : {}) };
        other?.end();
        return { says, ...await wire.say(word) };
      }));
    } finally { one.end(); }
    return { name, ...(guards ? { guards } : {}), side: 'in', me, inside: numbersOf(said(inside)), ...(play.exact ? { draws: play.draws } : {}), steps: play.steps };
  });
}
