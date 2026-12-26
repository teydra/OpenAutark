// How the cases of person-join.ts are played: the PC's own code on one side, on the other a stand-in that says what the case tells
// it, in real sealed words. Chance and time are held still, and all that the code says, shows and does is written down.
// Owns: the play, the other side's end of an exchange, the spelling of a step. Never: a case; a rule of joining.

import { createHash } from 'node:crypto';
import { Talk } from '../../src/runtime/devices/rendezvous/talk.ts';
import { CounterCipher, newBox, openJson, sealJson, type Box, type Cipher } from '../../src/shared/link/index.ts';
import type { Clock } from '../../src/runtime/contracts.ts';
import type { Guards } from './person-line-base.ts';
import { BEGIN, fpOf, known, nameOf } from './person-line-base.ts';
import { counted, settle } from './person-line-links.ts';
import { withChance } from './fixed-chance.ts';
import { fixedFresh } from './proof.ts';
import { fakeTimers } from '../unit/person/timers.ts';

export type Word = Record<string, unknown>;
export const MIN = 60_000;
export const BEGIN_AT = BEGIN;
export const sha = (text: string): Buffer => createHash('sha256').update(`autark joining test: ${text}`).digest();
export const hexOf = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

/** The X25519 key each device of the file has signed for its session. */
const boxes = new Map<string, { seed: string; pub: string }>();
export async function boxOf(name: string): Promise<Box> {
  const seed = sha(`box ${name}`);
  const box = await newBox(fixedFresh(seed));
  boxes.set(name, { seed: hexOf(seed), pub: box.pub });
  return box;
}
export const boxesOfFile = (): Record<string, { seed: string; pub: string }> => Object.fromEntries([...boxes].sort(([a], [b]) => (a < b ? -1 : 1)));

export const personOf = async (name: string, root: string): Promise<{ root: string; devices: Array<{ fp: string; pub: string; box: string; links: [] }> }> => {
  const one = known(name);
  return { root: known(root).pub, devices: [{ fp: fpOf(one), pub: one.pub, box: (await boxOf(name)).pub, links: [] }] };
};

export interface Seen { name: string; guards?: Guards; exact?: true }
/** What was drawn for one device, in its order. */
interface Drawn { request?: string; x25519?: string[]; r?: string[] }

/** One case while it runs. */
export class Play {
  readonly time = fakeTimers(BEGIN);
  /** By how much the device's clock is off, in ms. Its timers do not care. */
  off = 0;
  readonly clock = { now: () => this.time.at + this.off } as Clock;
  readonly steps: object[] = [];
  readonly exact: boolean;
  /** What was drawn for whom, in its order. */
  readonly draws: Record<string, Drawn> = {};
  readonly #label: string;
  /** For whom something is drawn at the moment. */
  whom = '';
  #to = new Map<string, object[]>();
  #more: Record<string, unknown> = {};
  #state: string | undefined;
  #wrong: Error | undefined;
  /** What the screen may know now, and how a step calls it. */
  look: () => object | undefined = () => undefined;
  shows = 'screen';

