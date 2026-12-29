// What carries a pairing (paths.ts, home.ts), 29.12.2026: a whole ceremony over the relays alone, in the home network alone and over both,
// with the real words library, relays and sockets inside this process.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { own, utf8 } from '../../../src/shared/bytes.ts';
import type { Wire } from '../../../src/shared/link/channel.ts';
import { FRESH } from '../../../src/shared/link/crypto.ts';
import type { Finder } from '../../../src/shared/link/find/finder.ts';
import type { Word } from '../../../src/shared/link/find/messages.ts';
import { sealKey, sealMessage, type Meeting } from '../../../src/shared/link/find/roots.ts';
import { Asker, type AskerEnd } from '../../../src/shared/link/typed/asker.ts';
import { Desk } from '../../../src/shared/link/typed/desk.ts';
import { Home, MAX_FRAME } from '../../../src/shared/link/typed/home.ts';
import { overRelays, Paths } from '../../../src/shared/link/typed/paths.ts';
import { digitsSecret, type Done } from '../../../src/shared/link/typed/proof.ts';
import type { Lane } from '../../../src/shared/link/typed/rules.ts';
import { PAIRING_VECTORS } from '../../link-vectors/pairing.ts';
import { key, verify } from '../person/people.ts';
import { bytes, MINUTE, Net, SECOND, type FakeTime } from './find-net.ts';
import { fromHex } from './helpers.ts';

const file = JSON.parse(PAIRING_VECTORS.committed()) as { ceremonies: { want: string; asker: string; taker: string; began: { place: string; root: string; relayPlace: string; sought: { number: string } }; words: { from: string; word: Word }[] }[] };
const company = file.ceremonies.find(({ want }) => want === 'company')!;
const wordOf = (w: string, from: string): Word => company.words.find((line) => line.word.w === w && line.from === from)!.word;
const began: Meeting = { root: own(fromHex(company.began.root)), place: own(fromHex(company.began.relayPlace)) };
const SECRET = digitsSecret('4071');
const { w: _w, ...ANSWER } = wordOf('done', 'taker') as Done;
/** Close to what one word can hold (design 2.6). */
const LONG = 85_000;

/** A socket in memory: what one side sends the other gets; `close` ends both. */
class End implements Wire {
  other!: End;
  shut = false;
  private readonly hears: ((data: Uint8Array, isText: boolean) => void)[] = [];
  private readonly closes: (() => void)[] = [];
  private readonly time: FakeTime;
  constructor(time: FakeTime) { this.time = time; }
  send(data: Uint8Array | string): void {
    if (this.shut) throw new Error('closed');
    this.time.timers.set(() => { if (!this.shut) for (const hear of this.other.hears) hear(typeof data === 'string' ? utf8(data) : data, typeof data === 'string'); }, 2);
  }
  close(): void { for (const one of [this, this.other]) if (!one.shut) { one.shut = true; for (const run of one.closes) run(); } }
  onMessage(listener: (data: Uint8Array, isText: boolean) => void): void { this.hears.push(listener); }
  onClose(listener: () => void): void { this.closes.push(listener); }
}

/** A company's PC with its desk, and a PC that shows 4071. */
class House {
  readonly net = new Net(6);
  readonly time = this.net.time;
  readonly homes = { asker: new Home(this.time.timers, () => this.time.at), desk: new Home(this.time.timers, () => this.time.at) };
  /** The ways a question came by, each once. */
  readonly lanes: Lane[] = [];
  readonly kept: Done[] = [];
  admitted = 0;
  readonly desk: Desk;
  readonly deskPaths: Paths;
  finder: Finder | undefined;
  end: AskerEnd | undefined;

