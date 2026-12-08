import test from 'node:test';
import assert from 'node:assert/strict';
import { midTurnState } from '../../../src/shared/model/mid-turn.ts';
import { MID_TURN_TEXT } from '../../../src/ui/chat/mid-turn-text.ts';

test('mid-turn receipt labels distinguish confirmed intake, pending delivery, and the next turn', () => {
  const label = (running: boolean, held: boolean, taken: boolean) => MID_TURN_TEXT[midTurnState({ running, held, taken })];
  assert.equal(label(true, false, false), 'Being considered');
  assert.equal(label(true, false, true), '✓ Considered');
  assert.equal(label(false, false, true), '✓ Considered', 'the original turn can finish without losing its receipt');
  assert.equal(label(true, true, false), 'Up next', 'an engine which cannot steer does not get a pending receipt');
  assert.equal(label(false, false, false), 'Up next', 'a turn ended without intake');
});
