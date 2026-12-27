// The update's download (src/main/updates/resume-download.ts) with the real electron-updater and a local feed: a broken one
// goes on where it stopped, one click carries through breaks up to the install, a company that quits stops writing and the
// next owner goes on from there or uses the finished file, an older Autark that empties its own folder beside it takes
// nothing away, and a full disk says so. Then the answers a server may give.
// Owns: these assertions only, in folders of the test. Never: the person's own updater cache, GitHub, an install.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { resumeDownload, withResume, type Fetch, type ResumableUpdater } from '../../../src/main/updates/resume-download.ts';
import { UpdateService } from '../../../src/main/updates/update-service.ts';
import { fakeClock, settle, until } from './update-fakes.ts';
import { MESSAGES } from '../../../src/main/updates/failures.ts';
import { CancellationToken, cacheFolder, feed, realUpdater, type RealUpdater } from './update-real.ts';

const nodeFetch: Fetch = (url, init) => fetch(url, init);
const resumable = (url: string, base: string) => withResume(realUpdater(url, base) as RealUpdater & ResumableUpdater, nodeFetch, CancellationToken);
/** One company's service over its updater; nothing to drain. */
const serviceOf = (updater: RealUpdater, hooks: ReturnType<typeof fakeClock>['hooks']) => new UpdateService(updater, {
  packaged: true, enabled: true, platform: 'win32', arch: 'x64', version: '0.2.0', autoDownload: () => false, beta: () => false,
  facts: async () => ({ rendererReady: true, idleSeconds: 0, runtimeReady: true, personBusy: false }),
  prepareInstall: async () => {}, openExternal: () => {}, changed: () => {}, ...hooks,
});
const partName = (sha: string) => `${createHash('sha256').update(sha).digest('hex').slice(0, 24)}.part`;

/** Bytes of the broken download kept in the cache folder. */
function kept(base: string): number {
  const folder = path.join(base, 'autark-updater', 'part');
  return existsSync(folder) ? readdirSync(folder).reduce((sum, name) => sum + statSync(path.join(folder, name)).size, 0) : 0;
}
const finished = (base: string, name: string) => path.join(base, 'autark-updater', 'ready', name);

test('a download that breaks off goes on where it stopped', async () => {
  const cache = cacheFolder();
  const server = await feed({ hold: true });
  try {
    const updater = resumable(server.url, cache.base);
    await updater.checkForUpdates();
    const broken = updater.downloadUpdate();
    broken.catch(() => {});
    await server.asked(1);
    server.transfers[0].send(200_000);
    await until(() => kept(cache.base) === 200_000, 'the first part');
    server.transfers[0].cut();
    await assert.rejects(broken);
    const again = updater.downloadUpdate();
    await server.asked(2);
    assert.equal(server.transfers[1].range, 'bytes=200000-');
    server.transfers[1].finish();
    await again;
    assert.deepEqual(readFileSync(finished(cache.base, server.name)), server.bytes);
    assert.equal(updater.downloadedUpdateHelper?.file, finished(cache.base, server.name), 'the install takes this file');
    assert.equal(kept(cache.base), 0);
  } finally { server.close(); cache.remove(); }
});

test('one click goes through two breaks to the install, without starting over', async () => {
  const cache = cacheFolder();
  const server = await feed({ hold: true });
  const clock = fakeClock();
  const updater = resumable(server.url, cache.base);
  let installs = 0;
  updater.quitAndInstall = () => { installs += 1; };
  const service = serviceOf(updater, clock.hooks);
  try {
    await service.check();
    void service.apply();
    for (const [at, bytes] of [[0, 100_000], [1, 250_000]] as const) {
      await server.asked(at + 1);
      server.transfers[at].send(bytes - kept(cache.base));
      await until(() => kept(cache.base) === bytes, 'the next part');
      server.transfers[at].cut();
      await until(() => service.state.status === 'error', 'the break to show');
      await settle();
      await clock.advance(60_000);
    }
    await server.asked(3);
    server.transfers[2].finish();
    await until(() => installs === 1, 'the install');
    assert.deepEqual(server.transfers.map((transfer) => transfer.from), [0, 100_000, 250_000]);
    assert.equal(service.state.status, 'installing');
  } finally { service.dispose(); server.close(); cache.remove(); }
});

