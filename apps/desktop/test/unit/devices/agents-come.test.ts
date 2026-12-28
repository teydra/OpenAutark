// Whether the agents of a joined company are still to come from another PC (runtime/devices/agents-come.ts): then nobody
// makes a Manager here. The join over a real link: onboarding/home-begins.test.ts.
// Owns: that answer, from rows alone. Never: a link, a real profile or a real company.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { agentsCome, agentsFrom, foundedHere, noteJoinedHere, startWithoutThem } from '../../../src/runtime/devices/agents-come.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { POSITION_NS } from '../../../src/runtime/devices/sync/position.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { userHomes } from '../../../src/shared/model/my-id.ts';
import { homePc } from '../host/home-fixture.ts';

function pcs(t: TestContext, joined = true) {
  const pc = homePc(t);
  pc.add(1);
  const { db } = pc.boot(1);
  const devices = new DevicesRepo(db);
  const other = (id: string, more: Partial<DeviceRecord> = {}) =>
    devices.upsert({ id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'offline', self: false, ...more });
  other('dev_me', { self: true });
  if (joined) db.run('UPDATE devices SET added_by = 1 WHERE self = 1', []); // as the join writes it
  return { db, kv: new KvRepo(db), devices, other };
}

test('a PC that founded its company waits for nobody, whoever joined it since', (t) => {
  const { db, other } = pcs(t, false);
  other('dev_a');
  assert.equal(agentsCome(db), false);
});

test('let in again under its old number, a PC has nobody who added it: the note of the join says that it waits', (t) => {
  const { db, other } = pcs(t, false);
  other('dev_a');
  assert.equal(foundedHere(db), true);
  noteJoinedHere(db, 1);
  assert.equal(foundedHere(db), false);
  assert.deepEqual(agentsFrom(db), ['dev_a']);
});

test('a join from before homes were switched on counts once they are; until then nobody waits', (t) => {
  const { db, other } = pcs(t, false);
  other('dev_a');
  userHomes.on = false;
  noteJoinedHere(db, 1);
  assert.equal(agentsCome(db), false);
  userHomes.on = true;
  assert.equal(foundedHere(db), false);
  assert.equal(agentsCome(db), true);
});

test('without homes nobody waits, also after a join', (t) => {
  const { db, other } = pcs(t);
  other('dev_a');
  userHomes.on = false; // the fixture puts back what it found
  assert.equal(agentsCome(db), false);
});

test('an answer without agents ends nothing: the PC that has them can be the one that is off', (t) => {
  const { db, kv, other } = pcs(t);
  other('dev_a', { status: 'pairing' });
  other('dev_new');
  assert.equal(agentsCome(db), true, 'nobody has answered');
  kv.set(POSITION_NS, 'dev_new', { first: false, retry: [] }, 2);
  assert.equal(agentsCome(db), true, 'one is through its list and brought none');
});

test('without a PC that could bring them nobody waits: none left, or only somebody else\'s', (t) => {
  const { db, devices, other } = pcs(t);
  other('dev_a');
  other('dev_phone', { kind: 'phone' });
  other('dev_hers', { personId: 'per_other00001' });
  other('dev_colleague', { joinedAs: 'colleague' });
  assert.equal(agentsCome(db), true);
  devices.patch('dev_a', { status: 'revoked', revokedAt: 2 });
  assert.equal(agentsCome(db), false);
});

test('the PC of the employer brings agents like the person\'s own, and the person can start without them', (t) => {
  const { db, other } = pcs(t);
  other('dev_ceo', { joinedAs: 'employee' });
  other('dev_own');
  assert.deepEqual(agentsFrom(db).sort(), ['dev_ceo', 'dev_own']);
  startWithoutThem(db, 2);
  assert.deepEqual(agentsFrom(db), []);
  assert.equal(agentsCome(db), false);
});
