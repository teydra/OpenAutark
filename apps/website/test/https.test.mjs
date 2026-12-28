import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../worker/https.mjs';
const ask = (url, init) => worker.fetch(new Request(url, init));
test('keeps host, path and query', async () => {
  for (const [from, to] of [
    ['http://openautark.com/', 'https://openautark.com/'],
    ['http://openautark.com/get/windows', 'https://openautark.com/get/windows'],
    ['http://www.openautark.com/pair/?a=1&b=%20x', 'https://www.openautark.com/pair/?a=1&b=%20x'],
    ['http://openautark.com:8080/x', 'https://openautark.com/x'],
    ['http://openautark.com//evil.example/x', 'https://openautark.com//evil.example/x'],
  ]) { const r = await ask(from); assert.equal(r.status, 301); assert.equal(r.headers.get('location'), to); }
});
test('a POST keeps its method', async () => assert.equal((await ask('http://openautark.com/x', { method: 'POST', body: 'a' })).status, 308));
test('https and certificate checks go through untouched', async () => {
  const real = globalThis.fetch; const seen = [];
  globalThis.fetch = async (r) => { seen.push(r.url); return new Response('ok'); };
  try {
    for (const u of ['https://openautark.com/a', 'http://openautark.com/.well-known/acme-challenge/t']) assert.equal((await ask(u)).status, 200);
    assert.equal(seen.length, 2);
  } finally { globalThis.fetch = real; }
});
test('only plain http of the two website names reaches it', () => {
  const { routes } = JSON.parse(readFileSync(new URL('../worker/https.wrangler.jsonc', import.meta.url), 'utf8'));
  assert.deepEqual(routes.map((r) => r.pattern), ['http://openautark.com/*', 'http://www.openautark.com/*']);
});
