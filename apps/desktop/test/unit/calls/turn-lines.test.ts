// 2.1.114: GPT-Live's one growing text laid over the microphone's own turns (shared/voice/turn-lines.ts) – which words are
// whose line, what stays without a voice, which lines are over while the turn still runs, and a text written anew.
// Owns: these assertions only. Never: a model, a microphone or a stored line.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HeardTape, linesOf, readyLines, sameWord, spansOf, speakerOf, voiceAt, type MicTurn } from '../../../src/shared/voice/turn-lines.ts';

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

test('each line says when its voice spoke: from its first turn\'s beginning to its last one\'s end', () => {
  const tape = talk();
  const turns = [turn(1, 0, 3_200, 'Wir fangen mit dem Angebot an', 'Speaker 1'), turn(2, 4_000, 7_200, 'Die Zahlen sind schon geprüft', 'Speaker 1'), turn(3, 8_000, 11_200, 'Gut dann fehlt nur die Bank', 'Speaker 2')];
  assert.deepEqual(linesOf(spansOf(tape, turns)).map((cut) => cut.said), [{ from: 0, to: 7_200 }, { from: 8_000, to: 11_200 }]);
  assert.deepEqual(readyLines(spansOf(tape, turns)).map((cut) => cut.said), [{ from: 0, to: 7_200 }]);
});

test('a recording\'s turn finds its line by its words near its time; without words by time alone; else nobody\'s', () => {
  const said = [
    { from: 1_400, to: 11_400, speaker: 'Anna', text: 'Wir fangen mit dem Angebot an, und die Bank fehlt noch.' },
    { from: 11_600, to: 14_000, speaker: 'Katja', text: 'Die Zahlen sind schon alle geprüft.' },
  ];
  assert.equal(voiceAt(said, 1_000, 'wir fangen mit dem Angebot an'), 'Anna');
  assert.equal(voiceAt(said, 10_700, 'Die Zahlen sind schon alle geprüft'), 'Katja', 'Anna\'s line reaches over its beginning, but holds other words');
  assert.equal(voiceAt(said, 10_700, 'Etwas ganz anderes war das hier'), undefined);
  assert.equal(voiceAt(said, 60_000, 'Die Zahlen sind schon alle geprüft'), undefined, 'the same words at another time');
  assert.deepEqual([voiceAt(said, 12_000, ''), voiceAt(said, 20_000, '')], ['Katja', undefined]);
});

test('a word or two that stand in many a line are somebody\'s only in that line\'s time, or when the line is hardly more', () => {
  const anna = { from: 1_000, to: 9_000, speaker: 'Anna', text: 'Wir fangen mit dem Angebot an, ja, und die Bank fehlt noch, oder?' };
  const klaus = { from: 9_400, to: 10_000, speaker: 'Klaus', text: 'Ja.' };
  assert.equal(voiceAt([anna], 9_500, 'Ja'), undefined, 'after Anna\'s line: somebody whose turn has no name');
  assert.equal(voiceAt([anna], 4_000, 'Ja'), 'Anna');
  assert.deepEqual([voiceAt([anna, klaus], 9_400, 'Ja'), voiceAt([anna, klaus], 10_400, 'Ja')], ['Klaus', 'Klaus'], 'the two clocks may be a second apart');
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
  assert.equal(tape.text(0, 2), 'Einverstanden. Gut');
  assert.equal(tape.word(0)!.key, 'einverstanden');
});

