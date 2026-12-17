// The reading voice belongs to the device that speaks it (08.12.2026; src/ui/chat/composer/device-speech.ts): a device
// reads with the voice picked on it, else its default – never with a name from the shared settings, also not one it has.
// A pick is kept on this device and never written to the shared settings.
// Owns: these assertions only. Never: a real speech engine or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const kept = new Map<string, string>();
const spoken: Array<{ voice: { name: string } | null; onend?: () => void }> = [];
const voices = [{ name: 'Tom', lang: 'en-US' }, { name: 'Anna', lang: 'de-DE' }];
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } } });
Object.assign(globalThis, {
  window: { workforce: { connect: () => {} }, addEventListener: () => {} }, // a system voice pick reads on the device, so no runtime is asked
  speechSynthesis: { speak: (utterance: (typeof spoken)[number]) => spoken.push(utterance), cancel: () => {}, getVoices: () => voices },
  SpeechSynthesisUtterance: class { lang = ''; voice = null; text: string; constructor(text: string) { this.text = text; } },
});
const speech = await import('../../../src/ui/chat/composer/device-speech.ts');
const { settings } = await import('../../../src/ui/lib/store.ts');

test('each device reads with its own pick, else its default; the shared settings never name a voice', () => {
  const heard = () => { speech.browserSpeech().speak('Hallo', () => {}); const line = spoken[spoken.length - 1]; line.onend?.(); return line.voice?.name; };

  settings.value = { voice: { ttsVoice: 'Anna' }, profile: { language: 'de' } } as never; // a name from an older version, whoever picked it – this PC has a voice of that name
  assert.equal(speech.readingVoice(), undefined, 'a shared name the PC has is ignored: its default voice');

  speech.pickReadingVoice('Tom');
  assert.equal(heard(), 'Tom', 'the pick made here');
  assert.equal(kept.get('autark.readingVoice'), 'Tom', 'kept on this device');

  speech.pickReadingVoice('');
  assert.equal(kept.get('autark.readingVoice'), '', '"Default" is kept too');
  assert.equal(speech.readingVoice(), undefined, 'back to the default voice');
});