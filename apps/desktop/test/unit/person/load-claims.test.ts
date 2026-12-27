// Real lists of test PCs. Nothing received from the old PC changes a list.
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import fs, { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import { removeText, type Entry } from '../../../src/shared/person/index.ts';
import { Claims } from '../../../src/runtime/person/companies/claims.ts';
import { Loads } from '../../../src/runtime/person/companies/loads.ts';
import { DAY, joins, meet, pc, removes, type Pc } from './pcs.ts';

test('crossed removals: the old PC warns, including a later child, until this holder answers for exactly one key', async (t) => {
  const desk = await pc(t, 'desk'), old = await pc(t, 'old'), other = await pc(t, 'other');
  await desk.speaker.begin();
  await joins(old, desk);
  await joins(other, desk);
  meet(old, desk);
  const warning = removes(old, other.me);
  const first = removes(other, old.me);
  assert.ok(typeof warning === 'object' && typeof first === 'object');
  meet(desk, other);
  const questions = new Claims(desk.store);
  const before = desk.store.look().list;
  questions.warn(old.me, [{ ...warning, sig: first.sig }]);
  questions.warn(other.me, [warning]);
  assert.equal(questions.blocks(other.me), false);
  questions.warn(old.me, [warning]);
  assert.equal(questions.blocks(other.me), true);
  assert.deepEqual(desk.store.look().list, before);
  const later = await pc(t, 'later');
  await joins(later, other);
  meet(desk, other);
  const next = new Claims(desk.store);
  assert.equal(next.blocks(later.me), true);
  assert.equal(next.mine(other.me, later.me), false);
  assert.equal(next.mine(other.me, old.me), true);
  for (let i = 0; i < 50; i++) next.warn(old.me, [warning]);
  assert.equal(new Claims(desk.store).blocks(other.me), false);
  assert.deepEqual(next.waiting(), [{ key: later.me, by: old.me }]);
});

test('a late warning can name the holder above the asker; fifty old keys do not reopen an answered question', async (t) => {
  const desk = await pc(t, 'desk'), child = await pc(t, 'child');
  await desk.speaker.begin();
  await joins(child, desk);
  const local = desk.store.look();
  const root = local.root!, me = desk.me;
  const list: Entry[] = [...local.list!];
  const past = Array.from({ length: 51 }, () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const by = publicKey.export({ format: 'jwk' }).x!;
    // Model the history as the holder has already checked it. Every new warning must still be signed.
    list.push({ t: 'add', root, by: me, key: by, join: '', yes: '', sig: '' }, { t: 'leave', root, by, sig: '' });
    const warn = (key: string) => ({
      t: 'remove', root, by, out: [key], stay: [],
      sig: sign(null, Buffer.from(removeText(root, by, [key], [])), privateKey).toString('base64url'),
    });
    return { by, warn };
  });
  const questions = new Claims({ companies: desk.store.companies, look: () => ({ ...local, list }) });
  const [first, ...others] = past;
  questions.warn(first.by, [...others.slice(0, 12).map((one) => one.warn(first.by)), first.warn(me)]);
  assert.deepEqual(questions.waiting(), [{ key: child.me, by: first.by }]);
  assert.ok(questions.mine(child.me, first.by));
  for (const { by, warn } of others) questions.warn(by, [warn(child.me)]);
  assert.equal(questions.blocks(child.me), false);
});

