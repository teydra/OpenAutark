// The day's reads at the database are used up, writes still go: the state after many server restarts on a busy day. Thousands
// of devices come back then and ask for their number again and again, while new ones are being set up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LIMITS } from '../src/limits.ts';
import { createNumbers, type NumberAnswer, type PersonProof } from '../src/numbers.ts';
import { memoryStore } from './people.ts';

const MINUTE = 60_000;
const claim = (index: number): PersonProof => ({ root: '', long: index.toString(16).padStart(64, '0'), number: String(100_000_000 + index), links: [] });

/** A server whose database refuses reads until `back`, and a clock the test moves. `random` repeats, so every run is the same. */
function setup(back = Infinity) {
  const store = memoryStore();
  const clock = { now: Date.parse('2027-01-05T20:00:00Z') };
  const start = clock.now;
  const { get } = store;
  const refused: number[] = [];
  store.get = (number) => {
    if (clock.now - start >= back) return get(number);
    refused.push(clock.now - start);
    return Promise.reject(new Error('the read answered 429'));
  };
  const lines: string[] = [];
  let seed = 1;
  const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  const numbers = createNumbers({ store, limits: { ...DEFAULT_LIMITS, numbersPerDayTotal: 16_000 }, now: () => clock.now, random, log: (message) => lines.push(message) });
  return { store, clock, start, refused, lines, numbers };
}

test('reads are refused, writes go: with 2,000 devices asking again, every new number is taken at once', async () => {
  const back = 60 * MINUTE;
  const { store, clock, start, refused, lines, numbers } = setup(back);
  const devices = 2_000;
  // When each device asks next: all came back within the first minute after the server's restart.
  const due = new Map<number, number>();
  for (let index = 0; index < devices; index++) { store.records.set(claim(index).number, { long: claim(index).long }); due.set(index, (index * MINUTE) / devices); }
  const asked: number[] = [];
  let fresh = devices;
  let last = 0;
  for (let at = 0; at < back + 10 * MINUTE && due.size; at += 1_000) {
    clock.now = start + at;
    const now = [...due].filter(([, when]) => when <= at).map(([index]) => index);
    const taking = at < back && at % 5_000 === 0 ? [claim(fresh++), claim(fresh++)] : []; // two new numbers every five seconds
    const [answers, taken] = await Promise.all([
      Promise.all(now.map((index) => numbers.have(claim(index), `a${index}`))),
      Promise.all(taking.map((proof) => numbers.take(proof, `b${proof.number}`))),
    ]);
    for (const answer of taken) assert.deepEqual(answer, { yes: true }, `a new number ${at / 1000} s after the start`);
    answers.forEach((answer: NumberAnswer, place) => {
      if ('yes' in answer) { assert.ok(answer.yes && at >= back, 'a yes only from the database'); due.delete(now[place]); last = at; return; }
      assert.equal(answer.error, 'busy');
      assert.ok(answer.wait >= 1 && answer.wait <= 300, `told to wait ${answer.wait} s`);
      due.set(now[place], at + answer.wait * 1000);
    });
    asked.push(now.length);
  }
  const calm = asked.slice(10 * 60, back / 1000); // once the rest has its full length
  const average = calm.reduce((sum, many) => sum + many, 0) / calm.length;
  assert.ok(average < devices / 140, `${average} questions a second`);
  assert.ok(Math.max(...calm) < devices / 20, `${Math.max(...calm)} in the busiest second`);
  assert.ok(new Set(refused).size < 40, `the database was asked at ${new Set(refused).size} moments in an hour`);
  assert.ok(lines.length < 40, `${lines.length} lines in the log`);
  assert.equal(due.size, 0, 'every device has its number again');
  assert.ok(last - back <= 5 * MINUTE, `the last one ${(last - back) / 1000} s after the reads were back`);
});

test('a take that needs a refused read waits alone, and the next outage begins with a short rest again', async () => {
  const back = 20_000;
  const { store, clock, start, numbers, refused } = setup(back);
  store.records.set(claim(1).number, { long: claim(1).long }); // its first answer got lost, so it takes the same number again
  assert.deepEqual(await numbers.take(claim(1), 'x'), { error: 'busy', wait: 5 });
  assert.deepEqual(await numbers.take(claim(2), 'y'), { yes: true });
  clock.now += 5_000;
  const many = await Promise.all(Array.from({ length: 50 }, (_, index) => numbers.have(claim(100 + index), `z${index}`)));
  assert.ok(many.every((answer) => 'error' in answer && answer.wait >= 10 && answer.wait <= 15), 'fifty refused together make the rest longer once');
  clock.now = start + back;
  assert.deepEqual(await numbers.take(claim(1), 'x'), { yes: true });
  store.get = () => Promise.reject(new Error('no answer'));
  assert.deepEqual(await numbers.have(claim(3), 'x'), { error: 'busy', wait: 5 });
  assert.equal(refused.length, 51);
});

test('writes that are refused do not hold up a device that only has its number confirmed', async () => {
  const { store, numbers } = setup(0);
  store.records.set(claim(1).number, { long: claim(1).long });
  store.create = () => Promise.reject(new Error('the write answered 429'));
  assert.deepEqual(await numbers.take(claim(2), 'x'), { error: 'busy', wait: 5 });
  assert.deepEqual(await numbers.have(claim(1), 'y'), { yes: true });
});
