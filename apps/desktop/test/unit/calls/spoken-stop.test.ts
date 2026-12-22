// The word that is the voice's stop (runtime/calls/live/spoken-stop.ts): as it streams in only a finished "Stopped."/"Gestoppt."
// counts, a sentence that merely begins with it never, and it can only answer the person themself.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LiveEntry } from '../../../src/runtime/calls/live/hub.ts';
import { saysStopped, stopMeant } from '../../../src/runtime/calls/live/spoken-stop.ts';

test('while the answer arrives, only the finished word is the stop', () => {
  for (const text of ['Stopped.', 'Gestoppt.', 'gestoppt!', ' "Stopped." ', 'Stopped, tell me what to change.', 'Gestoppt – was soll anders sein?']) assert.equal(saysStopped(text), true, text);
  for (const text of ['Stopped', 'Gestoppt', 'Stopped the server at noon.', 'Gestoppt habe ich nichts.', 'I stopped it.', 'Stop.', 'Okay, stopped.', '']) assert.equal(saysStopped(text), false, text);
});

test('the whole answer may be the bare word', () => {
  for (const text of ['Stopped', 'Gestoppt ', 'Stopped.']) assert.equal(saysStopped(text, true), true, text);
  for (const text of ['Stopped the server at noon.', 'Gestoppt habe ich nichts.', 'Stoppen wir das?']) assert.equal(saysStopped(text, true), false, text);
});

test('it answers the person, not a post it reads out, a caller or an app', () => {
  const meant = (...lines: Array<Partial<LiveEntry['lines'][number]>>) => stopMeant({ lines } as unknown as LiveEntry);
  const person = { who: 'person', source: 'person-mic', text: 'Stopp' } as const;
  assert.equal(meant(), true, 'some engines answer before the transcript arrives');
  assert.equal(meant(person), true);
  assert.equal(meant(person, { who: 'system', text: 'Clara joined' }, { who: 'voice', text: 'Okay' }), true);
  assert.equal(meant(person, { who: 'agent', text: 'The build is through' }), true);
  assert.equal(meant(person, { who: 'agent', text: 'Gestoppt. Der Server ist aus' }), false);
  assert.equal(meant({ who: 'person', text: 'Stop' }), false, 'another person of a Team-Call');
  assert.equal(meant(person, { who: 'caller', source: 'caller:Unknown', text: 'Stop' }), false);
  assert.equal(meant(person, { who: 'app', source: 'app:Player', text: 'Stop' }), false);
});
