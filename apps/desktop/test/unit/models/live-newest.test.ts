// The newest live model a connection can open (shared/model/live-newest.ts), on the names of 25.12.2026 and on names to come.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newestLive, type LiveConnection } from '../../../src/shared/model/live-newest.ts';
import { talksLive } from '../../../src/shared/model/models-uses.ts';

/** Google's own list (v1beta/openai/models, 25.12.2026): every live name of it and a few others. */
const GOOGLE = [
  'models/gemini-3.5-transcribe-live', 'models/gemini-2.5-flash-native-audio-latest', 'models/gemini-2.5-flash-native-audio-preview-09-2025',
  'models/gemini-2.5-flash-native-audio-preview-12-2025', 'models/gemini-3.1-flash-live-preview', 'models/gemini-3.8-live',
  'models/gemini-3.8-live-extended-thinking', 'models/gemini-4-live', 'models/gemini-robotics-er-2-streaming-preview',
  'models/gemini-3.5-live-translate-preview', 'models/gemini-4-live-translate', 'models/gemini-transcribe-live-1',
  'models/gemini-live-1', 'models/gemini-live-duplex-1', 'models/gemini-embedding-001', 'models/gemini-2.5-flash-preview-tts',
];
/** OpenAI's names from its public model pages and changelog (25.12.2026); no account's list was read. */
const OPENAI = [
  'gpt-4o-realtime-preview', 'gpt-live-1', 'gpt-live-1.1', 'gpt-live-1.2', 'gpt-live-transcribe', 'gpt-realtime', 'gpt-realtime-1.5',
  'gpt-realtime-2', 'gpt-realtime-2.1', 'gpt-realtime-2.1-mini', 'gpt-realtime-2025-08-28', 'gpt-realtime-mini',
  'gpt-realtime-mini-2025-10-06', 'gpt-realtime-mini-2025-12-15', 'gpt-realtime-translate', 'gpt-realtime-whisper', 'gpt-audio-1.5',
];

test('Google over BidiGenerateContent: Gemini Live 1 (16.12.) before Gemini 4 Live (2.12.), no duplex, transcriber or translator', () => {
  assert.deepEqual(newestLive(GOOGLE, 'google-bidi', 'gemini-4-live'), [
    'models/gemini-live-1', 'models/gemini-4-live', 'models/gemini-3.8-live', 'models/gemini-3.1-flash-live-preview',
    'models/gemini-2.5-flash-native-audio-latest', 'models/gemini-2.5-flash-native-audio-preview-12-2025',
    'models/gemini-2.5-flash-native-audio-preview-09-2025', 'models/gemini-3.8-live-extended-thinking',
  ]);
});

test('Google over Live Interactions: only the models of the new numbering, the tested kind first', () => {
  assert.deepEqual(newestLive(GOOGLE, 'google-interactions', 'gemini-live-duplex-1'), ['models/gemini-live-duplex-1', 'models/gemini-live-1']);
  assert.deepEqual(newestLive(GOOGLE, 'google-interactions', 'gemini-live-1'), ['models/gemini-live-1', 'models/gemini-live-duplex-1']);
  assert.deepEqual(newestLive([...GOOGLE, 'models/gemini-live-2', 'models/gemini-live-duplex-2'], 'google-interactions', 'gemini-live-duplex-1'),
    ['models/gemini-live-duplex-2', 'models/gemini-live-duplex-1', 'models/gemini-live-2', 'models/gemini-live-1']);
});

test('OpenAI Realtime and OpenAI Live each get their own models, a mini only behind the plain ones', () => {
  assert.deepEqual(newestLive(OPENAI, 'openai-realtime', 'gpt-realtime-2.1'), [
    'gpt-realtime-2.1', 'gpt-realtime-2', 'gpt-realtime-1.5', 'gpt-realtime', 'gpt-realtime-2025-08-28', 'gpt-4o-realtime-preview',
    'gpt-realtime-2.1-mini', 'gpt-realtime-mini', 'gpt-realtime-mini-2025-12-15', 'gpt-realtime-mini-2025-10-06',
  ]);
  assert.deepEqual(newestLive(OPENAI, 'openai-live', 'gpt-live-1.2'), ['gpt-live-1.2', 'gpt-live-1.1', 'gpt-live-1']);
  assert.equal(newestLive(OPENAI, 'openai-realtime', 'gpt-realtime-2.1-mini')[0], 'gpt-realtime-2.1-mini', 'who tested a mini stays with minis');
});

