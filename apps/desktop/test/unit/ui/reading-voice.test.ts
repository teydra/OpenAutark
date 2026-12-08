// The reading voice belongs to the device that speaks it (08.12.2026; src/ui/chat/composer/device-speech.ts): a phone
// never reads with the voice another device picked, a pick is kept on this device and never written to the shared
// settings, and the PC's own window keeps the voice stored there before until something is picked on it. A speaker
// number stays the shared setting's: it is the PC's voice, whoever hears it.
// Owns: these assertions only. Never: a real speech engine or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as speech from '../../../src/ui/chat/composer/device-speech.ts';
import { settings } from '../../../src/ui/lib/store.ts';

test('each device reads with its own pick, else its default; the PC keeps its earlier voice', () => {
  const kept = new Map<string, string>();
  const spoken: Array<{ voice: { name: string } | null; onend?: () => void }> = [];
  const voices = [{ name: 'Tom', lang: 'en-US' }, { name: 'Anna', lang: 'de-DE' }];
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } } });
  Object.assign(globalThis, {
    speechSynthesis: { speak: (utterance: (typeof spoken)[number]) => spoken.push(utterance), cancel: () => {}, getVoices: () => voices },
    SpeechSynthesisUtterance: class { lang = ''; voice = null; text: string; constructor(text: string) { this.text = text; } },
  });
  const shared = (ttsVoice: string) => { settings.value = { voice: { ttsVoice }, profile: { language: 'de' } } as never; };
  const heard = () => { speech.browserSpeech().speak('Hallo', () => {}); const line = spoken[spoken.length - 1]; line.onend?.(); return line.voice?.name; };
  try {
    shared('Anna'); // picked on the PC
    assert.equal(heard(), undefined, 'a phone without a pick: its default voice, never the PC\'s pick');
    assert.equal(speech.readingVoice(true), 'Anna', 'the PC\'s window keeps its voice after the update');
    shared('Piet'); // a phone's voice the old shared setting took over – the PC has no such voice
    assert.equal(speech.readingVoice(true), undefined, 'the PC reads with its own default, never a voice only another device has');
    shared('Anna');

    speech.pickReadingVoice('Tom');
    assert.equal(heard(), 'Tom', 'the pick made here');
    assert.equal(kept.get('autark.readingVoice'), 'Tom', 'kept on this device');
    assert.equal(settings.value?.voice?.ttsVoice, 'Anna', 'the shared settings stay as they were');
    assert.equal(speech.readingVoice(true), 'Tom', 'on the PC too a pick wins over the earlier voice');

    speech.pickReadingVoice('');
    assert.equal(speech.readingVoice(true), undefined, '"Default" holds: the earlier voice does not come back');

    shared('3');
    assert.equal(speech.readingVoice(false), '3', 'the speaker of the PC\'s voice applies wherever the PC speaks');
    speech.pickReadingVoice('Anna');
    assert.equal(speech.readingVoice(false), 'Anna', 'this device\'s own voice goes first');
  } finally {
    settings.value = null as never;
    delete (globalThis as Record<string, unknown>).speechSynthesis;
    delete (globalThis as Record<string, unknown>).SpeechSynthesisUtterance;
    delete (globalThis as Record<string, unknown>).localStorage;
  }
});
