// 1.1.49: a preview may be open (camera or microphone on, Record not pressed yet) when a call begins or ends. The take records
// from that preview's stream, so the microphone opens again as a take started now would: beside the call so that the call is
// heard, after it with the processing as ever. A running take keeps its stream.
// The real useRecorder runs here on preact, without a page; the devices are faked.
// Owns: these assertions only. Never: a real microphone, camera or call.

import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { useRecorder } from '../../../src/ui/blocks/ui/recorder.ts';
import type { RecordMode } from '../../../src/ui/blocks/ui/recorder.ts';
import { callVoiceHere } from '../../../src/ui/lib/shell-state.ts';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';

const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const ANDROID = 'Mozilla/5.0 (Linux; Android 16; SM-S911B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36 AutarkAndroid/1';
const NONE = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
const NO_ECHO = { echoCancellation: false, noiseSuppression: true, autoGainControl: true };
const ALL = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const NAMES = ['navigator', 'document', 'MediaRecorder'] as const;
const before = NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
const put = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });

/** What the microphone was asked for, one entry per opening, and which of the streams are still open. */
let asked: unknown[] = [];
let open: number[] = [];
let shared = 0;
/** Holds an opening back until it is called (a permission prompt, a slow camera). */
let wait: Promise<void> | null = null;
let rec!: ReturnType<typeof useRecorder>;
const root = { childNodes: [] } as unknown as Element;

class FakeRecorder {
  static isTypeSupported() { return true; }
  state = 'inactive';
  mimeType = 'video/webm';
  onstart: (() => void) | null = null;
  onstop: (() => void) | null = null;
  ondataavailable: ((event: unknown) => void) | null = null;
  start() { this.state = 'recording'; this.onstart?.(); }
  stop() { this.state = 'inactive'; this.onstop?.(); }
}

function stream(id: number): MediaStream {
  const track = { stop: () => { open = open.filter((one) => one !== id); }, addEventListener() {}, getSettings: () => ({}) };
  return { getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
}

function device(userAgent: string): void {
  put('navigator', { userAgent, maxTouchPoints: userAgent === WINDOWS ? 0 : 5, mediaDevices: {
    getUserMedia: async (wanted: { audio: unknown }) => {
      const id = asked.push(wanted.audio);
      if (wait) await wait;
      open.push(id);
      return stream(id);
    },
    getDisplayMedia: async () => { shared++; return stream(100 + shared); },
  } });
}

/** A widget with its preview open, on the device set before. */
async function preview(mode: RecordMode): Promise<void> {
  function Widget() { rec = useRecorder(mode, {}); return null; }
  act(() => render(h(Widget, {}), root));
  void rec.prepare();
  await settle();
}

async function call(on: boolean): Promise<void> {
  callVoiceHere.value = on;
  await settle();
}

beforeEach(() => {
  asked = []; open = []; shared = 0; wait = null;
  put('document', {});
  put('MediaRecorder', FakeRecorder);
});

afterEach(() => {
  act(() => render(null, root));
  callVoiceHere.value = false;
  resetNativePort();
  for (const [name, value] of before) if (value) Object.defineProperty(globalThis, name, value); else Reflect.deleteProperty(globalThis, name);
});

test('a video preview open when a call begins hears the call, and has its processing back when the call ends', async () => {
  for (const [agent, beside] of [[WINDOWS, NO_ECHO], [ANDROID, NONE]] as const) {
    asked = []; open = [];
    device(agent);
    await preview('video');
    assert.deepEqual([asked, open, rec.state], [[true], [1], 'ready']);
    await call(true);
    assert.deepEqual([asked, open, rec.state], [[true, beside], [2], 'ready'], 'the first one closed');
    await call(false);
    assert.deepEqual([asked, open, rec.state], [[true, beside, true], [3], 'ready']);
    act(() => render(null, root));
    await call(true);
    assert.deepEqual([asked.length, open], [3, []], 'a widget that is gone opens nothing');
    await call(false);
  }
});

test('the record widget\'s microphone, open before Record is pressed, follows the call too', async () => {
  device(WINDOWS);
  await call(true);
  await preview('audio');
  await call(false);
  assert.deepEqual([asked, open, rec.state], [[NO_ECHO, ALL], [2], 'ready']);
});

test('a call that begins while the devices still open: they open once more', async () => {
  device(WINDOWS);
  let go = () => {};
  wait = new Promise((resolve) => { go = resolve; });
  await preview('video');
  await call(true);
  assert.deepEqual([asked, rec.state], [[true], 'preparing']);
  go();
  await settle();
  assert.deepEqual([asked, open, rec.state], [[true, NO_ECHO], [2], 'ready']);
});

test('a running take keeps its stream when a call begins', async () => {
  device(WINDOWS);
  await preview('video');
  rec.start();
  await call(true);
  assert.deepEqual([asked, open, rec.state], [[true], [1], 'recording']);
});

test('nothing opens again where the call changes nothing: an iPhone, a shared screen, an audio take on the Android app\'s microphone, no preview', async () => {
  device(IPHONE);
  await preview('video');
  await call(true);
  await call(false);
  assert.deepEqual([asked, rec.state], [[true], 'ready']);
  act(() => render(null, root));

  device(WINDOWS);
  await preview('screen');
  await call(true);
  await call(false);
  assert.deepEqual([shared, asked.length, rec.state], [1, 1, 'ready']);
  act(() => render(null, root));

  device(ANDROID);
  const port = { onmessage: (_event: { data: unknown }) => {}, postMessage() {}, close() {} };
  adoptPort(port as unknown as MessagePort);
  port.onmessage({ data: { t: 'status', dictationMic: true } });
  await preview('audio');
  await call(true);
  await call(false);
  assert.deepEqual([asked.slice(1), rec.state], [[ALL], 'ready']);
  rec.reset();
  await settle();
  await call(true);
  assert.deepEqual([asked.length, rec.state], [2, 'idle']);
});
