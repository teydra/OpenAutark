// Faces & voices PR B (3.4.24): the ONE voice catalog (shared/model/voice-catalog.ts). A voice offered must play on every route of its
// provider that a company uses: OpenAI – Live (codex-live, gpt-live), the Realtime socket, the speech model of media.speak; Google –
// Gemini Live and Gemini speech. What the company is offered follows its connected accounts; a call on the other provider speaks the
// voice of the same tone. Agent.voice round-trips through the store, and agents.voices tells who has what.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { harness } from '../chat/harness.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { VOICE_CATALOG, catalogVoice, companyVoiceProviders, offeredVoices, speakAs, voiceIds, voiceOn } from '../../../src/shared/model/voice-catalog.ts';
import { LIVE_VOICES, liveVoice } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { mouthVoice } from '../../../src/runtime/calls/voice/voice-setup.ts';
import { OPENAI_VOICES } from '../../../src/runtime/calls/realtime/openai.ts';
import { GEMINI_VOICES } from '../../../src/runtime/calls/realtime/gemini-live.ts';
import { adapterFor } from '../../../src/runtime/calls/realtime/adapters.ts';
import { speechVoice } from '../../../src/runtime/media/providers/openai.ts';
import { register as orgVoice } from '../../../src/runtime/rpc/handlers/org-voice.ts';
import { RESOURCES } from '../store/helpers.ts';
import { peopleRig } from '../people/rig.ts';

const key = (provider: string) => ({ provider, enabled: true });

test('every catalog voice plays on every route of its provider: Live, the Realtime socket and speech (OpenAI); Gemini Live (Google)', () => {
  const openai = adapterFor({ provider: 'openai' })!;
  const google = adapterFor({ provider: 'google' })!;
  for (const entry of VOICE_CATALOG) {
    if (entry.provider === 'openai') {
      assert.ok(LIVE_VOICES.includes(entry.id), `${entry.id} in Live`);
      assert.ok(OPENAI_VOICES.has(entry.id), `${entry.id} on the Realtime socket`);
      assert.equal(liveVoice(entry.id), entry.id);
      assert.equal(openai.voice(entry.id), entry.id);
      assert.equal(speechVoice('openai', entry.id), entry.id, `${entry.id} in speech`);
    } else {
      assert.ok(GEMINI_VOICES.has(entry.id), `${entry.id} in Gemini Live`);
      assert.equal(google.voice(entry.id), entry.id);
    }
  }
});

test('voices only some routes know are not offered: cove (Live only), fable, nova, onyx (speech only)', () => {
  const ids = VOICE_CATALOG.map((entry) => entry.id.toLowerCase());
  for (const name of ['cove', 'fable', 'nova', 'onyx']) assert.ok(!ids.includes(name), name);
  assert.equal(new Set(ids).size, ids.length, 'one entry per voice');
  for (const provider of ['openai', 'google'] as const) {
    const tones = VOICE_CATALOG.filter((entry) => entry.provider === provider).map((entry) => entry.tone);
    assert.ok(tones.includes('low') && tones.includes('high'), `${provider} has both tones`);
    assert.ok(voiceIds(provider).length >= 8, `${provider} has enough voices for a team`);
  }
});

test('the company is offered the voices of its own call routes; with none connected yet, OpenAI\'s', () => {
  assert.deepEqual(companyVoiceProviders([]), ['openai']);
  assert.deepEqual(companyVoiceProviders([key('anthropic'), key('claude')]), ['openai'], 'no call route yet: the default list');
  assert.deepEqual(companyVoiceProviders([key('google')]), ['google']);
  assert.deepEqual(companyVoiceProviders([key('openai'), key('google')]), ['openai', 'google']);
  assert.deepEqual(offeredVoices([key('google')]).map((entry) => entry.id), voiceIds('google'), 'only Google\'s list');
  assert.deepEqual(offeredVoices([key('openai')]).map((entry) => entry.id), voiceIds('openai'));
  assert.deepEqual(offeredVoices([{ provider: 'google', enabled: false }]).map((entry) => entry.provider), voiceIds('openai').map(() => 'openai'), 'a switched-off account is no route');
  assert.ok(offeredVoices([{ provider: 'codex', enabled: true, planVoice: true }]).every((entry) => entry.provider === 'openai'));
  assert.equal(offeredVoices([key('google'), key('openai')]).length, VOICE_CATALOG.length);
});

test('a call on the other provider speaks the voice of the same tone there – the same name, the same voice', () => {
  for (const entry of VOICE_CATALOG) {
    const other = entry.provider === 'openai' ? 'google' : 'openai';
    const there = voiceOn(other, entry.id)!;
    assert.equal(catalogVoice(there)?.provider, other);
    assert.equal(catalogVoice(there)?.tone, entry.tone, `${entry.id} keeps its tone`);
    assert.equal(voiceOn(other, entry.id), there, 'stable');
    assert.equal(voiceOn(entry.provider, entry.id), entry.id, 'its own provider: itself');
  }
  assert.equal(voiceOn('openai', 'nova'), undefined, 'an unknown name is the caller\'s default');
  assert.equal(liveVoice('Charon'), voiceOn('openai', 'Charon'));
  assert.equal(adapterFor({ provider: 'google' })!.voice('marin'), voiceOn('google', 'marin'));
  assert.equal(speechVoice('openai', 'Kore'), voiceOn('openai', 'Kore'));
  assert.ok(LIVE_VOICES.includes(mouthVoice('Puck', 'ag_x', 'cedar')), 'an agent\'s own mouth in Live');
});

