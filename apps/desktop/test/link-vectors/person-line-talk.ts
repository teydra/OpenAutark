// Two groups of person-line-v1.json: what a device answers to the messages of one line (runtime/person/line.ts), and how much another
// device may cost it (patience.ts). What the fields mean stands in person-line.ts.
// Owns: the inputs of `messages` and `patience`, and how they are run. Never: changes the code it runs.

import { fromB64url } from '../../src/runtime/devices/keys.ts';
import { entryId, digestOf, Line } from '../../src/runtime/person/line.ts';
import type { Card, Notes } from '../../src/runtime/person/notes.ts';
import { Patience, type Cost } from '../../src/runtime/person/patience.ts';
import type { SecureChannel } from '../../src/shared/link/index.ts';
import { standingOf, type Entry } from '../../src/shared/person/index.ts';
import { add, key, listOf, remove, said } from '../unit/person/people.ts';
import { BEGIN, device, inShort, known, nameOf, numbersOf, R, type Case } from './person-line-base.ts';

type Kept = ReturnType<Notes['read']>;
type Beside = Partial<Pick<Kept, 'cards' | 'agents' | 'heard' | 'told' | 'knows'>>;
/** `tell`: the line has just opened, or the list changed. `gets`: a message of the other device; `waits`: it is not its turn yet.
 *  `turn`: what waited gets its turn, one after the other. `line`: a new one with the same device. */
interface Step { after?: number; tell?: true; gets?: unknown; waits?: true; turn?: true; line?: 'new' }
interface Talk extends Case { me: string; peer: string; holds: Entry[]; beside?: Beside; steps: Step[] }

const CARD: Card = { name: 'My own device', kind: 'pc' };
const named = <T>(rows: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(rows).map(([pub, row]) => [nameOf(pub), row]));
const wrong = (entry: Entry): Entry => ({ ...entry, sig: key('X').sign('another text') } as Entry);
const pub = (name: string): string => known(name).pub;

async function talked({ name, guards, me, peer, holds, beside = {}, steps }: Talk): Promise<object> {
  const clock = { at: BEGIN, now: () => clock.at };
  const one = await device(known(me), holds, clock);
  try {
    const before = one.notes.read();
    one.notes.change((kept) => { Object.assign(kept, beside); });
    const patience = new Patience(clock.now);
    let changed = false;
    let says: string[] = [];
    let open = true;
    let hear: (message: unknown) => void = () => undefined;
    let itsTurn = true;
    const held: Array<() => void> = [];
    const lineNow = (): Line => {
      open = true;
      const channel = {
        peerPub: fromB64url(pub(peer)), onMessage: (listener: (message: unknown) => void) => { hear = listener; }, onClose: () => undefined,
        send: (message: object) => { says.push(JSON.stringify(message)); }, close: () => { open = false; },
      } as unknown as SecureChannel;
      const out = (): boolean => !standingOf(one.store.look().list!).in.has(pub(peer));
      return new Line(channel, {
        store: one.store, speaker: one.speaker, notes: one.notes, clock, card: () => CARD, changed: () => { changed = true; }, noted: () => undefined,
      }, { may: () => patience.may(pub(peer), out()), spend: (cost) => patience.spend(pub(peer), out(), cost) }, (work) => { if (itsTurn) work(); else held.push(work); });
    };
    let line = lineNow();
    const ran = steps.map(({ after = 0, tell, gets, waits, turn, line: another }) => {
      clock.at += after;
      says = [];
      changed = false;
      if (another) line = lineNow();
      if (tell) line.tell();
      itsTurn = !waits;
      if (gets !== undefined) hear(JSON.parse(JSON.stringify(gets)));
      if (turn) for (const work of held.splice(0)) work();
      return {
        at: clock.at, ...(another ? { line: another } : {}), ...(tell ? { tell } : {}), ...(gets !== undefined ? { gets: JSON.stringify(gets) } : {}),
        ...(waits ? { waits } : {}), ...(turn ? { turn } : {}), says, open, changed,
      };
    });
    const kept = one.notes.read();
    const { list, is } = one.store.look();
    const after = numbersOf(list); // first, so that the messages can name what came in with them
    return {
      name, ...(guards ? { guards } : {}), me, peer, card: CARD, holds: numbersOf(listOf(holds)),
      beside: { cards: named(beside.cards ?? before.cards), agents: beside.agents ?? {}, heard: named(beside.heard ?? {}), told: named(beside.told ?? {}), knows: namesIn(beside.knows ?? {}) },
      steps: ran.map((step) => ({ ...step, ...(step.gets === undefined ? {} : { gets: inShort(step.gets) }), says: step.says.map(inShort) })),
      then: { is, holds: after, cards: named(kept.cards), agents: { ...kept.agents }, heard: named(kept.heard), told: named(kept.told), knows: namesIn(kept.knows) },
    };
  } finally { one.end(); }
}
const namesIn = (knows: Record<string, string[]>): Record<string, string[]> => Object.fromEntries(Object.entries(knows).map(([id, keys]) => [id, keys.map(nameOf)]));