test('the holder tells a device that was off; no borrowed authors, duplicates, grants or notices older than 90 days', async (t) => {
  const desk = await pc(t, 'desk'), other = await pc(t, 'other');
  await desk.speaker.begin();
  await joins(other, desk);
  let changes = 0;
  const book = new Loads(desk.store, desk.now, () => { changes++; });
  const one = { id: 'm'.repeat(22), holder: desk.me, person: other.me, at: desk.now(), key: 'k'.repeat(22), name: 'Laptop',
    company: 'Test', on: 'Desk', silent: ['Kitchen'], agent: 'Helper' };
  book.hear(other.me, [one]);
  book.hear(desk.me, [one]);
  assert.equal(book.note({ ...one, holder: other.me, person: desk.me }), false, 'only what this device gave');
  assert.equal(book.note({ ...one, company: ' ' }), false, 'what the list would drop is not noted');
  assert.deepEqual([changes, book.all()], [0, []]);
  const open = { ...one, unconfirmed: true as const };
  let heard = 0;
  const there = new Loads(other.store, other.now, () => { heard++; });
  assert.ok(book.note(Object.assign({ grant: 'discarded' }, open)));
  desk.day = 1;
  assert.ok(book.note({ ...open, at: desk.now(), name: 'Renamed', agent: 'Another' }), 'the same request again');
  assert.equal(changes, 1);
  assert.deepEqual(new Loads(desk.store, desk.now, () => {}).all(), [open], 'a restart keeps it, as it was first written');
  there.hear(desk.me, book.mine());
  there.hear(desk.me, book.mine());
  assert.ok(there.settle(one.id));
  assert.deepEqual([heard, there.all()], [1, [open]], 'heard twice is written once, and only the holder takes a receipt');
  assert.ok(book.settle('n'.repeat(22)), 'one that is not there');
  assert.ok(book.settle(one.id));
  assert.ok(book.settle(one.id));
  assert.equal(changes, 2, 'the receipt settles it');
  assert.ok(book.note(open), 'it stands there, settled');
  assert.deepEqual([changes, book.all()], [2, [one]], 'and nothing opens it again');
  there.hear(desk.me, book.mine());
  assert.deepEqual(there.mine(), []);
  assert.deepEqual(there.all(), [one]);
  other.day = 91;
  assert.deepEqual(there.all(), []);
});

const given = (holder: Pc, person: Pc, n: number, at = holder.now()) => ({
  id: String(n).padStart(22, '0'), holder: holder.me, person: person.me, at, key: 'k'.repeat(22), name: 'Laptop', company: 'Test', on: 'Desk', silent: [],
});

test('fifty for each device: whatever another one says, also with its clock ahead, no add from here and none of a third one is lost', async (t) => {
  const desk = await pc(t, 'desk'), other = await pc(t, 'other'), third = await pc(t, 'third');
  await desk.speaker.begin();
  await joins(other, desk);
  await joins(third, desk);
  const book = new Loads(desk.store, desk.now, () => {});
  const count = (holder: Pc) => book.all().filter((one) => one.holder === holder.me).length;
  book.hear(third.me, [given(third, desk, 1)]);
  assert.ok(book.note(given(desk, other, 1)));
  for (const first of [100, 200]) book.hear(other.me, Array.from({ length: 50 }, (_, i) => given(other, desk, first + i, desk.now() + 2 * DAY)));
  assert.deepEqual([desk, other, third].map(count), [1, 50, 1]);
  assert.ok(book.all().every(({ at }) => at === desk.now()), 'nothing is newer than now');
  for (let n = 2; n <= 50; n++) assert.ok(book.note(given(desk, other, n)));
  desk.day = -1;
  assert.ok(book.note(given(desk, other, 51)), 'the clock here was set back');
  assert.deepEqual([book.mine()[0]?.id, ...[desk, other, third].map(count)], ['51'.padStart(22, '0'), 50, 50, 1]);
});

test('late receipts, the oldest first: the newest add stays, and one that is gone does not come back', async (t) => {
  const desk = await pc(t, 'desk'), other = await pc(t, 'other');
  await desk.speaker.begin();
  await joins(other, desk);
  const book = new Loads(desk.store, desk.now, () => {});
  const adds = Array.from({ length: 51 }, (_, i) => ({ ...given(desk, other, i + 1, desk.now() - 51 + i), key: String(i + 1).padStart(22, 'k'), unconfirmed: true as const }));
  for (const one of adds) assert.ok(book.note(one));
  const [newest, ...before] = adds.slice(1).toReversed();
  assert.deepEqual(book.mine(), [newest, ...before]);
  for (const { id } of adds.slice(0, 50)) assert.ok(book.settle(id));
  assert.deepEqual(book.mine(), [newest, ...before.map(({ unconfirmed: _, ...one }) => one)]);
});