  constructor(exact: boolean, label: string) { this.exact = exact; this.#label = label; }

  /** What the old device `whom` draws for its next talk. */
  drawsR(whom: string): Buffer {
    const list = (this.draws[whom] ??= {}).r ??= [];
    const r = sha(`${this.#label}, r ${whom} ${list.length}`);
    list.push(hexOf(r));
    return r;
  }

  says(name: string, line: object): void { const list = this.#to.get(name) ?? []; this.#to.set(name, [...list, line]); }
  tells(more: Record<string, unknown>): void { Object.assign(this.#more, more); }
  /** The digits typed came to this. Two of them in one step stand there as a list. */
  entered(is: object): void {
    const before = this.#more.entered as object | object[] | undefined;
    this.#more.entered = before === undefined ? is : [before, is].flat();
  }
  /** The code under test warned of something: then the case is made wrong, for none of them is about that. */
  warned(of: unknown): void { this.#wrong ??= new Error(`the code warned: ${JSON.stringify(of)}`); }

  #write(given?: object): void {
    if (this.#wrong) throw this.#wrong;
    const state = this.look();
    const text = JSON.stringify(state);
    const more = { ...this.#more, ...(text === this.#state ? {} : { [this.shows]: state ?? null }) };
    const to = Object.fromEntries([...this.#to].sort(([a], [b]) => (a < b ? -1 : 1)));
    const out = { ...(this.#to.size ? { to } : {}), ...more };
    this.#state = text;
    this.#to = new Map();
    this.#more = {};
    if (given || Object.keys(out).length) this.steps.push({ at: this.time.at - BEGIN, ...given, ...(Object.keys(out).length ? { out } : {}) });
  }

  /** Lets the time pass until `at`. What happens on the way is a step of its own. */
  async pass(at: number): Promise<void> {
    const end = BEGIN + at;
    for (await settle(); this.time.step(end);) { await settle(); this.#write(); }
    this.time.at = end;
  }

  /** At `at` this happens; `work` may add to how the step is written. */
  async act(at: number, given: object, work: () => Promise<object | void> | object | void): Promise<void> {
    await this.pass(at);
    const more = await work();
    await settle();
    this.#write({ ...given, ...(more ?? {}) });
  }
}

/** The end of an exchange that the case speaks for. */
export class Wire {
  readonly talk: Talk;
  readonly name: string;
  cipher: Cipher | undefined;
  over = false;
  readonly #play: Play;
  #queue: Promise<unknown> = Promise.resolve();

  /** `heard`: a word of the code under test, opened; it comes before the next one is opened. */
  constructor(play: Play, name: string, heard: (word: Word) => Promise<void> | void) {
    this.#play = play;
    this.name = name;
    this.talk = new Talk({
      say: (c) => {
        const line: Record<string, unknown> = {};
        play.says(name, line);
        this.#queue = this.#queue.then(async () => {
          const word = await openJson(this.cipher!, c) as Word;
          Object.assign(line, play.exact ? { text: JSON.stringify(word), c } : inWords(word));
          await heard(word);
        });
        this.#queue.catch((error: unknown) => { throw error; });
      },
      end: (code) => { this.over = true; play.says(name, { ends: code ?? null }); },
    });
  }

  /** The case says this word; how the step is written in an exact case. */
  async say(word: Word, broken = false): Promise<object> {
    await this.#queue;
    const text = JSON.stringify(word);
    let c = await sealJson(this.cipher!, word);
    if (broken) c = otherByte(c);
    this.talk.came(c);
    return this.#play.exact ? { text, c } : {};
  }
}

/** What ends an exchange: `{ ends: code }`, or `{}` for an end without a code. */
export interface Ends { ends?: string }
export const isEnd = (says: unknown): says is Ends => typeof says === 'object' && says !== null && ('ends' in says || Object.keys(says).length === 0);

/** One byte of a sealed word is another one. */
export function otherByte(c: string, at = 0): string {
  const bytes = Buffer.from(c, 'base64url');
  bytes[at]! ^= 1;
  return bytes.toString('base64url');
}

/** A word without what is drawn or worked out: that is another one on each run of a phone. */
export function inWords(word: Word): object {
  if (word.again) return { says: 'again', key: nameOf(String((word.again as Word).key)) };
  if (word.ask) return { says: 'ask', kind: word.kind, ...((word.ask as Word).mark ? { mark: true } : {}) };
  const { t, key, list } = word;
  return { says: t, ...(typeof key === 'string' ? { key: nameOf(key) } : {}), ...(t === 'gone' && Array.isArray(list) ? { entries: list.length } : {}) };
}

/** Plays one case with its chance held still. `label`: cases with the same one draw the same. */
export async function playing(label: string, { exact, digits, keys = [], values = 0 }: { exact?: true; digits?: string; keys?: string[]; values?: number }, work: (play: Play) => Promise<object>): Promise<object> {
  return counted(async () => {
    const play = new Play(exact === true, label);
    let drawn = values;
    const mine = (): Drawn => play.draws[play.whom] ??= {};
    return withChance({
      keys: keys.map((name) => known(name).seed),
      values: (size) => {
        if (size === 1) return Uint8Array.of(Number(digits));
        if (size === 32) return play.drawsR(play.whom);
        const request = requestOf(label, play.whom).subarray(0, size);
        mine().request = hexOf(request);
        return request;
      },
      bytes: (size) => valueOf(label, drawn++).subarray(0, size),
      boxes: () => {
        const list = mine().x25519 ??= [];
        const seed = scalarOf(label, play.whom, list.length);
        list.push(hexOf(seed));
        return seed;
      },
    }, () => work(play));
  });
}
export const requestOf = (label: string, whom: string): Buffer => sha(`${label}, request to ${whom}`).subarray(0, 16);
export const scalarOf = (label: string, whom: string, n: number): Buffer => sha(`${label}, X25519 ${whom} ${n}`);
/** The value in the n-th code the device shows. */
export const valueOf = (label: string, n: number): Buffer => sha(`${label}, code ${n}`).subarray(0, 16);

export { CounterCipher };