test('a company that quits in the middle of a download writes nothing more, and the next owner goes on from there', async () => {
  const cache = cacheFolder();
  const server = await feed({ hold: true });
  const service = serviceOf(resumable(server.url, cache.base), fakeClock().hooks);
  try {
    await service.check();
    const broken = service.download();
    await server.asked(1);
    server.transfers[0].send(100_000);
    await until(() => kept(cache.base) === 100_000, 'the first part');
    service.dispose();
    server.transfers[0].send(50_000); // a quit takes seconds: the line would bring more
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(kept(cache.base), 100_000);
    await broken;
    const next = resumable(server.url, cache.base);
    await next.checkForUpdates();
    const rest = next.downloadUpdate();
    await server.asked(2);
    assert.equal(server.transfers[1].range, 'bytes=100000-');
    server.transfers[1].finish();
    await rest;
    assert.deepEqual(readFileSync(finished(cache.base, server.name)), server.bytes);
  } finally { service.dispose(); server.close(); cache.remove(); }
});

test('a disk that fills up during the download says so', { skip: existsSync('/dev/full') ? false : 'no /dev/full here' }, async () => {
  const cache = cacheFolder();
  const server = await feed();
  const service = serviceOf(resumable(server.url, cache.base), fakeClock().hooks);
  try {
    const folder = path.join(cache.base, 'autark-updater', 'part');
    mkdirSync(folder, { recursive: true });
    symlinkSync('/dev/full', path.join(folder, partName(server.sha512)));
    await service.check();
    await service.apply();
    assert.deepEqual([service.state.status, service.state.message], ['error', MESSAGES.diskFull]);
  } finally { service.dispose(); server.close(); cache.remove(); }
});

test('a finished download is used again by the next owner', async () => {
  const cache = cacheFolder();
  const server = await feed();
  try {
    const first = resumable(server.url, cache.base);
    await first.checkForUpdates();
    await first.downloadUpdate();
    const next = resumable(server.url, cache.base);
    await next.checkForUpdates();
    await next.downloadUpdate();
    assert.equal(server.transfers.length, 1, 'downloaded once');
    assert.equal(next.downloadedUpdateHelper?.file, finished(cache.base, server.name));
  } finally { server.close(); cache.remove(); }
});

test('an older Autark beside it empties its own folder, not this download', async () => {
  const cache = cacheFolder();
  const server = await feed({ hold: true });
  try {
    const [mine, old] = [resumable(server.url, cache.base), realUpdater(server.url, cache.base)];
    await mine.checkForUpdates();
    await old.checkForUpdates();
    const here = mine.downloadUpdate();
    await server.asked(1);
    server.transfers[0].send(200_000);
    const there = old.downloadUpdate().catch(() => {});
    await server.asked(2);
    server.transfers[1].cut();
    await there;
    server.transfers[0].finish();
    await here;
    assert.deepEqual(readFileSync(finished(cache.base, server.name)), server.bytes);
  } finally { server.close(); cache.remove(); }
});

test('what an older version left in `pending` goes after a day, not before', async () => {
  for (const [hours, stays] of [[2, true], [30, false]] as const) {
    const cache = cacheFolder();
    const server = await feed();
    try {
      mkdirSync(cache.pending, { recursive: true });
      const info = path.join(cache.pending, 'update-info.json');
      writeFileSync(info, '{}');
      const then = new Date(Date.now() - hours * 3_600_000);
      utimesSync(info, then, then);
      const updater = resumable(server.url, cache.base);
      await updater.checkForUpdates();
      await updater.downloadUpdate();
      assert.equal(existsSync(info), stays, `${hours} h old`);
    } finally { server.close(); cache.remove(); }
  }
});

