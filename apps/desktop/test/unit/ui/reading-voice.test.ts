// The reading voice belongs to the device that speaks it (08.12.2026; src/ui/chat/composer/device-speech.ts): a device
// reads with the voice picked on it, else its default – never with a name from the shared settings, also not one it has.
// A pick is kept on this device and never written to the shared settings. A speaker number stays the shared setting's:
// it is the PC's voice, whoever hears it.
// Owns: these assertions only. Never: a real speech engine or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const kept = new Map<string, string>();
const spoken: Array<{ voice: { name: string } | null; onend?: () => void }> = [];
const voices = [{ name: 'Tom', lang: 'en-US' }, { name: 'Anna', lang: 'de-DE' }];
// As the PC's own window (lib/platform.ts reads this on import): the one place a stored name could still be taken for its own.
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } } });
Object.assign(globalThis, {
  window: { workforce: { connect: () => {} }, addEventListener: () => {} }, // a system voice pick reads on the device, so no runtime is asked
  speechSynthesis: { speak: (utterance: (typeof spoken)[number]) => spoken.push(utterance), cancel: () => {}, getVoices: () => voices },
  SpeechSynthesisUtterance: class { lang = ''; voice = null; text: string; constructor(text: string) { this.text = text; } },
});
const speech = await import('../../../src/ui/chat/composer/device-speech.ts');
const { settings } = await import('../../../src/ui/lib/store.ts');

test('each device reads with its own pick, else its default; the shared setting gives only the speaker number', () => {
  const shared = (ttsVoice: string) => { settings.value = { voice: { ttsVoice }, profile: { language: 'de' } } as never; };
  const heard = () => { speech.browserSpeech().speak('Hallo', () => {}); const line = spoken[spoken.length - 1]; line.onend?.(); return line.voice?.name; };

  shared('Anna'); // a name from an older version, whoever picked it – this PC has a voice of that name
  assert.equal(speech.readingVoice(), undefined, 'a shared name the PC has is ignored: its default voice');

  shared('3');
  assert.equal(speech.readingVoice(), '3', 'the speaker of the PC\'s voice applies wherever the PC speaks');

  speech.pickReadingVoice('Tom');
  assert.equal(heard(), 'Tom', 'the pick made here');
  assert.equal(kept.get('autark.readingVoice'), 'Tom', 'kept on this device');
  assert.equal(settings.value?.voice?.ttsVoice, '3', 'the shared settings stay as they were');

  speech.pickReadingVoice('');
  assert.equal(kept.get('autark.readingVoice'), '', '"Default" is kept too');
  assert.equal(speech.readingVoice(), '3', 'back to the PC\'s voice with its speaker');
});
