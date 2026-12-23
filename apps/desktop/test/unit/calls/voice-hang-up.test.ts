// 2.1.211: the live voice hangs up by itself (runtime/calls/voice/hang-up.ts): the sentence it does it with, and the moment.
// Lines marked "real" were said by the real voice in test calls.
// Owns: these checks. Never: a real socket, a real call.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANSWER_MS, HangUps, PLAYED_MS, TALK_MS, WORDS_MS, hangsUp, onlyGoodbye } from '../../../src/runtime/calls/voice/hang-up.ts';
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
    'Kein Problem, ich lege jetzt auf.',
    'Das ist noch nicht fertig, aber gut, ich lege jetzt auf.',
    'Ich lege jetzt auf. Das Datum ist der zwölfte.', // no goodbye, and nobody spoke: it said that it goes
  ]) assert.equal(hangsUp(line), true, line);
});

test('a wish after the sentence is the end however it is built, also when somebody spoke into it', () => {
  for (const wish of ['Einen schönen Tag wünsche ich dir!', 'Dir und deiner Familie frohe Weihnachten!', 'Ich wünsche dir noch einen richtig schönen Abend!', 'Hab einen schönen Abend mit deiner Familie!', 'Schönen Abend heute!', 'Bis bald wieder!', 'Dir auch!', 'Melde dich gerne wieder!', 'Danke dir!']) {
    for (const into of [false, true]) assert.equal(hangsUp(`Ich lege jetzt auf. ${wish}`, into), true, `${wish} ${into}`);
  }
  for (const wish of ['Have a great day at work!', 'Have a great day today!', 'Enjoy your evening!', 'Speak soon!', 'You too!', 'Have a good one!']) {
    for (const into of [false, true]) assert.equal(hangsUp(`I'm hanging up now. ${wish}`, into), true, `${wish} ${into}`);
  }
  assert.equal(hangsUp('Ich lege jetzt auf, Mia.', true), true);
  for (const line of ['Ich lege jetzt auf. Das Datum ist der zwölfte.', 'Ich lege jetzt auf. Klar, ich warte.', "I'm hanging up now. Sure, it is the twelfth."]) assert.equal(hangsUp(line, true), false, `an answer to who spoke into it: ${line}`);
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
    'Ich lege jetzt auf, sobald du tschüss sagst.',
    'Ich lege jetzt auf, außer du brauchst mich noch.',
    'Ich lege jetzt auf, es sei denn, dir fällt noch etwas ein.',
    'Danke, dass du es sagst, ich lege jetzt auf, wenn du fertig bist.',
    "I'm hanging up now, unless you need something.",
    'Ich lege jetzt auf. Danke, ich höre.',
    'Ich lege jetzt auf. Nein, doch nicht.',
    'Tschüss, bis später!',
    '',
  ]) assert.equal(hangsUp(line), false, line);
  assert.equal(onlyGoodbye('Bis später!'), true);
  for (const line of ['Bis Montag!', 'Alles klar, bis Montag, Mia.', 'Ja, bis morgen!', 'Schönen Feierabend!', 'Merry Christmas to you too!', 'Bis Montag dann!', 'Alles klar, bis Montag im Büro!', 'Danke, bis morgen, Mia!', 'Ja, dir auch noch einen schönen Abend!', "Mach's gut, Mia!", 'Dann wünsche ich dir eine schöne Woche!', 'Schöne Feiertage und guten Rutsch!', 'Wir hören uns morgen!', 'Okay, talk to you soon!', 'You too, have a nice evening!', 'Until tomorrow!', 'Bis später Mia!', 'Alles klar bis morgen', 'Einen schönen Tag wünsche ich dir!', 'Nein, alles gut, tschüss!', 'Alles klar, bis Freitag um halb zehn!', 'Danke, dir auch!', 'Gleichfalls!', 'You too!']) assert.equal(onlyGoodbye(line), true, line);
  for (const line of ['Danke, ich schaue nach.', 'Ich mache das bis Montag.', 'Klar, bis Montag ist das fertig.', 'Ja, bis morgen habe ich das.', 'Klar, bis Montag schicke ich sie dir.', 'Okay, bis Freitag erledige ich das.', 'Ja, bis morgen weiß ich mehr.', "Sure, I'll hold it until tomorrow.", 'Okay, until then I will wait.', 'Klar, ich richte Ben alles Gute aus.', 'Das war eine schöne Woche.', 'Ja, Ben macht es gut.', 'Sure, I take care of the file.', 'Tschüss sage ich Ben auch, Moment.', 'Wir sehen uns morgen die Zahlen an.', 'Wir sehen uns morgen um neun.', 'Nice one!', 'Take care to save the file first.']) assert.equal(onlyGoodbye(line), false, line);
  assert.equal(onlyGoodbye('Klar, ich warte.'), false);
  assert.equal(onlyGoodbye('Bye – or was there something else?'), false);
});

