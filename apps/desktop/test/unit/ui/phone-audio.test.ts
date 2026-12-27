// 28.11.2026 (task_ce8270pp, "Include phone audio"): the page's side of the Android app's mixed source (ui/lib/phone-audio.ts)
// – a take asks with its own id, takes the app's PCM16 blocks as 16 kHz samples only after 'mix.started', ignores another
// take's messages, says the app's line once, falls back to the page's own microphone when the app's did not open or there
// is no port, and close() stops exactly its take; a dictation take records from it like from a microphone.
// Owns: these assertions only. Never: a real app, port or microphone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { loadSession, session } from '../../../src/ui/lib/session.ts';
import { PieceCutter } from '../../../src/ui/lib/take-pieces.ts';
import { AndroidPieces } from '../../../src/ui/lib/android-pieces.ts';
import { phoneAudio, openPhoneMix, pcmSamples, withPhoneAudio, type MixPort } from '../../../src/ui/lib/phone-audio.ts';
import { noteMicrophone, spokenFrom } from '../../../src/ui/lib/spoken-from.ts';
import { Dictation, dictationLive, TakeNotTranscribed, type DictationDeps } from '../../../src/ui/lib/dictation.ts';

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

test('2.1.114: the microphone the app names is told with the take', async () => {
  const app = fakePort();
  const opening = openPhoneMix(() => undefined, undefined, app.port);
  app.deliver({ t: 'mix.started', id: app.sent[0]!.id, phone: false, mic: 'Bluetooth headset (Buds2)' });
  (await opening).close();
  assert.equal(spokenFrom('field').mic, 'Bluetooth headset (Buds2)');
  noteMicrophone(undefined);
});

test('a take asks with its id, hears its blocks after mix.started at 16 kHz, and close() stops just that take', async () => {
  const app = fakePort();
  const heard: Array<{ samples: number[]; rate: number }> = [];
  noteMicrophone('Headset (Jabra)');
  const opening = openPhoneMix((samples, rate) => heard.push({ samples: [...samples], rate }), never, app.port);
  const start = app.sent[0]!;
  assert.equal(start.t, 'mix.start');
  const id = start.id;
  assert.ok(typeof id === 'string' && id);
  app.deliver({ t: 'mix.pcm', id, data: pcm([100]) }); // before started: not this take's yet
  app.deliver({ t: 'mix.started', id: 'other', phone: true });
  app.deliver({ t: 'mix.started', id, phone: false, problem: 'Phone audio not allowed – recording the microphone only.' });
  const mic = await opening;
  assert.equal(spokenFrom('field').mic, undefined, '2.1.114: an app that names no microphone leaves none from the take before');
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

test('cancelling pending Include phone audio stops its id and a late failure cannot open the web mic', async () => {
  const sent: Array<{ t: string; id: string }> = [];
  const port = {
    onmessage: (_event: { data: unknown }) => {},
    postMessage(data: string) { sent.push(JSON.parse(data)); },
    close() {},
  };
  const original = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
  const cancel = new AbortController();
  let web = 0;
  try {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'AutarkAndroid/1' });
    adoptPort(port as unknown as MessagePort);
    phoneAudio.value = { on: true, available: true, title: '', text: '' };
    const opening = withPhoneAudio(() => assert.fail(), async () => { web++; return { close() {} }; }, cancel.signal);
    const { t, id } = sent.at(-1)!;
    assert.equal(t, 'mix.start');
    cancel.abort();
    port.onmessage({ data: { t: 'mix.failed', id } });
    assert.deepEqual(sent.at(-1), { t: 'mix.stop', id });
    assert.equal(web, 0);
    await assert.rejects(opening, /cancelled/);
  } finally {
    phoneAudio.value = null;
    resetNativePort();
    if (original) Object.defineProperty(navigator, 'userAgent', original);
    else Reflect.deleteProperty(navigator, 'userAgent');
  }
});

