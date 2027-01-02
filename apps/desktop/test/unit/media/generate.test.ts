// Media generation (MM3, B-058 dispatcher media/generate.ts + the OpenAI-compatible adapter providers/openai.ts
// + media.image / media.speak): image and speech requests with a fake fetch, the target pick with a clear error naming
// the setting or the key, and media.image against a local 127.0.0.1 server: the file is stored, described with tag
// 'generated' and linked to the run's chat, and a ```ui media block comes back; an account removed while its
// credentials are pending sends nothing.
// Stops, timeouts, unjudged accounts and storage rules: generate-safety.test.ts; fallbacks: generate-routes.test.ts.
// Owns: these assertions only. Never: a real provider or the network beyond 127.0.0.1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateUsd, generateMedia, imageMime, mediaTarget, type FetchFn, type GenerateServices } from '../../../src/runtime/media/generate.ts';
import { GENERATED_MAX_BYTES, mayFallBack } from '../../../src/runtime/media/generate-http.ts';
import { MediaRepo } from '../../../src/runtime/media/repo.ts';
import { png } from './fixtures.ts';
import { account, call, imageAnswer, KEY, listen, MP3, recorder, services, textOf, toolSetup } from './generate-fixture.ts';

test('image: b64_json PNG from /images/generations with the key, size and quality; nothing else accepted', async () => {
  const s = services([account('acc_oa', 'api_key', 'https://api.example.test/v1')]);
  const target = mediaTarget(s, 'image');
  assert.equal(target.paid, true);
  const { calls, fetch } = recorder(() => imageAnswer(png(64, 32), { revised_prompt: 'A red fox, snow' }));
  const made = await generateMedia(s, target, { prompt: ' A red fox in snow ', size: '1024x1024', quality: 'low' }, { fetch });
  assert.equal(made.mime, 'image/png');
  assert.equal(made.extension, 'png');
  assert.equal(made.meta?.revisedPrompt, 'A red fox, snow');
  assert.equal(calls[0].url, 'https://api.example.test/v1/images/generations');
  assert.deepEqual(calls[0].body, { model: 'gpt-image-1', prompt: 'A red fox in snow', n: 1, size: '1024x1024', quality: 'low' }, 'GPT image models refuse response_format (they always answer base64)');
  assert.equal(calls[0].headers.Authorization, `Bearer ${KEY}`);
  assert.equal(calls[0].redirect, 'error', 'redirects are refused');

  const refuse = async (response: Response, pattern: RegExp, fallback = false) => {
    const error = await generateMedia(s, target, { prompt: 'x' }, { fetch: async () => response }).then(() => undefined, (cause: Error) => cause);
    assert.ok(error, `${pattern} should fail`);
    assert.match(error.message, pattern);
    assert.ok(!error.message.includes(KEY), 'never the key');
    assert.equal(mayFallBack(error), fallback, `${pattern}: another route ${fallback ? 'may' : 'may not'} serve`);
  };
  await refuse(new Response(JSON.stringify({ data: [{ url: 'https://cdn.example/x.png' }] })), /no image \(only base64 answers/);
  await refuse(imageAnswer(Buffer.from('<html>not an image</html>')), /not a PNG, JPEG or WebP/);
  await refuse(new Response(`{"error":"bad key ${KEY}"}`, { status: 401 }), /rejected the image generation account/, true);
  await refuse(new Response('gone', { status: 404 }), /model or endpoint was not found \(HTTP 404\)/, true);
  await refuse(new Response('slow down', { status: 429 }), /limit of the provider was reached/, true);
  await refuse(new Response('nope', { status: 400 }), /did not accept the request \(HTTP 400\)/);
  await refuse(new Response('x'.repeat(100), { headers: { 'content-length': String(GENERATED_MAX_BYTES.image * 2) } }), /answer is too large/);
  await assert.rejects(generateMedia(s, target, { prompt: '   ' }, { fetch }), /Describe the image/);
  assert.equal(imageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
});

test('speech: mp3 from /audio/speech; voice default; over 4096 characters is refused before any request', async () => {
  const s = services([account('acc_local', 'local', 'http://127.0.0.1:9100/v1')]);
  const target = mediaTarget(s, 'tts');
  assert.equal(target.kind, 'speech');
  assert.equal(target.paid, false);
  const { calls, fetch } = recorder(() => new Response(MP3, { headers: { 'content-type': 'audio/mpeg' } }));
  const made = await generateMedia(s, target, { prompt: '', text: 'Welcome to the team.', voice: 'nova' }, { fetch });
  assert.equal(made.mime, 'audio/mpeg');
  assert.equal(made.bytes.byteLength, MP3.byteLength);
  assert.equal(calls[0].url, 'http://127.0.0.1:9100/v1/audio/speech');
  assert.deepEqual(calls[0].body, { model: 'tts-1', input: 'Welcome to the team.', response_format: 'mp3', voice: 'nova' });
  assert.equal(calls[0].headers.Authorization, undefined, 'a keyless local server gets no Authorization header');
  await generateMedia(s, target, { prompt: '', text: 'Hi', format: 'wav' }, { fetch: async (url, init) => { await fetch(url, init); return new Response(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(8), Buffer.from('WAVE'), Buffer.alloc(32)]), { headers: { 'content-type': 'audio/wav' } }); } });
  assert.equal(calls[1].body.voice, 'alloy');
  assert.equal(calls[1].body.response_format, 'wav');
  await assert.rejects(generateMedia(s, target, { prompt: '', text: 'a'.repeat(4097) }, { fetch }), /limited to 4096 characters/);
  assert.equal(calls.length, 2);
  await assert.rejects(generateMedia(s, target, { prompt: '', text: 'Hi' }, { fetch: async () => new Response('{"error":"x"}', { headers: { 'content-type': 'application/json' } }) }), /returned no audio/);
  // a request that never answers: rejects once its signal aborts (also when it already has)
  const hanging: FetchFn = (_url, init) => new Promise((_resolve, reject) => {
    if (init.signal!.aborted) reject(new Error('aborted'));
    init.signal!.addEventListener('abort', () => reject(new Error('aborted')));
  });
  const early = new AbortController();
  const stoppedEarly = generateMedia(s, target, { prompt: '', text: 'Hi' }, { signal: early.signal, fetch: hanging });
  early.abort(); // before the request went out
  await assert.rejects(stoppedEarly, /Stopped/);
  const late = new AbortController();
  const stoppedLate = generateMedia(s, target, { prompt: '', text: 'Hi' }, { signal: late.signal, fetch: (url, init) => { setImmediate(() => late.abort()); return hanging(url, init); } });
  await assert.rejects(stoppedLate, /Stopped/);
  await assert.rejects(generateMedia(s, target, { prompt: '', text: 'Hi' }, { timeoutMs: 20, fetch: hanging }), /timed out after 1 s/);
});