test('the same company given to the same device again and again pushes out no other company, also of the same name, and no other device', async (t) => {
  const desk = await pc(t, 'desk'), other = await pc(t, 'other'), third = await pc(t, 'third');
  await desk.speaker.begin();
  await joins(other, desk);
  await joins(third, desk);
  const book = new Loads(desk.store, desk.now, () => {});
  const at = (n: number) => desk.now() - 100 + n;
  assert.ok(book.note({ ...given(desk, other, 1, at(1)), key: 'o'.repeat(22) }));
  assert.ok(book.note(given(desk, third, 2, at(2))));
  for (let n = 3; n <= 60; n++) assert.ok(book.note(given(desk, other, n, at(n))));
  assert.deepEqual(book.mine().map(({ id }) => Number(id)), [...Array.from({ length: 48 }, (_, i) => 60 - i), 2, 1]);
});

test('a hand-over on its way is on the disk and is not said, until it stands, goes, or its app is gone', async (t) => {
  const desk = await pc(t, 'desk'), other = await pc(t, 'other');
  await desk.speaker.begin();
  await joins(other, desk);
  const book = new Loads(desk.store, desk.now, () => {});
  const open = (n: number) => ({ ...given(desk, other, n), unconfirmed: true as const });
  const way = (n: number) => ({ ...open(n), way: true as const });
  const ids = (one = book) => one.all().map(({ id }) => Number(id));
  assert.ok(book.note(way(1)));
  assert.deepEqual([book.all(), book.mine()], [[], []]);
  assert.ok(book.end(open(1).id, true));
  assert.deepEqual(book.mine(), [open(1)]);
  assert.ok(book.end(open(1).id, false));
  assert.deepEqual(ids(), [1], 'one that stands does not go');
  assert.ok(book.note(way(2)) && book.end(open(2).id, false) && book.end(open(9).id, true));
  assert.deepEqual(ids(), [1]);
  assert.ok(book.note(way(3)) && book.settle(open(3).id), 'the receipt can be there first');
  assert.ok(book.end(open(3).id, false));
  assert.deepEqual(book.mine(), [given(desk, other, 3), open(1)]);
  assert.ok(book.note(way(4)));
  for (const [later, seen] of [[179_999, false], [180_000, true], [-1, true]] as const) {
    assert.equal(ids(new Loads(desk.store, () => desk.now() + later, () => {})).includes(4), seen, 'after a crash the device may be in: ' + later);
  }
  book.hear(other.me, [{ ...given(other, desk, 5), way: true }]);
  assert.ok(ids().includes(5), 'the word of another device hides nothing');
  assert.ok(book.note(way(6)) && book.note(way(6)) && book.end(open(6).id, false));
  assert.ok(ids().includes(6), 'asked again while the end of the first try is unknown: the device may be in');
});

test('those on their way push out nothing that was given', async (t) => {
  const desk = await pc(t, 'desk'), other = await pc(t, 'other');
  await desk.speaker.begin();
  await joins(other, desk);
  const book = new Loads(desk.store, desk.now, () => {});
  for (let n = 1; n <= 50; n++) assert.ok(book.note({ ...given(desk, other, n, desk.now() - 100 + n), key: String(n).padStart(22, 'k') }));
  for (let n = 51; n <= 53; n++) assert.ok(book.note({ ...given(desk, other, n), key: String(n).padStart(22, 'k'), way: true }));
  for (let n = 51; n <= 53; n++) assert.ok(book.end(String(n).padStart(22, '0'), false));
  assert.equal(book.mine().length, 50);
  assert.equal(book.note({ ...given(desk, other, 60, desk.now() - 200), key: 'old'.padStart(22, 'k') }), false, 'one too old to stay does not stand');
});

