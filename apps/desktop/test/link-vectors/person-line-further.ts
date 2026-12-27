// One group of person-line-v1.json: what goes over a line beside the list (runtime/person/talk.ts): messages of further kinds, asks
// with their answers, and the round that asks for news. What the fields mean stands in person-line.ts.
// Owns: the inputs of `further`, and how they are run. Never: changes the code it runs.

import { fromB64url } from '../../src/runtime/devices/keys.ts';
import { digestOf, Line } from '../../src/runtime/person/line.ts';
import { Patience } from '../../src/runtime/person/patience.ts';
import { Kinds, Talk, type Answered, type News, type Told } from '../../src/runtime/person/talk.ts';
import type { SecureChannel } from '../../src/shared/link/index.ts';
import { standingOf } from '../../src/shared/person/index.ts';
import { listOf, said } from '../unit/person/people.ts';
import { fakeTimers } from '../unit/person/timers.ts';
import { BEGIN, device, inShort, known, nameOf, numbersOf, type Case } from './person-line-base.ts';

/** What somebody does who deals with a kind: gives the body back, throws, or does not end before the step `ends`. */
type Does = 'gives' | 'throws' | 'waits';
interface Step {
  after?: number; line?: 'new' | 'gone'; gets?: object; learns?: string; ends?: true;
  sends?: { kind: string; body: unknown }; asks?: { kind: string; body: unknown; ms: number }; refresh?: number;
}
interface Further extends Case { holds: string; handles?: Record<string, Does>; steps: Step[] }

const [ME, PEER] = ['A', 'B'];
const pub = (name: string): string => known(name).pub;
/** Encryption is not there, so everything that follows from a step is done after a few rounds of the event loop. */
const settle = async (): Promise<void> => { for (let i = 0; i < 4; i++) await new Promise((resolve) => { setImmediate(resolve); }); };

