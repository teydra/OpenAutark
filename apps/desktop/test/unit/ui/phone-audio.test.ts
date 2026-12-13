// 28.11.2026 (task_ce8270pp, "Include phone audio"): the page's side of the Android app's mixed source (ui/lib/phone-audio.ts)
// – a take asks with its own id, takes the app's PCM16 blocks as 16 kHz samples only after 'mix.started', ignores another
// take's messages, says the app's line once, falls back to the page's own microphone when the app's did not open or there
// is no port, and close() stops exactly its take; a dictation take records from it like from a microphone.
// Owns: these assertions only. Never: a real app, port or microphone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { PieceCutter } from '../../../src/ui/lib/take-pieces.ts';
import { AndroidPieces } from '../../../src/ui/lib/android-pieces.ts';
import { openPhoneMix, pcmSamples, withPhoneAudio, type MixPort } from '../../../src/ui/lib/phone-audio.ts';
import { Dictation, type DictationDeps } from '../../../src/ui/lib/dictation.ts';

function fakePort(answers = true) {
  const sent: Array<Record<string, unknown>> = [];
  const handlers = new Map<string, Set<(msg: Record<string, unknown>) => void>>();
  const notices: string[] = [];
  const port: MixPort = {
    send: (msg) => { if (!answers) return false; sent.push(msg); return true; },
    on: (type, fn) => {
      const set = handlers.get(type) ?? new Set();
      handlers.set(type, set);
      set.add(fn);
      return () => { set.delete(fn); };
    },
    notice: (line) => { notices.push(line); },
  };
  const deliver = (msg: Record<string, unknown>) => { for (const fn of [...(handlers.get(String(msg.t)) ?? [])]) fn(msg); };
  const listeners = () => [...handlers.values()].reduce((sum, set) => sum + set.size, 0);
  return { port, sent, deliver, notices, listeners };
}

function pcm(values: number[]): string {
  const bytes = new Uint8Array(values.length * 2);
  values.forEach((value, i) => { bytes[2 * i] = value & 0xff; bytes[2 * i + 1] = (value >> 8) & 0xff; });
  return btoa(String.fromCharCode(...bytes));
}

const never = () => Promise.reject(new Error('the page\'s own microphone was not wanted'));

test('PCM16 little-endian in base64 becomes samples in -1..1', () => {
  const samples = pcmSamples(pcm([0, 16384, -16384, 32767, -32768]));
  assert.deepEqual([...samples], [0, 0.5, -0.5, 32767 / 32768, -1]);
});

test('a take asks with its id, hears its blocks after mix.started at 16 kHz, and close() stops just that take', async () => {
  const app = fakePort();
  const heard: Array<{ samples: number[]; rate: number }> = [];
  const opening = openPhoneMix((samples, rate) => heard.push({ samples: [...samples], rate }), never, app.port);
  const start = app.sent[0]!;
  assert.equal(start.t, 'mix.start');
  const id = start.id;
  assert.ok(typeof id === 'string' && id);
  app.deliver({ t: 'mix.pcm', id, data: pcm([100]) }); // before started: not this take's yet
  app.deliver({ t: 'mix.started', id: 'other', phone: true });
  app.deliver({ t: 'mix.started', id, phone: false, problem: 'Phone audio not allowed – recording the microphone only.' });
  const mic = await opening;
  assert.deepEqual(app.notices, ['Phone audio not allowed – recording the microphone only.'], 'the reason once, as the app said it');
  app.deliver({ t: 'mix.pcm', id, data: pcm([16384, -16384]) });
  app.deliver({ t: 'mix.pcm', id: 'other', data: pcm([1]) });
  assert.deepEqual(heard, [{ samples: [0.5, -0.5], rate: 16_000 }]);
  app.deliver({ t: 'mix.alone', id, problem: 'Phone audio stopped – the microphone records on.' });
  assert.equal(app.notices.length, 2);
  mic.close();
  mic.close();
  assert.deepEqual(app.sent.slice(1), [{ t: 'mix.stop', id }], 'one stop, with the take\'s id');
  app.deliver({ t: 'mix.pcm', id, data: pcm([1]) });
  assert.equal(heard.length, 1, 'nothing after close');
  assert.equal(app.listeners(), 0, 'no listener left');
});

