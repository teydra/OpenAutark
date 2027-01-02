// Room controls at the chats RPC boundary. Real chat service, synthetic people, in-memory clients.
// Owns: what callers can choose and see. Never: makes a call or runs a matcher.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Conversation, ConversationSettings } from '../../../src/shared/model/chat.ts';
import { roomMatching } from '../../../src/shared/model/room-topics.ts';
import { peopleRig } from '../people/rig.ts';
import { PHONE, TestClient } from '../rpc/s1-helpers.ts';

const bad = { code: 'bad_request' };
const forbidden = { code: 'forbidden' };
const outsideLink = 'https://meet.google.com/abc-defg-hij';

test('a person can set company room options on creation; a phone can change them and members see false too', async (t) => {
  const r = peopleRig();
  t.after(r.cleanup);
  const { client } = await r.join('Sam');
  const meeting = await client.call<Conversation>('chats.create', { title: 'Lobby', access: 'company', roomMatching: true, roomEntry: 'ask' });
  assert.equal(meeting.settings.roomMatching, true);
  assert.equal(meeting.settings.roomEntry, 'ask');
  const { id } = meeting;
  const before = r.chats.members(id);
  const phone = new TestClient(r.server, PHONE);
  await phone.call('chats.update', { id, settings: { roomMatching: false, roomEntry: 'open', notifications: 'off' } });
  const { settings } = await client.call<Conversation>('chats.get', { id });
  assert.equal(settings.roomMatching, false);
  assert.equal(settings.roomEntry, 'open');
  assert.equal(settings.notifications, undefined, 'personal settings stay private');
  assert.equal(settings.everyone, true);
  assert.deepEqual(r.chats.members(id), before);
  await assert.rejects(client.call('chats.update', { id, settings: { roomMatching: true } }), forbidden);
});

test('a new company room looks for who fits without anyone turning it on; a restricted one or an outside link never does', async (t) => {
  const r = peopleRig();
  t.after(r.cleanup);
  const create = (options: { access?: 'company' | 'restricted'; outsideLink?: string; roomMatching?: boolean }) =>
    r.owner.call<Conversation>('chats.create', { title: 'Lobby', agentIds: [], access: 'company', ...options });
  assert.equal(roomMatching(await create({})), true);
  assert.equal(roomMatching(await create({ roomMatching: false })), false, 'whoever turned it off keeps it off');
  assert.equal(roomMatching(await create({ access: 'restricted' })), false);
  assert.equal(roomMatching(await create({ outsideLink })), false);
});

test('open live entry in a restricted meeting does not open the chat or permit matching', async (t) => {
  const r = peopleRig();
  t.after(r.cleanup);
  const { client } = await r.join('Sam');
  const mine = await client.call<Conversation>('chats.create', { title: 'Planning', access: 'restricted' });
  assert.equal(mine.settings.roomEntry, r.chats.get(mine.id)?.settings.roomEntry, 'creator sees the stored default');
  const { id } = await r.owner.call<Conversation>('chats.create', { title: 'Board', access: 'restricted', roomEntry: 'ask' });
  await r.owner.call('chats.update', { id, settings: { roomEntry: 'open' } });
  await assert.rejects(client.call('chats.get', { id }));
  await assert.rejects(r.owner.call('chats.update', { id, settings: { roomMatching: true, roomEntry: 'ask' } }), bad);
  const settings = r.chats.get(id)!.settings;
  assert.equal(settings.meeting, 'restricted');
  assert.equal(settings.roomEntry, 'open');
  assert.equal(settings.roomMatching, undefined);
});

test('the choices are strict, even in a batch with another valid change', async (t) => {
  const r = peopleRig();
  t.after(r.cleanup);
  const room = { title: 'Lobby', room: true };
  for (const options of [{ roomEntry: 'direct' }, { roomEntry: null }, { roomMatching: 1 }, { roomMatching: null }]) {
    await assert.rejects(r.owner.call('chats.create', { ...room, ...options }), bad);
  }
  await assert.rejects(r.owner.call('chats.create', { agentIds: [], roomEntry: 'open' }), bad);
  await assert.rejects(r.owner.call('chats.create', { title: 'Board', access: 'restricted', roomMatching: false }), bad);
  await assert.rejects(r.owner.call('chats.create', { ...room, outsideLink, roomMatching: true }), bad);
  const { id } = await r.owner.call<Conversation>('chats.create', { ...room, roomMatching: false, roomEntry: 'ask' });
  for (const settings of [{ roomEntry: null }, { roomEntry: 'allow' }, { roomMatching: null }, { roomMatching: 'true' }, { outsideLink, roomMatching: true }]) {
    await assert.rejects(r.owner.call('chats.update', { id, title: 'Changed', settings }), bad);
  }
  assert.equal(r.chats.get(id)?.title, room.title);
  assert.equal(r.chats.get(id)?.settings.roomEntry, 'ask');
  await r.owner.call('chats.update', { id, settings: { outsideLink } });
  await assert.rejects(r.owner.call('chats.update', { id, settings: { roomMatching: true } }), bad);
  await r.owner.call('chats.update', { id, settings: { outsideLink: null, roomMatching: true } });
  assert.equal(r.chats.get(id)?.settings.roomMatching, true);
});

test('plain chats, temporary and externally sourced calls have no room controls', async (t) => {
  const r = peopleRig();
  t.after(r.cleanup);
  const cases: ConversationSettings[] = [{}, { room: true, temporary: true }, { room: true, source: { kind: 'phone' } }];
  for (const settings of cases) {
    const { id } = r.chats.create({ createdBy: 'human', title: 'Call', agentIds: [], settings });
    await assert.rejects(r.owner.call('chats.update', { id, settings: { roomMatching: true } }), bad);
    await assert.rejects(r.owner.call('chats.update', { id, settings: { roomEntry: 'ask' } }), bad);
  }
});

test('an agent, a launch token or another display cannot set either option, even on creation', async (t) => {
  const r = peopleRig();
  t.after(r.cleanup);
  const room = { title: 'Lobby', access: 'company', agentIds: ['ag_research'] };
  const { id } = await r.owner.call<Conversation>('chats.create', { ...room, roomEntry: 'ask', roomMatching: false });
  for (const client of [
    new TestClient(r.server, { kind: 'owner', agentId: 'ag_research' }),
    new TestClient(r.server, { kind: 'owner' }),
    new TestClient(r.server, { kind: 'device', deviceId: 'dev_phone', aside: true }),
  ]) {
    for (const settings of [{ roomEntry: 'open' }, { roomMatching: true }]) {
      await assert.rejects(client.call('chats.create', { ...room, ...settings }), forbidden);
      await assert.rejects(client.call('chats.update', { id, settings }), forbidden);
    }
  }
  assert.equal(r.chats.get(id)?.settings.roomEntry, 'ask');
  assert.equal(r.chats.get(id)?.settings.roomMatching, false);
});
