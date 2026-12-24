// B-058 (T7): the words of the local speech model rows
// and the notice band's line (src/ui/settings/speech-models-text.ts) – the row's state rule, the progress in the
// row, the runtime's own download as one band line, and an action this window may not take staying disabled.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUDIO_TAGGER, localSpeechModel, type LocalSpeechOffer, type LocalSpeechPull } from '../../../src/shared/model/local-speech-models.ts';
import { languagesText, pullPercent, speechPullNotice, speechRowView, SPEECH_NOTICE_ID } from '../../../src/ui/settings/speech-models-text.ts';

const FC = localSpeechModel('fastconformer-de-int8')!;
const offer = (extra: Partial<LocalSpeechOffer> = {}): LocalSpeechOffer => ({
  id: FC.id, purpose: 'stt', tier: 'tiny', label: FC.label, publisher: 'NVIDIA', downloadMb: 108, sizeMb: 140, ramMb: 450, languages: ['de'],
  licence: 'CC-BY-4.0', licenceUrl: '', note: '', fit: 'good', recommended: true, installed: false, ...extra,
});
const READY = { ready: true };
const base = { chosen: false } as const;
const pull = (state: LocalSpeechPull['state'], done: number, extra: Partial<LocalSpeechPull> = {}): LocalSpeechPull => ({ id: FC.id, state, done, total: 200, ...extra });

test('languages and progress in words', () => {
  assert.equal(languagesText(['de']), 'German');
  assert.equal(languagesText(['en', 'de', 'es', 'fr']), 'English, German, Spanish, French');
  assert.equal(languagesText(Array.from({ length: 25 }, (_, i) => `x${i}`)), '25 languages');
  assert.equal(languagesText([]), '');
  assert.equal(pullPercent({ done: 84, total: 200 }), 42);
  assert.equal(pullPercent({ done: 5, total: 0 }), 0, 'an unknown total reads 0 %');
  assert.equal(pullPercent({ done: 300, total: 200 }), 100);
});

test('a speech model row: its progress, then "In use"; the hint says what keeps it from working', () => {
  const loading = speechRowView({ ...base, model: FC, offer: offer(), engine: READY, pull: pull('downloading', 84) });
  assert.equal(loading.state, '42 %');
  assert.equal(loading.recommended, true);
  assert.match(loading.hint, /^Downloading 42 % · Dictation/);
  assert.match(speechRowView({ ...base, model: FC, offer: offer(), engine: READY, pull: pull('unpacking', 200) }).hint, /^Unpacking…/);
  const there = speechRowView({ ...base, model: FC, offer: offer({ installed: true }), engine: READY, pull: pull('done', 200) });
  assert.deepEqual([there.state, there.hint], ['', 'Dictation · German · 140 MB on this PC']);
  assert.equal(speechRowView({ ...base, model: FC, offer: offer({ installed: true }), engine: READY, chosen: true }).state, 'In use');
  const failed = speechRowView({ ...base, model: FC, offer: offer(), engine: READY, pull: pull('failed', 10, { error: 'FastConformer German could not be downloaded.' }) });
  assert.match(failed.hint, /^FastConformer German could not be downloaded\./);
  assert.equal(speechRowView({ ...base, model: FC }).hint, 'Dictation · German · 136 MB download', 'the catalog fills the row meanwhile');
  assert.match(speechRowView({ ...base, model: FC, offer: offer({ fit: 'too-big' }), engine: READY }).hint, /^Too big for this PC/);
  const engine = speechRowView({ ...base, model: FC, offer: offer(), engine: { ready: false, error: 'no sherpa' } });
  assert.match(engine.hint, /^Cannot run on this PC · Dictation/);
});

test('the band: the sound recognizer\'s download as one line; a failed one can be dismissed; a click\'s download is not shown', () => {
  const dismissed: string[] = [];
  const dismiss = (id: string) => { dismissed.push(id); };
  const tagger = (state: LocalSpeechPull['state'], done: number, error?: string): LocalSpeechPull => ({ id: AUDIO_TAGGER.id, state, done, total: 200, auto: true, ...(error ? { error } : {}) });
  assert.equal(speechPullNotice([pull('downloading', 84)], 20, dismiss), null, 'a download the person started shows in its row');
  const line = speechPullNotice([tagger('downloading', 84)], 20, dismiss)!;
  assert.deepEqual([line.id, line.tone, line.text, line.priority], [SPEECH_NOTICE_ID, 'info', 'Downloading the sound recognizer · CED Mini 42 %', 20]);
  assert.equal(line.actions, undefined, 'nothing to open: it has no row in Settings');
  assert.equal(speechPullNotice([tagger('done', 200)], 20, dismiss), null, 'done: the line goes');
  const failed = speechPullNotice([tagger('failed', 3, 'No internet connection.')], 20, dismiss)!;
  assert.deepEqual([failed.tone, failed.text], ['warn', 'No internet connection.']);
  assert.equal(failed.detail, 'CED Mini is tried again the next time a sound is to be recognized.', 'on demand, not at the next start');
  failed.onDismiss!();
  assert.deepEqual(dismissed, [AUDIO_TAGGER.id]);
  const both = speechPullNotice([tagger('failed', 3), tagger('unpacking', 200)], 20, dismiss)!;
  assert.equal(both.text, 'Downloading the sound recognizer · CED Mini unpacking…', 'a running download comes before a failed one');
});
