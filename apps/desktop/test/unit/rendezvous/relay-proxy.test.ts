// 2.1.87 (21.12.2026): a cloud VM reaches the meeting server only through an HTTP CONNECT proxy (HTTPS_PROXY, NO_PROXY). The
// real RelayClient against the real server (services/remote-relay) on loopback, through a tiny CONNECT proxy: it connects
// through the proxy, NO_PROXY bypasses it, a 403 of the proxy becomes the reason in the state and the log, Basic auth goes
// along (never into a log line), and a wss target speaks TLS inside the tunnel. Plus the NO_PROXY rules themselves.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import WebSocket, { WebSocketServer } from 'ws';
import { generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { RelayClient } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import { bypassed, proxyAgent, proxyFor } from '../../../src/runtime/http/env-proxy.ts';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { startRelay, until } from './rig.ts';

interface Proxy { url: string; port: number; seen: Array<{ target: string; auth?: string }>; close(): Promise<void> }

/** A CONNECT proxy on loopback: pipes to the target, or refuses (403 with the cloud proxy's words), or wants Basic auth. */
async function startProxy(options: { refuse?: boolean; auth?: string } = {}): Promise<Proxy> {
  const seen: Proxy['seen'] = [];
  const sockets = new Set<net.Socket>();
  const server = http.createServer((_req, res) => { res.writeHead(405); res.end(); });
  server.on('connect', (req: http.IncomingMessage, client: net.Socket, head: Buffer) => {
    sockets.add(client);
    const auth = req.headers['proxy-authorization'];
    seen.push({ target: String(req.url), ...(auth ? { auth } : {}) });
    if (options.refuse) {
      client.end('HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\nconnection: close\r\n\r\n(agent proxy: no rule or network setting allows this host)');
      return;
    }
    if (options.auth && auth !== `Basic ${Buffer.from(options.auth).toString('base64')}`) {
      client.end('HTTP/1.1 407 Proxy Authentication Required\r\nconnection: close\r\n\r\n');
      return;
    }
    const [host, port] = String(req.url).split(':');
    const upstream = net.connect(Number(port), host!, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    sockets.add(upstream);
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as net.AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`, port, seen,
    close: () => new Promise<void>((resolve) => { for (const socket of sockets) socket.destroy(); server.close(() => resolve()); }),
  };
}

const PROXY_VARS = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy'];

/** Runs `body` with exactly these proxy variables (the others removed), then restores the environment. */
async function withEnv(vars: Record<string, string>, body: () => Promise<void>): Promise<void> {
  const saved = Object.fromEntries(PROXY_VARS.map((name) => [name, process.env[name]]));
  for (const name of PROXY_VARS) delete process.env[name];
  Object.assign(process.env, vars);
  try { await body(); } finally {
    for (const name of PROXY_VARS) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; }
  }
}

function recordingLog(): { log: Logger; lines: string[] } {
  const lines: string[] = [];
  const put = (level: string) => (message: string, fields?: unknown) => { lines.push(`${level} ${message} ${JSON.stringify(fields ?? {})}`); };
  return { log: { debug: put('debug'), info: put('info'), warn: put('warn'), error: put('error') } as Logger, lines };
}

function client(log: Logger): RelayClient {
  const keys = generateEd25519();
  return new RelayClient({
    identity: { publicKey: rawPublic(keys.publicKey), sign: (data: Uint8Array) => signEd25519(keys.privateKey, data) },
    log, random: () => 0.5,
    events: { changed: () => undefined, presence: () => undefined, incoming: () => undefined, pair: async () => ({ ok: true }) },
  });
}

test('the real meeting server is reached through HTTP_PROXY; NO_PROXY goes direct', async () => {
  const relay = await startRelay();
  const proxy = await startProxy();
  try {
    await withEnv({ HTTP_PROXY: proxy.url }, async () => {
      const pc = client(recordingLog().log);
      pc.configure(relay.url);
      await until(() => pc.state().status, (status) => status === 'connected', 'connected through the proxy');
      assert.deepEqual(proxy.seen.map((entry) => entry.target), [`127.0.0.1:${relay.port}`]);
      pc.stop();
    });
    await withEnv({ http_proxy: proxy.url, no_proxy: 'localhost,127.0.0.0/8' }, async () => {
      const pc = client(recordingLog().log);
      pc.configure(relay.url);
      await until(() => pc.state().status, (status) => status === 'connected', 'connected directly');
      assert.equal(proxy.seen.length, 1, 'the proxy saw no second CONNECT');
      pc.stop();
    });
    await withEnv({ HTTPS_PROXY: proxy.url }, async () => { // a ws:// server takes HTTP_PROXY only
      const pc = client(recordingLog().log);
      pc.configure(relay.url);
      await until(() => pc.state().status, (status) => status === 'connected', 'connected directly');
      assert.equal(proxy.seen.length, 1);
      pc.stop();
    });
  } finally { await proxy.close(); await relay.close(); }
});

test('a proxy that refuses the meeting server gives its own reason in the state and one log line', async () => {
  const relay = await startRelay();
  const proxy = await startProxy({ refuse: true });
  try {
    await withEnv({ HTTP_PROXY: proxy.url }, async () => {
      const { log, lines } = recordingLog();
      const pc = client(log);
      pc.configure(relay.url);
      const state = await until(() => pc.state(), (value) => value.status === 'error', 'the refusal');
      assert.match(state.error ?? '', new RegExp(`^The meeting server is not reachable: proxy refused 127\\.0\\.0\\.1:${relay.port}: 403 Forbidden \\(agent proxy: no rule or network setting allows this host\\) – allow this host`));
      const warned = lines.filter((line) => line.startsWith('warn meeting server not reachable'));
      assert.equal(warned.length, 1);
      assert.match(warned[0]!, /403 Forbidden/);
      pc.stop();
    });
  } finally { await proxy.close(); await relay.close(); }
});

test('the proxy URL\'s user and password go as Basic auth, never into the state or a log line', async () => {
  const relay = await startRelay();
  const proxy = await startProxy({ auth: 'agent:s3cr@t' });
  try {
    await withEnv({ HTTP_PROXY: `http://agent:s3cr%40t@127.0.0.1:${proxy.port}` }, async () => {
      const { log, lines } = recordingLog();
      const pc = client(log);
      pc.configure(relay.url);
      await until(() => pc.state().status, (status) => status === 'connected', 'connected with auth');
      assert.equal(proxy.seen[0]?.auth, `Basic ${Buffer.from('agent:s3cr@t').toString('base64')}`);
      pc.stop();
      assert.ok(!lines.join('\n').includes('s3cr'));
    });
    await withEnv({ HTTP_PROXY: `http://agent:wrong@127.0.0.1:${proxy.port}` }, async () => {
      const { log, lines } = recordingLog();
      const pc = client(log);
      pc.configure(relay.url);
      const state = await until(() => pc.state(), (value) => value.status === 'error', 'the 407');
      assert.match(state.error ?? '', /407 Proxy Authentication Required/);
      assert.ok(!`${state.error}${lines.join('\n')}`.includes('wrong'));
      pc.stop();
    });
  } finally { await proxy.close(); await relay.close(); }
});

