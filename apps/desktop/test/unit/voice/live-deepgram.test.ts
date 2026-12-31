// The live line at Deepgram (src/runtime/voice/live-deepgram.ts) against a server of its own: which word belongs to which piece, what goes
// up, whose key may, and that a line that failed leaves the next one to the ChatGPT plan.
// Owns: these assertions only. Never: the network, a real key.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { DeepgramPieces, deepgramEar, fluxUrl, phonePass, restDeepgram } from '../../../src/runtime/voice/live-deepgram.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { liveHearing, type LiveTold } from '../../../src/runtime/voice/live-hearing.ts';
import { quietLog } from './local-fixture.ts';

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const SECOND = 24_000;
const turn = (turn_index: number, ...words: Array<[string, number]>) => ({ type: 'TurnInfo', turn_index, words: words.map(([word, end]) => ({ word, end })) });
const key = (over: Partial<Account> = {}): Account => ({
  id: 'acc_dg', provider: 'deepgram', label: 'Deepgram', auth: 'api_key', secretId: 'sec_1', personKey: 'sec_1',
  state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1, ...over,
}) as Account;
const having = (accounts: Account[], routing: Record<string, unknown> = {}) => ({
  log: quietLog,
  settings: { get: () => ({ routing: { allowPaidFallback: true, ...routing } }) },
  accounts: { get: (id: string) => accounts.find((one) => one.id === id), list: () => accounts, candidates: () => [], apiKey: () => 'the-key' },
}) as unknown as RuntimeServices;

test('a word belongs to the piece whose sound it ended in, also when it is told after that piece was closed', () => {
  const p = new DeepgramPieces();
  p.sound(2 * SECOND);
  p.heard(turn(0, ['open', 0.6], ['the', 0.9]));
  assert.deepEqual([...p.words], ['open the']);
  p.end();
  p.fresh.clear();
  p.sound(2 * SECOND);
  p.heard(turn(0, ['Open', 0.6], ['the', 0.9], ['orders.', 1.4], ['Then', 2.5]));
  assert.deepEqual([...p.words], ['Open the orders.', 'Then']);
  assert.deepEqual([...p.fresh].sort(), [0, 1]);
  p.fresh.clear();
  p.heard(turn(1, ['close', 3.1]));
  assert.deepEqual([...p.words], ['Open the orders.', 'Then close']);
  assert.deepEqual([...p.fresh], [1], 'only the piece that changed is told again');
});

test('words taken back leave the piece, and an error message ends the trust', () => {
  const p = new DeepgramPieces();
  p.sound(SECOND);
  p.heard(turn(0, ['mark', 0.4], ['been', 0.7]));
  p.heard(turn(0, ['mark', 0.4]));
  assert.deepEqual([...p.words], ['mark']);
  assert.equal(p.heard({ type: 'Connected' }), true);
  assert.equal(p.heard({ type: 'Error', code: 'x' }), false);
});

test('a piece still open keeps its first words however long he speaks', () => {
  const p = new DeepgramPieces();
  p.sound(SECOND);
  p.heard(turn(0, ['first', 0.5]));
  p.sound(200 * SECOND);
  p.heard(turn(1, ['second', 100]));
  p.heard(turn(2, ['third', 200]));
  assert.deepEqual([...p.words], ['first second third']);
});

test('the address: Europe, the page\'s own 24 kHz, nothing kept for training, his language with English beside it', () => {
  const url = new URL(fluxUrl({ provider: 'deepgram' }, 'de'));
  assert.equal(url.origin + url.pathname, 'wss://api.eu.deepgram.com/v2/listen');
  assert.equal(url.searchParams.get('sample_rate'), '24000');
  assert.equal(url.searchParams.get('mip_opt_out'), 'true');
  assert.deepEqual(url.searchParams.getAll('language_hint'), ['de', 'en']);
  assert.deepEqual(new URL(fluxUrl({ provider: 'deepgram' }, 'en')).searchParams.getAll('language_hint'), ['en']);
  assert.deepEqual(new URL(fluxUrl({ provider: 'deepgram' }, undefined)).searchParams.getAll('language_hint'), []);
});

test('who hears: a stored key, unless another ear was chosen, the language is not spoken there, or the key may not be used', () => {
  restDeepgram(0);
  const ear = (accounts: Account[], routing?: Record<string, unknown>, language?: string) => deepgramEar(having(accounts, routing), language)?.id;
  assert.equal(ear([key()]), 'acc_dg');
  assert.equal(ear([]), undefined);
  assert.equal(ear([key({ enabled: false })]), undefined);
  assert.equal(ear([key({ state: 'error' })]), undefined);
  assert.equal(ear([key()], {}, 'nl'), 'acc_dg');
  assert.equal(ear([key()], {}, 'uk'), undefined);
  assert.equal(ear([key()], { stt: 'local' }), undefined);
  assert.equal(ear([key()], { stt: 'openai:gpt-transcribe' }), undefined);
  assert.equal(ear([key()], { stt: 'deepgram:nova-3' }), 'acc_dg');
  assert.equal(ear([key()], { allowPaidFallback: false }), 'acc_dg', 'connected for hearing: that is the yes');
});