// 24.12.2026: the setup keeps its own copy (installer.exe) of the file this app downloaded, so every PC held the installer twice.
test('the installer of the version that runs goes a day after its download; what the next download starts from stays', async () => {
  for (const [hours, version, stays] of [[30, '0.2.0', false], [2, '0.2.0', true], [30, '0.3.0', true]] as const) {
    const cache = cacheFolder();
    const server = await feed({ version });
    try {
      const mine = path.join(cache.base, 'autark-updater');
      mkdirSync(path.join(mine, 'ready'), { recursive: true });
      const fileName = 'autark-windows-x64.exe';
      for (const name of ['installer.exe', 'current.blockmap', path.join('ready', fileName)]) writeFileSync(path.join(mine, name), server.bytes);
      writeFileSync(path.join(mine, 'ready', 'update-info.json'), JSON.stringify({ fileName, sha512: server.sha512 }));
      const then = new Date(Date.now() - hours * 3_600_000);
      utimesSync(path.join(mine, 'ready', 'update-info.json'), then, then);
      const updater = resumable(server.url, cache.base);
      await updater.checkForUpdates();
      if (stays) await new Promise((resolve) => setTimeout(resolve, 200)); else await until(() => !existsSync(path.join(mine, 'ready')), 'the second copy to go');
      assert.equal(existsSync(finished(cache.base, fileName)), stays, `${hours} h old, ${version} is the newest`);
      assert.ok(existsSync(path.join(mine, 'installer.exe')) && existsSync(path.join(mine, 'current.blockmap')));
      await updater.checkForUpdates(); // the next round finds no folder: nothing to do
    } finally { server.close(); cache.remove(); }
  }
});

test('only an exact duplicate goes, never another file beside it or across a linked ready folder', async () => {
  const server = await feed({ version: '0.2.0' });
  try {
    for (const what of ['beside', 'other installer', 'other download', 'link']) {
      const cache = cacheFolder();
      try {
        const mine = path.join(cache.base, 'autark-updater');
        const ready = path.join(mine, 'ready');
        const elsewhere = path.join(cache.base, 'elsewhere');
        mkdirSync(mine, { recursive: true });
        if (what === 'link') { mkdirSync(elsewhere); symlinkSync(elsewhere, ready, 'junction'); }
        else mkdirSync(ready);
        const fileName = 'autark-windows-x64.exe';
        const info = path.join(ready, 'update-info.json');
        const other = Buffer.from(server.bytes);
        other[0] ^= 1;
        writeFileSync(path.join(mine, 'installer.exe'), what === 'other installer' ? other : server.bytes);
        writeFileSync(path.join(ready, fileName), what === 'other download' ? other : server.bytes);
        writeFileSync(path.join(ready, 'keep'), 'mine');
        writeFileSync(info, JSON.stringify({ fileName, sha512: server.sha512 }));
        const then = new Date(Date.now() - 30 * 3_600_000);
        utimesSync(info, then, then);
        await resumable(server.url, cache.base).checkForUpdates();
        if (what === 'beside') await until(() => !existsSync(info), 'just the duplicate to go');
        else await new Promise((resolve) => setTimeout(resolve, 200));
        assert.equal(existsSync(path.join(ready, fileName)), what !== 'beside', what);
        assert.equal(readFileSync(path.join(ready, 'keep'), 'utf8'), 'mine');
      } finally { cache.remove(); }
    }
  } finally { server.close(); }
});

test('a version downloaded here and still to be installed stays, also when the feed takes it back', async (t) => {
  const cache = cacheFolder();
  const server = await feed();
  const older = await feed({ version: '0.2.0' });
  try {
    const updater = resumable(server.url, cache.base);
    await updater.checkForUpdates();
    await updater.downloadUpdate();
    const then = new Date(Date.now() - 30 * 3_600_000);
    utimesSync(finished(cache.base, 'update-info.json'), then, then);
    // The listener asks for the helper synchronously, before any file checks can also spare the download.
    const helper = t.mock.method(updater, 'getOrCreateDownloadHelper');
    let withdrawn = false;
    updater.on('update-not-available', () => { withdrawn = true; });
    updater.setFeedURL({ provider: 'generic', url: older.url });
    await updater.checkForUpdates();
    assert.ok(withdrawn, 'the feed withdrew the offer');
    assert.equal(helper.mock.callCount(), 0, 'a previous offer rules out even starting cleanup');
    assert.ok(existsSync(updater.downloadedUpdateHelper?.file ?? ''), 'a click still installs it');
  } finally { server.close(); older.close(); cache.remove(); }
});

