// 24.12.2026: what a phone keeps of its chats' files (pwa/kept-files.ts) – two shares with their limits, a little cleaning at a
// time, a full or silent storage that never stops a file from being shown, and nothing of anybody else's rows touched.
// Owns: these assertions over a storage in memory, with the grant, the clock and the idle moments in the test's hand.
// Never: loads from a PC (phone-kept-chat.test.ts), which line names what (file-lines.test.ts), or a WebView.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryIdb } from './memory-idb.ts';

// inside the Android app (before the modules under test read it)
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Mozilla/5.0 AutarkAndroid/0.3.38', platform: 'Linux armv8l' } });
const idb = memoryIdb();
const { newTake, saveTake } = await import('../../../src/ui/pwa/takes.ts');
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const store = await import('../../../src/ui/pwa/kept-files.ts');
const { keepFile, keptFile, holdsFile, filesReady, dropFiles, fileNamed, linesGone, forgetFiles, restartFileStore, rememberRef, rememberCopy, keptFor, keptRef, pictureRoom, TIDY_FILES, UNUSED_MS } = store;

const HOUR = 60 * 60 * 1000;
const OTHERS = { offline: { v: 5 }, 'take:k1': { mime: 'audio/webm', seconds: 4, at: Date.now() }, 'draft:c1': 'half a line', 'outbox:1': 'a line on its way', 'picture:p1': 'a face', 'unit:messages/m1': 'a line' };
const mine = () => [...idb.rows.keys()].filter((key) => key.startsWith('file')).sort();
const bytesOf = (prefix = '') => mine().filter((key) => key.startsWith(`file:${prefix}`)).map((key) => key.slice(5));
const picture = (size: number) => new Blob([new Uint8Array(size)], { type: 'image/png' });
const voice = (size: number) => new Blob([new Uint8Array(size)], { type: 'audio/webm' });
const MB = 1024 * 1024;
/** Nothing of anybody else fits as long as this file is there. */
const fullWith = (id: string, request = false) => { idb.fault = { name: 'QuotaExceededError', request, when: (key) => !key.startsWith('file') && idb.rows.has(`file:${id}`) }; };
/** A phone with an empty store (beside what others keep there). `grant` 4000 gives each share 400 bytes, a single file 100. */
function phone(grant: number | null = 1e12) {
  const own = { now: 1_000 * HOUR, grant, jobs: [] as Array<() => void> };
  const start = () => {
    own.jobs.length = 0;
    idb.read.length = 0;
    idb.wrote.length = 0;
    restartFileStore({ idle: (job) => { own.jobs.push(job); }, grant: async () => own.grant ?? undefined, now: () => own.now });
  };
  /** One idle moment; true when there was something to do. */
  const idle = async () => { const jobs = own.jobs.splice(0); for (const job of jobs) job(); await rest(); return jobs.length > 0; };
  idb.fault = undefined;
  idb.silent = false;
  idb.late = undefined;
  idb.rows.clear();
  for (const [key, value] of Object.entries(OTHERS)) idb.rows.set(key, value);
  start();
  return { own, start, idle };
}
/** Until everything under way has settled (the storage answers in a few turns). */
const turn = () => new Promise((done) => setImmediate(done));
const rest = async () => { for (let i = 0; i < 60; i++) await turn(); };
const othersStand = () => { for (const [key, value] of Object.entries(OTHERS)) assert.deepEqual(idb.rows.get(key), value, `${key} is untouched`); };

test('a kept file is there at the next start with its kind; a start reads no bytes and a use writes one small row an hour', async () => {
  const { own, start } = phone();
  await keepFile('a', new Blob(['hello'], { type: 'image/png' }));
  start();
  assert.equal(await filesReady(), true);
  assert.deepEqual(idb.read, ['file-facts:a'], 'only the small row');
  const blob = await keptFile('a');
  assert.deepEqual([blob?.type, await blob?.text()], ['image/png', 'hello']);
  await rest();
  assert.deepEqual(idb.wrote, [], 'looked at within the hour: nothing is written');
  own.now += 2 * HOUR;
  await keptFile('a');
  await rest();
  assert.deepEqual(idb.wrote, ['file-facts:a'], 'the last use is written without the bytes');
  assert.equal(await keptFile('b'), undefined);
  othersStand();
});

test('over its share the files not opened for longest go; voice never pushes a picture out', async () => {
  const { own, idle } = phone(4_000);
  await keepFile('p1', picture(100));
  for (const id of ['v1', 'v2', 'v3', 'v4']) { own.now += HOUR; await keepFile(id, voice(100)); }
  await idle();
  assert.deepEqual(bytesOf().sort(), ['p1', 'v1', 'v2', 'v3', 'v4'], 'a full share is not over');
  own.now += HOUR;
  await keptFile('v1'); // the oldest one is played again
  own.now += HOUR;
  await keepFile('v5', voice(100));
  await idle();
  assert.deepEqual(bytesOf().sort(), ['p1', 'v1', 'v3', 'v4', 'v5'], 'v2 was the one not opened for longest');
  assert.deepEqual(mine().filter((key) => key.endsWith(':v2')), [], 'with its small rows');
  assert.equal(await pictureRoom(), 300);
  othersStand();
});

