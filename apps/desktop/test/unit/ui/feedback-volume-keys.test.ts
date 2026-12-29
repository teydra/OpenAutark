// The phone's quick way into feedback (owner 16.11.2026, F15; back 18.12.2026): the Android app says {t:'feedback', down} when volume
// up and down go down together and when they are let go (apps/android VolumePair, its own test for one key alone). Short opens
// the feedback form with a picture of the screen before it, over the place the person is at; held dictates into the draft until
// let go; during a call it only opens. Closing the form tells the app (a pairing may wait behind the page); walking on does not.
// Owns: these assertions over the real feedback.ts, volume-keys.ts, voice.ts and dictation.ts with a fake port, microphone and
// clock. Never: a WebView, a phone or a real microphone.

import { beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { dictation, type DictationDeps } from '../../../src/ui/lib/dictation.ts';
import { cancelDictation, dictating, dictationStarting } from '../../../src/ui/chat/composer/voice.ts';
import { realtimeChat } from '../../../src/ui/chat/call/realtime-call.ts';
import { closeFeedback, draftImage, draftText, feedbackOpen, openFeedback, resetFeedback, startFeedback } from '../../../src/ui/feedback/feedback.ts';
import { HOLD_MS } from '../../../src/ui/feedback/volume-keys.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { voiceSessions } from '../../../src/ui/lib/shell-state.ts';
import { isMobile, route } from '../../../src/ui/lib/store.ts';
import { toasts } from '../../../src/ui/lib/toasts.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { closeHearAsk, hearAsk } from '../../../src/ui/settings/hear-choice.ts';
import { localModels } from '../../../src/ui/settings/speech-models.ts';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';

const SHOT = 'data:image/jpeg;base64,AAAA';
const CHAT = '#/chat/c1';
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
  isMobile.value = false;
  route.value = { view: 'chat', id: 'c1' };
  voiceSessions.value = [];
  realtimeChat.value = null;
  session.value = { kind: 'owner', secure: true, allowedMethods: ['files.upload', 'voice.transcribe'] } as never;
});

/** The page with the app's port; `open`: how the microphone opens. */
function phone(t: TestContext, open: () => Promise<void> = async () => undefined) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const asked: boolean[] = []; // whether the form was open at each screenshot
  const told: string[] = []; // what the page told the app, the screenshots aside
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
    postMessage(text: string) {
      const { t: type } = JSON.parse(text) as { t: string };
      if (type === 'shot') { asked.push(feedbackOpen.value); queueMicrotask(() => app({ t: 'shot', data: SHOT })); } else told.push(type);
    },
    close() { /* nothing to free */ },
  };
  const app = (message: Record<string, unknown>) => port.onmessage?.({ data: JSON.stringify(message) } as MessageEvent);
  stop = startFeedback();
  adoptPort(port as unknown as MessagePort);
  return {
    asked, told, mic,
    down: async () => { app({ t: 'feedback', down: true }); await settle(); },
    up: async () => { app({ t: 'feedback', down: false }); await settle(); },
    hold: async () => { t.mock.timers.tick(HOLD_MS); await settle(); },
  };
}

test('both keys short: the form opens with a picture of the screen before it, where the person is, the microphone stays closed', async (t) => {
  const p = phone(t);
  await p.down();
  assert.deepEqual(p.asked, [false], 'the picture is taken before the form shows');
  assert.equal(feedbackOpen.value, true);
  assert.equal(place.hash, CHAT, 'the person stays where they are');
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
  assert.equal(dictating.value, 'feedback', 'the form\'s own field, so its mic button shows it');
  assert.equal(feedbackOpen.value, true);
  p.mic.speak();
  await p.up();
  assert.equal(dictating.value, null);
  assert.equal(p.mic.closed, 1);
  assert.equal(draftText.value, 'On the phone: The list jumps');
  assert.deepEqual(toasts.value, []);
});

