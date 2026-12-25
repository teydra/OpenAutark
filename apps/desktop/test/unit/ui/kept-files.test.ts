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
const { saveTake } = await import('../../../src/ui/pwa/takes.ts');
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
/** The storage answers for this key once the returned one is called. */
const slowFor = (slow: string) => {
  let answer = () => undefined as void;
  const held = new Promise<void>((go) => { answer = go; });
  idb.late = (key) => (key === slow ? held : undefined);
  return () => answer();
};
const ref = (id: string, size = 10) => ({ id, name: `${id}.mp4`, mime: 'video/mp4', size, createdAt: 1 });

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

test('a phone with far too much cleans a few files at each idle moment, never all at once', async () => {
  const { own, start, idle } = phone(8_000);
  for (let i = 0; i < 40; i++) { own.now += HOUR; await keepFile(`v${String(i).padStart(2, '0')}`, voice(20)); }
  own.grant = 4_000; // the storage grants less from now on: 400 bytes over
  start();
  await filesReady();
  await rest();
  assert.equal(bytesOf().length, 40, 'nothing before the page is idle');
  const left: number[] = [];
  while (await idle()) left.push(bytesOf().length);
  assert.deepEqual(left.slice(0, 3), [40 - TIDY_FILES, 40 - 2 * TIDY_FILES, 20]);
  assert.equal(bytesOf()[0], 'v20', 'the oldest twenty went');
});

test('a file above its size is not kept: a quarter of a share, and never more than 32 MB', async () => {
  phone(4_000);
  await keepFile('v', voice(101));
  assert.deepEqual([holdsFile('v'), mine().length], [false, 0]);
  phone();
  await keepFile('big', voice(store.KEPT_FILE_MAX + 1));
  assert.deepEqual([holdsFile('big'), mine().length], [false, 0]);
  phone(null); // a browser that names no grant
  await keepFile('v', voice(101));
  assert.equal(holdsFile('v'), true);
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
  await saveTake('k2', { blob: take, mime: take.type, seconds: 3, at: Date.now() });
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
  await saveTake('k3', { blob: take, mime: take.type, seconds: 3, at: Date.now() });
  assert.equal(idb.rows.has('take:k3'), false);
  idb.fault = undefined;
  await keepFile('y', voice(40));
  while (await idle()) { /* until it rests */ }
  assert.deepEqual(bytesOf(), ['y']);
  othersStand();
});

test('a full disk: the room counts as made although a picture arrived meanwhile, or another refused line took the last files', async () => {
  phone();
  await keepFile('v1', voice(6 * MB));
  fullWith('v1');
  let answer = slowFor('delete:file:v1');
  const take = voice(MB);
  const saved = saveTake('k2', { blob: take, mime: take.type, seconds: 3, at: Date.now() });
  await rest();
  const came = keepFile('p1', picture(10));
  await rest();
  assert.deepEqual([holdsFile('v1'), holdsFile('p1')], [false, true], 'one goes, one comes: as many as before');
  answer();
  await Promise.all([saved, came]);
  assert.equal((idb.rows.get('take:k2') as { blob: Blob } | undefined)?.blob, take, 'the recording is stored');
  assert.deepEqual(bytesOf(), ['p1']);

  phone();
  await keepFile('v1', voice(6 * MB));
  fullWith('v1');
  answer = slowFor('delete:file:v1');
  const first = pageStorage!.set('outbox:2', 'a second line');
  await rest();
  const second = pageStorage!.set('outbox:3', 'a third line'); // no file is left for it to take
  await rest();
  answer();
  await Promise.all([first, second]);
  assert.deepEqual([idb.rows.get('outbox:2'), idb.rows.get('outbox:3')], ['a second line', 'a third line']);
  phone();
});

