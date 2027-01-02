// Shared HTTP engine rules: endpoint validation, SSE framing (CRLF split across chunks, [DONE],
// caps), safe status errors, Retry-After parsing, key redaction and transport failures.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { HttpEngineError, endpointFor, postJson, readJson, readSse, redact } from '../../../src/runtime/engines/http/common.ts';

const enc = new TextEncoder();

function streamOf(chunks: Array<string | Error>): Response {
  let i = 0;
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i >= chunks.length) { controller.close(); return; }
      const next = chunks[i++];
      if (next instanceof Error) controller.error(next);
      else controller.enqueue(enc.encode(next));
    },
  }));
}

async function collect(response: Response): Promise<Array<{ event?: string; data: unknown }>> {
  const out: Array<{ event?: string; data: unknown }> = [];
  for await (const item of readSse(response)) out.push(item);
  return out;
}

test('endpointFor: HTTPS or loopback HTTP only, no credentials/query/fragment, local providers loopback only', () => {
  assert.equal(endpointFor({ provider: 'openai', baseUrl: undefined }), 'https://api.openai.com/v1');
  assert.equal(endpointFor({ provider: 'compatible', baseUrl: 'http://127.0.0.1:8080/v1/' }), 'http://127.0.0.1:8080/v1');
  assert.equal(endpointFor({ provider: 'ollama', baseUrl: undefined }), 'http://127.0.0.1:11434/v1');
  assert.throws(() => endpointFor({ provider: 'compatible', baseUrl: 'http://192.168.1.5:8080/v1' }), /HTTPS/);
  assert.throws(() => endpointFor({ provider: 'openai', baseUrl: 'https://user:pw@api.example.com/v1' }), /without credentials/);
  assert.throws(() => endpointFor({ provider: 'openai', baseUrl: 'https://api.example.com/v1?key=x' }), /query/);
  assert.throws(() => endpointFor({ provider: 'lmstudio', baseUrl: 'https://lm.example.com/v1' }), /loopback/);
  assert.throws(() => endpointFor({ provider: 'compatible', baseUrl: undefined }), /no server URL/);
});

test('readSse: CRLF framing split between chunks (regression: "\\r" at a chunk end broke [DONE])', async () => {
  const events = await collect(streamOf(['data: {"n":1}\r', '\n\r\ndata: {"n":2}\r\n', '\r', '\ndata: [DONE]\r', '\n\r\n']));
  assert.deepEqual(events.map((e) => e.data), [{ n: 1 }, { n: 2 }, '[DONE]']);
  // A CRLF split inside one event is one line end, not a blank line that would cut the event in two.
  const inside = await collect(streamOf(['data: {"a":\r', '\ndata: 1}\r\n\r\n']));
  assert.deepEqual(inside.map((e) => e.data), [{ a: 1 }]);
  // Bare CR line endings are valid SSE too.
  const cr = await collect(streamOf(['data: {"n":3}\r\rdata: [DONE]\r\r']));
  assert.deepEqual(cr.map((e) => e.data), [{ n: 3 }, '[DONE]']);
});

test('postJson: a refusal before generation or a connection never made (DNS, refused, no route, TLS) is marked sent:false; a reset after the body went out, a 5xx, a timeout or a broken stream may be billed and is not', async () => {
  const sentOf = async (fetchFn: () => Promise<Response>) => {
    try { await postJson(fetchFn, 'http://x', {}, {}, new AbortController().signal); } catch (error) { return (error as HttpEngineError).data.details?.sent; }
    return 'no error';
  };
  for (const status of [400, 401, 402, 403, 429]) assert.equal(await sentOf(async () => new Response('{}', { status })), false, `HTTP ${status}`);
  for (const status of [500, 503, 529]) assert.equal(await sentOf(async () => new Response('{}', { status })), undefined, `HTTP ${status}`);
  const failed = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(code), { code }) });
  for (const code of ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID']) assert.equal(await sentOf(async () => { throw failed(code); }), false, `${code}: no connection was ever made`);
  assert.equal(await sentOf(async () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); }), false, 'streamFetch: the code on the error itself');
  for (const code of ['ECONNRESET', 'UND_ERR_SOCKET']) assert.equal(await sentOf(async () => { throw failed(code); }), undefined, `${code}: the body may have gone out – unknown`);
  assert.equal(await sentOf(async () => { throw new TypeError('fetch failed'); }), undefined, 'no code: we do not know, so unknown');
  assert.equal(await sentOf(async () => { throw new DOMException('timed out', 'TimeoutError'); }), undefined, 'a slow server may have the request');
  await assert.rejects(collect(streamOf(['data: {"n":1}\n\n', new TypeError('terminated')])), (error: unknown) => error instanceof HttpEngineError && error.data.details?.sent === undefined, 'a stream that broke after it started');
  const quoted = await postJson(async () => new Response('{"error":{"message":"no"}}', { status: 401 }), 'http://x', {}, {}, new AbortController().signal, undefined, {}).then(() => undefined, (error: HttpEngineError) => error.data.details);
  assert.deepEqual([quoted?.keyRefused, quoted?.sent], [true, false], 'a connection test too');
});

test('postJson: a server that redirects never gets the API key sent on to another server', async () => {
  const reached: unknown[] = [];
  const other = createServer((req, res) => { reached.push(req.headers['x-api-key']); res.end('{}'); });
  const first = createServer((_req, res) => { res.writeHead(307, { Location: `http://127.0.0.1:${(other.address() as AddressInfo).port}/v1` }); res.end(); });
  try {
    for (const server of [other, first]) await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    await assert.rejects(postJson(fetch, `http://127.0.0.1:${(first.address() as AddressInfo).port}/v1`, { 'x-api-key': 'sk-12345678' }, {}, new AbortController().signal), HttpEngineError);
    assert.deepEqual(reached, []);
  } finally { for (const server of [other, first]) { server.closeAllConnections(); server.close(); } }
});

test('readJson: a connection lost in the middle of an answer is "unavailable", not a fault of the model', async () => {
  await assert.rejects(readJson(streamOf(['{"a":', new TypeError('terminated')])), (error: unknown) => error instanceof HttpEngineError && error.data.code === 'unavailable');
});

test('an answer without end stops at its limit instead of filling the memory: one event, the whole stream, a JSON body', async () => {
  const tooLarge = (error: unknown) => error instanceof HttpEngineError && /too large/.test(error.data.message);
  const event = 'data: {"a":1}\n\n';
  await assert.rejects(collect(streamOf(['data: ' + 'x'.repeat(1024 * 1024 + 10)])), tooLarge);
  await assert.rejects(async () => { for await (const _ of readSse(streamOf([event, event, event]), 2 * event.length)) { /* read on */ } }, tooLarge);
  await assert.rejects(readJson(streamOf(['{"a":1}', ' '.repeat(20)]), 20), tooLarge);
});

test('redact: removes keys of 8+ chars only', () => {
  assert.equal(redact('echo sk-12345678 and sk-12345678', 'sk-12345678'), 'echo [redacted] and [redacted]');
  assert.equal(redact('short key abc', 'abc'), 'short key abc');
  assert.equal(redact('nothing', undefined), 'nothing');
});