test('an ordinary answer to a wish or a thank-you is a goodbye, but only by itself', () => {
  for (const line of ['Danke, dir auch ein schönes Wochenende!', 'Ich wünsche dir auch ein schönes Wochenende!', 'Hab ein schönes Wochenende!', 'Ein schönes Wochenende dir auch!', 'Dir auch ein frohes Fest!', 'Dir auch ein schönes Fest!', 'Ein gutes neues Jahr!', 'Dir auch eine gute Nacht!', 'Danke, ebenso!', 'Danke dir, ebenso!', 'Du auch!', 'Danke, du auch, Mia!', 'Gern geschehen!', 'Alles klar, gerne geschehen!', 'You’re welcome!', 'You as well!', 'Thanks, you as well!', 'And you!', 'Merry Christmas to you as well!', 'Sleep well!', 'Wir hören uns!', 'Dann sehen wir uns morgen!', 'Man hört sich!', 'Bis die Tage!', 'Komm gut nach Hause!', 'Viel Spaß im Urlaub!', 'Auf bald!', 'Baba!']) assert.equal(onlyGoodbye(line), true, line);
  for (const line of ['Gern geschehen. Ben kommt am Freitag.', 'You’re welcome. It is at ten.', 'Klar, das hast du auch bekommen.', 'Du auch, und Ben kommt am Freitag.', 'Wir hören uns die Aufnahme an.', 'Wir sehen uns die Zahlen an.', 'Ein schönes Wochenende hatte Ben.', 'Ich komme gut nach Hause.', 'Gerne!', 'Danke!']) assert.equal(onlyGoodbye(line), false, line);
});

function world() {
  const clock = new ManualClock();
  const timers = new ClockTimers(clock);
  const gone: number[] = [], itself: boolean[] = [];
  const held = { callId: 'call_1', ...FRESH() } as unknown as Held;
  const ups = new HangUps({ timers, now: () => clock.now(), go: (_held, said) => { gone.push(clock.now()); itself.push(said); } });
  const pass = (ms: number) => timers.advance(ms);
  const answers = (text: string, ms = 1_000) => { ups.event(held, 'answerStarted'); pass(ms); ups.event(held, 'said', text); ups.event(held, 'answerDone'); };
  return { held, ups, pass, answers, gone, itself };
}
const BYE = 'Tschüss, bis später! Ich lege jetzt auf.';

test('more ordinary goodbyes: the same wish back, "viel Spaß morgen", "pass auf dich auf", and a kind word before it', () => {
  for (const line of ['Danke, das wünsche ich dir auch!', 'Das wünschen wir Ihnen auch!', 'Thanks, I wish you the same!', 'Viel Spaß morgen!', 'Viel Erfolg morgen bei der Prüfung!', 'Oh, danke, du auch!', 'Lieb von dir, du auch!', 'Sehr gern geschehen!', 'Sehr lieb von dir, du auch!', 'Very kind of you, you too!', 'Pass auf dich auf!', 'Passen Sie auf sich auf!', 'Danke, schlaf du auch gut!', 'Schlafen Sie gut!', 'Sweet dreams!', 'Have fun!']) assert.equal(onlyGoodbye(line), true, line);
  for (const line of ['Das ist lieb von dir.', 'Oh, das wusste ich nicht.', 'Das wünsche ich mir auch.', 'Pass auf, der Termin ist morgen.', 'Pass auf die Datei auf.', 'Jederzeit!', 'Klar, jederzeit!', 'Sure, anytime!', 'Jederzeit. Der Termin ist am Montag.', 'Sehr gern, ich schaue nach.']) assert.equal(onlyGoodbye(line), false, line);
});

