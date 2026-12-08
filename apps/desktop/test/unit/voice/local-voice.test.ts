// B-047 D14 the PC's local voice in a page's speech output (src/ui/chat/composer/device-speech.ts):
// sentences split for voice.speak (short pieces joined, long ones cut at a space), the next sentence asked
// while the current one plays, the line ends once after its last sentence, a failed call or playback hands
// the rest of the line to speechSynthesis, a cut line asks and plays nothing more, and without a local
// voice everything stays with speechSynthesis (regression: German answers were read by robotic Windows
// voices even with a neural voice on the PC). VOICE 19.11.2026: a sentence later than LATE_MS after it is due hands the
// rest of the line to the device's voice at once (the call never stalls on a slow link), a refused call rests the PC's
// voice for REST_MS, and only a system voice picked by name keeps the device's voice (no local voice chosen is no opt-out).
// Owns: these assertions only. Never: real audio or a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DeviceSpeech, LATE_MS, localVoiceEngine, MAX_SENTENCE, sentences, systemVoicePicked, type LocalVoiceDeps, type SpeechEngine } from '../../../src/ui/chat/composer/device-speech.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function harness(options: { active?: boolean; failAt?: number; playFails?: boolean } = {}) {
  const asked: string[] = [];
  const playing: Array<{ ended: () => void; stopped: boolean }> = [];
  const fallback: string[] = [];
  let fallbackEnd: (() => void) | undefined;
  let fallbackStops = 0;
  const synthesis: SpeechEngine = { play: (text, _reading, ended) => { fallback.push(text); fallbackEnd = ended; }, stop: () => { fallbackStops++; } };
  const deps: LocalVoiceDeps = {
    active: () => options.active ?? true,
    speak: async ({ text }) => {
      asked.push(text);
      if (options.failAt !== undefined && asked.length - 1 === options.failAt) throw new Error('busy');
      return { audio: Buffer.from([0, 0, 255, 127]).toString('base64'), sampleRate: 44_100, durationMs: 1 };
    },
    play: async (_samples, _rate, ended) => {
      if (options.playFails) throw new Error('audio output is not allowed yet');
      const entry = { ended, stopped: false };
      playing.push(entry);
      return () => { entry.stopped = true; };
    },
  };
  const engine = localVoiceEngine(deps, synthesis);
  return { engine, asked, playing, fallback, fallbackEnd: () => fallbackEnd?.(), fallbackStops: () => fallbackStops };
}

test('sentences: split after . ! ? and line breaks, short pieces join, long ones are cut at a space', () => {
  assert.deepEqual(sentences('Hallo Gerd, wie geht es dir heute? Mir geht es gut. Ja.\nDas Meeting ist um 14 Uhr.'),
    ['Hallo Gerd, wie geht es dir heute?', 'Mir geht es gut. Ja. Das Meeting ist um 14 Uhr.']);
  assert.deepEqual(sentences('Ok.'), ['Ok.']);
  const long = sentences(`${'wort '.repeat(150)}ende.`);
  assert.ok(long.length >= 2 && long.every((piece) => piece.length <= MAX_SENTENCE && !piece.startsWith(' ')));
});

test('sentence by sentence: the next one is asked while one plays; the line ends once after the last', async () => {
  const h = harness();
  let ended = 0;
  h.engine.play('Das ist der erste Satz für den Test. Das ist der zweite Satz für den Test. Das ist der dritte Satz für den Test.', { language: 'de-DE' }, () => { ended++; });
  await tick(); await tick();
  assert.equal(h.playing.length, 1);
  assert.deepEqual(h.asked, ['Das ist der erste Satz für den Test.', 'Das ist der zweite Satz für den Test.'], 'the second is asked while the first plays');
  h.playing[0].ended();
  await tick(); await tick();
  assert.equal(h.playing.length, 2);
  assert.equal(h.asked.length, 3);
  h.playing[1].ended();
  await tick(); await tick();
  h.playing[2].ended();
  await tick();
  assert.equal(ended, 1);
  assert.deepEqual(h.fallback, []);
});

test('a failed call hands the rest of the line to speechSynthesis; so does audio that cannot play', async () => {
  const h = harness({ failAt: 1 });
  let ended = 0;
  h.engine.play('Das ist der erste Satz für den Test. Das ist der zweite Satz für den Test. Das ist der dritte Satz für den Test.', {}, () => { ended++; });
  await tick(); await tick();
  h.playing[0].ended();
  await tick(); await tick();
  assert.deepEqual(h.fallback, ['Das ist der zweite Satz für den Test. Das ist der dritte Satz für den Test.']);
  h.fallbackEnd();
  assert.equal(ended, 1);
  const muted = harness({ playFails: true });
  muted.engine.play('Ein ganzer Satz für den Test.', {}, () => {});
  await tick(); await tick();
  assert.deepEqual(muted.fallback, ['Ein ganzer Satz für den Test.']);
});