test('a newer version is first the day the account lists it, and the tested one follows', () => {
  const first = (connection: LiveConnection, tested: string, ...added: string[]) =>
    newestLive([...GOOGLE, ...OPENAI, ...added], connection, tested).slice(0, added.length + 1);
  assert.deepEqual(first('google-bidi', 'gemini-live-1', 'models/gemini-live-2'), ['models/gemini-live-2', 'models/gemini-live-1']);
  assert.deepEqual(first('google-bidi', 'gemini-live-1', 'models/gemini-live-1.5-flash-preview'), ['models/gemini-live-1.5-flash-preview', 'models/gemini-live-1']);
  assert.deepEqual(first('openai-live', 'gpt-live-1.2', 'gpt-live-1.10'), ['gpt-live-1.10', 'gpt-live-1.2']);
  assert.deepEqual(first('openai-realtime', 'gpt-realtime-2.1', 'gpt-realtime-3-mini'), ['gpt-realtime-2.1', 'gpt-realtime-2'], 'a new mini does not replace it');
  assert.deepEqual(first('google-bidi', 'gemini-live-1', 'models/gemini-live-2-preview-11-2027', 'models/gemini-live-2-preview-02-2028', 'models/gemini-live-2'),
    ['models/gemini-live-2', 'models/gemini-live-2-preview-02-2028', 'models/gemini-live-2-preview-11-2027', 'models/gemini-live-1']);
});

test('a snapshot is not a newer version: its date or number does not count, a later one only stands before an earlier one', () => {
  const order = (...listed: string[]) => newestLive(listed, 'google-bidi');
  assert.deepEqual(order('gemini-live-1', 'gemini-live-1.5', 'gemini-live-1-preview-09-25'), ['gemini-live-1.5', 'gemini-live-1', 'gemini-live-1-preview-09-25']);
  assert.deepEqual(order('gemini-live-1', 'gemini-live-1.1', 'gemini-live-1-002'), ['gemini-live-1.1', 'gemini-live-1', 'gemini-live-1-002']);
  assert.deepEqual(order('gemini-live-1-001', 'gemini-live-1-002', 'gemini-live-1'), ['gemini-live-1', 'gemini-live-1-002', 'gemini-live-1-001']);
  assert.deepEqual(order('gemini-live-1-preview-04-17', 'gemini-live-1-preview-09-25'), ['gemini-live-1-preview-09-25', 'gemini-live-1-preview-04-17']);
  for (const snapshot of ['preview-09-25', 'preview-09-2025', 'preview-2026-09-25', 'preview-20260925', 'exp-0925', '002', '12-25', '2026-11', 'preview-09-2025-hd', 'preview-09-25-hd']) {
    assert.deepEqual(order(`gemini-live-1-${snapshot}`, 'gemini-live-1.1'), ['gemini-live-1.1', `gemini-live-1-${snapshot}`]);
    assert.deepEqual(order('gemini-live-9', `gemini-live-10-${snapshot}`), [`gemini-live-10-${snapshot}`, 'gemini-live-9'], 'the version before it stays whole');
  }
  assert.deepEqual(order('gemini-live-1-1', 'gemini-live-1', 'gemini-live-1-2'), ['gemini-live-1-2', 'gemini-live-1-1', 'gemini-live-1'], 'a version with a dash stays one');
});

test('gemini-live-2.5-flash of 2025 is Gemini 2.5: behind gemini-live-1, while a new 2.5 would be first', () => {
  for (const connection of ['google-bidi', 'google-interactions'] as const) {
    assert.deepEqual(newestLive(['gemini-live-2.5-flash-preview', 'gemini-live-1', 'gemini-live-2.5'], connection, 'gemini-live-1'),
      ['gemini-live-2.5', 'gemini-live-1', 'gemini-live-2.5-flash-preview']);
  }
});

