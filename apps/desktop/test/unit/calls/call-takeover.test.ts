// Calls v3 (08.12.2026) / 3.1.182: the one rule for a device coming into a call (call-attach.ts attachKind). There is no
// "Move call here": the holder's own person joining takes the call (one audio leg per person); anyone else joins beside and
// evicts nobody; a ring is answered only by a leg that is a proven person.
// Owns: these assertions only (the RPC paths: calls-attach.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachKind } from '../../../src/runtime/calls/call-log.ts';

const ALEX = { personId: 'user:1' };
const SAM = { personId: 'user:2' };
const PORT = {}; // the Audio Port: no person

test('attachKind: the holder\'s own person takes a running call by joining; everyone else joins beside', () => {
  const held = { personId: 'user:1' };
  assert.equal(attachKind(held, 'running', ALEX), 'take', 'the same person: the call (and its voice) comes to this device');
  assert.equal(attachKind(held, 'running', SAM), 'join', 'another person: join, nobody evicted');
  assert.equal(attachKind(held, 'running', PORT), 'join', 'a leg without a person never takes a call');
  assert.equal(attachKind({}, 'running', ALEX), 'join', 'a holder without a proven person (an older row) is never taken');
  assert.equal(attachKind({ personId: 'user:1', holderOut: true }, 'running', ALEX), 'join', 'the holder left: there is nobody to take from');
  assert.equal(attachKind({ personId: '' }, 'running', { personId: '' }), 'join', 'empty ids prove nothing');
});

test('attachKind: a ring is answered by a person; an ended call takes nobody', () => {
  assert.equal(attachKind({}, 'ringing', ALEX), 'answer');
  assert.equal(attachKind({}, 'ringing', PORT), undefined, 'the Audio Port does not answer a ring');
  for (const state of ['ended', 'missed', 'declined'] as const) assert.equal(attachKind({ personId: 'user:1' }, state, ALEX), undefined);
});
