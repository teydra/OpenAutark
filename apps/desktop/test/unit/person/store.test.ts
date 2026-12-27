// This device in its person's My ID, from the first key to the last, over real files and real signatures. The names in
// quotes are those of the design (my-id/design.md 1.10).

import assert from 'node:assert/strict';
import { createPublicKey, randomBytes } from 'node:crypto';
import { copyFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { b64url, importPrivate, rawPublic, verifyEd25519, fromB64url } from '../../../src/runtime/devices/keys.ts';
import { personStore, PersonStore } from '../../../src/runtime/person/index.ts';
import { idOf, joinText, leaveText, MAX_REMOVALS_ALL, proofOk, standingOf, type Entries, type Notice } from '../../../src/shared/person/index.ts';
import { add, joinOf, key as madeUp, remove, verify, type Key } from './people.ts';
import { BEGIN, DAY, joins, letIn, meet, pc, removes, seal, sent, type Pc } from './pcs.ts';

const there = (one: Pc) => [...standingOf(one.store.look().list!).in].sort();

test('a first device begins a My ID, and what it shows holds', async (t) => {
  const a = await pc(t, 'a');
  assert.deepEqual(a.store.look(), { is: 'none', days: new Map() });
  assert.deepEqual([...a.files().keys()].filter((name) => !name.startsWith('legacy.my-id.lock')), [], 'a look writes nothing');
  await a.speaker.begin();
  const { is, me, root, list } = a.store.look();
  assert.equal(is, 'in');
  assert.deepEqual(there(a), [me]);
  assert.equal(list!.length, 1);
  assert.equal(proofOk(sent(a.speaker.proof()), me!, verify)?.root, root);
});

test('the key a My ID begins with is nowhere on the disk, and the device key only sealed', async (t) => {
  const a = await pc(t, 'a');
  await a.speaker.begin();
  const { me } = a.store.look();
  using db = new DatabaseSync(a.db);
  const rows = db.prepare('SELECT * FROM keys').all();
  assert.equal(rows.length, 1);
  const plain = await seal.open(rows[0].sealed as Uint8Array);
  assert.equal(b64url(rawPublic(createPublicKey(importPrivate(plain)))), me, 'the one key there is the device\'s');
  const seed = Buffer.from(plain, 'base64').subarray(-32);
  for (const [name, bytes] of a.files()) {
    for (const how of [seed, Buffer.from('302e020100300506032b6570', 'hex')]) for (const text of [how, how.toString('base64').slice(0, 14), how.toString('base64url').slice(0, 14), how.toString('hex')]) {
      assert.equal(bytes.includes(text), false, `${name} holds a private key that is not sealed`);
    }
  }
});

test('a second device joins; both hold the same list and trust each other, and nobody else', async (t) => {
  const [a, b, c] = [await pc(t, 'a'), await pc(t, 'b'), await pc(t, 'c')];
  await a.speaker.begin();
  await c.speaker.begin();
  assert.equal(await joins(b, a), 'in');
  assert.deepEqual(b.store.look().list, a.store.look().list);
  assert.equal(a.speaker.trusts(b.me) && b.speaker.trusts(a.me), true);
  assert.equal(a.speaker.trusts(a.me) || a.speaker.trusts(c.me) || c.speaker.trusts(a.me), false);
  assert.equal(proofOk(sent(b.speaker.proof()), b.me, verify)?.links.length, 2);
  assert.deepEqual(b.speaker.take(c.me, c.store.look().list), undefined, 'nothing from a stranger');
});

test('"Change My ID": the digits come first, then the leave, and the others hear of it', async (t) => {
  const [a, b, c] = [await pc(t, 'a'), await pc(t, 'b'), await pc(t, 'c')];
  await a.speaker.begin();
  await c.speaker.begin();
  await joins(b, a);
  const old = b.me;
  const to = c.store.look();
  await b.speaker.newKey(); // the digits are proven with it while b is still in
  assert.equal(b.is, 'in');
  assert.throws(() => b.speaker.joinBy({ root: to.root!, by: to.me!, join: 'j'.repeat(22) }), /leave it first/);
  await assert.rejects(b.speaker.begin(), /leave it first/);
  const word = b.speaker.leave();
  assert.equal(b.is, 'left');
  assert.throws(() => b.speaker.leave(), /in no My ID/);
  assert.equal(b.speaker.trusts(a.me) || b.speaker.proof() !== undefined, false, 'who left trusts nobody by the old list');
  meet(a, b);
  assert.deepEqual(there(a), [a.me]);
  assert.equal(await joins(b, c), 'in');
  assert.notEqual(b.me, old);
  assert.equal(b.store.look().root, to.root);
  assert.equal(c.speaker.trusts(b.me), true);
  assert.equal(a.speaker.trusts(b.me) || a.speaker.trusts(old), false);
  assert.equal(verifyEd25519(fromB64url(old), Buffer.from(leaveText(word.root, old)), fromB64url(word.sig)), true);
});

test('"Out and back": a removed device hears it, says nothing any more, and comes back with a new key only', async (t) => {
  const [a, b, c] = [await pc(t, 'a'), await pc(t, 'b'), await pc(t, 'c')];
  await a.speaker.begin();
  await joins(b, a);
  await joins(c, a);
  meet(a, b);
  const old = b.me;
  assert.equal(typeof removes(a, old), 'object');
  assert.equal(b.speaker.trusts(a.me), true, 'b was off and does not know yet');
  meet(b, a);
  assert.equal(b.is, 'out');
  assert.equal(b.speaker.trusts(a.me) || b.speaker.give(a.me) !== undefined || b.speaker.proof() !== undefined, false);
  assert.equal(b.speaker.take(c.me, c.store.look().list), undefined, 'and it takes nothing');
  assert.equal(a.speaker.letIn({ key: old, join: 'j'.repeat(22), sig: 's'.repeat(86) }), 'known');
  b.day = 5;
  assert.equal(await joins(b, a), 'in');
  assert.notEqual(b.me, old);
  assert.equal(b.is, 'in');
  assert.deepEqual(there(a), [a.me, b.me, c.me].sort());
  assert.deepEqual(there(b), there(a));
});

test('a device that joins again uses the removals it holds, and those that others tell it', async (t) => {
  const [a, b, c, d] = [await pc(t, 'a'), await pc(t, 'b'), await pc(t, 'c'), await pc(t, 'd')];
  await a.speaker.begin();
  for (const one of [b, c, d]) await joins(one, a);
  for (const one of [b, c, d]) meet(a, one);
  // d removes b while a and c are off, then goes itself: it knows that b is out, a and c do not.
  removes(d, b.me);
  const told = sent(d.store.look().list!);
  d.speaker.leave();
  const [before, list] = [d.store.look(), b.store.look().list];
  assert.equal(await joins(d, b), 'removed', 'its own list says that b is out');
  assert.deepEqual(b.store.look().list, list, 'so b never let in a key for it');
  assert.deepEqual({ ...d.store.look(), joining: undefined }, { ...before, joining: undefined }, 'and nothing changed');
  const e = await pc(t, 'e');
  assert.equal(await joins(e, b, [told]), 'removed', 'another device says so');
  assert.equal(e.is, 'none');
  assert.equal(await joins(d, c), 'in', 'c is a way in');
  assert.equal(standingOf(d.store.look().list!).in.has(b.me), false, 'the removal d holds counts on');
  const kept = told.filter((entry) => entry.t === 'remove').map(idOf);
  assert.deepEqual(d.store.look().list!.filter((entry) => entry.t === 'remove').map(idOf), kept);
});

test('what others tell a new device decides on the join and is not kept', async (t) => {
  const [a, b, c] = [await pc(t, 'a'), await pc(t, 'b'), await pc(t, 'c')];
  await a.speaker.begin();
  await joins(b, a);
  await joins(c, a);
  meet(a, b);
  const quiet = await pc(t, 'quiet');
  removes(c, b.me);
  assert.equal(await joins(quiet, a, [sent(c.store.look().list), 'no list', [{ t: 'remove' }], null]), 'in', 'it names neither of the two');
  assert.equal(quiet.speaker.trusts(b.me), true);
  meet(a, c);
  meet(quiet, a);
  assert.equal(quiet.speaker.trusts(b.me), false, 'it comes from a device that is in');
});

test('"All thrown out": one begins a new My ID, the other comes to it, and the thief stays outside', async (t) => {
  const [a, b, thief] = [await pc(t, 'a'), await pc(t, 'b'), await pc(t, 'thief')];
  await a.speaker.begin();
  await joins(b, a);
  await joins(thief, a);
  meet(a, b);
  const first = a.store.look().root;
  assert.equal(typeof removes(thief, a.me, [b.me]), 'object');
  for (const one of [a, b]) {
    meet(thief, one);
    assert.equal(one.is, 'out');
    assert.equal(one.speaker.trusts(thief.me), false);
  }
  await a.speaker.begin();
  assert.equal(await joins(b, a), 'in');
  assert.notEqual(a.store.look().root, first);
  assert.equal(a.speaker.trusts(b.me) && b.speaker.trusts(a.me), true);
  assert.equal(a.speaker.trusts(thief.me) || a.speaker.give(thief.me) !== undefined || a.speaker.take(thief.me, thief.store.look().list) !== undefined, false);
});

test('a notice that does not hold: the way in it that is right stays, and is not checked again with the next one', async (t) => {
  const [office, phone, laptop, later] = [await pc(t, 'office'), await pc(t, 'phone'), await pc(t, 'laptop'), await pc(t, 'later')];
  await office.speaker.begin();
  assert.deepEqual([await joins(phone, office), await joins(laptop, office)], ['in', 'in']);
  meet(office, phone);
  assert.equal(await joins(later, phone), 'in');
  removes(later, laptop.me);
  const { notice } = sent(later.speaker.give(laptop.me)) as { notice: Notice };
  const wrong = { ...notice, removal: { ...notice.removal, sig: randomBytes(64).toString('base64url') } };
  assert.equal(laptop.speaker.trusts(later.me), false, 'it never heard of that one');
  assert.deepEqual(laptop.speaker.hear(phone.me, wrong), { holds: false, news: 1, useless: 1 });
  assert.equal(laptop.speaker.trusts(later.me), true);
  assert.deepEqual(laptop.speaker.hear(phone.me, wrong), { holds: false, news: 0, useless: 1 });
  assert.equal(laptop.is, 'in');
  assert.deepEqual(laptop.speaker.hear(later.me, notice), { holds: true, news: 1, useless: 0 });
  assert.equal(laptop.is, 'out');
});

test('two that remove each other have nothing to say to each other any more', async (t) => {
  const [a, b] = [await pc(t, 'a'), await pc(t, 'b')];
  await a.speaker.begin();
  await joins(b, a);
  removes(a, b.me);
  removes(b, a.me);
  meet(a, b);
  for (const [one, other] of [[a, b], [b, a]]) {
    assert.deepEqual(there(one), [one.me]);
    assert.equal(one.speaker.trusts(other.me), false);
  }
});

test('"Dates": the day is the one this device saw it on, whatever anybody says', async (t) => {
  const [a, b, c] = [await pc(t, 'a'), await pc(t, 'b'), await pc(t, 'c')];
  await a.speaker.begin();
  a.day = 2;
  await joins(b, a);
  b.day = 10;
  await joins(c, b);
  const day = (one: Pc, by: string, key: string) => {
    const { list, days } = one.store.look();
    const entry = list!.find((each) => each.t === 'add' && each.by === by && each.key === key)!;
    const { seen, before } = days.get(idOf(entry))!;
    return `${(seen - BEGIN) / DAY}${before ? ' before' : ''}`;
  };
  assert.equal(day(a, a.me, b.me), '2');
  assert.equal(day(b, a.me, b.me), '0', 'its own entry is no older than itself');
  c.day = 40;
  assert.equal(day(c, a.me, b.me), '0 before', 'c came later and knows no day for it');
  assert.equal(day(c, b.me, c.me), '0');
  a.day = 33;
  const told = sent(b.store.look().list!) as unknown as Record<string, unknown>[];
  assert.equal(a.speaker.take(b.me, told.map((entry) => ({ ...entry, seen: 1, day: '2020-01-01' })))?.news, 0, 'an entry with a date in it is none');
  assert.equal(a.speaker.take(b.me, told)?.news, 1);
  assert.equal(day(a, b.me, c.me), '33');
  a.day = 50;
  meet(a, b);
  await a.restart();
  assert.equal(day(a, b.me, c.me), '33', 'and it stays that day');
  assert.equal(day(a, a.me, b.me), '2');
});

test('a yes is on the disk before it is given, and a join goes on after a restart', async (t) => {
  const [a, b] = [await pc(t, 'a'), await pc(t, 'b')];
  await a.speaker.begin();
  const { key } = await letIn(b, a);
  assert.equal(standingOf(a.store.look().list!).in.has(key), true);
  await Promise.all([a.restart(), b.restart()]); // the answer never reached b
  assert.deepEqual(b.store.look().joining, { key, root: a.store.look().root, by: a.me });
  const again = a.speaker.give(key);
  assert.ok(again && 'list' in again);
  assert.equal(b.speaker.joined(sent(again.list)), 'in');
  assert.equal(b.me, key);
  assert.equal(b.store.look().joining, undefined);
  using db = new DatabaseSync(b.db);
  assert.equal(db.prepare('SELECT count(*) AS n FROM keys').get()?.n, 1);
});

test('a new key gives its word once', async (t) => {
  const [a, b] = [await pc(t, 'a'), await pc(t, 'b')];
  await a.speaker.begin();
  const { root, me: by } = a.store.look() as { root: string; me: string };
  const to = { root, by, join: 'j'.repeat(22) };
  assert.throws(() => b.speaker.joinBy(to), /no key to join with/);
  assert.throws(() => b.speaker.joined([]), /no key to join with/);
  const own = await b.speaker.newKey();
  assert.throws(() => b.speaker.joined(a.store.look().list), /no key to join with/, 'nor is there a list for a key that gave no word');
  for (const self of [{ ...to, by: own }, { ...to, root: own }]) assert.throws(() => b.speaker.joinBy(self), /no key to join with/, 'nobody lets himself in');
  const word = b.speaker.joinBy(to);
  assert.deepEqual(b.speaker.joinBy(to), word);
  for (const other of [{ ...to, join: 'k'.repeat(22) }, { ...to, by: root.replace(/^./, 'A') }]) assert.throws(() => b.speaker.joinBy(other));
  for (const bad of [{ ...to, by: root }, { ...to, root: 'x' }, { ...to, join: 'short' }]) assert.throws(() => b.speaker.joinBy(bad), /unreadable/);
});

test('a device is let in only with its own word, and only into a list that lets it be in', async (t) => {
  const [a, b] = [await pc(t, 'a'), await pc(t, 'b')];
  await a.speaker.begin();
  const { root, me } = a.store.look() as { root: string; me: string };
  const key = await b.speaker.newKey();
  const join = randomBytes(16).toString('base64url');
  const { sig } = b.speaker.joinBy({ root, by: me, join }) as { sig: string };
  const before = a.files().get('legacy.my-id.db')!;
  for (const bad of [{ key, join: 'j'.repeat(22), sig }, { key, join, sig: 'A'.repeat(86) }, { key: 'x', join, sig }, { key, join: 'x', sig }]) assert.equal(a.speaker.letIn(bad), 'refused');
  assert.deepEqual(a.files().get('legacy.my-id.db'), before);
  assert.equal(b.speaker.joined(a.store.look().list), 'refused', 'the list does not have b');
  assert.equal(b.is, 'none');
  assert.equal(typeof a.speaker.letIn({ key, join, sig }), 'object');
  assert.equal(a.speaker.letIn({ key, join, sig }), 'known');
});

test('a removal goes only as far as the person was asked', async (t) => {
  const [a, b, c] = [await pc(t, 'a'), await pc(t, 'b'), await pc(t, 'c')];
  await a.speaker.begin();
  await joins(b, a);
  await joins(c, b);
  meet(a, b);
  assert.equal(removes(a, b.me), 'changed', 'c came in through b since the question');
  assert.equal(there(a).length, 3);
  assert.equal(typeof removes(a, b.me, [c.me], [c.me]), 'object');
  assert.deepEqual(there(a), [a.me, c.me].sort());
  assert.equal(removes(a, b.me), 'changed', 'once more would take c after all');
  assert.equal(there(a).length, 2);
  assert.equal(removes(a, a.me, [c.me]), 'nothing', 'nobody removes himself');
  assert.equal(removes(a, 'x'), 'nothing');
});

test('Too many: when no removal fits any more the person hears it, and the device still says whom it trusts', async (t) => {
  const a = await pc(t, 'a');
  await a.speaker.begin();
  const { root, me } = a.store.look() as { root: string; me: string };
  const [R, T] = [{ pub: root } as Key, madeUp('T')];
  const join = joinOf('T');
  assert.equal(typeof a.speaker.letIn({ key: T.pub, join, sig: T.sign(joinText(root, me, T.pub, join)) }), 'object');
  const own = Array.from({ length: 10 }, (_, i) => madeUp(`made up ${i}`));
  const many = own.flatMap((by) => Array.from({ length: 40 }, (_, i) => remove(R, by, [madeUp(`gone ${i}`)]))).slice(0, MAX_REMOVALS_ALL - 1);
  assert.equal(a.speaker.take(T.pub, sent([...own.map((next) => add(R, T, next)), ...many]))?.news, own.length + many.length);
  const before = a.store.look();
  assert.equal(removes(a, T.pub, own.map(({ pub }) => pub)), 'full');
  assert.deepEqual(a.store.look(), before, 'nothing is signed');
  assert.equal(a.speaker.trusts(T.pub), true, 'it is not out, so nobody may be told that it is');
  a.speaker.leave(); // the way that is left: a new My ID, without that device
  await a.speaker.begin();
  assert.equal(a.speaker.trusts(T.pub), false);
});

test('it gives no word for a join that it knows will fail: the other one would list a key nobody has', async (t) => {
  const [a, b, c] = [await pc(t, 'a'), await pc(t, 'b'), await pc(t, 'c')];
  await a.speaker.begin();
  await joins(b, a);
  await joins(c, a);
  meet(a, b);
  removes(b, c.me);
  b.speaker.leave();
  const key = await b.speaker.newKey();
  const { root, me: by } = c.store.look() as { root: string; me: string };
  assert.equal(b.speaker.joinBy({ root, by, join: 'j'.repeat(22) }), 'removed');
  assert.deepEqual(b.store.look().joining, { key }, 'the key is still free for another device');
  assert.equal(typeof b.speaker.joinBy({ root, by: a.me, join: 'j'.repeat(22) }), 'object');
});

test('it signs for a connection and never an entry', async (t) => {
  const a = await pc(t, 'a');
  assert.throws(() => a.speaker.sign(Buffer.from('hello')), /no key to sign with/);
  await a.speaker.begin();
  const hello = Buffer.from('wf-relay-hello|x');
  assert.equal(verifyEd25519(fromB64url(a.me), hello, fromB64url(a.speaker.sign(hello))), true);
  const { root } = a.store.look();
  const next = await a.speaker.newKey();
  assert.equal(verifyEd25519(fromB64url(next), hello, fromB64url(a.speaker.sign(hello, 'next'))), true);
  for (const as of ['now', 'next'] as const) assert.throws(() => a.speaker.sign(Buffer.from(leaveText(root!, a.me)), as), /not for a connection/);
});

test('"Two companies open": one speaks, the other looks, and takes over when the first one ends', async (t) => {
  const a = await pc(t, 'a');
  await a.speaker.begin();
  const other = a.store;
  assert.equal(await other.speak(), 'busy');
  assert.equal(other.look().is, 'in');
  const first = a.speaker;
  first.release();
  const second = await other.speak();
  assert.ok(typeof second === 'object');
  a.speaker = second;
  for (const step of [() => first.leave(), () => first.give('x'), () => first.trusts('x'), () => first.sign(Buffer.from('x')), () => first.startOver()]) assert.throws(step, /speaks for this device now/);
  await assert.rejects(first.begin(), /speaks for this device now/);
  await assert.rejects(first.newKey(), /speaks for this device now/);
  first.release();
  assert.equal(await other.speak(), 'busy', 'a second release frees nothing');
  assert.equal(typeof second.leave(), 'object');
});

test('a PC copied with its disk stays silent, and can begin anew', async (t) => {
  const [a, b] = [await pc(t, 'a'), await pc(t, 'b')];
  await a.speaker.begin();
  await a.speaker.newKey();
  const old = a.me;
  b.speaker.release();
  copyFileSync(a.db, b.db);
  assert.equal(await b.store.speak(), 'copied');
  assert.equal(await b.store.speak(), 'copied', 'and it kept no lock');
  await b.speak({ anew: true });
  assert.throws(() => b.speaker.sign(Buffer.from('hello')), /no key to sign with/);
  assert.throws(() => b.speaker.sign(Buffer.from('hello'), 'next'), /no key to sign with/, 'nor does the key it was about to join with');
  assert.throws(() => b.speaker.leave(), /can speak for/);
  assert.throws(() => b.speaker.give(old), /can speak for/);
  assert.equal(await joins(b, a), 'in', 'it comes in as a device of its own');
  assert.notEqual(b.me, old);
  await b.restart();
  assert.equal(a.speaker.trusts(b.me), true);
});

test('a PC without a mark, or with one it did not have before, is no copy', async (t) => {
  const a = await pc(t, 'a');
  await a.speaker.begin();
  a.mark = undefined;
  await a.restart();
  const b = await pc(t, 'b');
  b.mark = undefined;
  await b.restart();
  await b.speaker.begin();
  b.mark = 'machine b';
  await b.restart();
  assert.equal(typeof b.speaker.leave(), 'object');
});

test('a key that does not open is never spoken for, and only the person\'s word replaces it', async (t) => {
  const a = await pc(t, 'a');
  await a.speaker.begin();
  const old = a.store.look();
  const b = await pc(t, 'b');
  await b.speaker.begin();
  using db = new DatabaseSync(b.db);
  const foreign = await seal.open(db.prepare('SELECT sealed FROM keys').get()!.sealed as Uint8Array);
  a.speaker.release();
  const shut = { ...seal, open: async () => { throw new Error('the keyring is locked'); } };
  for (const other of [shut, { ...seal, id: 'another way' }, { ...seal, open: async () => 'bm8=' }, { ...seal, open: async () => foreign }]) {
    a.seal = other;
    assert.equal(await a.store.speak(), 'sealed');
    assert.deepEqual(a.store.look(), old, 'the list is still there to be seen');
  }
  a.seal = shut;
  await a.speak({ anew: true });
  await assert.rejects(a.speaker.begin(), /cannot keep a key safely/, 'nor does it begin with a key that would not open');
  assert.deepEqual(a.store.look(), old);
  a.seal = seal;
  await a.restart(); // the keyring is open again
  assert.equal(a.me, old.me);
  a.speaker.release();
  a.seal = { ...seal, id: 'another way' };
  await a.speak({ anew: true });
  await a.speaker.begin();
  assert.notEqual(a.store.look().root, old.root);
});

test('a keyring that opens again in the middle of a join: the old My ID is left first', async (t) => {
  const [a, b] = [await pc(t, 'a'), await pc(t, 'b')];
  await a.speaker.begin();
  await b.speaker.begin();
  let locked = true;
  a.seal = { ...seal, open: async (sealed) => { if (locked) throw new Error('the keyring is locked'); return seal.open(sealed); } };
  await a.restart({ anew: true });
  locked = false;
  const { key, list } = await letIn(a, b);
  await a.restart();
  const without = (list as Entries).slice(0, 1);
  assert.equal(a.speaker.leavesFor(without), false, 'nothing is left for a list that does not have it');
  assert.equal(a.speaker.joined(without), 'refused');
  assert.equal(a.speaker.leavesFor(list), true);
  assert.throws(() => a.speaker.joined(list), /leave it first/);
  a.speaker.leave();
  assert.equal(a.speaker.joined(list), 'in');
  assert.equal(a.me, key);
});

test('a record that was exchanged under a running process is not spoken for', async (t) => {
  const [a, b] = [await pc(t, 'a'), await pc(t, 'b')];
  await a.speaker.begin();
  await b.speaker.begin();
  copyFileSync(b.db, a.db);
  assert.throws(() => a.speaker.leave(), /can speak for/);
  assert.throws(() => a.speaker.proof(), /can speak for/);
  const [c, d] = [await pc(t, 'c'), await pc(t, 'd')];
  await c.speaker.newKey();
  await d.speaker.newKey();
  copyFileSync(d.db, c.db);
  assert.throws(() => c.speaker.joinBy({ root: b.store.look().root!, by: b.me, join: 'j'.repeat(22) }), /no key to join with/);
});

test('there is no store without a folder for all companies, nor for a strange profile', (t) => {
  const host = { kind: 'node' as const, encrypt: async () => new Uint8Array(), decrypt: async () => '' };
  assert.equal(personStore({ dataDir: 'x' }, host, { now: Date.now }, 'legacy'), undefined);
  assert.ok(personStore({ dataDir: 'x', companies: { first: 'x', dir: 'x' } }, host, { now: Date.now }, 'legacy'));
  for (const person of ['', '..', '../legacy', 'a/b', 'LEGACY', 'legacy\n']) assert.throws(() => new PersonStore({ dir: 'x', person, seal, clock: { now: Date.now } }), /Unreadable/);
  t.diagnostic('names of profiles become names of files');
});
