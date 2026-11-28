// HttpServer routes over real node:http on an ephemeral loopback port (fakes behind it). Owner 27.11.2026: the PC serves
// data only – no interface page, no worker, no hash list, no call without a token.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SANDBOX_CSP, sandboxDocument } from '../../../src/runtime/http/sandbox.ts';
import { SANDBOX_URL_TTL_MS, sandboxTokens } from '../../../src/runtime/http/sandbox-token.ts';
import { BLOB_ID, BLOB_TEXT, DEVICE_TOKEN, LAUNCH_TOKEN, MESSAGE_ID, fixture, request } from './fixture.ts';

test('the PC hands out no interface: the page, its files, a worker or a hash list are 404 – also with app/ui on disk', async () => {
  const f = fixture();
  try {
    const { port } = await f.server.listen();
    assert.equal(f.server.port, port);
    for (const path of ['/', '/index.html', '/main.js', '/sw.js', '/manifest.webmanifest', '/ui-hashes.json', '/chats/ch_01jab3k9z7mx2c4q', '/sandbox/wf.js']) {
      const reply = await request(port, { path });
      assert.equal(reply.status, 404, path);
      assert.doesNotMatch(reply.text, /Workforce/, path);
    }
    assert.equal((await request(port, { path: '/files/not-a-hash' })).status, 404);
    assert.equal((await request(port, { path: '/ws' })).status, 426);
  } finally {
    await f.close();
  }
});

test('path traversal never reaches a file', async () => {
  const f = fixture();
  try {
    const { port } = await f.server.listen();
    for (const path of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/turn/..%2f..%2fsecret.txt', '/%2e%2e%5csecret.txt', '/.env', '/foo%00.js']) {
      const reply = await request(port, { path });
      assert.notEqual(reply.status, 200, path);
      assert.doesNotMatch(reply.text, /top secret/, path);
    }
  } finally {
    await f.close();
  }
});

test('Host header allowlist rejects DNS rebinding on every route', async () => {
  const f = fixture();
  try {
    const { port } = await f.server.listen();
    for (const path of ['/.well-known/workforce', `/files/${BLOB_ID}?token=${DEVICE_TOKEN}`]) {
      const reply = await request(port, { path, headers: { host: `evil.example:${port}` } });
      assert.equal(reply.status, 403, path);
      assert.equal(reply.json().error.code, 'forbidden');
    }
    assert.equal((await request(port, { method: 'POST', path: '/rpc', headers: { host: 'attacker.test', 'content-type': 'application/json' }, body: '{}' })).status, 403);
    assert.equal((await request(port, { path: '/.well-known/workforce', headers: { host: `localhost:${port}` } })).status, 200);
    assert.equal((await request(port, { path: '/.well-known/workforce', headers: { host: `[::1]:${port}` } })).status, 200);
    assert.equal((await request(port, { path: '/.well-known/workforce', headers: { host: 'desk.tail1234.ts.net.evil.example' } })).status, 403);
  } finally {
    await f.close();
  }
});

test('foreign Origin is refused for state-changing requests', async () => {
  const f = fixture();
  try {
    const { port } = await f.server.listen();
    const body = JSON.stringify({ id: 1, method: 'system.info' });
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${DEVICE_TOKEN}` };
    const foreign = await request(port, { method: 'POST', path: '/rpc', headers: { ...headers, origin: 'https://evil.example' }, body });
    assert.equal(foreign.status, 403);
    const same = await request(port, { method: 'POST', path: '/rpc', headers: { ...headers, origin: `http://localhost:${port}` }, body });
    assert.equal(same.status, 200);
  } finally {
    await f.close();
  }
});

test('POST /rpc without a token is 401: there is no tokenless route (no pairing link, no join)', async () => {
  const f = fixture();
  try {
    const { port } = await f.server.listen();
    for (const method of ['pwa.exchange', 'people.join', 'system.info']) {
      const reply = await request(port, { method: 'POST', path: '/rpc', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 7, method, params: {} }) });
      assert.equal(reply.status, 401, method);
    }
    assert.equal(f.rpc.attached.length, 0);
    assert.equal((await request(port, { path: '/rpc' })).status, 405);
  } finally {
    await f.close();
  }
});