test('"sie" about others, "meld dich bei Ben" and a message read out are no goodbye', () => {
  for (const line of ['Ja, sie auch.', 'Dann melden sie sich morgen.', 'Ja, dann melden sie sich bei mir.', 'Dann schlafen sie gut.', 'Meld dich bei Ben.', 'Melde dich im Büro.', 'Okay, ich schreibe Ben: Viel Erfolg morgen!', "I'll text her: Sweet dreams!", 'Ich habe geantwortet: Bis morgen!', 'Ich hab gesagt: Schönes Wochenende!', 'I told Ben: See you tomorrow!']) assert.equal(onlyGoodbye(line), false, line);
  assert.equal(hangsUp('Ich lege jetzt auf. Dann melden sie sich morgen.', true), false, 'may be meant for whoever spoke into it');
  for (const line of ['Danke, Sie auch!', 'Ja, sie auch. Bis morgen!', 'Dann melden Sie sich morgen!', 'Ich schreibe dir morgen, tschüss!', 'Meld dich!', 'Meld dich heute Abend!', 'Meld dich einfach!', 'Melde dich gern bei mir!', 'Melde dich einfach, wenn du was brauchst.']) assert.equal(onlyGoodbye(line), true, line);
});

test('"im Moment" after the sentence takes nothing back, "Moment" does; a condition before it counts like one after it', () => {
  for (const line of ['Ich lege jetzt auf. Im Moment ist sonst nichts offen.', "I'm hanging up now. At the moment nothing else is open.", 'Alles außer dem Termin ist erledigt, ich lege jetzt auf.']) assert.equal(hangsUp(line), true, line);
  for (const line of ['Ich lege jetzt auf. Moment, da ist noch was.', 'Ich lege jetzt auf. Einen Moment bitte.', 'Außer du brauchst mich noch, lege ich jetzt auf.', 'Außer dir fällt noch was ein, lege ich jetzt auf.', 'Es sei denn, du brauchst mich noch, lege ich jetzt auf.', 'Bis sie auch da sind, lege ich jetzt auf.', 'Ich lege jetzt auf, bis sie auch da sind.']) assert.equal(hangsUp(line), false, line);
});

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
    [['Ich lege jet', 'zt auf.'], true],
    [["If you like,", "I'm hanging up now."], false],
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

test('"leg auf" into a sentence that stopped at a comma: the voice hangs up, whatever it was saying', () => {
  for (const [cut, says] of [
    ['Das Dokument ist noch nicht fertig,', 'Alles klar, ich lege jetzt auf.'],
    ['Das Dokument ist noch nicht fertig,', 'Ich lege jetzt auf.'],
    ['If you want,', "Okay, I'm hanging up now."],
    ["It's not ready yet,", "I'm hanging up now."],
    ['Ben sagt,', 'Okay, ich lege jetzt auf. Tschüss!'],
    ['Kein Problem,', 'Ich lege jetzt auf.'],
  ] as const) {
    const w = world();
    w.answers(cut);
    w.ups.event(w.held, 'heard', 'Okay, leg bitte auf.');
    w.pass(500);
    w.answers(says);
    w.pass(PLAYED_MS + ANSWER_MS);
    assert.equal(w.gone.length, 1, `${cut} | ${says}`);
  }
});

test('"wait" after a goodbye that stopped at a comma, and only a word from the voice: the call stays', () => {
  for (const mark of [',', '', '.']) for (const says of ['Okay.', 'Klar.', 'Natürlich!', 'Danke, ich höre.', 'okay, ich höre.']) {
    const w = world();
    w.answers(`Tschüss! Ich lege jetzt auf${mark}`);
    w.pass(300);
    w.ups.event(w.held, 'heard', 'Warte mal.');
    w.pass(700);
    w.answers(says);
    w.pass(60_000);
    assert.deepEqual(w.gone, [], `${mark} ${says}`);
  }
});