async function ran({ name, guards, holds, handles = {}, steps }: Further): Promise<object> {
  const time = fakeTimers(BEGIN);
  const one = await device(known(ME), said(holds), { now: time.now });
  try {
    const kinds = new Kinds();
    const patience = new Patience(time.now);
    let got: object[] = [];
    let ends: (() => void)[] = [];
    for (const [kind, does] of Object.entries(handles)) kinds.on(kind, async ({ from, body, ask }: Told) => {
      got.push({ kind, from: nameOf(from), body, ask });
      if (does === 'throws') throw new Error('on purpose');
      if (does === 'waits') await new Promise<void>((resolve) => { ends.push(resolve); });
      return body;
    });

    /** The words this device drew itself, in order: "$1" in the file. */
    const drawn: string[] = [];
    let says: string[] = [];
    let line: Line | undefined;
    let open = false;
    let hear: (message: unknown) => void = () => undefined;
    const talk: Talk = new Talk({
      kinds, clock: { now: time.now } as never, timers: time.timers, line: () => (open ? line : undefined),
      others: () => { const { me, list } = one.store.look(); return [...standingOf(list!).in].filter((key) => key !== me && key === pub(PEER)); }, dial: () => undefined,
    });
    const gone = (): void => { if (open) { open = false; talk.ended(line!); } };
    const lineNow = (): void => {
      gone();
      open = true;
      const channel = {
        peerPub: fromB64url(pub(PEER)), onMessage: (listener: typeof hear) => { hear = listener; }, onClose: () => undefined, close: gone,
        send: (message: { t: string; id?: string; n?: string }) => {
          const own = message.t === 'ping' ? message.n : message.t === 'answer' ? undefined : message.id;
          if (own !== undefined) drawn.push(own);
          says.push(JSON.stringify(message, (_, value: unknown) => (typeof value === 'string' && drawn.includes(value) ? `$${drawn.indexOf(value) + 1}` : value)));
        },
      } as unknown as SecureChannel;
      const out = (): boolean => !standingOf(one.store.look().list!).in.has(pub(PEER));
      line = new Line(channel, {
        store: one.store, speaker: one.speaker, notes: one.notes, clock: { now: time.now } as never, card: () => ({ name: 'My own device', kind: 'pc' }), changed: () => undefined, noted: () => undefined, further: talk,
      }, { may: () => patience.may(pub(PEER), out()), spend: (cost) => patience.spend(pub(PEER), out(), cost) }, (work) => { work(); });
      talk.opened(line);
    };
    lineNow();

    let answers: object[] = [];
    let news: News[] = [];
    let asks = 0;
    const shown: object[] = [];
    for (const { after = 0, line: other, gets, learns, ends: over, sends, asks: ask, refresh } of steps) {
      [says, got, answers, news] = [[], [], [], []];
      time.run(after);
      await settle();
      if (other === 'gone') gone(); else if (other) lineNow();
      if (learns && !one.speaker.take(pub('C'), said(learns))?.news) throw new Error(`${name}: nothing new`);
      if (over) for (const end of ends.splice(0)) end();
      let went: boolean | undefined;
      if (sends) went = talk.send(pub(PEER), sends.kind, sends.body);
      if (ask) {
        const number = ++asks;
        void talk.ask(pub(PEER), ask.kind, ask.body, ask.ms).then((answer: Answered) => { answers.push({ ask: number, ...answer }); });
      }
      if (refresh !== undefined) void talk.refresh(refresh).then((given) => { news.push(given); });
      // Told as it lies in the file, so a word this device drew stands there by its number.
      const text = gets && JSON.stringify(gets);
      if (text) hear(JSON.parse(text, (_, value: unknown) => (typeof value === 'string' && /^\$\d+$/.test(value) ? drawn[Number(value.slice(1)) - 1] ?? value : value)));
      await settle();
      shown.push({
        at: time.at, ...(other ? { line: other } : {}), ...(learns ? { learns: numbersOf(listOf(said(learns))) } : {}), ...(over ? { ends: over } : {}), ...(sends ? { sends } : {}), ...(ask ? { asks: ask } : {}),
        ...(refresh !== undefined ? { refresh } : {}), ...(text ? { gets: inShort(text) } : {}),
        says: says.map(inShort), open, ...(went !== undefined ? { went } : {}), ...(got.length ? { handled: got } : {}), ...(answers.length ? { answers } : {}),
        ...(news.length ? { news: news.map(({ heard, silent }) => ({ heard: heard.map(nameOf), silent: silent.map(nameOf) })) } : {}),
      });
    }
    talk.stop();
    for (const end of ends.splice(0)) end();
    await settle();
    return { name, ...(guards ? { guards } : {}), me: ME, peer: PEER, holds: numbersOf(listOf(said(holds))), handles, steps: shown };
  } finally { one.end(); }
}

const OWN = 'R:A A+B A+C';
const MORE = 'R:A A+B A+C B+D';
const OUT = 'R:A A+B A+C C-B';
const h = (list: string): string => digestOf(listOf(said(list)));
const word = (t: string, b?: unknown): object => ({ t, v: 1, b });
const ask = (id: string, t = 'echo', b: unknown = 'word'): object => ({ t, v: 1, id, b });
const answer = (id: string, more: object): object => ({ t: 'answer', v: 1, id, ...more });
const list = (text: string, more: object = {}): object => ({ t: 'list', v: 1, list: listOf(said(text)), card: { name: 'Phone of B', kind: 'phone' }, cards: {}, agents: {}, ...more });
const echo: Record<string, Does> = { echo: 'gives' };
const slow: Record<string, Does> = { slow: 'waits' };

