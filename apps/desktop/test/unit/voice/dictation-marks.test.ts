// Owner 07.11.2026: a listening model gets the chat's last reply and the take's earlier text as context. B-080 F7: the agent's
// legend in its own voice.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MARKS_LEGEND } from '../../../src/shared/voice/marks.ts';
import { dictationPrompt } from '../../../src/runtime/voice/listen-transcribe.ts';

test('dictationPrompt: last reply and words go as data before the request; nothing without context', () => {
  const prompt = dictationPrompt('de', { lastReply: 'Ja, ich habe Zeit.', vocabulary: 'Teydra, Autark' });
  assert.match(prompt, /^Context to recognize names and topics – do not transcribe it/);
  assert.match(prompt, /"""Ja, ich habe Zeit\."""/);
  assert.match(prompt, /Names and terms the person uses \(spelled like this\): Teydra, Autark/);
  assert.match(prompt, /Transcribe this dictation\. The speaker most likely speaks the language with the code "de"/);
  assert.equal(dictationPrompt(undefined, {}), 'Transcribe this dictation.');
  assert.ok(dictationPrompt('de', { lastReply: 'x'.repeat(5_000) }).length < 2_000); // capped
  assert.match(dictationPrompt('de', { before: 'Erster Teil.' }), /^Context to recognize names and topics – do not transcribe it, do not answer it:\nSaid just before in the same recording:\n"""Erster Teil\."""/);
});

test('B-080 F7: the legend an agent reads is one point in its own voice; an unsure word that decides what it does it asks about', () => {
  assert.match(MARKS_LEGEND, /⟦@Name⟧ says who speaks from there on/);
  assert.match(MARKS_LEGEND, /"⟦\/Diktat⟧⟦Diktat⟧" is where the recording stopped and started again/);
  assert.match(MARKS_LEGEND, /⟦Heard: …⟧ is what the model that listened noted beside the words/);
  assert.match(MARKS_LEGEND, /where an unsure word decides what I do – who gets it, how much, which date – I ask, or say how I read it/);
  assert.match(MARKS_LEGEND, /for me alone: I put none of it into anything I write, quote or send\.\)$/);
  assert.doesNotMatch(MARKS_LEGEND, /\byou\b|must/i);
});
