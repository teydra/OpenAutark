// The PC's text check for "Hey Autark" (src/shared/voice/wake-words.ts), with the phone's cases (WakeWordTest.java): the
// words leave the text in the spellings recognizers write, and nothing else does.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterWords, heardWords } from '../../../src/shared/voice/wake-words.ts';
import { clips } from './hey-clips.ts';

test('the words go, whatever a recognizer made of them', () => {
  for (const words of ['Hey Autark', 'hey autark,', 'Hey, Autark!', 'Hey Autarch', 'hey auto ark', 'Hi Autark.', 'Hej autark', 'heyautark', 'Hey Autarq',
    'hey Autárk', 'Hey OTAK', 'Hey, Otalk.', 'Hey Otark –', 'Hey out arc', 'Hey Mark', 'Autark,', 'Hallo Autark']) {
    assert.equal(afterWords(words), '', words);
    assert.equal(afterWords(`${words} schreib mir eine Mail`), 'Schreib mir eine Mail', words);
  }
  for (const words of ['Hei Autak.', 'Hei au Tag,', 'Hei au Tark.', 'Ei autak,', 'Hei Autac,', 'Hei audac,', 'Herr Auta,', 'Herr Autaki']) {
    assert.equal(afterWords(`${words} wie wird das Wetter morgen?`), 'Wie wird das Wetter morgen?', words);
  }
  assert.equal(afterWords('Okay. Hey Autark, schreib Mama'), 'Schreib Mama');
  assert.equal(afterWords('Ähm, hey Autark schreib Mama'), 'Schreib Mama');
  assert.equal(afterWords('Hey Autark, "quote" this'), '"quote" this');
});

test('other sentences stay as they are and are not the words', () => {
  for (const other of ['', 'Schreib mir eine Mail', 'Hey, are you there', 'The car is parked', 'Das Auto parkt hier', 'Das Haus ist völlig autark.',
    'He told me about it', 'Ich habe heute keine Zeit', 'Er hat ein Auto gekauft', 'Und dann sagte er, ja', 'Hey, other people do that', 'Eh, oder wir gehen',
    'Hey there, come in', 'Hey, order the pizza', 'Herr Otto kommt', 'Hey doctor', 'He told her', 'Hi Walter', 'Hey Peter', 'He ordered it']) {
    assert.equal(heardWords(other), false, other);
    assert.equal(afterWords(other), other);
  }
});

// As the phone's WordEarTest: a clip marked - is refused by the net alone (the text check would take a bare "autark").
test('the clips with the words pass the text check, the one the net takes by mistake does not', () => {
  for (const clip of clips) if (clip.end !== '-') assert.equal(heardWords(clip.said), clip.end !== '~', `${clip.file}: ${clip.said}`);
});