const CASES: Further[] = [
  { name: 'a message of a further kind: it is handled once, and nothing is said back', holds: OWN, handles: echo, steps: [{ gets: word('echo', { a: [1, 'two'] }) }] },
  { name: 'an ask: the answer has its id and what the handler gave', holds: OWN, handles: echo, steps: [{ gets: ask('x1', 'echo', { a: [1, 'two'] }) }] },
  { name: 'a kind nobody has here: a message is passed over, an ask hears "unknown", and the line stays', guards: 'cut', holds: OWN, steps: [{ gets: word('later.kind', 1) }, { gets: ask('x1', 'later.kind') }] },
  { name: 'the handler throws: the ask hears "failed", a message hears nothing, and the line stays', guards: 'cut', holds: OWN, handles: { bad: 'throws' }, steps: [{ gets: ask('x1', 'bad') }, { gets: word('bad') }] },
  { name: 'a handler that takes its time does not hold up the line: a list and a ping are answered meanwhile', guards: 'cut', holds: OWN, handles: slow,
    steps: [{ gets: ask('x1', 'slow') }, { gets: list(MORE) }, { gets: { t: 'ping', v: 1, n: 'q1', h: h(MORE) } }, { after: 60_000, ends: true }] },
  { name: 'three asks are at work: the fourth hears "busy", and when one is done there is room again', holds: OWN, handles: { ...slow, ...echo },
    steps: [{ gets: ask('x1', 'slow') }, { gets: ask('x2', 'slow') }, { gets: ask('x3', 'slow') }, { gets: ask('x4') }, { ends: true }, { gets: ask('x5') }] },
  { name: 'the same id while it is at work: one handler and one answer', holds: OWN, handles: slow, steps: [{ gets: ask('x1', 'slow') }, { gets: ask('x1', 'slow') }, { ends: true }] },
  { name: 'an id of 65 letters, or one that is no text: passed over; 64 letters are answered', holds: OWN, handles: echo, steps: [{ gets: ask('x'.repeat(65)) }, { gets: { ...ask('x'), id: 7 } }, { gets: ask('x'.repeat(64)) }] },
  { name: 'the sender is out here: nothing it says is handled, and it hears no answer', guards: 'stranger', holds: OUT, handles: echo, steps: [{ gets: word('echo') }, { gets: ask('x1') }, { gets: { t: 'ping', v: 1, n: 'q1', h: h(OUT) } }] },
  { name: 'it is taken out while its ask is at work: no answer leaves', guards: 'stranger', holds: OWN, handles: slow, steps: [{ gets: ask('x1', 'slow') }, { learns: OUT, ends: true }] },
  { name: 'it is taken out: nothing goes to it any more, no message, no ask, no ping', guards: 'stranger', holds: OWN,
    steps: [{ sends: { kind: 'echo', body: 1 } }, { after: 1_000, learns: OUT, sends: { kind: 'echo', body: 2 } }, { asks: { kind: 'echo', body: 3, ms: 5_000 } }, { refresh: 5_000 }] },
  { name: 'after my last word on a line nothing counts any more, also no answer', guards: 'stranger', holds: OWN, handles: { ...echo, ...slow },
    steps: [{ gets: ask('x1', 'slow') }, { asks: { kind: 'echo', body: 1, ms: 5_000 } }, { gets: list('R:A A+B A+C B!') }, { gets: ask('x2') }, { gets: answer('$1', { b: 'late' }) }, { ends: true }, { after: 5_000 }] },
  { name: 'I ask: the first answer with that id counts, a second one does not', holds: OWN, steps: [{ asks: { kind: 'echo', body: 1, ms: 5_000 } }, { gets: answer('$1', { b: 'one' }) }, { gets: answer('$1', { b: 'two' }) }] },
  { name: 'an answer with an id that nobody asked for: passed over, and the ask waits on', guards: 'stranger', holds: OWN, steps: [{ asks: { kind: 'echo', body: 1, ms: 5_000 } }, { gets: answer('x1', { b: 'other' }) }, { gets: { t: 'answer', v: 1, b: 'none' } }, { gets: answer('$1', { b: 'mine' }) }] },
  { name: 'the time is over: "silent", and an answer after that counts for nothing', holds: OWN, steps: [{ asks: { kind: 'echo', body: 1, ms: 5_000 } }, { after: 4_999 }, { after: 1 }, { gets: answer('$1', { b: 'late' }) }] },
  { name: 'the line ends: the ask ends with it, and its answer on the next line counts for nothing', guards: 'stranger', holds: OWN, steps: [{ asks: { kind: 'echo', body: 1, ms: 5_000 } }, { line: 'gone' }, { after: 1_000, line: 'new', gets: answer('$1', { b: 'late' }) }] },
  { name: 'no line: nothing is asked, "away"', holds: OWN, steps: [{ line: 'gone' }, { asks: { kind: 'echo', body: 1, ms: 5_000 } }, { sends: { kind: 'echo', body: 1 } }] },
  { name: 'why there is no answer: "busy", "unknown", and every other word is "failed"', holds: OWN,
    steps: ['busy', 'unknown', 'failed', 'a word from later'].flatMap((no, i): Step[] => [{ after: 5_000, asks: { kind: 'echo', body: i, ms: 1_000 } }, { gets: answer(`$${i + 1}`, { no }) }]) },
  { name: 'news: the other one says it holds the same: heard, and for a minute it is not asked again', holds: OWN,
    steps: [{ refresh: 5_000 }, { gets: { t: 'pong', v: 1, n: '$1', h: h(OWN) } }, { after: 59_000, refresh: 5_000 }, { after: 1_000, refresh: 5_000 }] },
  { name: 'news: a line that stands and says nothing is not heard', guards: 'stranger', holds: OWN, steps: [{ refresh: 5_000 }, { after: 4_999 }, { after: 1 }] },
  { name: 'news: it holds more: its list first and then the pong, and it is heard only with both', guards: 'stranger', holds: OWN, steps: [{ refresh: 5_000 }, { gets: list(MORE) }, { gets: { t: 'pong', v: 1, n: '$1', h: h(MORE) } }] },
  { name: 'news: a pong with another digest and no list: not heard, and it hears my list', guards: 'stranger', holds: OWN, steps: [{ refresh: 5_000 }, { gets: { t: 'pong', v: 1, n: '$1', h: h(MORE) } }, { after: 5_000 }] },
  { name: 'news: a pong to another ping: it knows pings and did not answer this one, so it is not heard', guards: 'stranger', holds: OWN, steps: [{ refresh: 5_000 }, { gets: { t: 'pong', v: 1, n: 'x1', h: h(OWN) } }, { after: 5_000 }] },
  { name: 'news: an older app that knows no ping: its digest after the ask counts when it is mine, at the end of the time', guards: 'cut', holds: OWN, steps: [{ refresh: 5_000 }, { after: 1_000, gets: { t: 'have', v: 1, h: h(OWN) } }, { after: 4_000 }] },
  { name: 'news: no line yet: the list on the line that is opened then counts at once', holds: OWN, steps: [{ line: 'gone' }, { refresh: 5_000 }, { after: 2_000, line: 'new', gets: list(OWN) }] },
  { name: 'news: on a new line a message of a further kind or an answer says nothing of the list: heard only with its list', guards: 'stranger', holds: OWN, handles: echo,
    steps: [{ line: 'gone' }, { refresh: 5_000 }, { after: 1_000, line: 'new', gets: word('echo') }, { gets: answer('x1', { b: 1 }) }, { gets: list(MORE) }] },
  { name: 'news: a device that never answered a ping: a message of a further kind says nothing of the list, so it is not heard', guards: 'stranger', holds: OWN, handles: echo,
    steps: [{ refresh: 5_000 }, { after: 1_000, gets: word('echo') }, { after: 4_000 }] },
];

export async function further(): Promise<object[]> {
  const all: object[] = [];
  for (const one of CASES) all.push(await ran(one));
  return all;
}
