// How much the folder sync does while files wait for a member that is away: finding out what has to come reads the records a
// stretch at a time, rests in proportion to how long it took, and starts anew only for something that can change its answer.
// And while a disk takes nothing: a pass that breaks off rests too.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { SAID } from '../../../src/runtime/devices/folders/said.ts';
import { MEMBERS } from '../../../src/runtime/devices/folders/store.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { F, many, Net, waiting, type Pc } from './folders-engine-rig.ts';
import { calm, mesh, places, until } from './folders-rig.ts';
import { settle } from './sync-net.ts';

/** How long until this engine wants to find out again what has to come. */
const next = (engine: Pc['engine']): number => Math.min(engine['actAt'], Math.max(engine['wishAt'], engine['walkAt'])) - performance.now();

/** Every walk through the records of `pc` seems to take `ms` (of a clock that jumps ahead), and is counted. */
function slowly(t: TestContext, pc: Pc, ms: number) {
  const real = performance.now.bind(performance), { store } = pc.engine['o'], { open } = store;
  const seen = { walks: 0, ahead: 0 };
  t.mock.method(performance, 'now', () => real() + seen.ahead);
  store.open = function* () { seen.walks++; yield* open.call(store); seen.ahead += ms; };
  return seen;
}

test('75,000 files that wait for a member that is off: a pass reads their records a stretch at a time, not file by file', async (t) => {
  const { net, b, away, pass } = await waiting(t, { one: 'x' });
  net.off('a');
  const row = b.store.row(F, 'a', 'one')!;
  b.db.tx(() => { for (let i = 1; i < 75_000; i++) b.store.setRow(F, 'a', `many/${i}`, row); });
  let reads = 0;
  for (const name of ['all', 'get'] as const) {
    const read = b.db[name].bind(b.db) as (...args: unknown[]) => unknown;
    t.mock.method(b.db, name, (...args: unknown[]) => { reads++; return read(...args); });
  }
  await pass(b);
  assert.equal(away().length, 75_000, 'each says why it waits');
  assert.ok(reads < 750, `${reads} reads`);
});

test('files that wait for a member that is off: their records are read in one go, and only the first is looked up on its own and asks the disk', async (t) => {
  const { net, b, away, pass } = await waiting(t, many(40));
  net.off('a');
  const { store, source } = b.engine['o'], { rows } = store, { held } = source;
  let reads = 0, disk = 0;
  store.rows = (rel) => { reads++; return rows.call(store, rel); };
  source.held = (sha, size) => { disk++; return held.call(source, sha, size); };
  await pass(b);
  assert.deepEqual([reads, disk, b.tried, away().length], [2, 1, 1, 40], 'the first one finds out that it is off, twice looked up on its way');
});

test('thousands of files that wait for a member do not hold the process: the pass gives way in between', async (t) => {
  const { net, b, pass } = await waiting(t, many(40));
  net.off('a');
  await pass(b); // from here on nothing is asked but the records
  const { store } = b.engine['o'], { open } = store;
  let turns = 0, at = -1, reads = 0, most = 0, on = true;
  const turn = (): void => { turns++; if (on) setImmediate(turn); };
  store.open = function* () {
    for (const stretch of open.call(store)) for (const one of stretch) {
      reads = turns === at ? reads + 1 : 1;
      [at, most] = [turns, Math.max(most, reads)];
      for (const until = performance.now() + 5; performance.now() < until;); // as slow as a big folder's records
      yield new Map([one]);
    }
  };
  setImmediate(turn);
  await pass(b);
  on = false;
  assert.ok(most > 0 && most <= 10, `${most} reads of 5 ms in one block`);
});

test('the slower it is to find out what has to come, the longer it rests: before the next try, and while rows go on arriving', async (t) => {
  const { net, b, pass } = await waiting(t, many(3));
  net.off('a');
  await pass(b);
  assert.ok(next(b.engine) > 25_000 && next(b.engine) <= 30_000, 'a small folder is tried again after 30 s');
  slowly(t, b, 2000);
  for (let i = 0; i < 6; i++) await pass(b); // slow once is no reason to rest long
  assert.ok(next(b.engine) > 110_000, `the next try comes in ${next(b.engine)} ms`);
  for (let i = 0; i < 3; i++) b.engine.poke();
  assert.ok(next(b.engine) > 8000 && next(b.engine) < 12_000, `new rows are taken in ${next(b.engine)} ms`);
  b.engine.poke(0);
  assert.ok(next(b.engine) <= 0, 'what must not wait does not');
});

