// Whether a device the list has under this person's name counts as their own here, by who brought it in (remote/own-pc.ts proven).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteBrought } from '../../../src/runtime/company/heard.ts';
import { deviceKey, noteGift } from '../../../src/runtime/devices/sync/kinds/assigned.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { keepHand } from '../../../src/runtime/remote/by-hand.ts';
import { provenPc } from '../../../src/runtime/remote/own-pc.ts';
import { World } from './rig.ts';

const keyOf = (n: number): string => Buffer.alloc(32, n).toString('base64url');

/** The only CEO's PC, with a member (user 2) and a PC of theirs (device 2). */
async function company() {
  const { db, numbers, clock } = await new World({ realNumbers: true }).add('Desk', 'http://10.0.0.1:47812');
  const me = numbers.self()!;
  numbers.put({ list: 'users', entry: { n: 2, ref: 'per_max', name: 'Max', kind: 'human', role: 'member', status: 'active', addedAt: clock.now() } });
  const put = (n: number, user: number, more: { addedBy?: number; addedAt?: number; removedAt?: number } = {}) =>
    numbers.put({ list: 'devices', entry: { key: keyOf(n), ref: `pc${n}`, n, user, name: `PC ${n}`, kind: 'pc', commOnly: false, addedAt: clock.now(), ...more } });
  const counts = (n: number) => provenPc({ app: { dataDir: '' }, db, numbers }, { kind: 'pc', publicKey: keyOf(n), status: 'online' }) !== undefined;
  put(2, 2, { addedBy: me.device });
  return { db, numbers, clock, me, put, counts };
}

test('a PC another person\'s PC added is not the only CEO\'s own, also once that PC is removed', async () => {
  const { me, put, counts, clock } = await company();
  put(3, me.user, { addedBy: 2 });
  assert.equal(counts(3), false);
  put(2, 2, { addedBy: me.device, removedAt: clock.now() });
  assert.equal(counts(3), false);
});

test('nor is one that came here by another person\'s PC, whatever its entry says', async () => {
  const { db, numbers, clock, me, put, counts } = await company();
  put(3, me.user, { addedBy: me.device });
  noteBrought(db, numbers, keyOf(3), [keyOf(2)], clock.now());
  assert.equal(counts(3), false);
  put(2, 2, { addedBy: me.device, removedAt: clock.now() });
  assert.equal(counts(3), false);
});

test('the person\'s really own PCs count: added or signed by their own, without a trace, or accepted on this PC', async () => {
  const { db, numbers, clock, me, put, counts } = await company();
  put(3, me.user, { addedBy: me.device });
  put(4, me.user, { addedBy: 3 });
  put(5, me.user);
  noteBrought(db, numbers, keyOf(4), [keyOf(2), keyOf(3)], clock.now(), true);
  assert.deepEqual([3, 4, 5].map(counts), [true, true, true]);
  put(6, me.user, { addedBy: 2 });
  assert.equal(counts(6), false);
  keepHand(db, { kind: 'pc', key: keyOf(6), addedAt: numbers.device(6)!.addedAt }, true);
  assert.equal(counts(6), true);
});

test('the PC this one joined through counts, also a first PC another CEO\'s PC accepted', async () => {
  const { numbers, me, put, counts } = await company();
  put(3, me.user, { addedBy: 2 });
  numbers.put({ list: 'devices', entry: { ...numbers.device(me.device)!, addedBy: 3 } });
  assert.equal(numbers.device(me.device)!.addedBy, 3);
  assert.equal(counts(3), true);
});

test('a PC their own PC added still counts after that one was given to somebody', async () => {
  const { db, numbers, clock, me, put, counts } = await company();
  const addedAt = clock.now();
  put(4, me.user, { addedBy: 3, addedAt });
  put(3, 2, { addedBy: me.device, addedAt });
  const given = deviceKey(numbers.device(3)!);
  noteGift(db, given, { from: numbers.user(me.user)!.ref }, addedAt + 10);
  new Feed(db, () => clock.now()).put('assigned', given, { l: 2, at: addedAt + 10, by: 'pc1' });
  assert.equal(counts(4), true);
  put(5, me.user, { addedBy: 3, addedAt: addedAt + 20 });
  assert.equal(counts(5), false); // added when it was theirs no longer
});
