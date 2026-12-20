// Gap b2 G8 (owner 1_1_3 #265: "Konrad works on … server, which this PC cannot. Blödsinn. Also erst mal this PC: Ich bin am Handy."):
// the line a waiting message gets when its agent's home PC is out of reach is read on the phone and every PC alike, so it names
// the PC by its name and never says "this PC", and it is a whole sentence (not cut off).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { awayText } from '../../../src/runtime/agents/dispatch-wait-lines.ts';

test('the away line names the agent and its PC, never "this PC", and ends as a whole sentence', () => {
  const text = awayText('Konrad', 'teydra-server');
  assert.equal(text, "Konrad works on teydra-server, and that PC can't be reached right now. Your message waits and goes to Konrad as soon as the PC is back.");
  assert.doesNotMatch(text, /this PC/i);
  assert.match(text, /\.$/);
});