test('/files streams blobs with auth, Range support and protective headers', async () => {
  const f = fixture();
  try {
    const { port } = await f.server.listen();
    assert.equal((await request(port, { path: `/files/${BLOB_ID}` })).status, 401);
    assert.equal((await request(port, { path: `/files/${BLOB_ID}?token=wrong-token-0123456789` })).status, 401);

    const whole = await request(port, { path: `/files/${BLOB_ID}`, headers: { authorization: `Bearer ${DEVICE_TOKEN}` } });
    assert.equal(whole.status, 200);
    assert.equal(whole.text, BLOB_TEXT);
    assert.equal(whole.headers['content-type'], 'audio/webm');
    assert.equal(whole.headers['accept-ranges'], 'bytes');
    assert.match(String(whole.headers['content-disposition']), /^inline; filename="clip _.webm"; filename\*=UTF-8''clip%20%C3%A4.webm$/);
    assert.match(String(whole.headers['content-security-policy']), /sandbox/);

    const part = await request(port, { path: `/files/${BLOB_ID}?token=${DEVICE_TOKEN}`, headers: { range: 'bytes=2-5' } });
    assert.equal(part.status, 206);
    assert.equal(part.text, '2345');
    assert.equal(part.headers['content-range'], `bytes 2-5/${BLOB_TEXT.length}`);

    const suffix = await request(port, { path: `/files/${BLOB_ID}?token=${DEVICE_TOKEN}`, headers: { range: 'bytes=-3' } });
    assert.equal(suffix.text, 'xyz');
    const bad = await request(port, { path: `/files/${BLOB_ID}?token=${DEVICE_TOKEN}`, headers: { range: 'bytes=999-' } });
    assert.equal(bad.status, 416);
    assert.equal(bad.headers['content-range'], `bytes */${BLOB_TEXT.length}`);

    // The launch token is owner scope from this computer.
    assert.equal((await request(port, { path: `/files/${BLOB_ID}`, headers: { authorization: `Bearer ${LAUNCH_TOKEN}` } })).status, 200);
    assert.equal((await request(port, { path: `/files/${'b'.repeat(64)}?token=${DEVICE_TOKEN}` })).status, 404);
  } finally {
    await f.close();
  }
});

