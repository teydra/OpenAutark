// Two groups of person-line-v1.json: what a device says to the meeting server until it has its number (runtime/person/meeting.ts,
// number.ts), and which answers to `find` it believes (rendezvous/relay-wire.ts). What the fields mean stands in person-line.ts.
// Owns: the inputs of `meeting` and `find`, and how they are run. Never: changes the code it runs, opens a socket.

import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type WebSocket from 'ws';
import { personIn } from '../../src/runtime/devices/rendezvous/relay-wire.ts';
import { PersonMeeting } from '../../src/runtime/person/meeting.ts';
import { newBox } from '../../src/shared/link/index.ts';
import { boxText } from '../../src/shared/link/seal.ts';
import type { Add, Entry } from '../../src/shared/person/index.ts';
import { longOf, personNumberOf } from '../../src/shared/person/proof.ts';
import { add, key, open, said } from '../unit/person/people.ts';
import { fakeTimers } from '../unit/person/timers.ts';
import { withChance } from './fixed-chance.ts';
import { BEGIN, device, fpOf, known, nameOf, numbersOf, R, type Case } from './person-line-base.ts';
import { counted, settle } from './person-line-links.ts';

const SERVER = 'wss://meeting.example/';
const HOUR = 3_600_000;
const seedOf = (name: string): Buffer => createHash('sha256').update(`autark meeting test box ${name}`).digest();
const NONCE = createHash('sha256').update('autark meeting test challenge').digest('base64url');

