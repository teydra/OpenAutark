// PwaService access rules (owner 27.11.2026: a phone pairs by Remote ID only): a phone's device token works exactly while
// its accepted device row and token exist (B-078 D5, no switch), a token issued before B-078 keeps what it had, another key
// cannot take a phone's id, and Accept for a person whose access was removed lets them in again (Invite again).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PwaService } from '../../../src/runtime/pwa/service.ts';
import { PeopleRepo, cleanScopes } from '../../../src/runtime/people/repo.ts';
import { ManualClock, memoryDb, recordingBus } from '../devices/fakes.ts';

function setup() {
  const db = memoryDb();
  const pwa = new PwaService({ db, clock: new ManualClock(), bus: recordingBus().bus });
  return { pwa, db };
}

const key = (fill: number) => Buffer.alloc(32, fill).toString('base64url');

test('B-078: no switch gates a paired phone – its token works while its row and token exist, Remove ends it', () => {
  const { pwa } = setup();
  const { token, deviceId } = pwa.pairPhone({ id: 'dev_phonepair01', name: 'Pixel 8', publicKey: key(9) });
  assert.deepEqual(pwa.authenticate(token), { kind: 'device', deviceId, capabilities: ['todo', 'chat', 'tasks', 'settings', 'manage', 'permissions'] }, 'one tier: a paired phone is the owner (permissions count on a secure transport)');
  pwa.revoke(deviceId);
  assert.equal(pwa.authenticate(token), undefined);
  assert.equal(pwa.revoked(token), true);
});

test('a token issued before B-078 keeps no permissions it never had', () => {
  const { pwa, db } = setup();
  const before = pwa.pairPhone({ id: 'dev_phonepair01', name: 'Old phone', publicKey: key(7) });
  db.run(`UPDATE tokens SET scope = '["todo","chat","tasks","settings","manage"]' WHERE device_id = ?`, [before.deviceId]); // as 0.3.x issued it
  assert.deepEqual(pwa.authenticate(before.token), { kind: 'device', deviceId: before.deviceId, capabilities: ['todo', 'chat', 'tasks', 'settings', 'manage'] });
});

test('pairPhone stores the phone with its key; another key cannot take its id, a bad key is refused', () => {
  const { pwa } = setup();
  const issued = pwa.pairPhone({ id: 'dev_phonepair01', name: 'Pixel 8', publicKey: key(9) });
  assert.equal(issued.deviceId, 'dev_phonepair01');
  assert.throws(() => pwa.pairPhone({ id: 'dev_phonepair01', name: 'Other', publicKey: key(8) }), (error: { code?: string }) => error.code === 'conflict');
  assert.throws(() => pwa.pairPhone({ id: 'dev_phonepair02', name: 'Bad', publicKey: 'AAAA' }), (error: { code?: string }) => error.code === 'bad_request');
});

test('Accept for a person whose access was removed is Invite again: active, a person token, one joined line', () => {
  const { pwa, db } = setup();
  const people = new PeopleRepo(db);
  people.save({ id: 'per_anna0000001', name: 'Anna', title: '', avatar: { kind: 'initials', value: 'A' }, status: 'revoked', revokedAt: 5, owner: false, scopes: cleanScopes({}), createdAt: 0, updatedAt: 5, joinedAt: 1 });
  const issued = pwa.pairPhone({ id: 'dev_annaphone01', name: 'Anna phone', publicKey: key(3), personId: 'per_anna0000001' });
  assert.equal(issued.person, 'Anna');
  const anna = people.get('per_anna0000001')!;
  assert.equal(anna.status, 'active');
  assert.equal(anna.revokedAt, undefined);
  assert.equal(people.auditOf('per_anna0000001')[0].action, 'joined');
  assert.equal(pwa.authenticate(issued.token), undefined, 'a person token is never a device token');
});
