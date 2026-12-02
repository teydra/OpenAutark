// 28.11.2026 (task_ce8270pp, "Include phone audio"): the page's side of the Android app's mixed source (ui/lib/phone-audio.ts)
// – a take asks with its own id, takes the app's PCM16 blocks as 16 kHz samples only after 'mix.started', ignores another
// take's messages, says the app's line once, falls back to the page's own microphone when the app's did not open or there
// is no port, and close() stops exactly its take; a dictation take records from it like from a microphone.
// Owns: these assertions only. Never: a real app, port or microphone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPhoneMix, pcmSamples, type MixPort } from '../../../src/ui/lib/phone-audio.ts';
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
