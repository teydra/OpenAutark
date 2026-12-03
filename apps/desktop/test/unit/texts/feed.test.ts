// The text feed's download and cache layer, offline: every fetch is injected, nothing here touches the network.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sha256 } from '../../../src/runtime/texts/manifest.ts';
import { pullFeed, remoteManifest, type FeedFetch, type FeedResponse } from '../../../src/runtime/texts/feed.ts';
import { Standards, isFeedPath, isPortableTextPath } from '../../../src/runtime/texts/standard.ts';
import { makeSigner, nextSequence, signatureSize, withSignature } from './signing.ts';

const BASE = 'https://feed.test/res/';
const APP = '0.3.28';
const dirs: string[] = [];
const signer = makeSigner();
const realFetch = globalThis.fetch;
globalThis.fetch = (() => { throw new Error('a test reached the real network'); }) as typeof fetch;
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

type Entry = { v: number; sha256: string; minApp?: string; maxApp?: string };
const entry = (text: string | Uint8Array, v: number, extra: Partial<Entry> = {}): Entry => ({ v, sha256: sha256(text), minApp: '0.3.28', ...extra });

function setup(shipped: Record<string, string> = { 'prompts/a.md': 'shipped a\n', 'prompts/b.md': 'shipped b\n', 'security/trust/x.md': 'shipped security\n', 'skills/s/SKILL.md': 'shipped skill\n' }) {
  const root = mkdtempSync(path.join(tmpdir(), 'texts-feed-test-'));
  dirs.push(root);
  const resources = path.join(root, 'resources');
  const data = path.join(root, 'data');
  mkdirSync(resources, { recursive: true });
  mkdirSync(data, { recursive: true });
  const texts: Record<string, Entry> = {};
  for (const [rel, text] of Object.entries(shipped)) {
    mkdirSync(path.dirname(path.join(resources, ...rel.split('/'))), { recursive: true });
    writeFileSync(path.join(resources, ...rel.split('/')), text);
    texts[rel] = entry(text, 1);
  }
  writeFileSync(path.join(resources, 'texts.json'), JSON.stringify({ format: 1, texts, tasks: {} }));
  const store = new Map<string, unknown>();
  const kv = {
    failSet: false,
    failWatermark: false,
    // Hands out the stored object itself, as a cache-backed store may: a caller that edits it edits the stored state.
    get: <T>(ns: string, key: string) => store.get(`${ns}/${key}`) as T | undefined,
    set(ns: string, key: string, value: unknown) { if ((kv.failSet && key === 'state') || (kv.failWatermark && key === 'watermark')) throw new Error('disk full'); store.set(`${ns}/${key}`, value); },
  };
  const logs: Array<{ level: string; message: string; data?: Record<string, unknown> }> = [];
  const log = { warn: (message: string, data?: Record<string, unknown>) => logs.push({ level: 'warn', message, data }), info: (message: string, data?: Record<string, unknown>) => logs.push({ level: 'info', message, data }) };
  const standards = new Standards({ resources, data, app: APP, kv, now: () => 1, log, feedTexts: { has: (rel: string) => /^(?:prompts|skills)\//.test(rel) } });
  return { root, resources, data, kv, store, logs, log, standards };
}

type Remote = Record<string, { status?: number; body?: Uint8Array | string; stream?: ReadableStream<Uint8Array>; headers?: Record<string, string>; redirected?: boolean; url?: string }>;
function remote(files: Remote) {
  const calls: string[] = [];
  const fetch: FeedFetch = async (url, init) => {
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    calls.push(url);
    assert.ok(url.startsWith(BASE), `request outside the feed: ${url}`);
    const file = files[url.slice(BASE.length)];
    if (!file) return new Response('not found', { status: 404 }) as FeedResponse;
    const response = new Response((file.stream ?? file.body ?? '') as BodyInit, { status: file.status ?? 200, headers: file.headers });
    return Object.defineProperties(response, {
      ...(file.redirected ? { redirected: { value: true } } : {}),
      ...(file.url ? { url: { value: file.url } } : {}),
    }) as FeedResponse;
  };
  return { fetch: withSignature(fetch, BASE, signer), calls };
}
const manifestFile = (texts: Record<string, Entry>, extra: Record<string, unknown> = {}) => ({ body: JSON.stringify({ format: 1, sequence: nextSequence(), texts, tasks: {}, ...extra }) });
const deps = (s: ReturnType<typeof setup>, r: ReturnType<typeof remote>, more: Record<string, unknown> = {}) => ({ standards: s.standards, app: APP, now: () => 1_000, log: s.log, fetch: r.fetch, url: BASE, keys: signer.keys, ...more });
const objects = (s: ReturnType<typeof setup>) => { try { return readdirSync(s.standards.objectDir()).sort(); } catch { return []; } };

test('takes a newer text: immutable object under its sum, then the state names it', async () => {
  const s = setup();
  const text = 'new a\r\nline two\r\n';
  const r = remote({ 'texts.json': manifestFile({ 'prompts/a.md': entry(text, 2) }), 'prompts/a.md': { body: text } });
  const result = await pullFeed(deps(s, r));
  const sum = sha256(text);
  assert.deepEqual(result.changed.map((c) => [c.rel, c.before?.from, c.after.from, c.after.v]), [['prompts/a.md', 'app', 'feed', 2]]);
  assert.deepEqual(objects(s), [`${sum}.md`]);
  assert.equal(readFileSync(path.join(s.standards.objectDir(), `${sum}.md`), 'utf8'), 'new a\nline two\n'); // normalised bytes
  assert.equal(s.standards.get('prompts/a.md')?.text, 'new a\nline two\n');
  assert.equal(s.standards.state().texts['prompts/a.md']?.sha256, sum);
  assert.equal(existsSync(path.join(s.data, 'feed', 'prompts')), false, 'no copy under the text path');
  assert.equal(s.standards.get('prompts/b.md')?.from, 'app');
});

test('asks only for texts newer here; same or lower version is not fetched', async () => {
  const s = setup();
  const r = remote({ 'texts.json': manifestFile({ 'prompts/a.md': entry('x', 1), 'prompts/b.md': entry('older', 0 as number) }) });
  const result = await pullFeed(deps(s, r));
  assert.deepEqual(result.changed, []);
  assert.deepEqual(r.calls, [`${BASE}texts.json`]);
  // a text taken at v2 is not fetched again for v2
  const r2 = remote({ 'texts.json': manifestFile({ 'prompts/a.md': entry('two', 2) }), 'prompts/a.md': { body: 'two' } });
  await pullFeed(deps(s, r2));
  const r3 = remote({ 'texts.json': manifestFile({ 'prompts/a.md': entry('two other', 2) }), 'prompts/a.md': { body: 'two other' } });
  await pullFeed(deps(s, r3));
  assert.deepEqual(r3.calls, [`${BASE}texts.json`]);
  assert.equal(s.standards.get('prompts/a.md')?.text, 'two');
});

test('a new version leaves the old object in place and names the new one; nothing is deleted', async () => {
  const s = setup();
  await pullFeed(deps(s, remote({ 'texts.json': manifestFile({ 'prompts/a.md': entry('v2', 2) }), 'prompts/a.md': { body: 'v2' } })));
  await pullFeed(deps(s, remote({ 'texts.json': manifestFile({ 'prompts/a.md': entry('v3', 3) }), 'prompts/a.md': { body: 'v3' } })));
  assert.equal(s.standards.get('prompts/a.md')?.text, 'v3');
  assert.equal(objects(s).length, 2);
  const orphans = s.standards.unreferenced();
  assert.deepEqual(orphans.files, [`${sha256('v2')}.md`]);
  assert.equal(orphans.bytes, 2);
});

test('404, wrong sum, bad UTF-8, NUL and empty texts leave the previous good copy', async () => {
  const s = setup();
  await pullFeed(deps(s, remote({ 'texts.json': manifestFile({ 'prompts/a.md': entry('good', 2) }), 'prompts/a.md': { body: 'good' } })));
  const bad = new Uint8Array([0x61, 0xff, 0xfe, 0x62]);
  const nul = 'a\u0000b';
  const cases: Array<[string, Remote]> = [
    ['404', { 'texts.json': manifestFile({ 'prompts/a.md': entry('x', 3) }) }],
    ['sum', { 'texts.json': manifestFile({ 'prompts/a.md': entry('x', 3) }), 'prompts/a.md': { body: 'y' } }],
    ['utf8', { 'texts.json': manifestFile({ 'prompts/a.md': entry(bad, 3) }), 'prompts/a.md': { body: bad } }],
    ['nul', { 'texts.json': manifestFile({ 'prompts/a.md': entry(nul, 3) }), 'prompts/a.md': { body: nul } }],
    ['empty', { 'texts.json': manifestFile({ 'prompts/a.md': entry(' \n', 3) }), 'prompts/a.md': { body: ' \n' } }],
    ['server error', { 'texts.json': manifestFile({ 'prompts/a.md': entry('x', 3) }), 'prompts/a.md': { status: 500, body: 'x' } }],
  ];
  for (const [name, files] of cases) {
    const before = objects(s);
    const result = await pullFeed(deps(s, remote(files)));
    assert.deepEqual(result.changed, [], name);
    assert.equal(s.standards.get('prompts/a.md')?.text, 'good', name);
    assert.equal(s.standards.state().texts['prompts/a.md']?.v, 2, name);
    assert.deepEqual(objects(s), before, `${name}: no object for a refused text`);
  }
});

test('manifest: 404, bad JSON, wrong format and non-UTF-8 throw and change nothing', async () => {
  const s = setup();
  await assert.rejects(pullFeed(deps(s, remote({}))), /no text manifest on GitHub main yet \(HTTP 404\)/);
  await assert.rejects(pullFeed(deps(s, remote({ 'texts.json': { body: '{"format":' } }))), /not valid JSON/);
  await assert.rejects(pullFeed(deps(s, remote({ 'texts.json': { body: '{"format":2}' } }))), /format 1/);
  await assert.rejects(pullFeed(deps(s, remote({ 'texts.json': { body: new Uint8Array([0x7b, 0xff, 0x7d]) } }))), /UTF-8/);
  assert.equal(s.store.size, 0);
  assert.deepEqual(objects(s), []);
});

test('only compatible versions: minApp above and maxApp below this app are not fetched', async () => {
  const s = setup();
  const r = remote({
    'texts.json': manifestFile({ 'prompts/a.md': entry('a', 2, { minApp: '0.3.29' }), 'prompts/b.md': entry('b', 2, { maxApp: '0.3.27' }) }),
    'prompts/a.md': { body: 'a' }, 'prompts/b.md': { body: 'b' },
  });
  const result = await pullFeed(deps(s, r));
  assert.deepEqual(result.changed, []);
  assert.deepEqual(r.calls, [`${BASE}texts.json`]);
});

test('only paths the release manifest names and the feed may bring: no unknown, security, task, reserved or case-twin paths', async () => {
  const s = setup();
  const text = 'text';
  const files: Record<string, Entry> = {
    'prompts/unknown.md': entry(text, 2), // not in the shipped manifest
    'security/trust/x.md': entry(text, 2), // known, but the security policy is not the feed's
    'tasks/2026-12-03-x.md': { ...entry(text, 2), date: '2026-12-03' } as Entry,
    'prompts/con.md': entry(text, 2),
    'prompts/../escape.md': entry(text, 2),
    'Prompts/A.md': entry(text, 2),
    'prompts/a.md': entry(text, 2), // the one good path ...
    'prompts/A.MD': entry(text, 2), // ... and a case twin of it: both leave
  };
  const r = remote({ 'texts.json': manifestFile(files), ...Object.fromEntries(Object.keys(files).map((k) => [k, { body: text }])) });
  const result = await pullFeed(deps(s, r));
  assert.deepEqual(result.changed, []);
  assert.deepEqual(r.calls, [`${BASE}texts.json`]);
  assert.ok(s.logs.some((l) => l.data?.error === 'two paths differ only in case'));
});

test('path rules: Windows reserved names, trailing dots and the feed folders', () => {
  for (const bad of ['prompts/con.md', 'prompts/NUL.md', 'skills/aux/SKILL.md', 'skills/com1/SKILL.md', 'prompts/lpt9.txt.md', 'prompts/a..md', 'prompts/../x.md', 'prompts/a b.md', 'prompts/a:b.md', 'other/a.md']) {
    assert.equal(isPortableTextPath(bad), false, bad);
  }
  assert.equal(isPortableTextPath('skills/app-settings/SKILL.md'), true);
  assert.equal(isPortableTextPath('security/trust/x.md'), true);
  assert.equal(isFeedPath('security/trust/x.md'), false);
  assert.equal(isFeedPath('tasks/2026-12-03-x.md'), false);
  // the production list is explicit (trust.test.ts covers its scope); these tests use their own folder rule through `feedTexts`
  assert.equal(isFeedPath('prompts/a.md'), false);
  assert.equal(isFeedPath('skills/app-settings/SKILL.md'), false);
  assert.equal(isFeedPath('skills/day/SKILL.md'), true);
  assert.equal(isFeedPath('prompts/a.md', { has: () => true }), true);
  assert.equal(isFeedPath('prompts/con.md', { has: () => true }), false, 'a list never lifts the path rules');
});

test('bounds per response: too large by header, by stream without header, and an endless stream is cancelled', async () => {
  const s = setup();
  const big = 'x'.repeat(128 * 1024 + 1);
  const bigEntry = entry(big, 2);
  let pulled = 0;
  let cancelled = false;
  const endless = new ReadableStream<Uint8Array>({ pull(controller) { pulled += 1; controller.enqueue(new Uint8Array(16 * 1024)); }, cancel() { cancelled = true; } });
  const files: Remote = {
    'texts.json': manifestFile({ 'prompts/a.md': bigEntry, 'prompts/b.md': entry('b', 2), 'skills/s/SKILL.md': entry('s', 2) }),
    'prompts/a.md': { body: big, headers: { 'content-length': String(big.length) } },
    'prompts/b.md': { stream: endless },
    'skills/s/SKILL.md': { body: big }, // no declared size: the stream is cut at the limit
  };
  const result = await pullFeed(deps(s, remote(files)));
  assert.deepEqual(result.changed, []);
  assert.equal(cancelled, true);
  assert.ok(pulled <= 20, `read ${pulled} chunks of an endless answer`);
  assert.deepEqual(objects(s), []);
  assert.equal(s.logs.filter((l) => l.message === 'feed text skipped' && l.data?.error === 'answer too large').length, 3);
  // the manifest has its own, larger bound
  const huge = 'x'.repeat(512 * 1024 + 1);
  await assert.rejects(remoteManifest(deps(s, remote({ 'texts.json': { body: huge } }))), /answer too large/);
});

test('redirects and foreign origins are refused', async () => {
  const s = setup();
  const files: Remote = {
    'texts.json': manifestFile({ 'prompts/a.md': entry('a', 2), 'prompts/b.md': entry('b', 2), 'skills/s/SKILL.md': entry('s', 2) }),
    'prompts/a.md': { status: 302, body: 'a', headers: { location: 'https://evil.test/a.md' } },
    'prompts/b.md': { body: 'b', redirected: true },
    'skills/s/SKILL.md': { body: 's', url: 'https://evil.test/res/skills/s/SKILL.md' },
  };
  const result = await pullFeed(deps(s, remote(files)));
  assert.deepEqual(result.changed, []);
  assert.deepEqual(objects(s), []);
  const reasons = s.logs.filter((l) => l.message === 'feed text skipped').map((l) => l.data?.error);
  assert.deepEqual(reasons, ['HTTP 302', 'redirected', 'redirected']);
  // a redirected or foreign manifest is no manifest
  await assert.rejects(pullFeed(deps(s, remote({ 'texts.json': { ...manifestFile({}), redirected: true } }))), /redirected/);
  await assert.rejects(pullFeed(deps(s, remote({ 'texts.json': manifestFile({}) }), { url: 'http://feed.test/res/' })), /plain https folder/);
  await assert.rejects(pullFeed(deps(s, remote({ 'texts.json': manifestFile({}) }), { url: 'https://user:pw@feed.test/res/' })), /plain https folder/);
});

test('a fetch that ignores its abort signal still ends: the look is cut at the request timeout', async () => {
  const s = setup();
  const hanging = new ReadableStream<Uint8Array>({ pull() { return new Promise(() => undefined); } });
  const r = remote({ 'texts.json': { stream: hanging } });
  await assert.rejects(pullFeed(deps(s, r, { limits: { requestMs: 30 } })), /timed out/);
});

test('total budget of one look: bytes and number of texts; the rest waits for the next look', async () => {
  const s = setup({ 'prompts/a.md': 'a\n', 'prompts/b.md': 'b\n', 'prompts/c.md': 'c\n', 'prompts/d.md': 'd\n' });
  const t = { a: 'A'.repeat(300), b: 'B'.repeat(300), c: 'C'.repeat(300), d: 'D'.repeat(300) };
  const files: Remote = { 'texts.json': manifestFile(Object.fromEntries(Object.entries(t).map(([k, v]) => [`prompts/${k}.md`, entry(v, 2)]))) };
  for (const [k, v] of Object.entries(t)) files[`prompts/${k}.md`] = { body: v };
  const manifestSize = Buffer.byteLength(files['texts.json']!.body as string);
  // room for the manifest and two texts only
  const r = remote(files);
  const result = await pullFeed(deps(s, r, { limits: { totalBytes: manifestSize + signatureSize(signer) + 700 } }));
  assert.deepEqual(result.changed.map((c) => c.rel), ['prompts/a.md', 'prompts/b.md']);
  assert.ok(s.logs.some((l) => /byte budget/.test(String(l.data?.error))));
  assert.equal(r.calls.length, 4); // manifest, a, b, c (c did not fit, d was not asked for)
  // number of texts
  const s2 = setup({ 'prompts/a.md': 'a\n', 'prompts/b.md': 'b\n', 'prompts/c.md': 'c\n' });
  const r2 = remote({ ...files, 'texts.json': manifestFile(Object.fromEntries(['a', 'b', 'c'].map((k) => [`prompts/${k}.md`, entry(t[k as 'a'], 2)]))) });
  const result2 = await pullFeed(deps(s2, r2, { limits: { texts: 1 } }));
  assert.deepEqual(result2.changed.map((c) => c.rel), ['prompts/a.md']);
  assert.equal(r2.calls.length, 2);
  assert.ok(s2.logs.some((l) => l.message === 'feed texts left for the next look'));
});

test('time budget of one look: texts after it ran out are not asked for', async () => {
  const s = setup();
  let clock = 0;
  const files: Remote = {
    'texts.json': manifestFile({ 'prompts/a.md': entry('a', 2), 'prompts/b.md': entry('b', 2) }),
    'prompts/a.md': { body: 'a' }, 'prompts/b.md': { body: 'b' },
  };
  const r = remote(files);
  const slow: FeedFetch = async (url, init) => { if (!url.endsWith('.sig')) clock += 30_000; return r.fetch(url, init); }; // the signature rides with the manifest
  const result = await pullFeed({ ...deps(s, r), fetch: slow, now: () => clock, limits: { totalMs: 45_000 } });
  assert.deepEqual(result.changed.map((c) => c.rel), ['prompts/a.md']);
  assert.ok(s.logs.some((l) => /time budget/.test(String(l.data?.error))));
});

test('a failing state store: the last good state stays, even in a store that hands out its own object', async () => {
  const s = setup();
  await pullFeed(deps(s, remote({ 'texts.json': manifestFile({ 'prompts/a.md': entry('one', 2) }), 'prompts/a.md': { body: 'one' } })));
  const stored = JSON.stringify(s.store.get('texts-feed/state'));
  s.kv.failSet = true;
  const r = remote({ 'texts.json': manifestFile({ 'prompts/a.md': entry('two', 3), 'prompts/b.md': entry('b2', 2) }), 'prompts/a.md': { body: 'two' }, 'prompts/b.md': { body: 'b2' } });
  await assert.rejects(pullFeed(deps(s, r)), /feed state not stored: disk full/);
  assert.equal(JSON.stringify(s.store.get('texts-feed/state')), stored, 'the stored state is untouched');
  assert.equal(s.standards.get('prompts/a.md')?.text, 'one');
  assert.equal(s.standards.get('prompts/b.md')?.text, 'shipped b\n');
  assert.deepEqual(s.standards.unreferenced().files.sort(), [`${sha256('b2')}.md`, `${sha256('two')}.md`].sort());
  assert.ok(s.logs.some((l) => l.message === 'feed state not stored, the last good state stands'));
  // the next look with a healthy store takes them, writing no object twice
  s.kv.failSet = false;
  const result = await pullFeed(deps(s, remote({ 'texts.json': manifestFile({ 'prompts/a.md': entry('two', 3), 'prompts/b.md': entry('b2', 2) }), 'prompts/a.md': { body: 'two' }, 'prompts/b.md': { body: 'b2' } })));
  assert.deepEqual(result.changed.map((c) => c.rel), ['prompts/a.md', 'prompts/b.md']);
  assert.equal(s.standards.get('prompts/a.md')?.text, 'two');
});

test('a damaged object falls back to the shipped text, is fetched again and repaired in place', async () => {
  const s = setup();
  const files = { 'texts.json': manifestFile({ 'prompts/a.md': entry('feed text', 2) }), 'prompts/a.md': { body: 'feed text' } };
  await pullFeed(deps(s, remote(files)));
  const file = s.standards.objectFile(sha256('feed text'))!;
  writeFileSync(file, 'tampered');
  s.standards.invalidate();
  assert.equal(s.standards.get('prompts/a.md')?.text, 'shipped a\n');
  assert.equal(s.standards.get('prompts/a.md')?.from, 'app');
  assert.ok(s.logs.some((l) => l.message.startsWith('feed text not usable')));
  const result = await pullFeed(deps(s, remote(files)));
  assert.equal(result.changed.length, 1);
  assert.equal(readFileSync(file, 'utf8'), 'feed text');
  assert.equal(s.standards.get('prompts/a.md')?.from, 'feed');
  assert.deepEqual(readdirSync(path.dirname(file)).filter((n) => n.endsWith('.part')), []);
});

test('a good object is never rewritten', async () => {
  const s = setup();
  const files = { 'texts.json': manifestFile({ 'prompts/a.md': entry('same', 2) }), 'prompts/a.md': { body: 'same' } };
  await pullFeed(deps(s, remote(files)));
  const file = s.standards.objectFile(sha256('same'))!;
  const first = statSync(file, { bigint: true });
  s.store.clear(); // state lost, object stays
  s.standards.invalidate();
  await pullFeed(deps(s, remote(files)));
  assert.equal(statSync(file, { bigint: true }).ino, first.ino);
  assert.equal(statSync(file, { bigint: true }).mtimeNs, first.mtimeNs);
  assert.equal(s.standards.get('prompts/a.md')?.from, 'feed');
});

test('the logs carry path, version, sum and a plain reason – never a text', async () => {
  const s = setup();
  const secret = 'TOP-SECRET-CONTENT-4711';
  const r = remote({
    'texts.json': manifestFile({ 'prompts/a.md': entry(secret, 2), 'prompts/b.md': entry('fine', 2) }),
    'prompts/a.md': { body: `${secret} changed` }, // wrong sum
    'prompts/b.md': { body: 'fine' },
  });
  await pullFeed(deps(s, r));
  const all = JSON.stringify(s.logs);
  assert.ok(!all.includes(secret) && !all.includes('fine"'), all);
  const skipped = s.logs.find((l) => l.message === 'feed text skipped')!;
  assert.deepEqual(Object.keys(skipped.data!).sort(), ['error', 'sha256', 'text', 'v']);
  assert.ok(s.logs.some((l) => l.message === 'feed texts taken' && JSON.stringify(l.data).includes(sha256('fine'))));
});

test('never the real network: the default fetch is not touched when a test injects its own', () => {
  assert.notEqual(globalThis.fetch, realFetch);
  assert.throws(() => globalThis.fetch('https://example.test/'), /real network/);
});
