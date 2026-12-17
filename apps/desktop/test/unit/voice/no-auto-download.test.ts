// 17.12.2026 (CEO): on a PC no local speech model downloads by itself – not at the start of a fresh company, not
// later. A speech-to-text model comes only when the person picks it in Settings or an AI pulls it (voice.pullLocal);
// the call page's turn models come when a call starts (Transcriber.warm → ensureTurn); ensureTagger fetches the
// sound model once, on demand, with its events.
// Owns: these assertions only. Never: the network or the real addon.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Bus } from '../../../src/runtime/bus.ts';
import { AUDIO_TAGGER, type LocalSpeechModel, type LocalSpeechPull } from '../../../src/shared/model/local-speech-models.ts';
import { ensureTagger } from '../../../src/runtime/voice/local/tagger.ts';
import { LocalSpeech } from '../../../src/runtime/voice/local/service.ts';
import { LocalSpeechEngine } from '../../../src/runtime/voice/local/engine.ts';
import { Transcriber } from '../../../src/runtime/voice/transcribe.ts';
import { fakeAddon, installFake, quietLog, tempData } from './local-fixture.ts';

const SERVICES = readFileSync(new URL('../../../src/runtime/compose/services.ts', import.meta.url), 'utf8');

test('a fresh company starts no speech download: the runtime only builds LocalSpeech, nothing pulls at the start', () => {
  assert.match(SERVICES, /new LocalSpeech\(\{ services \}\)/);
  assert.doesNotMatch(SERVICES, /LocalSpeechAuto|\.pull\(|pullLocal\(|ensureTurn\(|ensureTagger\(/, 'no automatic download is wired into the composition root');
});

test('a fresh data folder: LocalSpeech and Transcriber download nothing until asked; a call start fetches only the turn models', async () => {
  const data = tempData();
  const installed: string[] = [];
  const settings = { profile: { language: 'de' }, voice: { localStt: '', vocabulary: [] }, routing: {} };
  const services = { paths: { data: data.dir }, log: quietLog, bus: new Bus(), clock: { now: () => 1 }, settings: { get: () => settings, update: () => settings } } as unknown as RuntimeServices;
  const fake = fakeAddon();
  const engine = new LocalSpeechEngine({ dataDir: () => data.dir, log: quietLog, addon: () => fake.addon });
  const install = async (model: LocalSpeechModel) => { installed.push(model.id); installFake(data.dir, model); };
  try {
    const local = new LocalSpeech({ services: () => services, engine, install, hardware: () => ({ totalRamMb: 16_000, freeRamMb: 8_000, cpuCores: 8 }), systemLocale: () => 'de-AT' });
    new Transcriber({ services: () => services, local });
    assert.ok(local.offers().some((offer) => offer.purpose === 'stt' && offer.recommended && !offer.installed), 'a model would be recommended');
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(installed, [], 'nothing downloaded by itself');
    assert.equal(settings.voice.localStt, '');
  } finally { data.done(); }
});

test('Transcriber.warm (a call starts) asks for the turn models', () => {
  let turns = 0;
  const local = { ensureTurn: async () => { turns += 1; }, warmHearing: async () => undefined };
  new Transcriber({ services: () => { throw new Error('no settings in this stub'); }, local: local as never }).warm();
  assert.equal(turns, 1);
});

test('ensureTagger downloads the sound model once, with auto events, and returns it', async () => {
  const data = tempData();
  const bus = new Bus();
  const events: LocalSpeechPull[] = [];
  bus.on('voice.pull', (event) => { events.push(event); });
  const body = new Uint8Array(16);
  try {
    const s = { paths: { data: data.dir }, bus } as unknown as RuntimeServices;
    installFake(data.dir, AUDIO_TAGGER);
    assert.equal(await ensureTagger(s, { fetch: async () => { throw new Error('no network expected'); } }), AUDIO_TAGGER, 'installed: nothing fetched');
    assert.equal(events.length, 0);
    const empty = tempData();
    try {
      const fresh = { paths: { data: empty.dir }, bus } as unknown as RuntimeServices;
      await assert.rejects(ensureTagger(fresh, { fetch: async () => new Response(body, { status: 200 }) }), /stopped before it finished|damaged/);
      assert.equal(events.at(-1)?.state, 'failed');
      assert.ok(events.every((event) => event.id === AUDIO_TAGGER.id && event.auto === true));
    } finally { empty.done(); }
  } finally { data.done(); }
});