test('what nobody opened for 90 days goes, also with room left', async () => {
  const { own, start, idle } = phone();
  await keepFile('old', voice(10));
  own.now += HOUR;
  await keepFile('newer', voice(10));
  own.now += UNUSED_MS;
  start();
  await filesReady();
  await idle();
  assert.deepEqual(bytesOf(), ['newer']);
});

test('the disk fills up in the middle of a write: no half file, a little room is made, and the next file is kept', async () => {
  const { own, idle } = phone();
  for (const id of ['v1', 'v2', 'v3']) { own.now += HOUR; await keepFile(id, voice(50)); }
  idb.fault = { name: 'QuotaExceededError', when: (key) => key === 'file-facts:v4' }; // the bytes fit, the row after them does not
  await keepFile('v4', voice(40));
  assert.deepEqual([holdsFile('v4'), mine().filter((key) => key.endsWith(':v4'))], [false, []]);
  assert.equal(await keptFile('v4'), undefined);
  await idle();
  assert.deepEqual(bytesOf(), ['v3'], 'twice its size went, the longest not opened first');
  idb.fault = undefined;
  await keepFile('v4', voice(40));
  while (await idle()) { /* until it rests */ }
  assert.deepEqual(bytesOf().sort(), ['v3', 'v4']);

  // nothing left to make room with: the next file does not pay for it
  const again = phone();
  idb.fault = { name: 'QuotaExceededError', when: (key) => key.startsWith('file') };
  await keepFile('x', voice(80));
  idb.fault = undefined;
  await again.idle();
  await keepFile('y', voice(40));
  await again.idle();
  assert.deepEqual(bytesOf(), ['y']);
  othersStand();
});

test('a full disk: an unsent recording and a line on its way get the room of files a PC can give again, and no more than they need', async () => {
  const { own, idle } = phone();
  for (const id of ['v1', 'v2', 'v3', 'v4']) { own.now += HOUR; await keepFile(id, voice(6 * MB)); }
  const take = voice(MB);
  fullWith('v1');
  await saveTake('k2', newTake(take, take.type, 3));
  assert.equal((idb.rows.get('take:k2') as { blob: Blob } | undefined)?.blob, take, 'the recording is stored');
  assert.deepEqual(bytesOf().sort(), ['v3', 'v4'], 'the longest not opened went, the others stay');
  fullWith('v3');
  await pageStorage!.set('outbox:2', 'a second line');
  assert.equal(idb.rows.get('outbox:2'), 'a second line');

  // nothing left to give: refused as without a store of files, and the next file does not pay for it
  await dropFiles(bytesOf());
  await idle();
  idb.fault = { name: 'QuotaExceededError', when: () => true };
  await assert.rejects(pageStorage!.set('outbox:3', 'a third line'), { name: 'QuotaExceededError' });
  await saveTake('k3', newTake(take, take.type, 3));
  assert.equal(idb.rows.has('take:k3'), false);
  idb.fault = undefined;
  await keepFile('y', voice(40));
  while (await idle()) { /* until it rests */ }
  assert.deepEqual(bytesOf(), ['y']);
  othersStand();
});

test('storage that never answers: the first ask waits two seconds, the ones after it none', async () => {
  phone();
  idb.silent = true;
  const from = Date.now();
  assert.equal(await keptFile('a'), undefined);
  const first = Date.now() - from;
  assert.ok(first >= 1_900 && first < 6_000, `${first} ms`);
  const then = Date.now();
  await keepFile('a', voice(10));
  assert.equal(await keptFile('a'), undefined);
  assert.equal(await pictureRoom(), 0);
  assert.ok(Date.now() - then < 500);
});

test('a file goes with the last line that names it, also when the line goes at a later start', async () => {
  const { start } = phone();
  await keepFile('a', voice(10));
  await keepFile('b', voice(10));
  fileNamed('a', [['m1', 'c1'], ['m2', 'c2']]);
  await rest();
  start();
  await linesGone((line) => line === 'm1');
  await rest();
  assert.deepEqual(bytesOf().sort(), ['a', 'b'], 'another chat still shows it');
  start();
  await linesGone((_line, chat) => chat === 'c2');
  assert.deepEqual([bytesOf(), holdsFile('a')], [['b'], false], 'b was never named by a line: only its age or its PC takes it');
});

test('a removed device keeps none of them, also not one on its way to the disk', async () => {
  phone();
  await keepFile('a', voice(10));
  const under = keepFile('b', voice(10));
  await turn();
  await forgetFiles();
  await under;
  await rest();
  assert.deepEqual([mine(), holdsFile('a'), await keptFile('b')], [[], false, undefined]);
  othersStand();
});
