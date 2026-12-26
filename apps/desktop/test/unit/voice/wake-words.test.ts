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
  for (const other of ['', 'Schreib mir eine Mail', 'Hey, are you there', 'The car is parked', 'Das Auto parkt hier', 'autark', 'Das Haus ist völlig autark.',
    'Hey Alter, was geht?', 'Hey Utah.', 'Hey, the dark side.', 'He got a tart.', 'He will call Thomas', 'Hey, can you call Peter', 'Hey, come join us', 'You know the rest.']) {
    assert.equal(heardWords(other), false, other);
    assert.equal(afterWords(other), other);
  }
});

test('the clips whose words the ear takes or hears say so', () => {
  for (const clip of clips) assert.equal(heardWords(clip.said), clip.end !== '-' && clip.end !== '~', `${clip.file}: ${clip.said}`);
});
