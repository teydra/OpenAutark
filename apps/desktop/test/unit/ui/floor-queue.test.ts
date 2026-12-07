// Meetings with AIs F2: the call floor's queue as the in-call screen draws it (src/ui/calls/floor-queue-model.ts) on the
// fake live states – who is next, who wants to speak with what it would add, oldest first; nothing without a floor or
// with nobody waiting; the agent who already speaks is never listed (its ring on the face says it).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeLive } from '../../../src/ui/calls/fake-live.ts';
import { floorQueue } from '../../../src/ui/calls/floor-queue-model.ts';

test('floor queue: next and the waiting agents with their names and words; nothing without a floor', () => {
  const state = fakeLive('floor', 'c1');
  assert.deepEqual(floorQueue(state), {
    next: { agentId: 'agent-ben', name: 'Ben', about: 'Die Mail sagt der 22.' },
    wants: [
      { agentId: 'agent-cleo', name: 'Cleo', about: 'Der Preis hat sich geändert' },
      { agentId: 'agent-dan', name: 'Dan', about: 'Server ist frei ab Montag' },
    ],
  });
  assert.equal(floorQueue(fakeLive('normal', 'c1')), undefined, 'no floor: the screen as before');
  assert.equal(floorQueue({ ...state, floor: { queue: [], aiChain: 0 } }), undefined, 'a floor with nobody waiting shows nothing');
  const benSpeaks = { ...state, agents: state.agents.map((agent) => ({ ...agent, speaking: agent.agentId === 'agent-ben' ? true as const : undefined })) };
  assert.equal(floorQueue(benSpeaks)?.next, undefined, 'once Ben speaks, the ring on his face says it');
  const unknown = { ...state, floor: { queue: [{ agentId: 'agent-zed', about: '', at: 0, expiresAt: 1 }], aiChain: 0 } };
  assert.deepEqual(floorQueue(unknown)?.wants, [{ agentId: 'agent-zed', name: 'agent-zed', about: '' }]);
});