test('the app\'s microphone did not open, or no app: the page\'s own microphone records', async () => {
  const app = fakePort();
  let own = 0;
  const mine = { close() {} };
  const opening = openPhoneMix(() => undefined, async () => { own++; return mine; }, app.port);
  app.deliver({ t: 'mix.failed', id: app.sent[0]!.id, problem: 'The microphone did not open.' });
  assert.equal(await opening, mine);
  assert.equal(own, 1);
  assert.equal(app.listeners(), 0);
  const none = fakePort(false);
  assert.equal(await openPhoneMix(() => undefined, async () => { own++; return mine; }, none.port), mine);
  assert.equal(own, 2);
});

test('the microphone going ends the blocks; the take finishes with what came', async () => {
  const app = fakePort();
  let blocks = 0;
  const opening = openPhoneMix(() => { blocks++; }, never, app.port);
  const id = app.sent[0]!.id;
  app.deliver({ t: 'mix.started', id, phone: true });
  await opening;
  app.deliver({ t: 'mix.pcm', id, data: pcm([1, 2]) });
  app.deliver({ t: 'mix.lost', id });
  app.deliver({ t: 'mix.pcm', id, data: pcm([1, 2]) });
  assert.equal(blocks, 1);
});

test('a dictation take records from the mixed source like from a microphone', async () => {
  const app = fakePort();
  let closed = 0;
  const deps: DictationDeps = {
    problem: () => undefined,
    openMicrophone: async (onSamples) => {
      const source = openPhoneMix(onSamples, never, app.port);
      app.deliver({ t: 'mix.started', id: app.sent[0]!.id, phone: true });
      const mic = await source;
      return { close: () => { closed++; mic.close(); } };
    },
    upload: async () => { throw new Error('not here'); },
    transcribe: async () => ({ text: '' }),
    now: () => 0,
  };
  const dictation = new Dictation(deps);
  await dictation.start();
  assert.equal(dictation.active, true);
  const id = app.sent[0]!.id;
  app.deliver({ t: 'mix.pcm', id, data: pcm(new Array(1600).fill(0)) });
  dictation.cancel();
  assert.equal(closed, 1);
  assert.deepEqual(app.sent.at(-1), { t: 'mix.stop', id });
});

test('ordinary Android mic fails closed and cancellation stops a pending permission request', async () => {
  const app = fakePort();
  const opening = openPhoneMix(() => assert.fail(), undefined, app.port);
  assert.equal(app.sent[0].t, 'mic.start');
  app.deliver({ t: 'mix.failed', id: app.sent[0].id });
  await assert.rejects(opening, /permission/);
  assert.equal(app.listeners(), 0);
  await assert.rejects(openPhoneMix(() => assert.fail(), undefined, fakePort(false).port), /microphone/);

  const cancel = new AbortController();
  const second = openPhoneMix(() => assert.fail(), undefined, app.port, cancel.signal);
  cancel.abort();
  await assert.rejects(second, /cancelled/);
  assert.deepEqual(app.sent.at(-1), { t: 'mix.stop', id: app.sent[1].id });
  assert.equal(app.listeners(), 0);
});

// From apps/desktop run node test/unit/ui/phone-audio.test.ts. Feed identical synthetic
// 32 ms PCM16 blocks to the pre-32718f927 web cutter and the native dictation cutter.
test('two 320 ms bursts separated by 1920 ms of silence before and after the Android change', () => {
  const before = new PieceCutter();
  const after = new AndroidPieces();
  for (let frame = 0; frame < 80; frame++) {
    const block = Buffer.alloc(512 * 2);
    if (frame < 10 || frame >= 70) {
      for (let i = 0; i < 512; i++) block.writeInt16LE(i % 2 ? 30000 : -30000, i * 2);
    }
    assert.equal(before.push(block), null);
    assert.equal(after.push(block), null);
  }
  assert.equal(before.flush()?.ms, 1280); // 640 ms of silence after rounding to whole blocks
  assert.equal(after.flush()?.ms, 2560);
});