test('a question into the goodbye: an answer that reads like a goodbye keeps the call, one after their goodbye does not', () => {
  for (const [heard, says, goes] of [
    [['Moment, bis wann ist Ben weg?'], 'Bis Freitag.', false],
    [['Wait, until when', ' is Ben away?', ' I forgot.'], 'Until Friday.', false],
    [['Wann sprechen wir uns?'], 'Wir sprechen uns morgen.', false],
    [['Danke, bis Freitag!'], 'Bis Freitag.', true],
    [['Bist du noch da?', '', 'Ach, tschüss!'], 'Bis Freitag.', true],
  ] as const) {
    const w = world();
    w.answers(BYE);
    w.pass(200);
    for (const words of heard) { w.ups.event(w.held, words ? 'heardPartial' : 'speechStarted', words); w.pass(200); }
    w.answers(says);
    w.pass(60_000);
    assert.equal(w.gone.length, goes ? 1 : 0, `${heard.join('')} | ${says}`);
  }
});

test('"one moment" into the goodbye: "see you in a moment" back keeps the call; a goodbye with it ends it', () => {
  for (const [heard, says, goes] of [
    [['Moment, ich bin gleich wieder da.'], 'Alles klar, bis gleich!', false],
    [['Warte', ' kurz, bin gleich', ' zurück.'], 'Okay, bis gleich.', false],
    [['Hold on, be right back.'], 'Sure, see you soon!', false],
    [['Warte, ach nichts, tschüss!'], 'Bis später!', true],
    [['Danke, im Moment war das alles.'], 'Bis später!', true],
    [['Schönes Wochenende!'], 'Danke, dir auch ein schönes Wochenende!', true],
    [['Danke!'], 'Gern geschehen!', true],
    [['Thanks!'], 'You’re welcome!', true],
  ] as const) {
    const w = world();
    w.answers(BYE);
    w.pass(200);
    for (const words of heard) { w.ups.event(w.held, 'heardPartial', words); w.pass(200); }
    w.ups.event(w.held, 'heard', heard.join(''));
    w.answers(says);
    w.pass(60_000);
    assert.equal(w.gone.length, goes ? 1 : 0, `${heard.join('')} | ${says}`);
  }
});

test('a goodbye back and only "Danke!" from the voice is the end; "Danke!" to news or to a question is none', () => {
  for (const [heard, says, goes] of [
    [['Danke', ', dir auch viel Spaß morgen und pass auf dich auf', '.'], 'Danke!', true], // real: a test call of 23.12.2026
    [['Danke!'], 'Danke dir!', true],
    [['Thanks, you too!'], 'Thank you!', true],
    [['Wie geht es dir heute'], 'Gut, danke!', false],
    [['Danke', ', wie geht es dir heute'], 'Gut, danke!', false],
    [['Der Schlüssel liegt bei Ben.'], 'Danke!', false],
    [['Tschüss, aber der Schlüssel fehlt.'], 'Danke!', false],
    [['Danke, tschüss!'], 'Danke, ich höre.', false],
    [['Danke, du auch!'], 'Danke!', true],
    [['Okay, vielen Dank für deine Hilfe, bis morgen!'], 'Danke dir!', true],
    [['Ich schicke dir die Unterlagen bis morgen'], 'Super, danke!', false],
    [['Du hast bis morgen Zeit'], 'Super, danke!', false],
    [['Ben wünscht dir viel Erfolg'], 'Danke!', false],
    [['Servus wie geht es dir'], 'Gut, danke!', false],
    [['Servus alles gut'], 'Danke!', false],
    [['Servus alles klar'], 'Ja, danke!', false],
    [['Hattest du einen schönen Tag'], 'Ja, danke!', false],
    [['Danke dir auch soll ich dir die Liste schicken'], 'Ja, gerne, danke!', false],
    [['Tschüss, bis dann!'], 'Danke!', true],
    [['Danke und dann'], 'Danke!', false],
    [['Thanks and'], 'Thanks!', false],
    [['Danke dir!'], 'Klar, jederzeit!', true],
    [['Thanks!'], 'Anytime!', true],
    [['Ich wollte dich noch was fragen.'], 'Klar, jederzeit!', false],
    [['Kannst du mir noch helfen'], 'Klar, jederzeit!', false],
    [['I would like to ask you something.'], 'Sure, any time!', false],
    [['Danke!'], 'Jederzeit?', false],
    [['Danke!'], 'Okay? Jederzeit!', false],
  ] as const) {
    const w = world();
    w.answers(BYE);
    w.pass(200);
    for (const words of heard) { w.ups.event(w.held, 'heardPartial', words); w.pass(200); }
    w.ups.event(w.held, 'heard', heard.join(''));
    w.answers(says);
    w.pass(60_000);
    assert.equal(w.gone.length, goes ? 1 : 0, `${heard.join('')} | ${says}`);
  }
});

