// The spoken Stop of a live call (runtime/calls/live/stop-detector.ts, DESIGN calls §5.5): the table of hits and no-hits,
// the 250 ms pause after a lone first stop word, the twice rule, only the person's own voice, resume words.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STOP_PAUSE_MS, StopDetector, defaultWords, readUtterance, tokens } from '../../../src/runtime/calls/live/stop-detector.ts';
import type { AudioSource } from '../../../src/shared/model/call-live.ts';
import { ManualClock } from '../fakes.ts';
import { ClockTimers } from './live-fixture.ts';

const WORDS = defaultWords('de');

function detector() {
  const clock = new ManualClock();
  const timers = new ClockTimers(clock);
  const hits: Array<{ verdict: string; at: number }> = [];
  const d = new StopDetector({ words: () => WORDS, now: () => clock.now(), timers, onHit: (verdict, at) => hits.push({ verdict, at }) });
  return { d, clock, timers, hits };
}

/** One utterance: its growing partials word by word (100 ms apart), then its final. */
function say(t: ReturnType<typeof detector>, text: string, source: AudioSource = 'person-mic') {
  const words = text.split(' ');
  for (let i = 1; i <= words.length; i++) { t.d.partial(words.slice(0, i).join(' '), source); t.timers.advance(100); }
  t.d.final(text, source);
}

test('the DESIGN table: hits', () => {
  for (const text of ['Stop.', 'Stopp!', 'Stop. Nein, stop.', 'Halt, warte', 'hör auf damit', 'mach das nicht', 'Stop', 'stop', 'Warte!', 'Kannst du bitte aufhören, hör auf', 'Wait, use the server', "Don't do that"]) {
    const t = detector();
    say(t, text);
    assert.equal(t.hits.filter((hit) => hit.verdict === 'stop').length, 1, `"${text}" stops once`);
  }
});

test('the DESIGN table: no hits – inside a word, not the first word, a sentence that only starts like one', () => {
  for (const text of ['Stoppuhr', 'Der Stopp-Button ist kaputt', 'warte mal kurz ich überleg', 'Can you stop the build?', 'Stoppt der Build gleich?', 'Ich habe gestoppt', 'Bus-Haltestelle', 'the stopwatch is fine', 'Halte das fest']) {
    const t = detector();
    say(t, text);
    assert.deepEqual(t.hits, [], `"${text}" is no stop`);
  }
});

test('app and caller audio never stops anything', () => {
  for (const source of ['app:radio', 'caller:+49'] as AudioSource[]) {
    const t = detector();
    say(t, 'Stop.', source);
    t.d.partial('Stop', source);
    t.timers.advance(1_000);
    assert.deepEqual(t.hits, []);
  }
});

test('a lone first stop word on a partial stops after a 250 ms pause; a word that follows in time does not', () => {
  const t = detector();
  const end = t.clock.now();
  t.d.partial('Stop', 'person-mic'); // the word ended now
  t.timers.advance(STOP_PAUSE_MS - 1);
  assert.deepEqual(t.hits, []);
  t.timers.advance(1);
  assert.deepEqual(t.hits, [{ verdict: 'stop', at: end + STOP_PAUSE_MS }], 'the stop 250 ms after the end of the word');
  t.d.final('Stop.', 'person-mic');
  assert.equal(t.hits.length, 1, 'its final adds nothing');

  const u = detector();
  u.d.partial('Warte', 'person-mic');
  u.timers.advance(150);
  u.d.partial('Warte mal', 'person-mic');
  u.timers.advance(1_000);
  u.d.final('Warte mal, ich überleg', 'person-mic');
  assert.deepEqual(u.hits, [], 'the next word came within the pause');
});

test('twice within 3 s counts only stop words that stand on their own', () => {
  const t = detector();
  say(t, 'Can you stop the build?');
  t.timers.advance(1_000);
  say(t, 'and then stop the tests');
  assert.deepEqual(t.hits, [], 'two stops inside sentences are no stop');

  const u = detector();
  u.d.partial('stop stop', 'person-mic');
  assert.equal(u.hits.length, 1, '"stop stop" without marks');

  const v = detector();
  say(v, 'Wait, I mean');
  assert.equal(v.hits.length, 1);
  v.timers.advance(1_000);
  say(v, 'wait');
  assert.equal(v.hits.length, 2, 'a new utterance that is only a stop word stops again (the voice was told before)');
});

test('resume words count only as the whole utterance', () => {
  const t = detector();
  say(t, 'weiter');
  say(t, 'mach weiter');
  say(t, 'Go on.');
  say(t, 'weiter mit dem Server bitte');
  assert.deepEqual(t.hits.map((hit) => hit.verdict), ['resume', 'resume', 'resume']);
});

test('words: hyphens and apostrophes keep one word; marks are seen', () => {
  assert.deepEqual(tokens("Stopp-Button, don't!").map((token) => [token.word, token.mark]), [['stopp-button', true], ["don't", true]]);
  assert.equal(readUtterance('Halt, warte', WORDS, true), 'stop');
  assert.equal(readUtterance('Halt', WORDS, false), 'first');
  assert.deepEqual(defaultWords('en').stop.includes('stopp'), false, 'English alone has no German words');
  assert.ok(defaultWords('de-AT').stop.includes('stop') && defaultWords('de-AT').stop.includes('hör auf'));
});
