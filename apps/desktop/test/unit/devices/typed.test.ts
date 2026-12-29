// Pairing as the app has it (runtime/devices/typed.ts), 29.12.2026: real /pair sockets on this PC alone, no relay, no server.

import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { newDigits, Pairing, PAIR_PATH, type Root, type To } from '../../../src/runtime/devices/typed.ts';
import type { Word } from '../../../src/shared/link/find/messages.ts';
import type { AskerEnd } from '../../../src/shared/link/typed/asker.ts';
import { digitsSecret, type Done } from '../../../src/shared/link/typed/proof.ts';
import { LINGER } from '../../../src/shared/link/typed/rules.ts';
import { PAIRING_VECTORS } from '../../link-vectors/pairing.ts';
import { key } from '../person/people.ts';

// A line stands on after a pairing: LINGER on one side, five minutes on the other. Neither may keep this file open once its tests are done.
const timers = { set: (run: () => void, ms: number) => { const timer = setTimeout(run, ms); return ms < LINGER ? timer : timer.unref(); }, clear: (timer: unknown) => clearTimeout(timer as NodeJS.Timeout) } as never;
const file = JSON.parse(PAIRING_VECTORS.committed()) as { ceremonies: { want: string; asker: string; taker: string; began: { sought: { number: string; fingerprint: string } }; words: { from: string; word: Word }[] }[] };
const company = file.ceremonies.find(({ want }) => want === 'company')!;
const wordOf = (w: string, from: string): Word => company.words.find((line) => line.word.w === w && line.from === from)!.word;
const { w: _w, ...ANSWER } = wordOf('done', 'taker') as Done;
const NUMBER = company.began.sought.number;

async function until(what: () => unknown): Promise<void> {
  for (let i = 0; i < 400; i++) { if (what()) return; await new Promise((resolve) => setTimeout(resolve, 10)); }
  assert.fail('it did not come');
}

class Pc {
  readonly pairing = new Pairing({ timers, now: () => Date.now() });
  readonly http: Server = createServer();
  taken = 0;
  gone = 0;
  async open(): Promise<string> {
    this.http.on('upgrade', (request, socket, head) => { if (request.url === PAIR_PATH && this.pairing.upgrade(request, socket, head, () => { this.gone++; })) this.taken++; });
    await new Promise<void>((resolve) => { this.http.listen(0, '127.0.0.1', resolve); });
    return `127.0.0.1:${(this.http.address() as AddressInfo).port}`;
  }
  stop(): void { this.pairing.stop(); this.http.close(); this.http.closeAllConnections(); }
}

const listens = (pc: Pc, root: Root) => {
  const me = key(company.taker);
  const who = wordOf('who', 'taker') as Extract<Word, { w: 'who' }>;
  return pc.pairing.listen({ root, takes: ['company'], places: 1, me: { key: me.pub, sign: me.sign }, who: () => ({ id: who.id, chain: who.chain }), admit: async () => ANSWER, changed: () => {}, came: () => {}, over: () => {} });
};
const asks = (pc: Pc, to: To, kept: Done[], places: string[] = []) => {
  const me = key(company.asker);
  const { w: _1, proof: _2, key: _3, sig: _4, ...about } = wordOf('mine', 'asker') as Extract<Word, { w: 'mine' }>;
  return pc.pairing.ask({ want: 'company', kind: 'pc', to, places, me: { key: me.pub, sign: me.sign }, about, keep: async (done) => { kept.push(done); } });
};

test('a typed number: found in the home network after it was typed, let in with the digits; the sockets end with it', async () => {
  const [older, newer] = [new Pc(), new Pc()];
  const at = await older.open();
  const { desk, close } = await listens(older, { number: NUMBER, whose: 'company' });
  const digits = newDigits();
  assert.match(digits, /^[0-9]{4}$/);
  const kept: Done[] = [];
  const asking = await asks(newer, { number: NUMBER, digits }, kept);
  asking.at(at);
  asking.at(at); // the search says it again and again: still one socket
  await until(() => desk.list().length);
  assert.deepEqual(desk.list().map(({ q, lane }) => [q, lane]), [[asking.q, 'home']]);
  assert.equal(await desk.enter(asking.q, digitsSecret(digits)), 'right');
  assert.equal((await asking.end).ok, true);
  assert.deepEqual([kept.length, older.taken], [1, 1]);
  await until(() => older.gone === 1);
  close();
  older.stop();
  newer.stop();
});

test('a scanned code goes on by itself; stopped, the root can be opened again', async () => {
  const [older, newer] = [new Pc(), new Pc()];
  const at = await older.open();
  const value = new Uint8Array(16).fill(7) as never;
  (await listens(older, { qr: value })).close();
  const { close } = await listens(older, { qr: value });
  const kept: Done[] = [];
  const fingerprint = new Uint8Array(Buffer.from(company.began.sought.fingerprint, 'hex')) as never; // of the device that shows it, not of the company
  const end: AskerEnd = await (await asks(newer, { qr: value, fingerprint }, kept, [at])).end;
  assert.deepEqual([end.ok, kept.length], [true, 1]);
  close();
  older.stop();
  newer.stop();
});

test('the third wrong entry is known at once on both sides: the last word still goes out, then the sockets end', async () => {
  const [older, newer] = [new Pc(), new Pc()];
  const at = await older.open();
  const { desk, close } = await listens(older, { number: NUMBER, whose: 'company' });
  const asking = await asks(newer, { number: NUMBER, digits: '1234' }, [], [at]);
  await until(() => desk.list().length);
  const began = Date.now();
  const said = [];
  for (const typed of ['0000', '0001', '0002']) said.push(await desk.enter(asking.q, digitsSecret(typed)));
  assert.deepEqual(said, ['wrong', 'wrong', 'over']);
  assert.deepEqual(await asking.end, { ok: false, why: 'wrong' });
  assert.ok(Date.now() - began < 10_000, 'nobody waits for a side that is gone');
  await until(() => older.gone === 1);
  close();
  older.stop();
  newer.stop();
});

test('no web page, no fifth socket from one address, no place outside the own network', async () => {
  const pc = new Pc();
  const at = await pc.open();
  const dial = (headers = {}): Promise<boolean> => new Promise((resolve) => {
    const ws = new WebSocket(`ws://${at}${PAIR_PATH}`, { headers });
    ws.on('error', () => resolve(false));
    ws.once('open', () => resolve(true));
  });
  assert.equal(await dial({ origin: 'https://example.com' }), false);
  const all = await Promise.all(Array.from({ length: 5 }, () => dial()));
  assert.equal(all.filter(Boolean).length, 4);
  pc.stop();

  const newer = new Pc();
  const asking = await asks(newer, { number: NUMBER, digits: '0000' }, []);
  for (const place of ['203.0.113.5:4000', '127.0.0.1:80', 'example.com:4000', '127.0.0.1:4000:1', '127.0.0.1:4000/x']) asking.at(place); // nothing is dialed; a dial of a name would throw or hang
  asking.stop();
  assert.deepEqual(await asking.end, { ok: false, why: 'stopped' });
  newer.stop();
});
