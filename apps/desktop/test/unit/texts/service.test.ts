// The text feed's service and where it is read, offline with invented texts: one lifecycle (start, periodic, stop), a fold's nudge that
// never waits, single flight, the outcome record; Settings' read-only status; the prompt set and the skill library under their own
// and shipped texts. No network, no runtime: every fetch and timer is injected.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sha256 } from '../../../src/runtime/texts/manifest.ts';
import type { FeedFetch, FeedResponse } from '../../../src/runtime/texts/feed.ts';
import { Standards } from '../../../src/runtime/texts/standard.ts';
import { FEED_EVERY_MS, FEED_FIRST_MS, FEED_RETRY_MS, MIN_GAP_MS, TextFeed } from '../../../src/runtime/texts/service.ts';
import { feedText } from '../../../src/runtime/compose/texts.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { SkillLibrary } from '../../../src/runtime/skills/service.ts';
import { foldContext } from '../../../src/runtime/context/ledger/fold.ts';
import { register as registerApp } from '../../../src/runtime/rpc/handlers/app.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { ManualClock } from '../fakes.ts';
import { makeSigner, nextSequence, withSignature } from './signing.ts';

const BASE = 'https://feed.test/res/';
const APP = '0.3.28';
const dirs: string[] = [];
const signer = makeSigner();
globalThis.fetch = (() => { throw new Error('a test reached the real network'); }) as typeof fetch;
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

type Entry = { v: number; sha256: string; minApp: string };
const entry = (text: string, v: number): Entry => ({ v, sha256: sha256(text), minApp: '0.3.28' });
const manifest = (texts: Record<string, Entry>) => JSON.stringify({ format: 1, sequence: nextSequence(), texts, tasks: {} });

