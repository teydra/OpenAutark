// B-047 D14 catalog and fit (src/shared/model/local-speech-models.ts). The settings that hold the choice
// (voice.localStt) are the settings tests' part.
// Owns: these assertions only. Never: downloads or the native addon.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUDIO_TAGGER, fitLocalSpeech, localSpeechIds, localSpeechModel, LOCAL_SPEECH_MODELS, ORT_WASM_FILES, SILERO_VAD, SMART_TURN, turnFile } from '../../../src/shared/model/local-speech-models.ts';

test('the catalog: unique ids, pinned HTTPS revisions with SHA-256, German in every model, licences', () => {
  const all = [...LOCAL_SPEECH_MODELS, SILERO_VAD, SMART_TURN, AUDIO_TAGGER];
  assert.equal(new Set(all.map((model) => model.id)).size, all.length);
  for (const model of all) {
    assert.deepEqual(model.download.parts.map((part) => part.file), model.files);
    assert.equal(new Set(model.files).size, model.files.length);
    assert.equal(model.download.parts.reduce((n, part) => n + part.bytes, 0), model.download.bytes);
    for (const part of model.download.parts) {
      assert.match(part.url, /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/[0-9a-f]{40}\/[\w.-]+$/, model.id);
      assert.ok(part.url.endsWith('/' + part.file));
      assert.match(part.sha256, /^[0-9a-f]{64}$/, model.id);
      assert.ok(part.bytes > 0);
    }
    assert.ok(model.download.bytes > 100_000, model.id);
    assert.ok(model.licence && model.licenceUrl.startsWith('https://'), model.id);
    assert.ok(model.files.length > 0 && model.ramMb > 0 && model.sizeMb > 0, model.id);
  }
  for (const model of LOCAL_SPEECH_MODELS) assert.ok(model.languages.includes('de'), `${model.id} speaks German`);
  for (const model of LOCAL_SPEECH_MODELS.filter((entry) => entry.id !== 'fastconformer-de-int8')) assert.ok(model.languages.includes('en'), `${model.id} speaks English`);
  assert.ok(!all.some((model) => /whisper/i.test(model.id)), 'no Whisper (slower than real time here)');
  assert.deepEqual(localSpeechIds('stt'), ['fastconformer-de-int8', 'canary-180m-flash-int8', 'parakeet-tdt-0.6b-v3-int8']);
  const german = localSpeechModel('fastconformer-de-int8', 'stt')!;
  assert.deepEqual([german.kind, german.download.bytes, german.download.earlier], ['nemo-transducer', 136_488_746, ['73b3cce9f94a19fc04bc54b55abd576b622e3925a84ddd554a95e5984bc11677']]);
  assert.deepEqual(german.files, ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt']);
  assert.equal(localSpeechModel('silero-vad')?.purpose, 'vad');
  const parakeet = localSpeechModel('parakeet-tdt-0.6b-v3-int8', 'stt')!.download;
  assert.deepEqual([parakeet.bytes, parakeet.earlier], [671_607_391, ['a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1', '5793d0fd397c5778d2cf2126994d58e9d56b1be7c04d13c7a15bb1b4eafb16bf']]);
});

const pc = (totalRamMb: number, freeRamMb: number, cpuCores: number) => ({ totalRamMb, freeRamMb, cpuCores });
const picked = (rows: ReturnType<typeof fitLocalSpeech>, purpose: 'stt') => rows.filter((row) => row.purpose === purpose && row.recommended).map((row) => row.id);

test('fit (B-058 G2): the 7.9 GB reference PC gets FastConformer for German and Canary for English; the measured model beats a bigger tier', () => {
  const reference = fitLocalSpeech(pc(7_916, 700, 8), 'de');
  assert.deepEqual(picked(reference, 'stt'), ['fastconformer-de-int8']);
  assert.equal(reference.find((row) => row.id === 'parakeet-tdt-0.6b-v3-int8')?.fit, 'tight');
  assert.deepEqual(picked(fitLocalSpeech(pc(7_916, 700, 8), 'en-GB'), 'stt'), ['canary-180m-flash-int8']);
  assert.deepEqual(picked(fitLocalSpeech(pc(7_916, 700, 8), 'fr'), 'stt'), ['canary-180m-flash-int8'], 'only Canary of the tiny ones speaks French');
  const roomy = fitLocalSpeech(pc(32_768, 20_000, 16), 'de');
  assert.deepEqual(picked(roomy, 'stt'), ['fastconformer-de-int8'], 'measured best for German, even where Parakeet fits');
  assert.deepEqual(picked(fitLocalSpeech(pc(32_768, 20_000, 16), 'it'), 'stt'), ['parakeet-tdt-0.6b-v3-int8']);
  assert.deepEqual(picked(fitLocalSpeech(pc(32_768, 20_000, 2), 'it'), 'stt'), ['parakeet-tdt-0.6b-v3-int8'], 'tight but the only one that speaks Italian');
  assert.deepEqual(picked(fitLocalSpeech(pc(7_916, 700, 8), 'ja'), 'stt'), ['canary-180m-flash-int8'], 'nobody speaks Japanese: the tiny model with the most languages');
  const tiny = fitLocalSpeech(pc(4_096, 1_000, 2), 'de');
  assert.ok(tiny.every((row) => row.fit === 'too-big' && !row.recommended), 'nothing fits a 4 GB PC');
});

test('fit: a language the tiny models lack recommends the model that speaks it; rows keep the catalog order', () => {
  const italian = fitLocalSpeech(pc(8_192, 1_700, 8), 'it-IT');
  assert.deepEqual(picked(italian, 'stt'), ['parakeet-tdt-0.6b-v3-int8'], 'no tiny model has Italian, Parakeet fits tight and speaks it');
  const rows = fitLocalSpeech(pc(8_192, 1_700, 8), 'de', (id) => id === 'canary-180m-flash-int8');
  assert.deepEqual(rows.filter((row) => row.installed).map((row) => row.id), ['canary-180m-flash-int8']);
  assert.deepEqual(rows.map((row) => row.downloadMb), [136, 207, 672]);
});

test('B-082: Smart Turn v3.2 is pinned (Hugging Face revision, SHA-256, size), fetched with the VAD, never listed or chosen; turn files by fixed name', () => {
  assert.match(SMART_TURN.download.parts[0].url, /^https:\/\/huggingface\.co\/pipecat-ai\/smart-turn-v3\/resolve\/[0-9a-f]{40}\/smart-turn-v3\.2-cpu\.onnx$/);
  assert.equal(SMART_TURN.download.parts[0].sha256, '2bb026316b14a660486a75b1733cd3fbab8c2fd0314dc9af7be49f8cca967e4f');
  assert.equal(SMART_TURN.download.bytes, 8_679_182);
  assert.deepEqual([SMART_TURN.download.parts[0].file, SMART_TURN.files], ['smart-turn-v3.2-cpu.onnx', ['smart-turn-v3.2-cpu.onnx']]);
  assert.equal(SMART_TURN.licence, 'BSD-2-Clause');
  assert.equal(localSpeechModel(SMART_TURN.id), SMART_TURN);
  assert.equal(localSpeechModel(SMART_TURN.id, 'stt'), undefined);
  assert.ok(!LOCAL_SPEECH_MODELS.includes(SMART_TURN) && !localSpeechIds('stt').includes(SMART_TURN.id));
  assert.deepEqual(turnFile('silero_vad.onnx'), { model: SILERO_VAD });
  assert.deepEqual(turnFile('smart-turn-v3.2-cpu.onnx'), { model: SMART_TURN });
  for (const name of ORT_WASM_FILES) assert.deepEqual(turnFile(name), { ort: name });
  for (const name of ['', 'ort.node.min.js', '../silero_vad.onnx', 'silero-vad/silero_vad.onnx', 'model_int8.onnx']) assert.equal(turnFile(name), undefined, name);
});