test('a goodbye after another line nobody answered yet: "Danke!" may be the answer to that line', () => {
  for (const [lines, goes] of [[['Der Schlüssel liegt bei Ben.', 'Danke'], false], [['Danke', 'Tschüss!'], true]] as const) {
    const w = world();
    w.answers(BYE);
    w.pass(200);
    for (const line of lines) { w.ups.event(w.held, 'heard', line); w.pass(200); }
    w.answers('Danke!');
    w.pass(60_000);
    assert.equal(w.gone.length, goes ? 1 : 0, lines.join(' | '));
  }
});

test('an answer that ends in many dots is read at once', () => {
  const w = world(), from = performance.now();
  w.answers(`Ja ${'.'.repeat(38)}x`);
  assert.ok(performance.now() - from < 500);
});

test('words heard again and again are read at once', () => {
  for (const words of ['sehr lieb von dir', 'so nice of you', 'das ist so nett von euch', "that's very kind of you", 'tschüss eine']) {
    const w = world(), from = performance.now();
    w.ups.event(w.held, 'heard', `${`${words} `.repeat(24)}x`);
    assert.ok(performance.now() - from < 500, words);
  }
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

test('the last agent leaves right after the voice said that it hangs up: it still goes by itself, whoever comes in then', () => {
  const w = world();
  w.answers(BYE);
  w.pass(100);
  w.ups.leaves(w.held, true);
  w.pass(ANSWER_MS);
  assert.deepEqual(w.itself, [true]);
  const none = world();
  none.ups.leaves(none.held, true);
  none.pass(ANSWER_MS);
  assert.deepEqual(none.itself, [false], 'it said nothing: only because no agent is left');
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

/** The person's sound in pieces of 200 ms, as GPT-Live sends it back: their loudness, one after the other. */
const hears = (w: ReturnType<typeof world>, ...peaks: number[]) => { for (const peak of peaks) { w.pass(200); w.ups.mic(w.held, peak); } };
const QUIET = Array.from({ length: 12 }, () => 17);

test('somebody has just begun to speak, and no word of it is written yet: the line stays open for the words, and they are answered', () => { // real: a test call of 23.12.2026, the first word came 95 ms after the line had closed
  const w = world();
  hears(w, ...QUIET, 3_316, 23_568, 13_243);
  w.answers(BYE, 100);
  hears(w, 3_143, 17, 2_336);
  w.pass(PLAYED_MS - 600);
  assert.deepEqual(w.gone, [], 'they are speaking');
  w.pass(95);
  w.ups.event(w.held, 'speechStarted');
  w.ups.event(w.held, 'heardPartial', 'Ach');
  w.pass(1_000);
  w.ups.event(w.held, 'heard', 'Ach, und sag Ben noch, er soll mich anrufen.');
  w.answers('Klar, das sage ich ihm.');
  w.pass(60_000);
  assert.deepEqual(w.gone, []);
});

test('the device hears them begin just before the line closes, long before their sound is back from the provider (real, 24.12.2026): the line stays open for the words', () => {
  const w = world();
  hears(w, ...QUIET);
  w.answers(BYE);
  hears(w, 17, 17, 17);
  w.ups.loud(w.held);
  w.pass(PLAYED_MS - 600);
  assert.deepEqual(w.gone, [], 'they are speaking');
  w.pass(1_900);
  w.ups.event(w.held, 'heardPartial', 'Ach');
  w.pass(1_000);
  w.ups.event(w.held, 'heard', 'Ach, und sag Ben noch, er soll mich anrufen.');
  w.answers('Klar, das sage ich ihm.');
  w.pass(60_000);
  assert.deepEqual(w.gone, []);
});

test('the device heard a loud moment and no word follows: one wait, then it goes; what it heard before the goodbye holds nothing', () => {
  const w = world();
  w.answers(BYE, 100);
  w.ups.loud(w.held);
  w.pass(PLAYED_MS + WORDS_MS - 50);
  assert.deepEqual(w.gone, []);
  w.ups.loud(w.held);
  w.pass(50);
  assert.equal(w.gone.length, 1);
  const before = world();
  before.ups.loud(before.held);
  before.pass(1_000);
  before.answers(BYE);
  before.pass(PLAYED_MS);
  assert.equal(before.gone.length, 1);
});

test('a loud moment without a word after it: one wait, then it goes', () => {
  const w = world();
  hears(w, ...QUIET);
  w.answers(BYE);
  hears(w, 17, 9_000, 17);
  w.pass(PLAYED_MS - 600 + WORDS_MS - 50);
  assert.deepEqual(w.gone, []);
  w.ups.mic(w.held, 9_000); // and loud again: that is noise
  w.pass(50);
  assert.equal(w.gone.length, 1);
  w.pass(60_000);
  assert.equal(w.gone.length, 1);
});

test('quiet, a steady noise, an old loud moment, or an engine that passes no sound on: it goes at the same moment as ever', () => {
  for (const [name, before, after] of [
    ['quiet', QUIET, [17, 60, 17]],
    ['nearly quiet', QUIET, [17, 450, 17]],
    ['a fan', QUIET.map((_, at) => 2_600 + at * 60), [3_300, 2_700, 3_100]],
    ['the goodbye they said before', [...QUIET, 8_000, 9_000, 17, 17, 17, 17, 17], [17, 17, 17]],
    ['nothing', [], []],
  ] as const) {
    const w = world();
    hears(w, ...before);
    w.answers(BYE);
    hears(w, ...after);
    w.pass(PLAYED_MS - after.length * 200 - 1);
    assert.deepEqual(w.gone, [], name);
    w.pass(1);
    assert.equal(w.gone.length, 1, name);
  }
});

test('a short pause inside their sentence does not close the line on them', () => {
  const w = world();
  hears(w, ...QUIET, 6_000, 9_000);
  w.answers(BYE, 100);
  hears(w, 17, 17, 17);
  w.pass(PLAYED_MS);
  assert.deepEqual(w.gone, []);
});

test('their words were written, and at the end of the wait after them they begin again: that is waited for too', () => {
  const w = world();
  hears(w, ...QUIET);
  w.answers(BYE);
  hears(w, 17, 9_000, 17);
  w.pass(PLAYED_MS - 600 + 500);
  w.ups.event(w.held, 'heard', 'Danke.');
  hears(w, ...QUIET, 17, 9_000);
  w.pass(ANSWER_MS - 2_800 + WORDS_MS - 50);
  assert.deepEqual(w.gone, []);
  w.pass(50);
  assert.equal(w.gone.length, 1);
});

test('the last agent left without a goodbye from the voice: nobody is there to answer, so what they say holds nothing', () => {
  const w = world();
  hears(w, ...QUIET, 9_000);
  w.ups.leaves(w.held, false);
  w.pass(1);
  assert.equal(w.gone.length, 1);
});

test('somebody was loud, and the voice answers them before a word of theirs is written: only a goodbye still ends the call', () => {
  for (const [text, gone] of [['Ja, ich bin noch da. Was gibt es?', 0], ['Klar, das sage ich ihm.', 0], ['Mach es gut!', 1], [BYE, 1]] as const) {
    const w = world();
    w.answers(BYE);
    w.pass(300);
    w.ups.loud(w.held);
    w.pass(PLAYED_MS - 300 + 500);
    assert.deepEqual(w.gone, [], text);
    w.answers(text);
    w.pass(60_000);
    assert.equal(w.gone.length, gone, text);
  }
});

test('the slowest first word of the test calls (3.18 s after they began) still comes in time', () => {
  const w = world();
  w.answers(BYE);
  w.pass(PLAYED_MS - 50);
  w.ups.loud(w.held);
  w.pass(3_180);
  assert.deepEqual(w.gone, []);
  w.ups.event(w.held, 'heardPartial', 'Ach');
  w.pass(1_000);
  w.ups.event(w.held, 'heard', 'Ach, und sag Ben noch, er soll mich anrufen.');
  w.answers('Klar, das sage ich ihm.');
  w.pass(60_000);
  assert.deepEqual(w.gone, []);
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
