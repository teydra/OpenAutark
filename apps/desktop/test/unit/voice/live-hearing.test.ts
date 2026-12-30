// Moonwalk's live line on the PC (src/runtime/voice/live-hearing.ts) against a server of its own: one that takes the connection and never
// says "ready" is dropped although the page keeps asking, and the page's next line opens; one that
// ends is told, not dialled again by itself; one that is ready stays.
// Owns: these assertions only. Never: the network, a real login.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { liveHearing, type LiveTold } from '../../../src/runtime/voice/live-hearing.ts';
import { quietLog } from './local-fixture.ts';

const OPEN_MS = 400;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function setup(t: TestContext, ready: (nth: number) => boolean) {
  const home = mkdtempSync(path.join(os.tmpdir(), 'live-hearing-'));
  writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', tokens: { access_token: 'tok', account_id: 'acct' } }));
  const account = { id: 'acc_c', provider: 'codex', label: 'Codex', auth: 'cli', home, state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1 } as Account;
  const services = {
    log: quietLog,
    settings: { get: () => ({ routing: { allowPaidFallback: true } }) },
    accounts: { get: () => account, list: () => [account], candidates: () => [account] },
  } as unknown as RuntimeServices;
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((done) => server.once('listening', done));
  const seen = { dialled: 0 };
  server.on('connection', (socket) => {
    const nth = ++seen.dialled;
    socket.on('message', () => { if (ready(nth)) socket.send(JSON.stringify({ type: 'session.updated' })); });
  });
  t.after(() => { for (const one of server.clients) one.terminate(); server.close(); rmSync(home, { recursive: true, force: true }); });
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const ask = (line: string): LiveTold => liveHearing(services, { line }, url, OPEN_MS);
  /** Asks as the page does, until the line is no longer in `state` or the time is over. */
  const askWhile = async (line: string, state: LiveTold['state'], ms: number): Promise<LiveTold['state']> => {
    const until = Date.now() + ms;
    let now = ask(line).state;
    while (now === state && Date.now() < until) { await wait(20); now = ask(line).state; }
    return now;
  };
  const hangUp = () => { for (const one of server.clients) one.close(); };
  return { ask, askWhile, seen, hangUp, close: (line: string) => liveHearing(services, { line, close: true }) };
}

test('a line that never gets ready is dropped although the page keeps asking, and its next line opens', async (t) => {
  const s = await setup(t, (nth) => nth > 1);
  const from = Date.now();
  assert.equal(await s.askWhile('late-1', 'opening', 5000), 'gone');
  assert.ok(Date.now() - from >= OPEN_MS - 50, 'not before its time');
  assert.equal(s.seen.dialled, 1, 'the page hears it and decides when to dial again');
  assert.equal(await s.askWhile('late-2', 'opening', 3000), 'up');
  assert.equal(s.seen.dialled, 2);
  s.close('late-2');
});

test('a line OpenAI ends is told once, not dialled again behind the page\'s back', async (t) => {
  const s = await setup(t, () => true);
  assert.equal(await s.askWhile('ended', 'opening', 3000), 'up');
  s.hangUp();
  assert.equal(await s.askWhile('ended', 'up', 3000), 'gone');
  assert.equal(s.seen.dialled, 1);
});

test('a line that is ready stays open past that time', async (t) => {
  const s = await setup(t, () => true);
  assert.equal(await s.askWhile('good', 'opening', 3000), 'up');
  assert.equal(await s.askWhile('good', 'up', OPEN_MS * 2), 'up');
  assert.equal(s.seen.dialled, 1);
  s.close('good');
});