test('speakAs: its own name kept, a route\'s extra name kept, another provider\'s voice as the one of its tone, else the route\'s default', () => {
  assert.equal(speakAs('openai', 'marin', { fallback: 'alloy' }), 'marin', 'own name');
  assert.equal(speakAs('openai', '  Marin ', { fallback: 'alloy' }), 'marin', 'trimmed, any case, answered as the catalog spells it');
  assert.equal(speakAs('google', 'kore', { fallback: 'Puck' }), 'Kore', 'Google\'s spelling');
  assert.equal(speakAs('openai', 'Cove', { extra: ['cove'], fallback: 'alloy' }), 'cove', 'a route extra stays on its route');
  assert.equal(speakAs('openai', 'nova', { extra: ['fable', 'nova', 'onyx'], fallback: 'alloy' }), 'nova');
  assert.equal(speakAs('openai', 'nova', { fallback: 'alloy' }), 'alloy', 'the same name on a route without that extra: its default');
  assert.equal(speakAs('google', 'Callirrhoe', { extra: ['Callirrhoe'], fallback: 'Kore' }), 'Callirrhoe', 'answered as the route writes it');
  assert.equal(speakAs('google', 'callirrhoe', { extra: ['Callirrhoe'], fallback: 'Kore' }), 'Callirrhoe');
  for (const entry of VOICE_CATALOG) {
    const other = entry.provider === 'openai' ? 'google' : 'openai';
    assert.equal(speakAs(other, entry.id, { fallback: 'x' }), voiceOn(other, entry.id), `${entry.id} on the other provider: the voice of its tone`);
    assert.equal(catalogVoice(speakAs(other, entry.id, { fallback: 'x' }))?.tone, entry.tone);
  }
  assert.equal(speakAs('openai', 'Zzz', { fallback: 'alloy' }), 'alloy', 'an unknown name: the default');
  assert.equal(speakAs('openai', '3', { extra: ['cove'], fallback: 'cove' }), 'cove', 'a speaker number: the default');
  assert.equal(speakAs('openai', undefined, { fallback: 'alloy' }), 'alloy');
  assert.equal(speakAs('openai', '   ', { fallback: 'alloy' }), 'alloy');
  assert.equal(speakAs('openai', undefined, { extra: ['cove'] }), undefined, 'no default given: the caller picks its own');
  assert.equal(speakAs('openai', 'Zzz'), undefined);
  assert.equal(speakAs('openai', 'Kore'), voiceOn('openai', 'Kore'));
});

test('Agent.voice round-trips: update sets it, a new Org reads it back, {} restores the default', () => {
  const h = harness();
  const make = () => new Org({ db: h.db, bus: h.bus, clock: h.clock, templatesDir: path.join(RESOURCES, 'agents') });
  const org = make();
  const manager = org.ensureSeed()!;
  const dev = org.create({ name: 'Dev', role: 'Developer', managerId: manager.id, createdBy: manager.id });
  assert.equal(org.get(dev.id)!.voice, undefined, 'a new agent has none: it picks its own');
  org.update(dev.id, { voice: { name: 'marin', speed: 1.1 } });
  assert.deepEqual(make().get(dev.id)!.voice, { name: 'marin', speed: 1.1 });
  org.update(dev.id, { voice: { name: 'Kore' } });
  assert.deepEqual(make().get(dev.id)!.voice, { name: 'Kore' });
  org.update(dev.id, { voice: {} });
  assert.equal(make().get(dev.id)!.voice, undefined);
});

test('agents.voices lists what the company\'s calls can speak with who has each; agents.voiceSample refuses a name that is not on the list', async (t) => {
  const r = peopleRig({ modules: [orgVoice] });
  t.after(() => r.cleanup());
  const services = r.services as unknown as { accounts: { list(): unknown[] } };
  services.accounts = { list: () => [{ provider: 'google', enabled: true }] };
  r.org.update('ag_research', { voice: { name: 'Charon' } });
  r.org.update('ag_manager', { voice: { name: 'marin' } }); // OpenAI's: on a Google company it speaks as the voice of its tone there
  const voices = await r.owner.call<Array<{ id: string; provider: string; tone: string; takenBy: string[] }>>('agents.voices');
  assert.deepEqual(voices.map((entry) => entry.id), voiceIds('google'), 'only the company\'s provider');
  assert.deepEqual(voices.find((entry) => entry.id === 'Charon')!.takenBy, ['Research']);
  assert.deepEqual(voices.find((entry) => entry.id === voiceOn('google', 'marin'))!.takenBy, ['Manager']);
  assert.deepEqual(voices.filter((entry) => entry.takenBy.length).map((entry) => entry.id).sort(), ['Charon', voiceOn('google', 'marin')!].sort());
  assert.match((await r.owner.request('agents.voiceSample', { voice: 'nova' })).error?.message ?? '', /not on the list/);
});

test('agents.voiceSample with only a ChatGPT plan (no OpenAI or Gemini key) names the fix: add a key', async (t) => {
  const r = peopleRig({ modules: [orgVoice] });
  t.after(() => r.cleanup());
  const services = r.services as unknown as { accounts: { list(): unknown[] } };
  services.accounts = { list: () => [{ provider: 'codex', enabled: true, planVoice: true }] };
  const said = (await r.owner.request('agents.voiceSample', { voice: 'marin' })).error?.message ?? '';
  assert.match(said, /Add an OpenAI or Gemini key to play a sample/);
});
