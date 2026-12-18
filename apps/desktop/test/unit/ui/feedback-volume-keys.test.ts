// The phone's quick way into feedback (owner 16.11.2026, F15; back 18.12.2026): the Android app says {t:'feedback', down} when volume
// up and down go down together and when they are let go (apps/android VolumePair, its own test for one key alone). Short opens
// the feedback page with a picture of the screen before it; held dictates into the draft until let go; during a call it only opens.
// Owns: these assertions over the real feedback.ts, volume-keys.ts, voice.ts and dictation.ts with a fake port, microphone and
// clock. Never: a WebView, a phone or a real microphone.

import { beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { dictation, type DictationDeps } from '../../../src/ui/lib/dictation.ts';
import { cancelDictation, dictating, dictationStarting } from '../../../src/ui/chat/composer/voice.ts';
import { realtimeChat } from '../../../src/ui/chat/call/realtime-call.ts';
import { draftImage, draftText, resetFeedback, startFeedback } from '../../../src/ui/feedback/feedback.ts';
import { HOLD_MS } from '../../../src/ui/feedback/volume-keys.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { voiceSessions } from '../../../src/ui/lib/shell-state.ts';
import { toasts } from '../../../src/ui/lib/toasts.ts';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';

const SHOT = 'data:image/jpeg;base64,AAAA';
const CHAT = '#/chat/c1';
const PAGE = '#/settings/feedback';
const globals = globalThis as unknown as Record<string, unknown>;
const place = { hash: CHAT };
globals.__FEEDBACK_RECEIVER__ = { project: 'autark-feedback-7', apiKey: 'AIza-test' };
globals.AudioContext = class {};
(navigator as unknown as { mediaDevices: unknown }).mediaDevices = { getUserMedia() { return undefined; } };
globals.window = { addEventListener() { /* 'online' */ }, removeEventListener() { /* the same */ } };
globals.location = place;
globals.history = { state: null, pushState(_state: unknown, _title: string, hash: string) { place.hash = hash; }, replaceState(_state: unknown, _title: string, hash: string) { place.hash = hash; } };
globals.Image = class { src = ''; naturalWidth = 100; naturalHeight = 200; async decode() { /* at once */ } };
globals.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage() { /* no pixels */ } }), toDataURL: () => 'data:image/jpeg;base64,SMALL' }) };

const settle = async () => { for (let round = 0; round < 10; round += 1) await new Promise((resolve) => setImmediate(resolve)); };

let stop: () => void = () => undefined;
beforeEach(async () => {
  stop();
  await cancelDictation();
  resetNativePort();
  resetFeedback(null);
  place.hash = CHAT;
  toasts.value = [];
  voiceSessions.value = [];
  realtimeChat.value = null;
  session.value = { kind: 'owner', secure: true, allowedMethods: ['files.upload', 'voice.transcribe'] } as never;
});

/** The page with the app's port; `open`: how the microphone opens. */
function phone(t: TestContext, open: () => Promise<void> = async () => undefined) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const asked: string[] = []; // where the page was at each screenshot
  const mic = { opened: 0, closed: 0, speak: () => undefined as void };
  let cut = false;
  const deps: DictationDeps = {
    now: () => 0, problem: () => undefined,
    openMicrophone: async (onSamples) => {
      mic.opened += 1;
      await open();
      mic.speak = () => onSamples(new Float32Array(512).fill(0.25), 16_000);
      return { close() { mic.closed += 1; } };
    },
    cutter: () => ({ push: (block) => (block.length && !cut ? (cut = true, { pcm: [new Uint8Array(38400).fill(60)], ms: 1200 }) : null), flush: () => null }),
    upload: async () => ({ id: 'a', name: 'a.wav', mime: 'audio/wav', size: 38444 }) as never,
    transcribe: async () => ({ text: 'The list jumps' }),
  };
  (dictation as unknown as { deps: DictationDeps }).deps = deps;
  const port = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    postMessage(text: string) { if ((JSON.parse(text) as { t: string }).t === 'shot') { asked.push(place.hash); queueMicrotask(() => app({ t: 'shot', data: SHOT })); } },
    close() { /* nothing to free */ },
  };
  const app = (message: Record<string, unknown>) => port.onmessage?.({ data: JSON.stringify(message) } as MessageEvent);
  stop = startFeedback();
  adoptPort(port as unknown as MessagePort);
  return {
    asked, mic,
    down: async () => { app({ t: 'feedback', down: true }); await settle(); },
    up: async () => { app({ t: 'feedback', down: false }); await settle(); },
    hold: async () => { t.mock.timers.tick(HOLD_MS); await settle(); },
  };
}

test('both keys short: the feedback page opens with a picture of the screen before it, the microphone stays closed', async (t) => {
  const p = phone(t);
  await p.down();
  assert.deepEqual(p.asked, [CHAT], 'the picture is taken before the page changes');
  assert.equal(place.hash, PAGE);
  assert.equal(draftImage.value, 'data:image/jpeg;base64,SMALL');
  await p.up();
  await p.hold(); // the time passes after the release
  assert.equal(p.mic.opened, 0);
  assert.equal(draftText.value, '');
});

