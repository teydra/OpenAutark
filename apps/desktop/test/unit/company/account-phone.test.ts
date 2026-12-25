// A phone of this PC's account at a sibling company's own door (remote/service.ts linkPhone): what that company decides by
// itself. With `later` nobody pressed Accept, the person tapped "Add to this device" on the phone (offers.test.ts has the whole
// way), so it is stricter: one person, one name, never the key of a removed phone, and a phone that was taken out only where
// its own person did it or nobody else can have (own-removals.test.ts has who that is).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { b64url, fingerprintOf } from '../../../src/runtime/devices/keys.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { World, type Dev } from './rig.ts';

const pub = (seed: number) => b64url(Buffer.alloc(32, seed));
const info = (seed: number, id = `dev_phone00000${seed}`, name = 'Pixel') => ({ id, pub: pub(seed), kind: 'phone' as const, addresses: [], name });
const phones = (dev: Dev) => dev.repo.list({ kinds: ['phone'] }).filter((row) => !row.revokedAt).map((row) => row.id);
const desk = () => new World({ realNumbers: true }).add('Desk', 'http://10.0.0.1:47812');
const later = (person = 'Desk\'s owner') => ({ person });

test('a later company admits its own person\'s phone; a lost answer gives the same place again, without a second notice', async () => {
  const dev = await desk();
  const grant = await dev.remote.linkPhone(info(1), later(' desk\'s  OWNER')) as { company: { name: string }; me: { user: number; device: number }; phone: { deviceId: string } };
  assert.equal(grant.company.name, 'Desk Co');
  assert.equal(grant.me.user, dev.numbers.self()!.user);
  assert.deepEqual(phones(dev), ['dev_phone000001']);
  const again = await dev.remote.linkPhone(info(1, 'dev_another0001'), later()) as typeof grant;
  assert.deepEqual([again.me, again.phone], [grant.me, { deviceId: 'dev_phone000001' }]);
  assert.deepEqual(phones(dev), ['dev_phone000001']);
  assert.equal(dev.notes.length, 1);
});

test('a later company refuses another person, a phone that has it and the key of a phone removed there', async () => {
  const dev = await desk();
  const refused = (seed: number, asked: ReturnType<typeof later>) => assert.rejects(dev.remote.linkPhone(info(seed), asked), /cannot link/);
  await refused(1, later('Isa'));
  await refused(1, later(''));
  assert.equal(await dev.remote.linkPhone(info(1), later(), { have: [dev.company.keys.pub()!] }), undefined, 'it holds this company already');
  assert.deepEqual([phones(dev), dev.notes], [[], []], 'a refusal leaves nothing behind');

  await dev.remote.linkPhone(info(2), later());
  dev.repo.patch('dev_phone000002', { revokedAt: dev.clock.now(), status: 'revoked' });
  await refused(2, later());
  assert.deepEqual(phones(dev), []);
  await dev.remote.linkPhone(info(3), later()); // the same phone by a key of its own: nobody but its person is in this company
  assert.deepEqual(phones(dev), ['dev_phone000003']);
});

test('a phone taken out while another person is in the company is refused there until an Accept', async () => {
  const dev = await desk();
  dev.db.run(`INSERT INTO people (id, name, status, scopes, created_at, updated_at, joined_at) VALUES ('per_isa', 'Isa', 'active', '{}', 1, 1, 1)`);
  giveUser(dev.db, 'per_isa', 'human', 1);
  await dev.remote.linkPhone(info(2), later());
  assert.deepEqual(phones(dev), ['dev_phone000002'], 'one that was never taken out comes in');
  dev.repo.patch('dev_phone000002', { revokedAt: dev.clock.now(), status: 'revoked' }); // nothing says who did it
  for (const seed of [2, 3]) await assert.rejects(dev.remote.linkPhone(info(seed), later()), /cannot link/, `key ${seed}`);
  assert.deepEqual(phones(dev), [], 'by the key it had and by a new one');
  await dev.remote.linkPhone(info(3)); // an Accept on the PC brings it back
  assert.deepEqual(phones(dev), ['dev_phone000003']);
});

test('a later company gives no grant for a key that went because another entry took its place', async () => {
  const dev = await new World({ realNumbers: true }).add('Desk', 'http://10.0.0.1:47812', { mergedAway: () => true });
  await dev.remote.linkPhone(info(6), later());
  dev.repo.patch('dev_phone000006', { revokedAt: dev.clock.now(), status: 'revoked' });
  await assert.rejects(dev.remote.linkPhone(info(6), later()), /cannot link/);
  assert.deepEqual(phones(dev), []);
  await dev.remote.linkPhone(info(7), later()); // the same phone by a key of its own is let in
  assert.deepEqual(phones(dev), ['dev_phone000007']);
});

test('a key listed as another person\'s device is refused, with an Accept too', async () => {
  const dev = await desk();
  dev.db.run(`INSERT INTO people (id, name, status, scopes, created_at, updated_at) VALUES ('per_isa', 'Isa', 'invited', '{}', 1, 1)`);
  giveUser(dev.db, 'per_isa', 'human', 1);
  dev.repo.upsert({ id: 'dev_phone000004', name: 'Pixel', kind: 'phone', role: 'client', fingerprint: fingerprintOf(Buffer.alloc(32, 4)), publicKey: pub(4), addresses: [], caps: {}, status: 'online', self: false, personId: 'per_isa', user: dev.numbers.userOf('per_isa')!.n });
  assert.notEqual(dev.numbers.deviceByKey(pub(4))!.user, dev.numbers.self()!.user);
  await assert.rejects(dev.remote.linkPhone(info(4)), /cannot link/);
  await assert.rejects(dev.remote.linkPhone(info(4), later()), /cannot link/);
});