test('mediaTarget: off, a chosen model gone or nothing set up → a clear error naming the setting or the key; CLI accounts have no endpoint', () => {
  const none = { ...services([account('acc_local', 'local', 'http://127.0.0.1:9100/v1')]), catalog: { list: () => [], get: () => undefined } } as unknown as GenerateServices;
  assert.throws(() => mediaTarget(none, 'image'), /Image generation is not set up: sign in to Codex with a ChatGPT plan, or add an OpenAI or Gemini API key \(Settings › Models\)/);
  assert.throws(() => mediaTarget(none, 'tts'), /Speech generation is not set up: add a Gemini API key or an ElevenLabs key/);
  assert.throws(() => mediaTarget(none, 'music'), /Music generation is not set up: add a Gemini API key, an ElevenLabs key or a fal\.ai key/);
  assert.throws(() => mediaTarget(none, 'sound'), /Sound effect generation is not set up: add an ElevenLabs key or a fal\.ai key/);
  assert.throws(() => mediaTarget(none, 'video'), /Video generation is not set up: add a Gemini API key or a fal\.ai key/);
  assert.throws(() => mediaTarget(services([account('acc_local', 'local', 'http://127.0.0.1:9100/v1')], { image: 'off' }), 'image'), /Image generation is turned off/);
  assert.throws(() => mediaTarget({ ...none, settings: { get: () => ({ routing: { tts: 'gone:model' } }) } } as unknown as GenerateServices, 'tts'), /chosen speech generation model is not available/);
  assert.throws(() => mediaTarget(services([account('acc_cli', 'cli', 'https://x.example', 'codex')], {}, 'gpt-image-1', [
    { id: 'codex:gpt-image-x', provider: 'codex', model: 'gpt-image-x', engine: 'codex', available: true, accounts: ['acc_cli'], functions: ['image'], tier: 'local', efforts: [], caps: {}, strengths: {}, name: 'x' } as never,
  ]), 'image'), /offers no image generation endpoint/);
  assert.throws(() => mediaTarget(services([account('acc_oa', 'api_key', 'https://api.example.test/v1')], {}, 'gpt-image-1', [
    { id: 'openai:some-music', provider: 'openai', model: 'some-music', engine: 'compatible', available: true, accounts: ['acc_oa'], functions: ['music'], tier: 'local', efforts: [], caps: {}, strengths: {}, name: 'x' } as never,
  ]), 'music'), /openai:some-music makes no music through this provider: add a Gemini API key/, 'OpenAI-compatible endpoints make no music');
  assert.equal(estimateUsd({ paid: false }, { kind: 'image' }), undefined, 'free connections cost nothing');
  assert.equal(estimateUsd({ paid: true }, { kind: 'image', quality: 'high' }), 0.25);
  assert.equal(estimateUsd({ paid: true }, { kind: 'speech', chars: 4000 }), 0.12);
  assert.equal(estimateUsd({ paid: true }, { kind: 'speech', chars: 10 }), 0.01, 'at least one cent');
});

