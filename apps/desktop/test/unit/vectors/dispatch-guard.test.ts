import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpEmbedder } from '../../../src/runtime/vectors/embedders.ts';
import { mediaExchange } from '../../../src/runtime/media/generate-http.ts';

test('embedding checks after deferred credentials and on retry', async () => {
  let release!: (key: string) => void;
  let allowed = true, sends = 0;
  const key = new Promise<string>(r => { release = r; });
  const guard = () => { if (!allowed) throw new Error('paid_fallback_off'); };
  const embedder = new HttpEmbedder({ provider: 'fake', baseUrl: 'https://example.invalid', model: 'fake', remote: true, sendDimensions: false, apiKey: () => key, beforeDispatch: guard, fetch: async () => { sends++; throw new Error('network'); } });
  const pending = embedder.embed(['x'], 'query');
  allowed = false; release('key');
  await assert.rejects(pending, /paid_fallback_off/); assert.equal(sends, 0);
  allowed = true;
  const retry = new HttpEmbedder({ provider: 'fake', baseUrl: 'https://example.invalid', model: 'fake', remote: true, sendDimensions: false, apiKey: async () => 'key', beforeDispatch: guard, fetch: async () => { sends++; allowed = false; throw new Error('network'); } });
  await assert.rejects(retry.embed(['x'], 'query'), /paid_fallback_off/); assert.equal(sends, 1);
});

test('media checks POST but not free GET', async () => {
  let sends = 0;
  const ctx = { deadlineMs: Date.now() + 5000, beforeDispatch: () => { throw new Error('paid_fallback_off'); }, fetch: async () => { sends++; return new Response('ok'); } };
  const req = { url: 'https://example.invalid', what: 'test', max: 100 };
  await assert.rejects(mediaExchange(ctx, req), /paid_fallback_off/); assert.equal(sends, 0);
  await mediaExchange(ctx, { ...req, method: 'GET' }); assert.equal(sends, 1);
});
