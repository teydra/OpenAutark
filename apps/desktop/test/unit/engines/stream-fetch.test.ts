// 09.12.2026 (task 3.4.32): the HTTP engines' own fetch has no timers. Node's global fetch (undici) cuts a request after 300 s
// without response headers (UND_ERR_HEADERS_TIMEOUT – measured: 301.7 s) – a local model reading a 19k-token prompt on a weak PC
// sends nothing for that long, so its turn was cut at 5:00, read as an overloaded provider and cooled. A request now waits as long
// as stall-watch.ts allows (the one idle rule); only the caller's signal ends it.
// Owns: these assertions only (a real loopback server; the 300 s itself was measured by hand, not waited for here).
// Never: a real model server.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CompatibleEngine } from '../../../src/runtime/engines/http/compatible.ts';
import { streamFetch } from '../../../src/runtime/engines/http/base.ts';
import { account, turnInput } from './fakes.ts';
import { serve, sseEvent, sseHead } from './http-fixture.ts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
