// The live line at Deepgram (src/runtime/voice/live-deepgram.ts) against a server of its own: which word belongs to which piece, what goes
// up, whose key may, and that a line that failed leaves the next one to the ChatGPT plan.
// Owns: these assertions only. Never: the network, a real key.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { DeepgramPieces, deepgramEar, fluxUrl, restDeepgram } from '../../../src/runtime/voice/live-deepgram.ts';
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
  assert.equal(ear([key()], { allowPaidFallback: false }), 'acc_dg', 'the person entered it for hearing: that is the yes');
  assert.equal(ear([key({ personKey: undefined })], { allowPaidFallback: false }), undefined, 'an agent connected it: it waits for the yes');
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
