// The one voice choice (shared/model/voice-choice.ts, CEO 17.12.2026): no Auto. Unset, the first ChatGPT plan login sets it to
// ChatGPT; once set – by that default or by hand – adding more engines never changes it. An old "auto" is read as unset;
// an old voice.retake "on" as "auto" (voice/retake.ts).
import assert from 'node:assert/strict';
import test from 'node:test';

import { keepVoiceChoice } from '../../../src/runtime/calls/voice/wiring.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { clock, memoryDb, recordingBus } from '../store/helpers.ts';
import { stickyVoiceEngine } from '../../../src/shared/model/voice-choice.ts';
import type { VoiceEngineId } from '../../../src/shared/model/call-live.ts';

test('unset: ChatGPT once a plan login is there, nothing before', () => {
  assert.equal(stickyVoiceEngine(undefined, []), undefined);
  assert.equal(stickyVoiceEngine(undefined, [{ provider: 'openai' }, { provider: 'google' }]), undefined);
  assert.equal(stickyVoiceEngine(undefined, [{ provider: 'openai' }, { provider: 'codex' }]), 'codex-live');
});

test('set: a pick by hand stays when more engines are added', () => {
  assert.equal(stickyVoiceEngine('gpt-live', [{ provider: 'openai' }, { provider: 'codex' }]), 'gpt-live');
  assert.equal(stickyVoiceEngine('gemini-live', [{ provider: 'codex' }]), 'gemini-live');
  assert.equal(stickyVoiceEngine('codex-live', []), 'codex-live', 'a set choice stays even when its login is gone – the call says why');
});

test('an old "auto" from a file or a phone is read as not picked; a real pick saves', () => {
  const settings = new SettingsStore({ db: memoryDb(), bus: recordingBus().bus, clock: clock(), env: { locale: 'en-US', timezone: 'UTC' } });
  assert.equal(settings.get().voice.engine, undefined, 'no default pick');
  assert.equal(settings.update({ voice: { engine: 'auto' as VoiceEngineId } }).voice.engine, undefined);
  assert.equal(settings.update({ voice: { engine: 'gpt-live' } }).voice.engine, 'gpt-live');
});

test('an old voice.retake "on" (gone 21.12.2026) loads as "auto" and keeps the rest of the voice section', () => {
  const settings = new SettingsStore({ db: memoryDb(), bus: recordingBus().bus, clock: clock(), env: { locale: 'en-US', timezone: 'UTC' } });
  settings.update({ voice: { vocabulary: ['Teydra'] } });
  const voice = settings.update({ voice: { retake: 'on' as 'auto' } }).voice;
  assert.equal(voice.retake, 'auto');
  assert.deepEqual(voice.vocabulary, ['Teydra'], 'the vocabulary stays');
});

function fake(engine: VoiceEngineId | undefined, providers: string[]) {
  const writes: unknown[] = [];
  let voice: { engine?: VoiceEngineId } = engine ? { engine } : {};
  const accounts = providers.map((provider) => ({ provider }));
  const s = {
    settings: { get: () => ({ voice }), update: (patch: { voice: { engine: VoiceEngineId } }) => { writes.push(patch); voice = { ...voice, ...patch.voice }; } },
    accounts: { list: () => accounts },
  } as unknown as Pick<RuntimeServices, 'settings' | 'accounts'>;
  return { s, writes, accounts, engine: () => voice.engine };
}

test('keepVoiceChoice: writes the default once, then never overrides', () => {
  const none = fake(undefined, ['openai']);
  keepVoiceChoice(none.s);
  assert.deepEqual(none.writes, [], 'no plan: nothing written');
  none.accounts.push({ provider: 'codex' });
  keepVoiceChoice(none.s);
  assert.equal(none.engine(), 'codex-live', 'the first plan login sets ChatGPT');
  keepVoiceChoice(none.s);
  assert.equal(none.writes.length, 1, 'written only when it differs');

  const byHand = fake('gpt-live', ['openai']);
  byHand.accounts.push({ provider: 'codex' });
  keepVoiceChoice(byHand.s);
  assert.deepEqual(byHand.writes, [], 'a pick by hand stays');
  assert.equal(byHand.engine(), 'gpt-live');
});
