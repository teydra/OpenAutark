// How the synced folders are counted for whoever looks (folders/counts.ts), and that a big folder never holds the app for it: on
// 25.12.2026 75,452 files waiting in one folder, asked about every 5 s, kept a whole company from answering (6.1.42).

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate as othersTurn } from 'node:timers/promises';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { heads, token, type Row } from '../../../src/runtime/devices/folders/core.ts';
import { Counts, SHOWN, type Count } from '../../../src/runtime/devices/folders/counts.ts';
import { FolderStore } from '../../../src/runtime/devices/folders/store.ts';

const F = 'f1';
type Records = Map<string, Map<string, Row>>;

function setup(t: TestContext, members: string[]): { db: Db; store: FolderStore; write: (records: Records) => void } {
  const db = new Db(':memory:');
  t.after(() => db.close());
  migrate(db);
  const store = new FolderStore(db, () => Date.now());
  store.changed = () => {};
  for (const name of members) store.setMember(F, name, { name: 'Test', device: name, path: `C:\\${name}` });
  return { db, store, write: (records) => db.tx(() => { for (const [rel, rows] of records) for (const [member, row] of rows) store.setRow(F, member, rel, row); }) };
}
const row = (sha: string, vv: Record<string, number>): Row => ({ sha, size: sha.length, at: 1, vv });
const both = (sha: string): Map<string, Row> => new Map(['a', 'b'].map((member) => [member, row(sha, { x: 1, a: 1 })]));
/** `n` files in order, all on a, none on b. */
const waiting = (n: number): Records => new Map(Array.from({ length: n }, (_, i) => [`${String(i).padStart(6, '0')}.txt`, new Map([['a', row('s', { a: 1 })]])]));

/** The same by hand, over all records at once. */
function plain(records: Records, members: string[]): { open: string[]; count: Count } {
  const count: Count = { files: new Map(), waiting: new Map(), conflicts: [], conflictCount: 0 };
  const open: string[] = [];
  const add = (to: Map<string, number>, member: string) => to.set(member, (to.get(member) ?? 0) + 1);
  for (const [path, all] of [...records].sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)))) {
    for (const [member, { sha }] of all) if (sha) add(count.files, member);
    const rows = new Map([...all].filter(([member]) => members.includes(member)).sort(([a], [b]) => (a < b ? -1 : 1)));
    if (new Set(members.map((member) => rows.get(member)?.sha ?? '')).size > 1) open.push(path);
    const versions = heads(rows);
    if (versions.length > 1) { if (++count.conflictCount <= SHOWN) count.conflicts.push({ path, shown: token(rows), versions }); continue; }
    for (const member of members) if ((rows.get(member)?.sha ?? '') !== (versions[0]?.sha ?? '')) add(count.waiting, member);
  }
  return { open, count };
}
const sorted = (count: Count) => ({ ...count, files: [...count.files].sort(), waiting: [...count.waiting].sort() });

test('counted a stretch at a time, a folder stands as it does counted in one go: wherever a stretch ends, whatever the paths and versions are', async (t) => {
  const { db, store, write } = setup(t, ['a', 'b', 'c']);
  const members = ['a', 'b', 'c'];
  let seed = 7;
  const pick = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const names = ['Straße', 'a b', 'A', '日本', '😀', '%_', '~', 'sub/deep', 'sub'];
  for (const paths of [0, 1, 166, 167, 250, 500, 501, 1000, 1700]) {
    db.run('DELETE FROM folder_files');
    const records: Records = new Map();
    for (let i = 0; i < paths; i++) {
      const rows = new Map<string, Row>();
      const kind = pick(6);
      if (kind < 3) for (const member of members) rows.set(member, row('same', { x: 1, a: 1 })); // settled
      else if (kind === 3) rows.set(members[pick(3)], row('new', { a: 1 })); // the others wait
      else if (kind === 4) { rows.set('a', row('from a', { a: 2, x: 1 })); rows.set('b', row('from b', { b: 2, x: 1 })); } // a conflict
      else { rows.set('a', row('', { a: 2, x: 1 })); rows.set('b', row('old', { x: 1 })); } // deleted on a, not on b yet
      if (pick(4) === 0) rows.set('gone', row('left behind', { gone: 1 })); // of a member that left
      records.set(`${names[pick(names.length)]}/${pick(50)}/${i}`, rows);
    }
    write(records);
    const { open, count } = plain(records, members);
    assert.deepEqual([...store.open(F)].flatMap((some) => [...some.keys()]), open, `${paths} paths`);
    assert.deepEqual(sorted(await new Counts(store).of(F, members)), sorted(count), `${paths} paths`);
  }
});

