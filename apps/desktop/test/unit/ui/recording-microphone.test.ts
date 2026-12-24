// A recording made beside a running call takes in the voice of that call too (1.1.49): it opens its microphone without the echo
// canceller, on Android without any of the processing (there it makes the WebView record as a call). Without a call it asks for
// what it always asked for. A voice-over keeps the processing: it wants the speaker alone.
// Owns: which constraints a take asks for, by device. Never: a real microphone, or what a phone makes of the constraints.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recordingPlain } from '../../../src/ui/lib/microphone.ts';
import { openStream } from '../../../src/ui/blocks/ui/recorder.ts';
import { callVoiceHere } from '../../../src/ui/lib/shell-state.ts';

const AGENTS = {
  androidApp: 'Mozilla/5.0 (Linux; Android 16; SM-S911B Build/BP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
};
const NONE = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
const NO_ECHO = { echoCancellation: false, noiseSuppression: true, autoGainControl: true };
const ALL = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

interface Asked { audio: unknown; video?: unknown }

/** Runs `work` on a device with that browser, beside a running `call` or without one; gives back what it asked getUserMedia for. `gone`: a chosen device is not there. */
async function asked(userAgent: string, work: () => Promise<unknown>, gone = false, call = true): Promise<Asked[]> {
  callVoiceHere.value = call;
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const wanted: Asked[] = [];
  const getUserMedia = async (constraints: { audio: { deviceId?: unknown }; video?: unknown }) => {
    wanted.push(constraints);
    if (gone && constraints.audio.deviceId) throw Object.assign(new Error('gone'), { name: 'OverconstrainedError' });
    return { getTracks: () => [], getAudioTracks: () => [] };
  };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent, maxTouchPoints: 0, mediaDevices: { getUserMedia } } });
  try { await work(); } finally {
    callVoiceHere.value = false;
    if (before) Object.defineProperty(globalThis, 'navigator', before);
    else delete (globalThis as { navigator?: unknown }).navigator;
  }
  return wanted;
}

test('without a call a take asks for exactly what it always asked for, on every device', async () => {
  for (const agent of Object.values(AGENTS)) {
    const free = async (work: () => Promise<unknown>) => (await asked(agent, work, false, false))[0].audio;
    assert.deepEqual(await free(() => openStream('audio', 'any', undefined)), ALL);
    assert.deepEqual(await free(() => openStream('audio', 'any', 'desk')), { deviceId: { exact: 'desk' }, ...ALL });
    assert.equal(await free(() => openStream('video', 'any', undefined)), true, 'the browser’s own default');
  }
});

test('what a recording beside a call leaves off, by device', () => {
  assert.equal(recordingPlain({ userAgent: AGENTS.androidApp, maxTouchPoints: 5 }), true);
  assert.equal(recordingPlain({ userAgent: AGENTS.windows, maxTouchPoints: 10 }), 'echo', 'a PC with a touch screen is a PC');
  assert.equal(recordingPlain({ userAgent: AGENTS.mac, maxTouchPoints: 0 }), 'echo');
  assert.equal(recordingPlain({ userAgent: AGENTS.iphone, maxTouchPoints: 5 }), false, 'an iPhone has one microphone for all streams of a page');
  assert.equal(recordingPlain({ userAgent: AGENTS.mac, maxTouchPoints: 5 }), false, 'an iPad that calls itself a Mac');
});

test('"Record audio" beside a call on Android asks for the microphone without any processing', async () => {
  assert.deepEqual((await asked(AGENTS.androidApp, () => openStream('audio', 'any', undefined))).map((one) => one.audio), [NONE]);
});

test('"Record audio" beside a call on a PC leaves off the echo canceller only, with a chosen microphone too', async () => {
  assert.deepEqual((await asked(AGENTS.windows, () => openStream('audio', 'any', 'desk'))).map((one) => one.audio), [{ deviceId: { exact: 'desk' }, ...NO_ECHO }]);
});

test('a chosen microphone that is gone: the default one opens the same way', async () => {
  assert.deepEqual((await asked(AGENTS.windows, () => openStream('audio', 'any', 'desk'), true)).map((one) => one.audio), [{ deviceId: { exact: 'desk' }, ...NO_ECHO }, NO_ECHO]);
});

test('a video beside a call hears the same as an audio take', async () => {
  const [android] = await asked(AGENTS.androidApp, () => openStream('video', 'front', undefined));
  assert.deepEqual(android.audio, NONE);
  assert.deepEqual(android.video, { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }, 'the picture as before');
  assert.deepEqual((await asked(AGENTS.windows, () => openStream('video', 'any', undefined)))[0].audio, NO_ECHO);
  assert.equal((await asked(AGENTS.iphone, () => openStream('video', 'any', undefined)))[0].audio, true, 'an iPhone: as without a call');
});

test('a voice-over keeps the processing', async () => {
  assert.deepEqual((await asked(AGENTS.androidApp, () => openStream('audio', 'any', undefined, false))).map((one) => one.audio), [ALL]);
  const source = readFileSync(new URL('../../../src/ui/blocks/ui/Voiceover.tsx', import.meta.url), 'utf8');
  assert.match(source, /openStream\('audio', 'any', devices\.chooser\?\.wanted\(\), false\)/);
});
