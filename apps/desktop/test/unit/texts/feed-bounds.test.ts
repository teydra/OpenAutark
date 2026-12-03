// The text feed's bounds on every path, offline with invented texts: a fetch or stream that ignores the abort signal, a cancel that never
// returns, bytes of refused answers counting against the look, and the cache's small ceiling with a safe, exact-name reclaim.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sha256 } from '../../../src/runtime/texts/manifest.ts';
import { pullFeed, type FeedFetch, type FeedResponse } from '../../../src/runtime/texts/feed.ts';
import { FEED_CACHE_LIMITS, Standards } from '../../../src/runtime/texts/standard.ts';
import { makeSigner, nextSequence, signatureSize, withSignature } from './signing.ts';

const BASE = 'https://feed.test/res/';
const APP = '0.3.28';
const dirs: string[] = [];
const signer = makeSigner();
const realFetch = globalThis.fetch;
globalThis.fetch = (() => { throw new Error('a test reached the real network'); }) as typeof fetch;
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  globalThis.fetch = (() => { throw new Error('a test reached the real network'); }) as typeof fetch;
});
const saved = { ...FEED_CACHE_LIMITS };
afterEach(() => { Object.assign(FEED_CACHE_LIMITS, saved); });

type Entry = { v: number; sha256: string; minApp?: string };
const entry = (text: string, v: number): Entry => ({ v, sha256: sha256(text), minApp: '0.3.28' });

function setup(names: string[] = ['a', 'b', 'c'], now = () => 1) {
  const root = mkdtempSync(path.join(tmpdir(), 'texts-bounds-test-'));
  dirs.push(root);
  const resources = path.join(root, 'resources');
  const data = path.join(root, 'data');
  mkdirSync(path.join(resources, 'prompts'), { recursive: true });
  mkdirSync(data, { recursive: true });
  const texts: Record<string, Entry> = {};
  for (const name of names) {
    writeFileSync(path.join(resources, 'prompts', `${name}.md`), `shipped ${name}\n`);
    texts[`prompts/${name}.md`] = entry(`shipped ${name}\n`, 1);
  }
  writeFileSync(path.join(resources, 'texts.json'), JSON.stringify({ format: 1, texts, tasks: {} }));
  const store = new Map<string, unknown>();
  const kv = { get: <T>(ns: string, key: string) => store.get(`${ns}/${key}`) as T | undefined, set: (ns: string, key: string, value: unknown) => { store.set(`${ns}/${key}`, value); } };
  const logs: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const log = { warn: (message: string, data?: Record<string, unknown>) => logs.push({ message, data }), info: (message: string, data?: Record<string, unknown>) => logs.push({ message, data }) };
  const standards = new Standards({ resources, data, app: APP, kv, now, log, feedTexts: { has: (rel: string) => /^(?:prompts|skills)\//.test(rel) } });
  return { standards, logs, log, store };
}

const manifest = (texts: Record<string, Entry>) => JSON.stringify({ format: 1, sequence: nextSequence(), texts, tasks: {} });
const deps = (s: ReturnType<typeof setup>, fetch: FeedFetch, more: Record<string, unknown> = {}) => ({ standards: s.standards, app: APP, now: () => 1_000, log: s.log, fetch: withSignature(fetch, BASE, signer), url: BASE, keys: signer.keys, ...more });
const ok = (body: string) => new Response(body, { status: 200 }) as FeedResponse;
const serve = (files: Record<string, string>, calls: string[] = []): FeedFetch => async (url) => {
  calls.push(url);
  const body = files[url.slice(BASE.length)];
  return body === undefined ? new Response('missing', { status: 404 }) as FeedResponse : ok(body);
};
const within = async <T>(ms: number, work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`still waiting after ${ms} ms`)), ms); })]); } finally { clearTimeout(timer); }
};

// ── time: no path waits longer than the deadline ──────────────────────────────────────────────────────────────────────────

test('a fetch that never answers and ignores its signal ends at the request timeout', async () => {
  const s = setup();
  const never: FeedFetch = () => new Promise<FeedResponse>(() => undefined);
  await within(2000, assert.rejects(pullFeed(deps(s, never, { limits: { requestMs: 40 } })), /timed out/));
});

test('a text whose fetch hangs is skipped at the timeout and the look goes on', async () => {
  const s = setup(['a']);
  const files = { 'texts.json': manifest({ 'prompts/a.md': entry('A new', 2) }) };
  const fetch: FeedFetch = (url, init) => (url.endsWith('texts.json') ? serve(files)(url, init) : new Promise<FeedResponse>(() => undefined));
  const result = await within(2000, pullFeed(deps(s, fetch, { limits: { requestMs: 40 } })));
  assert.deepEqual(result.changed, []);
  assert.ok(s.logs.some((l) => l.message === 'feed text skipped' && l.data?.error === 'timed out'));
});

