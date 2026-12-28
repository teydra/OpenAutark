// F-52 people: the owner is the first person, people are created, get their device's person token when a device is
// accepted (identity-sync P5: the one pairing flow – rig.ts device()), authenticate with a person scope, are audited,
// and revoked at once (tokens, connections, chats, open work, reports).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { peopleRig, settle } from './rig.ts';
import { DEVICE_SCOPE_PHONE } from './scopes.ts';
import { TestClient } from '../rpc/s1-helpers.ts';
import type { Person } from '../../../src/shared/model/people.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';

test('the owner is the first person; a new person is created, audited and listed', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  r.services.settings.update({ profile: { name: 'Mara' } });
  const anna = await r.owner.call<Person>('people.save', { name: 'Anna Berg', title: 'Designer', managerId: 'human' });
  assert.match(anna.id, /^per_/);
  assert.equal(anna.status, 'invited');
  assert.equal(anna.managerId, 'human');
  const list = await r.owner.call<Person[]>('people.list');
  assert.deepEqual(list.map((person) => [person.name, person.owner]), [['Mara', true], ['Anna Berg', false]]);
  await assert.rejects(r.owner.call('people.save', { id: anna.id, managerId: anna.id }), /themselves/);
  await assert.rejects(r.owner.call('people.save', { id: 'human', managerId: anna.id }), /top of the organisation/);
});

test('an accepted device of a person holds a person token; the person is active and sees only their methods', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const joined = await r.join('Anna Berg', { title: 'Designer' });
  assert.equal(joined.person.status, 'active');
  assert.equal(joined.scope.kind, 'person');
  assert.equal(joined.scope.personId, joined.person.id);
  assert.equal(joined.person.devices?.length, 1);
  assert.equal(joined.person.devices?.[0].name, "Anna Berg's phone");
  const info = await joined.client.call<{ kind: string; person: { name: string }; allowedMethods: string[] }>('session.info');
  assert.equal(info.kind, 'person');
  assert.equal(info.person.name, 'Anna Berg');
  assert.ok(info.allowedMethods.includes('messages.send'));
  assert.ok(info.allowedMethods.includes('pwa.pushSubscribe') && info.allowedMethods.includes('pwa.pushConfig'), 'notifications on their device');
  for (const method of ['people.save', 'agents.update', 'tasks.delete', 'secrets.list', 'remote.state', 'files.uploadPath', 'pwa.state']) {
    assert.ok(!info.allowedMethods.includes(method), method);
  }
  assert.ok(!info.allowedMethods.includes('settings.update'), 'a person keeps no settings of their own on this PC');
  await assert.rejects(joined.client.call('people.save', { name: 'Eve' }), /not allowed/);
  await assert.rejects(joined.client.call('tasks.delete', { id: 'task_x' }), /not allowed/);
});

test('changed rights reach the open app at once: only that person\'s connections close, and the next one has the new rights', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const anna = await r.join('Anna Berg');
  const ben = await r.join('Ben Vogt');
  await anna.client.call('events.subscribe', { topics: ['org'] });
  assert.ok((await anna.client.call<{ allowedMethods: string[] }>('session.info')).allowedMethods.includes('chats.create'));
  // A change that is not about her rights (title) and a new device of hers keep the connection.
  await r.owner.call('people.save', { id: anna.person.id, title: 'Lead designer' });
  await settle();
  assert.equal(anna.client.raw.closed, false, 'a title change keeps it open');
  assert.ok(anna.client.events('person.upserted').length > 0, 'her app hears the change as an event');
  // Her rights change: her connection closes now (event-driven, no polling) – Ben's stays.
  await r.owner.call('people.save', { id: anna.person.id, scopes: { spaces: ['sp_company'], startChats: false, assignAgents: true } });
  await settle();
  assert.equal(anna.client.raw.closed, true, 'her open app reconnects at once');
  assert.equal(ben.client.raw.closed, false, 'another person\'s app is untouched');
  const again = new TestClient(r.server, { ...anna.scope, secure: true });
  const info = await again.call<{ allowedMethods: string[]; person: { scopes: Person['scopes'] } }>('session.info');
  assert.equal(info.allowedMethods.includes('chats.create'), false, 'the reconnected app offers no "+ Chat"');
  assert.equal(info.person.scopes.startChats, false);
  // A new manager or the same rights in another order are no rights change: the directory event carries it.
  await again.call('events.subscribe', { topics: ['org'] });
  await r.owner.call('people.save', { id: anna.person.id, managerId: 'ag_manager' });
  await r.owner.call('people.save', { id: anna.person.id, scopes: { assignAgents: true, startChats: false, spaces: ['sp_company'] } });
  await settle();
  assert.equal(again.raw.closed, false, 'still open');
  assert.ok(again.events('person.upserted').some((event) => (event.data as Person).managerId === 'ag_manager'), 'the new manager arrives live');
});

test('an archived space a person already names stays valid: their other rights can still be saved', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const anna = await r.join('Anna Berg');
  r.org.spaceList = r.org.spaceList.map((space) => (space.id === 'sp_company' ? { ...space, archivedAt: 1 } : space));
  r.org.spaces = (includeArchived?: boolean) => r.org.spaceList.filter((space) => includeArchived || space.archivedAt === undefined);
  const saved = await r.owner.call<Person>('people.save', { id: anna.person.id, scopes: { spaces: ['sp_company'], startChats: false, assignAgents: true } });
  assert.deepEqual(saved.scopes.spaces, ['sp_company']);
});

test('a joined person stays in (no phone switch since B-078)', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const anna = await r.join('Anna Berg');
  assert.ok(r.service.authenticate(anna.token));
  assert.equal(r.service.isLive(anna.scope), true);
});

test('a second device of the person; removing one device drops only that connection', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const phone = await r.join('Anna Berg');
  const laptop = r.device(phone.person.id, 'Laptop');
  assert.equal(r.service.require(phone.person.id).devices?.length, 2);
  await r.owner.call('people.removeDevice', { id: phone.person.id, deviceId: phone.scope.deviceId });
  await settle();
  assert.equal(phone.client.raw.closed, true, 'the removed phone is cut off');
  assert.equal(laptop.client.raw.closed, false, 'the laptop stays');
  assert.equal((await laptop.client.call<{ kind: string }>('session.info')).kind, 'person');
  assert.equal(r.service.require(phone.person.id).status, 'active');
});

test('F13: an employee\'s PC that linked makes its person active with one joined line; the owner and a removed person refuse', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const anna = r.service.save({ name: 'Anna Berg', title: 'Designer' });
  assert.equal(anna.status, 'invited', 'made at Accept (remote.decide newPerson) like any new person');
  const events: Person[] = [];
  r.bus.on('person.upserted', (person) => events.push(person));
  const joined = r.service.joinedWith(anna.id, { id: 'dev_annapc000001', name: 'Anna laptop' });
  assert.equal(joined.status, 'active');
  assert.ok(joined.joinedAt);
  assert.deepEqual(events.map((person) => person.status), ['active'], 'Team › People hears it at once');
  const [line] = r.service.audit(anna.id);
  assert.deepEqual([line.action, line.details], ['joined', { deviceId: 'dev_annapc000001', device: 'Anna laptop' }]);
  assert.throws(() => r.service.joinedWith('human', { id: 'dev_x', name: 'X' }), /no longer has access/);
  r.service.revoke(anna.id);
  assert.throws(() => r.service.joinedWith(anna.id, { id: 'dev_x', name: 'X' }), /no longer has access/);
});
