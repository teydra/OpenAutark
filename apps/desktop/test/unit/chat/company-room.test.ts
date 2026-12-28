// The meeting a new company starts with (runtime/chat/company-room.ts, 2.1.157): the first setup makes it once, with the
// person in it, no agent and "Invite everyone" on; from then on it is a meeting like any other – renamed, changed,
// archived, deleted – and neither a restart nor "Set up team again" makes a second one or brings a deleted one back.
// Owns: these assertions. Two PCs: test/unit/devices/sync-deleted-chat.test.ts; the people in it: people/everyone.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPANY_ROOM_ID, createCompanyRoom } from '../../../src/runtime/chat/company-room.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { harness } from './harness.ts';

const rooms = (h: ReturnType<typeof harness>) => h.db.all<{ id: string }>("SELECT id FROM conversations WHERE json_extract(settings, '$.room') = 1").map((row) => row.id);

test('made once: a meeting with the person in it, no agent, everyone invited', () => {
  const h = harness();
  createCompanyRoom(h);
  createCompanyRoom(h);
  assert.deepEqual(rooms(h), [COMPANY_ROOM_ID]);
  const room = h.chats.get(COMPANY_ROOM_ID)!;
  assert.equal(room.title, 'Company room');
  assert.deepEqual(room.settings, { room: true, everyone: true, roomEntry: 'open', keep: 'month', keepSince: h.clock.now() });
  assert.deepEqual(h.chats.members(room.id).map((member) => member.memberId), ['human']);
  assert.deepEqual(h.chats.messages(room.id), [], 'made quietly');
});

test('a meeting like any other: renamed, changed, archived, back and deleted; another one may carry the name', () => {
  const h = harness();
  new Feed(h.db, () => h.clock.now()).watch();
  createCompanyRoom(h);
  h.chats.update(COMPANY_ROOM_ID, { title: 'Lounge', settings: { everyone: false, guests: 'off' } }, 'human');
  assert.equal(h.chats.get(COMPANY_ROOM_ID)!.title, 'Lounge');
  assert.deepEqual([h.chats.get(COMPANY_ROOM_ID)!.settings.everyone, h.chats.get(COMPANY_ROOM_ID)!.settings.guests], [false, 'off']);
  h.chats.archive(COMPANY_ROOM_ID);
  assert.ok(h.chats.get(COMPANY_ROOM_ID)!.archivedAt);
  h.chats.unarchive(COMPANY_ROOM_ID);
  createCompanyRoom(h);
  assert.equal(h.chats.get(COMPANY_ROOM_ID)!.title, 'Lounge', 'asked for again, it stays as the person made it');

  h.chats.remove(COMPANY_ROOM_ID);
  createCompanyRoom(h);
  assert.deepEqual(rooms(h), [], 'deleted for good');
  const own = h.chats.create({ title: 'Company room', agentIds: [], createdBy: 'human', settings: { room: true } });
  assert.notEqual(own.id, COMPANY_ROOM_ID);
  assert.deepEqual(rooms(h), [own.id], 'a new meeting of that name is an ordinary one');
});