test('a mark ends the word before it, however the live voice spaced it: no line begins with a full stop', () => {
  // As GPT-Live sent it on 23.12.2026: "geprüft .Gut", "Verstehe .Dann".
  const chunks = [' schon', ' geprüft', ' .Gut', ', dann', ' ,wir', ' .', 'Den', '.Termin'];
  const whole = 'schon geprüft. Gut, dann, wir. Den. Termin';
  const tape = new HeardTape();
  let text = '';
  for (const [i, chunk] of chunks.entries()) { text += chunk; tape.grow(text, i * 100); }
  assert.equal(tape.text(0, tape.length), whole);
  assert.equal(tape.text(2, 4), 'Gut, dann,');
  const anew = new HeardTape();
  anew.grow('schon geprüfte', 0);
  anew.grow(text, 100, 1);
  assert.equal(anew.text(0, anew.length), whole, 'the same when the text is written anew after a line was cut');
  const after = new HeardTape();
  after.grow('Alte Zeile', 0);
  after.end();
  after.grow('. Gut', 100);
  assert.equal(after.text(2, after.length), 'Gut', 'the mark of the turn before begins no line');
  const kept = new HeardTape();
  kept.grow('Um 9:30 kostet es z.B. 3.5 oder 1,5 in den U.S. bei www.example.com', 0);
  assert.equal(kept.text(0, kept.length), 'Um 9:30 kostet es z.B. 3.5 oder 1,5 in den U.S. bei www.example.com');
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

test('written anew after lines were cut: a word more or less before the cut doubles none, and what follows it has the new wording', () => {
  const more = new HeardTape();
  say(more, '', 'Wir fangen beim Angebot an', 1_000);
  more.grow('Also wir fangen mit dem Angebot an', 5_000, 2);
  assert.equal(more.text(0, more.length), 'Wir fangen mit dem Angebot an');
  assert.equal(more.word(2)!.at, 1_400, 'a word in an old one\'s place keeps its time');
  const less = new HeardTape();
  say(less, '', 'Wir wir fangen beim Angebot an', 1_000);
  less.grow('Wir fangen mit dem Angebot an .', 5_000, 3);
  assert.equal(less.text(0, less.length), 'Wir wir fangen mit dem Angebot an.');
  less.grow('Wir fangen mit dem Angebot an . Gut', 6_000, 3);
  assert.equal(less.text(0, less.length), 'Wir wir fangen mit dem Angebot an. Gut', 'and it goes on from there');
});

test('written anew after lines were cut: wherever words came, went or changed, the rest begins where the lines end', () => {
  const rest = (old: string, written: number, final: string): string => {
    const tape = new HeardTape();
    say(tape, '', old, 1_000);
    tape.grow(final, 60_000, written);
    assert.equal(tape.text(0, written), old.split(' ').slice(0, written).join(' '), 'what stands in the chat stays');
    return tape.text(written, tape.length);
  };
  const said = 'Dann fehlt nur noch die Bank. Was ist denn mit der Heizung?';
  const next = 'Was ist denn mit der Heizung?';
  for (const [final, why] of [
    ['Dann fehlt nur noch die große Bank. ' + next, 'a word more between the last two written'],
    ['Dann fehlt nur noch Bank. ' + next, 'one of the last two left out'],
    ['Ja gut also dann, dann fehlt nur noch die Bank. ' + next, 'four words more'],
    ['Die Bank. ' + next, 'four words fewer'],
    ['Dann fehlt nur noch die Sparkasse. ' + next, 'the last written word is another'],
    ['Dann fehlt nur noch das neue Institut. ' + next, 'the last two are three others'],
  ] as const) assert.equal(rest(said, 6, final), next, why);
  assert.equal(rest('a b c d', 2, 'a x b c d'), 'c d');
  assert.equal(rest(said, 6, 'Dann fehlt nur noch die Bank. Und was ist jetzt mit der Heizung?'), 'Und was ist jetzt mit der Heizung?', 'new words at the cut stand in no line yet');
  assert.equal(rest('ja ja ja ja genau', 2, 'ja ja ja genau'), 'ja genau');
  assert.equal(rest(said, 6, 'Morgen kommt der Maler um neun und streicht alle Zimmer oben'), next, 'another text: what was heard stays');
});

test('the same word from two ears', () => {
  assert.ok(sameWord('protokoll', 'protokol') && sameWord('ja', 'ja'));
  assert.ok(!sameWord('ja', 'je') && !sameWord('heizung', 'zahlen') && !sameWord('', ''));
});