test('75,000 waiting files: no question reads more than a stretch, and everything else has its turn in between', async (t) => {
  const { db, store, write } = setup(t, ['a', 'b']);
  write(waiting(75_000));
  let most = 0, questions = 0;
  const all = db.all;
  db.all = ((...ask: Parameters<Db['all']>) => { const lines = all.apply(db, ask); questions++; most = Math.max(most, lines.length); return lines; }) as Db['all'];
  let turns = 0, on = true;
  const turn = (): void => { turns++; if (on) setImmediate(turn); };
  setImmediate(turn);
  const began = performance.now();
  const count = await new Counts(store).of(F, ['a', 'b']);
  const took = performance.now() - began;
  on = false;
  assert.deepEqual([count.files.get('a'), count.files.get('b'), count.waiting.get('a'), count.waiting.get('b')], [75_000, undefined, undefined, 75_000]);
  assert.ok(most <= 502, `${most} lines in one answer`);
  assert.ok(questions >= 150, `${questions} questions`);
  assert.ok(turns >= Math.min(took / 200, 100), `${turns} turns in ${Math.round(took)} ms`);
  for (const open of store.open(F)) assert.ok(open.size <= 502);
});

test('many small folders, one after another, hold nothing up together: everything else has its turn between them too', async (t) => {
  const { store } = setup(t, ['a', 'b']);
  const folders = Array.from({ length: 30 }, (_, i) => `small${i}`);
  for (const folder of folders) {
    for (const name of ['a', 'b']) store.setMember(folder, name, { name: folder, device: name, path: `C:\\${name}` });
    store.setRow(folder, 'a', 'one.txt', row('s', { a: 1 }));
  }
  let time = 0, seen = 0, longest = 0, on = true;
  t.mock.method(performance, 'now', () => time);
  const { standing } = store;
  store.standing = function* (...ask) { for (const one of standing.apply(store, ask)) { time += 15; yield one; } }; // each under the 20 ms alone
  const turn = (): void => { longest = Math.max(longest, time - seen); seen = time; if (on) setImmediate(turn); };
  setImmediate(turn);
  const counts = new Counts(store);
  try { for (const folder of folders) assert.equal((await counts.of(folder, ['a', 'b'])).waiting.get('b'), 1); } finally { on = false; }
  await othersTurn();
  assert.equal(time, 450);
  assert.ok(longest <= 30, `everything else waited ${longest} ms`);
});

test('who asks while a folder is counted gets that count, and a long one stays the answer for a while', async (t) => {
  const { store, write } = setup(t, ['a', 'b', 'c']);
  write(waiting(2000));
  let time = 0, walks = 0;
  t.mock.method(performance, 'now', () => time);
  const { standing } = store;
  store.standing = function* (...ask) { walks++; for (const one of standing.apply(store, ask)) { time += 10; yield one; } };
  const counts = new Counts(store);
  const first = await Promise.all(Array.from({ length: 50 }, () => counts.of(F, ['a', 'b'])));
  assert.equal(walks, 1, 'fifty at once are one count');
  assert.ok(first.every((one) => one === first[0]));
  const took = time;
  assert.ok(took >= 40, `${took / 10} stretches`);

  store.setRow(F, 'b', '000000.txt', row('s', { a: 1 }));
  time = took + 19 * took;
  assert.equal(await counts.of(F, ['a', 'b']), first[0], 'the page may ask as often as it likes');
  time = took + 20 * took + 1;
  assert.equal((await counts.of(F, ['a', 'b'])).waiting.get('b'), 1999, 'then it is counted anew');
  assert.equal(walks, 2);
  await counts.of(F, ['a', 'c']);
  assert.equal(walks, 3, 'other members are another count');
  counts.forget(F);
  await counts.of(F, ['a', 'c']);
  assert.equal(walks, 4, 'after a decision the old count is gone');
});

test('a small folder is counted anew for everyone who asks; a count that failed is no answer for the next one', async (t) => {
  const { db, store, write } = setup(t, ['a', 'b']);
  write(new Map([['one.txt', both('s')], ['two.txt', new Map([['a', row('s', { a: 1 })]])]]));
  const counts = new Counts(store);
  assert.equal((await counts.of(F, ['a', 'b'])).waiting.get('b'), 1);
  store.setRow(F, 'b', 'two.txt', row('s', { a: 1 }));
  assert.equal((await counts.of(F, ['a', 'b'])).waiting.get('b'), undefined);
  const all = db.all;
  db.all = () => { throw new Error('busy'); };
  await assert.rejects(counts.of(F, ['a', 'b']), /busy/);
  db.all = all;
  assert.equal((await counts.of(F, ['a', 'b'])).files.get('b'), 2);
});

