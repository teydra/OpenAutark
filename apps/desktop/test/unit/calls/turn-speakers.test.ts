// 2.1.114: several people at one microphone in a GPT-Live call (runtime/calls/live/turn-speakers.ts) – the lines get their
// voices, a text nobody ends is written line by line, no word twice; one voice alone stays as it was and is asked about
// rarely; no login or failures stay silent; the end of the call frees everything.
// Owns: these assertions only. Never: a real model, microphone or chat.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TurnSpeakers, type HeardLine } from '../../../src/runtime/calls/live/turn-speakers.ts';
import type { VoicesAnswer, VoicesAsk } from '../../../src/shared/voice/voices.ts';
import { ClockTimers } from './live-fixture.ts';

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** A microphone, the live voice's growing text and a model that knows each voice by the first byte of its sound. */
function talk(options: { answer?: (ask: VoicesAsk) => VoicesAnswer; names?: Record<number, string>; odd?: Set<number>; participants?: () => string } = {}) {
  let now = 1_000_000;
  const timers = new ClockTimers({ now: () => now, set: (ms) => { now = ms; } });
  const rows: Array<{ id: string; text: string } & HeardLine> = [];
  const renames: string[] = [];
  const asks: Array<{ known: string[]; fresh: number[] }> = [];
  const signals: AbortSignal[] = [];
  const failed: unknown[] = [];
  const times: Array<{ from: number; to: number }> = [];
  const words = new Map<number, string>();
  let text = '';
  let taken = 0;
  /** voice → the label the model gave it, as it reads them from the known pieces. */
  const model = (ask: VoicesAsk): VoicesAnswer => {
    const known = new Map<number, string>();
    let next = 1;
    const turns: unknown[] = [];
    for (const piece of ask.pieces) {
      const voice = piece.pcm[0]!;
      const label = /^Known piece, (.*):$/.exec(piece.text)?.[1];
      if (label) { known.set(voice, label); next = Math.max(next, Number(/\d+$/.exec(label)?.[0] ?? 0) + 1); continue; }
      const turn = Number(/\d+/.exec(piece.text)![0]);
      if (options.odd?.delete(turn)) { turns.push({ turn, words: words.get(piece.pcm[1]!) ?? '', speaker: 'Speaker 9', was: null }); continue; }
      const name = options.names?.[voice];
      const was = known.get(voice);
      if (voice !== 0 && !was) known.set(voice, `Speaker ${next++}`);
      turns.push({ turn, words: words.get(piece.pcm[1]!) ?? '', speaker: voice === 0 ? 'unknown' : name ?? known.get(voice), was: name && was !== name ? was ?? null : null });
    }
    return { text: JSON.stringify({ turns }) };
  };
  const speakers = new TurnSpeakers({
    now: () => now, timers, participants: options.participants ?? (() => ''), failed: (error) => { failed.push(error); },
    ask: async (ask, signal) => {
      signals.push(signal);
      const label = (one: { text: string }) => /^Known piece, (.*):$/.exec(one.text)?.[1];
      asks.push({ known: ask.pieces.flatMap((one) => label(one) ?? []), fresh: ask.pieces.flatMap((one) => (label(one) ? [] : [one.pcm[0]!])) });
      return (options.answer ?? model)(ask);
    },
    write: (line, about) => { const id = `m${rows.length + 1}`; rows.push({ id, text: line, ...about }); return id; },
    label: (id, speaker, said) => { Object.assign(rows.find((row) => row.id === id)!, { speaker, said }); },
    rename: (from, to) => { renames.push(`${from} → ${to}`); for (const row of rows) if (row.speaker === from) row.speaker = to; },
  });
  /** `voice` says `said`: a turn at the microphone, its words 1.2 s behind; `shown`: what the caption shows at the end. */
  const say = async (voice: number, said: string, over = false): Promise<string> => {
    const at = now;
    let shown = '';
    timers.advance(1_200);
    for (const word of said.split(' ')) { text = text ? `${text} ${word}` : word; shown = speakers.partial(text, 'live'); timers.advance(200); }
    words.set(++taken, said);
    times.push({ from: at, to: now - 500 });
    speakers.turn({ at, end: now - 500, whole: true, pcm: Uint8Array.of(voice, taken) });
    await tick();
    timers.advance(500);
    if (over) close();
    await tick();
    return shown;
  };
  const close = (): string => { const rest = speakers.final(text, 'live'); text = ''; return rest; };
  const lines = () => rows.map((row) => [row.speaker, row.text]);
  return { speakers, say, close, lines, rows, renames, asks, signals, failed, times, timers, text: () => text, advance: async (ms: number) => { timers.advance(ms); await tick(); } };
}

