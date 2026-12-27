// Three groups of person-line-v1.json: whom a device keeps in touch with (runtime/person/whom.ts), the draw behind it, and who opens a
// line, when, and which of two stays (links.ts). What the fields mean stands in person-line.ts.
// Owns: the inputs of `draws`, `whom` and `dial`, and how they are run. Never: changes the code it runs.

import { webcrypto } from 'node:crypto';
import { acceptSecure, connectSecure, type SecureChannel, type SocketLike } from '../../src/runtime/devices/channel.ts';
import { fromB64url } from '../../src/runtime/devices/keys.ts';
import { entryId } from '../../src/runtime/person/line.ts';
import { Links, type From, type LinksDeps } from '../../src/runtime/person/links.ts';
import type { Look } from '../../src/runtime/person/look.ts';
import { TURN_MS, drawn, whomOf } from '../../src/runtime/person/whom.ts';
import { idOf, type Entry } from '../../src/shared/person/index.ts';
import { socketPair } from '../unit/devices/socket-pair.ts';
import { add, listOf, open, remove, said } from '../unit/person/people.ts';
import { fakeTimers } from '../unit/person/timers.ts';
import { BEGIN, device, fpOf, known, nameOf, numbersOf, R, selfOf, sketchOf, type Case } from './person-line-base.ts';

export function draws(): object[] {
  const [a, b, turn] = [known('A').pub, known('B').pub, Math.floor(BEGIN / TURN_MS)];
  return ([['a', 'b', 7], ['b', 'a', 7], ['a', 'b', 8], [a, b, turn], [b, a, turn], [a, b, turn + 1]] as const)
    .map(([one, other, its]) => ({ one, other, turn: its, hash: drawn(one, other, its) }));
}

/** `seen`: when this device first saw each entry of the list, in its order. `told`, `knows`: as in `messages`, by the names of keys. */
interface Choice extends Case { me: string; list: readonly Entry[]; seen?: (entry: Entry) => number; told?: string[]; knows?: string[]; at?: number }

function chosen({ name, guards, me, list, seen = () => 1, told = [], knows, at = BEGIN }: Choice) {
  const mine = known(me).pub;
  const held = listOf(list);
  const look: Look = { is: 'in', me: mine, root: R.pub, list: held, days: new Map(held.map((entry) => [idOf(entry), { seen: seen(entry), before: false }])) };
  const leaving = held.find((entry) => entry.t === 'leave' && entry.by === mine);
  const { pins, next } = whomOf(look, {
    v: 1, cards: {}, agents: {}, heard: {}, told: Object.fromEntries(told.map((one) => [known(one).pub, 1])),
    knows: leaving && knows ? { [entryId(leaving)]: knows.map((one) => known(one).pub) } : {},
  }, at);
  return {
    name, ...(guards ? { guards } : {}), me, list: held.map(sketchOf), seen: held.map(seen), told, ...(knows ? { knows } : {}), at,
    pins: pins.map(({ pub }) => nameOf(pub)), ...(next === undefined ? {} : { next }),
  };
}

/** Twenty devices known for long, the last of them stolen, what it let in, and two that came after all of these. */
function crowd() {
  const own = Array.from({ length: 20 }, (_, i) => known(`own ${i}`));
  const his = Array.from({ length: 150 }, (_, i) => known(`his ${i}`));
  const [first, thief] = [own[0]!, own.at(-1)!];
  const last = ['late', 'later'].map((name) => add(R, first, known(name)));
  return { first, his, entries: [open(R, first), ...own.slice(1).map((one) => add(R, first, one)), ...his.map((one) => add(R, thief, one)), ...last] };
}

