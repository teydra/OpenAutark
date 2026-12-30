// Whatever a hearing model answers, none of its notes reaches the text a person sees, and the spoken words are not lost
// (shared/voice/heard.ts, notes.ts): an answer in the form gives words and notes apart, any other is refused as a whole, so
// the plain service's words stay. Then what a note is tied to: the words it quotes.
// Owns: these assertions only. Never: a model or a page.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asStored, joinHeard, notesOf, readAnswer, readStored } from '../../../src/shared/voice/heard.ts';
import { markedForAgent, type MarkedText } from '../../../src/shared/voice/marks.ts';
import { notesAfter, placesOf } from '../../../src/shared/voice/notes.ts';
import { betterText } from '../../../src/shared/voice/retake-prompt.ts';

const WORDS = 'Ruf Anna am Freitag an.';
const NOTE = '"Anna" 70 %, maybe "Hannah"';
const NOTES = `<notes>${NOTE}\nsounds annoyed</notes>`;

/** What the person sees after the hearing model's answer: its words, or the plain service's when it is refused. */
function shown(answer: string): string {
  const fast = 'ruf anna am freitag an';
  let heard: MarkedText | undefined;
  try { heard = betterText(readAnswer(answer, fast), { lines: [], fast }); } catch { /* refused */ }
  return heard?.text || fast;
}

test('whatever the model answers, no note reaches the visible text and no spoken word is lost', () => {
  const answers = {
    'as asked': `<words>${WORDS}</words>${NOTES}`,
    'notes first': `${NOTES}\n<words>${WORDS}</words>`,
    'the words twice': `<words>${WORDS}</words><words>${WORDS}</words>${NOTES}`,
    'the notes twice': `<words>${WORDS}</words>${NOTES}${NOTES}`,
    'in a code fence': `\`\`\`xml\n<words>${WORDS}</words>\n${NOTES}\n\`\`\``,
    'no tags at all': `${WORDS}\n${NOTE}\nsounds annoyed`,
    'only the notes tagged': `${WORDS}${NOTES}`,
    'only the words tagged': `<words>${WORDS}</words>\n${NOTE}`,
    'only notes': NOTES,
    'cut off in the notes': `<words>${WORDS}</words><notes>${NOTE.slice(0, 12)}`,
    'the words never closed': `<words>${WORDS}${NOTES}`,
    'notes inside the words': `<words>${WORDS} ${NOTES}</words><notes></notes>`,
    'a text around the parts': `Here you go: <words>${WORDS}</words>${NOTES} ${NOTE}`,
    'the old marks': `Ruf ⟦?Anna|70%|Hannah 20%|annoyed⟧ am Freitag an.`,
    'the old marks in the form': `<words>Ruf ⟦?Anna|70%|Hannah 20%|annoyed] am Freitag an.</words><notes></notes>`,
  };
  for (const [name, answer] of Object.entries(answers)) {
    assert.match(shown(answer), /^ruf anna am freitag an\.?$/i, name);
  }
  for (const name of ['as asked', 'notes first', 'the words twice', 'the notes twice', 'in a code fence'] as const) {
    assert.deepEqual(notesOf(readAnswer(answers[name])), [NOTE, 'sounds annoyed'], `${name}: the agent gets the notes`);
  }
  const heard = readAnswer(answers['as asked']);
  assert.equal(markedForAgent(heard.text, heard.marks), `⟦Diktat⟧${WORDS}⟦/Diktat⟧\n⟦Heard: ${NOTE} · sounds annoyed⟧`);
});

test('the pieces of a long dictation: their words one text, their notes together; stored and read again the same', () => {
  const whole = joinHeard([readAnswer(`<words by="Ben">Ruf Anna an.</words><notes>${NOTE}</notes>`), { text: '' }, readAnswer('<words by="Eva">Am Freitag.</words><notes>a radio behind it</notes>')]);
  assert.equal(whole.text, 'Ruf Anna an. Am Freitag.');
  assert.deepEqual(notesOf(whole), [NOTE, 'a radio behind it']);
  assert.deepEqual(whole.marks?.speakers, [{ at: 0, name: 'Ben' }, { at: 13, name: 'Eva' }]);
  assert.deepEqual(readStored(asStored(whole)), whole);
});

test('a note is tied to the words it quotes: where they stand, and when it goes', () => {
  assert.deepEqual(placesOf('In May within budget, in', 'in'), [0, 22], 'words of their own only');
  assert.deepEqual(notesAfter([NOTE, 'annoyed'], WORDS, 'Ruf Eva am Freitag an.'), ['annoyed'], 'the words changed: their note goes');
  assert.deepEqual(notesAfter([NOTE, 'annoyed'], WORDS, 'Bitte ruf Anna an.'), [NOTE, 'annoyed']);
});
