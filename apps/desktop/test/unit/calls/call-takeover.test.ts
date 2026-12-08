// Calls v3 (08.12.2026): the one rule for a device coming into a call (call-log.ts attachKind). Join is the default and
// evicts nobody; a ring is answered only by a leg that is a proven person; a move needs the ask AND the holder's own person.
// Owns: these assertions only (the RPC paths: calls-attach.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachKind } from '../../../src/runtime/calls/call-log.ts';

const ALEX = { personId: 'user:1' };
const SAM = { personId: 'user:2' };
const PORT = {}; // the Audio Port: no person

test('attachKind: a running call joins by default; it moves only when asked and only for the holder\'s own person', () => {
  const held = { personId: 'user:1' };
  assert.equal(attachKind(held, 'running', ALEX, false), 'join', 'not asked: join');
  assert.equal(attachKind(held, 'running', ALEX, true), 'move', 'asked by the same person: move');
  assert.equal(attachKind(held, 'running', SAM, true), 'join', 'asked by another person: join, nobody evicted');
  assert.equal(attachKind(held, 'running', PORT, true), 'join', 'a leg without a person never moves a call');
  assert.equal(attachKind({}, 'running', ALEX, true), 'join', 'a holder without a proven person (an older row) is never moved');
  assert.equal(attachKind({ personId: 'user:1', holderOut: true }, 'running', ALEX, true), 'join', 'the holder left: there is nobody to move from');
  assert.equal(attachKind({ personId: '' }, 'running', { personId: '' }, true), 'join', 'empty ids prove nothing');
});

test('attachKind: a ring is answered by a person; an ended call takes nobody', () => {
  assert.equal(attachKind({}, 'ringing', ALEX, false), 'answer');
  assert.equal(attachKind({}, 'ringing', PORT, false), undefined, 'the Audio Port does not answer a ring');
  for (const state of ['ended', 'missed', 'declined'] as const) assert.equal(attachKind({ personId: 'user:1' }, state, ALEX, true), undefined);
});
