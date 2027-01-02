// Agents that go on alone in a room (runtime/calls/live/still-talking.ts): with no person in it they write to each other in
// its chat and no call is open; when a person opens the room again, those still at it are in at once and the live voice has
// an agent to speak as. Owns: these checks. Never: a real model, login or socket.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HUMAN_ID } from '../../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../../src/runtime/contracts.ts';
import { CallLog } from '../../../../src/runtime/calls/call-log.ts';
import { STILL_MS, stillTalking } from '../../../../src/runtime/calls/live/still-talking.ts';
import { openingSeats } from '../../../../src/runtime/calls/live/start-scope.ts';
import { realtimeAgent } from '../../../../src/runtime/calls/realtime/setup.ts';
import { agent, harness } from '../../chat/harness.ts';

const DEVICE = { key: 'pc-1', name: 'PC' };
const MEMBERS = ['ag_ava', 'ag_ben', 'ag_cleo'];

function setup(settings: Record<string, unknown> = { room: true }) {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  h.org.add(agent('ag_ben', 'Ben', { managerId: 'ag_ava' }));
  h.org.add(agent('ag_cleo', 'Cleo', { managerId: 'ag_ava' }));
  const services = h.services as unknown as RuntimeServices;
  const room = h.chats.create({ title: 'Design room', agentIds: MEMBERS, createdBy: HUMAN_ID, lead: 'ag_ava', settings: settings as never });
  const log = new CallLog(() => services);
  const says = (authorId: string, body: string, mentions: string[] = []) => h.chats.send({ conversationId: room.id, body, authorId, authorKind: 'agent', mentions });
  const ended = () => { const callId = log.start(room.id, DEVICE); h.clock.advance(1000); log.end(callId, DEVICE.key); h.clock.advance(1000); return callId; };
  const agents = (callId: string) => log.record(room.id, callId)?.agents;
  return { h, services, room, log, says, ended, agents };
}

test('two agents go on after the call; the person who comes back finds both in, and the live voice has its agent', () => {
  const { services, room, log, says, ended, agents, h } = setup();
  const before = ended();
  assert.equal(agents(before), undefined, 'the first call began with nobody');
  says('ag_ben', '@Ava which of the two headers do we take?', ['ag_ava']);
  says('ag_ava', '@Ben the narrow one.', ['ag_ben']);
  assert.equal(log.running().length, 0, 'their talk opens no call');
  h.clock.advance(60_000);
  const callId = log.start(room.id, DEVICE);
  assert.notEqual(callId, before);
  assert.deepEqual(agents(callId), ['ag_ben', 'ag_ava']);
  const seats = openingSeats(services, room.id, callId, log.record(room.id, callId), MEMBERS);
  assert.deepEqual([...seats.ins].sort(), ['ag_ava', 'ag_ben']);
  assert.equal(seats.lead, 'ag_ava');
  assert.equal(seats.listened.has('ag_cleo'), false, 'the third stays out');
  assert.equal(realtimeAgent(services, room.id, undefined, undefined, callId), 'ag_ava');
});

test('a linked member who opens the room finds them in as well', () => {
  const { room, log, says, agents } = setup();
  says('ag_ben', '@Ava ready?', ['ag_ava']);
  assert.deepEqual(agents(log.reserve(room.id)), ['ag_ben', 'ag_ava']);
});

test('the person\'s own line in between does not end their talk', () => {
  const { services, h, room, says } = setup();
  says('ag_ben', '@Ava ready?', ['ag_ava']);
  h.chats.send({ conversationId: room.id, body: 'I am back in a minute', authorId: HUMAN_ID, authorKind: 'human', mentions: [] });
  assert.deepEqual(stillTalking(services, room.id), ['ag_ben', 'ag_ava']);
});

test('a room stays empty after a report to nobody, a talk before the last call ended, and one that is over', () => {
  const alone = setup();
  alone.says('ag_ben', 'The header is done.');
  alone.says('ag_ben', '@Ben a note to myself', ['ag_ben']);
  assert.deepEqual(stillTalking(alone.services, alone.room.id), []);

  const earlier = setup();
  earlier.says('ag_ben', '@Ava ready?', ['ag_ava']);
  earlier.h.clock.advance(1000);
  earlier.ended();
  assert.deepEqual(stillTalking(earlier.services, earlier.room.id), []);

  const over = setup();
  over.says('ag_ben', '@Ava ready?', ['ag_ava']);
  over.h.clock.advance(STILL_MS + 1);
  assert.deepEqual(stillTalking(over.services, over.room.id), []);
});

test('only agents that are still in the room count', () => {
  const { services, h, room, says } = setup();
  says('ag_ben', '@Ava and @Cleo, ready?', ['ag_ava', 'ag_cleo']);
  h.chats.setMembers(room.id, { remove: ['ag_ava'] }, HUMAN_ID);
  assert.deepEqual(stillTalking(services, room.id), ['ag_ben', 'ag_cleo']);
});

test('a group that is no room, and a room that asks first, take nobody in by themselves', () => {
  for (const settings of [{}, { room: true, roomEntry: 'ask' }]) {
    const { services, room, says } = setup(settings);
    says('ag_ben', '@Ava ready?', ['ag_ava']);
    assert.deepEqual(stillTalking(services, room.id), [], JSON.stringify(settings));
  }
});
