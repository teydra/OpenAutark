// 2.1.211: the live voice hangs up by itself (runtime/calls/voice/hang-up.ts): the sentence it does it with, and the moment.
// Lines marked "real" were said by the real voice in test calls.
// Owns: these checks. Never: a real socket, a real call.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANSWER_MS, HangUps, PLAYED_MS, TALK_MS, hangsUp, onlyGoodbye } from '../../../src/runtime/calls/voice/hang-up.ts';
import { FRESH, type Held } from '../../../src/runtime/calls/voice/voice-held.ts';
import { ManualClock } from '../fakes.ts';
import { ClockTimers } from './live-fixture.ts';

test('the sentence it hangs up with', () => {
  for (const line of [
    'Tschüss, bis später! Ich lege jetzt auf.', // real
    "I'm hanging up now.", // real
    'Goodbye! I’m hanging up now.', // real
    'Ich lege jetzt auf',
    'Alles klar, ich lege jetzt auf. Tschüss!',
    'Dann lege ich jetzt auf – bis morgen!',
    'Not a problem. Bye! I am hanging up now. Take care!',
    'Ich lege jetzt auf und wünsche dir einen schönen Tag!',
    'Ich lege jetzt auf bis morgen',
    'Ich lege jetzt auf...',
    'Ich lege jetzt auf, Mia.',
    'Ich lege jetzt auf, Mia. Tschüss!',
    'Ich lege jetzt auf. Danke!',
    'Ich lege jetzt auf. Vielen Dank für das Gespräch und noch einen schönen Abend!',
    'Ich lege jetzt auf. Bis Montag!',
    'Ich lege jetzt auf. Bis nächste Woche, Mia!',
    'Ich lege jetzt auf. Schönen Feierabend!',
    'Ich lege jetzt auf. Schönes Wochenende euch!',
    'Ich lege jetzt auf. Mach es gut!',
    'Ich lege jetzt auf. Frohe Weihnachten!',
    "I'm hanging up now. Merry Christmas!",
    "I'm hanging up now. Thanks for the call, and until next week!",
    'Ich lege jetzt auf. Bis Montag um neun!',
    'Ich lege jetzt auf. Bis dahin!',
    'Ich lege jetzt auf. Viel Erfolg!',
    'Ich lege jetzt auf. Schönen Heiligabend!',
    "I'm hanging up now. Have a great rest of the day!",
    'Danke, dass du angerufen hast, ich lege jetzt auf.',
  ]) assert.equal(hangsUp(line), true, line);
});

test('talk about hanging up is not hanging up', () => {
  for (const line of [
    'Ja, ich kann den Anruf selbst beenden.', // real
    'Yes, I can end the call when you ask or when you clearly say goodbye.', // real
    'Verstanden, das war gestern mit Huber.', // real
    'Klar, ich bin da.', // real
    'Soll ich jetzt auflegen?',
    'Ich lege jetzt auf?',
    'Ich lege jetzt nicht auf.',
    'Wenn du tschüss sagst, lege ich jetzt auf.',
    'Dann sage ich: „Ich lege jetzt auf.“',
    'I say "I\'m hanging up now." and the call ends.',
    "Once you say goodbye, I'm hanging up now.",
    "I'm not hanging up now.",
    'Ich lege jetzt auf. Oder brauchst du noch etwas?',
    'Ich lege jetzt auf. Warte, Ben hat dir gerade die Datei geschickt.',
    'Ich lege jetzt auf den Tisch, was du brauchst.',
    'Ich lege jetzt auf deinen Schreibtisch die Notiz, bis morgen.',
    'Ich lege jetzt auf, Moment.',
    'Ich lege jetzt auf. Danke, aber du hast noch nicht gesagt, wann.',
    'Ich lege jetzt auf. Danke, eine Sache noch: Ben sucht dich.',
    "I'm hanging up now. Thanks – wait, Ben just wrote.",
    'Ich lege jetzt auf keinen Fall auf.',
    'Ich lege jetzt auf Wiedervorlage.',
    'Ich lege jetzt auf deinen Tisch die Blumen, danke.',
    "I'm hanging up now the picture.",
    'Er sagte: Ich lege jetzt auf.',
    'Danke, dass du fragst, aber ich sage dir, dass ich jetzt auflege, wenn ich sage, ich lege jetzt auf.',
    'Ich lege jetzt auf. Nein, danke, ich bleibe noch dran.',
    "I'm hanging up now. Okay thanks, I'll stay on.",
    'Ich lege jetzt auf, Stopp.',
    'Tschüss, bis später!',
    '',
  ]) assert.equal(hangsUp(line), false, line);
  assert.equal(onlyGoodbye('Bis später!'), true);
  for (const line of ['Bis Montag!', 'Alles klar, bis Montag, Mia.', 'Ja, bis morgen!', 'Schönen Feierabend!', 'Merry Christmas to you too!', 'Bis Montag dann!', 'Alles klar, bis Montag im Büro!', 'Danke, bis morgen, Mia!', 'Ja, dir auch noch einen schönen Abend!', "Mach's gut, Mia!", 'Dann wünsche ich dir eine schöne Woche!', 'Schöne Feiertage und guten Rutsch!', 'Wir hören uns morgen!', 'Okay, talk to you soon!', 'You too, have a nice evening!', 'Until tomorrow!']) assert.equal(onlyGoodbye(line), true, line);
  for (const line of ['Danke, ich schaue nach.', 'Ich mache das bis Montag.', 'Klar, bis Montag ist das fertig.', 'Ja, bis morgen habe ich das.', 'Klar, bis Montag schicke ich sie dir.', 'Okay, bis Freitag erledige ich das.', 'Ja, bis morgen weiß ich mehr.', "Sure, I'll hold it until tomorrow.", 'Okay, until then I will wait.', 'Klar, ich richte Ben alles Gute aus.', 'Das war eine schöne Woche.', 'Ja, Ben macht es gut.', 'Sure, I take care of the file.', 'Tschüss sage ich Ben auch, Moment.', 'Wir sehen uns morgen die Zahlen an.']) assert.equal(onlyGoodbye(line), false, line);
  assert.equal(onlyGoodbye('Klar, ich warte.'), false);
  assert.equal(onlyGoodbye('Bye – or was there something else?'), false);
});