function env(shipped: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), 'texts-service-test-'));
  dirs.push(root);
  const resources = path.join(root, 'resources');
  const data = path.join(root, 'data');
  mkdirSync(data, { recursive: true });
  const texts: Record<string, Entry> = {};
  for (const [rel, text] of Object.entries(shipped)) {
    mkdirSync(path.dirname(path.join(resources, ...rel.split('/'))), { recursive: true });
    writeFileSync(path.join(resources, ...rel.split('/')), text);
    texts[rel] = entry(text, 1);
  }
  mkdirSync(resources, { recursive: true });
  writeFileSync(path.join(resources, 'texts.json'), JSON.stringify({ format: 1, texts, tasks: {} }));
  const store = new Map<string, unknown>();
  const kv = { get: <T>(ns: string, key: string) => store.get(`${ns}/${key}`) as T | undefined, set: (ns: string, key: string, value: unknown) => { store.set(`${ns}/${key}`, value); } };
  const logs: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const log = { warn: (message: string, data?: Record<string, unknown>) => logs.push({ message, data }), info: (message: string, data?: Record<string, unknown>) => logs.push({ message, data }) };
  let now = 1_000_000;
  const standards = new Standards({ resources, data, app: APP, kv, now: () => now, log, feedTexts: { has: (rel: string) => /^(?:prompts|skills)\//.test(rel) } });
  return { root, resources, data, standards, logs, log, store, clock: { now: () => now, advance: (ms: number) => { now += ms; } } };
}

/** A timer the test drives: planned callbacks wait for run(). */
function timers() {
  const planned: Array<{ run: () => void; ms: number; live: boolean }> = [];
  return {
    planned,
    set: (run: () => void, ms: number) => { const item = { run, ms, live: true }; planned.push(item); return item; },
    clear: (handle: unknown) => { (handle as { live: boolean }).live = false; },
    fire: () => { const item = planned.filter((p) => p.live).at(-1); assert.ok(item, 'a planned look'); item.live = false; item.run(); },
    live: () => planned.filter((p) => p.live),
  };
}

const ok = (body: string) => new Response(body, { status: 200 }) as FeedResponse;
function server(files: Record<string, string>) {
  const calls: string[] = [];
  const fetch: FeedFetch = async (url) => {
    calls.push(url);
    const body = files[url.slice(BASE.length)];
    return body === undefined ? new Response('missing', { status: 404 }) as FeedResponse : ok(body);
  };
  return { fetch: withSignature(fetch, BASE, signer), calls, files };
}

function feed(e: ReturnType<typeof env>, t: ReturnType<typeof timers>, fetch: FeedFetch, more: Record<string, unknown> = {}) {
  const changed: string[][] = [];
  const service = new TextFeed({ standards: e.standards, app: APP, now: e.clock.now, log: e.log, fetch, url: BASE, keys: signer.keys, timer: t, onChanged: (list) => changed.push(list.map((item) => item.rel)), ...more });
  return { service, changed };
}

const SHIPPED = { 'prompts/identity.md': 'shipped identity\n', 'prompts/skills.md': 'shipped skills\n', 'skills/alpha/SKILL.md': '---\nname: alpha\ndescription: shipped alpha\n---\nShipped body\n' };
const NEWER = { identity: 'newer identity\n', alpha: '---\nname: alpha\ndescription: newer alpha\n---\nNewer body\n' };
const files = () => ({
  'texts.json': manifest({ 'prompts/identity.md': entry(NEWER.identity, 2), 'skills/alpha/SKILL.md': entry(NEWER.alpha, 2) }),
  'prompts/identity.md': NEWER.identity, 'skills/alpha/SKILL.md': NEWER.alpha,
});

// ── lifecycle ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('start plans the first look after a short while, the look takes the texts, then the next is planned for hours later', async () => {
  const e = env(SHIPPED);
  const t = timers();
  const s = server(files());
  const { service, changed } = feed(e, t, s.fetch);
  assert.equal(service.status().active, false);
  service.start();
  service.start(); // idempotent
  assert.equal(t.live().length, 1);
  assert.equal(t.live()[0]!.ms, FEED_FIRST_MS);
  assert.deepEqual(s.calls, [], 'start itself fetches nothing');
  t.fire();
  await service.look(); // single flight: the one the timer started
  assert.deepEqual(changed, [['prompts/identity.md', 'skills/alpha/SKILL.md']]);
  assert.equal(t.live().length, 1);
  assert.equal(t.live()[0]!.ms, FEED_EVERY_MS);
  const status = service.status();
  assert.equal(status.active, true);
  assert.equal(status.running, false);
  assert.equal(status.okAt, e.clock.now());
  assert.equal(status.error, undefined);
  assert.deepEqual(status.feed, [{ path: 'prompts/identity.md', v: 2 }, { path: 'skills/alpha/SKILL.md', v: 2 }]);
  assert.equal(status.shipped, 3);
  assert.equal(status.cache.files, 2);
  await service.stop();
  assert.equal(t.live().length, 0, 'stop ends the timer');
});

test('a failed look keeps the last good texts, records a plain reason and plans a sooner retry', async () => {
  const e = env(SHIPPED);
  const t = timers();
  const s = server(files());
  const { service } = feed(e, t, s.fetch);
  service.start();
  await service.look();
  const good = service.status();
  assert.equal(good.error, undefined);
  e.clock.advance(60_000);
  s.files['texts.json'] = 'not json at all <html>secret page</html>';
  await service.look();
  const bad = service.status();
  assert.match(bad.error ?? '', /not valid JSON/);
  assert.ok(!JSON.stringify(bad).includes('secret page'), 'no content of an answer in the status');
  assert.equal(bad.okAt, good.okAt, 'the last good look stays the last good look');
  assert.deepEqual(bad.feed, good.feed, 'the texts in force are unchanged');
  assert.equal(t.live().at(-1)!.ms, FEED_RETRY_MS);
  await service.stop();
});

test('a fold\'s refresh starts a look in the background, once, and not again within the minimum gap', async () => {
  const e = env(SHIPPED);
  const t = timers();
  const s = server(files());
  const { service } = feed(e, t, s.fetch);
  const manifests = () => s.calls.filter((url) => url.endsWith('texts.json')).length;
  service.refresh(); // not started: nothing
  assert.equal(manifests(), 0);
  service.start();
  const returned = service.refresh();
  assert.equal(returned, undefined, 'refresh returns at once – a fold never waits for the network');
  service.refresh(); // the first look is still running: no second one
  await service.look();
  assert.equal(manifests(), 1, 'one fetch of the manifest for the two nudges');
  e.clock.advance(MIN_GAP_MS - 1000);
  service.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(manifests(), 1, 'inside the gap: no new look');
  e.clock.advance(2000);
  service.refresh();
  await service.look();
  assert.equal(manifests(), 2, 'after the gap it looks again');
  await service.stop();
});