test('another kind, by any of its words, does not replace the tested one', () => {
  for (const other of ['mini', 'nano', 'lite', 'thinking']) {
    assert.deepEqual(newestLive([`gemini-live-${other}-2`, 'gemini-live-1'], 'google-bidi', 'gemini-live-1'), ['gemini-live-1', `gemini-live-${other}-2`]);
  }
  assert.deepEqual(newestLive(['gemini-live-duplex-lite-2', 'gemini-live-duplex-1'], 'google-interactions', 'gemini-live-duplex-1'), ['gemini-live-duplex-1', 'gemini-live-duplex-lite-2']);
  assert.deepEqual(newestLive(['gemini-live-duplex-2', 'gemini-live-lite-duplex-1'], 'google-interactions', 'gemini-live-duplex-lite-1')[0], 'gemini-live-lite-duplex-1', 'the order of the words does not matter');
});

test('of two copies of one version the tested one is first', () => {
  assert.deepEqual(newestLive(['gpt-realtime', 'gpt-realtime-2025-08-28'], 'openai-realtime', 'gpt-realtime-2025-08-28'), ['gpt-realtime-2025-08-28', 'gpt-realtime']);
});

test('each model comes once, in the spelling listed first', () => {
  assert.deepEqual(newestLive(['models/gemini-live-1', 'gemini-4-live', 'gemini-live-1', 'gemini-4-live'], 'google-bidi', 'gemini-live-1'), ['models/gemini-live-1', 'gemini-4-live']);
  assert.deepEqual(newestLive(['GPT-Live-1.2', 'gpt-live-1.2', 'gpt-live-1.1'], 'openai-live', 'gpt-live-1.2'), ['GPT-Live-1.2', 'gpt-live-1.1']);
  assert.deepEqual(newestLive(['gpt-live-1.2'], 'openai-live', 'GPT-Live-1.2'), ['gpt-live-1.2'], 'the tested one is not added in another spelling');
});

test('the tested model is always there: alone on an empty list, last when the account does not list it', () => {
  assert.deepEqual(newestLive([], 'google-bidi', 'gemini-4-live'), ['gemini-4-live']);
  assert.deepEqual(newestLive(['gpt-6-luna', 'models/gemini-live-duplex-1'], 'google-bidi', 'gemini-4-live'), ['gemini-4-live']);
  assert.deepEqual(newestLive(['models/gemini-3.8-live'], 'google-bidi', 'gemini-4-live'), ['models/gemini-3.8-live', 'gemini-4-live']);
  assert.deepEqual(newestLive(['house-realtime'], 'openai-realtime'), ['house-realtime'], 'a compatible server has no tested one');
});

test('a name without a number stands behind the numbered ones of the new numbering', () => {
  for (const unknown of ['gemini-live-latest', 'gemini-aurora-live']) {
    assert.deepEqual(newestLive([unknown, 'gemini-4-live', 'gemini-live-1', 'gemini-delivery-2'], 'google-bidi', 'gemini-live-1'), ['gemini-live-1', unknown, 'gemini-4-live']);
  }
});

test('it knows the voices talksLive knows, and leaves out OpenAI\'s live transcriber gpt-realtime-whisper', () => {
  const sorted = (models: string[]) => [...new Set(models)].sort();
  const all = [...GOOGLE, ...OPENAI];
  assert.deepEqual(sorted((['google-bidi', 'google-interactions', 'openai-realtime'] as const).flatMap((connection) => newestLive(all, connection))),
    sorted(all.filter((model) => talksLive({ model }) && model !== 'gpt-realtime-whisper')));
});

test('the list it was given stays as it was', () => {
  const listed = Object.freeze(['gemini-4-live', 'gemini-live-1']);
  newestLive(listed, 'google-bidi', 'gemini-4-live');
  assert.deepEqual(listed, ['gemini-4-live', 'gemini-live-1']);
});
