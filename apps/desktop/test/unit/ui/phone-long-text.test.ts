// 25.12.2026: a long text on the phone (lib/file-piece.ts) is read from what the phone keeps (pwa/kept-files.ts), at any
// place in it and without a connection, also when the storage is slow; one opened from the PC is kept for the next time. A
// PC's page asks its PC for every piece, as before.
// Owns: these assertions over a storage in memory and a PC in the test's hand. Never: draws the text (phone-files-view.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryIdb } from './memory-idb.ts';

const as = (userAgent: string) => Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent, platform: 'Linux armv8l' } });
as('Mozilla/5.0 AutarkAndroid/0.3.38'); // inside the Android app, before the modules under test read it
const idb = memoryIdb();
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { pieceAt, piecesAfter } = await import('../../../src/ui/lib/file-piece.ts');
const { PREVIEW_MAX } = await import('../../../src/ui/lib/files.ts');
const { keepFile, restartFileStore } = await import('../../../src/ui/pwa/kept-files.ts');
const { PIECE } = await import('../../../src/ui/workspace/long-text/bytes.ts');

const always = () => true;
const pause = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });
const lost = () => Object.assign(new Error('no connection'), { code: 'unavailable' });
/** A text whose every place looks different. */
const text = (size: number) => { const bytes = new Uint8Array(size); for (let i = 0; i < size; i++) bytes[i] = (i * 7 + (i >> 11)) % 251; return bytes; };
const same = (got: { bytes: Uint8Array; size: number }, whole: Uint8Array, offset: number) => {
  assert.equal(got.size, whole.length);
  assert.ok(Buffer.from(got.bytes).equals(Buffer.from(whole.subarray(offset, offset + PIECE))), `the bytes at ${offset}`);
};
async function until(what: string, holds: () => boolean): Promise<void> {
  const end = Date.now() + 5_000;
  while (!holds()) {
    if (Date.now() > end) assert.fail(`never: ${what}`);
    await pause(5);
  }
}

/** A phone with an empty store and a PC that has `whole`; `asked` are the places it was asked for. */
function phone(whole: Uint8Array) {
  const pc = { online: true, asked: [] as number[] };
  idb.late = undefined;
  idb.rows.clear();
  const start = () => restartFileStore({ idle: () => undefined, grant: async () => 1e12, now: () => Date.now() });
  start();
  const call = async (method: string, params: { offset?: number }) => {
    assert.equal(method, 'files.piece');
    const offset = params.offset ?? 0;
    pc.asked.push(offset);
    if (!pc.online) throw lost();
    return { data: Buffer.from(whole.subarray(offset, offset + PIECE)).toString('base64'), size: whole.length, mime: 'text/plain' };
  };
  Object.assign(rpc, { call });
  /** Asks a lost PC again at once, not after a second. */
  const quick = { rpc, wait: () => pause(5), now: () => Date.now() };
  const keep = async () => { await keepFile('log', new Blob([new Uint8Array(whole)], { type: 'text/plain' })); assert.ok(idb.rows.has('file:log')); start(); };
  return { pc, start, quick, keep };
}
/** The storage hands out the file's bytes only once the returned one is called. */
function slow(): () => void {
  let answer = () => undefined as void;
  const held = new Promise<void>((go) => { answer = go; });
  idb.late = (key) => (key === 'file:log' ? held : undefined);
  return () => answer();
}

for (const size of [3 * PIECE + 500, 9 * PIECE + 1]) {
  test(`a text of ${size} bytes the phone keeps is read from it at any place, without asking a PC`, async () => {
    const whole = text(size);
    const { pc, quick, keep } = phone(whole);
    await keep(); // and the app starts again, in flight mode
    pc.online = false;
    for (const offset of [0, PIECE, PIECE + 77, size - 500, size, size + 9]) same(await pieceAt('log', offset, () => false, quick), whole, offset);
    assert.deepEqual(pc.asked, []);
  });
}