/** The server's end of a connection: what the device says is told, `gets` is what it hears. */
class StillServerLine extends EventEmitter {
  bufferedAmount = 0;
  readonly #says: (text: string) => void;
  readonly #ends: () => void;
  constructor(says: (text: string) => void, ends: () => void) { super(); this.#says = says; this.#ends = ends; }
  send(text: string): void { this.#says(text); }
  ping(): void { queueMicrotask(() => this.emit('pong')); }
  close(): void { this.#ends(); queueMicrotask(() => this.emit('close', 1005)); }
  terminate(): void { this.close(); }
}

/** `gets`: a message of the server. `peers`: whom the device wants to meet from now on. `learns`: entries it is told of on another
 *  way. `breaks`: the connection ends with this code. */
interface Event { at: number; gets?: object; peers?: string[]; learns?: Entry[]; breaks?: number }
interface Meeting extends Case {
  me?: string; list?: string | Entry[]; peers?: string[]; number?: true; taken?: { count: number; at: number }; events: Event[]; until?: number;
}

const challenge = (more: object = {}) => ({ t: 'challenge', v: 1, n: NONCE, max: 2, numbers: 1, ...more });
const ready = (me = 'A') => ({ t: 'ready', directOnly: true, fp: fpOf(known(me)), online: [] });
const number = (ref: number, yes: boolean) => ({ t: 'number', ref, yes });
const error = (ref: number, code: string, wait?: number) => ({ t: 'error', ref, code, ...(wait === undefined ? {} : { wait }) });
/** The connection stands: the challenge and, after the hello, `ready`. */
const stands = (me = 'A', at = 0): Event[] => [{ at, gets: challenge() }, { at: at + 100, gets: ready(me) }];

async function met({ name, guards, me = 'A', list = 'R:A A+B', peers = ['B'], number: has, taken, events, until = 1_000 }: Meeting, reached: object[] = []): Promise<object> {
  const time = fakeTimers(BEGIN);
  const entries = typeof list === 'string' ? said(list) : list;
  const seed = seedOf(me);
  const happens: object[] = [];
  const does = (more: object): void => { happens.push({ at: time.at - BEGIN, ...more }); };
  const shown: object[] = [];
  let line: StillServerLine | undefined;
  let whom = peers;
  await withChance({ boxes: [seed] }, () => counted(async () => {
    const one = await device(known(me), entries, time);
    if (has || taken) one.notes.change((kept) => {
      if (has) kept.number = R.pub;
      if (taken) kept.taken = { count: taken.count, at: BEGIN + taken.at };
    });
    let over = false;
    const meeting: PersonMeeting = new PersonMeeting({
      store: one.store, speaker: one.speaker, notes: one.notes, clock: time, timers: time.timers, log: { debug() {}, info() {}, warn() {}, error() {} } as never,
      url: SERVER, random: () => 0.5,
      socket: () => {
        happens.push({ does: 'connects' });
        const made = new StillServerLine((text) => does({ says: text }), () => { if (line === made) { line = undefined; if (!over) does({ does: 'closes' }); } });
        line = made;
        return made as unknown as WebSocket;
      },
      pins: () => whom.map((peer) => { const { pub } = known(peer); return { fp: fpOf(known(peer)), pub }; }),
      presence() {}, incoming() {}, ask() {}, full() {}, reached(is) { reached.push({ at: time.at - BEGIN, is }); },
      other: () => { over = true; does({ does: 'a new My ID' }); meeting.stop(); },
      changed: () => does({ waits: meeting.waits ?? 'nothing' }),
    });
    const pings = (): void => { line?.emit('ping'); time.timers.set(pings, 20_000); };
    pings();
    const until_ = async (at: number): Promise<void> => {
      await settle();
      while (time.step(at)) await settle();
      time.at = Math.max(time.at, at);
    };
    try {
      meeting.start();
      for (const { at, gets, peers: next, learns, breaks } of events) {
        await until_(BEGIN + at);
        if (gets) { if (!line) throw new Error(`${name}: no connection at ${at}`); const text = JSON.stringify(gets); line.emit('message', Buffer.from(text), false); shown.push({ at, gets: text }); }
        if (learns) { if (!one.speaker.take(known(peers[0]!).pub, learns)?.news) throw new Error(`${name}: nothing new`); }
        if (next) whom = next;
        if (next || learns) { meeting.refresh(); shown.push({ at, ...(learns ? { learns: numbersOf(learns) } : {}), peers: whom }); }
        if (breaks) { const old = line; line = undefined; old?.emit('close', breaks); shown.push({ at, breaks }); }
        await settle();
      }
      await until_(BEGIN + until);
    } finally { over = true; meeting.stop(); await settle(); one.end(); }
  }));
  return {
    name, ...(guards ? { guards } : {}), me, list: numbersOf(entries), peers, box: seed.toString('hex'), ...(has ? { number: true } : {}), ...(taken ? { taken } : {}),
    events: shown, until, happens,
  };
}

const MEETINGS: Meeting[] = [
  { name: 'the first device of a list: it takes the number, has it, and only then lets itself be found', events: [
    ...stands(), { at: 200, gets: number(1, true) }, { at: 300, gets: number(2, true) },
  ] },
  { name: 'a device that was let in does not take the number, it has it', me: 'B', peers: ['A'], events: [...stands('B'), { at: 200, gets: number(1, true) }] },
  { name: 'the fourth device of a chain: four links', me: 'D', list: 'R:A A+B B+C C+D', peers: ['A', 'B', 'C'], events: [...stands('D'), { at: 200, gets: number(1, true) }] },
  { name: 'the number is known already: `have` alone, without `take`', number: true, events: [...stands(), { at: 200, gets: number(1, true) }] },
  { name: 'the connection breaks: on the next one it is not to be found until `have` said yes again', number: true, guards: 'locked-out', events: [
    ...stands(), { at: 200, gets: number(1, true) }, { at: 5_000, breaks: 1006 }, ...stands('A', 60_000), { at: 60_200, gets: number(2, true) },
  ], until: 61_000 },
  { name: 'nobody else in the list: no peers', list: 'R:A', peers: [], events: [...stands(), { at: 200, gets: number(1, true) }, { at: 300, gets: number(2, true) }] },
  { name: 'a server that says nothing of numbers: closed without a word', guards: 'stranger', events: [{ at: 0, gets: { t: 'challenge', v: 1, n: NONCE, max: 2 } }] },
  { name: '`numbers` that is not 1: closed without a word', events: [{ at: 0, gets: challenge({ numbers: true }) }] },
  { name: 'a challenge of 64 characters is signed', events: [{ at: 0, gets: challenge({ n: 'a'.repeat(64) }) }] },
  { name: 'a challenge of 65 characters is not', events: [{ at: 0, gets: challenge({ n: 'a'.repeat(65) }) }] },
  { name: 'a challenge that is no text is not', events: [{ at: 0, gets: challenge({ n: 7 }) }] },
  { name: 'a server that knows protocol 1 alone', events: [{ at: 0, gets: { t: 'challenge', v: 1, n: NONCE, numbers: 1 } }] },
  { name: 'busy: the same question again after as many seconds as the server says', events: [
    ...stands(), { at: 200, gets: error(1, 'busy', 90) }, { at: 90_300, gets: number(2, true) }, { at: 90_400, gets: number(3, true) },
  ], until: 91_000 },
  { name: 'busy without a time: after 30 seconds', events: [...stands(), { at: 200, gets: error(1, 'busy') }], until: 40_000 },
  { name: 'a wait under a second is a second, and one over an hour an hour', number: true, events: [
    ...stands(), { at: 200, gets: error(1, 'busy', 0.2) }, { at: 1_300, gets: error(2, 'blocked', 100_000) },
  ], until: 1_300 + HOUR },
  { name: 'no answer within 20 seconds: asked again after five', events: [...stands()], until: 26_000 },
  { name: 'an answer that is neither yes nor no counts as none', events: [...stands(), { at: 200, gets: { t: 'number', ref: 1, yes: 'true' } }], until: 40_000 },
  { name: '`take` says yes and `have` says busy: `take` is not known yet, so both are asked again', events: [
    ...stands(), { at: 200, gets: number(1, true) }, { at: 300, gets: error(2, 'busy', 10) }, { at: 10_400, gets: number(3, true) }, { at: 10_500, gets: number(4, true) },
  ], until: 11_000 },
  { name: '`have` says no: asked again after an hour', number: true, events: [...stands(), { at: 200, gets: number(1, false) }], until: 300 + HOUR },
  { name: '`take` says no, and nobody else is in the list: a new My ID', list: 'R:A', peers: [], events: [...stands(), { at: 200, gets: number(1, false) }] },
  { name: '`take` says no while a second device is in the list: the My ID stays, asked again after an hour', guards: 'cut', events: [
    ...stands(), { at: 200, gets: number(1, false) },
  ], until: 300 + HOUR },
  { name: 'the fifth no within a day: no new My ID, asked again after an hour', list: 'R:A', peers: [], taken: { count: 4, at: -HOUR }, events: [
    ...stands(), { at: 200, gets: number(1, false) },
  ], until: 1_000 },
  { name: 'five times no within a day: it does not even ask', list: 'R:A', peers: [], taken: { count: 5, at: -HOUR }, events: [...stands()], until: 1_000 },
  { name: 'five times no, a day ago: it begins to count anew', list: 'R:A', peers: [], taken: { count: 5, at: -86_400_000 }, events: [...stands(), { at: 200, gets: number(1, false) }] },
  { name: 'a device joins: the server hears whom it wants to meet now', number: true, events: [
    ...stands(), { at: 200, gets: number(1, true) }, { at: 500, learns: said('A+C'), peers: ['B', 'C'] },
  ] },
  { name: 'the peers change while `have` is on its way: told at once, but not to be found yet', number: true, events: [
    ...stands(), { at: 200, peers: ['B', 'C'] }, { at: 300, gets: number(1, true) },
  ] },
  { name: 'the same peers in another order: nothing is said', number: true, peers: ['B', 'C'], events: [
    ...stands(), { at: 200, gets: number(1, true) }, { at: 500, peers: ['C', 'B'] },
  ] },
];

export async function meeting(): Promise<object[]> {
  const out: object[] = [];
  for (const one of MEETINGS) out.push(await met(one));
  return out;
}

/** The chain from `root` to the last of `names`: each lets the next one in. */
function chain(names: string[], root = R): Entry[] {
  const keys = names.map(key);
  return [open(root, keys[0]!), ...keys.slice(1).map((next, i) => add(root, keys[i]!, next))];
}
type Link = { pub: string; sig: string; join?: string };
/** The links as a device says them itself, of any length. */
const linksOf = (names: string[], root = R): Link[] => chain(names, root).map((entry) => { const { key: pub, yes: sig } = entry as Add; return { pub, sig, ...(entry.t === 'add' ? { join: entry.join } : {}) }; });

type Reply = Record<string, unknown>;

export async function find(): Promise<object[]> {
  const digits = await personNumberOf(await longOf(R.pub));
  const boxOf = async (name: string): Promise<string> => (await withChance({ boxes: [seedOf(name)] }, () => newBox())).pub;
  /** An entry of the answer as the server passes it on: the key, the box key it signed, its chain. */
  const entry = async (names: string[], by = names.at(-1)!): Promise<{ pub: string; box: string; boxSig: string; links: Link[] }> => {
    const name = names.at(-1)!;
    const box = await boxOf(name);
    return { pub: known(name).pub, box, boxSig: known(by).sign(boxText(box)), links: linksOf(names) };
  };
  const one = await entry(['A']);
  const two = await entry(['A', 'B']);
  const three = await entry(['A', 'B', 'C']);
  const eight = await Promise.all([...'ABCDEFGH'].map((name) => entry([name])));
  const ninth = await entry(['I']);
  const long = (count: number): string[] => Array.from({ length: count }, (_, i) => `link${i + 1}`);
  const cases: Array<Case & { reply: Reply }> = [
    { name: 'one device, the first of the list', reply: { root: R.pub, entries: [one] } },
    { name: 'three devices, each with its own chain', reply: { root: R.pub, entries: [one, two, three] } },
    { name: 'the root gives other digits than those typed', guards: 'stranger', reply: { root: key('Q').pub, entries: [{ ...one, links: linksOf(['A'], key('Q')) }] } },
    { name: 'no root', reply: { entries: [one] } },
    { name: 'a root that is no key', reply: { root: R.pub.slice(1), entries: [one] } },
    { name: 'the root spelled in a second way', reply: { root: `${R.pub}=`, entries: [one] } },
    { name: 'nobody', reply: { root: R.pub, entries: [] } },
    { name: '`entries` is no list', reply: { root: R.pub, entries: { 0: one } } },
    { name: 'the first link is signed by another root', guards: 'stranger', reply: { root: R.pub, entries: [{ ...one, links: linksOf(['A'], key('Q')) }] } },
    { name: 'a chain with a link left out', guards: 'stranger', reply: { root: R.pub, entries: [{ ...three, links: [three.links[0], three.links[2]] }] } },
    { name: 'a chain with two links the wrong way round', reply: { root: R.pub, entries: [{ ...three, links: [three.links[1], three.links[0], three.links[2]] }] } },
    { name: 'a chain that leads to another device', guards: 'stranger', reply: { root: R.pub, entries: [{ ...two, links: one.links }] } },
    { name: 'a second link without its `join`', reply: { root: R.pub, entries: [{ ...two, links: [two.links[0], { pub: two.links[1]!.pub, sig: two.links[1]!.sig }] }] } },
    { name: 'a second link with the `join` of another one', reply: { root: R.pub, entries: [{ ...two, links: [two.links[0], { ...two.links[1], join: three.links[2]!.join }] }] } },
    { name: 'no links', reply: { root: R.pub, entries: [{ ...one, links: [] }, two] } },
    { name: '32 links', reply: { root: R.pub, entries: [await entry(long(32))] } },
    { name: '33 links', reply: { root: R.pub, entries: [await entry(long(33))] } },
    { name: 'the box is signed by another key', guards: 'stranger', reply: { root: R.pub, entries: [await entry(['A'], 'B')] } },
    { name: 'the box is another one than the signed one', guards: 'stranger', reply: { root: R.pub, entries: [{ ...one, box: two.box }] } },
    { name: 'one bad entry takes nothing from the good ones', guards: 'locked-out', reply: { root: R.pub, entries: [{ ...one, box: two.box }, null, 7, 'x', two] } },
    { name: 'a device named twice counts once, the first that holds', reply: { root: R.pub, entries: [{ ...two, box: one.box }, two, { ...two, box: three.box, boxSig: known('B').sign(boxText(three.box)) }] } },
    { name: 'eight devices', reply: { root: R.pub, entries: eight.slice(0, 8) } },
    { name: 'the ninth is not looked at', reply: { root: R.pub, entries: [...eight, ninth] } },
    { name: 'the ninth is not looked at either when one of the eight before is bad', reply: { root: R.pub, entries: [{ ...eight[0]!, boxSig: eight[1]!.boxSig }, ...eight.slice(1), ninth] } },
    { name: 'what nobody asked for is passed over', reply: { root: R.pub, more: 1, entries: [{ ...one, name: 'x', links: [{ ...one.links[0], more: 1 }] }] } },
  ];
  const out: object[] = [];
  for (const { name, guards, reply } of cases) {
    const found = await personIn(reply, digits);
    out.push({
      name, ...(guards ? { guards } : {}), digits, reply: JSON.stringify(reply),
      is: found ? found.devices.map(({ fp, pub, box, links }) => { if (fp !== fpOf(known(nameOf(pub)))) throw new Error('a fingerprint of its own'); return { of: nameOf(pub), box, links: links.length }; }) : null,
    });
  }
  return out;
}

/** When new devices found this one by its number in that case, and when not any more. */
export async function reachedIn(name: string): Promise<object[]> {
  const reached: object[] = [];
  await met(MEETINGS.find((one) => one.name === name)!, reached);
  return reached;
}
