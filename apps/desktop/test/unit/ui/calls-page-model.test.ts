// Calls rebuilt (DESIGN 07.12.2026 §2.2, §2.5, §2.7): the Calls page's and the incoming screen's rules
// (src/ui/calls/calls-page-model.ts) and the call bubble's summary (src/ui/chat/call/call-card-model.ts summaryLines):
// recent calls newest first with "Missed" marked, the incoming screen's words with sound or display only, which rings
// show, and the after-call lines.
// Owns: these assertions. Never: renders (test/ui/calls-page-window.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { incomingView, recentRows, ringingNow } from '../../../src/ui/calls/calls-page-model.ts';
import { fakeRecent, fakeRing } from '../../../src/ui/calls/fake-live.ts';
import { summaryLines } from '../../../src/ui/chat/call/call-card-model.ts';
import { ringsAloud } from '../../../src/ui/chat/call/call-notices.ts';

const NOW = Date.UTC(2026, 11, 7, 14, 0, 0);

test('recent calls: newest first; a missed call says Missed and is marked; an ended one its length and outcome', () => {
  const rows = recentRows([...fakeRecent('c1', NOW)].reverse(), NOW);
  assert.deepEqual(rows.map((row) => row.callId), ['r1', 'r2', 'r3']);
  assert.equal(rows[0].missed, true);
  assert.equal(rows[0].length, 'Missed');
  assert.equal(rows[1].missed, false);
  assert.equal(rows[1].length, '4:22');
  assert.equal(rows[1].who, 'Ava, Ben');
  assert.equal(rows[1].outcome, 'Ava: moves the build to the server');
  assert.equal(rows[2].outcome, undefined);
});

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
  assert.equal(ringingNow([ring], NOW, () => false).length, 1);
  assert.equal(ringingNow([ring], NOW + 60_000, () => false).length, 0, 'over');
  assert.equal(ringingNow([ring], NOW, (id) => id === 'c1').length, 0, 'answered here');
  assert.equal(ringingNow([{ ...ring, state: 'running' }], NOW, () => false).length, 0);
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