test('let go while what hears is still looked up: no microphone opens after it, whatever the answer', async (t) => {
  const link = rpc as unknown as { call: unknown; status: { value: string } };
  const before = { call: link.call, status: link.status.value };
  try {
    for (const hears of ['ready', 'missing']) {
      const p = phone(t);
      const gate = Promise.withResolvers<unknown>();
      link.status.value = 'open';
      link.call = () => gate.promise;
      localModels.value = { models: [], engine: { ready: true }, hears: 'missing' } as never;
      await p.down();
      await p.hold();
      await p.up();
      gate.resolve({ models: [], engine: { ready: true }, hears });
      await settle();
      assert.equal(p.mic.opened, 0);
      assert.equal(hearAsk.peek(), null);
      t.mock.timers.reset();
      stop();
      resetNativePort();
      resetFeedback(null);
    }
  } finally { link.call = before.call; link.status.value = before.status; localModels.value = undefined; closeHearAsk(); }
});

test('with the form open already: its screenshot stays, holding still talks', async (t) => {
  const p = phone(t);
  feedbackOpen.value = true;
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
  assert.equal(feedbackOpen.value, false);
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
] as const) test(`during ${name} holding opens the form and leaves the call its microphone`, async (t) => {
  const p = phone(t);
  start();
  const before = voiceSessions.value;
  await p.down();
  await p.hold();
  await p.up();
  assert.equal(feedbackOpen.value, true);
  assert.equal(draftImage.value, 'data:image/jpeg;base64,SMALL');
  assert.equal(p.mic.opened, 0);
  assert.equal(voiceSessions.value, before);
});

test('where dictation gives no text, or another field dictates, holding only opens the form', async (t) => {
  const p = phone(t);
  session.value = null;
  await p.down();
  await p.hold();
  await p.up();
  assert.equal(feedbackOpen.value, true);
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
  assert.equal(feedbackOpen.value, false);
  assert.equal(p.mic.opened, 0);
});

test('pressed on a pairing screen: the app\'s picture of it comes along, also when the page listens only later', async (t) => {
  phone(t);
  const late = { onmessage: null as ((event: MessageEvent) => void) | null, postMessage() { /* not asked */ }, close() { /* nothing */ } };
  stop();
  adoptPort(late as unknown as MessagePort);
  late.onmessage?.({ data: JSON.stringify({ t: 'feedback.open', image: SHOT }) } as MessageEvent);
  await settle();
  assert.equal(feedbackOpen.value, false);
  stop = startFeedback();
  await settle();
  assert.equal(feedbackOpen.value, true);
  assert.equal(draftImage.value, 'data:image/jpeg;base64,SMALL');
  closeFeedback(); // taken once
  stop();
  stop = startFeedback();
  await settle();
  assert.equal(feedbackOpen.value, false);
});

test('pressed before the page listens: feedback opens once it does, letting go meanwhile loses nothing', async (t) => {
  const p = phone(t);
  stop();
  await p.down();
  await p.up();
  assert.equal(feedbackOpen.value, false);
  stop = startFeedback();
  await settle();
  assert.equal(feedbackOpen.value, true);
  assert.equal(p.mic.opened, 0);
});

test('closing the form tells the app once, so a pairing parked behind the page shows again; the draft stays', async (t) => {
  const p = phone(t);
  draftText.value = 'Half a thought';
  await openFeedback();
  closeFeedback();
  closeFeedback(); // closed already
  assert.equal(feedbackOpen.value, false);
  assert.deepEqual(p.told.filter((type) => type === 'feedback.closed'), ['feedback.closed']);
  assert.equal(draftText.value, 'Half a thought');
});

test('on the phone walking on closes the form – a full screen there – without the app bringing a parked pairing back; beside the chat it stays', async (t) => {
  const p = phone(t);
  await openFeedback();
  route.value = { view: 'tasks' };
  assert.equal(feedbackOpen.value, true, 'a wide window shows it beside every view');
  isMobile.value = true;
  assert.equal(feedbackOpen.value, true, 'a window that gets narrow is no step elsewhere');
  route.value = { view: 'chat', id: 'c2' }; // an accepted call, a notice's chat
  assert.equal(feedbackOpen.value, false);
  assert.ok(!p.told.includes('feedback.closed'));
});