test('a text nobody ends is written line by line as the voice changes, each line with its voice and no word twice', async () => {
  const t = talk();
  await t.say(1, 'Wir fangen mit dem Angebot an.');
  await t.say(2, 'Die Zahlen sind schon alle geprüft.');
  await t.say(1, 'Dann fehlt nur noch die Bank.');
  assert.deepEqual(t.lines().slice(0, 2), [['Speaker 1', 'Wir fangen mit dem Angebot an.'], ['Speaker 2', 'Die Zahlen sind schon alle geprüft.']], 'while the text goes on');
  assert.ok(t.rows.every((row) => row.early), 'each of these says that the text goes on');
  const shown = await t.say(3, 'Was ist denn mit der Heizung?');
  assert.equal(shown.includes('Angebot'), false, 'the caption shows only what stands in no line yet');
  const whole = t.text();
  t.close();
  await t.advance(10_000);
  assert.deepEqual(t.lines(), [
    ['Speaker 1', 'Wir fangen mit dem Angebot an.'], ['Speaker 2', 'Die Zahlen sind schon alle geprüft.'],
    ['Speaker 1', 'Dann fehlt nur noch die Bank.'], ['Speaker 3', 'Was ist denn mit der Heizung?'],
  ]);
  assert.equal(t.rows.map((row) => row.text).join(' '), whole, 'every word once');
  assert.equal(t.rows.at(-1)!.early, undefined, 'the text\'s last line is the person\'s word as ever');
  assert.deepEqual(t.rows.map((row) => row.said), t.times, 'each line says when it was said, however late it was written');
});

test('texts that end before the answer: the stored lines get their voice when it is known', async () => {
  const t = talk();
  await t.say(1, 'Wir fangen mit dem Angebot an.', true);
  await t.say(2, 'Die Zahlen sind schon alle geprüft.', true);
  assert.deepEqual(t.lines().map(([speaker]) => speaker), [undefined, undefined]);
  await t.advance(15_000);
  assert.deepEqual(t.lines(), [['Speaker 1', 'Wir fangen mit dem Angebot an.'], ['Speaker 2', 'Die Zahlen sind schon alle geprüft.']]);
  assert.deepEqual(t.rows.map((row) => row.said), t.times);
  await t.say(2, 'Den Termin mache ich morgen früh.', true);
  await t.advance(3_000);
  assert.deepEqual(t.lines().at(-1), ['Speaker 2', 'Den Termin mache ich morgen früh.']);
});

test('a turn the model cannot tell, or nobody\'s, leaves its line without a voice', async () => {
  const t = talk();
  await t.say(1, 'Wir fangen mit dem Angebot an.', true);
  await t.say(2, 'Die Zahlen sind schon alle geprüft.', true);
  await t.advance(15_000);
  await t.say(0, 'Ja nein doch warte mal kurz.', true);
  await t.advance(3_000);
  assert.deepEqual(t.lines().at(-1), [undefined, 'Ja nein doch warte mal kurz.']);
});