function world() {
  const clock = new ManualClock();
  const timers = new ClockTimers(clock);
  const gone: number[] = [];
  const held = { callId: 'call_1', ...FRESH() } as unknown as Held;
  const ups = new HangUps({ timers, now: () => clock.now(), go: () => { gone.push(clock.now()); } });
  const pass = (ms: number) => timers.advance(ms);
  const answers = (text: string, ms = 1_000) => { ups.event(held, 'answerStarted'); pass(ms); ups.event(held, 'said', text); ups.event(held, 'answerDone'); };
  return { held, ups, pass, answers, gone };
}
const BYE = 'Tschüss, bis später! Ich lege jetzt auf.';

test('its goodbye is heard to the end, then it goes, once', () => {
  const w = world();
  w.answers(BYE);
  w.pass(PLAYED_MS - 50);
  assert.deepEqual(w.gone, []);
  w.pass(50);
  assert.equal(w.gone.length, 1);
  w.pass(60_000);
  assert.equal(w.gone.length, 1);
});

test('a socket voice: its sound came faster than it plays, and all of it is played', () => {
  const w = world();
  w.ups.event(w.held, 'answerStarted');
  w.ups.sound(w.held, 3_000 * 48);
  w.pass(400);
  w.ups.event(w.held, 'said', BYE);
  w.ups.event(w.held, 'answerDone');
  w.pass(2_600 + PLAYED_MS - 50);
  assert.deepEqual(w.gone, []);
  w.pass(100);
  assert.equal(w.gone.length, 1);
});

test('the person says goodbye into the sentence and cuts it into two answers: it is read whole', () => { // real: a meeting call of 23.12.2026
  const w = world();
  w.ups.event(w.held, 'answerStarted');
  w.pass(260);
  w.ups.event(w.held, 'said', 'Alles klar, tschüss! Ich lege');
  w.ups.event(w.held, 'answerDone');
  w.ups.event(w.held, 'speechStarted');
  w.ups.event(w.held, 'heardPartial', 'Tschüss.');
  w.pass(830);
  w.ups.event(w.held, 'heard', 'Tschüss.');
  w.answers('jetzt auf.', 1_720);
  w.pass(ANSWER_MS - 1_720 - 50);
  assert.deepEqual(w.gone, [], 'they spoke into it: the voice may still answer');
  w.pass(50);
  assert.equal(w.gone.length, 1);
});

test('"no, wait" into the cut sentence keeps the call', () => {
  const w = world();
  w.answers('Tschüss! Ich lege—');
  w.ups.event(w.held, 'speechStarted');
  w.pass(300);
  w.answers('jetzt auf.', 800);
  w.ups.event(w.held, 'heard', 'Nein, warte');
  w.pass(1_500);
  w.answers('Klar, was gibt es noch?');
  w.pass(60_000);
  assert.deepEqual(w.gone, []);
});

test('what is no hang-up whole is none in pieces, and a new sentence stands alone', () => {
  for (const [parts, goes] of [
    [['Tschüss! Ich', 'lege jetzt', 'auf.'], true],
    [["Bye! I'm hanging", 'up now.'], true],
    [['Das ist nicht', 'Ich lege jetzt auf.'], true],
    [['Wenn du tschüss sagst,', 'lege ich jetzt auf.'], false],
    [['Ich lege', 'jetzt auf deinen Tisch die Notiz.'], false],
    [['Ich lege.', 'jetzt auf.'], false],
    [['Ich lege', 'Klar, sechsundfünfzig.', 'jetzt auf.'], false],
  ] as const) {
    const w = world();
    for (const part of parts) { w.answers(part); w.pass(500); }
    w.pass(60_000);
    assert.equal(w.gone.length, goes ? 1 : 0, parts.join(' | '));
  }
  const late = world();
  late.answers('Ich lege');
  late.pass(TALK_MS + 50);
  late.answers('jetzt auf.');
  late.pass(60_000);
  assert.deepEqual(late.gone, [], 'too long ago to be the same sentence');
});
test('an answer without the sentence ends nothing', () => {
  const w = world();
  w.answers('Klar, ich bin da.');
  w.pass(60_000);
  assert.deepEqual(w.gone, []);
});

