// Calls rebuilt (P3 Android, 07.12.2026): the Android app's Accept opens #/chat/<id>?answer=<callId>&autoAudio=1 – the
// page reads it as an answer request (lib/router.ts answerOfRoute, takeCallRoute) and drops the query; the phone's audio
// routes (src/ui/calls/phone-route.ts) read from the app's message and named in the in-call screen.
// Owns: these assertions. Never: renders (test/ui/calls-window.test.mjs answers in a window).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerOfRoute } from '../../../src/ui/lib/router.ts';
import { audioControlLabel, nextRoute, readRoutes, routeLabel, routeToggleHint, speakerButton } from '../../../src/ui/calls/phone-route.ts';

test('the Accept route: chat, call and autoAudio; anything else is no answer', () => {
  assert.deepEqual(answerOfRoute('#/chat/ch_1?answer=call_9&autoAudio=1'), { conversationId: 'ch_1', callId: 'call_9', autoAudio: true });
  assert.deepEqual(answerOfRoute('#/chat/ch_1?autoAudio=1&answer=call_9'), { conversationId: 'ch_1', callId: 'call_9', autoAudio: true }, 'any order');
  assert.deepEqual(answerOfRoute('#/chat/ch_1?answer=call_9'), { conversationId: 'ch_1', callId: 'call_9', autoAudio: false });
  assert.equal(answerOfRoute('#/chat/ch_1'), null);
  assert.equal(answerOfRoute('#/chat/ch_1?call=1'), null, 'the to-do button\'s call is no answer');
  assert.equal(answerOfRoute('#/chat/ch_1?answer='), null, 'an empty call id');
  assert.equal(answerOfRoute('#/tasks?answer=call_9'), null, 'only a chat answers');
});

test('the phone\'s routes: read from the app\'s message, named for the person', () => {
  assert.deepEqual(readRoutes({ t: 'call.audioRoutes', routes: ['earpiece', 'speaker', 'bluetooth'], current: 'speaker' }), { routes: ['earpiece', 'speaker', 'bluetooth'], current: 'speaker' });
  assert.deepEqual(readRoutes({ routes: ['earpiece', 7, ''], error: 'no bluetooth' }), { routes: ['earpiece'], error: 'no bluetooth' });
  assert.equal(readRoutes({ current: 'speaker' }), null, 'no list, no routes');
  assert.equal(routeLabel('earpiece'), 'Phone');
  assert.equal(routeLabel('bluetooth'), 'Bluetooth');
  assert.equal(routeLabel('wired'), 'Wired');
  assert.equal(audioControlLabel(null), 'Audio');
  assert.equal(audioControlLabel({ routes: ['earpiece', 'speaker'], current: 'speaker' }), 'Speaker');
});

test('the Speaker button: on or off, and where one tap goes', () => {
  assert.deepEqual(speakerButton({ routes: ['earpiece', 'speaker'], current: 'speaker' }), { on: true, to: 'earpiece' });
  assert.deepEqual(speakerButton({ routes: ['earpiece', 'speaker'], current: 'earpiece' }), { on: false, to: 'speaker' });
  assert.deepEqual(speakerButton({ routes: ['earpiece', 'speaker', 'bluetooth'], current: 'speaker' }), { on: true, to: 'bluetooth' }, 'off goes to the headset that is there');
  assert.deepEqual(speakerButton({ routes: ['earpiece', 'speaker', 'bluetooth'], current: 'bluetooth' }), { on: false, to: 'speaker' });
  assert.deepEqual(speakerButton({ routes: ['earpiece', 'speaker'] }), { on: false, to: 'speaker' }, 'current unknown');
  assert.equal(speakerButton({ routes: ['speaker'], current: 'speaker' }), null, 'a tablet without an earpiece');
  assert.equal(speakerButton(null), null, 'a PC or an older app');
  assert.equal(audioControlLabel({ routes: ['earpiece', 'speaker'], current: 'speaker' }, true), 'Audio', 'the button beside it says Speaker');
  assert.equal(audioControlLabel({ routes: ['earpiece', 'speaker', 'bluetooth'], current: 'bluetooth' }, true), 'Bluetooth');
});

test('one tap on the sound button: the next route in the app\'s order, round again; nothing with fewer than two', () => {
  assert.equal(nextRoute({ routes: ['earpiece', 'speaker'], current: 'earpiece' }), 'speaker');
  assert.equal(nextRoute({ routes: ['earpiece', 'speaker'], current: 'speaker' }), 'earpiece');
  assert.equal(nextRoute({ routes: ['earpiece', 'speaker', 'bluetooth'], current: 'bluetooth' }), 'earpiece');
  assert.equal(nextRoute({ routes: ['earpiece', 'speaker'] }), 'earpiece', 'current unknown: the first');
  assert.equal(nextRoute({ routes: ['speaker'], current: 'speaker' }), null);
  assert.equal(nextRoute(null), null);
  assert.equal(routeToggleHint({ routes: ['earpiece', 'speaker'], current: 'earpiece' }), 'Sound: Phone – tap for Speaker');
  assert.equal(routeToggleHint(null), 'Sound');
});