test('both keys held: it listens until they are let go, then the words follow what the draft had', async (t) => {
  const p = phone(t);
  draftText.value = 'On the phone:';
  await p.down();
  assert.equal(dictating.value, null);
  await p.hold();
  assert.equal(dictating.value, 'feedback', 'the page\'s own field, so its mic button shows it');
  assert.equal(place.hash, PAGE);
  p.mic.speak();
  await p.up();
  assert.equal(dictating.value, null);
  assert.equal(p.mic.closed, 1);
  assert.equal(draftText.value, 'On the phone: The list jumps');
  assert.deepEqual(toasts.value, []);
});

test('on the feedback page already: its screenshot stays, holding still talks', async (t) => {
  const p = phone(t);
  place.hash = PAGE;
  draftImage.value = SHOT;
  await p.down();
  await p.hold();
  assert.deepEqual(p.asked, []);
  assert.equal(draftImage.value, SHOT);
  assert.equal(dictating.value, 'feedback');
});

test('let go while the microphone still opens: it closes again, quietly', async (t) => {
  const opening = Promise.withResolvers<void>();
  const p = phone(t, () => opening.promise);
  await p.down();
  await p.hold();
  assert.equal(dictationStarting.value, 'feedback');
  await p.up();
  assert.equal(dictationStarting.value, null);
  opening.resolve();
  await settle();
  assert.equal(dictating.value, null);
  assert.equal(p.mic.closed, 1);
  assert.deepEqual(toasts.value, []);
});

test('a release that never came ends with the next press; a release alone does nothing', async (t) => {
  const p = phone(t);
  await p.up();
  assert.equal(place.hash, CHAT);
  await p.down();
  await p.hold();
  p.mic.speak();
  await p.down();
  assert.equal(dictating.value, null);
  assert.equal(draftText.value, 'The list jumps');
  await p.up();
  assert.equal(p.mic.opened, 1);
});

for (const [name, start] of [
  ['a voice conversation', () => { voiceSessions.value = [{ conversationId: 'c1', listening: true }] as never; }],
  ['a realtime call', () => { realtimeChat.value = 'c1'; }],
] as const) test(`during ${name} holding opens the page and leaves the call its microphone`, async (t) => {
  const p = phone(t);
  start();
  const before = voiceSessions.value;
  await p.down();
  await p.hold();
  await p.up();
  assert.equal(place.hash, PAGE);
  assert.equal(draftImage.value, 'data:image/jpeg;base64,SMALL');
  assert.equal(p.mic.opened, 0);
  assert.equal(voiceSessions.value, before);
});

test('where dictation gives no text, or another field dictates, holding only opens the page', async (t) => {
  const p = phone(t);
  session.value = null;
  await p.down();
  await p.hold();
  await p.up();
  assert.equal(place.hash, PAGE);
  assert.equal(p.mic.opened, 0);
  session.value = { kind: 'owner', secure: true, allowedMethods: ['files.upload', 'voice.transcribe'] } as never;
  dictating.value = 'c1';
  await p.down();
  await p.hold();
  await p.up();
  assert.equal(dictating.value, 'c1', 'the other take goes on');
  assert.equal(p.mic.opened, 0);
  dictating.value = null;
});

test('a version that cannot send feedback ignores the keys', async (t) => {
  const receiver = globals.__FEEDBACK_RECEIVER__;
  globals.__FEEDBACK_RECEIVER__ = null;
  t.after(() => { globals.__FEEDBACK_RECEIVER__ = receiver; });
  const p = phone(t);
  await p.down();
  await p.hold();
  assert.equal(place.hash, CHAT);
  assert.equal(p.mic.opened, 0);
});

test('pressed on a pairing screen: the app\'s picture of it comes along, also when the page listens only later', async (t) => {
  phone(t);
  const late = { onmessage: null as ((event: MessageEvent) => void) | null, postMessage() { /* not asked */ }, close() { /* nothing */ } };
  stop();
  adoptPort(late as unknown as MessagePort);
  late.onmessage?.({ data: JSON.stringify({ t: 'feedback.open', image: SHOT }) } as MessageEvent);
  await settle();
  assert.equal(place.hash, CHAT);
  stop = startFeedback();
  await settle();
  assert.equal(place.hash, PAGE);
  assert.equal(draftImage.value, 'data:image/jpeg;base64,SMALL');
  place.hash = CHAT; // taken once
  stop();
  stop = startFeedback();
  await settle();
  assert.equal(place.hash, CHAT);
});

test('pressed before the page listens: feedback opens once it does, letting go meanwhile loses nothing', async (t) => {
  const p = phone(t);
  stop();
  await p.down();
  await p.up();
  assert.equal(place.hash, CHAT);
  stop = startFeedback();
  await settle();
  assert.equal(place.hash, PAGE);
  assert.equal(p.mic.opened, 0);
});
