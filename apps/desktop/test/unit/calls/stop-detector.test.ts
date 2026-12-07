// The spoken Stop of a live call (runtime/calls/live/stop-detector.ts, DESIGN calls §5.5): the table of hits and no-hits,
// a stop phrase as its own clause, the 250 ms pause after a lone first "stop", waiting words only as the whole utterance,
// the twice rule, only the person's own voice, resume words, every language's words whatever the app's language.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STOP_PAUSE_MS, StopDetector, defaultWords, readUtterance, tokens } from '../../../src/runtime/calls/live/stop-detector.ts';
import type { AudioSource } from '../../../src/shared/model/call-live.ts';
import { ManualClock } from '../fakes.ts';
import { ClockTimers } from './live-fixture.ts';

const WORDS = defaultWords();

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
  for (const text of ['Stop.', 'Stopp!', 'Stopp', 'Stop. Nein, stop.', 'Stopp. Nein, hör auf', 'Nein, hör auf', 'stop it', 'Stop it.', 'Stop it, use the server', 'Stop, nimm den Server', 'Halt, warte', 'hör auf damit', 'mach das nicht', 'Stop', 'stop', 'Warte!', 'Halt', 'Wait.', 'cancel', 'Abbrechen!', 'Hold on.', 'Warte, warte', "Don't do that", 'Nein, stopp', 'hör auf', 'Hör auf!', 'Nein, nein, hör auf', 'Bitte hör auf', 'Hör auf, hör auf', 'nicht machen', 'Nein, nicht machen!', 'stop that', 'Nein, warte', 'No, stop it']) {
    const t = detector();
    say(t, text);
    assert.equal(t.hits.filter((hit) => hit.verdict === 'stop').length, 1, `"${text}" stops once`);
  }
});

test('"stop" or a stop phrase that is a clause of its own stops: at an end of the utterance or set off by a mark, a dash or a no', () => {
  for (const text of ['Kannst du bitte aufhören, hör auf', 'Stopp. Nein, hör auf', 'Nein, stopp', 'Okay, stopp', 'stop it', 'Warte, warte, hör auf', 'Hör auf damit',
    'Okay stopp', 'Jetzt hör auf!', 'Hör auf, was machst du da?', 'Das reicht - hör auf', 'Das reicht – stopp', 'Lass das nein hör auf', 'Mach ruhig. Hör auf.', 'I told you, stop it', "No, don't do that",
    'Hör auf, bevor was passiert', 'Wenn ich das sehe, nein, hör auf', 'Wenn du fertig bist. Hör auf.',
    'Hör bitte auf', 'Nein, hör jetzt endlich auf', 'Mach das bitte nicht']) {
    const t = detector();
    say(t, text);
    assert.equal(t.hits.filter((hit) => hit.verdict === 'stop').length, 1, `"${text}" stops once`);
  }
});

test('a stop phrase that is only a part of a question or of a longer clause, or waits on a condition, stops nothing', () => {
  for (const text of ['Kannst du das nicht machen?', 'Can you stop that server?', 'Warte, wie heißt die Datei?', 'Ich hör auf zu tippen, wenn du fertig bist', 'Der Bus hält an der Haltestelle',
    'Wenn der Test fertig ist, hör auf', 'Aber wenn er rot ist, stopp', 'Hör auf, wenn der Test fertig ist', 'There is no stop', 'Hör auf deine Mutter, okay?', 'Er sagt, hold on', 'Hör bitte zu', 'Hör mal, wie das klingt']) {
    const t = detector();
    say(t, text);
    t.timers.advance(1_000);
    assert.deepEqual(t.hits, [], `"${text}" is no stop`);
  }
});

test('a stop after another clause is decided at the end of the sentence, not on a partial', () => {
  for (const text of ['Okay, stopp', 'Kannst du bitte aufhören, hör auf']) {
    const t = detector();
    t.d.partial(text, 'person-mic');
    t.timers.advance(1_000);
    assert.deepEqual(t.hits, [], `"${text}" waits for its end`);
    t.d.final(text, 'person-mic');
    assert.equal(t.hits.length, 1, `"${text}"`);
  }
});