test('native dictation preserves PCM16 and internal pauses, pads voice by 500 ms and skips silence', async () => {
  const app = fakePort();
  const files: Blob[] = [];
  let id: unknown;
  const take = new Dictation({
    problem: () => undefined, now: () => 0,
    openMicrophone: (samples, signal) => {
      const opening = openPhoneMix(samples, undefined, app.port, signal);
      id = app.sent.at(-1)!.id;
      app.deliver({ t: 'mix.started', id, phone: false });
      return opening;
    },
    direct: { ready: () => true, hear: async (blob, language) => {
      assert.equal(language, 'de-AT');
      files.push(blob);
      return '';
    } },
    upload: async () => assert.fail(), transcribe: async () => assert.fail(),
  });
  const quiet = pcm(Array(512).fill(0));
  const loud = pcm(Array.from({ length: 512 }, (_, i) => i % 2 ? 30000 : -30000));
  const blocks = (count: number, data: string) => {
    for (let i = 0; i < count; i++) app.deliver({ t: 'mix.pcm', id, data });
  };
  await take.start(undefined, { language: 'de-AT' });
  blocks(40, quiet);
  blocks(10, loud);
  blocks(60, quiet);
  blocks(10, loud);
  blocks(40, quiet);
  await take.finish();
  assert.equal(files.length, 1);
  const wav = Buffer.from(await files[0].arrayBuffer());
  assert.equal(wav.readUInt32LE(24), 16000);
  // Java SpokenAudio.voicedSpan returns [12480, 69952). The filter tail adds one frame.
  assert.equal(wav.length, 44 + 2 * (69952 - 12480));
  assert.equal(wav.readInt16LE(44 + 8000 * 2), -30000);
  assert.equal(wav.readInt16LE(44 + (8000 + 70 * 512 + 1) * 2), 30000);
  await take.start();
  blocks(40, quiet);
  await take.finish();
  assert.equal(files.length, 1);
  assert.equal(app.listeners(), 0);
});

test('Android cuts on overflow at the quietest 50 ms in the last eight seconds and keeps the remainder', () => {
  const cutter = new AndroidPieces();
  const loud = new Uint8Array(1024).fill(17);
  for (let frame = 0; frame < 1875; frame++) {
    const block = frame >= 1750 && frame < 1760 ? new Uint8Array(1024) : loud;
    assert.equal(cutter.push(block), null);
  }
  assert.equal(cutter.push(loud)?.ms, 56025);
  assert.equal(cutter.flush()?.ms, 4007);
  assert.equal(cutter.flush(), null);
});

test('older Android shells use the web mic, newer shells use mic.start and neither retries denial', async () => {
  const calls: string[] = [];
  let denied = false;
  const browser = async () => {
    calls.push('web');
    if (denied) throw new DOMException('Denied', 'NotAllowedError');
    return { close() {} };
  };
  const open = () => withPhoneAudio(() => assert.fail(), browser, new AbortController().signal);
  const port = {
    onmessage: (_event: { data: unknown }) => {},
    postMessage(data: string) {
      const { t, id } = JSON.parse(data);
      calls.push(t);
      if (t === 'mic.start') port.onmessage({ data: { t: denied ? 'mix.failed' : 'mix.started', id, phone: false } });
    },
    close() {},
  };
  const original = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
  try {
    adoptPort(port as unknown as MessagePort);
    port.onmessage({ data: { t: 'status', dictationMic: true } });
    await open();
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'AutarkAndroid/1' });
    port.onmessage({ data: { t: 'status', hear: true } });
    (await open()).close();
    denied = true;
    await assert.rejects(open(), { name: 'NotAllowedError' });
    assert.deepEqual(calls.splice(0), ['web', 'phoneAudio', 'web', 'web']);

    port.onmessage({ data: { t: 'status', dictationMic: true } });
    denied = false;
    (await open()).close();
    denied = true;
    await assert.rejects(open(), /permission/);
    assert.deepEqual(calls, ['mic.start', 'mix.stop', 'mic.start']);
  } finally {
    resetNativePort();
    if (original) Object.defineProperty(navigator, 'userAgent', original);
    else Reflect.deleteProperty(navigator, 'userAgent');
  }
});
