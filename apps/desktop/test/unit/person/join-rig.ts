// Joining without a server and without waiting: the desk of a device that is in, asked by whoever the test makes up, and people
// who answer a new device without being one of its own. The words between them are the real ones; only the way is a pair of ears.

import assert from 'node:assert/strict';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { TestContext } from 'node:test';
import { answerTalk, CounterCipher, DigitRequest, hearAsk, newBox, openJson, openTalk, sealJson, type Box, type Proven } from '../../../src/shared/link/index.ts';
import { longOf, personNumberOf, type Entries } from '../../../src/shared/person/index.ts';
import type { Clock } from '../../../src/runtime/contracts.ts';
import { fingerprintOf, fromB64url } from '../../../src/runtime/devices/keys.ts';
import { Talk } from '../../../src/runtime/devices/rendezvous/talk.ts';
import { Desk, type DeskDeps } from '../../../src/runtime/person/join/desk.ts';
import type { First, Found } from '../../../src/runtime/person/join/request.ts';
import { SealedTalk, type Word } from '../../../src/runtime/person/join/sealed.ts';
import { Tries } from '../../../src/runtime/person/join/tries.ts';
import { againText, VERSION } from '../../../src/runtime/person/join/words.ts';
import type { SaidLine } from '../../../src/runtime/person/said.ts';
import { until } from './homes.ts';
import { pc, type Pc } from './pcs.ts';
import { fakeTimers, type FakeTimers } from './timers.ts';

/** Two ends of one exchange. */
export function talks(): [Talk, Talk] {
  const ends: Talk[] = [];
  const side = (other: number) => new Talk({ say: (word) => { setImmediate(() => ends[other]!.came(word)); }, end: (code) => { setImmediate(() => ends[other]!.ended(code)); } });
  ends.push(side(1), side(0));
  return [ends[0]!, ends[1]!];
}

/** Other digits than these. */
export const others = (digits: string, by = 1): string => String((Number(digits) + by) % 100).padStart(2, '0');
export const someKey = (): string => randomBytes(32).toString('base64url');
export const clockOf = (time: { now: () => number }): Clock => ({ now: time.now }) as Clock;

/** What one side of an exchange heard. */
export interface Heard { words: Word[]; over: boolean; code?: string }
function ear(talk: SealedTalk): Heard {
  const heard: Heard = { words: [], over: false };
  talk.hear({ word: (word) => { heard.words.push(word); }, end: (code) => { heard.over = true; if (code !== undefined) heard.code = code; } });
  return heard;
}
export const word = (heard: Heard, t: string): Promise<Word> => until(`the word ${t}`, () => heard.words.find((one) => one.t === t));
export const ended = async (heard: Heard): Promise<string | undefined> => { await until('its end', () => heard.over); return heard.code; };

export interface DeskRig {
  pc: Pc;
  desk: Desk;
  box: Box;
  time: FakeTimers;
  /** 'ring', 'came', 'met', in this order. */
  seen: string[];
  root: string;
  tries: Tries;
  /** As a new device finds this one, by the server or, with an address, on the own network. */
  found(address?: string): Found;
}

/** The desk of `one`, which speaks and is in a My ID. */
export async function deskOf(t: TestContext, one: Pc, time = fakeTimers(Date.UTC(2026, 11, 24)), kind: 'pc' | 'phone' = 'pc', reach: DeskDeps['reach'] = { is: 'there', from: 0, changed: () => {} }, twins: DeskDeps['twins'] = { of: () => 'shown' }): Promise<DeskRig> {
  one.now = time.now;
  const box = await newBox();
  const tries = new Tries(path.join(one.dir, 'tries'), clockOf(time));
  const seen: string[] = [];
  const { root, me } = one.store.look();
  const number = await personNumberOf(await longOf(root!));
  const fp = fingerprintOf(fromB64url(me!));
  const desk = new Desk({
    speaker: one.speaker, store: one.store, tries, reach, twins, clock: clockOf(time), timers: time.timers, box: async () => box,
    card: () => ({ name: path.basename(one.dir), kind }), place: () => ({ number, device: fp, at: [] }),
    events: { changed: () => {}, ring: () => seen.push('ring'), came: () => seen.push('came'), met: () => seen.push('met') },
  });
  t.after(() => desk.stop());
  return {
    pc: one, desk, box, time, seen, root: root!, tries,
    found: (address) => ({
      person: { root: root!, devices: [{ fp, pub: me!, box: box.pub, links: one.speaker.proof()!.links }] },
      ask: async (_fp, { e, c }) => { const [mine, theirs] = talks(); desk.hear({ talk: theirs, e, c, ...(address === undefined ? {} : { address }) }); return mine; },
    }),
  };
}

/** A device alone in its My ID, with its desk. */
export async function first(t: TestContext, name = 'laptop', time?: FakeTimers): Promise<DeskRig> {
  const one = await pc(t, name);
  await one.speaker.begin();
  return deskOf(t, one, time);
}

export interface Asker extends Heard {
  key: string;
  digits: string;
  talk: SealedTalk;
  /** The first word as it went out. */
  sent: First;
  /** After the older device answered: whether these are the digits typed there; its end goes back. */
  prove(): Promise<Proven>;
  /** The same without a word back. */
  look(): Promise<{ end: unknown; proven: Proven }>;
}
export interface Ask { digits?: string; key?: string; address?: string; scanned?: Uint8Array; kind?: string; more?: Word; v?: number; root?: string }