/** What the device `from`, holding `list`, says to `to` when they meet. */
async function saysTo(from: string, list: readonly Entry[], to: string): Promise<object> {
  const one = await device(known(from), list, { now: () => BEGIN });
  try {
    const given = one.speaker.give(pub(to));
    if (!given) throw new Error(`${from} has nothing for ${to}`);
    return 'notice' in given ? { t: 'notice', v: 1, notice: given.notice } : listed(given.list);
  } finally { one.end(); }
}
const listed = (list: readonly Entry[], more: object = {}): object => ({ t: 'list', v: 1, list, card: { name: 'Phone of B', kind: 'phone' }, cards: {}, agents: {}, ...more });
const has = (list: readonly Entry[]): object => ({ t: 'have', v: 1, h: digestOf(listOf(list)) });
const ping = (n: string | undefined, list: readonly Entry[]): object => ({ t: 'ping', v: 1, n, h: digestOf(listOf(list)) });

async function talks(): Promise<Talk[]> {
  const own = said('R:A A+B A+C');
  const [, , toC] = own as [Entry, Entry, Entry];
  const withD = said('R:A A+B A+C B+D');
  const without = said('R:A A+B A+C A-C');
  const removal = without.at(-1)!;
  // D came in while B was away, and then D removed B.
  const byD = said('R:A A+B A+C C+D D-B');
  const longAway = await saysTo('D', byD, 'B');
  const theirs = await saysTo('A', without, 'C') as { notice: { chain: Entry[]; removal: Entry } };
  const thief = remove(R, known('X'), [known('B')]);
  const falls = Array.from({ length: 12 }, (_, i) => wrong(add(R, known('B'), key(`new ${i}`))));
  const four = ['E', 'F', 'G', 'H'].map((name) => add(R, known('B'), known(name)));
  const strange = { t: 'have', v: 1, h: digestOf(listOf(said('R:A A+B'))) };
  const card = (name: unknown, kind: unknown = 'phone') => listed(own, { card: { name, kind } });
  const waiting = (count: number, first: object = has(withD)): Step[] => Array.from({ length: count }, (_, i) => ({ gets: i ? has(withD) : first, waits: true }));
  return [
    { name: 'the line opens: the whole list, with the cards and the agents that belong to it and none besides', me: 'A', peer: 'B', holds: without, steps: [{ tell: true }],
      beside: { cards: { [pub('B')]: { name: 'Phone', kind: 'phone', own: true }, [pub('C')]: { name: 'Old PC', kind: 'pc' }, [pub('E')]: { name: 'In no list', kind: 'pc' } }, agents: { [entryId(removal)]: 'Helper', [entryId(four[0]!)]: 'In no list' } } },
    { name: 'the other one holds the same: it knows my removal now', me: 'A', peer: 'B', holds: without, beside: { knows: { [entryId(removal)]: [] } }, steps: [{ tell: true }, { after: 200, gets: has(without) }] },
    { name: 'a list with one more device: taken, answered with the new digest', me: 'A', peer: 'B', holds: own, steps: [{ tell: true }, { after: 500, gets: listed(withD) }] },
    { name: 'a list that knows less: nothing changes, and the digest says what I hold', me: 'A', peer: 'B', holds: withD, steps: [{ gets: listed(own) }] },
    { name: 'the same entries in another order: the digest is the same', me: 'A', peer: 'B', holds: withD, steps: [{ gets: listed([...withD].reverse()) }, { gets: has(withD) }] },
    { name: 'the sender is out here: nothing of its message is taken, and it hears its removal', guards: 'stranger', me: 'A', peer: 'C', holds: without,
      steps: [{ gets: listed([...own, add(R, known('C'), known('T'))], { card: { name: 'I am still here', kind: 'pc' }, cards: { [pub('B')]: { name: 'Another name', kind: 'pc' } } }) }] },
    { name: 'a key that was never in the list: no word, and the line ends', guards: 'stranger', me: 'A', peer: 'X', holds: own, steps: [{ gets: listed([...own, add(R, known('B'), known('X'))]) }] },
    { name: 'heard, from a device that is in: counts for nothing, so it still hears a later removal', guards: 'stranger', me: 'A', peer: 'C', holds: own,
      steps: [{ gets: { t: 'heard', v: 1 } }] },
    { name: 'heard, from the one that is out: nobody has to tell it again, and the line ends', me: 'A', peer: 'C', holds: without, steps: [{ tell: true }, { after: 300, gets: { t: 'heard', v: 1 } }] },
    { name: 'I am removed by a device I have never heard of: first the chain is taken, then the removal is heard', guards: 'stranger', me: 'B', peer: 'D', holds: own.slice(0, 2), steps: [{ gets: longAway }] },
    { name: 'I am removed by one I know', me: 'C', peer: 'A', holds: own, steps: [{ tell: true }, { gets: theirs }] },
    { name: 'a removal signed by a key that is in no chain: I stay in', guards: 'locked-out', me: 'B', peer: 'A', holds: own, steps: [{ gets: { t: 'notice', v: 1, notice: { chain: own, removal: thief } } }] },
    { name: 'a removal with a wrong signature: I stay in', guards: 'locked-out', me: 'C', peer: 'A', holds: own, steps: [{ gets: { ...theirs, notice: { ...theirs.notice, removal: wrong(removal) } } }] },
    { name: 'the removal of another device: I stay in, and it is no news for me', guards: 'locked-out', me: 'B', peer: 'A', holds: own, steps: [{ gets: theirs }] },
    { name: 'a second notice on the same line is not looked at; on a new line it is', guards: 'locked-out', me: 'C', peer: 'A', holds: own,
      steps: [{ gets: { ...theirs, notice: { ...theirs.notice, removal: wrong(removal) } } }, { gets: theirs }, { after: 5_000, line: 'new', gets: theirs }] },
    { name: 'a list that says I am out: taken like every other, and from then on I am out', me: 'C', peer: 'B', holds: own, steps: [{ gets: listed(without) }] },
    { name: 'another digest, and I told what I hold: nothing more to say', me: 'A', peer: 'B', holds: own, steps: [{ tell: true }, { gets: strange }, { gets: strange }, { gets: strange }] },
    { name: 'another digest, and I have not told yet what I hold: the list, once', guards: 'cut', me: 'A', peer: 'B', holds: own, steps: [{ gets: strange }, { gets: strange }] },
    { name: 'my list grows and the digest is another one each time: told again three times in a row and no more', me: 'A', peer: 'B', holds: own,
      steps: four.flatMap((_, i) => [{ after: 5_000, gets: listed([...own, ...four.slice(0, i + 1)]) }, { gets: strange }]) },
    { name: 'the right digest in between ends the count', me: 'A', peer: 'B', holds: own,
      steps: [...four.slice(0, 3).flatMap((_, i) => [{ after: 5_000, gets: listed([...own, ...four.slice(0, i + 1)]) }, { gets: strange }]), { gets: has([...own, ...four.slice(0, 3)]) }, { after: 5_000, gets: listed([...own, ...four]) }, { gets: strange }] },
    { name: 'kinds of messages nobody knows yet: passed over, and the line stays', guards: 'cut', me: 'A', peer: 'B', holds: own, steps: [{ gets: { t: 'later', v: 1, what: [1, 2] } }, { gets: { v: 1 } }, { gets: [] }, { gets: 'list' }, { gets: null }, { gets: 7 }, { gets: listed(own) }] },
    { name: 'fields nobody knows yet and a later version: the list counts all the same', guards: 'cut', me: 'A', peer: 'B', holds: own, steps: [{ gets: { ...listed(withD), v: 2, later: { a: 1 } } }] },
    { name: 'have without a digest: passed over', me: 'A', peer: 'B', holds: own, steps: [{ gets: { t: 'have', v: 1 } }, { gets: { t: 'have', v: 1, h: 5 } }] },
    { name: 'a list that is none: nothing is taken, and it hears mine', me: 'A', peer: 'B', holds: own, steps: [{ gets: { ...listed(own), list: 'all' } }] },
    { name: 'a name with control and format characters and many blanks: one plain line', me: 'A', peer: 'B', holds: own, steps: [{ gets: card('  Study\u0000PC\r\nsecond\u202eline\u2028end\t\t of\u200bit ') }] },
    { name: 'a name of 61 characters outside the first plane: 60 stay, none is cut in half', me: 'A', peer: 'B', holds: own, steps: [{ gets: card('\u{1f4f1}'.repeat(61)) }] },
    { name: 'a name that is longer than 400 units: only the first 400 are looked at', me: 'A', peer: 'B', holds: own, steps: [{ gets: card(`${' '.repeat(398)}abcd`) }] },
    { name: 'no card: an empty name, another kind, a name that is no text; the one from before stays', me: 'A', peer: 'B', holds: own, beside: { cards: { [pub('B')]: { name: 'Phone', kind: 'phone', own: true } } },
      steps: [{ gets: card(' \n\u200b') }, { gets: card('Tablet', 'tablet') }, { gets: card(12) }, { gets: listed(own, { card: 'Phone' }) }] },
    { name: 'cards of others: not of me, not of the sender, not of a key in no list, and never against what a device said of itself', guards: 'stranger', me: 'A', peer: 'B', holds: withD,
      beside: { cards: { [pub('D')]: { name: 'What D said', kind: 'pc', own: true }, [pub('C')]: { name: 'What somebody said', kind: 'pc' } } },
      steps: [{ gets: listed(withD, { cards: { [pub('A')]: { name: 'Your PC, he says', kind: 'pc' }, [pub('B')]: { name: 'Me again', kind: 'pc' }, [pub('C')]: { name: 'C, he says', kind: 'phone' }, [pub('D')]: { name: 'D, he says', kind: 'phone' }, [pub('T')]: { name: 'In no list', kind: 'phone' } } }) }] },
    { name: 'the agent behind an entry: from the signer always, from another one only when nothing is known, never for mine', guards: 'stranger', me: 'A', peer: 'B', holds: said('R:A A+B A+C B+D C+E C+F'),
      beside: { agents: { [entryId(withD[3]!)]: 'Old name', [entryId(add(R, known('C'), known('E')))]: 'What C said' } },
      steps: [{ gets: listed(said('R:A A+B A+C B+D C+E C+F'), { agents: { [entryId(toC)]: 'Not mine', [entryId(withD[3]!)]: 'New name', [entryId(add(R, known('C'), known('E')))]: 'What B says', [entryId(add(R, known('C'), known('F')))]: 'First word', nothing: 'In no list' } }) }] },
    { name: 'one wrong signature among good ones: the good ones are taken, and it is not sure that he knows my removal', guards: 'cut', me: 'A', peer: 'B', holds: without, beside: { knows: { [entryId(removal)]: [] } },
      steps: [{ gets: listed([...without, falls[0]!, add(R, known('B'), known('D'))]) }] },
    { name: 'the same list without a wrong one: he knows my removal', me: 'A', peer: 'B', holds: without, beside: { knows: { [entryId(removal)]: [] } }, steps: [{ gets: listed([...without, add(R, known('B'), known('D'))]) }] },
    { name: 'more than ten wrong signatures: what held until then stays, nothing beside the list counts, no answer, and the line ends', guards: 'stranger', me: 'A', peer: 'B', holds: own,
      steps: [{ gets: listed([...own, add(R, known('B'), known('D')), ...falls], { card: { name: 'Never seen', kind: 'phone' } }) }] },
    { name: 'the list of another person: nothing of it is taken', guards: 'stranger', me: 'A', peer: 'B', holds: own, steps: [{ gets: listed(said('R:A A+B B+T', known('R2'))) }] },
    { name: 'nine messages wait for their turn: the line ends, and nothing of what waited counts', guards: 'stranger', me: 'A', peer: 'B', holds: own, steps: [...waiting(9, listed(withD)), { turn: true }] },
    { name: 'eight messages wait for their turn: the line stays, all of them are heard, and then eight may wait again', guards: 'cut', me: 'A', peer: 'B', holds: own,
      steps: [...waiting(8, listed(withD)), { turn: true }, ...waiting(8), { turn: true }] },
    { name: 'a ping of one that holds the same: the pong with its word and my digest', me: 'A', peer: 'B', holds: own, steps: [{ gets: ping('q1', own) }] },
    { name: 'a ping of one that holds something else: my list first, then the pong', guards: 'cut', me: 'A', peer: 'B', holds: withD, steps: [{ gets: ping('q1', own) }, { after: 200, gets: has(withD) }] },
    { name: 'a ping without a word, or with one of 65 letters: no pong; 64 letters come back', me: 'A', peer: 'B', holds: own, steps: [{ gets: ping(undefined, own) }, { gets: ping('q'.repeat(65), own) }, { gets: ping('q'.repeat(64), own) }] },
    { name: 'a ping of one that is out: no word', guards: 'stranger', me: 'A', peer: 'C', holds: without, steps: [{ gets: ping('q1', own) }] },
    { name: 'a pong nobody asked for: passed over, and no list goes out for it', me: 'A', peer: 'B', holds: withD, steps: [{ gets: { ...ping('q1', own), t: 'pong' } }] },
  ];
}