test('a full disk refuses two writes at once: room is made for both, not only for the larger one', async () => {
  const { own } = phone();
  const ids = ['v1', 'v2', 'v3', 'v4', 'v5', 'v6'];
  for (const id of ids) { own.now += HOUR; await keepFile(id, voice(6 * MB)); }
  // The storage takes a moment to say what it grants, as a real one does: both are refused before the first file is chosen.
  let grant = () => undefined as void;
  const granted = new Promise<number>((go) => { grant = () => go(1e12); });
  restartFileStore({ idle: () => undefined, grant: () => granted, now: () => own.now });
  await filesReady();
  fullWith('v4'); // 18 MB make room for one of them
  const line = { body: '', held: { a: voice(10 * MB) } };
  const take = voice(9 * MB);
  const both = Promise.all([pageStorage!.set('outbox:2', line), saveTake('k2', { blob: take, mime: take.type, seconds: 3, at: Date.now() })]);
  await rest();
  assert.deepEqual(bytesOf(), ids, 'nothing went yet');
  grant();
  await both;
  assert.equal(idb.rows.get('outbox:2'), line, 'the line is stored');
  assert.equal((idb.rows.get('take:k2') as { blob: Blob } | undefined)?.blob, take, 'the recording is stored');
  assert.deepEqual(bytesOf(), ['v6'], 'and no more went than the two need');
  phone();
});

test('a full disk on a phone slow to list its files: a line waits for the list, but not for ever', async (t) => {
  const { start } = phone();
  await keepFile('v1', voice(6 * MB));
  start();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pass = async (ms: number) => { await rest(); t.mock.timers.tick(ms); await rest(); };
  fullWith('v1');
  const answer = slowFor('file-facts:');
  const line = pageStorage!.set('outbox:2', 'a second line');
  await pass(2_000); // as long as a view waits
  answer();
  await line;
  assert.deepEqual([idb.rows.get('outbox:2'), bytesOf()], ['a second line', []]);

  start();
  slowFor('file-facts:'); // and this time it never comes
  idb.fault = { name: 'QuotaExceededError', when: () => true };
  let said = '';
  void pageStorage!.set('outbox:3', 'a third line').then(() => { said = 'stored'; }, (error: Error) => { said = error.name; });
  await pass(2_000);
  assert.equal(said, '', 'it still waits');
  await pass(10_000);
  assert.equal(said, 'QuotaExceededError');
  phone();
});

test('a full disk: a dictated line gets room for all the sound it holds', async () => {
  const { own } = phone();
  for (const id of ['v1', 'v2', 'v3', 'v4']) { own.now += HOUR; await keepFile(id, voice(6 * MB)); }
  fullWith('v3');
  const line = { body: '', held: { a: voice(5 * MB), b: voice(5 * MB) } };
  await pageStorage!.set('outbox:2', line);
  assert.equal(idb.rows.get('outbox:2'), line);
  assert.deepEqual(bytesOf(), ['v4'], 'no more than that went');
});

test('a write that fails for another reason costs no kept file and says its reason; a full disk is known by the request’s word, too', async () => {
  phone();
  await keepFile('v1', voice(10));
  idb.fault = { name: 'UnknownError', request: true, when: (key) => key.startsWith('outbox:') };
  await assert.rejects(pageStorage!.set('outbox:2', 'a second line'), { name: 'UnknownError' });
  await rest();
  assert.deepEqual([holdsFile('v1'), bytesOf()], [true, ['v1']]);
  fullWith('v1', true);
  await pageStorage!.set('outbox:2', 'a second line');
  assert.deepEqual([idb.rows.get('outbox:2'), bytesOf()], ['a second line', []]);
  phone();
});