export function whom(): object[] {
  for (const letter of 'ABCD') known(letter);
  const small = (name: string, me: string, list: string, more: Partial<Choice> = {}) => chosen({ name, me, list: said(list), ...more });
  const { first, his, entries } = crowd();
  /** What the stolen device let in came later than the own ones, and the two late ones after that. */
  const seen = (entry: Entry): number => {
    const name = 'key' in entry ? nameOf(entry.key) : '';
    return name.startsWith('own') ? 1 : name.startsWith('his') ? 2 : 3;
  };
  const among = (name: string, me: string, at: number, more: Partial<Choice> = {}) => chosen({ name, me, list: entries, seen, at, ...more });
  /** The first turn after the beginning of the cases in which this holds. */
  const turnWhen = (holds: (at: number) => boolean): number => {
    let at = BEGIN + TURN_MS;
    while (!holds(at)) at += TURN_MS;
    return at;
  };
  const meet = turnWhen((at) => among('', 'late', at).pins.includes('own 7') && among('', 'own 7', at).pins.includes('late'));
  const gone = [...entries, remove(R, first, [his[3]!])];
  const comes = turnWhen((at) => among('', 'own 0', at, { list: gone }).pins.includes('his 3'));
  const others = (count: number): Entry[] => [open(R, first), ...his.slice(0, count).map((one) => add(R, first, one))];
  return [
    small('room for all: those that are in first, then those that are out', 'A', 'R:A A+B A+C A+D A-B'),
    small('one that is out has heard it', 'A', 'R:A A+B A+C A+D A-D', { told: ['D'] }),
    small('one that left by itself knows it', 'A', 'R:A A+B A+C C!'),
    small('one that left, and was removed as well', 'A', 'R:A A+B A+C C! A-C'),
    small('this device left and tells everybody', 'C', 'R:A A+B A+C C!'),
    small('this device left and one of them knows', 'C', 'R:A A+B A+C C!', { knows: ['A'] }),
    small('this device left and all of them know', 'C', 'R:A A+B A+C C!', { knows: ['A', 'B'] }),
    small('this device was removed: it has nobody', 'C', 'R:A A+B A+C A-C', { guards: 'stranger' }),
    small('this device is in no list', 'D', 'R:A A+B A+C'),
    chosen({ name: '64 others: room for all', me: 'own 0', list: others(64) }),
    chosen({ name: '65 others: they take turns', me: 'own 0', list: others(65) }),
    chosen({ name: 'longest known here first, whatever the order of the list', me: 'own 0', list: others(65), seen: (entry) => 1_000 - others(65).findIndex((one) => idOf(one) === idOf(entry)) }),
    among('a crowd, turn 0', 'own 0', 5),
    among('a crowd, the last moment of turn 0', 'own 0', TURN_MS - 1),
    among('a crowd, the full ten minutes', 'own 0', TURN_MS),
    among('a crowd, today: the devices known for long stay', 'own 7', BEGIN, { guards: 'cut' }),
    among('a crowd, seen by one of those let in later', 'his 0', BEGIN),
    among('two that meet when their turn comes: the one', 'late', meet, { guards: 'locked-out' }),
    among('two that meet when their turn comes: the other, at the same time', 'own 7', meet),
    among('a crowd, and one that is out comes up to hear it', 'own 0', comes, { list: gone }),
    chosen({ name: 'a crowd, and one that is out is not among those that stay', me: 'own 0', list: gone }),
  ];
}

/** What happens, `after` so many ms. `way`: what a dial comes to from now on. `start`: the device begins to reach the others.
 *  `theirs`: that device opens a line here. `knocks`: so many sockets come in that say nothing. `over`: the way both of them come,
 *  the own network when it is not there. `breaks`: every line that stands ends.
 *  `wake`: after sleep, or the network changed. `found`: that device is at a new place in the own network. `learns`: this device
 *  holds that list now. */
interface Event { after?: number; way?: 'works' | 'fails' | 'none'; start?: true; theirs?: string; knocks?: number; over?: From; breaks?: true; wake?: true; found?: string; learns?: string }
/** `also`: further devices, dialled the same way as `other`. In such a case each dial says whom it is `to`. */
interface Dial extends Case { me: string; other: string; also?: string[]; list?: string; events: Event[]; until: number }

