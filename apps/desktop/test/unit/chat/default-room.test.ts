import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './harness.ts';
import { DEFAULT_ROOM_ID, ensureDefaultRoom } from '../../../src/runtime/chat/default-room.ts';

test('the company room is created once and cannot lose its marker or be deleted', () => {
  const h = harness();
  ensureDefaultRoom(h.chats);
  ensureDefaultRoom(h.chats);
  const room = h.chats.get(DEFAULT_ROOM_ID)!;
  assert.equal(room.settings.room, true);
  assert.equal(room.settings.defaultRoom, true);
  assert.equal(h.chats.members(room.id)[0].memberId, 'human');
  h.chats.update(room.id, { settings: { room: undefined, defaultRoom: undefined } }, 'human');
  assert.equal(h.chats.get(room.id)!.settings.defaultRoom, true);
  assert.equal(h.chats.get(room.id)!.settings.room, true);
  assert.throws(() => h.chats.remove(room.id), /cannot be deleted/);
});