test('a stream whose cancel never returns does not hold the look: too large, and a timed out read', async () => {
  const s = setup(['a', 'b']);
  const stuckCancel = () => new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(new Uint8Array(64 * 1024)); }, cancel: () => new Promise<void>(() => undefined) });
  const hangingRead = () => new ReadableStream<Uint8Array>({ pull: () => new Promise<void>(() => undefined), cancel: () => new Promise<void>(() => undefined) });
  const files: Record<string, string> = { 'texts.json': manifest({ 'prompts/a.md': entry('A new', 2), 'prompts/b.md': entry('B new', 2) }) };
  const fetch: FeedFetch = async (url, init) => {
    if (url.endsWith('texts.json')) return serve(files)(url, init);
    return { ok: true, status: 200, url, redirected: false, body: url.endsWith('a.md') ? stuckCancel() : hangingRead() } as FeedResponse;
  };
  const result = await within(3000, pullFeed(deps(s, fetch, { limits: { requestMs: 60 } })));
  assert.deepEqual(result.changed, []);
  assert.deepEqual(s.logs.filter((l) => l.message === 'feed text skipped').map((l) => l.data?.error), ['answer too large', 'timed out']);
});

test('the stop signal ends a look at once, without waiting for a fetch that ignores it', async () => {
  const s = setup();
  const stop = new AbortController();
  const never: FeedFetch = () => new Promise<FeedResponse>(() => undefined);
  const look = pullFeed(deps(s, never, { signal: stop.signal }));
  setTimeout(() => stop.abort(), 20);
  await within(2000, assert.rejects(look, /stopped/));
  // an already stopped signal asks for nothing
  const calls: string[] = [];
  await assert.rejects(pullFeed(deps(s, serve({}, calls), { signal: stop.signal })), /stopped/);
  assert.deepEqual(calls, []);
});

// ── bytes: every byte that arrives counts, taken or not ─────────────────────────────────────────────────────────────────────

test('refused answers count against the look: wrong sums and cut streams use the byte budget too', async () => {
  const s = setup(['a', 'b', 'c']);
  const t = { a: 'A'.repeat(300), b: 'B'.repeat(300), c: 'C'.repeat(300) };
  const files: Record<string, string> = {
    'texts.json': manifest(Object.fromEntries(Object.entries(t).map(([k, v]) => [`prompts/${k}.md`, entry(v, 2)]))),
    'prompts/a.md': 'X'.repeat(300), // wrong sum, 300 bytes
    'prompts/b.md': 'Y'.repeat(300), // wrong sum, 300 bytes
    'prompts/c.md': t.c,
  };
  const calls: string[] = [];
  const size = Buffer.byteLength(files['texts.json']!);
  const result = await pullFeed(deps(s, serve(files, calls), { limits: { totalBytes: size + signatureSize(signer) + 700 } }));
  assert.deepEqual(result.changed, [], 'c did not fit: the two refused answers already used the budget');
  assert.ok(s.logs.some((l) => /byte budget/.test(String(l.data?.error))));
  assert.equal(calls.length, 4);
});

test('a cut stream charges what arrived: an endless answer cannot be tried again and again inside one look', async () => {
  const s = setup(['a', 'b']);
  const endless = () => new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(new Uint8Array(16 * 1024)); } });
  const texts = { 'prompts/a.md': entry('A new', 2), 'prompts/b.md': entry('B new', 2) };
  const files: Record<string, string> = { 'texts.json': manifest(texts) };
  let streams = 0;
  const fetch: FeedFetch = async (url, init) => {
    if (url.endsWith('texts.json')) return serve(files)(url, init);
    streams += 1;
    return { ok: true, status: 200, url, redirected: false, body: endless() } as FeedResponse;
  };
  const size = Buffer.byteLength(files['texts.json']!);
  const result = await pullFeed(deps(s, fetch, { limits: { totalBytes: size + signatureSize(signer) + 20 * 1024 } }));
  assert.deepEqual(result.changed, []);
  assert.equal(streams, 1, 'the budget was used up by the first answer, the second was not asked for');
  assert.ok(s.logs.some((l) => /byte budget/.test(String(l.data?.error))));
});

// ── the cache: small, bounded, fail closed, exact-name reclaim ────────────────────────────────────────────────────────────────

const objectNames = (s: ReturnType<typeof setup>) => { try { return readdirSync(s.standards.objectDir()).sort(); } catch { return []; } };

test('a full cache refuses new objects (fail closed): the last good texts stay, nothing grows', async () => {
  FEED_CACHE_LIMITS.files = 2;
  const s = setup(['a', 'b', 'c']);
  const files: Record<string, string> = {
    'texts.json': manifest({ 'prompts/a.md': entry('A new', 2), 'prompts/b.md': entry('B new', 2), 'prompts/c.md': entry('C new', 2) }),
    'prompts/a.md': 'A new', 'prompts/b.md': 'B new', 'prompts/c.md': 'C new',
  };
  const result = await pullFeed(deps(s, serve(files)));
  assert.deepEqual(result.changed.map((c) => c.rel), ['prompts/a.md', 'prompts/b.md']);
  assert.equal(objectNames(s).length, 2, 'two objects, both named by the new state – not one was reclaimed for the third');
  assert.ok(s.logs.some((l) => l.message === 'feed text skipped' && l.data?.error === 'feed cache is full'));
  assert.equal(s.standards.get('prompts/c.md')?.from, 'app');
  assert.equal(s.standards.get('prompts/a.md')?.from, 'feed');
  assert.equal(s.standards.cacheSize().files, 2);
});