test('a cut line stops its audio and asks for nothing more; the queue moves on', async () => {
  const h = harness();
  const speech = new DeviceSpeech(h.engine);
  const reader = speech.channel();
  const done: string[] = [];
  reader.speak('Das ist der erste Satz für den Test. Das ist der zweite Satz für den Test. Das ist der dritte Satz für den Test.', () => done.push('first'));
  await tick(); await tick();
  reader.cancel();
  assert.equal(h.playing[0].stopped, true);
  const asked = h.asked.length;
  h.playing[0].ended();
  await tick(); await tick();
  assert.equal(h.asked.length, asked, 'nothing more after the cut');
  assert.deepEqual(done, [], 'a cancelled line never reports done');
  assert.equal(speech.speaking(), false);
});

test("the audio output is opened in the reader's own call, before voice.speak is awaited (review fix: a phone's tap was over)", () => {
  const order: string[] = [];
  const synthesis: SpeechEngine = { play: () => order.push('fallback'), stop: () => {} };
  const engine = localVoiceEngine({
    active: () => true,
    prepare: () => order.push('prepare'),
    speak: async () => { order.push('speak'); return { audio: '', sampleRate: 0, durationMs: 0 }; },
    play: async () => () => {},
  }, synthesis);
  engine.play('Ein ganzer Satz für den Test.', {}, () => {});
  assert.deepEqual(order, ['prepare', 'speak'], 'prepared synchronously, first');
  const idle = localVoiceEngine({ active: () => false, prepare: () => order.push('idle-prepare'), speak: async () => ({ audio: '', sampleRate: 0, durationMs: 0 }), play: async () => () => {} }, synthesis);
  idle.play('Hallo.', {}, () => {});
  assert.ok(!order.includes('idle-prepare'), 'no output opened without a local voice');
});

test('without a local voice every line stays with speechSynthesis', async () => {
  const h = harness({ active: false });
  let ended = 0;
  h.engine.play('Hallo.', {}, () => { ended++; });
  assert.deepEqual(h.fallback, ['Hallo.']);
  assert.deepEqual(h.asked, []);
  h.fallbackEnd();
  assert.equal(ended, 1);
  h.engine.stop();
  assert.equal(h.fallbackStops(), 1);
});

test('VOICE: a sentence later than LATE_MS after it is due goes to the device voice with the rest of its line; the next line asks the PC again', async () => {
  assert.equal(LATE_MS, 1_500);
  const asked: string[] = [];
  const fallback: string[] = [];
  let answer!: () => void;
  const engine = localVoiceEngine({
    active: () => true,
    speak: ({ text }) => { asked.push(text); return new Promise((resolve) => { answer = () => resolve({ audio: Buffer.from([0, 0]).toString('base64'), sampleRate: 24_000, durationMs: 1 }); }); },
    play: async (_samples, _rate, ended) => { setTimeout(ended, 0); return () => {}; },
  }, { play: (text, _reading, ended) => { fallback.push(text); ended(); }, stop: () => {} }, { lateMs: 20 });
  let ended = 0;
  engine.play('Hallo.', {}, () => { ended++; }); // 3.1.96: the voice answers once – it is warm from then on
  answer();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(ended, 1);
  engine.play('Das ist der erste Satz für den Test. Das ist der zweite Satz für den Test.', {}, () => { ended++; });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(fallback, ['Das ist der erste Satz für den Test. Das ist der zweite Satz für den Test.'], 'the whole line, at once');
  assert.equal(ended, 2);
  answer(); // the PC's late sentence is dropped
  await tick();
  engine.play('Kurz.', {}, () => { ended++; });
  assert.equal(asked.at(-1), 'Kurz.', 'a late line rests nothing: the next one asks the PC');
  answer();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(ended, 3);
  assert.equal(fallback.length, 1, 'read by the PC in time');
});