test('the same file twice at once is written once; another file under the same id replaces it', async () => {
  phone();
  await Promise.all([keepFile('a', voice(10)), keepFile('a', voice(10)), keepFile('a', voice(10))]);
  assert.deepEqual(idb.wrote, ['file:a', 'file-facts:a']);
  await keepFile('a', voice(12));
  assert.equal((await keptFile('a'))?.size, 12);
  idb.rows.set('file:a', voice(5)); // the bytes behind the row are not what it says
  assert.equal(await keptFile('a'), undefined, 'loaded anew');
  await rest();
  assert.deepEqual([holdsFile('a'), mine()], [false, []]);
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

test('slow storage: an ask gives up after two seconds, and the file it asked for still comes', async () => {
  for (const slow of ['file-facts:', 'file:a']) {
    const { start } = phone();
    await keepFile('a', voice(10));
    start();
    let answer = () => undefined as void;
    const held = new Promise<void>((go) => { answer = go; });
    idb.late = (key) => (key === slow ? held : undefined);
    const came: number[] = [];
    assert.equal(await keptFile('a', (blob) => came.push(blob.size)), undefined);
    assert.deepEqual(came, []);
    answer();
    await rest();
    assert.deepEqual(came, [10], `after all: ${slow}`);
    assert.equal((await keptFile('a'))?.size, 10);
    assert.deepEqual(bytesOf(), ['a'], 'slow is not lost');
  }
  phone();
});

test('slow storage: what is known of a kept file comes after all, too', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const slow of ['file-facts:', 'file-ref:a']) {
    const { start } = phone();
    await keepFile('a', voice(10), { ref: ref('a') });
    start();
    const answer = slowFor(slow);
    const came: Array<string | undefined> = [];
    let now: unknown = 'not said';
    void keptRef('a', (known) => { came.push(known?.name); }).then((known) => { now = known; });
    await rest();
    t.mock.timers.tick(2_000);
    await rest();
    assert.deepEqual([now, came], [undefined, []], slow);
    answer();
    await rest();
    assert.deepEqual(came, ['a.mp4'], slow);
    await keptRef('b', (known) => { came.push(known?.name); });
    await rest();
    assert.deepEqual(came, ['a.mp4', undefined], 'that nothing is kept is an answer, too');
  }
  phone();
});

test('5,000 small files: a start reads their small rows only, and a lost chat finds its own', async () => {
  const { own, start, idle } = phone();
  for (let i = 0; i < 5_000; i++) {
    idb.rows.set(`file:${i}`, voice(10));
    idb.rows.set(`file-facts:${i}`, { bytes: 10, picture: i % 2 === 0, at: own.now - i, lines: { [`m${i}`]: `c${i % 500}` } });
  }
  start();
  const from = Date.now();
  assert.equal(await filesReady(), true);
  assert.ok(holdsFile('4999'));
  assert.deepEqual(idb.read.filter((key) => key.startsWith('file:')), []);
  await idle();
  assert.equal(bytesOf().length, 5_000, 'within the shares nothing goes');
  await linesGone((_line, chat) => chat === 'c7');
  assert.equal(bytesOf().length, 4_990);
  assert.ok(Date.now() - from < 5_000, `${Date.now() - from} ms`);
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

test('a video’s light copy opens under the video’s name and goes with the video’s line', async () => {
  const { start } = phone();
  rememberRef(ref('video', 90));
  rememberCopy('light', 'video');
  await keepFile('light', new Blob([new Uint8Array(20)], { type: 'video/mp4' }));
  fileNamed('light', [['m1', 'c1']]);
  await rest();
  start();
  assert.deepEqual(await keptRef('video'), ref('video', 90));
  assert.deepEqual([keptFor('video'), store.namedAs('light')], [['light'], 'video']);
  await linesGone((_line, _chat, file) => file === 'video');
  assert.deepEqual(mine(), []);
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

test('a file dropped while it is written does not come back', async () => {
  phone();
  await filesReady();
  const under = keepFile('a', voice(10));
  await turn();
  assert.equal(holdsFile('a'), true, 'on its way');
  await dropFiles(['a']);
  await under;
  await rest();
  assert.deepEqual([mine(), holdsFile('a')], [[], false]);
});