  constructor({ relays = true, answer = ANSWER }: { relays?: boolean; answer?: Omit<Done, 'w'> } = {}) {
    if (relays) this.finder = this.net.finder('desk');
    const me = key(company.taker);
    const who = wordOf('who', 'taker') as Extract<Word, { w: 'who' }>;
    this.deskPaths = new Paths({ internet: overRelays((spec) => this.finder?.way(spec)), home: this.homes.desk }, {
      began, takes: 'ask', heard: (ask, lane) => { if (ask.t === 'ask') { if (!this.lanes.includes(lane)) this.lanes.push(lane); this.desk.hear(ask, lane); } },
    });
    this.desk = new Desk({ timers: this.time.timers, verify, fresh: FRESH }, this.deskPaths, {
      takes: ['company'], places: 1, place: company.began.place, began, me: { key: me.pub, sign: me.sign },
      who: () => ({ id: who.id, chain: who.chain }), admit: async () => { this.admitted++; return answer; },
      changed: () => {}, came: () => {}, over: () => {},
    });
  }
  ask(relays = true): void {
    const me = key(company.asker);
    const { w: _1, proof: _2, key: _3, sig: _4, ...about } = wordOf('mine', 'asker') as Extract<Word, { w: 'mine' }>;
    const finder = relays ? this.net.finder('asker') : undefined;
    const paths = new Paths({ internet: overRelays((spec) => finder?.way(spec)), home: this.homes.asker }, {
      began, takes: 'take', heard: (take) => { if (take.t === 'take') asker.heard(take); },
    });
    const asker: Asker = new Asker({ timers: this.time.timers, verify, fresh: FRESH }, paths, {
      want: 'company', kind: 'pc', place: company.began.place, began, secret: SECRET, sought: { number: company.began.sought.number },
      me: { key: me.pub, sign: me.sign }, about, keep: async (done) => { this.kept.push(done); },
    });
    void asker.end.then((end) => { this.end = end; });
  }
  /** A socket between the two; the asker's end of it. */
  plug(): End {
    const [mine, theirs] = [new End(this.time), new End(this.time)];
    mine.other = theirs;
    theirs.other = mine;
    this.homes.desk.join(theirs);
    this.homes.asker.join(mine);
    return mine;
  }
  /** The person types the digits of the request on the screen. */
  async type(): Promise<void> { void this.desk.enter(this.desk.list()[0]!.q, SECRET); await this.time.advance(10 * SECOND); }
  isIn(): void { assert.deepEqual([this.end?.ok, this.kept.length, this.admitted], [true, 1, 1]); }
}

test('over the relays alone', async () => {
  const house = new House();
  house.ask();
  await house.time.advance(5 * SECOND);
  assert.deepEqual(house.lanes, ['internet']);
  await house.type();
  house.isIn();
  house.net.stop();
});

for (const late of [300, 2 * SECOND]) test(`the one that lets in hears the relays only ${late} ms after the first question: it need not wait long for the next`, async () => {
  const house = new House({ relays: false });
  house.ask();
  await house.time.advance(late);
  house.finder = house.net.finder('desk');
  house.deskPaths.again();
  await house.time.advance(4 * SECOND);
  assert.deepEqual(house.lanes, ['internet']);
  await house.type();
  house.isIn();
  house.net.stop();
});

test('in the home network alone, with no relay; the first question reaches a socket that stands later', async () => {
  const house = new House({ relays: false });
  house.ask(false);
  await house.time.advance(3 * SECOND);
  house.plug();
  await house.time.advance(100);
  assert.deepEqual(house.lanes, ['home']);
  await house.type();
  house.isIn();
});

test('both at once: one request in the home place, let in once and kept once', async () => {
  const house = new House();
  house.plug();
  house.ask();
  await house.time.advance(5 * SECOND);
  assert.deepEqual([...house.lanes].sort(), ['home', 'internet']);
  assert.deepEqual(house.desk.list().map(({ lane }) => lane), ['home']);
  await house.type();
  house.isIn();
  house.net.stop();
});

test('the socket breaks after the digits were typed: the relays bring the rest', async () => {
  const house = new House();
  const mine = house.plug();
  house.ask();
  await house.time.advance(5 * SECOND);
  void house.desk.enter(house.desk.list()[0]!.q, SECRET);
  mine.close();
  await house.time.advance(20 * SECOND);
  house.isIn();
  house.net.stop();
});

for (const relays of [true, false]) test(`a very large company comes whole, ${relays ? 'over the relays' : 'in the home network'}`, async () => {
  const grant = 'g'.repeat(LONG);
  const house = new House({ relays, answer: { ...ANSWER, grant } });
  if (!relays) house.plug();
  house.ask(relays);
  await house.time.advance(5 * SECOND);
  await house.type();
  await house.time.advance(MINUTE);
  assert.equal(house.kept[0]?.grant, grant);
  house.net.stop();
});

test('finding is switched off and on again: a new device is heard afterwards', async () => {
  const house = new House();
  await house.time.advance(5 * SECOND);
  house.finder!.stop();
  house.finder = undefined;
  house.deskPaths.again();
  house.finder = house.net.finder('desk again');
  house.deskPaths.again();
  house.ask();
  await house.time.advance(5 * SECOND);
  await house.type();
  house.isIn();
  house.net.stop();
});

test('a socket that floods, sends bytes or too long a frame is closed; one that knows no root is heard by nobody', async () => {
  const house = new House({ relays: false });
  const strange = await sealMessage(await sealKey(bytes(32)), utf8('{}'), bytes(12));
  for (const [what, times, ends] of [[strange, 100, false], [strange, 301, true], ['x'.repeat(MAX_FRAME + 1), 1, true], [bytes(10), 1, true]] as const) {
    const mine = house.plug();
    for (let i = 0; i < times; i++) if (!mine.shut) mine.send(what);
    await house.time.advance(SECOND);
    assert.equal(mine.shut, ends);
  }
  assert.deepEqual(house.lanes, []);
});