test('/mcp forwards token + body to the hub; GET is 405; bearer works on /mcp', async () => {
  const f = fixture();
  try {
    const { port } = await f.server.listen();
    const lease = 'lease-token-0123456789abcdef';
    const call = await request(port, { method: 'POST', path: `/mcp/${lease}`, headers: { 'content-type': 'application/json', 'mcp-protocol-version': '2025-06-18' }, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }) });
    assert.equal(call.status, 200);
    assert.equal(call.headers['mcp-session-id'], 'session-1');
    assert.deepEqual(call.json(), { jsonrpc: '2.0', id: 3, result: { ok: true } });
    assert.equal(f.mcpCalls[0].token, lease);
    assert.equal(f.mcpCalls[0].headers?.['mcp-protocol-version'], '2025-06-18');

    const bearer = await request(port, { method: 'POST', path: '/mcp', headers: { authorization: `Bearer ${lease}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
    assert.equal(bearer.status, 202);
    assert.equal(bearer.text, '');
    assert.equal(f.mcpCalls[1].token, lease);
    assert.equal(f.mcpCalls[1].headers?.authorization, undefined); // never forwarded

    const unknown = await request(port, { method: 'POST', path: '/mcp', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' });
    assert.equal(unknown.status, 401);
    const parse = await request(port, { method: 'POST', path: `/mcp/${lease}`, headers: { 'content-type': 'application/json' }, body: '{' });
    assert.equal(parse.status, 400);
    assert.equal(parse.json().error.code, -32700);
    const get = await request(port, { path: `/mcp/${lease}` });
    assert.equal(get.status, 405);
    assert.equal(get.headers.allow, 'POST');
  } finally {
    await f.close();
  }
});

test('a request a local proxy (tailscale serve) forwards is no request of this computer: 403 on every route', async () => {
  const f = fixture();
  try {
    const { port } = await f.server.listen();
    const lease = 'lease-token-0123456789abcdef';
    const forwarded = { 'x-forwarded-for': '100.64.0.9' };
    const mcp = await request(port, { method: 'POST', path: `/mcp/${lease}`, headers: { ...forwarded, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
    assert.equal(mcp.status, 403);
    assert.equal(f.mcpCalls.length, 0);
    assert.equal((await request(port, { path: `/files/${BLOB_ID}`, headers: { ...forwarded, authorization: `Bearer ${DEVICE_TOKEN}` } })).status, 403);
    assert.equal((await request(port, { path: `/files/${BLOB_ID}`, headers: { 'tailscale-user-login': 'a@b', authorization: `Bearer ${DEVICE_TOKEN}` } })).status, 403);
  } finally {
    await f.close();
  }
});

test('/.well-known/workforce and POST /peer/pair go to pairing with the remote address', async () => {
  const f = fixture();
  try {
    const { port } = await f.server.listen();
    const known = await request(port, { path: '/.well-known/workforce' });
    assert.equal(known.status, 200);
    assert.equal(known.json().app, 'workforce');
    const pair = await request(port, { method: 'POST', path: '/peer/pair', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'link', device: {}, mac: 'x' }) });
    assert.equal(pair.status, 200);
    assert.deepEqual(pair.json(), { ok: true });
    assert.deepEqual(f.pairCalls, [{ body: { kind: 'link', device: {}, mac: 'x' }, remote: { address: '127.0.0.1' } }]);
    const tooBig = await request(port, { method: 'POST', path: '/peer/pair', headers: { 'content-type': 'application/json', 'content-length': String(65 * 1024) }, body: 'x'.repeat(65 * 1024) }).catch(() => ({ status: 413 }));
    assert.equal(tooBig.status, 413);
    assert.equal(f.pairCalls.length, 1);
  } finally {
    await f.close();
  }
});

test('/sandbox/app serves the app block in an opaque-origin sandbox document', async () => {
  const f = fixture();
  try {
    const { port } = await f.server.listen();
    const tokens = sandboxTokens(f.services);
    const app = await request(port, { path: tokens.mint(MESSAGE_ID, 0).url });
    assert.equal(app.status, 200);
    assert.equal(app.headers['content-security-policy'], SANDBOX_CSP);
    assert.equal(app.headers['cache-control'], 'no-store');
    assert.match(app.text, /<button>Go<\/button>/);
    assert.match(app.text, /window\.wf = \{ ready: true \}/);
    assert.doesNotMatch(app.text, /\/\/ <\/script> inside/); // inline helper is escaped
    assert.equal((await request(port, { path: tokens.mint(MESSAGE_ID, 1).url })).status, 404);
    assert.equal((await request(port, { path: '/sandbox/app?m=../x&i=0' })).status, 400);
  } finally {
    await f.close();
  }
});

test('/sandbox/app needs a valid unexpired capability token: the message id alone gets 403', async () => {
  const f = fixture();
  try {
    const { port } = await f.server.listen();
    const tokens = sandboxTokens(f.services);
    const { url } = tokens.mint(MESSAGE_ID, 0);
    const query = new URL(url, 'http://x').searchParams;
    const bare = await request(port, { path: `/sandbox/app?m=${MESSAGE_ID}&i=0` });
    assert.equal(bare.status, 403);
    assert.equal(bare.json().error.code, 'forbidden');
    assert.doesNotMatch(bare.text, /<button>/);
    // The token is bound to message + block + expiry.
    assert.equal((await request(port, { path: `/sandbox/app?m=${MESSAGE_ID}&i=1&e=${query.get('e')}&t=${query.get('t')}` })).status, 403);
    assert.equal((await request(port, { path: `/sandbox/app?m=${MESSAGE_ID}&i=0&e=${Number(query.get('e')) + 60_000}&t=${query.get('t')}` })).status, 403);
    assert.equal((await request(port, { path: `${url.replace(/t=[^&]+/, `t=${'A'.repeat(43)}`)}` })).status, 403);
    // HEAD follows the same rule.
    assert.equal((await request(port, { method: 'HEAD', path: url })).status, 200);
    assert.equal((await request(port, { method: 'HEAD', path: `/sandbox/app?m=${MESSAGE_ID}&i=0` })).status, 403);
    // Valid for 10 minutes of runtime time.
    f.clock.advance(SANDBOX_URL_TTL_MS - 1);
    assert.equal((await request(port, { path: url })).status, 200);
    f.clock.advance(1);
    assert.equal((await request(port, { path: url })).status, 403);
  } finally {
    await f.close();
  }
});

test('a Host name from allowedHosts (a domain in front of the app) is served; others still get 403', async () => {
  let names: string[] = [];
  const f = fixture({ allowedHosts: () => names });
  try {
    const { port } = await f.server.listen();
    const magic = { host: `phone.example.org:${port}` };
    assert.equal((await request(port, { path: '/.well-known/workforce', headers: magic })).status, 403);
    names = ['phone.example.org'];
    assert.equal((await request(port, { path: '/.well-known/workforce', headers: magic })).status, 200);
    assert.equal((await request(port, { path: '/.well-known/workforce', headers: { host: `evil.example:${port}` } })).status, 403);
  } finally {
    await f.close();
  }
});

test('sandboxDocument puts the helper into <head>, never into a <header> element', () => {
  const doc = sandboxDocument('<html><body><header>Top</header><script>wf.ready()</script></body></html>', 'window.wf={}');
  assert.match(doc, /^<html><head><meta charset="utf-8">.*<script>window\.wf=\{\}<\/script><\/head><body><header>Top<\/header>/);
  const withHead = sandboxDocument('<!doctype html><html lang="en"><head><title>x</title></head><body></body></html>', 'h()');
  assert.match(withHead, /<head><meta charset="utf-8">[^]*<script>h\(\)<\/script><title>x<\/title>/);
  const fragment = sandboxDocument('<button>Go</button>', undefined);
  assert.equal(fragment, '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><button>Go</button></body></html>');
});
