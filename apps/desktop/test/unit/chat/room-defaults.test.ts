// New meetings take one snapshot of the company's entry choices, no matter who starts one.
// Owns: creation, scope and sync assertions. Never: real people, devices or a running call.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { peopleRig } from '../people/rig.ts';
import { rpcFixture, TestClient } from '../rpc/s1-helpers.ts';
import { record } from '../devices/sync-net.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { roomEntry } from '../../../src/shared/model/room-topics.ts';
import { settingsPatch, syncedSettings, theirsAlone } from '../../../src/runtime/devices/sync/settings.ts';
import type { Conversation } from '../../../src/shared/model/chat.ts';
import type { MeetingAccess } from '../../../src/shared/model/meeting.ts';

const PHONE = { kind: 'device', deviceId: 'dev_phone' } as const;
const create = (client: TestClient, access: MeetingAccess) => client.call<Conversation>('chats.create', { title: 'Review', access });
const change = { calls: { roomDefaults: { restricted: 'open', company: 'ask' } } } as const;

test('a change from a paired device applies only to new meetings, including those another person creates', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const alex = await r.join('Alex Ward');
  const sam = await r.join('Sam Lee');
  const other = r.device(alex.person.id, 'Tablet');
  const oldPrivate = await create(alex.client, 'restricted');
  const oldCompany = await create(r.owner, 'company');
  const phone = new TestClient(r.server, { ...PHONE, secure: true });
  await phone.call('settings.update', change);

  const mine = await create(other.client, 'restricted');
  const room = await create(sam.client, 'company');
  assert.equal(mine.settings.roomEntry, 'open');
  assert.equal(room.settings.roomEntry, 'ask');
  await assert.rejects(sam.client.call('chats.get', { id: mine.id }), 'direct entry is still invite-only');
  const explicit = await r.owner.call<Conversation>('chats.create', { access: 'company', title: 'Lobby', roomEntry: 'open' });
  assert.equal(explicit.settings.roomEntry, 'open');
  assert.equal(roomEntry({ id: 'legacy', settings: { meeting: 'restricted' } }), 'ask');
  assert.equal(roomEntry({ id: 'legacy', settings: { room: true } }), 'open');

  await r.owner.call('settings.update', { calls: { roomDefaults: null } });
  assert.deepEqual([oldPrivate, oldCompany, mine, room].map(({ id }) => r.chats.get(id)?.settings.roomEntry), ['ask', 'open', 'open', 'ask']);
  assert.equal((await create(r.owner, 'restricted')).settings.roomEntry, 'ask');
  assert.equal((await create(r.owner, 'company')).settings.roomEntry, 'open');
});

test('only an authorized company editor can change valid defaults, not another member or an insecure device', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const alex = await r.join('Alex Ward');
  for (const client of [alex.client, new TestClient(r.server, PHONE), new TestClient(r.server, { ...PHONE, secure: true, aside: true })]) {
    await assert.rejects(client.call('settings.update', change));
  }
  for (const roomDefaults of [{ restricted: true }, { company: 'guest' }, { private: 'open' }, []]) {
    await assert.rejects(r.owner.call('settings.update', { calls: { roomDefaults } }), { code: 'bad_request' });
  }
  assert.equal(r.services.settings.get().calls?.roomDefaults, undefined);
});

test('a once-authorized paired phone cannot change company defaults after its PC joins as a member', async (t) => {
  const r = rpcFixture();
  t.after(r.cleanup);
  const phone = new TestClient(r.server, { ...PHONE, secure: true });
  await phone.call('settings.update', change);
  const repo = new DevicesRepo(r.db);
  repo.upsert(record('dev_here', { self: true }));
  repo.upsert(record('dev_company', { joinedAs: 'employee', pairedAt: r.clock.now(), status: 'offline' }));
  for (const calls of [null, { roomDefaults: null }, { roomDefaults: { company: 'open' } }]) {
    await assert.rejects(phone.call('settings.update', { calls }), { code: 'forbidden' });
  }
  assert.deepEqual(r.services.settings.get().calls?.roomDefaults, change.calls.roomDefaults);
});

test('a separate company sync unit reaches a second runtime, not a local audio option', async (t) => {
  const a = peopleRig(), b = peopleRig();
  t.after(() => { a.cleanup(); b.cleanup(); });
  await a.owner.call('settings.update', change);
  assert.equal(theirsAlone('calls.roomDefaults'), false);
  const unit = syncedSettings(a.services.settings.get())['calls.roomDefaults'];
  assert.deepEqual(unit, change.calls.roomDefaults);
  b.services.settings.update(settingsPatch(b.services.settings.get(), { 'calls.roomDefaults': unit }));
  assert.equal((await create(b.owner, 'company')).settings.roomEntry, 'ask');
  assert.equal((await create(b.owner, 'restricted')).settings.roomEntry, 'open');
  const temporary = b.chats.create({ createdBy: 'human', agentIds: [], settings: { room: true, temporary: true } });
  assert.equal(temporary.settings.roomEntry, undefined);
  const plain = b.chats.create({ createdBy: 'human', agentIds: [] });
  assert.equal(plain.settings.roomEntry, undefined);
});