test('one voice alone: whole lines without a label, few asks, and the window holds its turns back', async () => {
  const t = talk();
  for (let i = 0; i < 60; i++) await t.say(1, `Das ist mein Satz Nummer ${i}.`, true); // about five minutes
  assert.equal(t.rows.length, 60);
  assert.ok(t.rows.every((row) => !row.speaker && !row.early && !row.apart));
  assert.ok(t.asks.length <= 5, `${t.asks.length} asks`);
  assert.ok(t.asks.every((ask) => ask.fresh.length <= 8 && ask.known.length <= 2));
  assert.ok(t.speakers.wants && t.speakers.holdMs > 0);
});

test('one odd turn does not split a call of one person: the second voice is asked about again at once', async () => {
  const t = talk({ odd: new Set([2]) });
  for (const said of ['Wir fangen mit dem Angebot an.', 'Die Zahlen sind schon alle geprüft.', 'Dann fehlt nur noch die Bank.']) await t.say(1, said, true);
  await t.advance(0);
  assert.deepEqual(t.asks, [{ known: [], fresh: [1, 1, 1] }, { known: ['Speaker 1', 'Speaker 1'], fresh: [1] }]);
  await t.say(1, 'Den Termin mache ich morgen früh.', true);
  await t.advance(130_000);
  assert.ok(t.rows.every((row) => !row.speaker && !row.apart), 'still one voice alone');
});

test('something breaks in here: said once, the call\'s lines go on without voices', async () => {
  const t = talk({ participants: () => { throw new Error('broken'); } });
  for (let i = 0; i < 6; i++) await t.say(1 + (i % 2), `Das ist mein Satz Nummer ${i}.`, true);
  await t.advance(60_000);
  assert.equal(t.failed.length, 1);
  assert.equal(t.speakers.wants, false);
  assert.deepEqual(t.lines(), Array.from({ length: 6 }, (_, i) => [undefined, `Das ist mein Satz Nummer ${i}.`]));
  assert.equal(t.timers.count(), 0);
});

test('a placeholder whose name comes up is renamed, and its number is given to nobody else', async () => {
  const names: Record<number, string> = {};
  const t = talk({ names });
  await t.say(1, 'Wir fangen mit dem Angebot an.');
  await t.say(2, 'Die Zahlen sind schon alle geprüft.');
  await t.say(1, 'Danke Katja, das ist sehr gut.');
  names[2] = 'Katja';
  await t.say(2, 'Den Termin mache ich morgen früh.');
  assert.deepEqual(t.renames, ['Speaker 2 → Katja']);
  await t.say(3, 'Was ist denn mit der Heizung?');
  t.close();
  await t.advance(5_000);
  assert.deepEqual(t.lines().map(([speaker]) => speaker), ['Speaker 1', 'Katja', 'Speaker 1', 'Katja', 'Speaker 3']);
});

test('the agent\'s own voice from the loudspeaker is no speaker, whether its words were written down or not', async () => {
  const t = talk();
  await t.say(1, 'Wir fangen mit dem Angebot an.', true);
  t.speakers.said('Gern, ich lege das Angebot gleich in den Ordner.');
  await t.say(9, 'Ich lege das Angebot gleich in den Ordner.', true); // the live voice wrote its echo down
  t.speakers.turn({ at: 1, end: 2, whole: true, pcm: Uint8Array.of(9, 99) }); // and here it did not
  await t.say(1, 'Dann fehlt nur noch die Bank.', true);
  await t.advance(130_000);
  assert.ok(t.asks.length >= 1);
  assert.ok(t.rows.every((row) => !row.speaker), 'still one voice alone');
});

test('no plan login that hears: silent at once and for good; three failures in a row: the same', async () => {
  for (const [answer, times] of [['none', 1], ['failed', 3], ['words', 3]] as const) {
    const t = talk({ answer: () => (answer === 'words' ? { text: 'sorry' } : answer) });
    for (let i = 0; i < 30; i++) await t.say(1 + (i % 2), `Das ist mein Satz Nummer ${i}.`, true);
    assert.equal(t.asks.length, times, answer);
    assert.equal(t.speakers.wants, false);
    assert.equal(t.rows.length, 30, 'the call goes on as before');
    assert.ok(t.rows.every((row) => !row.speaker));
  }
});