/** 3.1.96: a PC voice answered by hand (`answer` the newest ask), a clock, and a device voice that has voices only when `voices` says. */
function slowVoice(options: { voices: () => boolean }) {
  let clock = 0;
  const asked: string[] = [];
  const answers: Array<(ok: boolean) => void> = [];
  const played: number[] = [];
  const fallback: string[] = [];
  const heard: boolean[] = [];
  let voicesChanged: (() => void) | undefined;
  const engine = localVoiceEngine({
    active: () => true,
    now: () => clock,
    heard: (spoken) => { heard.push(spoken); },
    speak: ({ text }) => { asked.push(text); return new Promise((resolve, reject) => { answers.push((ok) => (ok ? resolve({ audio: Buffer.from([0, 0]).toString('base64'), sampleRate: 24_000, durationMs: 1 }) : reject(new Error('No local voice is downloaded on this PC')))); }); },
    play: async (samples, _rate, ended) => { played.push(samples.length); setTimeout(ended, 0); return () => {}; },
  }, {
    play: (text, _reading, ended) => { fallback.push(text); ended(); },
    stop: () => {},
    canSpeak: options.voices,
    onVoices: (listener) => { voicesChanged = listener; return () => { if (voicesChanged === listener) voicesChanged = undefined; }; },
  }, { lateMs: 20, restMs: 60_000 });
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  return { engine, asked, played, fallback, heard, wait, answer: (ok = true) => answers.at(-1)!(ok), advance: (ms: number) => { clock += ms; }, voicesChanged: () => voicesChanged?.() };
}

test('3.1.96 (Sara, mute calls): with no system voice a slow PC voice is waited for – never handed to a voice that cannot speak', async () => {
  const s = slowVoice({ voices: () => false });
  let ended = 0;
  s.engine.play('Hallo.', {}, () => { ended++; }); // warm it first: the late rule would apply to a warm voice
  s.answer();
  await s.wait(10);
  s.engine.play('Das ist ein langer Satz unter Last.', {}, () => { ended++; });
  await s.wait(60); // three times LATE_MS: the voice is still busy
  assert.deepEqual(s.fallback, [], 'no hand-over to speechSynthesis without voices (it fails at once: synthesis-failed)');
  assert.equal(ended, 1, 'the line still waits');
  s.answer();
  await s.wait(10);
  assert.deepEqual([s.played.length, ended], [2, 2], 'the PC voice read it, late but heard');
  assert.ok(!s.heard.includes(false), 'no "cannot speak" notice for a slow voice');
});

test('3.1.96: system voices that load late (voiceschanged) take over a late sentence then; a cold voice is always waited for', async () => {
  let voices = false;
  const s = slowVoice({ voices: () => voices });
  let ended = 0;
  s.engine.play('Erster Satz nach dem Laden.', {}, () => { ended++; });
  voices = true;
  await s.wait(60);
  assert.deepEqual(s.fallback, [], 'cold: the model loads with this sentence – no device voice for it even where one exists');
  s.answer();
  await s.wait(10);
  assert.equal(ended, 1);
  voices = false;
  s.engine.play('Zweiter Satz, der zu spät kommt.', {}, () => { ended++; });
  await s.wait(40);
  assert.deepEqual(s.fallback, [], 'warm and late, but no voice here yet');
  voices = true;
  s.voicesChanged();
  await s.wait(5);
  assert.deepEqual(s.fallback, ['Zweiter Satz, der zu spät kommt.'], 'the voices came: the late sentence goes to them at once');
  assert.equal(ended, 2);
  s.advance(5 * 60_000 + 1); // unused 5 min: the runtime unloaded the model – cold again
  s.engine.play('Dritter Satz nach langer Pause.', {}, () => { ended++; });
  await s.wait(60);
  assert.equal(s.fallback.length, 1, 'cold again: waited for');
  s.answer();
  await s.wait(10);
  assert.equal(ended, 3);
});

test('3.1.96: a line no voice here can read ends at once and says so (heard false) – no rest, the next line asks the PC again; a heard line clears it', async () => {
  const s = slowVoice({ voices: () => false });
  let ended = 0;
  s.engine.play('Das kann niemand vorlesen.', {}, () => { ended++; });
  s.answer(false); // refused: no voice on the PC yet
  await s.wait(5);
  assert.deepEqual([ended, s.fallback, s.heard], [1, [], [false]], 'ended unread, nothing handed to a mute voice');
  s.engine.play('Jetzt geht es wieder.', {}, () => { ended++; });
  assert.equal(s.asked.at(-1), 'Jetzt geht es wieder.', 'no rest without a device voice: the PC is asked again');
  s.answer();
  await s.wait(10);
  assert.deepEqual([ended, s.heard], [2, [false, true]], 'read aloud: the notice goes');
});

