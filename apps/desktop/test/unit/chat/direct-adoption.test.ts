// Round 85 A+B: the default 1:1 adopts only an ordinary old chat of the pair – never an untitled voice room
// (settings.room), and never misses the old untitled chat because fifty newer named topics come first.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from './harness.ts';
import { findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_kim', 'Kim'));
  Object.assign(h.services, { settings: { get: () => ({ profile: { name: 'Mara' } }) } as unknown as RuntimeServices['settings'] });
  return h;
}

test('A: an untitled voice room of the pair is not adopted as their default 1:1', () => {
  const h = setup();
  const room = h.chats.create({ agentIds: ['ag_kim'], createdBy: 'human', settings: { room: true } });
  const direct = findOrCreateDirect(h.services, 'human', 'ag_kim', { createdBy: 'human' });
  assert.notEqual(direct, room.id);
  assert.equal(h.chats.get(room.id)?.settings.direct, undefined, 'the room got no direct mark');
  assert.equal(h.chats.get(room.id)?.settings.room, true);
});

test('B: fifty newer named topics do not hide the pair\'s old untitled chat', () => {
  const h = setup();
  const old = h.chats.create({ agentIds: ['ag_kim'], createdBy: 'human' });
  for (let i = 1; i <= 50; i++) {
    h.clock.advance(1000); // each topic is newer than the old chat
    h.chats.create({ title: `Project ${i}`, agentIds: ['ag_kim'], createdBy: 'human' });
  }
  assert.equal(findOrCreateDirect(h.services, 'human', 'ag_kim', { createdBy: 'human' }), old.id);
});