// ── what a server may answer ──

const bytes = Buffer.from('0123456789');
const sha512 = createHash('sha512').update(bytes).digest('base64');
/** One try with `had` bytes kept from before and the server's answer. */
async function attempt(had: string | undefined, answer: (range: string | undefined) => Response | Promise<Response>, stallMs?: number) {
  const cache = cacheFolder();
  const folder = path.join(cache.base, 'part');
  const part = path.join(folder, partName(sha512));
  const file = path.join(cache.base, 'file');
  mkdirSync(folder);
  if (had !== undefined) writeFileSync(part, had);
  const percents: number[] = [];
  try {
    const error = await resumeDownload(async (_url, init) => answer(init.headers.Range), folder, 'http://feed/file', file, { sha512, onProgress: (progress) => { percents.push(progress.percent); } }, stallMs)
      .then(() => undefined, (reason: NodeJS.ErrnoException) => reason.code);
    return { error, file: existsSync(file) ? readFileSync(file, 'utf8') : undefined, part: existsSync(part) ? readFileSync(part, 'utf8') : undefined, percents };
  } finally { cache.remove(); }
}

test('the rest is appended and the progress counts what was there', async () => {
  let asked: string | undefined;
  const result = await attempt('01234', (range) => { asked = range; return new Response('56789', { status: 206, headers: { 'content-range': 'bytes 5-9/10' } }); });
  assert.equal(asked, 'bytes=5-');
  assert.deepEqual([result.error, result.file, result.part, result.percents], [undefined, '0123456789', undefined, [100]]);
});

test('a server that sends the whole file again replaces the part', async () => {
  const result = await attempt('01234', () => new Response(bytes, { status: 200, headers: { 'content-length': '10' } }));
  assert.deepEqual([result.error, result.file], [undefined, '0123456789']);
});

test('a part that is the whole file already is taken as it is', async () => {
  const result = await attempt('0123456789', () => new Response(null, { status: 416, headers: { 'content-range': 'bytes */10' } }));
  assert.deepEqual([result.error, result.file], [undefined, '0123456789']);
});

test('a part that cannot be continued is dropped, so the next try starts clean', async () => {
  const answers: Record<string, () => Response> = {
    'longer than the file': () => new Response(null, { status: 416, headers: { 'content-range': 'bytes */3' } }),
    'another range': () => new Response('9', { status: 206, headers: { 'content-range': 'bytes 9-9/10' } }),
    'a range without its place': () => new Response('56789', { status: 206 }),
  };
  for (const [what, answer] of Object.entries(answers)) {
    const result = await attempt('01234', answer);
    assert.deepEqual([result.error, result.file, result.part], ['EPARTIAL', undefined, undefined], what);
  }
});

test('a file that does not match the release is never handed on', async () => {
  const result = await attempt(undefined, () => new Response('012345678X', { status: 200 }));
  assert.deepEqual([result.error, result.file, result.part], ['ERR_CHECKSUM_MISMATCH', undefined, undefined]);
});

test('an error page keeps the part for the next try', async () => {
  const result = await attempt('01234', () => new Response('busy', { status: 503 }));
  assert.deepEqual([result.error, result.file, result.part], ['HTTP_503', undefined, '01234']);
});

test('a line that goes silent ends the try and keeps what came', async () => {
  const result = await attempt(undefined, () => new Response(new ReadableStream({ start: (controller) => { controller.enqueue(Buffer.from('0123')); } }), { status: 200, headers: { 'content-length': '10' } }), 300);
  assert.deepEqual([result.error, result.file, result.part], ['ETIMEDOUT', undefined, '0123']);
});
