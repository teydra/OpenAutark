// A meeting's own outside link (CEO wish C35): given when the meeting is made or later, refused when it is no link, left
// alone by other changes, on one meeting only, and seen by the people in it.
// Owns: these checks over RPC. Never: what a person may paste and how it is cleared (rpc/outside-link.test.ts) or the app's forms.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Conversation, ConversationSummary } from '../../../src/shared/model/chat.ts';
import { OUTSIDE_LINK_HELP } from '../../../src/shared/model/meeting-addresses.ts';
import { peopleRig } from '../people/rig.ts';
import { OWNER, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

const MEET = 'https://meet.google.com/abc-defg-hij';
const TEAMS = 'https://teams.microsoft.com/meet/123456?p=abc';

test('a meeting is made with its own link; another one has none', async (t) => {
  const f = rpcFixture();
  t.after(f.cleanup);
  const owner = new TestClient(f.server, OWNER);
  const made = await owner.call<Conversation>('chats.create', { title: 'Planning', agentIds: [], room: true, outsideLink: 'meet.google.com/abc-defg-hij' });
  const other = await owner.call<Conversation>('chats.create', { title: 'Standup', agentIds: [], room: true });
  const read = (id: string) => owner.call<ConversationSummary>('chats.get', { id });
  assert.deepEqual([made.settings.room, made.settings.outsideLink], [true, MEET], 'kept as the link it stands for');
  assert.equal((await read(made.id)).settings.outsideLink, MEET);
  assert.equal((await read(other.id)).settings.outsideLink, undefined);
});

test('what is no link is refused, and a chat that is no meeting gets none', async (t) => {
  const f = rpcFixture();
  t.after(f.cleanup);
  const owner = new TestClient(f.server, OWNER);
  const before = (await owner.call<ConversationSummary[]>('chats.list')).length;
  for (const outsideLink of ['javascript:alert(1)', 'http://meet.google.com/abc-defg-hij', 'Room 3']) {
    const { error } = await owner.request('chats.create', { title: 'Planning', agentIds: [], room: true, outsideLink });
    assert.deepEqual([error?.code, error?.message], ['bad_request', OUTSIDE_LINK_HELP], outsideLink);
  }
  assert.equal((await owner.request('chats.create', { title: 'Plain', agentIds: [], outsideLink: MEET })).error?.code, 'bad_request');
  assert.equal((await owner.call<ConversationSummary[]>('chats.list')).length, before, 'nothing was made');
});

test('the link is changed, kept by other changes, and taken out', async (t) => {
  const f = rpcFixture();
  t.after(f.cleanup);
  const owner = new TestClient(f.server, OWNER);
  const { id } = await owner.call<Conversation>('chats.create', { title: 'Planning', agentIds: [], room: true });
  const link = async () => (await owner.call<ConversationSummary>('chats.get', { id })).settings.outsideLink;
  await owner.call('chats.update', { id, settings: { outsideLink: TEAMS } });
  assert.equal(await link(), TEAMS);
  assert.equal((await owner.request('chats.update', { id, settings: { outsideLink: 'Room 3' } })).error?.code, 'bad_request');
  await owner.call('chats.update', { id, title: 'Review', settings: { notifications: 'off' } });
  assert.equal(await link(), TEAMS, 'a refused link and other changes leave it');
  await owner.call('chats.update', { id, settings: { outsideLink: null } });
  assert.equal(await link(), undefined);
  assert.equal(f.chats.get(id)?.settings.room, true, 'it stays a meeting');
});

test('a colleague in the meeting sees its link', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const anna = await r.join('Anna Berg');
  const room = r.chats.create({ agentIds: ['ag_research'], createdBy: 'human', title: 'Planning', settings: { room: true, outsideLink: MEET } });
  r.chats.setMembers(room.id, { add: [anna.person.id] }, 'human');
  assert.equal((await anna.client.call<ConversationSummary>('chats.get', { id: room.id })).settings.outsideLink, MEET);
});