test('asking stops in the middle of an open text: what stands in the chat is not written again', async () => {
  const t = talk();
  await t.say(1, 'Wir fangen mit dem Angebot an.');
  await t.say(2, 'Die Zahlen sind schon alle geprüft.');
  await t.say(1, 'Dann fehlt nur noch die Bank.');
  const before = t.rows.length;
  assert.ok(before > 0);
  t.speakers.end();
  t.speakers.free();
  const whole = t.text();
  t.close();
  assert.equal(t.rows.map((row) => row.text).join(' '), whole);
});

test('the call\'s end asks about the last turns, and once more about a second voice, then no timer, request or sound is left', async () => {
  const t = talk();
  await t.say(1, 'Wir fangen mit dem Angebot an.', true);
  await t.say(2, 'Die Zahlen sind schon alle geprüft.', true);
  assert.equal(t.asks.length, 0);
  t.speakers.end();
  assert.equal(t.speakers.wants, false);
  await t.advance(0);
  assert.deepEqual(t.lines().map(([speaker]) => speaker), ['Speaker 1', 'Speaker 2']);
  assert.equal(t.asks.length, 2);
  assert.equal(t.timers.count(), 0);

  const hangs = talk({ answer: () => new Promise(() => undefined) as never });
  await hangs.say(1, 'Wir fangen mit dem Angebot an.', true);
  hangs.speakers.end();
  assert.equal(hangs.signals[0]!.aborted, false);
  await hangs.advance(15_000);
  assert.equal(hangs.signals[0]!.aborted, true, 'an answer that never comes is given up');
  assert.equal(hangs.timers.count(), 0);
});

test('a line may stand for the person here while one voice is known and the agent did not just say it; an answer that goes on is told apart', async () => {
  const t = talk();
  const { speakers } = t;
  const echo = 'Ich lege das Angebot gleich in den Ordner.';
  await t.say(1, 'Wir fangen mit dem Angebot an.', true);
  assert.equal(speakers.alone(echo), true);
  speakers.said(`Gern, ${echo}`);
  assert.equal(speakers.alone(echo), false);
  assert.equal(speakers.alone('Dann fehlt nur noch die Bank.'), true);
  const own = 'Können wir bitte zum nächsten Punkt gehen und über die Einarbeitung der neuen Kollegin im Januar reden?';
  const mixed = `${echo} ${own}`;
  assert.equal(speakers.alone(mixed), false, 'its voice and the person\'s in one line');
  assert.equal(speakers.alone(`${own} Ich lege das Angebot gleich weg.`), false, 'five of its words in a row');
  assert.equal(speakers.alone(`${own} Ich lege das Angebot weg.`), true, 'four can be the person\'s own');
  await t.advance(30_000);
  assert.equal(speakers.alone(echo), true, 'no echo comes this late');
  assert.equal(speakers.alone(mixed), true);
  const two = talk();
  await two.say(1, 'Wir fangen mit dem Angebot an.', true);
  await two.say(2, 'Die Zahlen sind schon alle geprüft.', true);
  assert.equal(two.speakers.alone('Dann fehlt nur noch die Bank.'), true);
  assert.equal(two.speakers.several, false);
  await two.advance(15_000);
  assert.equal(two.speakers.alone('Dann fehlt nur noch die Bank.'), false, 'a second voice is known here');
  assert.equal(two.speakers.several, true);
  assert.equal(speakers.several, false, 'the agent\'s voice is no second person');

  const [shared, mouth] = [{}, {}];
  assert.equal(speakers.talking, false);
  speakers.talks(shared, true);
  speakers.talks(mouth, true);
  speakers.talks(shared, false);
  assert.equal(speakers.talking, true, 'the other one still answers');
  speakers.talks(mouth, false);
  assert.equal(speakers.talking, false);
  speakers.talks(shared, true);
  speakers.free();
  assert.equal(speakers.talking, false);
});