export async function messages(): Promise<object[]> {
  const all: object[] = [];
  for (const talk of await talks()) all.push(await talked(talk));
  return all;
}

/** How a digest comes about, for lists in more than one order. */
export function digests(): object[] {
  return ['R:A', 'R:A A+B A+C', 'R:A A+B A+C A-C'].map((text) => { const list = listOf(said(text)); return { list: numbersOf(list), digest: digestOf(list) }; });
}

/** `after`: ms since the step before. `spend`: a cost. `may`: whether its signatures are looked at. Neither: only how long it still has to wait. */
interface Turn { after?: number; of?: string; out?: true; spend?: Cost; may?: true; times?: number }
interface Run extends Case { steps: Turn[] }
const MINUTE = 60_000;
const OPEN: Turn = { spend: { messages: 3 } };
const STOPPED: Turn = { spend: { messages: 0, how: 'stopped' } };
const FAILED: Turn = { spend: { messages: 0, how: 'failed' } };

const RUNS: Run[] = [
  { name: 'an honest device: a new line, a few messages, one every five seconds for ever', guards: 'cut', steps: [OPEN, { spend: {}, times: 6 }, ...Array.from({ length: 60 }, (): Turn => ({ after: 5_000, spend: {} })), {}] },
  { name: 'forty messages at once: the next one ends the line, and a minute later it may come again', steps: [{ spend: {}, times: 39 }, { spend: {} }, {}, { after: 59_999 }, { after: 1 }, OPEN] },
  { name: 'what is owed counts: a message of 40 units on top', steps: [{ spend: {}, times: 39 }, { spend: { messages: 41 } }, { after: MINUTE }, { after: 189_999 }, { after: 1 }] },
  { name: 'a new line needs ten units, so that it does not end after the first words', steps: [{ spend: {}, times: 31 }, {}, { after: 5_000 }] },
  { name: 'wrong signatures are paid together: another device with one wrong one has to wait as well, one without any does not', guards: 'cut',
    steps: [{ of: 'thief', spend: { useless: 9 } }, { of: 'second', spend: { useless: 1 } }, { of: 'thief', spend: { useless: 31 } }, { of: 'second', may: true }, { of: 'second' }, { of: 'honest', may: true }, { of: 'honest', spend: { how: 'fine' } }, { of: 'honest' }, { after: 10_000, of: 'second', may: true }] },
  { name: 'the wait grows from one minute to one hour, and a list without fault begins it anew', guards: 'cut',
    steps: [STOPPED, ...Array.from({ length: 7 }, (_, i): Turn => ({ after: MINUTE * 2 ** i, ...STOPPED })), { after: 60 * MINUTE, spend: { how: 'fine' } }, STOPPED] },
  { name: 'this device could not write down what it heard: one minute each time, for that is its own fault', guards: 'cut', steps: [FAILED, { after: MINUTE, ...FAILED }, { after: MINUTE, ...FAILED }, { after: MINUTE, ...FAILED }, { after: MINUTE }] },
  { name: 'the same between two faults of the other one: one minute, and the count goes on where it was', steps: [STOPPED, { after: MINUTE, ...STOPPED }, { after: 2 * MINUTE, ...FAILED }, { after: MINUTE, ...STOPPED }] },
  { name: 'a message with too many wrong signatures: the line ends, though there is room in the account', guards: 'stranger', steps: [{ spend: { messages: 0, useless: 11, how: 'stopped' } }, { after: MINUTE }, { spend: { messages: 0, useless: 11, how: 'stopped' } }] },
  { name: 'a device that is out waits one minute, however often: it has to hear its removal', guards: 'stranger', steps: [{ out: true, ...STOPPED }, { after: MINUTE, out: true, ...STOPPED }, { after: MINUTE, out: true, ...STOPPED }] },
  { name: 'a removal ends the wait of the device at once', guards: 'stranger', steps: [STOPPED, { after: MINUTE, ...STOPPED }, { after: 1_000 }, { out: true }] },
  { name: 'one that is out pays nothing for wrong signatures of others and draws nothing', steps: [{ of: 'thief', spend: { useless: 60, how: 'stopped' } }, { of: 'thief', out: true, may: true }, { of: 'thief', out: true }] },
  { name: 'the clock is set back: the wait is not longer than it was, and nothing comes back for it', guards: 'cut', steps: [STOPPED, { after: -86_400_000 }, { after: MINUTE }] },
];

export function patience(): object[] {
  return RUNS.map(({ name, guards, steps }) => {
    const clock = { at: BEGIN };
    const it = new Patience(() => clock.at);
    return {
      name, ...(guards ? { guards } : {}),
      steps: steps.map(({ after = 0, of = 'one', out = false, spend, may, times = 1 }) => {
        clock.at += after;
        const at = { at: clock.at, of, out };
        if (may) return { ...at, may: it.may(of, out) };
        if (!spend) return { ...at, wait: Math.round(it.left(of, out)) };
        const stays = Array.from({ length: times }, () => it.spend(of, out, spend));
        return { ...at, spend, ...(times > 1 ? { times } : {}), open: stays.every(Boolean), wait: Math.round(it.left(of, out)) };
      }),
    };
  });
}
