// The desk of a device that others ask to be let in (desk.ts), 29.12.2026: anybody can ask under a number, so it is flooded here, sat
// in, copied and left alone, and the person's own device still gets in or she is told why not. A room in memory stands for the relays.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { b64url, hex, own } from '../../../src/shared/bytes.ts';
import { FRESH } from '../../../src/shared/link/crypto.ts';
import type { Ask, Take, Word } from '../../../src/shared/link/find/messages.ts';
import type { Meeting } from '../../../src/shared/link/find/roots.ts';
import { Asker } from '../../../src/shared/link/typed/asker.ts';
import { Desk, type Asked, type DeskSpec } from '../../../src/shared/link/typed/desk.ts';
import { digitsSecret, type Done } from '../../../src/shared/link/typed/proof.ts';
import type { Carrier } from '../../../src/shared/link/typed/rules.ts';
import { PAIRING_VECTORS } from '../../link-vectors/pairing.ts';
import { key, verify } from '../person/people.ts';
import { FakeTime, MINUTE, SECOND } from './find-net.ts';
import { fromHex } from './helpers.ts';

type What = Ask | Take | Word;
interface Line { from: string; word: Word }
const file = JSON.parse(PAIRING_VECTORS.committed()) as { ceremonies: { want: string; asker: string; taker: string; began: { place: string; root: string; relayPlace: string; sought: { number: string } }; words: Line[] }[] };
const company = file.ceremonies.find(({ want }) => want === 'company')!;
const wordOf = (w: string, from: string): Word => company.words.find((line) => line.word.w === w && line.from === from)!.word;
const began: Meeting = { root: own(fromHex(company.began.root)), place: own(fromHex(company.began.relayPlace)) };
const RIGHT = digitsSecret('4071');
const WRONG = digitsSecret('9999');

/** A company's PC at its desk, and as many askers as a test wants. */
class Hall {
  readonly time = new FakeTime();
  readonly said: { by: string; what: What }[] = [];
  readonly came: Asked[] = [];
  readonly over: string[] = [];
  readonly desk: Desk;
  private readonly ears = new Set<{ by: string; root: string; hear(what: What): void }>();
  private readonly takes: ((take: Take) => void)[] = [];

  constructor(change: Partial<DeskSpec> = {}) {
    const me = key(company.taker);
    const who = wordOf('who', 'taker') as Extract<Word, { w: 'who' }>;
    const { w: _w, ...answer } = wordOf('done', 'taker') as Done;
    this.desk = new Desk({ timers: this.time.timers, verify, fresh: FRESH }, this.carrier('desk'), {
      takes: ['company'], places: 1, place: company.began.place, began, me: { key: me.pub, sign: me.sign },
      who: () => ({ id: who.id, chain: who.chain }), admit: async () => answer,
      changed: () => {}, came: (one) => { this.came.push(one); }, over: (_, end) => { this.over.push(end.ok ? 'in' : end.why); }, ...change,
    });
  }
  carrier(by: string): Carrier {
    const out = (root: string, what: What): void => {
      this.said.push({ by, what });
      this.time.timers.set(() => {
        if ('t' in what) { if (what.t === 'ask') this.desk.hear(what, 'internet'); else for (const take of this.takes) take(what); return; }
        for (const ear of this.ears) if (ear.root === root && ear.by !== by) ear.hear(structuredClone(what));
      }, 20);
    };
    return {
      send: (body) => out('', body),
      talk: (meeting, word, sign) => {
        const ear = { by, root: hex(meeting.root), hear: (what: What) => { sign(); void word(what as Word); } };
        this.ears.add(ear);
        return { say: async (one) => { out(ear.root, one); return true; }, close: () => { this.ears.delete(ear); } };
      },
    };
  }
  /** Somebody who shows 4071. */
  asker(by: string): Asker {
    const me = key(company.asker);
    const { w: _w, proof: _p, key: _k, sig: _s, ...about } = wordOf('mine', 'asker') as Extract<Word, { w: 'mine' }>;
    const asker = new Asker({ timers: this.time.timers, verify, fresh: FRESH }, this.carrier(by), {
      want: 'company', kind: 'pc', place: company.began.place, began, secret: RIGHT, sought: { number: company.began.sought.number },
      me: { key: me.pub, sign: me.sign }, about, keep: async () => {},
    });
    this.takes.push((take) => asker.heard(take));
    return asker;
  }
  get fromDesk(): What[] { return this.said.filter(({ by }) => by === 'desk').map(({ what }) => what); }
}
const strange = async (): Promise<Ask> => ({ t: 'ask', q: hex(FRESH.bytes(16)), rk: b64url((await FRESH.x25519()).pub), kind: 'pc', want: 'company' });