/** Encryption runs in threads and takes what the machine needs; the clock of a case waits for it. */
let underWay = 0;
const NAMES = ['digest', 'importKey', 'exportKey', 'generateKey', 'deriveBits', 'sign', 'verify', 'encrypt', 'decrypt'];
export async function counted<T>(work: () => Promise<T>): Promise<T> {
  const encryption = Object.getPrototypeOf(webcrypto.subtle) as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const real = NAMES.map((name) => encryption[name]!);
  NAMES.forEach((name, i) => {
    encryption[name] = async function waits(this: unknown, ...args) {
      underWay++;
      try { return await Reflect.apply(real[i]!, this, args); } finally { underWay--; }
    };
  });
  try { return await work(); } finally { NAMES.forEach((name, i) => { encryption[name] = real[i]!; }); }
}
export const settle = async (): Promise<void> => { for (let still = 0; still < 12; still = underWay ? 0 : still + 1) await new Promise((resolve) => { setImmediate(resolve); }); };

async function dialled({ name, guards, me, other, also, list = 'R:A A+B', events, until }: Dial): Promise<object> {
  const time = fakeTimers(BEGIN);
  const one = await device(known(me), said(list), time);
  const [mine, peer] = [known(me), known(other)];
  const happens: object[] = [];
  const does = (what: string, more: object = {}): void => { happens.push({ at: time.at - BEGIN, does: what, ...more }); };
  let way: Event['way'] = 'works';
  let count = 0;
  const lines = new Set<SecureChannel>();
  const silent: SocketLike[] = [];
  const stands = (channel: SecureChannel, by: string): void => {
    const line = ++count;
    lines.add(channel);
    does('opens', { line, by });
    channel.onClose(() => { if (lines.delete(channel)) does('ends', { line }); });
  };
  const links: Links = new Links({
    store: one.store, speaker: one.speaker, notes: one.notes, clock: time as unknown as LinksDeps['clock'], timers: time.timers,
    card: () => ({ name: 'My own device', kind: 'pc' }), changed: () => links.tell(), noted: () => undefined, others: () => undefined,
    sign: (data) => fromB64url(one.speaker.sign(data)),
    ways: [(fp) => {
      const to = [other, ...(also ?? [])].find((one) => fpOf(known(one)) === fp);
      if (!to || way === 'none') return undefined;
      does('dials', also ? { to } : {});
      if (way === 'fails') return Promise.reject(new Error('nobody there'));
      const [near, far] = socketPair();
      acceptSecure(far, selfOf(known(to)), () => me).then((channel) => stands(channel, me), () => undefined);
      return Promise.resolve(near);
    }],
  });
  const theirs = async (from: string, over: From): Promise<void> => {
    const [near, far] = socketPair();
    let code: number | undefined;
    near.onClose((why) => { code = why; });
    void links.answer(far, over);
    try { stands(await connectSecure(near, selfOf(known(from)), fpOf(mine)), from); } catch { does('refuses', { from, ...(code === undefined ? {} : { code }) }); }
  };
  const pass = async (end: number): Promise<void> => {
    for (await settle(); time.step(end);) await settle();
    time.at = end;
  };
  const happen = async (event: Event): Promise<void> => {
    const { over = 'near' } = event;
    if (event.way) way = event.way;
    if (event.learns) { if (!one.speaker.take(peer.pub, said(event.learns))?.news) throw new Error('nothing new in that list'); links.tell(); }
    if (event.start) links.reach();
    if (event.wake) links.wake();
    if (event.found) links.found(fpOf(known(event.found)));
    if (event.breaks) for (const channel of [...lines]) channel.close();
    for (let i = 0; i < (event.knocks ?? 0); i++) { const [near, far] = socketPair(); silent.push(near); void links.answer(far, over); }
    if (event.theirs) await theirs(event.theirs, over);
    await settle();
  };
  try {
    let at = 0;
    const ran: object[] = [];
    for (const { after = 0, learns, ...event } of events) {
      await pass(BEGIN + (at += after));
      ran.push({ at, ...event, ...(learns ? { learns: numbersOf(listOf(said(learns))) } : {}) });
      await happen({ ...event, learns });
    }
    await pass(BEGIN + until);
    return { name, ...(guards ? { guards } : {}), me, other, ...(also ? { also } : {}), list: numbersOf(listOf(said(list))), smaller: fpOf(mine) < fpOf(peer) ? me : other, events: ran, until, happens: [...happens] };
  } finally {
    links.stop();
    for (const wire of silent) wire.close();
    await settle();
    one.end();
  }
}

