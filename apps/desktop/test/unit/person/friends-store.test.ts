// What this PC keeps of a person's friends (runtime/person/friends/store.ts): which rows hold, how two become one, and that a file
// that is somebody else's, damaged or newer is never written over.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { FriendBook, rowDigest, rowOf as checked, rowsJoined } from '../../../src/runtime/person/friends/store.ts';
import type { FriendRow } from '../../../src/shared/model/friends.ts';
import { device, goes, has, Mail, person, rowOf } from './friends-rig.ts';
import { key } from './people.ts';

const quiet = { warn() {} };
const mia = () => person('M', 'Mia', 'R:A A+B');
const ben = () => person('N', 'Ben', 'R:C');
const [ME, BEN] = [key('M').pub, key('N').pub];
const mine = (pub: string) => [key('A').pub, key('B').pub].includes(pub);
const folder = (t: TestContext) => {
  const at = mkdtempSync(path.join(os.tmpdir(), 'wf-friends-store-'));
  t.after(() => rmSync(at, { recursive: true, force: true }));
  return path.join(at, 'friends');
};
const book = (at: string) => new FriendBook(at, { log: quiet, ever: mine });

test('two rows become one, the same from either side and however often', () => {
  const [one, other] = [ben(), ben()];
  goes(other, 'C+D');
  const plain = rowOf(mia(), 'A', one, 'C');
  const { theirs: _theirs, ...asked } = plain;
  const rows: FriendRow[] = [
    plain, asked, { ...plain, name: 'Benny', at: plain.at + 5 }, { ...plain, gone: true, at: plain.at + 1 }, rowOf(mia(), 'B', one, 'C'),
    rowOf(mia(), 'A', other, 'D'), { ...rowOf(mia(), 'A', one, 'C', 2), gone: true }, rowOf(mia(), 'B', other, 'D', 3),
  ];
  for (const a of rows) for (const b of rows) {
    const both = rowsJoined(a, b);
    assert.equal(rowDigest(both), rowDigest(rowsJoined(b, a)));
    assert.equal(rowDigest(rowsJoined(both, a)), rowDigest(both), 'once more changes nothing');
    assert.ok(checked(both, ME, mine), 'what comes out holds');
    for (const c of rows) assert.equal(rowDigest(rowsJoined(both, c)), rowDigest(rowsJoined(a, rowsJoined(b, c))), 'nor does the order');
  }
  assert.equal(rowsJoined(plain, rows[3]!).gone, true, 'at the same count a removal holds');
  assert.equal(rowsJoined(rows[6]!, rows[7]!).gone, undefined, 'added again afterwards, he is back');
  assert.ok(rowsJoined(asked, plain).theirs, 'a note that is missing here comes from there');
});

test('a row holds only with a list that is his, and a note only from a device that was ever his or mine', () => {
  const row = rowOf(mia(), 'A', ben(), 'C');
  assert.deepEqual(checked(JSON.parse(JSON.stringify(row)), ME, mine), row);
  for (const bad of [{ id: ME }, { id: key('X').pub }, { n: 0 }, { n: 1.5 }, { name: '' }, { at: 'now' }, { list: [] }, { list: person('X', 'Ben', 'R:C').list }])
    assert.equal(checked({ ...row, ...bad }, ME, mine), undefined, JSON.stringify(bad).slice(0, 60));
  const strange = rowOf(mia(), 'X', ben(), 'X');
  const without = checked({ ...row, mine: strange.mine, theirs: strange.theirs }, ME, mine)!;
  assert.deepEqual([without.mine, without.theirs], [undefined, undefined]);
});

test('the folder of another My ID is set aside with its chats, and nothing of it shows', async (t) => {
  const mail = new Mail();
  const first = device(t, mail, mia(), 'A');
  has(first, rowOf(mia(), 'A', ben(), 'C'));
  first.speak();
  await first.write(ben(), 'Hello');
  first.friends.stop();

  const second = device(t, mail, person('O', 'Ida', 'R:F'), 'F', first);
  assert.deepEqual((await second.state()).friends, []);
  assert.equal(second.speak(), true);
  assert.deepEqual((await second.state()).friends, []);
  assert.deepEqual(readdirSync(path.dirname(first.dir)).sort(), ['friends', 'friends.old']);
  assert.ok(readdirSync(`${first.dir}.old`).some((name) => name.endsWith('.jsonl')), 'her chat is still on the disk');
  assert.equal(readdirSync(first.dir).some((name) => name.endsWith('.jsonl')), false);
});

test('a damaged list goes aside, not away; one of a newer version stays as it is and friends stay closed', async (t) => {
  const at = folder(t);
  mkdirSync(at);
  const file = path.join(at, 'friends.json');
  writeFileSync(file, '{"v":1,"me":"');
  assert.equal(book(at).read(ME).friends.size, 0);
  assert.equal(readFileSync(file, 'utf8'), '{"v":1,"me":"', 'whoever only reads changes nothing');
  assert.equal(book(at).ready(ME), true);
  assert.equal(readFileSync(`${file}.old`, 'utf8'), '{"v":1,"me":"');

  const newer = JSON.stringify({ v: 2, me: ME, friends: 'in another way' });
  writeFileSync(file, newer);
  assert.equal(book(at).ready(ME), false);
  assert.throws(() => book(at).change(ME, () => {}));
  assert.equal(readFileSync(file, 'utf8'), newer);

  const mail = new Mail();
  const a = device(t, mail, mia(), 'A');
  mkdirSync(a.dir, { recursive: true });
  writeFileSync(path.join(a.dir, 'friends.json'), newer);
  assert.equal(a.speak(), false);
  await assert.rejects(a.write(ben(), 'Hello'), /nobody speaks/);
  assert.deepEqual((await a.state()).friends, []);
});

test('another process reads what this one wrote, and a change that fails leaves everything as it was', (t) => {
  const at = folder(t);
  const [writes, reads] = [book(at), book(at)];
  assert.equal(writes.ready(ME), true);
  assert.equal(reads.read(ME).friends.size, 0);
  const row = rowOf(mia(), 'A', ben(), 'C');
  writes.change(ME, ({ friends, seen }) => { friends.set(row.id, row); seen[row.id] = 'line_1'; });
  assert.deepEqual([[...reads.read(ME).friends.values()], reads.read(ME).seen], [[row], { [BEN]: 'line_1' }]);
  assert.throws(() => writes.change(ME, ({ friends }) => { friends.clear(); throw new Error('no'); }));
  assert.equal(writes.read(ME).friends.size, 1);
  assert.equal(reads.read(key('O').pub).friends.size, 0, 'and nobody else reads them as theirs');
});
