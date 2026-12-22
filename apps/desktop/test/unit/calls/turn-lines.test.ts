// 2.1.114: GPT-Live's one growing text laid over the microphone's own turns (shared/voice/turn-lines.ts) – which words are
// whose line, what stays without a voice, which lines are over while the turn still runs, and a text written anew.
// Owns: these assertions only. Never: a model, a microphone or a stored line.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HeardTape, linesOf, readyLines, sameWord, spansOf, speakerOf, type MicTurn } from '../../../src/shared/voice/turn-lines.ts';

/** Says `text` word by word into the tape: the first word at `at`, then one every 200 ms. */
function say(tape: HeardTape, before: string, text: string, at: number): string {
  let all = before;
  text.split(' ').forEach((word, i) => { all = all ? `${all} ${word}` : word; tape.grow(all, at + i * 200); });
  return all;
}
const turn = (n: number, at: number, end: number, words?: string, speaker?: string): MicTurn =>
  ({ turn: n, at, end, whole: true, ...(words ? { words, settled: true } : {}), ...(speaker ? { speaker } : {}) });

function talk() {
  const tape = new HeardTape();
  let text = say(tape, '', 'Wir fangen mit dem Angebot an.', 1_200);
  text = say(tape, text, 'Die Zahlen sind schon geprüft.', 5_200);
  say(tape, text, 'Gut, dann fehlt nur die Bank.', 9_200);
  return tape;
}
const lines = (tape: HeardTape, cuts: ReturnType<typeof linesOf>) => cuts.map((cut) => [cut.speaker, tape.text(cut.from, cut.to)]);

test('one text of two voices becomes one line per change of voice, no word lost', () => {
  const tape = talk();
  const turns = [turn(1, 0, 3_200, 'Wir fangen mit dem Angebot an', 'Speaker 1'), turn(2, 4_000, 7_200, 'Die Zahlen sind schon geprüft', 'Speaker 2'), turn(3, 8_000, 11_200, 'Gut dann fehlt nur die Bank', 'Speaker 1')];
  assert.deepEqual(lines(tape, linesOf(spansOf(tape, turns))), [
    ['Speaker 1', 'Wir fangen mit dem Angebot an.'], ['Speaker 2', 'Die Zahlen sind schon geprüft.'], ['Speaker 1', 'Gut, dann fehlt nur die Bank.'],
  ]);
});

test('a running turn gives only the lines before the last known voice, and none past a turn still asked about', () => {
  const tape = talk();
  const first = turn(1, 0, 3_200, 'Wir fangen mit dem Angebot an', 'Speaker 1');
  const third = turn(3, 8_000, 11_200, 'Gut dann fehlt nur die Bank', 'Speaker 1');
  assert.deepEqual(readyLines(spansOf(tape, [first])), []);
  const waiting = spansOf(tape, [first, turn(2, 4_000, 7_200), third]);
  assert.deepEqual(lines(tape, readyLines(waiting)), [['Speaker 1', 'Wir fangen mit dem Angebot an.']]);
  const known = spansOf(tape, [first, turn(2, 4_000, 7_200, 'Die Zahlen sind schon geprüft', 'Speaker 2'), third]);
  assert.deepEqual(lines(tape, readyLines(known)), [['Speaker 1', 'Wir fangen mit dem Angebot an.'], ['Speaker 2', 'Die Zahlen sind schon geprüft.']]);
});

test('words nobody\'s turn holds do not hold back the lines once a later voice is known', () => {
  const tape = new HeardTape();
  let text = say(tape, '', 'Wir fangen mit dem Angebot an.', 1_200);
  text = say(tape, text, 'Hm genau.', 6_000); // after the first turn, before the second: no turn was cut there
  say(tape, text, 'Die Zahlen sind schon geprüft.', 9_200);
  const spans = spansOf(tape, [turn(1, 0, 3_200, 'Wir fangen mit dem Angebot an', 'Speaker 1'), turn(2, 8_000, 11_200, 'Die Zahlen sind schon geprüft', 'Speaker 2')]);
  assert.deepEqual(lines(tape, readyLines(spans)), [['Speaker 1', 'Wir fangen mit dem Angebot an.'], [undefined, 'Hm genau.']]);
});

test('a turn whose words do not stand in the text gives no voice: a wrong name is worse than none', () => {
  const tape = talk();
  const spans = spansOf(tape, [turn(1, 0, 3_200, 'Wir fangen mit dem Angebot an', 'Speaker 1'), turn(2, 4_000, 7_200, 'Etwas ganz anderes war hier', 'Speaker 2')]);
  const second = spans.find((span) => span.turn?.turn === 2)!;
  assert.equal(second.speaker, undefined);
  assert.equal(speakerOf(spans, 0, 6), 'Speaker 1');
  assert.equal(speakerOf(spans, 0, 9), undefined, 'a line over two voices has none');
});

test('more words than the hearing model heard: somebody else speaks in there too', () => {
  const tape = new HeardTape();
  say(tape, '', 'Ja genau so machen wir das morgen und ich rufe dann an', 1_200);
  const [span] = spansOf(tape, [turn(1, 0, 6_000, 'Ja genau', 'Speaker 1')]);
  assert.equal(span!.speaker, undefined);
});

test('the text grows inside a word, and marks go onto the word before', () => {
  const tape = new HeardTape();
  for (const [i, text] of ['Ein', 'Einverstanden', 'Einverstanden .', 'Einverstanden . Gut'].entries()) tape.grow(text, i * 100);
  assert.equal(tape.length, 2);
  assert.equal(tape.text(0, 2), 'Einverstanden . Gut');
  assert.equal(tape.word(0)!.key, 'einverstanden');
});

test('a text written anew takes the open turn\'s place with its times; once lines were cut it only adds what it has more', () => {
  const tape = new HeardTape();
  tape.grow('Alte Zeile', 0);
  tape.end();
  say(tape, '', 'Wir fangen beim Angebot an', 1_000);
  tape.grow('Wir fangen mit dem Angebot an', 5_000);
  assert.equal(tape.text(0, tape.length), 'Alte Zeile Wir fangen mit dem Angebot an');
  assert.equal(tape.word(4)!.at, 1_400);
  tape.grow('Wir fingen mit dem Angebot an heute', 6_000, 4);
  assert.equal(tape.text(0, tape.length), 'Alte Zeile Wir fangen mit dem Angebot an heute');
});

test('the same word from two ears', () => {
  assert.ok(sameWord('protokoll', 'protokol') && sameWord('ja', 'ja'));
  assert.ok(!sameWord('ja', 'je') && !sameWord('heizung', 'zahlen') && !sameWord('', ''));
});