test('stop aborts a look in flight without waiting for a fetch that ignores the signal, and plans nothing after', async () => {
  const e = env(SHIPPED);
  const t = timers();
  const never: FeedFetch = () => new Promise<FeedResponse>(() => undefined);
  const { service } = feed(e, t, never);
  service.start();
  const look = service.look();
  assert.equal(service.status().running, true);
  await Promise.race([service.stop(), new Promise((_, reject) => setTimeout(() => reject(new Error('stop waited for the fetch')), 2000))]);
  await look;
  assert.equal(service.status().running, false);
  assert.equal(t.live().length, 0, 'a stopped service plans no look');
});

test('a texts change tells the owner of the caches; a failing listener does not fail the look', async () => {
  const e = env(SHIPPED);
  const t = timers();
  const s = server(files());
  const { service } = feed(e, t, s.fetch, { onChanged: () => { throw new Error('listener broke'); } });
  service.start();
  await service.look();
  assert.equal(service.status().error, undefined);
  assert.ok(e.logs.some((l) => l.message === 'feed change not applied'));
  assert.equal(e.standards.get('prompts/identity.md')?.from, 'feed');
  await service.stop();
});

test('no state store: the look still works, only its record is lost', async () => {
  const e = env(SHIPPED);
  const s = server({ 'texts.json': manifest({}) });
  const { service } = feed(e, timers(), s.fetch);
  service.start();
  await service.look();
  assert.equal(service.status().checkedAt, e.clock.now());
  await service.stop();
});

// ── Settings › Models: read-only status ──────────────────────────────────────────────────────────────────────────────────────

test('texts.status is read-only: it answers with the status, needs the setup switch for an agent, and an unwired runtime says it is not checking', async () => {
  const e = env(SHIPPED);
  const t = timers();
  const { service } = feed(e, t, server(files()).fetch);
  service.start();
  await service.look();
  const table = new HandlerTable();
  registerApp(table);
  const entry = table.get('texts.status')!;
  assert.ok(entry);
  const ctx = (texts: unknown) => ({ scope: { kind: 'owner' }, services: { texts }, extras: {}, topics: new Set(), signal: new AbortController().signal }) as unknown as HandlerContext;
  const answer = await entry.handler(undefined as never, ctx(service)) as { active: boolean; feed: unknown[] };
  assert.equal(answer.active, true);
  assert.equal(answer.feed.length, 2);
  assert.deepEqual(await entry.handler(undefined as never, ctx(undefined)), { active: false, running: false, feed: [], shipped: 0, cache: { files: 0, bytes: 0 } });
  assert.equal(Object.keys(entry.params ?? {}).length > 0, true);
  const before = JSON.stringify([...e.store.entries()]);
  await entry.handler(undefined as never, ctx(service));
  assert.equal(JSON.stringify([...e.store.entries()]), before, 'reading the status writes nothing');
  await service.stop();
});

// ── the readers: own texts first, shipped texts replaced only by a checked newer one ────────────────────────────────────────────

test('prompts: a newer checked text replaces the shipped file; an own version in <data>/prompts still wins; a refresh reads again', async () => {
  const e = env(SHIPPED);
  const prompts = new PromptTemplates(() => path.join(e.resources, 'prompts'), () => undefined, { data: () => e.data, feed: feedText(e.standards) });
  assert.equal(prompts.get('identity'), 'shipped identity');
  const { service } = feed(e, timers(), server(files()).fetch, { onChanged: () => prompts.refreshStandards() });
  service.start();
  await service.look();
  assert.equal(prompts.get('identity'), 'newer identity', 'refreshed by onChanged');
  assert.equal(prompts.get('skills'), 'shipped skills', 'a text the feed did not bring stays the shipped one');
  assert.equal(prompts.text('identity'), 'newer identity');
  mkdirSync(path.join(e.data, 'prompts'), { recursive: true });
  writeFileSync(path.join(e.data, 'prompts', 'identity.md'), 'my own identity\n');
  prompts.invalidate();
  assert.equal(prompts.get('identity'), 'my own identity', 'a company\'s own version keeps its priority');
  await service.stop();
});

