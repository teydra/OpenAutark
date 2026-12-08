import { test } from 'node:test';
import assert from 'node:assert/strict';
import { patchedAgent } from '../../../src/runtime/org/patch.ts';
import type { Agent } from '../../../src/shared/model/org.ts';

const agent = { id: 'a', name: 'A', avatar: { kind: 'initials', value: 'A' } } as Agent;
const rules = { nameTaken: () => false, spaceExists: () => true, checkManager: () => {} };
test('agent voice validates, stores and clears name and speed', () => {
  assert.deepEqual(patchedAgent(agent, { voice: { name: ' nova ', speed: 1.2 } }, rules).voice, { name: 'nova', speed: 1.2 });
  assert.equal(patchedAgent(agent, { voice: {} }, rules).voice, undefined);
  assert.throws(() => patchedAgent(agent, { voice: { speed: Infinity } }, rules));
  assert.throws(() => patchedAgent(agent, { voice: { speed: 0 } }, rules));
  assert.throws(() => patchedAgent(agent, { voice: { name: 'bad!' } }, rules));
});
