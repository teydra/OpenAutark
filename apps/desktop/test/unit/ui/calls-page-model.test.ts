// Calls rebuilt (DESIGN 07.12.2026 §2.5, §2.7): the incoming screen's rules (src/ui/calls/calls-page-model.ts) and the
// call bubble's summary (src/ui/chat/call/call-card-model.ts summaryLines): the incoming screen's words with sound or
// display only, which rings show, and the after-call lines. (The Calls page's list: calls-list-model.test.ts.)
// Owns: these assertions. Never: renders (test/ui/calls-window.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { incomingView } from '../../../src/ui/calls/calls-page-model.ts';
import { fakeRing } from '../../../src/ui/calls/fake-live.ts';
import { summaryLines } from '../../../src/ui/chat/call/call-card-model.ts';
import { ringingHere, ringsAloud } from '../../../src/ui/chat/call/call-notices.ts';

const NOW = Date.UTC(2026, 11, 7, 14, 0, 0);

test('the incoming screen: who calls, why, who joined the ring, the opening sentence; display-only says so', () => {
  const loud = incomingView(fakeRing('c1', NOW, 'sound'));
  assert.equal(loud.title, 'Ava calls');
  assert.equal(loud.why, 'The build is ready – which PC should sign it?');
  assert.equal(loud.with, 'With: Ben');
  assert.equal(loud.opening, 'Ava will start with: “Hi! Kurze Frage zum Build.”');
  assert.equal(loud.alert, 'sound');
  assert.equal(loud.quietNote, undefined);
  const quiet = incomingView(fakeRing('c1', NOW, 'display'));
  assert.equal(quiet.alert, 'display');
  assert.equal(quiet.quietNote, 'Display only – no sound');
  const plain = incomingView({ callId: 'x', rowId: 'x', conversationId: 'c1', state: 'ringing' });
  assert.equal(plain.title, 'An agent calls');
  assert.equal(plain.alert, 'sound', 'a ring without an alert (an older runtime) rings as before');
});

test('only a sound ring plays the tone', () => {
  assert.equal(ringsAloud({ alert: 'sound' }), true);
  assert.equal(ringsAloud({}), true);
  assert.equal(ringsAloud({ alert: 'display' }), false);
});

test('rings shown: ringing, not over, not where this device already talks', () => {
  const ring = fakeRing('c1', NOW);
  assert.equal(ringingHere([ring], { now: NOW, talking: () => false }).length, 1);
  assert.equal(ringingHere([ring], { now: NOW + 60_000, talking: () => false }).length, 0, 'over');
  assert.equal(ringingHere([ring], { now: NOW, talking: (id) => id === 'c1' }).length, 0, 'answered here');
  assert.equal(ringingHere([{ ...ring, state: 'running' }], { now: NOW, talking: () => false }).length, 0);
});

test('the call bubble\'s summary: who was in and listened, the voice and its cost, the stops, the verdicts', () => {
  assert.deepEqual(summaryLines(undefined), []);
  const lines = summaryLines({ in: ['Ava', 'Ben'], listened: ['Dan', 'Cleo', 'Eva'], engine: 'gpt-live', costUsd: 0.214, stops: [NOW], verdicts: { Ava: 'yes – moves the build to the server' } });
  assert.equal(lines[0], 'In: Ava and Ben · Listened: Cleo, Dan +1');
  assert.equal(lines[1], 'GPT-Live · ≈ $0.21');
  assert.match(lines[2], /^Stopped at \d{1,2}:\d{2}/);
  assert.equal(lines[3], 'Ava: yes – moves the build to the server');
  assert.deepEqual(summaryLines({ in: ['Ava'], listened: [], stops: [] }), ['In: Ava']);
});