test('a proxy that does not answer counts against the handshake timeout and is named', async () => {
  const silent = net.createServer((socket) => { socket.resume(); socket.on('error', () => undefined); }); // takes the connection, never answers
  await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
  const port = (silent.address() as net.AddressInfo).port;
  try {
    const agent = proxyAgent('ws://example.test/autark', { HTTP_PROXY: `http://127.0.0.1:${port}` })!;
    const ws = new WebSocket('ws://example.test/autark', { agent, handshakeTimeout: 300 });
    const error = await new Promise<Error>((resolve) => ws.once('error', resolve));
    assert.match(error.message, /^proxy http:\/\/127\.0\.0\.1:\d+ did not open a tunnel to example\.test:80 in time$/);
  } finally { await new Promise<void>((resolve) => silent.close(() => resolve())); }
});

test('wss: TLS to the target inside the tunnel, with its host name', async (t) => {
  const openssl = spawnSync('openssl', ['version'], { encoding: 'utf8' });
  if (openssl.status !== 0) { t.skip('no openssl here to make a test certificate'); return; }
  const dir = mkdtempSync(path.join(os.tmpdir(), 'relay-proxy-'));
  const proxy = await startProxy();
  try {
    const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost', '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem')], { encoding: 'utf8' });
    if (made.status !== 0) { t.skip(`openssl could not make a certificate: ${made.stderr.slice(0, 120)}`); return; }
    const cert = readFileSync(path.join(dir, 'cert.pem'));
    const server = https.createServer({ cert, key: readFileSync(path.join(dir, 'key.pem')) });
    const names: string[] = [];
    server.on('secureConnection', (socket) => names.push(String((socket as unknown as { servername?: string }).servername)));
    const wss = new WebSocketServer({ server });
    wss.on('connection', (socket) => socket.send('hello'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as net.AddressInfo).port;
    try {
      // 'localhost' resolves at the proxy (its CONNECT target), the certificate is checked for 'localhost' here
      const url = `wss://localhost:${port}/autark`;
      const agent = proxyAgent(url, { HTTPS_PROXY: proxy.url, NO_PROXY: '10.0.0.0/8' })!;
      assert.ok(agent);
      const ws = new WebSocket(url, { agent, ca: cert, handshakeTimeout: 5_000 });
      const first = await new Promise<string>((resolve, reject) => { ws.once('message', (data) => resolve(String(data))); ws.once('error', reject); });
      assert.equal(first, 'hello');
      assert.deepEqual(proxy.seen.map((entry) => entry.target), [`localhost:${port}`]);
      assert.deepEqual(names, ['localhost']);
      ws.terminate();
    } finally { wss.close(); await new Promise<void>((resolve) => server.close(() => resolve())); }
  } finally { await proxy.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('which proxy, if any: HTTPS_PROXY for wss, HTTP_PROXY for ws, ALL_PROXY only as http, NO_PROXY first', () => {
  const relay = 'wss://telecoding-relay.onrender.com/autark';
  assert.equal(proxyFor(relay, {}), undefined);
  assert.equal(proxyFor(relay, { HTTPS_PROXY: 'http://127.0.0.1:38389' })?.host, '127.0.0.1:38389');
  assert.equal(proxyFor(relay, { https_proxy: 'http://proxy:8088', HTTPS_PROXY: 'http://other:1' })?.host, 'proxy:8088'); // lower case first, like curl
  assert.equal(proxyFor(relay, { HTTPS_PROXY: 'proxy:8088' })?.href, 'http://proxy:8088/'); // no scheme: http
  assert.equal(proxyFor(relay, { HTTP_PROXY: 'http://proxy:8088' }), undefined);
  assert.equal(proxyFor('ws://relay.test/autark', { HTTP_PROXY: 'http://proxy:8088' })?.host, 'proxy:8088');
  assert.equal(proxyFor(relay, { ALL_PROXY: 'http://proxy:8088' })?.host, 'proxy:8088');
  const warned: string[] = [];
  const warn = (line: string, fields?: Record<string, unknown>) => warned.push(`${line} ${JSON.stringify(fields)}`);
  assert.equal(proxyFor(relay, { ALL_PROXY: 'socks5://user:pw@127.0.0.1:1080' }, warn), undefined);
  assert.equal(proxyFor(relay, { ALL_PROXY: 'socks5://user:pw@127.0.0.1:1080' }, warn), undefined);
  assert.equal(warned.length, 1, 'one line per process');
  assert.ok(!warned[0]!.includes('pw'));
  const cloud = 'localhost,127.0.0.1,::1,api.anthropic.com,.npmjs.org,registry.yarnpkg.com,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10';
  assert.equal(proxyFor(relay, { HTTPS_PROXY: 'http://127.0.0.1:38389', NO_PROXY: cloud })?.port, '38389');
  assert.equal(proxyFor('wss://10.1.2.3/autark', { HTTPS_PROXY: 'http://127.0.0.1:38389', NO_PROXY: cloud }), undefined);
  assert.equal(proxyFor('wss://registry.npmjs.org/x', { HTTPS_PROXY: 'http://127.0.0.1:38389', NO_PROXY: cloud }), undefined);
  assert.equal(proxyFor(relay, { HTTPS_PROXY: 'http://127.0.0.1:38389', NO_PROXY: '*' }), undefined);
  assert.equal(proxyFor('ftp://relay.test', { ALL_PROXY: 'http://proxy:8088' }), undefined);
});

test('NO_PROXY: exact host, domain with or without a dot, host:port, IPv4 ranges', () => {
  assert.equal(bypassed('telecoding-relay.onrender.com', 443, 'onrender.com'), true);
  assert.equal(bypassed('telecoding-relay.onrender.com', 443, '.onrender.com'), true);
  assert.equal(bypassed('telecoding-relay.onrender.com', 443, '*.onrender.com'), true);
  assert.equal(bypassed('onrender.com', 443, '.onrender.com'), true);
  assert.equal(bypassed('notonrender.com', 443, 'onrender.com'), false);
  assert.equal(bypassed('Relay.Test.', 443, 'relay.test'), true);
  assert.equal(bypassed('relay.test', 443, 'relay.test:443'), true);
  assert.equal(bypassed('relay.test', 8443, 'relay.test:443'), false);
  assert.equal(bypassed('172.20.0.5', 443, '172.16.0.0/12'), true);
  assert.equal(bypassed('172.32.0.5', 443, '172.16.0.0/12'), false);
  assert.equal(bypassed('100.127.255.255', 443, '100.64.0.0/10'), true);
  assert.equal(bypassed('100.128.0.1', 443, '100.64.0.0/10'), false);
  assert.equal(bypassed('10.0.0.1', 443, '10.0.0.1'), true);
  assert.equal(bypassed('10.0.0.1', 443, '10.0.0.1/32'), true);
  assert.equal(bypassed('::1', 443, '::1'), true);
  assert.equal(bypassed('[::1]', 443, '[::1]:443'), true);
  assert.equal(bypassed('relay.test', 443, ' a.test  b.test,relay.test '), true);
  assert.equal(bypassed('relay.test', 443, ''), false);
  assert.equal(bypassed('relay.test', 443, undefined), false);
});