/** Somebody who knows the number asks this desk to let `key` in. */
export async function asks(rig: DeskRig, { digits = '00', key = someKey(), address, scanned, kind = 'phone', more, v = VERSION, root = rig.root }: Ask = {}): Promise<Asker> {
  const asked = await new DigitRequest({ digits, root, key, ...(scanned ? { scanned } : {}) }).to(rig.pc.me);
  const { e, cipher } = await openTalk(rig.box.pub);
  const sent: First = { e, c: await sealJson(cipher, { v, kind, ask: asked.ask, ...more }) };
  const [mine, theirs] = talks();
  const talk = new SealedTalk(mine, cipher);
  talk.expect(420_000);
  const heard = ear(talk) as Asker;
  const look = async () => asked.check((await word(heard, 'answer')).answer);
  rig.desk.hear({ talk: theirs, ...sent, ...(address === undefined ? {} : { address }) });
  return Object.assign(heard, {
    key, digits, talk, sent, look,
    prove: async () => {
      const { end, proven } = await look();
      talk.say({ t: 'end', end });
      talk.next(new CounterCipher(proven.send, proven.receive));
      return proven;
    },
  });
}

/** Until the desk has looked at everything that was sent before. */
export async function settled(rig: DeskRig): Promise<void> {
  const last = await asks(rig, { v: 99 });
  await until('the last one was heard', () => last.over);
}
export const holds = (rig: DeskRig, count: number) => until(`it holds ${count}`, () => (rig.desk.state()?.count ?? 0) === count);

/** Digits are typed, or an agent enters them (`line`: where the person said them); the waits inside are let pass once every proof that will come has come. */
export async function types(rig: DeskRig, digits: string, ready?: Promise<unknown>, line?: SaidLine): Promise<unknown> {
  const done: Promise<unknown> = line ? rig.desk.agentEnters(digits, line) : rig.desk.enter(digits);
  let over = false;
  void done.then(() => { over = true; }, () => { over = true; });
  if (ready) await ready;
  for (let i = 0; i < 400 && !over; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (!ready && i > 40 && i % 20 === 0) rig.time.run(6_000);
  }
  return done;
}
/** How many answers it was given. */
export const guesses = (one: { words: Word[] }): number => one.words.filter(({ t }) => t === 'answer').length;

/** `newer` asks `rig` with its real key, and goes the whole way once the digits were typed. */
export async function comes(newer: Pc, rig: DeskRig, ask: Ask = {}): Promise<{ asker: Asker; in: Promise<string> }> {
  const key = await newer.speaker.newKey();
  const asker = await asks(rig, { ...ask, key });
  const go = async (): Promise<string> => {
    const { join } = await asker.prove();
    const given = newer.speaker.joinBy({ root: rig.root, by: rig.pc.me, join });
    assert.ok(typeof given === 'object', `no word: ${String(given)}`);
    asker.talk.say({ t: 'join', sig: given.sig, card: { name: 'New', kind: 'phone' } });
    const { list } = await word(asker, 'list');
    asker.talk.end('done');
    return newer.speaker.joined(list as Entries);
  };
  const come = go();
  come.catch(() => {});
  return { asker, in: come };
}

/** A device asks for the list with its own key (`by` signs); `way`: what it shows when this desk does not know it; `over`: it signs for that question instead; `sig`: this stands there instead. */
export async function asksList(rig: DeskRig, by: Pc, { way, as = 'now', key = by.me, to = rig.pc.me, over, sig }: { way?: unknown; as?: 'now' | 'next'; key?: string; to?: string; over?: string; sig?: string } = {}): Promise<Heard> {
  const { e, cipher } = await openTalk(rig.box.pub);
  const signed = sig ?? by.speaker.sign(Buffer.from(againText(rig.root, to, key, over ?? e)), as);
  const c = await sealJson(cipher, { v: VERSION, kind: 'pc', again: { key, sig: signed } });
  const [mine, theirs] = talks();
  const talk = new SealedTalk(mine, cipher);
  talk.expect(420_000);
  const heard = ear(talk);
  rig.desk.hear({ talk: theirs, e, c });
  if (way !== undefined) { await word(heard, 'unknown'); talk.say({ t: 'way', way }); }
  return heard;
}

export interface Cheat extends Heard {
  key: string;
  found: Found;
  /** It answers the request with these digits; nobody typed them here. */
  says(digits: string): Promise<void>;
  asked(): boolean;
  talk(): SealedTalk;
}

/** A device behind a number that answers a new one with the digits the test gives it. */
export async function cheat(root: string, { key = someKey() }: { key?: string } = {}): Promise<Cheat> {
  const box = await newBox();
  const fp = fingerprintOf(fromB64url(key));
  let talk: SealedTalk | undefined;
  let ask: unknown;
  const heard: Heard = { words: [], over: false };
  return Object.assign(heard, {
    key,
    found: {
      person: { root, devices: [{ fp, pub: key, box: box.pub, links: [] }] },
      ask: async (_fp: string, { e, c }: First) => {
        const cipher = (await answerTalk(box, e))!;
        ask = ((await openJson(cipher, c)) as Word).ask;
        const [mine, theirs] = talks();
        talk = new SealedTalk(theirs, cipher);
        talk.hear({ word: (one) => { heard.words.push(one); }, end: (code) => { heard.over = true; if (code !== undefined) heard.code = code; } });
        return mine;
      },
    },
    says: async (digits: string) => {
      await until('the cheat was asked', () => ask);
      const one = (await hearAsk(ask, { root, key }))!;
      const { answer, finish } = await one.answer(digits);
      const before = heard.words.length;
      talk!.say({ t: 'answer', answer });
      void until('an end', () => heard.words.slice(before).find((each) => each.t === 'end')).then(async ({ end }) => {
        const { send, receive } = await finish(end);
        talk!.next(new CounterCipher(send, receive));
      }).catch(() => {});
    },
    asked: () => ask !== undefined,
    talk: () => talk!,
  });
}
