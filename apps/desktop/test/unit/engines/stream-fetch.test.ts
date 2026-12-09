// 09.12.2026 (task 3.4.32): the HTTP engines' own fetch has no timers. Node's global fetch (undici) cuts a request after 300 s
// without response headers (UND_ERR_HEADERS_TIMEOUT – measured: 301.7 s) – a local model reading a 19k-token prompt on a weak PC
// sends nothing for that long, so its turn was cut at 5:00, read as an overloaded provider and cooled. A request now waits as long
// as stall-watch.ts allows (the one idle rule); only the caller's signal ends it.
// Owns: these assertions only (a real loopback server; the 300 s itself was measured by hand, not waited for here).
// Never: a real model server.

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { CompatibleEngine } from '../../../src/runtime/engines/http/compatible.ts';
import { noAnswer, postJson } from '../../../src/runtime/engines/http/common.ts';
import { streamFetch } from '../../../src/runtime/engines/http/stream-fetch.ts';
import { account, turnInput } from './fakes.ts';
import { serve, sseEvent, sseHead } from './http-fixture.ts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('the engines use it by default – not the global fetch with its 5-minute timers', () => {
  const engine = new CompatibleEngine({ apiKey: async () => undefined }) as unknown as { fetchFn: unknown };
  assert.equal(engine.fetchFn, streamFetch);
});

test('it asks for no timeout of its own: no socket timeout, no agent with one', async () => {
  const server = await serve((_req, res) => { res.end('{}'); });
  const seen: Array<http.RequestOptions & { timeout?: number }> = [];
  const original = http.request;
  mock.method(http, 'request', (...args: Parameters<typeof http.request>) => { seen.push(args[1] as http.RequestOptions); return original(...args); });
  try {
    const response = await streamFetch(`${server.url}/x`, { method: 'POST', body: '{"a":1}', headers: { 'Content-Type': 'application/json' } });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '{}');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].timeout, undefined);
    assert.equal(server.requests[0].body?.a, 1, 'the body arrives');
  } finally { mock.restoreAll(); await server.close(); }
});

test('a server that answers late and slowly: the turn finishes (headers after 1.5 s, then tokens)', async () => {
  const server = await serve(async (_req, res) => {
    await sleep(1500); // the model reads its prompt; nothing is sent meanwhile
    sseHead(res);
    sseEvent(res, { choices: [{ delta: { content: 'Hel' } }] });
    await sleep(100);
    sseEvent(res, { choices: [{ delta: { content: 'lo' }, finish_reason: 'stop' }] });
    res.end();
  });
  try {
    const engine = new CompatibleEngine({ apiKey: async () => undefined });
    const acc = account({ provider: 'ollama', auth: 'local', baseUrl: `${server.url}/v1` });
    const result = await engine.run(turnInput({ account: acc, model: 'local-model', effort: 'none' }).input);
    assert.equal(result.stop, 'done');
    assert.equal(result.text, 'Hello');
  } finally { await server.close(); }
});

test('the body streams (the first chunk is read before the server ends) and the caller\'s signal ends the request', async () => {
  const server = await serve(async (_req, res) => { sseHead(res); sseEvent(res, { n: 1 }); await sleep(5000); res.end(); });
  const stop = new AbortController();
  try {
    const response = await streamFetch(`${server.url}/s`, { method: 'GET', signal: stop.signal });
    const reader = response.body!.getReader();
    const first = await reader.read();
    assert.equal(first.done, false);
    assert.match(new TextDecoder().decode(first.value), /"n":1/);
    stop.abort();
    await assert.rejects(reader.read());
    const late = new AbortController();
    late.abort();
    await assert.rejects(streamFetch(`${server.url}/s`, { method: 'GET', signal: late.signal }));
  } finally { await server.close(); }
});

/** A port nothing listens on: bind one, then let it go. */
async function closedPort(): Promise<number> {
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as net.AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

test('task 3.4.32 on #475: a stopped server (connection refused) still reaches noAnswer as "unreachable"; a cut by the caller or a timeout does not', async () => {
  const url = `http://127.0.0.1:${await closedPort()}/v1/chat/completions`;
  const never = new AbortController().signal;
  const refused = await postJson(streamFetch, url, {}, {}, never).catch((error) => error);
  assert.equal(refused.data.details?.unreachable, true, 'nothing listens: Ollama is not running');
  // A server that stays silent, ended by a timeout signal (the model list's 12 s kind): busy, not missing.
  const server = await serve(async () => { await sleep(5000); });
  try {
    const cause = await streamFetch(`${server.url}/x`, { method: 'GET', signal: AbortSignal.timeout(100) }).catch((error) => error);
    assert.equal(noAnswer('no answer', cause).data.details?.unreachable, undefined, `${(cause as Error).name} is a slow server`);
  } finally { await server.close(); }
});

test('Felix 09.12.2026: a body that is not text is refused out loud, not dropped', async () => {
  await assert.rejects(Promise.resolve().then(() => streamFetch('http://127.0.0.1:9/x', { method: 'POST', body: new Uint8Array([1]) as unknown as string })), TypeError);
});