test('100 strangers ask at once: one is shown, it rings once, nothing goes out, and no digits go to the internet', async () => {
  const hall = new Hall();
  for (let i = 0; i < 100; i++) hall.desk.hear(await strange(), 'internet');
  await hall.time.advance(SECOND);
  const [shown, ...more] = hall.desk.list();
  assert.deepEqual([more.length, hall.came.length, hall.fromDesk.length, hall.desk.crowded], [0, 1, 0, true]);
  assert.equal(await hall.desk.enter(shown!.q, RIGHT), 'crowded');
  await hall.time.advance(SECOND);
  assert.deepEqual(hall.fromDesk, []);
  assert.equal(shown!.left, 3);
});

test('through that flood a request on the own network has its place, is shown first and gets in', async () => {
  const hall = new Hall();
  for (let i = 0; i < 100; i++) hall.desk.hear(await strange(), 'internet');
  const mine = hall.asker('mine');
  await hall.time.advance(SECOND);
  hall.desk.hear(hall.said.find(({ by }) => by === 'mine')!.what as Ask, 'home');
  assert.deepEqual([hall.desk.list()[0]!.q, hall.desk.list()[0]!.lane, hall.desk.list().length], [mine.q, 'home', 2]);
  const entered = hall.desk.enter(mine.q, RIGHT);
  await hall.time.advance(2 * SECOND);
  assert.equal(await entered, 'right');
  assert.equal((await mine.end).ok, true);
});

test('digits are taken again five minutes after the last refused one', async () => {
  const hall = new Hall();
  hall.desk.hear(await strange(), 'internet');
  hall.desk.hear(await strange(), 'internet');
  await hall.time.advance(4 * MINUTE);
  assert.equal(hall.desk.crowded, true);
  await hall.time.advance(MINUTE + SECOND);
  assert.equal(hall.desk.crowded, false);
});

test('the same request by both ways is one, and takes the place at home when that is free', async () => {
  const hall = new Hall();
  const ask = await strange();
  hall.desk.hear(ask, 'internet');
  hall.desk.hear(ask, 'home');
  assert.deepEqual([hall.desk.list().length, hall.desk.list()[0]!.lane, hall.came.length, hall.desk.crowded], [1, 'home', 1, false]);
  hall.desk.hear(await strange(), 'internet');
  assert.equal(hall.desk.list().length, 2);
});

test('somebody copies the number of a request with a key of his own: no digits go out', async () => {
  const hall = new Hall();
  const real = await strange();
  hall.desk.hear({ ...real, rk: (await strange()).rk }, 'internet');
  hall.desk.hear(real, 'internet');
  assert.equal(hall.desk.list().length, 1);
  assert.equal(await hall.desk.enter(real.q, RIGHT), 'crowded');
});

test('it leaves 30 s after its last ask, and an old copy of it does not come back', async () => {
  const hall = new Hall();
  const ask = await strange();
  hall.desk.hear(ask, 'internet');
  await hall.time.advance(20 * SECOND);
  hall.desk.hear(ask, 'internet');
  await hall.time.advance(20 * SECOND);
  assert.equal(hall.desk.list().length, 1);
  await hall.time.advance(11 * SECOND);
  hall.desk.hear(ask, 'internet');
  assert.deepEqual([hall.desk.list(), hall.over, hall.desk.crowded, hall.fromDesk], [[], ['gone'], false, []]);
});

test('what may not be asked under this number is dropped without a trace', async () => {
  const hall = new Hall();
  hall.desk.hear({ ...await strange(), want: 'device' }, 'internet');
  assert.deepEqual([hall.desk.list(), hall.came, hall.desk.crowded], [[], [], false]);
});

test('typed digits: a slip, then the right ones; a no before that says nothing to the other side', async () => {
  const hall = new Hall();
  const mine = hall.asker('mine');
  await hall.time.advance(SECOND);
  let entered = hall.desk.enter(mine.q, WRONG);
  await hall.time.advance(2 * SECOND);
  assert.deepEqual([await entered, hall.desk.list()[0]!.left], ['wrong', 2]);
  entered = hall.desk.enter(mine.q, RIGHT);
  await hall.time.advance(2 * SECOND);
  assert.deepEqual([await entered, (await mine.end).ok, hall.over], ['right', true, ['in']]);

  const other = new Hall();
  const asks = other.asker('mine');
  await other.time.advance(SECOND);
  other.desk.decline(asks.q);
  await other.time.advance(SECOND);
  assert.deepEqual([other.over, other.fromDesk, await other.desk.enter(asks.q, RIGHT)], [['stopped'], [], 'gone']);
});

test('with a code nobody types: it goes on at once, and three that do not hold end it', async () => {
  const hall = new Hall({ secret: RIGHT });
  const mine = hall.asker('mine');
  await hall.time.advance(2 * SECOND);
  assert.deepEqual([(await mine.end).ok, hall.over], [true, ['in']]);

  const wrong = new Hall({ secret: WRONG });
  const asks = wrong.asker('mine');
  await wrong.time.advance(5 * SECOND);
  assert.deepEqual([await asks.end, wrong.over], [{ ok: false, why: 'wrong' }, ['wrong']]);
});