// ---------------------------------------------------------------- the tools against 127.0.0.1

test('media.image (free local model): stored, described with tag "generated", linked to the run\'s chat, a ui block back', async () => {
  const fake = await listen(() => ({ type: 'application/json', body: JSON.stringify({ data: [{ b64_json: Buffer.from(png(48, 24)).toString('base64') }] }) }));
  const t = toolSetup([account('acc_local', 'local', fake.base)]);
  try {
    const { action, out } = await call('media.image', { prompt: 'Logo: a calm blue wave', quality: 'medium' }, t.ctx());
    assert.equal(out.isError, undefined, textOf(out));
    const result = out.structured as { fileId: string; mime: string; ui: string; model: string };
    assert.equal(result.mime, 'image/png');
    assert.match(result.ui, /^```ui\n\{"type":"media","fileId":"[a-f0-9]{64}","kind":"image"\}\n```$/);
    assert.equal(fake.seen[0].path, '/v1/images/generations');
    assert.equal(fake.seen[0].auth, undefined);
    const row = new MediaRepo(t.h.db).get(result.fileId)!;
    assert.equal(row.conversationId, t.chat.id, 'linked to the run\'s chat');
    assert.deepEqual(row.tags, ['generated', 'image']);
    assert.match(row.description ?? '', /^Generated image \(vllm:gpt-image-1\): Logo: a calm blue wave/);
    assert.equal(row.describedBy, 'ag_ada');
    assert.equal(row.name, 'logo-a-calm-blue-wave.png');
    assert.equal(t.spends.length, 0, 'nothing booked for a free model');
  } finally { fake.server.close(); t.temp.cleanup(); }
});

test('a connected key generates, also when paid use is switched off while its credentials are pending', async () => {
  const s = services([account('acc_oa', 'api_key', 'https://api.example.test/v1')]);
  const target = mediaTarget(s, 'image');
  let release!: (key: string) => void;
  let entered!: () => void;
  const waiting = new Promise<void>(r => { entered = r; });
  const key = new Promise<string>(r => { release = r; });
  let allowed = true, sends = 0;
  s.accounts.apiKey = async () => { entered(); return key; };
  s.settings.get = (() => ({ routing: { allowPaidFallback: allowed } })) as typeof s.settings.get;
  const pending = generateMedia(s, target, { prompt: 'A wave' }, { fetch: async () => { sends++; return imageAnswer(png(8, 8)); } });
  await waiting;
  allowed = false; release(KEY);
  await pending;
  assert.equal(sends, 1);
});

test('removing the generation account while credentials are pending prevents the POST even with paid use on', async () => {
  const s = services([account('acc_oa', 'api_key', 'https://api.example.test/v1')]);
  const target = mediaTarget(s, 'image');
  let release!: (key: string) => void, entered!: () => void;
  const waiting = new Promise<void>(r => { entered = r; });
  const key = new Promise<string>(r => { release = r; });
  let sends = 0;
  s.accounts.apiKey = async () => { entered(); return key; };
  const pending = generateMedia(s, target, { prompt: 'A wave' }, { fetch: async () => { sends++; return imageAnswer(png(8, 8)); } });
  await waiting;
  s.accounts.get = () => undefined;
  release(KEY);
  await assert.rejects(pending, /no longer available/);
  assert.equal(sends, 0);
});