test('the byte ceiling counts too, and an object already there needs no room', async () => {
  FEED_CACHE_LIMITS.bytes = 8;
  const s = setup(['a']);
  const files: Record<string, string> = { 'texts.json': manifest({ 'prompts/a.md': entry('A text far over eight bytes', 2) }), 'prompts/a.md': 'A text far over eight bytes' };
  const result = await pullFeed(deps(s, serve(files)));
  assert.deepEqual(result.changed, []);
  assert.deepEqual(objectNames(s), []);
  assert.ok(s.logs.some((l) => l.data?.error === 'feed cache is full'));
  FEED_CACHE_LIMITS.bytes = saved.bytes;
  await pullFeed(deps(s, serve(files)));
  FEED_CACHE_LIMITS.files = 1;
  FEED_CACHE_LIMITS.bytes = 8;
  assert.equal(s.standards.hasRoomFor(sha256('A text far over eight bytes'), 27), true);
  assert.equal(s.standards.hasRoomFor(sha256('another'), 7), false);
});

test('a full cache makes room by deleting only unused objects with their exact names; foreign files, links and folders stay', async () => {
  FEED_CACHE_LIMITS.files = 3;
  const s = setup(['a', 'b']);
  const dir = s.standards.objectDir();
  mkdirSync(dir, { recursive: true });
  const old = (text: string) => { writeFileSync(path.join(dir, `${sha256(text)}.md`), text); return `${sha256(text)}.md`; };
  const unused = [old('old one'), old('old two')];
  const foreign = path.join(dir, 'notes.txt');
  writeFileSync(foreign, 'not ours');
  const folder = path.join(dir, `${'e'.repeat(64)}.md`); // a folder with an object's name is not an object
  mkdirSync(folder);
  const target = path.join(path.dirname(dir), 'elsewhere.md');
  writeFileSync(target, 'target of a link');
  let linked = false;
  try { symlinkSync(target, path.join(dir, `${'f'.repeat(64)}.md`)); linked = true; } catch { /* no symlinks here (Windows without the right): the rest still holds */ }
  const files: Record<string, string> = {
    'texts.json': manifest({ 'prompts/a.md': entry('A new', 2), 'prompts/b.md': entry('B new', 2) }),
    'prompts/a.md': 'A new', 'prompts/b.md': 'B new',
  };
  const result = await pullFeed(deps(s, serve(files)));
  assert.deepEqual(result.changed.map((c) => c.rel), ['prompts/a.md', 'prompts/b.md']);
  for (const name of unused) assert.equal(existsSync(path.join(dir, name)), false, `${name} was unused and made room`);
  assert.equal(existsSync(foreign), true);
  assert.equal(existsSync(folder), true);
  assert.equal(existsSync(target), true);
  if (linked) assert.equal(existsSync(path.join(dir, `${'f'.repeat(64)}.md`)), true);
  assert.ok(s.logs.some((l) => l.message === 'feed cache: unused objects removed'));
});

test('reclaim keeps what the state names and what this look just wrote, and removes cut-off temp files only after an hour', () => {
  let clock = 10_000_000_000;
  const s = setup(['a'], () => clock);
  const dir = s.standards.objectDir();
  mkdirSync(dir, { recursive: true });
  const put = (text: string) => { writeFileSync(path.join(dir, `${sha256(text)}.md`), text); return sha256(text); };
  const named = put('named');
  const fresh = put('fresh, not yet named');
  const unused = put('unused');
  const state = s.standards.state();
  state.texts['prompts/a.md'] = { v: 2, sha256: named };
  s.standards.saveState(state);
  const partOld = path.join(dir, `${sha256('x')}.md.123.4.part`);
  const partNew = path.join(dir, `${sha256('y')}.md.123.5.part`);
  writeFileSync(partOld, 'cut');
  writeFileSync(partNew, 'cut');
  utimesSync(partOld, new Date(clock - 2 * 3600_000), new Date(clock - 2 * 3600_000));
  utimesSync(partNew, new Date(clock - 60_000), new Date(clock - 60_000));
  assert.equal(s.standards.reclaim(new Set([fresh])), 2); // the unused object and the old temp file
  assert.deepEqual(objectNames(s), [`${named}.md`, `${fresh}.md`, path.basename(partNew)].sort());
  assert.equal(existsSync(path.join(dir, `${unused}.md`)), false);
});