test('VOICE: a refused call rests the PC voice for restMs – those lines go straight to the device voice', async () => {
  let clock = 0;
  let refuse = true;
  const asked: string[] = [];
  const fallback: string[] = [];
  const engine = localVoiceEngine({
    active: () => true,
    now: () => clock,
    speak: async ({ text }) => { asked.push(text); if (refuse) throw new Error('No local voice is downloaded on this PC'); return { audio: '', sampleRate: 0, durationMs: 0 }; },
    play: async () => () => {},
  }, { play: (text, _reading, ended) => { fallback.push(text); ended(); }, stop: () => {} }, { restMs: 60_000 });
  engine.play('Erster Satz für den Test hier.', {}, () => {});
  await tick(); await tick();
  assert.deepEqual(fallback, ['Erster Satz für den Test hier.']);
  clock = 59_000;
  engine.play('Zweiter Satz für den Test hier.', {}, () => {});
  assert.deepEqual(asked, ['Erster Satz für den Test hier.'], 'resting: no round trip to the PC');
  assert.equal(fallback.length, 2);
  clock = 60_001;
  refuse = false;
  engine.play('Dritter Satz für den Test hier.', {}, () => {});
  assert.equal(asked.at(-1), 'Dritter Satz für den Test hier.', 'after the rest the PC is asked again');
});

test('VOICE: only a system voice picked by name keeps the device voice; a speaker number or nothing reads with the PC', () => {
  assert.equal(systemVoicePicked('Microsoft Katja - German (Germany)'), true);
  assert.equal(systemVoicePicked('3'), false);
  assert.equal(systemVoicePicked(''), false);
  assert.equal(systemVoicePicked(null), false);
  assert.equal(systemVoicePicked(undefined), false);
});

// Free voice (08.12.2026): the voice makes a piece about as slowly as it says it, so a long sentence asked whole was
// seconds of silence, each next line was only asked after the one before had played, and the model loaded at the first.
test('a long sentence is asked clause by clause; no word is lost and no piece is a scrap', () => {
  const line = 'Für einen Apfelstrudel brauchst du Mehl, ein Ei, etwas Öl und lauwarmes Wasser für den Teig, dazu säuerliche Äpfel, Zucker, Zimt, Rosinen, Semmelbrösel und reichlich Butter zum Bestreichen.';
  const pieces = sentences(line);
  assert.ok(pieces.length >= 2, 'asked in parts');
  assert.equal(pieces.join(' '), line);
  assert.ok(pieces.every((piece) => piece.length >= 24 && piece.length <= 115));
});

test('a line still waiting is made ahead and asked once; a voice that is cold is warmed when a call starts', async () => {
  const h = harness();
  h.engine.warm!({});
  assert.deepEqual(h.asked, ['Ok.'], 'the model loads before the first answer');
  assert.equal(h.playing.length, 0, 'nothing of it is played');
  h.engine.play('Das ist der erste Satz für den Test.', {}, () => {});
  h.engine.ahead!('Das ist der zweite Satz für den Test.', {});
  assert.deepEqual(h.asked.slice(1), ['Das ist der erste Satz für den Test.', 'Das ist der zweite Satz für den Test.']);
  await tick(); await tick();
  h.playing[0].ended();
  await tick();
  h.engine.play('Das ist der zweite Satz für den Test.', {}, () => {});
  await tick(); await tick();
  assert.equal(h.asked.length, 3, 'what was made ahead is not asked again');
  assert.equal(h.playing.length, 2);
  h.engine.warm!({});
  assert.equal(h.asked.length, 3, 'a warm voice needs no warming');
});

test('warming and making ahead say nothing when they fail: the line asks again at its turn', async () => {
  const h = harness({ failAt: 0 });
  h.engine.ahead!('Das ist der zweite Satz für den Test.', {});
  await tick();
  h.engine.play('Das ist der zweite Satz für den Test.', {}, () => {});
  await tick(); await tick();
  assert.equal(h.asked.length, 2);
  assert.deepEqual(h.fallback, []);
  assert.equal(h.playing.length, 1);
});

test('making ahead waits until the line being read has asked all its own sentences: the PC makes one at a time', async () => {
  const h = harness();
  h.engine.play('Das ist der erste Satz für den Test. Das ist der zweite Satz für den Test.', {}, () => {});
  h.engine.ahead!('Das ist die nächste Zeile für den Test.', {});
  assert.deepEqual(h.asked, ['Das ist der erste Satz für den Test.']);
  await tick(); await tick();
  assert.deepEqual(h.asked.slice(1), ['Das ist der zweite Satz für den Test.', 'Das ist die nächste Zeile für den Test.']);
});