async function nativeTake(overrides: Partial<DictationDeps> = {}) {
  const app = fakePort();
  const files: Blob[] = [];
  const take = new Dictation({
    problem: () => undefined, now: () => 0,
    openMicrophone: (samples, signal, lost) => openPhoneMix(samples, undefined, app.port, signal, lost),
    upload: async (blob, name) => {
      files.push(blob);
      return { id: 'a'.repeat(64), name, mime: blob.type, size: blob.size, createdAt: 0 };
    },
    transcribe: async () => { throw new Error('failed'); },
    ...overrides,
  });
  let losses = 0;
  const opening = take.start(undefined, { owner: 'draft' }, () => { losses++; });
  const id = app.sent[0].id;
  app.deliver({ t: 'mix.started', id });
  await opening;
  // 18 native reads at 16 kHz. Only the first 384 ms contain voice.
  const loud = pcm(Array.from({ length: 1024 }, (_, i) => i % 2 ? 30000 : -30000));
  const quiet = pcm(Array(1024).fill(0));
  for (let i = 0; i < 18; i++) app.deliver({ t: 'mix.pcm', id, data: i < 6 ? loud : quiet });
  return { app, id, take, files, losses: () => losses };
}

test('offline recovery keeps the full 1152 ms even when native recognition trims below one second', async () => {
  let held: Blob | undefined;
  let recognition = 0;
  const { take } = await nativeTake({
    direct: { ready: () => true, hear: async blob => { recognition = blob.size; throw new Error('offline'); } },
    offline: () => true,
    hold: async (blob, name, owner) => {
      held = blob;
      return { key: 'held', name, owner, size: blob.size, at: 0 };
    },
  });
  await assert.rejects(take.finish(), (error) => {
    assert.ok(error instanceof TakeNotTranscribed);
    assert.ok(recognition > 44 && recognition < 44 + 32000);
    assert.equal(error.kept[0]?.held?.owner, 'draft');
    assert.equal(error.kept[0].lengthMs, 1152);
    assert.equal(held?.size, 44 + 18 * 2048);
    return true;
  });
});

test('a lost transcription reply leaves the native recording retrievable and retries storage', async () => {
  const { take, files } = await nativeTake({ lost: () => true });
  await assert.rejects(take.finish(), (error) => {
    assert.ok(error instanceof TakeNotTranscribed);
    assert.equal(error.recording?.size, 44 + 18 * 2048);
    assert.equal(files.length, 2);
    assert.equal(files[1].size, error.recording.size);
    return true;
  });
});

test('native microphone loss clears live state, ignores late blocks and leaves the take available once', async () => {
  const { app, take, id, losses } = await nativeTake();
  try {
    app.deliver({ t: 'mix.lost', id: 'other' });
    assert.ok(take.active && dictationLive.peek());
    app.deliver({ t: 'mix.lost', id });
    app.deliver({ t: 'mix.pcm', id, data: pcm(Array(1024).fill(0)) });
    app.deliver({ t: 'mix.lost', id });
    assert.equal(losses(), 1);
    assert.equal(take.active, false);
    assert.equal(dictationLive.peek(), false);
    assert.equal(app.listeners(), 0);
    assert.equal((await take.keep()).kept[0]?.ref?.size, 44 + 18 * 2048);
    assert.deepEqual((await take.keep()).kept, []);
  } finally { take.cancel(); }
});