test('the DESIGN table: no hits – inside a word, not the first word, a sentence that only starts like one', () => {
  for (const text of ['Stoppuhr', 'Der Stopp-Button ist kaputt', 'warte mal kurz ich überleg', 'Can you stop the build?', 'Stoppt der Build gleich?', 'Ich habe gestoppt', 'Bus-Haltestelle', 'the stopwatch is fine', 'Halte das fest',
    'Warte, wie heißt die Datei?', 'Wait, what did he say?', 'Halt, wo liegt das?', 'Cancel, is that the button?', 'Abbrechen, steht da', 'Hold on, what is the file called?', 'Wait, use the server', 'How do I stop it from crashing?',
    'Kannst du das nicht machen?', 'Das sollten wir nicht machen, oder?', 'Hör auf deine Mutter', 'Wenn der Test fertig ist, hör auf', 'Mach das nicht kaputt', 'Can you stop that server?', "Why don't you do that tomorrow?", 'No, wait, what did he say?']) {
    const t = detector();
    say(t, text);
    t.timers.advance(1_000);
    assert.deepEqual(t.hits, [], `"${text}" is no stop`);
  }
});

test('a weak word with a long pause after it is no stop while the utterance still runs', () => {
  for (const [first, rest] of [['Warte', 'Warte, wie heißt die Datei?'], ['Wait,', 'Wait, what did he say?'], ['Hold on', 'Hold on, which one?']]) {
    const t = detector();
    t.d.partial(first, 'person-mic');
    t.timers.advance(1_000);
    t.d.final(rest, 'person-mic');
    assert.deepEqual(t.hits, [], `"${rest}"`);
  }
});

test('a plain stop is decided on its partial: at once for a mark, 250 ms after a lone "stop"', () => {
  for (const [text, wait] of [['Stopp', STOP_PAUSE_MS], ['Stop', STOP_PAUSE_MS], ['stop it', STOP_PAUSE_MS], ['Nein, stopp', STOP_PAUSE_MS], ['Stopp. Nein, hör auf', 0], ['Stop, nein', 0]] as const) {
    const t = detector();
    const start = t.clock.now();
    t.d.partial(text, 'person-mic');
    t.timers.advance(wait);
    assert.deepEqual(t.hits, [{ verdict: 'stop', at: start + wait }], `"${text}"`);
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
  u.d.partial('Stopp', 'person-mic');
  u.timers.advance(150);
  u.d.partial('Stopp mal', 'person-mic');
  u.timers.advance(1_000);
  u.d.final('Stopp mal kurz die Uhr', 'person-mic');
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
  assert.equal(v.hits.length, 0, 'one weak word before a sentence is no stop');
  v.timers.advance(1_000);
  say(v, 'wait');
  assert.equal(v.hits.length, 1, 'said twice within 3 s, each on its own');
  v.timers.advance(1_000);
  say(v, 'stop');
  assert.equal(v.hits.length, 2, 'a new utterance that is only a stop word stops again (the voice was told before)');
});

test('a waiting word heard twice – once in a piece, once in the whole question – is no stop (hand check 07.12.2026)', () => {
  const t = detector();
  t.d.final('Warte, wie', 'person-mic');
  t.timers.advance(200);
  t.d.final('heißt die', 'person-mic');
  t.timers.advance(800);
  t.d.final('Warte, wie heißt die Datei', 'person-mic');
  assert.deepEqual(t.hits, [], 'a question that starts with "warte" goes on');
  const u = detector();
  say(u, 'Wait, which one?');
  u.timers.advance(1_000);
  say(u, 'Wait, the file?');
  assert.deepEqual(u.hits, [], 'two questions that open with "wait"');
  const v = detector();
  say(v, 'Stop, the build');
  assert.equal(v.hits.length, 1, '"stop" with a pause after it still stops');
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
  assert.equal(readUtterance('Halt', WORDS, false), undefined);
  assert.equal(readUtterance('Halt', WORDS, true), 'stop');
  assert.equal(readUtterance('Stopp', WORDS, false), 'first');
  assert.ok(WORDS.stop.includes('stop') && WORDS.stop.includes('hör auf') && WORDS.resume.includes('weiter') && WORDS.resume.includes('go on'));
});

test('a stop phrase waits for the end of the utterance: its partial alone stops nothing', () => {
  const t = detector();
  t.d.partial('Nein, hör auf', 'person-mic');
  t.timers.advance(1_000);
  assert.deepEqual(t.hits, []);
  t.d.final('Nein, hör auf', 'person-mic');
  assert.equal(t.hits.length, 1);
});