/** One after the other: each has the whole clock for itself. */
export const dial = (): Promise<object[]> => counted(async () => {
  const [small, large] = fpOf(known('A')) < fpOf(known('B')) ? ['A', 'B'] : ['B', 'A'];
  const pair = `R:${small} ${small}+${large}`;
  const left = `R:${large} ${large}+${small} ${small}!`;
  const cases: Dial[] = [
    { name: 'the smaller fingerprint dials at once', me: small, other: large, events: [{ start: true }], until: 5_000 },
    { name: 'the larger one leaves it to the other for two seconds and dials then', guards: 'locked-out', me: large, other: small, events: [{ start: true }], until: 5_000 },
    { name: 'the larger one is dialled meanwhile and does not dial', me: large, other: small, events: [{ start: true }, { after: 1_000, theirs: small }], until: 5_000 },
    { name: 'nobody there: 2 seconds, doubling to 60', me: small, other: large, events: [{ way: 'fails', start: true }], until: 250_000 },
    { name: 'the same for the larger one', me: large, other: small, events: [{ way: 'fails', start: true }], until: 250_000 },
    { name: 'no way there: nothing is dialled until something changes', me: small, other: large, events: [{ way: 'none', start: true }, { after: 30_000, way: 'works', wake: true }], until: 40_000 },
    { name: 'awake again: nobody waits out a rest, and the count begins anew', me: small, other: large, events: [{ way: 'fails', start: true }, { after: 20_000, wake: true }], until: 35_000 },
    { name: 'awake again: the larger one leaves it to the other once more', me: large, other: small, events: [{ way: 'fails', start: true }, { after: 20_000, wake: true }], until: 35_000 },
    { name: 'a line breaks: again after 2 seconds, also by the larger one', guards: 'cut', me: large, other: small, events: [{ start: true }, { after: 60_000, breaks: true }], until: 65_000 },
    { name: 'a line that stood ends the count', me: small, other: large, events: [{ way: 'fails', start: true }, { after: 13_000, way: 'works' }, { after: 10_000, way: 'fails', breaks: true }], until: 32_000 },
    { name: 'two at the same moment: the smaller one keeps its own', me: small, other: large, events: [{ start: true }, { after: 3_000, theirs: large }], until: 5_000 },
    { name: 'two at the same moment: the larger one gives up its own', me: large, other: small, events: [{ start: true }, { after: 5_000, theirs: small }], until: 8_000 },
    { name: 'a moment before ten seconds', me: small, other: large, events: [{ start: true }, { after: 9_999, theirs: large }], until: 12_000 },
    { name: 'ten seconds later the new one counts: the old one may be dead', guards: 'cut', me: small, other: large, events: [{ start: true }, { after: 10_000, theirs: large }], until: 12_000 },
    { name: 'the same device dials twice: the new one counts', me: large, other: small, events: [{ start: true, theirs: small }, { after: 1_000, theirs: small }], until: 5_000 },
    { name: 'a key in no list is refused before a single message', guards: 'stranger', me: small, other: large, events: [{ way: 'none', start: true }, { after: 1_000, theirs: 'X' }], until: 2_000 },
    { name: 'one this device has not heard of is refused, and gets its line once it is in the list', me: 'A', other: 'B',
      events: [{ way: 'none', start: true }, { after: 1_000, theirs: 'C' }, { after: 1_000, learns: 'R:A A+B B+C' }, { after: 1_000, theirs: 'C' }], until: 5_000 },
    { name: 'one that is out gets a line, to hear it', me: 'A', other: 'B', list: 'R:A A+B A-B', events: [{ way: 'none', start: true }, { after: 1_000, theirs: 'B' }], until: 2_000 },
    { name: 'a removal ends the rest of that device', me: small, other: large, list: pair,
      events: [{ way: 'fails', start: true }, { after: 20_000, learns: `${pair} ${small}-${large}` }], until: 40_000 },
    { name: 'twenty sockets at once, and one more: that one gets no answer', me: small, other: large, events: [{ way: 'none', start: true }, { after: 1_000, knocks: 20, theirs: large }, { after: 50, theirs: large }], until: 3_000 },
    { name: 'twenty sockets on the own network: over the meeting server a device still gets its line', guards: 'cut', me: small, other: large,
      events: [{ way: 'none', start: true }, { after: 1_000, over: 'near', knocks: 20, theirs: large }, { over: 'meeting', theirs: large }], until: 3_000 },
    { name: 'twenty sockets over the meeting server: on the own network a device still gets its line', guards: 'cut', me: small, other: large,
      events: [{ way: 'none', start: true }, { after: 1_000, over: 'meeting', knocks: 20, theirs: large }, { over: 'near', theirs: large }], until: 3_000 },
    { name: 'a new place: that device is dialled at once and its count begins anew; the other one keeps its rest and its doubling', guards: 'cut', me: 'A', other: 'B', also: ['C'], list: 'R:A A+B B+C',
      events: [{ way: 'fails', start: true }, { after: 40_000, found: 'B' }], until: 110_000 },
    { name: 'a new place: the larger one leaves it to the other for two seconds', me: large, other: small, events: [{ way: 'fails', start: true }, { after: 20_000, found: small }], until: 35_000 },
    { name: 'new places: three wake it at once, the fourth leaves its rest as it is, and one comes back each minute', me: small, other: large,
      events: [{ way: 'fails', start: true }, { after: 20_000, found: large }, { after: 100, found: large }, { after: 100, found: large }, { after: 100, found: large }, { after: 58_700, found: large }, { after: 2_000, found: large }], until: 82_000 },
    { name: 'a new place with nothing left in the account: the try at the end of the running rest finds it', guards: 'cut', me: small, other: large,
      events: [{ way: 'fails', start: true }, { after: 20_000, found: large }, { after: 100, found: large }, { after: 100, found: large }, { after: 100, way: 'works', found: large }], until: 25_000 },
    { name: 'a new place with nothing left and no rest running, because there was no way: a rest of two seconds begins', guards: 'cut', me: small, other: large,
      events: [{ way: 'none', start: true }, { after: 1_000, found: large }, { after: 100, found: large }, { after: 100, found: large }, { after: 100, way: 'works', found: large }], until: 5_000 },
    { name: 'new places of a device whose line stands: the line stays, and they count all the same', me: small, other: large,
      events: [{ start: true }, { after: 1_000, found: large }, { after: 100, found: large }, { after: 100, found: large }, { after: 100, breaks: true }, { after: 100, found: large }], until: 5_000 },
    { name: 'one device used up its account: a new place of another one wakes that one at once', guards: 'cut', me: 'A', other: 'B', also: ['C'], list: 'R:A A+B B+C',
      events: [{ way: 'fails', start: true }, { after: 40_000, found: 'B' }, { after: 100, found: 'B' }, { after: 100, found: 'B' }, { after: 100, found: 'B' }, { after: 100, found: 'C' }], until: 41_500 },
    { name: 'awake again: every rest ends, whatever the accounts say, and nothing is taken from them', me: 'A', other: 'B', also: ['C'], list: 'R:A A+B B+C',
      events: [{ way: 'fails', start: true }, { after: 40_000, wake: true }, { after: 100, wake: true }, { after: 100, wake: true }, { after: 100, wake: true },
        { after: 1_000, found: 'B' }, { after: 100, found: 'B' }, { after: 100, found: 'B' }, { after: 100, wake: true }], until: 43_000 },
    { name: 'a new place of a device in no list: nothing', guards: 'stranger', me: small, other: large, events: [{ way: 'fails', start: true }, { after: 10_000, found: 'X' }], until: 15_000 },
    // The last doubling takes the clock to 4,094 seconds. From there each rest lasts an hour.
    { name: 'one device to tell after leaving: two seconds, doubling to an hour, then another hour', me: small, other: large, list: left,
      events: [{ way: 'fails', start: true }], until: 11_295_000 },
    { name: 'awake after leaving: the hour ends at once and the count begins anew', me: small, other: large, list: left,
      events: [{ way: 'fails', start: true }, { after: 4_200_000, wake: true }], until: 4_215_000 },
  ];
  const done: object[] = [];
  for (const one of cases) done.push(await dialled(one));
  return done;
});