test('prompts without a feed or without a feed copy read the shipped file as before', () => {
  const e = env(SHIPPED);
  const plain = new PromptTemplates(() => path.join(e.resources, 'prompts'), () => undefined, { data: () => e.data });
  assert.equal(plain.get('identity'), 'shipped identity');
  const feedless = new PromptTemplates(() => path.join(e.resources, 'prompts'), () => undefined, { data: () => e.data, feed: feedText(e.standards) });
  assert.equal(feedless.get('identity'), 'shipped identity');
  assert.equal(feedless.text('standard-agent'), '', 'a prompt with no shipped file renders empty, as before');
});

test('skills: a built-in skill\'s body is the checked newer text read at the read itself; description and place stay; an own or library skill of that name is untouched', async () => {
  const e = env(SHIPPED);
  const workspace = path.join(e.root, 'workspace');
  const skills = new SkillLibrary({ paths: { workspace, resources: e.resources }, home: '', clock: new ManualClock(), feed: feedText(e.standards) });
  assert.equal(skills.get('alpha')?.body.trim(), 'Shipped body');
  const { service } = feed(e, timers(), server(files()).fetch);
  service.start();
  await service.look();
  const got = skills.get('alpha')!;
  assert.equal(got.body.trim(), 'Newer body', 'read through Standards.get at the read, no new source');
  assert.equal(got.info.description, 'shipped alpha', 'the shipped front matter stays the skill\'s description');
  assert.equal(got.info.source, 'builtin');
  assert.equal(skills.open(got.info.id!).body.trim(), 'Newer body');
  // a library skill of the same name has priority over the built-in one – and the feed does not touch it
  mkdirSync(path.join(workspace, 'skills', 'alpha'), { recursive: true });
  writeFileSync(path.join(workspace, 'skills', 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: mine\n---\nMy body\n');
  const mine = new SkillLibrary({ paths: { workspace, resources: e.resources }, home: '', clock: new ManualClock(), feed: feedText(e.standards) });
  assert.equal(mine.get('alpha')?.body.trim(), 'My body');
  assert.equal(mine.get('alpha')?.info.source, 'user');
  await service.stop();
});

test('skills: the feed gives no new skill – a name only the feed knows is not listed', async () => {
  const e = env(SHIPPED);
  const workspace = path.join(e.root, 'workspace');
  const skills = new SkillLibrary({ paths: { workspace, resources: e.resources }, home: '', clock: new ManualClock(), feed: feedText(e.standards) });
  const extra = 'new skill nobody ships\n';
  const f = { 'texts.json': manifest({ 'skills/beta/SKILL.md': entry(extra, 2) }), 'skills/beta/SKILL.md': extra };
  const { service } = feed(e, timers(), server(f).fetch);
  service.start();
  await service.look();
  assert.equal(skills.get('beta'), undefined);
  assert.deepEqual(skills.list().map((skill) => skill.name), ['alpha']);
  await service.stop();
});

// ── a fold nudges the feed and never fails by it ──────────────────────────────────────────────────────────────────────────────

test('a fold nudges the feed in the background; a feed that throws does not fail the fold', () => {
  let nudges = 0;
  const fold = (texts: unknown) => foldContext({ texts, ledger: { items: () => [], mark: () => undefined }, runs: { list: () => [] }, chats: {} } as never, { agentId: 'a', thread: 'chat:x', runId: 'r' }, { hide: ['m5'] });
  assert.match(fold({ refresh: () => { nudges += 1; } }), /no such item/);
  assert.equal(nudges, 1);
  assert.match(fold({ refresh: () => { throw new Error('feed broke'); } }), /no such item/, 'the fold\'s answer is the same');
  assert.match(fold(undefined), /no such item/, 'a runtime without the feed folds as before');
});