test('native PC fallback and both stored retries use the same WAV as direct hearing', async (t) => {
  const previous = session.peek();
  t.after(() => { session.value = previous; });
  await loadSession(async () => ({ kind: 'owner', secure: true, allowedMethods: ['voice.transcribe'], voicedWindow: true }));
  t.mock.timers.enable({ apis: ['setTimeout'] }); // failed retry toast
  const { Transcriber } = await import('../../../src/runtime/voice/transcribe.ts');
  const { dictation } = await import('../../../src/ui/lib/dictation.ts');
  const { retryTake, offerRetry } = await import('../../../src/ui/chat/composer/voice.ts');
  const { updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
  const { toasts } = await import('../../../src/ui/lib/toasts.ts');
  const { takeFieldWords } = await import('../../../src/ui/chat/composer/field-words.ts');
  const blobs = new Map<string, Uint8Array>();
  const put = async (data: Uint8Array, name: string, mime: string) => {
    const id = (data.length === 36908 ? 'a' : 'b').repeat(64);
    blobs.set(id, data);
    return { id, size: data.length, name, mime, createdAt: 0 };
  };
  const services = {
    files: { put, get: (id: string) => ({ id, size: blobs.get(id)!.length, mime: 'audio/wav', name: 'take.wav' }), read: async (id: string) => blobs.get(id)! },
    settings: { get: () => ({ routing: {}, voice: {} }) },
    accounts: { candidates: () => [] }, catalog: { list: () => [] }, log: { info() {}, debug() {} },
  } as unknown as import('../../../src/runtime/contracts.ts').RuntimeServices;
  const inputs: Uint8Array[] = [];
  const pc = new Transcriber({
    services: () => services,
    plan: async (s, ref) => {
      inputs.push(await s.files.read(ref.id));
      if (inputs.length < 3) throw new Error('unavailable');
      return { text: 'Recovered' };
    },
  });
  let direct!: Uint8Array;
  const { app, id, take } = await nativeTake({
    direct: { ready: () => true, hear: async blob => { direct = new Uint8Array(await blob.arrayBuffer()); return undefined; } },
    upload: async (blob, name) => put(new Uint8Array(await blob.arrayBuffer()), name, blob.type),
    transcribe: params => pc.transcribe(params),
  });
  app.deliver({ t: 'mix.lost', id });
  const failure = await take.finish().catch(error => error);
  assert.ok(failure instanceof TakeNotTranscribed && failure.recording);
  const { id: fileId, name, mime, size } = failure.recording;
  assert.equal(size, 36908);
  const original = blobs.get(fileId)!.slice();
  const attachment = { fileId, name, mime, size };
  t.mock.method(dictation, 'hear', take.hear.bind(take));
  updateDraft('local:draft', { attachments: [attachment] });
  try { await retryTake('local:draft', attachment); }
  finally { updateDraft('local:draft', { attachments: [] }); }
  assert.equal(inputs.length, 2, 'the draft retry reached the recognizer');
  offerRetry(attachment, () => {}, undefined, 'field');
  toasts.peek().at(-1)!.action!.run();
  assert.equal(await takeFieldWords('field'), 'Recovered');
  assert.equal(direct.length, 29356);
  assert.deepEqual(inputs.map(bytes => bytes.length), Array(3).fill(direct.length));
  for (const bytes of inputs) assert.deepEqual(bytes, direct);
  assert.deepEqual(blobs.get(fileId), original);
});

test('native dictation and explicit recovery use only the current session’s negotiated parameters once', async () => {
  const previous = session.peek();
  try {
    for (const supported of [true, false]) {
      await loadSession(async () => ({ kind: 'person', secure: true, allowedMethods: ['voice.transcribe'], ...(supported ? { voicedWindow: true as const } : {}) }));
      const calls: unknown[] = [];
      const { take, files } = await nativeTake({ transcribe: async params => {
        calls.push(params);
        if (!supported && 'voicedWindow' in params) throw new Error('unknown parameter');
        return { text: 'heard' };
      } });
      assert.equal((await take.finish()).text, 'heard');
      const fileId = 'a'.repeat(64);
      assert.equal((await take.hear(fileId)).text, 'heard');
      const expected = { fileId, ...(supported ? { voicedWindow: true } : {}) };
      assert.deepEqual(calls, [expected, expected]);
      assert.deepEqual(files.map(file => file.size), [44 + 18 * 2048]);
    }
  } finally { session.value = previous; }
});

test('a transcription rejection keeps the full recording without resubmitting', async t => {
  const previous = session.peek();
  t.after(() => { session.value = previous; });
  await loadSession(async () => ({ kind: 'device', secure: true, allowedMethods: ['voice.transcribe'], voicedWindow: true }));
  const calls: unknown[] = [];
  const { take, files } = await nativeTake({ transcribe: async params => {
    calls.push(params);
    throw new Error('bad_request');
  } });
  await assert.rejects(take.finish(), error => {
    assert.ok(error instanceof TakeNotTranscribed);
    assert.equal(error.recording?.size, 44 + 18 * 2048);
    return true;
  });
  assert.deepEqual(calls, [{ fileId: 'a'.repeat(64), voicedWindow: true }]);
  assert.equal(files.length, 1);
});
