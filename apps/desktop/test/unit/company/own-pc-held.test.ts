// A PC on hold here: until somebody lets it go it is not this person's own PC, so it hears of none of their other companies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHolds } from '../../../src/runtime/company/rules.ts';
import { keepHand } from '../../../src/runtime/remote/by-hand.ts';
import { listedAsOwn, ownPc, provenPc } from '../../../src/runtime/remote/own-pc.ts';
import { World } from './rig.ts';

test('a PC on hold is not the person\'s own until it is let go, whatever was proven before', async () => {
  const world = new World({ realNumbers: true });
  const { db, numbers, clock } = await world.add('Desk', 'http://10.0.0.1:47812');
  const key = Buffer.alloc(32, 5).toString('base64url'), ref = 'laptop';
  const addedAt = clock.now();
  numbers.put({ list: 'devices', entry: { key, ref, n: 2, user: numbers.self()!.user, name: 'Laptop', kind: 'pc', commOnly: false, addedAt } });
  const here = { app: { dataDir: '' }, db, numbers };
  const linked = { kind: 'pc', publicKey: key, status: 'paired', revokedAt: undefined } as const;
  const all = () => [listedAsOwn(here, linked)?.name, ownPc(here, linked)?.name, provenPc(here, linked)?.name];
  keepHand(db, { kind: 'pc', key, addedAt }, true);
  assert.deepEqual(all(), ['Laptop', 'Laptop', 'Laptop']);
  setHolds(numbers, new Map([[key, { ref }]]));
  assert.deepEqual(all(), [undefined, undefined, undefined]);
  setHolds(numbers, new Map());
  assert.deepEqual(all(), ['Laptop', 'Laptop', 'Laptop']);
});