test('"no, wait" into the goodbye keeps the call', () => {
  const w = world();
  w.answers(BYE);
  w.pass(300);
  w.ups.event(w.held, 'speechStarted');
  w.pass(1_000);
  w.ups.event(w.held, 'heardPartial', 'Nein, warte');
  w.pass(1_500);
  w.answers('Klar, was gibt es noch?');
  w.pass(60_000);
  assert.deepEqual(w.gone, []);
});

test('the person speaks over the goodbye itself: it is not cut off in the middle', () => {
  const w = world();
  w.ups.event(w.held, 'answerStarted');
  w.pass(1_500);
  w.ups.event(w.held, 'speechStarted');
  w.pass(500);
  w.ups.event(w.held, 'said', BYE);
  w.ups.event(w.held, 'answerDone');
  w.pass(TALK_MS - 600);
  assert.deepEqual(w.gone, [], 'no word of it is written yet');
  w.ups.event(w.held, 'heard', 'Tschüss!');
  w.pass(ANSWER_MS - 50);
  assert.deepEqual(w.gone, []);
  w.pass(50);
  assert.equal(w.gone.length, 1, 'only a goodbye back, and the voice adds nothing');
});

test('a goodbye back and another from the voice, without the sentence: it still goes', () => {
  const w = world();
  w.answers(BYE);
  w.pass(200);
  w.ups.event(w.held, 'heard', 'Tschüss!');
  w.pass(800);
  w.answers('Bis später!');
  w.pass(PLAYED_MS + ANSWER_MS);
  assert.equal(w.gone.length, 1);
});

test('a line an agent sent in between is said, and then it goes: nobody took the goodbye back', () => {
  const w = world();
  w.answers(BYE);
  w.pass(200);
  w.answers('Ben hat die Datei bekommen.');
  assert.deepEqual(w.gone, []);
  w.pass(PLAYED_MS);
  assert.equal(w.gone.length, 1);
});

test('an answer that never gets a word does not hold the call for ever', () => {
  const w = world();
  w.answers(BYE);
  w.pass(200);
  w.ups.event(w.held, 'answerStarted');
  w.ups.event(w.held, 'answerDone');
  w.pass(ANSWER_MS);
  assert.equal(w.gone.length, 1);
});

test('the last agent leaves while the voice is in an answer: that answer is heard to its end', () => {
  const w = world();
  w.ups.event(w.held, 'answerStarted');
  w.pass(500);
  w.ups.leaves(w.held, false);
  w.pass(ANSWER_MS + 2_000);
  assert.deepEqual(w.gone, [], 'it still speaks');
  w.ups.event(w.held, 'said', 'Gut, dann schaue ich mir den Build an.');
  w.ups.event(w.held, 'answerDone');
  w.pass(PLAYED_MS - 50);
  assert.deepEqual(w.gone, []);
  w.pass(50);
  assert.equal(w.gone.length, 1);
});

test('the last agent leaves with a note while the voice is in an answer: the note is still said after it, and then it goes', () => {
  for (const says of [true, false]) {
    const w = world();
    w.ups.event(w.held, 'answerStarted');
    w.pass(500);
    w.ups.leaves(w.held, true);
    w.ups.event(w.held, 'said', 'Das Datum ist der zwölfte.');
    w.ups.event(w.held, 'answerDone');
    w.pass(ANSWER_MS - 500);
    assert.deepEqual(w.gone, [], 'the note can still begin');
    if (says) { w.answers('Ich kümmere mich um den Build.', 4_000); w.pass(PLAYED_MS - 50); assert.deepEqual(w.gone, [], 'heard to its end'); }
    w.pass(says ? 50 : 500);
    assert.equal(w.gone.length, 1, `note said: ${says}`);
  }
});

test('the last agent left: whatever the person still says into it, the voice does not stay in a call without agents', () => {
  const w = world();
  w.ups.event(w.held, 'answerStarted');
  w.pass(500);
  w.ups.leaves(w.held, true);
  w.ups.event(w.held, 'heard', 'Mhm.');
  w.pass(500);
  w.ups.event(w.held, 'said', 'Das Datum ist der zwölfte.');
  w.ups.event(w.held, 'answerDone');
  w.pass(1_000);
  w.answers('Ich kümmere mich um den Build.', 4_000);
  w.ups.event(w.held, 'heard', 'Okay, danke.');
  w.pass(1_000);
  assert.deepEqual(w.gone, []);
  w.answers('Gerne.');
  w.pass(PLAYED_MS);
  assert.equal(w.gone.length, 1);
});

test('a voice that closed or whose call ended meanwhile does nothing', () => {
  for (const over of [{ closed: true }, { leaving: true }] as const) {
    const w = world();
    w.answers(BYE);
    Object.assign(w.held, over);
    w.pass(60_000);
    assert.deepEqual(w.gone, []);
  }
});