test('however long a count took, it is the answer for two minutes at most', async (t) => {
  const { store, write } = setup(t, ['a', 'b']);
  write(waiting(2000));
  let time = 0;
  t.mock.method(performance, 'now', () => time);
  const { standing } = store;
  store.standing = function* (...ask) { for (const one of standing.apply(store, ask)) { time += 60 * 60_000; yield one; } }; // the PC slept in between
  const counts = new Counts(store);
  const first = await counts.of(F, ['a', 'b']);
  time += 2 * 60_000 - 1;
  assert.equal(await counts.of(F, ['a', 'b']), first);
  time += 1;
  assert.notEqual(await counts.of(F, ['a', 'b']), first);
});

test('a count that starts right after a decision is kept for nobody: the files it was about are read again first', async (t) => {
  const { store, write } = setup(t, ['a', 'b']);
  write(waiting(2000));
  let time = 0;
  t.mock.method(performance, 'now', () => time);
  const { standing } = store;
  store.standing = function* (...ask) { for (const one of standing.apply(store, ask)) { time += 10; yield one; } };
  const counts = new Counts(store);
  counts.forget(F); // a click that was refused: the file had changed, its new record comes a moment later
  assert.equal((await counts.of(F, ['a', 'b'])).waiting.get('b'), 2000);
  store.setRow(F, 'b', '000000.txt', row('s', { a: 1 }));
  assert.equal((await counts.of(F, ['a', 'b'])).waiting.get('b'), 1999, 'the next look sees the new record');
  time = 59_000; // a big folder: its second look comes late
  await counts.of(F, ['a', 'b']);
  store.setRow(F, 'b', '000001.txt', row('s', { a: 1 }));
  assert.equal((await counts.of(F, ['a', 'b'])).waiting.get('b'), 1998, 'a new record that comes late is seen as well');
  time = 60_000;
  const later = await counts.of(F, ['a', 'b']);
  assert.equal(await counts.of(F, ['a', 'b']), later, 'after that a long count stays the answer again');
});

test('decisions in quick succession: one walk at a time counts the folder, and each answer knows what was decided before it was asked for', async (t) => {
  const { store, write } = setup(t, ['a', 'b']);
  write(waiting(10_000));
  let time = 0, walks = 0, going = 0, most = 0;
  t.mock.method(performance, 'now', () => time);
  const { standing } = store;
  store.standing = function* (...ask) {
    walks++;
    most = Math.max(most, ++going);
    try { for (const one of standing.apply(store, ask)) { time += 10; yield one; } } finally { going--; }
  };
  const counts = new Counts(store);
  const decide = (i: number) => { store.setRow(F, 'b', `${String(i).padStart(6, '0')}.txt`, row('s', { a: 1 })); counts.forget(F); return counts.of(F, ['a', 'b']); };
  const first = counts.of(F, ['a', 'b']);
  await othersTurn();
  const atOnce = await Promise.all([first, ...Array.from({ length: 15 }, (_, i) => decide(i))]);
  assert.deepEqual([walks, most], [2, 1], 'the one under way, and one for all that asked since');
  assert.ok(atOnce.slice(1).every((one) => one === atOnce[1]));
  assert.equal(atOnce[1].waiting.get('b'), 9985);

  const later: Array<Promise<Count>> = [];
  for (let i = 15; i < 30; i++) { later.push(decide(i)); await othersTurn(); }
  for (const [i, one] of (await Promise.all(later)).entries()) assert.ok(one.waiting.get('b')! <= 9984 - i, `answer ${i}: ${one.waiting.get('b')} wait`);
  assert.equal(most, 1);
  assert.equal((await counts.of(F, ['a', 'b'])).waiting.get('b'), 9970);
});

test('a count that breaks off: only who asked for it hears of it, those that waited for the next one get theirs, for their own members', async (t) => {
  const { store, write } = setup(t, ['a', 'b']);
  write(waiting(10_000));
  let walks = 0;
  const { standing } = store;
  store.standing = function* (...ask) {
    const first = ++walks === 1;
    let stretches = 0;
    for (const one of standing.apply(store, ask)) { if (first && ++stretches > 1) throw new Error('the disk is gone'); yield one; }
  };
  const counts = new Counts(store);
  const broken = counts.of(F, ['a', 'b']);
  counts.forget(F);
  const [one, next, alone] = await Promise.allSettled([broken, counts.of(F, ['a', 'b']), counts.of(F, ['a'])]);
  assert.match(String(one.status === 'rejected' && one.reason), /the disk is gone/);
  assert.equal(next.status === 'fulfilled' && next.value.waiting.get('b'), 10_000);
  assert.deepEqual(alone.status === 'fulfilled' && sorted(alone.value), { files: [['a', 10_000]], waiting: [], conflicts: [], conflictCount: 0 });
  assert.equal(walks, 3);
});