test('rows that arrive while it finds out what has to come: once more after the rest, not once for every page of them', async (t) => {
  const { net, b, pass } = await waiting(t, many(3));
  net.off('a');
  const { store } = b.engine['o'], { open } = store;
  let pages = 0;
  store.open = function* () {
    for (; pages > 0; pages--) {
      b.engine.poke();
      for (const until = performance.now() + 30; performance.now() < until;);
      yield new Map();
    }
    yield* open.call(store);
  };
  const seen = slowly(t, b, 1000);
  for (let i = 0; i < 3; i++) await pass(b);
  seen.ahead += 60_000; // quiet for long
  [pages, seen.walks] = [12, 0];
  await pass(b);
  await b.engine['queue']; // the passes those pages put in the line
  assert.deepEqual([pages, seen.walks], [0, 1]);
  assert.ok(next(b.engine) > 3000 && next(b.engine) < 10_000, `once more in ${next(b.engine)} ms`);
});

test('a look while that rests is only a look, and what it may have changed is found out after the rest', async (t) => {
  const { net, b, pass } = await waiting(t, many(3));
  net.off('a');
  const seen = slowly(t, b, 5000);
  for (let i = 0; i < 4; i++) await pass(b); // counted as about 1.5 s, so it rests for 7.5 s
  const before = b.engine['listing'];
  seen.walks = 0;
  b.engine.look();
  await until(() => b.engine['listing'] !== before, 'it looked');
  await b.engine['queue'];
  assert.equal(seen.walks, 0);
  await until(() => seen.walks > 0, 'what has to come is found out after the rest, long before the next try', 40_000);
});

test('a folder whose mark cannot be written, as on a full disk: tried once more at once, then after 30 s, and as soon as somebody asks for it', async (t) => {
  const a = new Net(t, 'a').pcs.get('a')!, { setMark } = a.source;
  let tries = 0, full = true;
  a.start({ ...a.source, setMark: async (text) => { tries++; if (full) throw new Error('ENOSPC: no space left on device'); await setMark.call(a.source, text); } });
  await until(() => a.logged.length > 1, 'the first pass broke off, and the one after it');
  await settle();
  await a.engine['queue'];
  assert.deepEqual([tries, a.logged], [2, Array(2).fill('folder sync: a pass broke off')]);
  assert.ok(a.engine['lookAt'] - performance.now() > 25_000, `the next try comes in ${a.engine['lookAt'] - performance.now()} ms`);
  full = false;
  a.engine.look();
  await until(() => a.store.of(F, 'a').link() !== undefined && a.engine['broke'] === 0, 'it is linked, and the next break is a first one again');
});

test('a member that can be reached again: only who missed it goes on, and at once', async (t) => {
  const { net, a, b, pass } = await waiting(t, many(3));
  net.off('a');
  await pass(b);
  net.off();
  b.engine.resume((member) => member === 'c');
  assert.ok(next(b.engine) > 20_000, 'another one changes nothing');
  b.engine.resume((member) => member === 'a');
  await until(() => b.read('many/0') !== undefined && b.engine.problems().size === 0, 'they came');
  assert.deepEqual(b.tree(), a.tree());
});

test('an exchange with a PC starts the copy here only when it misses files of a member there that hands some out', async (t) => {
  const { all: [a, b, c] } = mesh(t, 'a', 'b', 'c');
  a.write('plan.md', 'one');
  const id = await a.folders.set({ name: 'Notes', places: places(a, b, c) }).then(() => [...a.folders['store'].folders().keys()][0]);
  await calm(a, b, c);
  const [engine] = b.engines, store = b.folders['store'], o = engine['o'], { fetch } = o;
  const why = () => engine.problems().get('new.md');
  // Neither b nor c gets the new file: once c had it, b would miss c too.
  for (const one of [...b.engines, ...c.engines]) one['o'].fetch = async () => { throw new WorkforceError('unavailable', 'It cannot be reached now.'); };
  a.write('new.md', 'new');
  for (const one of a.engines) one.look();
  await until(() => why() === SAID.away, 'b misses it');
  for (let quiet = 0, rounds = 0; quiet < 2; quiet = engine['wishAt'] === Infinity ? quiet + 1 : 0, rounds++) {
    assert.ok(rounds < 300, 'the exchanges about it never end');
    await settle();
    await engine['queue'];
  }
  const waits = (what: string) => assert.ok(next(engine) > 5000, what);
  const members = [...store.members(id)], of = (device: string) => members.find(([, member]) => member.device === device)![0];
  assert.deepEqual([engine['bringer'].missed((member) => member === of('a')), engine['bringer'].missed((member) => member === of('c'))], [true, false]);
  b.folders.resume('c');
  waits('nothing is missing from c');
  const state = store.state(id, of('a'))!;
  store.setState(id, of('a'), { ...state, hold: SAID.noMark });
  b.folders.resume('a');
  store.changed(MEMBERS, `${id}/${of('a')}/state`);
  waits('a says itself that its copy rests');
  store.setState(id, of('a'), state);
  o.fetch = fetch;
  store.changed(MEMBERS, `${id}/${of('a')}/state`); // as a copy this PC runs too would write it
  await until(() => b.read('new.md') === 'new', 'it goes on as soon as the copy of a works again');
});