test('written, but the history cannot be read right after: it stands, and a clear no still takes it away', async (t) => {
  const desk = await pc(t, 'desk'), other = await pc(t, 'other');
  await desk.speaker.begin();
  await joins(other, desk);
  const book = new Loads(desk.store, desk.now, () => {});
  const file = desk.store.companies + '.loads', { renameSync: rename, readFileSync: read } = fs, one = given(desk, other, 1);
  let held = false;
  t.mock.method(fs, 'renameSync', ((from, to) => { rename(from, to); if (to === file) held = true; }) as typeof rename);
  t.mock.method(fs, 'readFileSync', ((...args: Parameters<typeof read>) => {
    if (held && args[0] === file) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return read(...args);
  }) as typeof read);
  syncBuiltinESMExports();
  try { assert.ok(book.note({ ...one, unconfirmed: true, way: true })); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.ok(held);
  assert.ok(book.end(one.id, false));
  assert.deepEqual([book.all(), JSON.parse(read(file, 'utf8')).loads], [[], []]);
});

test('two companies of this PC at one history: nobody writes beside the other, and what it wrote meanwhile stays', async (t) => {
  const desk = await pc(t, 'desk'), other = await pc(t, 'other');
  await desk.speaker.begin();
  await joins(other, desk);
  const book = new Loads(desk.store, desk.now, () => {}), twin = new Loads(desk.store, desk.now, () => {});
  const lock = desk.store.companies + '.loads.lock', { writeFileSync: write, unlinkSync: unlink } = fs;
  write(lock, JSON.stringify({ pid: process.pid }));
  assert.equal(book.note(given(desk, other, 1)), false);
  assert.deepEqual(book.all(), []);
  assert.ok(book.settle(given(desk, other, 1).id), 'nothing to write, nothing to wait for');
  unlink(lock);
  let turn = 0, busy = 2;
  t.mock.method(fs, 'writeFileSync', ((...args: Parameters<typeof write>) => {
    if (args[0] === lock && !turn++) assert.ok(twin.note(given(desk, other, 2)));
    write(...args);
  }) as typeof write);
  t.mock.method(fs, 'unlinkSync', ((file) => {
    if (file === lock && turn > 1 && busy-- > 0) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    unlink(file);
  }) as typeof unlink);
  syncBuiltinESMExports();
  try { assert.ok(book.note(given(desk, other, 1))); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.deepEqual(book.mine().map(({ id }) => Number(id)).sort(), [1, 2]);
  assert.deepEqual([fs.existsSync(lock), busy < 0], [false, true], 'a lock that stays would hold every later note');
});

test('a history another program holds: the old one stays whole, nothing half is left, and the same word counts later', async (t) => {
  const desk = await pc(t, 'desk'), other = await pc(t, 'other');
  await desk.speaker.begin();
  await joins(other, desk);
  let changes = 0;
  const book = new Loads(desk.store, desk.now, () => { changes++; });
  const first = { ...given(desk, other, 1), unconfirmed: true as const }, second = given(desk, other, 2);
  assert.ok(book.note(first));
  const file = desk.store.companies + '.loads', before = fs.readFileSync(file, 'utf8'), rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', ((from, to) => {
    if (to === file) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    rename(from, to);
  }) as typeof rename);
  syncBuiltinESMExports();
  try {
    assert.equal(book.note(second), false);
    assert.equal(book.settle(first.id), false);
    book.hear(other.me, [given(other, desk, 3)]);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
    assert.deepEqual(fs.readdirSync(desk.profiles).filter((name) => name.endsWith('.tmp')), []);
    assert.equal(changes, 1);
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.ok(book.settle(first.id));
  assert.ok(book.note(second));
  assert.deepEqual(book.mine().map(({ id, unconfirmed }) => [id, unconfirmed]), [[second.id, undefined], [first.id, undefined]]);
});

test('a history that cannot be read right now is not empty: nothing is noted, and nothing in it is lost; a damaged one starts anew', async (t) => {
  const desk = await pc(t, 'desk'), other = await pc(t, 'other');
  await desk.speaker.begin();
  await joins(other, desk);
  const book = new Loads(desk.store, desk.now, () => {});
  const first = given(desk, other, 1), second = given(desk, other, 2);
  assert.ok(book.note(first));
  const file = desk.store.companies + '.loads', read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', ((...args: Parameters<typeof read>) => {
    if (args[0] === file) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return read(...args);
  }) as typeof read);
  syncBuiltinESMExports();
  try {
    assert.equal(book.note(second), false);
    assert.equal(book.settle(first.id), false, 'the next receipt asks again');
    book.hear(other.me, [given(other, desk, 3)]);
    assert.deepEqual(book.all(), []);
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.deepEqual(book.all(), [first]);
  writeFileSync(file, '{');
  assert.ok(book.note(second));
  assert.deepEqual(book.all(), [second]);
});