test('a slow storage without a connection: the kept text comes all the same, and the PC is asked no more', async () => {
  const whole = text(3 * PIECE);
  const { pc, quick, keep } = phone(whole);
  await keep();
  pc.online = false;
  const answer = slow();
  let gone = false;
  const read = pieceAt('log', PIECE, () => !gone, quick);
  read.catch(() => undefined);
  await until('the PC is asked beside it', () => pc.asked.length > 2);
  answer();
  const giveUp = setTimeout(() => { gone = true; }, 1_000);
  same(await read, whole, PIECE);
  clearTimeout(giveUp);
  const asked = pc.asked.length;
  await pause(60);
  assert.ok(pc.asked.length <= asked + 1, 'no try goes on behind it');
});

test('a try at the lost PC that ends while the kept bytes are read does not take the text away', async (t) => {
  const whole = text(3 * PIECE);
  const { pc, quick, keep } = phone(whole);
  await keep();
  pc.online = false;
  const answer = slow();
  const read = pieceAt('log', PIECE, always, quick);
  read.catch(() => undefined);
  await until('the PC is asked beside it', () => pc.asked.length > 1);
  const real = Blob.prototype.arrayBuffer;
  t.after(() => { Blob.prototype.arrayBuffer = real; });
  Blob.prototype.arrayBuffer = async function (this: Blob) { await pause(100); return real.call(this); };
  answer();
  same(await read, whole, PIECE);
});

test('a slow storage with a connection: the PC answers in its place', async () => {
  const whole = text(3 * PIECE);
  const { pc, keep } = phone(whole);
  await keep();
  const answer = slow();
  same(await pieceAt('log', PIECE), whole, PIECE);
  assert.deepEqual(pc.asked, [PIECE]);
  answer();
});

test('a text opened from the PC is kept behind its first piece, and read on without a connection', async () => {
  const whole = text(3 * PIECE + 5);
  const { pc, start, quick } = phone(whole);
  const first = await pieceAt('log', 0);
  assert.deepEqual(pc.asked, [0], 'one piece, and it stands there');
  const ask = piecesAfter('log', first);
  same(await ask(0, always), whole, 0);
  await until('the phone keeps it', () => idb.rows.has('file:log'));
  pc.online = false;
  const asked = pc.asked.length;
  same(await ask(2 * PIECE, always), whole, 2 * PIECE);
  same(await ask(0, always), whole, 0);
  start();
  same(await pieceAt('log', 3 * PIECE, () => false, quick), whole, 3 * PIECE);
  assert.equal(pc.asked.length, asked);
});

test('a text over what a page loads by itself is read in pieces only', async () => {
  const whole = text(PREVIEW_MAX + 1);
  const { pc } = phone(whole);
  const ask = piecesAfter('log', await pieceAt('log', 0));
  await ask(0, always);
  same(await ask(PIECE, always), whole, PIECE);
  await pause(60);
  assert.deepEqual(pc.asked, [0, PIECE]);
});

test('a text the phone does not hold, without a connection: asked for until the view closes', async () => {
  const { pc, quick } = phone(text(3 * PIECE));
  pc.online = false;
  await assert.rejects(pieceAt('log', 0, () => pc.asked.length < 4, quick), /no connection/);
  assert.equal(pc.asked.length, 4);
});

test('a PC page asks its PC for every piece and loads nothing beside it', async (t) => {
  const whole = text(3 * PIECE);
  const { pc, keep } = phone(whole);
  await keep();
  as('Mozilla/5.0 Electron/40');
  t.after(() => as('Mozilla/5.0 AutarkAndroid/0.3.38'));
  const ask = piecesAfter('log', await pieceAt('log', 0));
  await ask(0, always);
  same(await ask(PIECE, always), whole, PIECE);
  await pause(60);
  assert.deepEqual(pc.asked, [0, PIECE]);
});
