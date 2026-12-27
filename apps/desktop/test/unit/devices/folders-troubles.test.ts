// What the folder sync does when a file cannot be placed again and again (a folder that became read-only, a full drive, a phone
// that refuses one file, a virus scanner that takes it): it tries ever more seldom, the other files arrive meanwhile, and what
// was set aside goes back at once. And that a look somebody waits for is not put off. Throwaway folders only.

import assert from 'node:assert/strict';
import { mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { SAID } from '../../../src/runtime/devices/folders/said.ts';
import { OWN } from '../../../src/runtime/devices/folders/source.ts';
import { F, Net, setup, shaOf, waiting, type Pc } from './folders-engine-rig.ts';
import { until } from './folders-rig.ts';

const EROFS = 'EROFS: read-only file system, open';

/** The engines' clock, which can jump ahead. */
function clock(t: TestContext) {
  const real = performance.now.bind(performance), seen = { ahead: 0 };
  t.mock.method(performance, 'now', () => real() + seen.ahead);
  return seen;
}

/** Looks a few times, as a folder does in which somebody works. */
async function looks(pc: Pc): Promise<void> {
  for (let i = 0; i < 5; i++) {
    const before = pc.engine['listing'];
    pc.engine['rested'] = 0;
    pc.engine.look();
    await until(() => pc.engine['listing'] !== before, 'it looked');
    await pc.engine['queue'];
  }
}

test('a file that cannot be written: tried once more at once, then after 30 s and ever more seldom; the others arrive meanwhile', async (t) => {
  const { net, a, b, pass } = await waiting(t, { bad: 'bad' });
  const time = clock(t), { source } = b.engine['o'], { append, mark } = source;
  let tries = 0, refuses = true;
  source.append = async (sha, offset, bytes) => {
    if (refuses && sha === shaOf('bad')) { tries++; throw new Error(EROFS); }
    await append.call(source, sha, offset, bytes);
  };
  b.engine.poke(0);
  await until(() => tries > 1, 'it is tried once more');
  a.write('good', 'good');
  await until(() => { a.engine.look(); net.tell(); return b.read('good') === 'good'; }, 'another file arrives');
  await looks(b);
  assert.deepEqual([tries, b.engine.problems().get('bad')], [2, EROFS]);
  assert.equal(b.logged.filter((line) => line.includes('placement')).length, 1, 'the log has the same reason once');
  assert.ok(b.engine['actAt'] - performance.now() <= 30_000, 'the next try has its time');

  for (const [after, count] of [[30_000, 3], [30_000, 3], [30_000, 4], [60_000, 4], [60_000, 5]]) {
    time.ahead += after;
    await pass(b);
    assert.equal(tries, count);
  }
  for (let i = 0; i < 6; i++) { time.ahead += 10 * 60_000; await pass(b); }
  assert.equal(tries, 11, 'it never rests longer than ten minutes');

  source.mark = async () => ({ missing: 'The drive is out.' });
  await pass(b);
  source.mark = mark;
  await pass(b);
  assert.equal(tries >= 12, true, 'a folder that was away starts from the beginning');

  refuses = false;
  time.ahead += 10 * 60_000;
  await pass(b);
  assert.deepEqual([b.read('bad'), b.engine.problems().size], ['bad', 0]);
});

test('an error without a word is named too, and a newer version does not wait out the rest of the one before', async (t) => {
  const { net, a, b } = await waiting(t, { bad: 'bad' });
  const { source } = b.engine['o'], { append } = source;
  let tries = 0;
  source.append = async (sha, offset, bytes) => {
    if (sha === shaOf('bad')) { tries++; throw new Error(''); }
    await append.call(source, sha, offset, bytes);
  };
  b.engine.poke(0);
  await until(() => tries > 1, 'it is tried once more');
  await looks(b);
  assert.deepEqual([tries, b.engine.problems().get('bad')], [2, SAID.busy]);
  assert.ok(b.engine['actAt'] - performance.now() <= 30_000, 'the next try has its time');

  a.write('bad', 'repaired');
  await until(() => { a.engine.look(); net.tell(); return b.read('bad') === 'repaired'; }, 'the newer version comes at once');
});

test('a new version that breaks off each time after the old one was set aside: the old one is back at once, not after the rest', async (t) => {
  const { a, b, net } = await waiting(t, {});
  const { source } = b.engine['o'];
  let tries = 0;
  source.put = async (rel, { aside }) => {
    tries++;
    mkdirSync(path.dirname(b.file(`${OWN}/${aside}`)), { recursive: true });
    renameSync(b.file(rel), b.file(`${OWN}/${aside}`));
    throw new Error('UNKNOWN: unknown error, open');
  };
  a.write('f', 'new');
  await until(() => { a.engine.look(); net.tell(); return tries > 1; }, 'it is tried once more');
  await until(() => b.read('f') === 'f', 'the old one is back');
  await looks(b);
  assert.deepEqual([tries, b.read('f'), b.store.of(F, 'b').notes().size], [2, 'f', 0]);
});

test('an old version that cannot go back to its place: what else changed here goes out, it never counts as deleted, and it goes back once it can', async (t) => {
  const { a, b, net } = await waiting(t, {});
  const { source } = b.engine['o'], { put, back } = source;
  let stuck = true, asked = 0;
  source.put = async (rel, change) => {
    if (!stuck) return put.call(source, rel, change);
    mkdirSync(path.dirname(b.file(`${OWN}/${change.aside}`)), { recursive: true });
    renameSync(b.file(rel), b.file(`${OWN}/${change.aside}`));
    throw new Error('UNKNOWN: unknown error, open');
  };
  source.back = async (...of) => {
    if (!stuck) return back.apply(source, of);
    asked++;
    throw new Error('EPERM: operation not permitted, link');
  };
  a.write('f', 'new');
  await until(() => { a.engine.look(); net.tell(); return asked > 0; }, 'it was set aside, and cannot go back');
  b.write('own', 'own');
  await until(() => { b.engine.look(); net.tell(); return a.read('own') === 'own'; }, 'a new file goes out');
  await looks(b);
  assert.deepEqual([b.read('f'), b.store.rows(F, 'f').get('b')?.sha, a.read('f')], [undefined, shaOf('f'), 'new']);
  assert.equal(b.engine.problems().get('f'), 'EPERM: operation not permitted, link');
  assert.equal(b.logged.filter((line) => line.includes('set aside')).length, 1);
  const rest = b.engine['lookAt'] - performance.now();
  assert.ok(rest > 5000 && rest <= 30_000, `the next look has its time: ${rest}`);
  b.store.setRow(F, 'c', 'f', { sha: shaOf('other'), size: 5, at: 1, vv: { 'cccccccc-1': 1 } }); // a third member changed it too: a conflict
  assert.equal(await b.settle('f', 'a'), 'EPERM: operation not permitted, link', 'a decision says what it waits for');
  b.db.run("DELETE FROM folder_files WHERE member = 'c'");

  stuck = false;
  b.engine.look();
  await until(() => b.read('f') === 'new', 'the old one went back, and the new one took its place');
  await b.engine['queue'];
  assert.deepEqual([b.store.of(F, 'b').notes().size, b.engine.problems().size, b.trash()], [0, 0, []]); // replaced by a newer one, not dropped
});

test('a file that seems changed at each try although no look finds a change: that rests too', async (t) => {
  const { b } = await waiting(t, { odd: 'odd' });
  const { source } = b.engine['o'];
  let tries = 0;
  source.put = async () => { tries++; return 'changed'; }; // as when a virus scanner takes what was just brought
  b.engine.poke(0);
  await until(() => tries > 1, 'it is tried once more');
  await looks(b);
  assert.deepEqual([tries, b.engine.problems().get('odd')], [2, SAID.broken]);
});

test('a decision in a folder that came back from a backup: it is linked anew, and read at once', async (t) => {
  const [, a] = await setup(t, ['a'], { f: 'f' });
  await a.engine.stop();
  a.start({ ...a.source, watch: () => () => {} });
  const mine = () => a.store.of(F, 'a').mine().get('f')?.sha;
  await until(() => a.engine['listing'] !== undefined, 'it looked');
  await a.engine['queue'];
  assert.ok(a.engine['lookAt'] - performance.now() > 50_000, 'nothing is due');
  await a.source.setMark(`${F} a from-a-backup`);
  assert.equal(await a.settle('f', 'a'), SAID.anew);
  await until(() => mine() === shaOf('f'), 'its files are read once more');
});

test('a look asked for while a pass breaks off is tried at once, also after one that broke off and has rested', async (t) => {
  const a = new Net(t, 'a').pcs.get('a')!;
  let lists = 0;
  a.start({ ...a.source, watch: () => () => {}, list: async () => {
    if (++lists === 2) a.engine.look(); // as a phone does that goes just now
    if (lists < 3) throw new Error('The list broke off.');
    return a.source.list();
  } });
  await until(() => a.logged.length === 1, 'the first list broke off');
  await a.engine['queue'];
  assert.ok(a.engine['lookAt'] - performance.now() > 25_000, 'that one rests');
  a.engine.look();
  await until(() => a.engine['listing'] !== undefined, 'the third list comes at once');
  assert.equal(lists, 3);
});