async function server(t: TestContext, answer: (sent: Buffer[]) => object | undefined) {
  restDeepgram(0);
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((done) => wss.once('listening', done));
  const seen = { auth: '', path: '', sound: [] as Buffer[] };
  wss.on('connection', (socket, request) => {
    seen.auth = String(request.headers.authorization);
    seen.path = String(request.url).split('?')[0]!;
    socket.send(JSON.stringify({ type: 'Connected' }));
    socket.on('message', (data) => { seen.sound.push(data as Buffer); const told = answer(seen.sound); if (told) socket.send(JSON.stringify(told)); });
  });
  t.after(() => { restDeepgram(0); for (const one of wss.clients) one.terminate(); wss.close(); });
  return { seen, wss, s: having([key({ baseUrl: `http://127.0.0.1:${(wss.address() as AddressInfo).port}/v1` } as Partial<Account>)]) };
}

async function until(ask: () => LiveTold, good: (told: LiveTold) => boolean): Promise<LiveTold> {
  const end = Date.now() + 5000;
  for (;;) {
    const told = ask();
    if (good(told)) return told;
    if (Date.now() > end) assert.fail(`not in time: ${JSON.stringify(told)}`);
    await wait(10);
  }
}

test('the page\'s line runs at Deepgram: sound up as it is, words back by piece', async (t) => {
  const { s, seen } = await server(t, (sent) => (sent.length === 2 ? turn(0, ['open', 0.05], ['it', 0.15]) : undefined));
  const line = { line: 'dg-1', language: 'de' };
  await until(() => liveHearing(s, line), (told) => told.state === 'up');
  const sound = Buffer.alloc(SECOND / 10 * 2, 1).toString('base64');
  liveHearing(s, { ...line, sound, end: true });
  liveHearing(s, { ...line, sound });
  const items: LiveTold['items'] = [];
  await until(() => { const told = liveHearing(s, line); items.push(...told.items); return told; }, () => items.length >= 2);
  assert.deepEqual(items, [{ n: 0, words: 'open' }, { n: 1, words: 'it' }]);
  assert.equal(seen.auth, 'Token the-key');
  assert.equal(seen.path, '/v2/listen');
  assert.deepEqual(seen.sound.map((one) => one.length), [4800, 4800]);
  liveHearing(s, { ...line, close: true });
});

test('a line Deepgram ends is told once, and the next one is left to the plan', async (t) => {
  const { s, wss } = await server(t, () => undefined);
  await until(() => liveHearing(s, { line: 'dg-2' }), (told) => told.state === 'up');
  assert.ok(deepgramEar(s, undefined));
  for (const one of wss.clients) one.close();
  await until(() => liveHearing(s, { line: 'dg-2' }), (told) => told.state === 'gone');
  assert.equal(deepgramEar(s, undefined), undefined, 'it rests');
  assert.ok(deepgramEar(s, undefined, Date.now() + 61_000), 'and is asked again a minute later');
});

/** Deepgram's address for passes, answering with `status` and `told`; what it was asked stands in `asked`. */
async function grants(t: TestContext, status: number, told: object) {
  restDeepgram(0);
  const asked: Array<{ path?: string; auth?: string; body: string }> = [];
  const http = createServer((request, response) => {
    let body = '';
    request.on('data', (part) => { body += String(part); });
    request.on('end', () => {
      asked.push({ path: request.url, auth: request.headers.authorization, body });
      response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(told));
    });
  });
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
  t.after(() => { restDeepgram(0); http.close(); });
  const port = (http.address() as AddressInfo).port;
  return { asked, port, s: having([key({ baseUrl: `http://127.0.0.1:${port}/v1` } as Partial<Account>)]) };
}
const unavailable = (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable' && !/the-key/.test(error.message);

test('the phone\'s pass: ten minutes, fetched with the key, and the key is not in it', async (t) => {
  const { s, asked, port } = await grants(t, 200, { access_token: 'pass-1', expires_in: 600 });
  const now = Date.now(), pass = await phonePass(s, 'de', now);
  assert.deepEqual([pass.token, pass.scheme], ['pass-1', 'Bearer']);
  assert.equal(pass.expiresAt, now + 600_000);
  assert.ok(pass.url.startsWith(`ws://127.0.0.1:${port}/v2/listen?`));
  assert.doesNotMatch(JSON.stringify(pass), /the-key/);
  assert.deepEqual(asked, [{ path: '/v1/auth/grant', auth: 'Token the-key', body: '{"ttl_seconds":600}' }]);
});

test('a key that may not give passes: the phone gets the key itself for ten minutes', async (t) => {
  const { s, port } = await grants(t, 403, { err_code: 'FORBIDDEN' });
  const now = Date.now(), access = await phonePass(s, 'de', now);
  assert.deepEqual([access.token, access.scheme, access.expiresAt], ['the-key', 'Token', now + 600_000]);
  assert.ok(access.url.startsWith(`ws://127.0.0.1:${port}/v2/listen?`));
});

test('a refused key goes nowhere: the phone rests ten minutes, this PC keeps its own line', async (t) => {
  const { s, asked } = await grants(t, 401, { err_code: 'INVALID_AUTH' });
  const now = Date.now();
  await assert.rejects(phonePass(s, 'de', now), unavailable);
  await assert.rejects(phonePass(s, 'de', now + 9 * 60_000), unavailable);
  assert.equal(asked.length, 1, 'not asked again while it rests');
  assert.ok(deepgramEar(s, 'de'), 'the PC\'s own line');
  await assert.rejects(phonePass(s, 'de', now + 11 * 60_000), unavailable);
  assert.equal(asked.length, 2);
});

test('no pass without a key, nor from an answer that holds none', async (t) => {
  restDeepgram(0);
  await assert.rejects(phonePass(having([]), 'de'), unavailable);
  const { s } = await grants(t, 200, {});
  await assert.rejects(phonePass(s, 'de'), unavailable);
});
